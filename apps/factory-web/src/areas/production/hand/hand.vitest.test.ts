import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { handPersonOf, takeBackOf, takeBackRows } from '../../../lib/team-hand/model'
import type { HandAssigned, HandScanAnswer } from '../../../lib/team-hand/requests'
import { hands } from './fixtures'
import { askedNow, backOfDone, basketOf, giveMoreOf, HAND_NS, HAND_WARNINGS, handCanOf, handChipsOf, handLost, handRefusalWords, handWarningWords, holderKeyOf, undoOfGive, undoOfOrder, undoOfStart, undoOfTakeBack, undoSaid } from './model'
import { PersonChips } from './view/PersonChips'
import { BasketPart, type PersonWindowModel } from './view/PersonWindow'

/**
 * S5 N25 (owner round 2026-12-17; pictures office-basket, office-person) — the hand acts of the office without a screen: who has a basket
 * and what each person does now, what is left to give, the refusals in words, the ONE Undo of each act.
 */

const words = (locale: 'en' | 'it') => createTranslator(locale, messagesFor(locale, [HAND_NS])[HAND_NS] ?? {})
const t = words('en')
const refused = (path: string, message: string) => new ApiError('conflict', 409, 'CONFLICT', message, null, [{ path, message }])

const read = hands()
const OMAR = handPersonOf(read, 'wrk-omar', null)!

describe('who has it, and what each person does now', () => {
  it('the one who works on it, else the one it is given to; nobody: null', () => {
    expect(holderKeyOf(read, 'bundle-0000CH')).toBe('wrk-omar')
    expect(holderKeyOf(read, 'bundle-0000CJ')).toBe('wrk-omar')
    expect(holderKeyOf(read, 'bundle-0000CK')).toBeNull()
    expect(holderKeyOf(read, 'bundle-unknown')).toBeNull()
  })

  it('the chips: who has it first, then Working · Free · Not signed in, each by the first name', () => {
    const chips = handChipsOf(read.people, 'BN-DEMO-0000CJ-K')
    expect(chips.map((chip) => [chip.label, chip.state])).toEqual([['Omar', 'HAS'], ['Anna', 'WORKING'], ['Petra', 'FREE'], ['Ivo', 'AWAY']])
    // another basket: Omar works on one of his
    expect(handChipsOf(read.people, 'BN-DEMO-0000CK-K').find((chip) => chip.key === 'wrk-omar')!.state).toBe('WORKING')
  })

  it('given another one today and not working: "Given"; a site that names nobody lists nobody', () => {
    const given = hands({ people: read.people.map((person) => (person.key === 'wrk-omar' ? { ...person, working: [] } : person)) })
    expect(handChipsOf(given.people, 'BN-DEMO-0000CK-K').find((chip) => chip.key === 'wrk-omar')!.state).toBe('GIVEN')
    expect(handChipsOf(read.people.map((person) => ({ ...person, name: null })), null)).toEqual([])
  })

  it('"Give more": only the baskets the person does not have yet, under their order', () => {
    expect(giveMoreOf(read, 'wrk-omar').map((order) => [order.number, order.baskets.map((one) => one.bundleId)])).toEqual([['DEMO-SO-0104', ['bundle-0000CK']], ['DEMO-SO-0105', ['bundle-0000CM']]])
    expect(giveMoreOf(read, 'wrk-petra')[0]!.baskets).toHaveLength(3)
    expect(basketOf(read, 'bundle-0000CM')!.pieces).toBe(20)
  })
})

describe('the rights', () => {
  it('give and take back = production.dispatch.manage; Start for and Done for = production.scan.behalf; back = production.baskets.route', () => {
    expect(handCanOf(['production.dispatch.view'])).toEqual({ give: false, behalf: false, back: false })
    expect(handCanOf(['production.dispatch.manage', 'production.scan.behalf', 'production.baskets.route'])).toEqual({ give: true, behalf: true, back: true })
  })
})

describe('warnings and refusals in words', () => {
  it('every warning of a hand act has its own words in en and it; an unknown one keeps the API\'s', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const code of HAND_WARNINGS) expect(handWarningWords([{ code, words: 'API' }], words(locale))[0]!.words, `${locale} ${code}`).not.toMatch(/^API$|anyway\./)
    }
    expect(handWarningWords([{ code: 'NEW_ONE', words: 'The API says it' }], t)).toEqual([{ code: 'NEW_ONE', words: 'The API says it' }])
    expect(askedNow([{ code: 'A', words: '' }, { code: 'B', words: '' }], ['A'])).toEqual([{ code: 'B', words: '' }])
  })

  it('a refusal: the own words of the known ones, the API\'s of any other, the page\'s line without an answer', () => {
    expect(handRefusalWords(refused('refusal/WHOLE_STEP_SHARED', 'x'), t)).toBe('This person has a whole step that also holds baskets of another order. Take that step back by itself.')
    expect(handRefusalWords(refused('refusal/ALREADY_REPORTED', 'x'), t)).toBe('This step is reported already, so it cannot be started again. Use “Done for”: the basket goes on.')
    expect(handRefusalWords(refused('refusal/BUNDLE_NOT_OPEN', 'x'), t)).toBe('This step is reported already for this basket. Move it to its next department first.')
    expect(handRefusalWords(refused('refusal/NO_TEAM', 'This basket has no team yet.'), t)).toBe('This basket has no team yet.')
    expect(handRefusalWords(new Error('x'), t)).toBe('It did not go through. Try again.')
    expect(handLost(new Error('x'))).toBe(false)
  })
})

