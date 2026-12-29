import { describe, expect, it } from 'vitest'
import type { AutomationView, RuleView, RunView, SendAsk, SendAskKind, TextWindowView } from '@nexus/shared/messages'
import { channelsOf, delayWords, hasDrafts, holdWords, missingWords, mostChoices, ownerHeld, pageNumbers, promises, putPart, ruleCells, ruleChanges, ruleProblem, runLine, runPress, runTime, savesOf, shownText, sourceLanguage, startLevel, startTicks, stateWords, yesHeld, type Drafts } from './automaticModel'

const NOW = new Date('2026-12-24T09:00:00.000Z')
const scope = { all: false, types: ['OUTERWEAR'], familyIds: [], lineIds: [], productIds: [], never: [] }
const rule = (over: Partial<RuleView> = {}): RuleView => ({
  id: 'r', kind: 'SIZE_CHECK', name: 'Size check', isOn: true, mode: 'INHERIT', channels: ['AMAZON', 'EBAY'], markets: [], startsAt: 'PAID', delayMinutes: 15, scope, twoSizes: true, waitHours: 2, onSilence: 'SHIP', skipWhen: [], sendFrom: 8, sendTo: 21, dailyCap: 20, version: 1,
  numbers: { sent: 0, answered: 0, changed: 0 }, returns: { before: null, after: null }, products: 7, covers: ['Outerwear'], missing: 0, ...over,
})
const state = (over: Partial<AutomationView['state']> = {}): AutomationView['state'] => ({ mode: 'DRAFT', pausedAt: null, pausedBy: null, sendYesAt: null, ...over })

describe('the state and the numbers', () => {
  it('says what goes out, and who paused it; Off wins over a pause', () => {
    expect([stateWords(state()).title, stateWords(state({ mode: 'OFF', pausedAt: 'x' })).title, stateWords(state({ mode: 'SEND' })).title]).toEqual(['On · writes drafts first', 'Off', 'On · sends by itself'])
    expect(stateWords(state({ pausedAt: 'x', pausedBy: 'Test person' })).words).toContain('By Test person.')
  })
  it('by itself: how many went today; paused by Nexus itself: why', () => {
    expect(stateWords(state({ mode: 'SEND', today: { sent: 3, most: 10, refused: 0 } })).words).toBe('Today 3 of at most 10. You see each one in the list below.')
    expect(stateWords(state({ mode: 'SEND', pausedAt: 'x', pausedWhy: '3 messages did not go.' }))).toMatchObject({ title: 'Nexus paused itself', words: '3 messages did not go. Look at the red lines below.', look: 'paused' })
  })
  it('🔴 what keeps the messages here is said: a choice that never ran, a channel that is off', () => {
    expect([holdWords(state()), holdWords(state({ mode: 'OFF' })), holdWords(state({ pausedAt: 'x', shut: ['eBay'] }))]).toEqual([null, null, null])
    expect(holdWords(state({ mode: 'OFF', asleep: 'DRAFT' }))!.words).toContain('“Drafts first” before, but it never ran')
    expect(holdWords(state({ shut: ['eBay'] }))).toMatchObject({ title: 'Answers from Nexus are off for eBay.', words: expect.stringContaining('Switch it on first'), settings: true })
    expect(holdWords(state({ shut: ['Amazon', 'eBay', 'Shopify'] }))!.title).toBe('Answers from Nexus are off for Amazon, eBay and Shopify.')
    expect(holdWords(state({ engineHeld: 'The server stops it.', shut: ['eBay'] }))).toMatchObject({ words: 'The server stops it.', settings: false })
  })
  it('only an owner opens "Sends by itself"', () => {
    expect([ownerHeld(state({ isOwner: true })), ownerHeld(state({ isOwner: false })), ownerHeld(state({ isOwner: true, sendHeld: 'The server stops it.' }))]).toEqual([null, 'Only an owner can let messages go by themselves.', 'The server stops it.'])
  })
  it('an unknown number says so; percent only of something', () => {
    expect(pageNumbers([rule()]).map((n) => [n.value, n.more])).toEqual([['0', null], ['0', null], ['0', null], ['Not known yet', null]])
    const numbers = pageNumbers([rule({ numbers: { sent: 40, answered: 20, changed: 4 }, returns: { before: 11, after: 6 } }), rule({ kind: 'AFTER_DELIVERY', numbers: { sent: 10, answered: 5, changed: null } })])
    expect(numbers.map((n) => [n.value, n.more, n.before ?? null])).toEqual([['50', null, null], ['25', '50 %', null], ['4', '10 %', null], ['6 %', null, '11 %']])
  })
})

