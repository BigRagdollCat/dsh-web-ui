/**
 * Unit tests for the pure deletion-planning logic (planDeletion). The engine
 * itself is exercised end-to-end in the running host; these tests pin the
 * descendant closure and root validation semantics.
 */
import { describe, expect, it } from 'vitest'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import { SessionDeleteError, planDeletion } from '../src/engine.ts'

/** Brand a test id as a SessionId (the brand is a compile-time marker). */
function sessionId(id: string): SessionId {
  return id as SessionId
}

function header(id: string, parentSession?: string): SessionHeader {
  return {
    version: 0,
    id: sessionId(id),
    createdAt: 1,
    cwd: 'D:\\work',
    ...(parentSession !== undefined ? { parentSession: sessionId(parentSession) } : {}),
    delegationDepth: 0,
  }
}

const headers: SessionHeader[] = [
  header('root'),
  header('child-a', 'root'),
  header('child-b', 'root'),
  header('grandchild', 'child-a'),
  header('unrelated'),
  header('sibling'),
]

describe('planDeletion', () => {
  it('returns the root alone when subagents are excluded', () => {
    const plan = planDeletion(headers, sessionId('root'), false)
    expect(plan.map((target) => target.id)).toEqual([sessionId('root')])
  })

  it('folds the full descendant closure, root first', () => {
    const plan = planDeletion(headers, sessionId('root'), true)
    expect(plan.map((target) => target.id)).toEqual([sessionId('root'), sessionId('child-a'), sessionId('child-b'), sessionId('grandchild')])
  })

  it('keeps unrelated sessions out of the plan', () => {
    const plan = planDeletion(headers, sessionId('root'), true)
    expect(plan.some((target) => target.id === sessionId('unrelated') || target.id === sessionId('sibling'))).toBe(false)
  })

  it('handles a leaf root with no descendants', () => {
    const plan = planDeletion(headers, sessionId('child-b'), true)
    expect(plan.map((target) => target.id)).toEqual([sessionId('child-b')])
  })

  it('rejects an unknown root session', () => {
    expect(() => planDeletion(headers, sessionId('missing'), true)).toThrow(SessionDeleteError)
  })

  it('guards against cycles in the parent chain (visits each id once)', () => {
    const cyclic: SessionHeader[] = [
      header('a', 'b'),
      header('b', 'a'),
    ]
    const plan = planDeletion(cyclic, sessionId('a'), true)
    expect(plan.map((target) => target.id).sort()).toEqual([sessionId('a'), sessionId('b')])
  })
})
