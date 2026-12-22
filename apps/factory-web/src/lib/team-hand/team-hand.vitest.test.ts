import { describe, expect, it } from 'vitest'
import { ON_BEHALF_REASON_CODES } from '@nexus/factory-domain/production/onbehalf/rules'
import { LOCALES } from '../i18n/locales'
import { CATALOGUE, createTranslator, messagesFor, URDU } from '../i18n/messages'
import { ActKeys } from './act-keys'
import { basketPieces, handActsOf, handPeopleOf, handPersonOf, handReasonOf, handShortName, HAND_HELD, HAND_REASONS, stepPieces, takeBackCount, takeBackOf, takeBackRows, takenBackOf, type HandBasket, type HandRowRead, type HandTeamRead } from './model'
import { doneForRequest, giveBasketRequest, giveOrderRequest, orderGivenCounts, readOrderGiven, giveStepRequest, reassignRequest, startForPayload, startForRequest, takeBackOrderRequest, takeBackRequest, undoDoneForRequest, undoGiveOrderRequest, undoStartForRequest, widerOverride } from './requests'
import { basketLine, forHeld, goOf, HAND_ACTS_NS, heldLines, personLine, stillWholeLine } from './words'

/**
 * S5 N25 — the person window's shared part (the team leader's phone and the office): what a person has, the acts and why one is held, the
 * requests and the words. Made-up people, baskets and times.
 */

const row = (code: string, extra: Partial<HandRowRead> = {}): HandRowRead => ({ bundleId: `bnd-${code}`, code, picture: null, label: 'Knee slider', pieces: 40, step: { operationId: 'op-8', department: null }, state: 'WAITING', givenTo: null, ...extra })
const give = (name: string, extra: Partial<NonNullable<HandRowRead['givenTo']>> = {}) => ({ name, mine: false, assignmentId: 'as-1', version: 3, wholeStep: false, at: '2026-12-17T09:02:00.000Z', by: 'Tilde Lead', ...extra })
const TEAM: HandTeamRead = {
  team: { name: 'Team Tilde' },
  orders: [
    { salesOrderId: 'so-1', baskets: [row('B-1', { givenTo: give('Omar One') }), row('B-2', { givenTo: give('Omar One', { assignmentId: 'as-2', version: 1 }) }), row('B-3', { state: 'WORKING' })] },
    { salesOrderId: 'so-2', baskets: [row('B-4', { state: 'PAUSED', pieces: null }), row('B-5')] },
  ],
  people: [
    { key: 'w-me', name: 'Tilde Lead', holds: null, working: [], given: [], signedIn: true, signedInAt: '2026-12-17T06:50:00.000Z' },
    { key: 'w-1', name: 'Petra Printer', holds: { bundleId: 'bnd-B-3', code: 'B-3' }, working: ['B-3', 'B-4'], given: [], signedIn: true, signedInAt: null },
    { key: 'w-2', name: 'Omar One', holds: null, working: [], given: ['B-1', 'B-2'], signedIn: true, signedInAt: '2026-12-17T06:58:00.000Z' },
    { key: 'w-3', name: 'Stan Stitcher', holds: null, working: [], given: [], signedIn: true, signedInAt: null },
    { key: 'w-4', name: 'Wasim Away', holds: null, working: [], given: [], signedIn: false, signedInAt: null },
    { key: 'member-9', name: null, holds: null },
  ],
}
const t = createTranslator('en', messagesFor('en', [HAND_ACTS_NS])[HAND_ACTS_NS]!)
const timeOf = (iso: string) => iso.slice(11, 16)