describe('a rule as words', () => {
  it('the size check with its products, its wait and its result', () => {
    expect(ruleCells(rule())).toMatchObject({ when: { a: 'Order is paid', b: 'also 2 sizes of 1 product' }, products: { a: 'Outerwear', b: '7 products' }, wait: { a: '2 h before ship-by', b: 'then ships as ordered' }, result: null, returns: null })
    expect(ruleCells(rule({ numbers: { sent: 9, answered: 4, changed: 2 }, returns: { before: 11, after: 6 } }))).toMatchObject({ result: { a: '2 took another size', b: '4 of 9 answered' }, returns: { before: '11 %', after: '6 %' } })
    expect(ruleCells(rule({ covers: [], products: 0 })).products.a).toBe('Only orders with 2 sizes')
    expect(ruleCells(rule({ covers: [], products: 0, twoSizes: false })).products.a).toBe('No product is picked')
  })
  it('the other kinds; a forbidden channel has its reason', () => {
    expect(ruleCells(rule({ kind: 'AFTER_DELIVERY', delayMinutes: 3 * 1440, waitHours: null }))).toMatchObject({ when: { a: '3 days after delivery' }, wait: { a: 'It does not wait', b: 'the parcel is there' } })
    expect(ruleCells(rule({ kind: 'ADDRESS_CHECK', waitHours: 6, onSilence: 'TELL_ME' })).wait).toEqual({ a: '6 h before ship-by', b: 'then it tells you' })
    expect(channelsOf(rule()).map((c) => [c.channel, c.state, !!c.why])).toEqual([['AMAZON', 'yes', false], ['EBAY', 'yes', false], ['SHOPIFY', 'off', false], ['ETSY', 'no', true]])
    expect([0, 15, 60, 120, 1440].map(delayWords)).toEqual(['at once', '15 min later', '1 hour later', '2 hours later', '1 day later'])
  })
  it('sends only what changed, and says what is missing', () => {
    expect(ruleChanges(rule(), rule({ waitHours: 6, version: 9 }))).toEqual({ waitHours: 6 })
    expect(ruleProblem(rule())).toBeNull()
    expect([ruleProblem(rule({ channels: [] })), ruleProblem(rule({ sendFrom: 21 })), ruleProblem(rule({ name: ' ' })), ruleProblem(rule({ twoSizes: false, scope: { ...scope, types: [] } }))].every(Boolean)).toBe(true)
  })
})

describe('🔴 before "Sends by itself"', () => {
  const kind = (over: Partial<SendAskKind> = {}): SendAskKind => ({ id: 'a', name: 'Size check', stamp: 's', isOn: true, yes: false, held: null, week: 3, sent: 2, changed: 0, stopped: 0, hours: '', channels: [], drafts: [], ...over })
  const ask = (over: Partial<SendAsk> = {}): SendAsk => ({ kinds: [kind()], most: 10, mostEver: 200, waiting: 0, refusals: 3, held: null, readAt: '2026-12-24T09:00:00.000Z', ...over })
  it('nothing is ticked for the owner; only what goes already stays ticked', () => {
    expect([...startTicks(ask())]).toEqual([])
    expect([...startTicks(ask({ kinds: [kind({ yes: true }), kind({ id: 'b' }), kind({ id: 'c', yes: true, held: 'It was changed.' })] }))]).toEqual(['a'])
  })
  it('the yes waits for the window, for a tick, and for something to read', () => {
    expect(yesHeld(null, new Set())).toMatch(/being read/)
    expect(yesHeld(ask(), new Set())).toMatch(/Tick at least one/)
    expect(yesHeld(ask({ kinds: [kind({ held: 'Nothing to read yet.' })] }), new Set(['a']))).toMatch(/Tick at least one/)
    expect(yesHeld(ask({ held: 'First read some drafts.' }), new Set(['a']))).toBe('First read some drafts.')
    expect(yesHeld(ask(), new Set(['a']))).toBeNull()
  })
  it('the choices of the day never pass the most, and hold the number that stands', () => {
    expect(mostChoices(7, 200).map((c) => c.value)).toEqual(['1', '5', '7', '10', '20', '50', '100', '200'])
    expect(mostChoices(10, 20).map((c) => c.value)).toEqual(['1', '5', '10', '20'])
  })
  it('the promises count the drafts of today and name the brake', () => {
    expect(promises(ask())[0]).toBe('Only for orders that come in after your yes.')
    expect(promises(ask({ waiting: 1 }))[0]).toBe('Only for orders that come in after your yes. The draft of today stays a draft: you send it.')
    expect(promises(ask({ waiting: 4 }))[0]).toContain('The 4 drafts of today stay drafts: you send them.')
    expect(promises(ask()).join(' ')).toMatch(/One order gets one message by itself, never two\..*When 3 messages of one day do not go, Nexus stops by itself/)
  })
  it('a rule says whether it goes by itself', () => {
    expect([ruleCells(rule()).what, ruleCells(rule({ alone: { yes: true, at: null, words: 'Goes by itself' } })).what, ruleCells(rule({ alone: { yes: false, at: null, words: 'Drafts: no yes yet' } })).what]).toEqual(['Asks: is this the right size?', 'Goes by itself', 'Drafts: no yes yet'])
  })
})

