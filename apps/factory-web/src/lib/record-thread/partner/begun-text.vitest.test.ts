import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { beginText, takeBegunText } from './begun-text'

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
  it('the portal’s door names the chat; its box takes the words only when it is empty, and nothing sends them', () => {
    const shell = readFileSync(new URL('../../../portal/shell/PortalShell.tsx', import.meta.url), 'utf8')
    const thread = readFileSync(new URL('../../../portal/shell/thread/PortalThread.tsx', import.meta.url), 'utf8')
    expect(shell).toContain("if (begun?.text) beginText({ type: record?.type ?? 'Party', id: record?.id ?? me.party.id, text: begun.text })")
    expect(thread).toMatch(/useBegunText\(\{ type, id \}, state === 'ready', \(text\) => \{\s+setDraft\(\(now\) => \(now === '' \? text : now\)\)/)
  })
})