describe('S5 N25 — Who has what', () => {
  it('codes, never a count: working (paused marked), given, free, not signed in; the reader last; a person with no name is left out', () => {
    const people = handPeopleOf(TEAM, 'w-me')
    expect(people.map((person) => person.label)).toEqual(['Petra', 'Omar', 'Stan', 'Wasim', 'Tilde'])
    expect(people[0]).toMatchObject({ working: [{ code: 'B-3', paused: false }, { code: 'B-4', paused: true }], given: [], free: false, away: false, mine: false })
    expect(people[1]).toMatchObject({ working: [], given: ['B-1', 'B-2'], free: false })
    expect(people[2]).toMatchObject({ free: true, away: false })
    expect(people[3]).toMatchObject({ free: false, away: true })
    expect(people[4]).toMatchObject({ mine: true, free: true })
    for (const person of people) for (const value of Object.values(person)) expect(typeof value).not.toBe('number')
  })

  it('an older server names only who holds a basket: read as working; nobody is called away', () => {
    const [first, second] = handPeopleOf({ ...TEAM, people: [{ key: 'w-1', name: 'Petra Printer', holds: { bundleId: 'bnd-B-3', code: 'B-3' } }, { key: 'w-3', name: 'Stan Stitcher', holds: null }] }, null)
    expect(first!.working).toEqual([{ code: 'B-3', paused: false }])
    expect(second).toMatchObject({ free: true, away: false })
  })

  it('two people with one first name are told apart by the whole name', () => {
    expect(handShortName('Omar One', ['Omar One', 'Omar Two'])).toBe('Omar One')
    expect(handShortName('Omar One', ['Omar One', 'Petra Printer', null])).toBe('Omar')
  })
})

describe('S5 N25 — one person', () => {
  it('their baskets: what they work on first, then what was given, each with its give', () => {
    const omar = handPersonOf(TEAM, 'w-2', 'w-me')!
    expect(omar.baskets.map((basket) => [basket.code, basket.state, basket.give?.assignmentId])).toEqual([['B-1', 'GIVEN', 'as-1'], ['B-2', 'GIVEN', 'as-2']])
    const petra = handPersonOf(TEAM, 'w-1', 'w-me')!
    expect(petra.baskets.map((basket) => [basket.code, basket.state, basket.give])).toEqual([['B-3', 'WORKING', null], ['B-4', 'PAUSED', null]])
    expect(handPersonOf(TEAM, 'member-9', 'w-me')).toBeNull()
    expect(handPersonOf(TEAM, 'nobody', 'w-me')).toBeNull()
  })

  it('a basket they work on that was given to them keeps its give (Take back works); not when two people share the name', () => {
    const working: HandTeamRead = { ...TEAM, orders: [{ salesOrderId: 'so-1', baskets: [row('B-3', { state: 'WORKING', givenTo: give('Petra Printer') })] }] }
    expect(handPersonOf(working, 'w-1', null)!.baskets[0]!.give?.assignmentId).toBe('as-1')
    const twins = { ...working, people: [...working.people, { key: 'w-7', name: 'Petra Printer', holds: null }] }
    expect(handPersonOf(twins, 'w-1', null)!.baskets[0]!.give).toBeNull()
  })

  it('the head line and each basket\'s line say who and when, the office when nobody is named', () => {
    const omar = handPersonOf(TEAM, 'w-2', 'w-me')!
    expect(personLine(omar, t, timeOf)).toBe('Team Tilde · signed in 06:58')
    expect(personLine({ team: 'Team Tilde', signedIn: false, signedInAt: null }, t, timeOf)).toBe('Team Tilde · not signed in today')
    expect(personLine({ team: 'Team Tilde', signedIn: true, signedInAt: null }, t, timeOf)).toBe('Team Tilde')
    expect(basketLine(omar.baskets[0]!, t, timeOf)).toBe('Given by Tilde 09:02 · not started')
    expect(basketLine({ state: 'WORKING', give: { ...omar.baskets[0]!.give!, by: null } }, t, timeOf)).toBe('Given by the office 09:02 · works on it now')
    expect(basketLine({ state: 'GIVEN', give: { ...omar.baskets[0]!.give!, at: null } }, t, timeOf)).toBe('Given today · not started')
    expect(basketLine({ state: 'PAUSED', give: null }, t, timeOf)).toBe('Took it · paused')
  })
})

