/** Messages › Instagram, Messenger — the windows and the words before a press; and what the Settings page says about these accounts. Pure. */
import { describe, expect, it, vi } from 'vitest'
import type { SourceView } from '@nexus/shared/messages'
import { composerOf, type RouteInput } from './message-route.js'
import { metaRule, metaWindow } from './meta-window.js'
import { bandHealth, sourceView, type SourceFacts } from './source-health.js'

vi.mock('../../db.js', () => ({ default: {} }))
const NOW = new Date('2027-01-10T12:00:00Z')
const HOUR = 3_600_000
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR)
const RIGHTS = ['pages_messaging', 'pages_manage_metadata', 'pages_read_engagement', 'instagram_basic', 'instagram_manage_messages']
const ON = { words: { INSTAGRAM: { on: true, at: '2027-01-01T00:00:00Z', by: 'u' }, MESSENGER: { on: true, at: '2027-01-01T00:00:00Z', by: 'u' } }, mails: false }
const chat = (channel: string, lastInAt: Date | null, more: Partial<RouteInput['thread']> = {}, connection: RouteInput['connection'] = { grantedScopes: RIGHTS, authStatus: 'connected' }) => composerOf({
  thread: { channel, marketplace: null, replyTo: '7001', externalThreadId: 't_1', externalListingId: null, purgedAt: null, lastInAt, language: 'it', ...more }, order: null, source: null, connection, now: NOW, market: null, switches: ON,
})

describe('the windows of Meta', () => {
  it('24 hours free, until 7 days by hand, then over; to the second', () => {
    const at = (ms: number) => metaWindow(new Date(NOW.getTime() - ms), NOW)
    expect([metaWindow(null, NOW), at(0), at(24 * HOUR - 1), at(24 * HOUR), at(168 * HOUR - 1), at(168 * HOUR)]).toEqual(['never', 'free', 'free', 'by-hand', 'by-hand', 'over'])
  })

  it('the write box says before the press what may go, for both channels', () => {
    for (const channel of ['INSTAGRAM', 'MESSENGER']) {
      expect(chat(channel, ago(2))).toMatchObject({ route: channel, live: true, held: null, rule: 'free for 24 h after the buyer’s last words, then only by hand' })
      expect(chat(channel, ago(30))).toMatchObject({ live: true, held: null, rule: 'more than 24 h: only your own words about their question, no offers' })
      expect(chat(channel, ago(170))).toMatchObject({ live: false, heldCode: 'WINDOW_OVER' })
      expect(chat(channel, null)).toMatchObject({ live: false, heldCode: 'CHANNEL_FORBIDS' })
    }
    expect(metaRule('EBAY', ago(30), NOW)).toBeNull()
  })

  it('no account, no right, an ended sign-in, an unknown person: nothing goes, and the words name the next step', () => {
    expect(chat('MESSENGER', ago(2), {}, null)).toMatchObject({ heldCode: 'NOT_CONNECTED', held: expect.stringContaining('Settings › Channels › Meta') })
    expect(chat('MESSENGER', ago(2), {}, { grantedScopes: ['ads_read', 'instagram_manage_messages'], authStatus: 'connected' })).toMatchObject({ heldCode: 'NOT_CONNECTED', held: expect.stringContaining('“pages_messaging”') })
    expect(chat('INSTAGRAM', ago(2), {}, { grantedScopes: ['pages_messaging'], authStatus: 'connected' }).held).toContain('“instagram_manage_messages”')
    expect(chat('MESSENGER', ago(2), {}, { grantedScopes: RIGHTS, authStatus: 'needs_reauth' }).held).toContain('sign-in at Meta ended')
    expect(chat('MESSENGER', ago(2), { replyTo: null })).toMatchObject({ heldCode: 'NO_ADDRESS' })
    // Meta never told which rights the key has: Meta's own answer decides, not a guess.
    expect(chat('MESSENGER', ago(2), {}, { grantedScopes: [], authStatus: 'connected' }).held).toBeNull()
  })

  it('born off: without the switch of the page nothing goes, whatever the window says', () => {
    const off = composerOf({ thread: { channel: 'INSTAGRAM', marketplace: null, replyTo: '7001', externalThreadId: 't_1', externalListingId: null, purgedAt: null, lastInAt: ago(1), language: null }, order: null, source: null, connection: { grantedScopes: RIGHTS, authStatus: 'connected' }, now: NOW, market: null, switches: { words: {}, mails: true } })
    expect(off).toMatchObject({ live: false, heldCode: 'SENDING_OFF', held: expect.stringContaining('Messages › Settings') })
  })

  it('WhatsApp: the text is copied and the chat with this person opens', () => {
    expect(chat('WHATSAPP', ago(300), { replyTo: '390000000001' })).toMatchObject({ route: 'WHATSAPP', copyOnly: true, held: null, live: false, open: { url: 'https://wa.me/390000000001' } })
    expect(chat('WHATSAPP', ago(1), { replyTo: null }).open!.url).toBe('https://web.whatsapp.com/')
  })
})

