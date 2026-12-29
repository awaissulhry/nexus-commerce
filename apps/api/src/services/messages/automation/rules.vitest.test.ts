/**
 * Automatic messages — the pure rules: which words, when, and whether at all. One order at a time, no database. Every
 * refusal stands here once; a new one needs its line. Invented shops, names and products only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { blockOf, checkMessage } from '@nexus/shared/message-check'
import { MESSAGE_LANGUAGES } from '@nexus/shared/message-language'
import { RULE_KINDS, type SavedTexts } from '@nexus/shared/messages'
import { decide, twoSizesOf, type LineFacts, type OrderFacts, type RuleFacts } from './decide.js'
import { DEFAULT_RULES, DEFAULT_TEXTS, kindOfNew } from './defaults.js'
import { shortName } from './compose.js'
import { addressGapOf } from './facts.js'
import { dayStart, momentAt, nextMoment } from './hours.js'
import { cameAt, engineHeld, mayGoByItself, sendHeld, shutLocks } from './locks.js'
import { cellState, colourIn, fillText, firstNameOf, hashOf, joined, partsOf, sizeHelp, textFor, untilWords, type TextRow } from './rule-text.js'
import { runAfter } from './run-store.js'

vi.mock('../../../db.js', () => ({ default: {} }))
afterEach(() => { vi.unstubAllEnvs() })

const HOUR = 3_600_000
/** Thu 24 Dec 2026, 09:41 in Italy. */
const NOW = new Date('2026-12-24T08:41:00.000Z')
const at = (h: number) => new Date(NOW.getTime() + h * HOUR)
const line = (over: Partial<LineFacts> = {}): LineFacts => ({ itemId: 'i1', sku: 'T-M', productId: 'p-m', lineId: 'line-1', familyId: 'fam', type: 'OUTERWEAR', name: 'Test jacket', size: 'M', colour: 'Nero', quantity: 1, ...over })
const order = (over: Partial<OrderFacts> = {}): OrderFacts => ({
  id: 'o1', channel: 'SHOPIFY', market: 'IT', route: 'EMAIL', language: 'it', timeZone: 'Europe/Rome', status: 'PROCESSING', paidAt: NOW, importedAt: NOW, shipByDate: at(26), deliveredAt: null, amazonShips: false, left: false, hasLabel: false, wrote: null,
  putAside: false, cancelOpen: false, optedOut: false, noWay: null, company: false, boughtBefore: new Set(), addressGap: null, problemOpen: false, lines: [line()], ...over,
})
const scope = { all: false, types: ['OUTERWEAR'], familyIds: [], lineIds: [], productIds: [], never: [] }
const rule = (over: Partial<RuleFacts> = {}): RuleFacts => ({ ...DEFAULT_RULES.SIZE_CHECK, id: 'r1', scope, texts: [{ level: 'ALL', targetId: '', texts: DEFAULT_TEXTS.SIZE_CHECK, never: false }], ...over })