describe('S5 N25 — the acts', () => {
  const given = handPersonOf(TEAM, 'w-2', null)!.baskets[0]!
  const none = { start: null, done: null, give: null, takeBack: null }

  it('a given basket: all four; a running one is not started again; a paused one is theirs to go on with; nothing given, nothing to take back', () => {
    expect(handActsOf({ mine: false }, given, true)).toEqual(none)
    expect(handActsOf({ mine: false }, { ...given, state: 'WORKING' }, true)).toEqual({ ...none, start: 'running' })
    expect(handActsOf({ mine: false }, { ...given, state: 'PAUSED', give: null }, true)).toEqual({ ...none, start: 'paused', takeBack: 'notGiven' })
    expect(handActsOf({ mine: false }, { ...given, operationId: null }, true)).toEqual({ ...none, start: 'noStep', done: 'noStep' })
  })

  it('the reader\'s own work is their own scan; with no network only giving and taking back wait', () => {
    expect(handActsOf({ mine: true }, given, true)).toEqual({ ...none, start: 'self', done: 'self' })
    expect(handActsOf({ mine: false }, given, false)).toEqual({ ...none, give: 'offline', takeBack: 'offline' })
    expect(heldLines(handActsOf({ mine: true }, given, false), t)).toEqual([t('held.self')])
  })

  it('Take back all: one request per give; a whole-step give goes whole, with no basket named', () => {
    const whole: HandBasket = { ...given, bundleId: 'bnd-9', code: 'B-9', give: { ...given.give!, assignmentId: 'as-9', wholeStep: true } }
    const own: HandBasket = { ...given, bundleId: 'bnd-8', code: 'B-8', give: null }
    const rows = takeBackRows([given, { ...given, bundleId: 'bnd-7', code: 'B-7' }, whole, own])
    expect(rows.map((one) => [one.assignmentId, one.bundleIds])).toEqual([['as-1', ['bnd-B-1', 'bnd-7']], ['as-9', null]])
    expect(takeBackCount([given, whole, own])).toBe(2)
  })

  it('what a take back took, for its Undo: the baskets the server names; a whole-step give names none — its step, with every basket of it here', () => {
    const whole = (code: string): HandBasket => ({ ...given, bundleId: `bnd-${code}`, code, give: { ...given.give!, assignmentId: 'as-9', wholeStep: true } })
    const baskets = [given, whole('B-8'), whole('B-9')]
    const [named] = takeBackOf(baskets, given)
    expect(named!.baskets).toEqual([given])
    expect(takenBackOf(named!, ['bnd-B-1'])).toEqual({ bundleIds: ['bnd-B-1'], wholeSteps: [] })
    const rows = takeBackOf(baskets, baskets[1]!)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.baskets.map((basket) => basket.code)).toEqual(['B-8', 'B-9'])
    expect(takenBackOf(rows[0]!, [])).toEqual({ bundleIds: [], wholeSteps: ['op-8'] })
  })

  it('the pieces stop at 1 and at the basket\'s own; a garment is 1', () => {
    expect(basketPieces({ pieces: null })).toBe(1)
    expect(stepPieces(40, 1, 40)).toBe(40)
    expect(stepPieces(40, -1, 40)).toBe(39)
    expect(stepPieces(1, -1, 40)).toBe(1)
  })

  it('the four tiles are the server\'s reasons; "Other" needs 3 letters', () => {
    for (const reason of HAND_REASONS) expect(ON_BEHALF_REASON_CODES).toContain(reason.code)
    expect(handReasonOf('forgot', 'never sent')).toEqual({ reasonCode: 'FORGOT_TO_SCAN' })
    expect(handReasonOf('other', ' no ')).toBeNull()
    expect(handReasonOf('other', ' no hands ')).toEqual({ reasonCode: 'OTHER', note: 'no hands' })
    expect(handReasonOf(null, '')).toBeNull()
    expect(forHeld(null, '', t)).toBe(t('for.pickReason'))
    expect(forHeld('other', 'x', t)).toBe(t('for.writeWhy'))
    expect(forHeld('away', '', t)).toBeNull()
  })

  it('the one button says the whole act', () => {
    const say = (act: 'start' | 'done', good: number, pieces: number) => {
      const go = goOf(act, 'Omar', good, pieces)
      return t(go.key, go.params)
    }
    expect(say('done', 40, 40)).toBe('Done for Omar — 40 pieces')
    expect(say('done', 1, 40)).toBe('Done for Omar — 1 piece')
    expect(say('done', 1, 1)).toBe('Done for Omar')
    expect(say('start', 40, 40)).toBe('Start for Omar')
  })
})