describe('the accounts on the Settings page', () => {
  const facts = (more: Partial<SourceFacts>): SourceFacts => ({
    id: 's', kind: 'MESSENGER_API', label: 'Test Riders', isOn: true, lastInAt: ago(3), lastReadAt: ago(0.05), lastReadError: null, lastFailureAt: null, silentAfterHours: 48, connectionStatus: 'connected', readOn: true, connectionId: 'c', markets: [], address: null, sendingAddress: null,
    lastFailureWords: null, stepsDone: {}, testAskedAt: null, testOkAt: null, signInName: null, sendOn: false, hasRight: true, missingRights: [], people: 9, ...more,
  })
  const view = (more: Partial<SourceFacts>): SourceView => sourceView(facts(more), NOW)

  it('works: read every 5 minutes, the way out in words, no step open', () => {
    expect(view({})).toMatchObject({ channel: 'MESSENGER', health: { tone: 'success' }, read: { words: 'Every 5 minutes' }, send: { words: 'Into Messenger', detail: 'Sending is switched off' }, why: null, action: { kind: 'TEST', held: null } })
    expect(view({ sendOn: true }).send!.detail).toBe('24 h, then 6 days by hand')
  })

  it('few people wrote so far: a step to try out, because Meta never tells whether it checked the app; a tick or real buyers close it', () => {
    const first = view({ people: 1 })
    expect(first.steps).toEqual([expect.objectContaining({ id: 'review', done: false, words: expect.stringContaining('App Review') })])
    expect(first.why).toContain('only the chats of people who have a role in the app')
    expect([view({ people: 1, stepsDone: { review: '2027-01-09T00:00:00Z' } }).steps![0].done, view({ people: 5 }).steps![0].done]).toEqual([true, true])
  })

  it('a missing right names the rights to tick; an ended sign-in and a refused read are red', () => {
    const missing = view({ hasRight: false, missingRights: ['pages_messaging'], kind: 'MESSENGER_API' })
    expect(missing).toMatchObject({ health: { tone: 'warning', words: 'A right is missing' }, read: { words: 'Not yet' }, why: expect.stringContaining('pages_messaging') })
    expect(missing.steps).toEqual([expect.objectContaining({ copy: 'pages_messaging, pages_manage_metadata, pages_read_engagement', done: false })])
    expect(view({ connectionStatus: 'needs_reauth' })).toMatchObject({ health: { tone: 'danger', words: 'The sign-in ended' }, why: expect.stringContaining('Until a new key is in') })
    expect(view({ lastReadAt: ago(2), lastReadError: 'Meta had a fault.' })).toMatchObject({ health: { tone: 'danger' }, why: 'Meta had a fault.' })
  })

  it('WhatsApp: nothing is said before "Set up"; then the address, the word and what Meta needs first; the address is no mail address', () => {
    const base = { kind: 'WHATSAPP_API' as const, label: 'WhatsApp', lastInAt: null, lastReadAt: null, address: 'wa-secret', door: { url: 'https://api.example.test/webhooks/whatsapp/wa-1', word: 'abc' } }
    expect(view({ ...base, notSetUp: true })).toMatchObject({ health: { tone: 'neutral', words: 'Not set up' }, why: null, steps: [], action: { kind: 'SETUP', held: null } })
    expect(view({ ...base, notSetUp: true, door: null }).action!.held).toContain('no public address')
    const set = view(base)
    expect(set).toMatchObject({ address: null, send: { locked: true, words: 'Only in WhatsApp' }, why: expect.stringContaining('coexistence') })
    expect(set.steps!.map((s) => [s.id, s.copy, s.done])).toEqual([['address', base.door.url, false], ['word', 'abc', false], ['fields', null, false], ['test', null, false]])
    expect(view({ ...base, stepsDone: { verified: 'x' } }).steps!.map((s) => s.done)).toEqual([true, true, false, false])
    expect(view({ ...base, lastInAt: ago(1) })).toMatchObject({ health: { tone: 'success' }, why: null, read: { words: 'Live' } })
    expect(view({ ...base, lastReadError: 'Messages came in with a wrong signature.' })).toMatchObject({ health: { tone: 'danger', words: 'Wrong app secret' }, why: expect.stringContaining('wrong signature') })
  })

  it('the band names each channel once', () => {
    expect(bandHealth([facts({}), facts({ id: 'i', kind: 'INSTAGRAM_API' })], NOW).map((h) => h.name)).toEqual(['Messenger', 'Instagram'])
  })
})
