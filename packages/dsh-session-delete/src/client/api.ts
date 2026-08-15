/**
 * Browser-side API client for /api/dsh-session-delete. Plain fetch, same
 * origin — the only data access path the header action uses.
 */

import { SESSION_DELETE_API, type DeleteSessionResponse } from '../protocol.ts'

/** Error carrying the route's JSON error message. */
export class SessionDeleteApiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SessionDeleteApiError'
  }
}

/** The browser half's only data entry point. */
export class SessionDeleteApi {
  /**
   * Permanently delete one conversation (with its descendant subagent
   * sessions by default).
   * @param sessionId - the conversation to delete.
   * @param includeSubagents - fold descendant subagent sessions in (default true).
   * @returns every removed session id, root first.
   */
  async delete(sessionId: string, includeSubagents = true): Promise<string[]> {
    let response: Response
    try {
      response = await fetch(SESSION_DELETE_API.delete, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, includeSubagents }),
      })
    } catch {
      throw new SessionDeleteApiError('network error')
    }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      throw new SessionDeleteApiError(`HTTP ${response.status}: invalid JSON response`)
    }
    if (!response.ok) {
      const message = typeof body === 'object' && body !== null && typeof (body as { error?: unknown }).error === 'string'
        ? (body as { error: string }).error
        : `HTTP ${response.status}`
      throw new SessionDeleteApiError(message)
    }
    const deleted = (body as DeleteSessionResponse).deleted
    return Array.isArray(deleted) ? deleted : []
  }
}
