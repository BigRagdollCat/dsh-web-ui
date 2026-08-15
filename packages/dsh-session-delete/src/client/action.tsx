/**
 * The conversation-header delete action: one compact button beside the
 * session title. First click arms a confirm state, second click executes the
 * permanent delete (host refuses mid-turn sessions), then the page reloads so
 * the removed conversation leaves the open session and every list.
 *
 * The action hides for blank sessions (nothing to delete) and disables while
 * the agent is running (the host also refuses).
 */
import { useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: loads the conversation slot map (SlotMap augmentation) so the
// 'conversation.session.header.actions' key types against the official contract.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SessionDeleteApi } from './api.ts'
import { NS, type SessionDeleteKey } from './locales.ts'
import css from './action.module.css'

/** Component props: framework session kit + this namespace's locale. */
export type SessionDeleteActionProps = PropsRuntime<'conversation.session.header.actions'> & PropsLocale<typeof NS>

/**
 * Render the header action.
 * @param props - sessionId, the standard session kit, and the t function.
 * @returns the delete button, or null for blank sessions.
 */
export function SessionDeleteAction({ sessionId, useSession, t }: SessionDeleteActionProps): JSX.Element | null {
  const blank = useSession((state) => state.blank) ?? true
  const running = useSession((state) => state.running) ?? false
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (blank) return null

  const execute = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const api = new SessionDeleteApi()
      await api.delete(sessionId, true)
      // The conversation is gone from the host; reload so the open session
      // and every list projection drop it.
      window.location.reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setBusy(false)
      setConfirming(false)
    }
  }

  return (
    <div className={css.root}>
      <button
        type="button"
        className={confirming ? `${css.trigger} ${css.triggerConfirm}` : css.trigger}
        disabled={busy || running}
        aria-label={t('delete')}
        title={t('delete')}
        onClick={() => {
          if (confirming) void execute()
          else setConfirming(true)
        }}
      >
        {busy ? t('busy') : confirming ? t('confirm') : t('delete')}
      </button>
      {confirming && !busy && (
        <span className={css.confirmRow}>
          <span className={css.hint}>{t('hint')}</span>
          <button
            type="button"
            className={css.cancel}
            onClick={() => {
              setConfirming(false)
              setError(null)
            }}
          >
            {t('cancel')}
          </button>
        </span>
      )}
      {error !== null && (
        <span className={css.error} role="alert">
          {t('error')}: {error}
        </span>
      )}
    </div>
  )
}
