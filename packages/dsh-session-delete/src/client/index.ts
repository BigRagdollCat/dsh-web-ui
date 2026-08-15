/**
 * Browser-half entry for the dsh-session-delete plugin — runs inside the dsh
 * web GUI.
 *
 * Registers the locale dictionaries and the `conversation.session.header.actions`
 * entry: the compact delete button beside the session title. Failure policy:
 * DOM/slot problems are logged, never thrown — the web shell fails the whole
 * boot when a plugin apply throws, and an external plugin must not take the
 * GUI down.
 *
 * Export discipline (packages/client rule): the /client surface carries what
 * cordis loading needs plus types only — all value exports stay internal.
 */
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: pulls the LocaleNamespaceMap merge table.
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { SessionDeleteAction } from './action.tsx'
import { en, NS, zh, type SessionDeleteKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** dsh-session-delete surface copy. */
    'dsh-session-delete': SessionDeleteKey
  }
}

/** Required services (fiber inject waiting — the runtime must be up first). */
export const inject = ['slots', 'locale']

/** Type-only surface (export discipline: no value exports beyond the plugin contract). */
export type { SessionDeleteActionProps } from './action.tsx'
export type { SessionDeleteKey } from './locales.ts'

/**
 * Mount the header delete action.
 * @param ctx - client root context (locale + slots services).
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-session-delete: dictionaries')

  try {
    ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
      name: 'conversation.session.header.actions',
      id: 'session-delete',
      order: 100,
      locale: NS,
    }, SessionDeleteAction))
  } catch (error) {
    // A slot failure degrades the delete action, never the GUI.
    console.warn('[dsh-session-delete] header action mount failed:', error)
  }
}