describe('decide: every reason', () => {
  const no = (o: Partial<OrderFacts>, r: Partial<RuleFacts> = {}) => { const d = decide(rule(r), order(o), NOW); return d.kind === 'NO' ? d.reason : d.kind }
  it('asks: 15 minutes after the payment, the parcel waits until 2 hours before ship-by', () => {
    expect(decide(rule(), order(), NOW)).toMatchObject({ kind: 'ASK', sizes: ['M'], plannedFor: at(0.25), waitUntil: at(24), lastMoment: at(24), text: { level: 'ALL' } })
    expect(decide(rule({ waitHours: 12 }), order(), NOW)).toMatchObject({ waitUntil: at(14) })
  })
  it.each([
    ['AMAZON_SHIPS', { channel: 'AMAZON', amazonShips: true }], ['AMAZON_SHIPS', { channel: 'EBAY', amazonShips: true }], ['CLOSED', { status: 'CANCELLED' }], ['HAS_LEFT', { left: true }], ['HAS_LABEL', { hasLabel: true }],
    ['WROTE_ALREADY', { wrote: 'BUYER' as const }], ['WROTE_ALREADY', { wrote: 'SHOP' as const }], ['PUT_ASIDE', { putAside: true }], ['CANCEL_OPEN', { cancelOpen: true }], ['OPTED_OUT', { optedOut: true }], ['NO_WAY', { noWay: 'No eBay account is linked.' }],
    ['SIZE_BEFORE', { boughtBefore: new Set(['line-1:M']) }], ['NO_SHIP_BY', { shipByDate: null }], ['TOO_LATE', { shipByDate: at(3) }], ['TOO_LATE', { shipByDate: at(-1) }],
  ])('%s', (reason, facts) => { expect(no(facts as Partial<OrderFacts>)).toBe(reason) })
  it('company only when it is ticked; an own text "never" and a product on the "never" list are not asked', () => {
    expect(no({ company: true })).toBe('ASK')
    expect(no({ company: true }, { skipWhen: ['COMPANY'] })).toBe('COMPANY')
    expect(no({}, { scope: { ...scope, never: ['line-1'] } })).toBe('NOT_MINE')
    expect(no({}, { texts: [...rule().texts, { level: 'LINE', targetId: 'line-1', texts: {}, never: true }] })).toBe('NOT_MINE')
  })
  it('no text in the buyer\'s language: nobody is asked', () => {
    expect(decide(rule({ texts: [{ level: 'ALL', targetId: '', texts: { it: { text: 'Ciao?' } }, never: false }] }), order({ language: 'es' }), NOW)).toEqual({ kind: 'NO', reason: 'NO_TEXT', words: 'There is no text in Spanish for this product.' })
  })
  it('a forbidden channel is refused even when a wrong row ticks it', () => {
    expect(no({ channel: 'ETSY' }, { channels: ['ETSY'] })).toBe('CHANNEL_FORBIDS')
    const received = { ...rule(), ...DEFAULT_RULES.ORDER_RECEIVED, scope: { ...scope, all: true }, channels: ['AMAZON'] }
    expect(decide(received, order({ channel: 'AMAZON' }), NOW)).toMatchObject({ kind: 'NO', reason: 'CHANNEL_FORBIDS' })
  })
  it('not its business: another channel, market or product; not paid yet waits; no size is no size question', () => {
    expect(no({ channel: 'WOOCOMMERCE' })).toBe('NOT_MINE')
    expect(no({ market: 'DE' }, { markets: ['IT'] })).toBe('NOT_MINE')
    expect(no({ lines: [line({ type: 'GLOVES' })] })).toBe('NOT_MINE')
    expect(no({ lines: [line({ size: null })] })).toBe('NOT_MINE')
    expect(no({ paidAt: null })).toBe('LATER')
  })
  it('a line without a product waits a day for it, then the log says so', () => {
    const lines = [line({ productId: null, lineId: null, familyId: null, type: null, size: null })]
    expect(no({ lines })).toBe('LATER')
    expect(no({ lines, importedAt: at(-25) })).toBe('NO_PRODUCT')
    // Another line that is in the list is asked at once.
    expect(no({ lines: [...lines, line()] })).toBe('ASK')
  })
  it('two sizes of one product are asked also outside the list, with both sizes', () => {
    const gloves = [line({ type: 'GLOVES', lineId: 'g', productId: 'g-m', size: 'M' }), line({ itemId: 'i2', type: 'GLOVES', lineId: 'g', productId: 'g-l', size: 'L' })]
    expect(decide(rule(), order({ lines: gloves }), NOW)).toMatchObject({ kind: 'ASK', sizes: ['M', 'L'] })
    expect(no({ lines: gloves }, { twoSizes: false })).toBe('NOT_MINE')
    expect(twoSizesOf([gloves[0], { ...gloves[0], itemId: 'i3', size: 'm' }])).toBeNull()
    // Bought M before says nothing about M and L.
    expect(decide(rule(), order({ lines: gloves, boughtBefore: new Set(['g:M']) }), NOW).kind).toBe('ASK')
  })
  it('🔴 night: it waits for the morning of the buyer; too late in the morning → no question, never a late one', () => {
    const night = new Date('2026-12-24T22:30:00.000Z') // 23:30 in Italy
    const paid = { paidAt: night, importedAt: night }
    expect(decide(rule(), order({ ...paid, shipByDate: new Date('2026-12-25T15:00:00Z') }), night)).toMatchObject({ kind: 'ASK', plannedFor: new Date('2026-12-25T07:00:00.000Z') })
    expect(decide(rule(), order({ ...paid, shipByDate: new Date('2026-12-25T09:30:00Z') }), night)).toMatchObject({ kind: 'NO', reason: 'TOO_LATE' })
    // 23:30 in Italy is 22:30 in the United Kingdom: night there too, and its own morning.
    expect(decide(rule(), order({ ...paid, timeZone: 'Europe/London', shipByDate: new Date('2026-12-25T15:00:00Z') }), night)).toMatchObject({ plannedFor: new Date('2026-12-25T08:00:00.000Z') })
  })
  it('address check: only when something is missing; after delivery: not with an open problem, not an old delivery, no wait', () => {
    const address = { ...rule(), ...DEFAULT_RULES.ADDRESS_CHECK, texts: [{ level: 'ALL', targetId: '', texts: DEFAULT_TEXTS.ADDRESS_CHECK, never: false }] }
    expect(decide(address, order(), NOW).kind).toBe('NOT_MINE')
    expect(decide(address, order({ addressGap: 'NUMBER' }), NOW)).toMatchObject({ kind: 'ASK', waitUntil: at(20) })
    const after = { ...rule(), ...DEFAULT_RULES.AFTER_DELIVERY, texts: [{ level: 'ALL', targetId: '', texts: DEFAULT_TEXTS.AFTER_DELIVERY, never: false }] }
    expect(decide(after, order({ left: true, status: 'DELIVERED' }), NOW).kind).toBe('LATER')
    const delivered = { left: true, status: 'DELIVERED', deliveredAt: at(-1), hasLabel: true, wrote: 'BUYER' as const }
    expect(decide(after, order(delivered), NOW)).toMatchObject({ kind: 'ASK', plannedFor: at(71), waitUntil: null })
    expect(decide(after, order({ ...delivered, problemOpen: true }), NOW)).toMatchObject({ kind: 'NO', reason: 'PROBLEM_OPEN' })
    expect(decide(after, order({ ...delivered, deliveredAt: at(-24 * 8) }), NOW).kind).toBe('NOT_MINE')
  })
})

