import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { beginText, takeBegunText, withBegun } from './begun-text'

describe('a message a page begins for the person', () => {
  const account = { type: 'Party', id: 'p-1' }
  it('is taken once, by its own chat; no words, nothing to take', () => {
    beginText({ ...account, text: 'We paid: 118.' })
    expect(takeBegunText({ type: 'SalesOrder', id: 'p-1' })).toBeNull()
    expect(takeBegunText({ type: 'Party', id: 'p-2' })).toBeNull()
    expect(takeBegunText(account)).toBe('We paid: 118.')
    expect(takeBegunText(account)).toBeNull()
    beginText({ ...account, text: '  ' })
    expect(takeBegunText(account)).toBeNull()
  })
  it('a page’s words go only into an empty box; what the person typed themselves elsewhere is never dropped: it stands after what is there', () => {
    expect(withBegun('', { text: 'We paid: 118.' })).toBe('We paid: 118.')
    expect(withBegun('Made-up: half a word', { text: 'We paid: 118.' })).toBe('Made-up: half a word')
    expect(withBegun(' ', { text: 'Made-up: in April', typed: true })).toBe('Made-up: in April')
    expect(withBegun('Made-up: half a word\n', { text: 'Made-up: in April', typed: true })).toBe('Made-up: half a word\nMade-up: in April')
    // Short words that stand inside others are words of their own.
    expect(withBegun('Made-up: look at the sleeve first', { text: 'ok', typed: true })).toBe('Made-up: look at the sleeve first\nok')
    expect(withBegun('Made-up: we can do 120 pieces', { text: '12', typed: true })).toBe('Made-up: we can do 120 pieces\n12')
    expect(withBegun('Yes, but not in red', { text: 'Yes', typed: true })).toBe('Yes, but not in red\nYes')
    expect(withBegun('ok', { text: 'ok', typed: true })).toBe('ok')
    // Pressed again before the old box was forgotten: once, not twice.
    expect(withBegun('Made-up: half a word\nMade-up: in April', { text: 'Made-up: in April ', typed: true })).toBe('Made-up: half a word\nMade-up: in April')
  })
  it('the portal’s door names the chat; its box takes the words only when it is empty, and nothing sends them', () => {
    const shell = readFileSync(new URL('../../../portal/shell/PortalShell.tsx', import.meta.url), 'utf8')
    const thread = readFileSync(new URL('../../../portal/shell/thread/PortalThread.tsx', import.meta.url), 'utf8')
    expect(shell).toContain("if (begun?.text) beginText({ type: record?.type ?? 'Party', id: record?.id ?? me.party.id, text: begun.text })")
    expect(thread).toMatch(/useBegunText\(\{ type, id \}, state === 'ready', \(begun\) => \{\s+setDraft\(\(now\) => withBegun\(now, begun\)\)/)
  })
})
