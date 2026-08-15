/**
 * Shared wire contract of the dsh-session-delete plugin: the route family
 * paths and the JSON shapes exchanged with the browser half. The host half
 * (./index) and the browser half (./client) both import this file, so the
 * contract stays single-sourced. No dsh source changes — everything rides
 * the official NPM SDK.
 */

/** Route family of the delete capability (loopback-only, see src/index.ts). */
export const SESSION_DELETE_API = {
  /** POST — permanently delete one conversation (optionally with subagents). */
  delete: '/api/dsh-session-delete/delete',
} as const

/** POST /api/dsh-session-delete/delete request body. */
export interface DeleteSessionRequest {
  /** The conversation (session) to delete. */
  sessionId: string
  /** When true (default), also delete every descendant subagent session. */
  includeSubagents?: boolean
}

/** POST /api/dsh-session-delete/delete success payload. */
export interface DeleteSessionResponse {
  ok: true
  /** Every session id removed, root first, then descendants. */
  deleted: string[]
}

/** POST /api/dsh-session-delete/delete failure payload. */
export interface DeleteSessionErrorResponse {
  ok: false
  error: string
}