describe('S5 N25 — the requests', () => {
  const OVER = { reason: 'Their team is short today', codes: ['BASKET_OTHER_TEAM'] }
  const entry = { code: 'B-1', workOrderOperationId: 'op-8', workerId: 'w-2', reasonCode: 'FORGOT_TO_SCAN' as const }

  it('give, give back, take back, a whole order and its one Undo', () => {
    expect(giveBasketRequest('w-2', ['b-1'])).toMatchObject({ method: 'POST', path: '/production/dispatch/assignments', body: { workerId: 'w-2', bundleIds: ['b-1'] } })
    expect(giveBasketRequest('w-2', ['b-1'], OVER).body).toEqual({ workerId: 'w-2', bundleIds: ['b-1'], override: OVER })
    expect(giveStepRequest('w-2', 'op-8', OVER)).toMatchObject({ path: '/production/dispatch/assignments', body: { workerId: 'w-2', workOrderOperationId: 'op-8', override: OVER } })
    expect(reassignRequest({ id: 'as/1', version: 4 }, 'w-1')).toMatchObject({ path: '/production/dispatch/assignments/as%2F1/reassign', body: { version: 4, workerId: 'w-1' } })
    expect(takeBackRequest({ assignmentId: 'as-1', version: 3, bundleIds: ['b-1'] })).toMatchObject({ path: '/production/dispatch/assignments/as-1/withdraw', body: { version: 3, bundleIds: ['b-1'] } })
    expect(takeBackRequest({ assignmentId: 'as-9', version: 1, bundleIds: null }).body).toEqual({ version: 1 })
    expect(giveOrderRequest('so-1', 'w-2')).toMatchObject({ path: '/production/dispatch/orders/so-1/give', body: { workerId: 'w-2' } })
    expect(undoGiveOrderRequest('grp-1').path).toBe('/production/dispatch/give-groups/grp-1/undo')
    expect(undoGiveOrderRequest('grp-1').body).toBeUndefined()
  })

  it('Start for and Done for carry their client id as the idempotency key: a try and its retry are one act', () => {
    const start = startForRequest(entry, 'client-0001')
    expect(start).toMatchObject({ path: '/production/on-behalf/start', body: { ...startForPayload(entry), clientScanId: 'client-0001' }, idempotencyKey: 'client-0001' })
    const done = doneForRequest({ ...entry, good: 12, reasonCode: 'OTHER', note: 'no hands' }, 'client-0002', OVER)
    expect(done).toMatchObject({ path: '/production/on-behalf/report', body: { good: 12, note: 'no hands', override: OVER }, idempotencyKey: 'client-0002' })
    expect(undoStartForRequest('scan-1', 'client-0003')).toMatchObject({ path: '/production/on-behalf/start/scan-1/undo', body: { clientScanId: 'client-0003' } })
    expect(undoDoneForRequest('scan-2', 'client-0004')).toMatchObject({ path: '/production/on-behalf/report/scan-2/undo', body: { clientScanId: 'client-0004' }, idempotencyKey: 'client-0004' })
  })

  it('warnings asked one after the other: the codes grow, the reason of the last window stands', () => {
    const first = widerOverride(null, ['NOT_QUALIFIED'], 'Short today')
    expect(first).toEqual({ reason: 'Short today', codes: ['NOT_QUALIFIED'] })
    expect(widerOverride(first, ['TAKE_OVER_RUNNING', 'NOT_QUALIFIED'], 'Still short')).toEqual({ reason: 'Still short', codes: ['NOT_QUALIFIED', 'TAKE_OVER_RUNNING'] })
  })
})

describe('S5 N25 — the words', () => {
  it('every built key stands in en, it and ur', () => {
    const built = [...HAND_HELD.map((why) => `held.${why}`), ...HAND_REASONS.map((reason) => `for.reason.${reason.key}`), ...['GIVEN', 'WORKING', 'PAUSED'].map((state) => `person.state.${state}`), ...['start', 'done', 'give', 'takeBack'].map((act) => `act.${act}`), 'anyway.OTHER_RUNNING', 'for.go_one', 'for.go_other', 'for.goStart']
    for (const locale of LOCALES) expect(built.filter((key) => !(key in CATALOGUE[locale][HAND_ACTS_NS]!))).toEqual([])
    expect(built.filter((key) => !(key in URDU[HAND_ACTS_NS]!))).toEqual([])
  })
})

