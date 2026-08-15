/**
 * dsh-session-delete — host half. Mounts the permanent session-delete engine
 * and its loopback-only `/api/dsh-session-delete` route family, plus a short
 * system-prompt announcement. The browser half (./client) renders the delete
 * action in the conversation header. Everything rides official NPM SDK
 * packages — no dsh source changes.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from '@deepseek-ai/dsh-storage-domain'
import z from 'schemastery'
import { SessionDeleteEngine, SessionDeleteError } from './engine.ts'
import { SESSION_DELETE_API, type DeleteSessionErrorResponse, type DeleteSessionRequest, type DeleteSessionResponse } from './protocol.ts'

/** Stable cordis plugin name. */
export const name = 'session-delete'

/** Services required before the delete surface can mount. */
export const inject = ['webServer', 'sessions', 'agents', 'sessionPersistence', 'workspaceRegistry', 'storageDomain', 'systemPrompt']

/** Plugin config, validated by the same-named schemastery schema. */
export interface Config {
  /** Master switch for the plugin (routes and prompt section). */
  enabled?: boolean
  /**
   * When true (default), a system-prompt section announces the plugin to
   * every agent (informational only — deletion stays a user action).
   */
  announceToAgent?: boolean
}

export const Config: z<Config> = z.object({
  enabled: z.boolean().default(true),
  announceToAgent: z.boolean().default(true),
})

/** Schema default, re-read for hand-built test contexts (the loader applies them normally). */
const DEFAULT_ENABLED = true
const DEFAULT_ANNOUNCE = true

/** Order of the announcement section within the tool-guidance band. */
const SECTION_ORDER = 160

/** Model-facing announcement: plugin presence and the deletion boundary. */
export const SESSION_DELETE_GUIDANCE = '本机已安装 dsh-session-delete 插件（彻底删除会话）：会话标题栏提供「删除会话」入口，可连同子代理会话一并永久删除（不可恢复）；运行中的会话会被拒绝。删除是用户主动的 GUI 操作，代理不应自行调用删除。'

/** Cap on JSON request bodies (a delete payload is tiny). */
const MAX_JSON_BODY_BYTES = 16 * 1024

/** Loopback check plus browser same-origin markers (mirrors the pairing routes' fence). */
function isLoopbackRequest(request: IncomingMessage): boolean {
  const address = request.socket.remoteAddress
  if (address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1') return false
  const host = request.headers.host
  if (typeof host !== 'string') return false
  let hostUrl: URL
  try {
    hostUrl = new URL(`http://${host}`)
  } catch {
    return false
  }
  if (hostUrl.hostname !== '127.0.0.1' && hostUrl.hostname !== 'localhost' && hostUrl.hostname !== '[::1]') return false
  if (request.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = request.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === hostUrl.host
  } catch {
    return false
  }
}

/** One JSON response. */
function writeJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'referrer-policy': 'no-referrer' })
  res.end(payload)
}

/** Read a JSON request body (undefined when too large or unparseable). */
async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown> | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = chunk as Buffer
    size += buffer.length
    if (size > MAX_JSON_BODY_BYTES) return undefined
    chunks.push(buffer)
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

/** Route family dependencies. */
export interface SessionDeleteRoutesDeps {
  /** The delete engine. */
  engine: SessionDeleteEngine
}

/**
 * Build every /api/dsh-session-delete route (exact paths). The fence is
 * loopback-only: deleting conversations is destructive, so LAN-exposed dsh
 * web deployments must not serve these endpoints.
 * @param deps - the engine.
 * @returns the routes.
 */
export function makeRoutes(deps: SessionDeleteRoutesDeps): import('@deepseek-ai/dsh-host-webserver').WebRoute[] {
  const { engine } = deps

  const guard = (req: IncomingMessage, res: ServerResponse, method: string): boolean => {
    if (!isLoopbackRequest(req)) {
      writeJson(res, 403, { ok: false, error: 'forbidden: loopback-only' } satisfies DeleteSessionErrorResponse)
      return false
    }
    if (req.method !== method) {
      writeJson(res, 405, { ok: false, error: `method not allowed: expected ${method}` } satisfies DeleteSessionErrorResponse)
      return false
    }
    return true
  }

  return [
    {
      kind: 'exact',
      path: SESSION_DELETE_API.delete,
      handler: async (req, res) => {
        if (!guard(req, res, 'POST')) return
        const body = await readJsonBody(req)
        const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : undefined
        if (sessionId === undefined || sessionId.length === 0) {
          writeJson(res, 400, { ok: false, error: 'missing sessionId' } satisfies DeleteSessionErrorResponse)
          return
        }
        const includeSubagents = body?.includeSubagents !== false
        try {
          const deleted = await engine.delete(sessionId as import('@deepseek-ai/dsh-session').SessionId, { includeSubagents })
          writeJson(res, 200, { ok: true, deleted } satisfies DeleteSessionResponse)
        } catch (error) {
          const message = error instanceof SessionDeleteError
            ? error.message
            : `delete failed: ${error instanceof Error ? error.message : String(error)}`
          writeJson(res, 409, { ok: false, error: message } satisfies DeleteSessionErrorResponse)
        }
      },
    },
  ]
}

/**
 * Mount the delete engine, routes, and the announcement.
 * @param ctx - host plugin context carrying webServer/tools/systemPrompt.
 * @param config - resolved plugin config (schema defaults applied by the loader).
 */
export function apply(ctx: Context, config?: Config): void {
  let current: () => Config = () => config ?? {}
  const resolve = (): Config => ({
    enabled: current().enabled ?? DEFAULT_ENABLED,
    announceToAgent: current().announceToAgent ?? DEFAULT_ANNOUNCE,
  })

  const engine = new SessionDeleteEngine({ ctx })
  const routes = makeRoutes({ engine })

  let disposeSection: (() => void) | undefined
  let disposeRoutes: (() => void) | undefined

  const sync = (): void => {
    if (disposeSection !== undefined) {
      disposeSection()
      disposeSection = undefined
    }
    if (disposeRoutes !== undefined) {
      disposeRoutes()
      disposeRoutes = undefined
    }
    const value = resolve()
    if (!value.enabled) return
    if (value.announceToAgent) {
      disposeSection = ctx.systemPrompt.section({
        name: 'plugin:dsh-session-delete',
        order: SECTION_ORDER,
        text: SESSION_DELETE_GUIDANCE,
      })
    }
    disposeRoutes = ctx.effect(
      () => {
        const disposers = routes.map(route => ctx.webServer.register(route))
        return () => { for (const dispose of disposers) dispose() }
      },
      'dsh-session-delete: routes',
    )
  }

  sync()
}
