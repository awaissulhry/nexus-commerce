/** Messages — what the page says about an account (services/messages/source-health.ts). Pure; invented names only. */
import { describe, expect, it } from 'vitest'
import { healthOf, sourceView, type SourceFacts } from './source-health.js'

const NOW = new Date('2027-01-07T12:00:00Z')
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000)
const facts = (over: Partial<SourceFacts> = {}): SourceFacts => ({
  id: 's', kind: 'EBAY_API', label: 'Main shop', isOn: true, lastInAt: null, lastReadAt: ago(3), lastReadError: null, lastFailureAt: null, lastFailureWords: null, silentAfterHours: 48, connectionStatus: 'connected', hasRight: true, readOn: true,
  connectionId: 'c', markets: [], address: null, sendingAddress: null, stepsDone: {}, testAskedAt: null, testOkAt: null, signInName: 'test_shop', sendOn: false, shopSender: 'hello@example.test', ...over,
})
const amazon = (over: Partial<SourceFacts> = {}) => facts({ kind: 'AMAZON_MAIL', label: 'Main', markets: ['UK'], hasRight: undefined, lastReadAt: null, address: 'uk-1@in.example.test', sendingAddress: 'answers@example.test', ...over })

describe('eBay: the read every 5 minutes', () => {
  it.each([
    ['read a moment ago', {}, 'success', 'last read 3 min ago'],
    ['one read failed: not red yet', { lastReadAt: ago(6), lastReadError: 'x' }, 'success', 'last read 6 min ago'],
    ['two reads failed', { lastReadAt: ago(11), lastReadError: 'x' }, 'danger', 'The last read broke'],
    ['never read, and the first one failed', { lastReadAt: null, lastReadError: 'x' }, 'danger', 'The last read broke'],
    ['nobody read for an hour', { lastReadAt: ago(65) }, 'warning', 'Silent: last read 1 h ago'],
    ['switched off at the server', { readOn: false, lastReadAt: null }, 'neutral', 'Reading is switched off'],
    ['switched off, but read a moment ago: the fact speaks', { readOn: false }, 'success', 'last read 3 min ago'],
    ['the right is missing', { hasRight: false }, 'warning', 'Connect again'],
    ['the sign-in ended', { connectionStatus: 'needs_reauth', hasRight: false }, 'danger', 'The sign-in ended'],
  ] as const)('%s', (_name, over, tone, words) => expect(healthOf(facts(over), NOW)).toMatchObject({ tone, words }))

  it('says what it reads and sends, and "Live" only when eBay really told us', () => {
    expect(sourceView(facts(), NOW)).toMatchObject({ place: 'test_shop', read: { words: 'Every 5 minutes', live: false }, send: { words: 'eBay Messages', detail: 'Sending is switched off' }, steps: [], why: null, action: { kind: 'TEST', held: null } })
    expect(sourceView(facts({ pushed: true, sendOn: true }), NOW)).toMatchObject({ read: { words: 'Live', detail: 'eBay tells us at once', live: true }, send: { detail: 'Text; no outside links' } })
  })
  it('without the right: one step, one button, and why', () => {
    expect(sourceView(facts({ hasRight: false }), NOW)).toMatchObject({ read: { words: 'Not yet', detail: 'The right to read is missing' }, send: { words: 'Not yet' }, steps: [{ id: 'connect', done: false }], action: { kind: 'CONNECT', words: 'Connect again' }, why: expect.stringContaining('Listings and stock go on') })
  })
})

describe('mail', () => {
  it('Amazon before the first mail: three steps with the two addresses to copy, and the way to Amazon UK', () => {
    const view = sourceView(amazon(), NOW)
    expect(view).toMatchObject({ place: 'United Kingdom', read: { words: 'Not yet', detail: 'No mail came in' }, action: { kind: 'OPEN', words: 'Open Amazon UK', url: 'https://sellercentral.amazon.co.uk/' }, health: { tone: 'neutral', words: 'No mail yet' } })
    expect(view.steps!.map((s) => [s.id, s.copy, s.done])).toEqual([['sending', 'answers@example.test', false], ['reading', 'uk-1@in.example.test', false], ['test', null, false]])
  })
  it('a mail that came in proves the forward; the sending address needs a person', () => {
    const came = amazon({ lastInAt: ago(7) })
    expect(sourceView(came, NOW).steps!.map((s) => s.done)).toEqual([false, true, true])
    expect(sourceView({ ...came, stepsDone: { sending: '2027-01-07T11:00:00Z' } }, NOW)).toMatchObject({ send: { words: 'By e-mail through Amazon' }, action: { kind: 'TEST' }, why: null })
  })
  it('silent, waiting, lost, refused: each says it, the worst first', () => {
    expect(healthOf(amazon({ lastInAt: ago(60 * 72) }), NOW)).toMatchObject({ tone: 'warning', words: 'Silent: last mail 3 days ago' })
    expect(healthOf(amazon({ lastInAt: ago(5), waiting: 3, readOn: false }), NOW)).toMatchObject({ tone: 'warning', words: '3 mails wait: reading is switched off' })
    expect(healthOf(amazon({ lastInAt: ago(5), waiting: 3, lost: 1 }), NOW)).toMatchObject({ tone: 'danger', words: '1 mail could not be read' })
    expect(sourceView(amazon({ lastInAt: ago(5), lost: 1, lastFailureAt: ago(18), lastFailureWords: 'Not permitted' }), NOW)).toMatchObject({ health: { tone: 'danger', words: 'Answer refused 18 min ago' }, why: 'Amazon refused an answer: “Not permitted”' })
  })
  it('a sign-in of the shop that ended does not stop the mails', () => {
    expect(healthOf(amazon({ lastInAt: ago(5), connectionStatus: 'needs_reauth' }), NOW).tone).toBe('success')
  })
  it('Etsy is read only; nothing set up yet has one button', () => {
    expect(sourceView(facts({ kind: 'ETSY_MAIL', address: 'etsy-1@in.example.test', lastInAt: ago(90) }), NOW)).toMatchObject({ health: { tone: 'locked' }, send: { words: 'Only inside Etsy', locked: true } })
    expect(sourceView(facts({ kind: 'SHOP_MAIL', notSetUp: true, lastReadAt: null }), NOW)).toMatchObject({ health: { words: 'Not set up yet' }, steps: [], action: { kind: 'SETUP', words: 'Set up', held: null } })
    // Without a receiving domain the button is grey, and the row says why before the press.
    expect(sourceView(facts({ kind: 'SHOP_MAIL', notSetUp: true, mailReady: false }), NOW)).toMatchObject({ why: expect.stringContaining('Settings › Mail'), action: { held: expect.stringContaining('Settings › Mail') } })
  })
})