describe('the ONE Undo of each act', () => {
  const answer = (backTo: string | null): HandAssigned => ({ assignment: { id: 'asg-9', version: 0, workerId: 'wrk-petra' }, backTo }) as HandAssigned

  it('a give is taken back; a give over a give goes back to the person it came from', () => {
    expect(undoOfGive(answer(null), 'bundle-0000CK')).toMatchObject([{ path: '/production/dispatch/assignments/asg-9/withdraw' }])
    const [over] = undoOfGive(answer('wrk-omar'), 'bundle-0000CK')
    expect(over).toMatchObject({ path: expect.stringContaining('asg-9') as string, body: expect.objectContaining({ workerId: 'wrk-omar' }) as object })
    expect(undoOfOrder({ groupId: 'grp-1', gives: [] } as unknown as Parameters<typeof undoOfOrder>[0])).toHaveLength(1)
  })

  it('a take back is given again: each basket by one give, a whole step as the whole step', () => {
    const undo = undoOfTakeBack('wrk-omar', [{ bundleIds: ['bundle-1', 'bundle-2'], wholeSteps: [] }, { bundleIds: [], wholeSteps: ['op-cut'] }])
    expect(undo.map((request) => request.body)).toMatchObject([{ workerId: 'wrk-omar', bundleIds: ['bundle-1'] }, { workerId: 'wrk-omar', bundleIds: ['bundle-2'] }, { workerId: 'wrk-omar' }])
    expect(JSON.stringify(undo[2]!.body)).toContain('op-cut')
  })

  it('a Start for is undone by its scan; a Done for is a real Undo only when it was a move, else "Move it back" for who may', () => {
    expect(undoOfStart({ scan: { id: 'scan-1' } } as HandScanAnswer, 'client-1')).toHaveLength(1)
    expect(undoOfStart({ scan: null } as unknown as HandScanAnswer, 'client-1')).toBeNull()
    const can = handCanOf(['production.baskets.route'])
    const basket = { bundleId: 'bundle-1', operationId: 'op-cut' }
    expect(backOfDone({ movedGroupId: 'grp-1' } as HandScanAnswer, basket, handCanOf([]), 'client-1')).toMatchObject({ kind: 'undo', requests: [{ path: '/production/baskets/moves/grp-1/undo' }] })
    expect(backOfDone({} as HandScanAnswer, basket, can, 'client-1')).toMatchObject({ kind: 'moveBack', requests: [{ path: '/production/baskets/move', body: { kind: 'BACK', reason: 'MISTAKE', toOperationId: 'op-cut' } }] })
    expect(backOfDone({} as HandScanAnswer, basket, handCanOf([]), 'client-1')).toBeNull()
  })

  it('an Undo that did not go: changed since, or no answer', () => {
    expect(undoSaid(refused('refusal/NOT_LAST', 'x'))).toBe('undo.changed')
    expect(undoSaid(new Error('x'))).toBe('undo.failed')
  })
})

describe('the person\'s baskets as the acts take them', () => {
  it('Omar: the one he works on first, then the one given to him, each with its give', () => {
    expect(OMAR.baskets.map((basket) => [basket.bundleId, basket.state, basket.give?.by])).toEqual([['bundle-0000CH', 'WORKING', 'Tilde Team-leader'], ['bundle-0000CJ', 'GIVEN', 'Tilde Team-leader']])
    expect(takeBackRows(OMAR.baskets).map((row) => row.assignmentId)).toEqual(['asg-1', 'asg-2'])
    expect(takeBackOf(OMAR.baskets, OMAR.baskets[1]!).map((row) => row.assignmentId)).toEqual(['asg-2'])
  })
})

describe('the chips draw a state in words, and never give it to who has it', () => {
  it('name and state beside each other; the one who has it is pressed and held', () => {
    const html = render(createElement(PersonChips, { people: handChipsOf(read.people, 'BN-DEMO-0000CJ-K'), label: 'Give it to', held: null, onGive: () => undefined }))
    for (const words of ['Has it', 'Working', 'Free', 'Not signed in']) expect(html).toContain(words)
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(html).toContain('title="Omar Ortis"')
    expect(render(createElement(PersonChips, { people: handChipsOf(read.people, null), label: 'x', held: null, onGive: () => undefined }), 'it')).toContain(words('it')('state.FREE'))
  })
})

describe('the person window: a basket and its four acts', () => {
  const can = handCanOf(['production.dispatch.manage', 'production.scan.behalf'])
  const model: PersonWindowModel = { open: true, name: OMAR.name, team: 'Team Blue', state: 'ready', none: null, person: OMAR, basket: OMAR.baskets[0]!.bundleId, can, busy: false, problem: null, historyHref: null, lend: true }
  const actions = { onClose: () => undefined, onRetry: () => undefined, onBasket: () => undefined, onAct: () => undefined, onTakeBackAll: () => undefined, onGiveBasket: () => undefined, onGiveOrder: () => undefined, onLend: () => undefined }
  const draw = (over: Partial<PersonWindowModel> = {}, basket = OMAR.baskets[0]!, giveHeld: string | null = null) =>
    render(createElement(BasketPart, { basket, person: OMAR, model: { ...model, ...over }, wait: null, giveHeld, timeOf: (iso: string) => iso.slice(11, 16), actions }))

  it('open: Start for (held, he works on it) · Done for · Give to another… · Take back, the number by its name', () => {
    const text = textOf(draw())
    expect(text).toContain('B-0000CH')
    expect(text).toContain('Cutting')
    for (const words of ['Start for Omar', 'Done for Omar', 'Give to another…', 'Take back', 'They work on it already.']) expect(text).toContain(words)
    expect(text).not.toContain('BN-DEMO')
  })

  it('closed: one line, no acts', () => {
    const html = draw({ basket: null })
    expect(html).toContain('aria-expanded="false"')
    expect(textOf(html)).not.toContain('Done for Omar')
  })
})