describe('S5 N25 — one act, one key', () => {
  const give = giveBasketRequest('w-2', ['bnd-1'])

  it('an answer lost on the way: the same act goes again with the same key', () => {
    const keys = new ActKeys()
    const first = keys.keyed(give)
    keys.answered(first, true)
    expect(keys.keyed(giveBasketRequest('w-2', ['bnd-1'])).idempotencyKey).toBe(first.idempotencyKey)
  })

  it('any answer ends it; another person, a reason or a newer version is another act', () => {
    const keys = new ActKeys()
    const first = keys.keyed(give)
    keys.answered(first, false)
    const second = keys.keyed(give)
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey)
    keys.answered(second, true)
    const other = keys.keyed(giveBasketRequest('w-3', ['bnd-1']))
    expect(other.idempotencyKey).not.toBe(second.idempotencyKey)
    expect(keys.keyed(giveBasketRequest('w-2', ['bnd-1'], { reason: 'Short today', codes: ['X'] })).idempotencyKey).not.toBe(second.idempotencyKey)
    // Given to the other person meanwhile: the first give asked again is a new act.
    keys.answered(other, true)
    expect(keys.keyed(give).idempotencyKey).not.toBe(second.idempotencyKey)
  })

  it('take back all: each give has its own key, so the one whose answer was lost keeps it', () => {
    const keys = new ActKeys()
    const a = keys.keyed(takeBackRequest({ assignmentId: 'as-1', version: 3, bundleIds: ['bnd-1'] }))
    const b = keys.keyed(takeBackRequest({ assignmentId: 'as-2', version: 1, bundleIds: ['bnd-2'] }))
    keys.answered(a, true)
    keys.answered(b, false)
    expect(keys.keyed(takeBackRequest({ assignmentId: 'as-1', version: 3, bundleIds: ['bnd-1'] })).idempotencyKey).toBe(a.idempotencyKey)
    expect(keys.keyed(takeBackRequest({ assignmentId: 'as-1', version: 4, bundleIds: ['bnd-1'] })).idempotencyKey).not.toBe(a.idempotencyKey)
  })
})

describe('S5 N25 — a whole order taken back (the office)', () => {
  it('the answer names the gives that stay; an older server names none; the words say what to do with them', () => {
    const request = takeBackOrderRequest('so-1', 'w-2')
    expect(request).toMatchObject({ path: '/production/dispatch/orders/so-1/withdraw', body: { workerId: 'w-2' } })
    expect(request.schema.parse({ groupId: 'g', takenBack: ['bnd-1'], removed: [] }).left).toEqual([])
    expect(stillWholeLine([], 'Omar', t)).toBeNull()
    expect(stillWholeLine(['as-9'], 'Omar', t)).toBe('Omar still has a whole step that also holds another order. Take that step back by itself.')
  })
})

describe('S5 end check — a whole order given: the baskets left out are said, never dropped without a word', () => {
  it('the answer counts what it gave and what it left out (done at its step already); an older answer leaves nothing out', () => {
    const answer = readOrderGiven({ groupId: 'g', gives: [{ bundleIds: ['bnd-1', 'bnd-2'] }, { bundleIds: ['bnd-3'] }], ready: [], already: [], doneHere: ['bnd-4'] })
    expect(orderGivenCounts(answer)).toEqual({ given: 3, leftOut: 1 })
    expect(orderGivenCounts(readOrderGiven({ groupId: 'g', gives: [{ bundleIds: ['bnd-1'] }] }))).toEqual({ given: 1, leftOut: 0 })
  })

  it('the office line and the floor line, in every language', () => {
    for (const locale of LOCALES) {
      const office = createTranslator(locale, messagesFor(locale, ['production-hand'])['production-hand']!)
      const floor = createTranslator(locale, messagesFor(locale, ['floor-basket'])['floor-basket']!)
      for (const count of [1, 2]) {
        expect(office('said.orderLeftOut', { count }), `${locale} office ${count}`).toContain(String(count))
        expect(floor('give.leftOut', { count }), `${locale} floor ${count}`).toContain(String(count))
      }
    }
    const office = createTranslator('en', messagesFor('en', ['production-hand'])['production-hand']!)
    const floor = createTranslator('en', messagesFor('en', ['floor-basket'])['floor-basket']!)
    expect(office('said.orderLeftOut', { count: 1 })).toBe('1 basket was left out: it is done at its step already.')
    expect(floor('give.leftOut', { count: 2 })).toBe('Given. 2 baskets were left out: they are done at their step already.')
  })
})
