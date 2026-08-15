/**
 * Workspace gate for the /aionui-panel routes: canonicalize the requested
 * project root and require it to be a registered workspace (or a directory
 * inside one). This is the security boundary of the panel's fs/git routes —
 * the browser may only read and mutate files under registered workspace
 * roots, never arbitrary host directories.
 * @module dsh-aionui-panel/host/gate
 */

import { realpath } from 'node:fs/promises'
import { relative } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-workspace'
import type { PanelError } from '../core/types.ts'

/** The gate verdict for one project root. */
export type GateVerdict = { ok: true; canonical: string } | { ok: false; error: PanelError }

/** The workspace-membership check the services run on every request. */
export type WorkspaceGate = (root: string) => Promise<GateVerdict>

/**
 * The canonical prefix check: child must live inside (or equal) the root.
 * Path-separator agnostic — `path.relative` normalizes both `/` and `\` (and
 * drive letters on win32), so a child like `D:\root\sub` is still inside a
 * root written as `D:/root` (the Windows bug this replaces: a `/`-joined
 * prefix never matched `\`-separated paths, and every subdirectory list was
 * rejected as escaping the root).
 */
export function isPathInside(root: string, child: string): boolean {
  if (root === '' || child === '') return false
  if (child === root) return true
  const rel = relative(root, child)
  if (rel === '') return true
  // A relative result means same volume: reject only explicit escapes
  // (`..` prefix) — absolute results mean different drives/roots.
  return !rel.startsWith('..') && !/^[a-zA-Z]:[\\/]/.test(rel)
}

/**
 * Production gate: canonicalize the requested root and require it to be a
 * registered workspace path (or a subdirectory of one). The host's workspace
 * registry owns canonicalization, so an unowned path is rejected outright.
 * @param ctx - context carrying the workspace service.
 * @returns the gate.
 */
export function createWorkspaceGate(ctx: Context): WorkspaceGate {
  return async (root) => {
    if (typeof root !== 'string' || root === '') {
      return { ok: false, error: { code: 'workspace-unknown', message: 'empty project root' } }
    }
    let canonical: string
    try {
      canonical = await realpath(root)
    } catch {
      return { ok: false, error: { code: 'workspace-unknown', message: 'path does not resolve on disk' } }
    }
    const workspaces = ctx.workspaceRegistry.list()
    for (const workspace of workspaces) {
      if (isPathInside(workspace.path, canonical)) {
        return { ok: true, canonical }
      }
    }
    return { ok: false, error: { code: 'workspace-unknown', message: 'path is not inside a registered workspace' } }
  }
}
