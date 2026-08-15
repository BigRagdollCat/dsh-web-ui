/**
 * Locale dictionaries of the dsh-session-delete browser half.
 *
 * The `SessionDeleteKey` type is the single key contract for both languages;
 * the client entry augments `LocaleNamespaceMap` with it so the framework
 * locale service types the `t` function for this namespace.
 */

/** Locale namespace this plugin owns. */
export const NS = 'dsh-session-delete'

/** Every surface copy key of this plugin. */
export type SessionDeleteKey =
  /** Header action label (idle state). */
  | 'delete'
  /** Header action label while the user must confirm. */
  | 'confirm'
  /** Inline hint shown while confirming. */
  | 'hint'
  /** Cancel the pending confirmation. */
  | 'cancel'
  /** Button label while the delete request is in flight. */
  | 'busy'
  /** Error prefix when the host refuses (session running / live issues). */
  | 'error'

/** Simplified Chinese copy. */
export const zh: Record<SessionDeleteKey, string> = {
  delete: '删除会话',
  confirm: '确认删除',
  hint: '将连同子代理会话一起永久删除，不可恢复',
  cancel: '取消',
  busy: '删除中…',
  error: '删除失败',
}

/** English copy. */
export const en: Record<SessionDeleteKey, string> = {
  delete: 'Delete session',
  confirm: 'Confirm delete',
  hint: 'Permanently deletes this conversation and its subagent sessions. This cannot be undone.',
  cancel: 'Cancel',
  busy: 'Deleting…',
  error: 'Delete failed',
}
