/** Settings › Mail: what the page says at each step, and which account of the mailbox is next. */
import { describe, expect, it } from 'vitest'
import type { SourceView } from '@nexus/shared/messages'
import { accountState, accountTitle, boughtDomain, keyFault, linesWords, nextAccount, stepIndex, topWords, waitsForLines, type LineView, type MailView } from './mailModel'

const mail = (more: Partial<MailView> = {}): MailView => ({
  step: 'KEY', stopped: false, server: { sends: false, from: null }, key: { set: false, refused: false }, domain: null, address: null, status: null, failed: false, lines: [], connect: null, lookedAt: null, lookError: null, looksUntil: null, suggestion: null, testTo: null, startedAt: null,
  buyers: { on: false, since: null, held: null, byLine: false }, box: { step: 'FIRST', held: null, domain: null, failed: false, lines: [], connect: null, accounts: null }, ...more,
})
const line = (state: LineView['state']): LineView => ({ kind: 'SEND', type: 'TXT', name: 'send', whole: 'send.shop.example', value: 'x', priority: null, state })
const source = (id: string, more: Partial<SourceView>): SourceView => ({ id, kind: 'AMAZON_MAIL', connectionId: 'c', label: 'Main', markets: [], address: null, sendingAddress: null, isOn: true, lastInAt: null, lastReadAt: null, health: { id, name: 'Main', tone: 'neutral', words: '', steps: [] }, channel: 'AMAZON', place: 'Italy', steps: [], action: null, ...more })
const steps = (...done: boolean[]) => done.map((d, i) => ({ id: `s${i}`, words: `Step ${i}`, copy: null, done: d, by: i === done.length - 1 ? 'NEXUS' as const : 'PERSON' as const }))

describe('the sentence on top', () => {
  it('🔴 says the truth of today: stopped by the server, refused, on, by the server, or nothing leaves', () => {
    expect([mail({ stopped: true }), mail({ key: { set: true, refused: true } }), mail({ step: 'ON', address: 'mail@post.shop.example' }), mail({ server: { sends: true, from: 'Nexus <a@b.example>' } }), mail()].map((m) => [topWords(m).tone, topWords(m).title]))
      .toEqual([['warning', 'The server lets no mail out'], ['danger', 'No mail leaves now'], ['success', 'Your mails work'], ['info', 'Mails leave by the server'], ['warning', 'No mail can leave yet']])
  })
  it('the steps in their order; the page asks again only while lines are open', () => {
    expect((['KEY', 'DOMAIN', 'LINES', 'TEST', 'ON'] as const).map(stepIndex)).toEqual([0, 1, 2, 3, 4])
    expect([waitsForLines(mail()), waitsForLines(mail({ step: 'LINES' })), waitsForLines(mail({ step: 'ON', box: { ...mail().box, step: 'LINES' } }))]).toEqual([false, true, true])
  })
})
describe('the lines and the key', () => {
  it('🔴 nobody is told that it works before it does', () => {
    expect([linesWords([line('OPEN'), line('OPEN')], false).title, linesWords([line('OK'), line('OPEN')], false).title, linesWords([line('OPEN')], true).title, linesWords([], false).title, linesWords([line('OK')], false).title])
      .toEqual(['The internet has not seen the lines yet', '1 of 2 lines are seen', 'The internet did not find one line', 'Resend shows no lines yet', 'All lines are right'])
  })
  it('names the domain that a person bought', () => { expect(['post.shop.example', 'shop.example', 'post.shop.co.uk'].map(boughtDomain)).toEqual(['shop.example', 'shop.example', 'shop.co.uk']) })
  it('a key is looked at only by its form', () => {
    expect([keyFault(''), keyFault('sk_123'), keyFault(' re_abc \n')]).toEqual(['Paste the key first', 'The key must start with re_', null])
  })
})
describe('the mailbox: one account after the other', () => {
  it('🔴 the first that needs a person; one that only waits for its first mail stands behind; null when all are done', () => {
    const waits = source('a', { steps: steps(true, false), testAskedAt: '2026-12-29T10:00:00Z' }), fresh = source('new:b', { action: { kind: 'SETUP', words: 'Set up', url: null, held: null } }), half = source('c', { steps: steps(true, false, false) }), done = source('d', { steps: steps(true, true) })
    expect(nextAccount([waits, fresh, half])).toMatchObject({ source: { id: 'new:b' }, step: null, at: 1, of: 4 })
    expect(nextAccount([waits, half])).toMatchObject({ source: { id: 'c' }, step: { id: 's1' }, at: 3, of: 4 })
    expect(nextAccount([waits, done])).toMatchObject({ source: { id: 'a' } })
    expect([nextAccount([done]), nextAccount([source('e', { kind: 'EBAY_API', action: { kind: 'SETUP', words: '', url: null, held: null } })]), nextAccount([source('f', { isOn: false, steps: steps(false) })])]).toEqual([null, null, null])
    expect([waits, fresh, half, done].map(accountState)).toEqual(['Waits for the first mail', 'No address yet', 'Not done yet', 'Works'])
    expect([accountTitle(half), accountTitle(source('g', { channel: 'SHOPIFY', label: 'My shop' }))]).toEqual(['Amazon · Italy', 'Your own shop · My shop'])
  })
})
