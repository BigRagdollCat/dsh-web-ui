/**
 * dsh-session-delete — host-side delete engine.
 *
 * Permanently removes one conversation and (optionally) its descendant
 * subagent sessions: the session-owned log directory (resolved through the
 * official `SessionPersistence.locate`, validated via `readRaw` before any
 * filesystem mutation), the workspace-registry membership (`detachSession`),
 * and the persisted projection-cache record (removed through the open
 * `session_projcache` domain). The engine refuses sessions whose agent is
 * mid-turn, and flushes live-but-idle sessions before removing their log so
 * no buffered event is lost to a concurrent writer.
 *
 * Everything goes through official NPM SDK services; no dsh source changes.
 */
import type { Context } from '@deepseek-ai/cordis'
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionPersistence } from '@deepseek-ai/dsh-session-persistence'

/** User-facing deletion failure (message is safe to surface in the GUI). */
export class SessionDeleteError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SessionDeleteError'
  }
}

/** One planned deletion target: the id plus the header that justifies it. */
export interface DeleteTarget {
  id: SessionId
  header: SessionHeader
}

/**
 * Compute the deletion set for one root session: the root plus, when
 * requested, every descendant subagent session (the transitive closure of
 * `parentSession` edges). Pure and sync so it is unit-testable.
 * @param headers - all persisted session headers (see `SessionPersistence.list`).
 * @param rootId - the conversation to delete.
 * @param includeSubagents - whether to fold descendant subagent sessions in.
 * @returns targets root-first, descendants in breadth-first order.
 * @throws {@link SessionDeleteError} when the root session does not exist.
 */
export function planDeletion(headers: readonly SessionHeader[], rootId: SessionId, includeSubagents: boolean): DeleteTarget[] {
  const root = headers.find((header) => header.id === rootId)
  if (root === undefined) throw new SessionDeleteError(`no persisted session with id '${rootId}'`)
  const targets: DeleteTarget[] = [{ id: root.id, header: root }]
  if (!includeSubagents) return targets
  const childrenByParent = new Map<string, SessionHeader[]>()
  for (const header of headers) {
    if (header.parentSession === undefined) continue
    const list = childrenByParent.get(header.parentSession)
    if (list === undefined) childrenByParent.set(header.parentSession, [header])
    else list.push(header)
  }
  const seen = new Set<SessionId>([root.id])
  const queue: SessionId[] = [root.id]
  while (queue.length > 0) {
    const parent = queue.shift()!
    for (const child of childrenByParent.get(parent) ?? []) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      targets.push({ id: child.id, header: child })
      queue.push(child.id)
    }
  }
  return targets
}

/** Services the engine reads off the host context. */
export interface SessionDeleteEngineDeps {
  /** The host context (services resolved through the ctx service registry). */
  ctx: Context
}

/**
 * The permanent-deletion engine. One instance per plugin apply; routes and
 * the browser half call `delete()`.
 */
export class SessionDeleteEngine {
  private readonly ctx: Context

  constructor(deps: SessionDeleteEngineDeps) {
    this.ctx = deps.ctx
  }

  /**
   * Permanently delete one conversation. Refuses while the session (or any
   * planned descendant) is mid-turn; live-but-idle sessions are flushed
   * before their log is removed.
   * @param sessionId - the conversation to delete.
   * @param options - `includeSubagents` (default true) folds descendants in.
   * @returns every removed session id, root first.
   */
  async delete(sessionId: SessionId, options?: { includeSubagents?: boolean }): Promise<string[]> {
    const includeSubagents = options?.includeSubagents ?? true
    const headers = await this.ctx.sessionPersistence.list()
    const targets = planDeletion(headers, sessionId, includeSubagents)

    // Refuse while any planned target is mid-turn: the agent loop appends to
    // the live log and must never run against a removed artifact.
    for (const target of targets) {
      const agent = this.ctx.agents.get(target.id)
      if (agent !== undefined && agent.status === 'running') {
        throw new SessionDeleteError(`会话 '${target.id}' 正在运行中，请等待它完成后再删除`)
      }
    }

    const deleted: string[] = []
    for (const target of targets) {
      await this.removeLog(target)
      await this.detachFromWorkspaces(target.id)
      await this.dropProjectionRecord(target.id)
      deleted.push(target.id)
    }
    return deleted
  }

  /**
   * Remove one session's log directory. The artifact path comes from the
   * official `locate`; the artifact itself is validated through `readRaw`
   * (the stored header must name the requested id) before any mutation, so a
   * stale or mis-routed location can never delete an unrelated directory.
   * A live-but-idle session is flushed first so buffered events reach
   * durability before removal (there is nothing to keep — the flush only
   * guarantees no concurrent writer resurrects a partial artifact).
   */
  private async removeLog(target: DeleteTarget): Promise<void> {
    const location = this.ctx.sessionPersistence.locate(target.header)
    if (location === undefined) {
      // Backend without per-session artifacts (e.g. SQLite): nothing to remove.
      return
    }
    const sessionDir = dirname(location.path)
    const live = this.ctx.sessions.get(target.id)
    if (live !== undefined) await this.ctx.sessions.flush(live)
    const raw = await this.ctx.sessionPersistence.readRaw(target.id).catch(() => undefined)
    if (raw === undefined || raw.meta.id !== target.id) {
      // No materialized artifact to validate against: refuse to delete an
      // unvalidated path (the location is a hint, not an authorization token).
      this.ctx.logger.warn(`[dsh-session-delete] no validatable artifact for '${target.id}', skipping log removal`)
      return
    }
    await rm(sessionDir, { recursive: true, force: true })
    if (existsSync(sessionDir)) {
      throw new SessionDeleteError(`failed to remove session directory '${sessionDir}'`)
    }
  }

  /** Remove the session id from every workspace whose accounting lists it. */
  private async detachFromWorkspaces(id: SessionId): Promise<void> {
    for (const workspace of this.ctx.workspaceRegistry.list()) {
      if (workspace.sessionIds.includes(id)) {
        await workspace.detachSession(id)
      }
    }
  }

  /**
   * Drop the persisted projection-cache record (title/stats checkpoint) for
   * one session through the open `session_projcache` domain. Fail-soft: the
   * record is a fold shortcut, never an authority — a leftover row is
   * invisible and self-discarding, so cleanup trouble is logged, not thrown.
   */
  private async dropProjectionRecord(id: SessionId): Promise<void> {
    try {
      const domain = this.ctx.storageDomain.get('session_projcache')
      const table = domain?.table('sessions')
      if (table !== undefined) await table.delete(id)
    } catch (error) {
      this.ctx.logger.warn(`[dsh-session-delete] projection cache cleanup failed for '${id}': ${String(error)}`)
    }
  }
}

/** The persistence service surface the engine consumes (test seam). */
export type SessionPersistenceLike = Pick<SessionPersistence, 'list' | 'locate' | 'readRaw'>