describe('the words', () => {
  const texts = (map: Record<string, string>): SavedTexts => Object.fromEntries(Object.entries(map).map(([l, text]) => [l, { text }]))
  const rows: TextRow[] = [
    { level: 'ALL', targetId: '', texts: texts({ it: 'generale', de: 'allgemein', en: 'general' }), never: false }, { level: 'TYPE', targetId: 'OUTERWEAR', texts: texts({ it: 'giacche', de: 'jacken' }), never: false }, { level: 'LINE', targetId: 'line-1', texts: texts({ it: 'questa' }), never: false },
  ]
  const target = { productId: 'p-m', lineId: 'line-1', familyId: 'fam', type: 'OUTERWEAR' }
  it('the nearest level wins, language by language; a language nobody wrote is Missing', () => {
    expect(['it', 'de', 'en', 'es'].map((l) => { const t = textFor(rows, target, l as 'it'); return t && t !== 'NEVER' ? t.text : t })).toEqual(['questa', 'jacken', 'general', null])
    expect(['it', 'de', 'en', 'es'].map((l) => cellState(rows, target, l as 'it'))).toEqual(['OWN', 'TYPE', 'GENERAL', 'MISSING'])
    expect(textFor([...rows, { level: 'TYPE', targetId: 'OUTERWEAR', texts: {}, never: true }], target, 'it')).toBe('NEVER')
  })
  it('Old: the words it was translated from have changed', () => {
    const own = (it: string): TextRow[] => [{ level: 'LINE', targetId: 'line-1', texts: { it: { text: it }, de: { text: 'Hallo', by: 'AI', from: hashOf('Ciao a tutti') } }, never: false }]
    expect(cellState(own('Ciao  a tutti'), target, 'de')).toBe('OWN')
    expect(cellState(own('Ciao a te'), target, 'de')).toBe('OLD')
  })
  it('an empty part goes with its space and comma; a part the sentence needs is named', () => {
    const v = { 'first name': '', product: 'Giacca Prova', colour: '', size: 'M', 'size help': '', 'answer until': 'venerdì' }
    expect(fillText(DEFAULT_TEXTS.SIZE_CHECK.it!.text, v).text).toBe('Buongiorno, abbiamo ricevuto il suo ordine: Giacca Prova, taglia M. La taglia è giusta? Se sì, non deve fare nulla: spediamo noi. Se desidera un’altra taglia, ci scriva entro venerdì.')
    expect(fillText('{first name}, ciao! Bonjour {first name} ! ¡Hola {first name}!', v).text).toBe('ciao! Bonjour ! ¡Hola!')
    expect(fillText('{first name}: {size}', { ...v, 'first name': 'Ada' }).text).toBe('Ada: M')
    expect(fillText('Taglia {size} {weather}', { size: '' })).toEqual({ text: 'Taglia {size} {weather}', missing: ['size', 'weather'] })
    expect(partsOf('Hi {First name}, {size} {size}')).toEqual(['first name', 'size'])
  })
  it('🔴 every default text, full or with every gap, passes the check of each channel it is offered on', () => {
    for (const kind of RULE_KINDS) for (const language of MESSAGE_LANGUAGES) for (const full of [true, false]) {
      const v = { 'first name': full ? 'Ada' : '', product: 'Test jacket', colour: full ? 'nero' : '', size: 'M', 'size help': full ? 'La M è per 97–102 cm di torace.' : '', 'answer until': '25.12., 10:00', 'order number': '902-1234567-1234567', 'missing part': 'xx' }
      const out = fillText(DEFAULT_TEXTS[kind][language]!.text, v)
      expect(out.missing, `${kind} ${language}`).toEqual([])
      expect(out.text).not.toMatch(/ [,.]|,,| {2}|\{|\u0001/)
      for (const channel of DEFAULT_RULES[kind].channels) expect(blockOf(checkMessage({ text: out.text, route: channel === 'AMAZON' ? 'AMAZON' : channel === 'EBAY' ? 'EBAY' : 'EMAIL', language, proactive: true })), `${kind} ${language} ${channel}`).toBeNull()
    }
  })
  it('names: a first name only when it surely is one', () => {
    expect(['LUCÍA ROMERO', 'anna maria rossi', 'Jean-Luc Prova', 'moto_gino', 'Prova', 'Officina Prova S.r.l.', 'M. Rossi', '', null].map((n) => firstNameOf(n))).toEqual(['Lucía', 'Anna', 'Jean-Luc', '', '', '', '', '', ''])
  })
  it('colours, lists, times and body sizes in the buyer\'s language', () => {
    expect(MESSAGE_LANGUAGES.map((l) => colourIn('Nero', l))).toEqual(['nero', 'schwarz', 'noir', 'negro', 'black'])
    expect(colourIn('Petrolio', 'de')).toBe('Petrolio')
    expect([joined(['M', 'L'], 'it'), joined(['S', 'M', 'L'], 'de'), joined(['M'], 'fr')]).toEqual(['M e L', 'S, M und L', 'M'])
    expect(MESSAGE_LANGUAGES.map((l) => untilWords(new Date('2026-12-25T09:00:00Z'), l, 'Europe/Rome'))).toEqual(['venerdì 25 dicembre alle 10:00', 'Freitag, 25. Dezember, 10:00 Uhr', 'vendredi 25 décembre à 10:00', 'viernes 25 de diciembre a las 10:00', 'Friday 25 December, 10:00'])
    const table = { measures: ['chest', 'height', 'ears'], sizes: [{ name: 'M', chest: [97, 102] as [number, number], height: [172, 179] as [number, number], ears: [1, 2] as [number, number] }, { name: 'L', chest: [103, 108] as [number, number] }] }
    expect(sizeHelp(table, ['m'], 'it')).toBe('La m è per 97–102 cm di torace e 172–179 cm di altezza.')
    expect(sizeHelp(table, ['M', 'L', 'XL'], 'en')).toBe('Size M is for 97–102 cm chest and 172–179 cm height. Size L is for 103–108 cm chest.')
    expect(sizeHelp(null, ['M'], 'it')).toBe('')
    expect(shortName('Giacca moto Prova da uomo, impermeabile, con protezioni CE')).toBe('Giacca moto Prova da uomo')
  })
})

describe('hours', () => {
  const hours = { sendFrom: 8, sendTo: 21, timeZone: 'Europe/Rome' }
  it('inside the hours now, before them today, after them tomorrow; also over the change of the clocks', () => {
    expect(nextMoment(NOW, hours)).toEqual(NOW)
    expect(nextMoment(new Date('2026-12-24T03:00:00Z'), hours)).toEqual(new Date('2026-12-24T07:00:00Z'))
    expect(nextMoment(new Date('2026-12-31T20:00:00Z'), hours)).toEqual(new Date('2027-01-01T07:00:00Z'))
    expect(nextMoment(new Date('2026-03-28T22:00:00Z'), hours)).toEqual(new Date('2026-03-29T06:00:00Z'))
    expect(momentAt(2026, 10, 25, 8, 'Europe/Rome')).toEqual(new Date('2026-10-25T07:00:00Z'))
    expect(dayStart(new Date('2026-12-24T23:30:00Z'))).toEqual(new Date('2026-12-24T23:00:00Z'))
  })
})

describe('an address that is not complete', () => {
  const gap = (shippingAddress: object, channel = 'EBAY') => addressGapOf({ channel: channel as never, shippingAddress: shippingAddress as never, shippingAddressOverride: null, customerName: 'x' })
  it('no house number, then no phone; "s.n.c." and a house name are fine; Amazon is never judged', () => {
    expect(gap({ addressLine1: 'Via Prova', phone: '1', countryCode: 'IT' })).toBe('NUMBER')
    expect(gap({ addressLine1: 'Via Prova', addressLine2: 'int. 5', phone: '1', countryCode: 'IT' })).toBeNull()
    expect(gap({ addressLine1: 'Via Prova snc', phone: '1', countryCode: 'IT' })).toBeNull()
    expect(gap({ addressLine1: 'Rose Cottage', phone: '1', countryCode: 'GB' })).toBeNull()
    expect(gap({ addressLine1: 'Via Prova 1', countryCode: 'IT' })).toBe('PHONE')
    expect(gap({}, 'EBAY')).toBeNull()
    expect(gap({ AddressLine1: 'Via Prova' }, 'AMAZON')).toBeNull()
  })
})

describe('🔴 the four locks', () => {
  const rule = { isOn: true, mode: 'INHERIT', sendYesAt: NOW }
  const open = { automation: 'SEND', sendYesAt: NOW, pausedAt: null, rule, open: true }
  const LINES = ['NEXUS_ENABLE_MESSAGE_AUTOMATION_SEND', 'NEXUS_ENABLE_MESSAGE_AUTOMATION']
  beforeEach(() => { for (const name of LINES) vi.stubEnv(name, '') })
  it('as it is born, all that a person can open is shut; the server says nothing and stops nothing', () => {
    expect(shutLocks({ automation: 'OFF', sendYesAt: null, pausedAt: null, rule: { isOn: false, mode: 'INHERIT', sendYesAt: null }, open: false })).toEqual(['PAGE', 'YES', 'WAY'])
    expect([sendHeld(), engineHeld()]).toEqual([null, null])
  })
  it('each one alone stops it', () => {
    expect([shutLocks(open), mayGoByItself(open, NOW)]).toEqual([[], true])
    for (const [name, change, lock] of [
      ['drafts first', { automation: 'DRAFT' }, 'PAGE'], ['paused', { pausedAt: NOW }, 'PAGE'], ['the message is off', { rule: { ...rule, isOn: false } }, 'PAGE'], ['this message: drafts first', { rule: { ...rule, mode: 'DRAFT' } }, 'PAGE'],
      ['no yes', { sendYesAt: null }, 'YES'], ['no yes for this message', { rule: { ...rule, sendYesAt: null } }, 'YES'], ['the channel is off', { open: false }, 'WAY'],
    ] as const) { expect(shutLocks({ ...open, ...change }), name).toEqual([lock]); expect(mayGoByItself({ ...open, ...change }, NOW), name).toBe(false) }
    for (const name of LINES) for (const no of ['0', 'false', 'off']) { vi.stubEnv(name, no); expect(shutLocks(open), name).toEqual(['SERVER']); expect(sendHeld()).toMatch(/server/); vi.stubEnv(name, '') }
  })
  it('only an order that came in after both yeses', () => {
    expect([at(-1), NOW, at(1)].map((cameAt) => mayGoByItself(open, cameAt))).toEqual([false, true, true])
    expect(mayGoByItself({ ...open, rule: { ...rule, sendYesAt: at(2) } }, at(1))).toBe(false)
    expect([cameAt({ createdAt: at(1), purchaseDate: at(-3), paidAt: null }), cameAt({ createdAt: at(1), purchaseDate: null, paidAt: null })]).toEqual([at(-3), at(1)])
  })
})

describe('small things', () => {
  it('a run follows its message: sent, refused by the channel; our own switches are no refusal', () => {
    const after = (state: string, status: string, errorCode: string | null = null) => runAfter(state, { status, error: 'Amazon: no', errorCode })?.state ?? null
    expect([after('DRAFT', 'SENT'), after('REFUSED', 'SENT'), after('SENT', 'SENT'), after('SKIPPED', 'SENT')]).toEqual(['SENT', 'SENT', null, null])
    expect([after('DRAFT', 'FAILED', 'NOT_ALLOWED'), after('DRAFT', 'SUPPRESSED'), after('DRAFT', 'FAILED', 'BROKE'), after('DRAFT', 'DRY_RUN', 'SENDING_OFF'), after('DRAFT', 'QUEUED')]).toEqual(['REFUSED', 'REFUSED', null, null, null])
  })
  it('only the four known kinds have a default', () => { expect(['new:SIZE_CHECK', 'new:toString', 'SIZE_CHECK', 'cmx'].map(kindOfNew)).toEqual(['SIZE_CHECK', null, null, null]) })
})
