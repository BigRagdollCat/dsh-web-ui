/**
 * Unit tests for the pure link-state decision logic in link-profile.mjs.
 *
 * Importing link-profile.mjs must not execute main() (it is guarded by the
 * entry-script check), so these tests never touch the real ~/.dsh profile.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decideLinkAction, normalizeLinkTarget } from './link-profile.mjs'
import { join } from 'node:path'

const TARGET = 'D:\\WorkDemo\\dsh-web-ui\\packages\\dsh-session-delete'

test('missing -> create', () => {
  assert.equal(decideLinkAction('missing', TARGET, null), 'create')
})

test('symlink to target -> keep', () => {
  assert.equal(decideLinkAction('symlink', TARGET, TARGET), 'keep')
})

test('symlink to other -> replace', () => {
  assert.equal(decideLinkAction('symlink', TARGET, 'D:\\other\\path'), 'replace')
})

test('broken symlink -> replace', () => {
  assert.equal(decideLinkAction('symlink', TARGET, null), 'replace')
})

test('real file -> skip', () => {
  assert.equal(decideLinkAction('file', TARGET, null), 'skip-report')
})

test('real dir -> skip', () => {
  assert.equal(decideLinkAction('dir', TARGET, null), 'skip-report')
})

test('normalizeLinkTarget resolves relative against link dir', () => {
  const linkPath = join('C:', 'Users', 'x', '.dsh', 'profiles', 'node_modules', '@linxin666', 'dsh-pet')
  const abs = normalizeLinkTarget(linkPath, '..\\..\\..\\..\\..\\..\\WorkDemo\\dsh-web-ui\\packages\\dsh-pet')
  assert.equal(typeof abs, 'string')
  assert.match(abs, /dsh-pet$/)
})