describe('Instagram, Messenger, WhatsApp', () => {
  const insta = (over: Partial<SourceFacts> = {}) => facts({ kind: 'INSTAGRAM_API', label: '@test_riders', sendOn: true, people: 0, missingRights: [], ...over })
  const whatsApp = (over: Partial<SourceFacts> = {}) => facts({ kind: 'WHATSAPP_API', label: 'WhatsApp', hasRight: undefined, lastReadAt: null, address: 'wa-0', door: { url: 'https://api.example.test/webhooks/whatsapp/wa-0', word: 'word-0' }, ...over })
  it('nobody can know whether Meta has checked the app: the row says so and how to try it, until more people wrote than an app has testers', () => {
    expect(sourceView(insta(), NOW)).toMatchObject({ health: { tone: 'success' }, send: { words: 'Into Instagram', detail: '24 h, then 6 days by hand' }, why: expect.stringContaining('Meta tells no program'), steps: [{ id: 'review', by: 'PERSON', done: false }] })
    expect(sourceView(insta({ people: 5 }), NOW)).toMatchObject({ why: null, steps: [{ done: true }] })
  })
  it('a key without the right, or one that ended, is said before an answer that was refused earlier', () => {
    const refused = { lastFailureAt: ago(18), lastFailureWords: 'This person cannot be reached.' }
    expect(sourceView(insta(refused), NOW)).toMatchObject({ health: { words: 'Answer refused 18 min ago' }, read: { words: 'Every 5 minutes' }, why: 'An answer did not go out. This person cannot be reached.' })
    expect(sourceView(insta({ ...refused, hasRight: false, missingRights: ['instagram_manage_messages'] }), NOW)).toMatchObject({ health: { words: 'A right is missing' }, why: expect.stringContaining('instagram_manage_messages. Ads go on.'), steps: [{ id: 'right', copy: expect.stringContaining('instagram_manage_messages') }] })
    expect(sourceView(insta({ ...refused, connectionStatus: 'needs_reauth' }), NOW)).toMatchObject({ health: { tone: 'danger', words: 'The sign-in ended' }, why: expect.stringContaining('no answer goes out') })
  })
  it('WhatsApp: four steps to do at Meta, no mail address, and no promise that Nexus answers there', () => {
    expect(sourceView(whatsApp({ notSetUp: true }), NOW)).toMatchObject({ health: { tone: 'neutral', words: 'Not set up' }, why: null, steps: [], action: { kind: 'SETUP', held: null } })
    expect(sourceView(whatsApp({ notSetUp: true, door: null }), NOW)).toMatchObject({ action: { held: expect.stringContaining('no public address') } })
    const view = sourceView(whatsApp(), NOW)
    expect(view).toMatchObject({ address: null, send: { words: 'Only in WhatsApp', locked: true }, why: expect.stringContaining('cannot answer them yet') })
    expect(view.steps!.map((s) => [s.id, s.copy, s.done])).toEqual([['address', 'https://api.example.test/webhooks/whatsapp/wa-0', false], ['word', 'word-0', false], ['fields', null, false], ['test', null, false]])
    expect(sourceView(whatsApp({ stepsDone: { verified: ago(9).toISOString() } }), NOW).steps!.map((s) => s.done)).toEqual([true, true, false, false])
    expect(sourceView(whatsApp({ lastInAt: ago(5) }), NOW)).toMatchObject({ health: { tone: 'success', words: 'last message 5 min ago' }, why: null, read: { live: true } })
  })
})