describe('one line of the log', () => {
  const run = (over: Partial<RunView>): RunView => ({ id: 'x', kind: 'SIZE_CHECK', rule: 'Size check', orderId: 'o', orderNumber: '1', threadId: 't', channel: 'EBAY', marketplace: 'IT', buyer: 'Test', product: 'Jacket · M', state: 'DRAFT', at: null, words: 'Waits for you', reason: null, answer: null, answerSize: null, ...over })
  it('the time and the button follow the state', () => {
    expect([runTime(run({ lastMoment: '2026-12-25T09:00:00Z' }), NOW), runTime(run({ state: 'PLANNED', at: '2026-12-24T09:15:00Z' }), NOW), runTime(run({ state: 'SENT', at: '2026-12-23T21:10:00Z' }), NOW), runTime(run({ state: 'SENT', at: '2026-12-24T07:56:00Z' }), NOW)]).toEqual(['until tomorrow 10:00', 'Comes today 10:15', 'Yesterday 22:10', '08:56'])
    expect([run({}), run({ words: 'Not sent: sending is off' }), run({ words: 'Goes out now' }), run({ state: 'PLANNED' }), run({ state: 'SENT' }), run({ state: 'SKIPPED', threadId: null })].map(runPress)).toEqual(['send', 'again', 'open', 'stop', 'open', null])
    expect([runLine(run({})), runLine(run({ state: 'SKIPPED', reason: 'Amazon ships it.' }))]).toEqual(['Size check · Jacket · M', 'Amazon ships it.'])
    // By itself: it can be stopped in its 10 seconds, and a draft of that time says why it did not go.
    expect([runPress(run({ words: 'Goes out now', alone: true })), runLine(run({ state: 'SENT', alone: true })), runLine(run({ reason: 'This order came in before the yes.' }))]).toEqual(['stop', 'Size check · Jacket · M · by itself', 'Size check · Jacket · M. This order came in before the yes.'])
  })
})

describe('the words of one product', () => {
  const level = (l: string, texts: Record<string, string>, old: string[] = []) => ({ level: l, targetId: l, name: l, texts: Object.fromEntries(Object.entries(texts).map(([k, text]) => [k, { text }])), never: false, old, changedAt: null, changedBy: null, version: `v-${l}` })
  const levels = [level('LINE', { de: 'eigen' }, ['de']), level('TYPE', { it: 'tipo' }), level('ALL', { it: 'gen', de: 'allg', en: 'general' })] as unknown as TextWindowView['levels']
  it('shows the own words, else those of the next level; a change counts at once for the levels below', () => {
    expect(shownText(levels, {}, 'LINE', 'de')).toEqual({ text: 'eigen', level: 'LINE', own: true, old: true })
    expect(shownText(levels, {}, 'LINE', 'it')).toEqual({ text: 'tipo', level: 'TYPE', own: false, old: false })
    expect(shownText(levels, {}, 'LINE', 'es')).toEqual({ text: '', level: null, own: false, old: false })
    expect([startLevel(levels, 'de'), startLevel(levels, 'it'), startLevel(levels, 'en'), startLevel(levels, 'es')]).toEqual(['LINE', 'TYPE', 'ALL', 'LINE'])
    const drafts: Drafts = { LINE: { de: null }, ALL: { de: { text: 'neu', by: 'PERSON', fromLanguage: null } } }
    expect(shownText(levels, drafts, 'LINE', 'de')).toMatchObject({ text: 'neu', level: 'ALL', own: false })
    expect(savesOf(levels, drafts).map((x) => [x.level, x.version])).toEqual([['LINE', 'v-LINE'], ['ALL', 'v-ALL']])
    expect([hasDrafts({}), hasDrafts({ LINE: {} }), hasDrafts(drafts)]).toEqual([false, false, true])
  })
  it('translates from Italian when it is there', () => {
    expect([sourceLanguage(levels, {}, 'LINE'), sourceLanguage(levels, {}, 'LINE', 'it'), sourceLanguage([level('ALL', {})] as never, {}, 'ALL')]).toEqual(['it', 'de', null])
  })
  it('puts a part in at the cursor, and names the missing languages', () => {
    expect(putPart('Ciao', 4, 'first name')).toEqual({ text: 'Ciao {first name}', cursor: 17 })
    expect(putPart('Ciao , ok', 5, 'size')).toEqual({ text: 'Ciao {size}, ok', cursor: 11 })
    expect(missingWords({ states: { it: 'OWN', de: 'OLD', fr: 'MISSING', es: 'MISSING', en: 'GENERAL' } })).toBe('Missing: French, Spanish. Old: German')
  })
})
