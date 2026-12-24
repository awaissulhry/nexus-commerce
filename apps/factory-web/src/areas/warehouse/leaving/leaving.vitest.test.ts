import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { allCameOut, asksLaw, asksWhy, doorHeld, doorLines, doorStopsOf, EMPTY_DRAFT, mayGo, nameOf, nextDraft, passedOf, solvedKey, takerGroups, takerOf, WHO_TOOK, type DoorDraft, type DoorItem, COMES_WITHIN_MS, boxesToPrint, mayBeOnBox, movedByAnswer, printerSays, printSaid } from './door'
import { LABELS_BY_CUSTOMER } from '@nexus/factory-domain/shipping/leaving/door'
import { cameOf, lastLabelCame, lastNoteCame, newLabelsCame, noteCame } from './labels-came'
import { versionNow } from './version-now'
import { CREDIT_ASKED } from '../shipments/api'
import type { ApiClient } from '../../../lib/api/client'
import { BACK_STOPS, backLines, byCustomer, doorItems, LEAVING_NS, numbers, oldNotes, saidNoOf, stoppedOf, stoppedWords, undoArrivalWith, undoWith, whyHeld } from './model'

/** "It left" and its way back: what stops it, what is asked, what goes with the second press. Made-up data. */

const refused = (kind: ConstructorParameters<typeof ApiError>[0], message: string, issues: { path: string; message?: string }[] = []) => new ApiError(kind, kind === 'forbidden' ? 403 : 409, 'invalid_state', message, 'req-1', issues as never)

describe('what stops it', () => {
  it('all the door asks is read from one refusal, each with how it is answered; a paper of the law is a stop', () => {
    const stops = doorStopsOf(refused('conflict', 'x', [{ path: 'check/PPE_PAPERS_NOT_ON_FILE', message: 'The declaration is missing.' }, { path: 'override/GARMENT_LABELS_OWED', message: '2 garments have no label yet.' }, { path: 'override/PACK_WITHOUT_WEIGHTS' }, { path: `override/${WHO_TOOK}` }, { path: 'warning/PAYMENT_DUE_AT_SHIP' }]))
    expect(stops?.map((stop) => [stop.code, stop.way])).toEqual([['PPE_PAPERS_NOT_ON_FILE', 'STOP'], ['GARMENT_LABELS_OWED', 'WORDS'], ['PACK_WITHOUT_WEIGHTS', 'TICK'], [WHO_TOOK, 'WHO'], ['PAYMENT_DUE_AT_SHIP', 'PASS']])
    expect(stoppedOf(refused('conflict', 'x', [{ path: 'warning/PAYMENT_DUE_AT_SHIP' }]))).toMatchObject({ kind: 'ask' })
    // Something the window has no line for is said in the server's words, and nothing of it is asked.
    expect(doorStopsOf(refused('conflict', 'x', [{ path: 'warning/PAYMENT_DUE_AT_SHIP' }, { path: 'check/SOMETHING_ELSE' }]))).toBeNull()
    expect(doorStopsOf(refused('conflict', 'On hold.'))).toBeNull()
  })
  it('somebody else changed it, the role does not do it, no answer came: each its own sentence', () => {
    expect(stoppedOf(refused('conflict', 'x', [{ path: 'body/version' }]))).toMatchObject({ key: 'problem.moved' })
    expect(stoppedOf(refused('forbidden', 'x'))).toMatchObject({ key: 'problem.forbidden' })
    expect(stoppedOf(refused('conflict', 'On hold.'))).toEqual({ kind: 'said', key: 'problem.said', words: 'On hold.' })
    expect(stoppedOf(new Error('network'))).toEqual({ kind: 'said', key: 'problem.lost', words: null })
    // Over the credit limit: in the reader's own words, never the server's English ones.
    expect([stoppedOf(refused('conflict', 'Held.', [{ path: 'credit/ASKED' }])), stoppedOf(refused('conflict', 'Held.', [{ path: 'credit' }]))]).toMatchObject([{ key: 'problem.creditAsked', words: null }, { key: 'problem.credit', words: null }])
  })
  it('somebody said no to the yes: who and why in the reader’s language, and a word before it is asked again', () => {
    const no = { en: 'Held for credit. Seed Finance said no: “Two invoices are late.”', it: 'Fermo per il fido. Seed Finance ha detto di no: «Two invoices are late.»' }
    const error = refused('conflict', 'x', [{ path: 'credit/NO', message: no.en, words: no } as never])
    expect([saidNoOf(error), saidNoOf(refused('conflict', 'x', [{ path: 'credit/ASKED' }])), saidNoOf(new Error('network'))]).toEqual([no, null, null])
    const stopped = stoppedOf(error)
    expect(stopped).toEqual({ kind: 'no', no })
    expect(['en', 'it'].map((locale) => stoppedWords(stopped, (key) => key, locale))).toEqual([no.en, no.it])
    // It is no question of the door: an answer typed there would pass nothing.
    expect(doorStopsOf(error)).toBeNull()
    expect(stoppedOf(refused('conflict', 'x', [{ path: 'credit/NOBODY' }]))).toMatchObject({ key: 'problem.creditNobody' })
    const code = readFileSync(new URL('./ask-again.tsx', import.meta.url), 'utf8')
    const keys = [...[...code.matchAll(/'(again\.[a-zA-Z.]+)'/g)].map((match) => match[1]!), ...CREDIT_ASKED.map((answer) => `again.done.${answer}`)]
    expect(keys.length).toBeGreaterThan(7)
    for (const locale of ['en', 'it'] as const) for (const key of keys) expect(Object.keys(CATALOGUE[locale][LEAVING_NS]!).some((known) => known === key || known === `${key}_one`), `${locale} ${key}`).toBe(true)
    // Every door that shows its question shows this one: the pages mount one window.
    for (const file of ['./use-door.tsx', './use-leaving.tsx']) expect(readFileSync(new URL(file, import.meta.url), 'utf8')).toContain('askAgain.window')
  })
})

describe('ten boxes and one driver: one window', () => {
  const WAYS = { PPE_PAPERS_NOT_ON_FILE: 'STOP', GARMENT_LABELS_OWED: 'WORDS', BOX_LABEL_AGAIN: 'WORDS', PACK_WITHOUT_WEIGHTS: 'TICK', [WHO_TOOK]: 'WHO', PAYMENT_DUE_AT_SHIP: 'PASS', PRICE_TO_FOLLOW: 'PASS' } as const
  const item = (number: string, customer: string, ...codes: (keyof typeof WAYS)[]): DoorItem => ({ id: number, number, customer, stops: codes.map((code) => ({ code, words: `${code}.`, way: WAYS[code] })) })
  const law = (yes: boolean, reason: string) => ({ yes, reason, name: 'Paper of the law' })
  const said = (over: Partial<DoorDraft>): DoorDraft => ({ ...EMPTY_DRAFT, ...over })

  it('each stop stands once, the most important first, with all it is about; one put right is done', () => {
    const items = [item('SH-1', 'Brand Alpha', 'PAYMENT_DUE_AT_SHIP', 'BOX_LABEL_AGAIN'), item('SH-2', 'Brand Beta', 'PRICE_TO_FOLLOW', 'PAYMENT_DUE_AT_SHIP', 'GARMENT_LABELS_OWED'), item('SH-3', 'Brand Beta', 'PPE_PAPERS_NOT_ON_FILE')]
    expect(doorLines(items, EMPTY_DRAFT).map((line) => [line.code, line.of.map((one) => one.item.number), line.done])).toEqual([
      ['PPE_PAPERS_NOT_ON_FILE', ['SH-3'], false],
      ['GARMENT_LABELS_OWED', ['SH-2'], false],
      ['BOX_LABEL_AGAIN', ['SH-1'], false],
      ['PAYMENT_DUE_AT_SHIP', ['SH-1', 'SH-2'], false],
      ['PRICE_TO_FOLLOW', ['SH-2'], false],
    ])
    expect(doorLines(items, said({ solved: [solvedKey({ id: 'SH-1' }, 'BOX_LABEL_AGAIN')] })).find((line) => line.code === 'BOX_LABEL_AGAIN')).toMatchObject({ done: true })
    expect(byCustomer(items).map((one) => [one.customer, numbers(one.rows)])).toEqual([['Brand Alpha', 'SH-1'], ['Brand Beta', 'SH-2, SH-3']])
  })

  it('the tag, the paper and the bag have words of their own: the reason for the labels passes them not, and theirs passes no label', () => {
    const [stop] = doorStopsOf(refused('conflict', 'x', [{ path: 'override/PACK_POINTS_NOT_TICKED', message: 'Nobody ticked the bag of 2.' }]))!
    expect(stop).toMatchObject({ code: 'PACK_POINTS_NOT_TICKED', way: 'OWN' })
    const both: DoorItem = { id: 'SH-9', number: 'SH-9', stops: [{ code: 'GARMENT_LABELS_OWED', words: 'x', way: 'WORDS' }, stop!] }
    const pack = (reason: string) => ({ reason, name: 'Tag, paper and bag' })
    expect(doorHeld([both], said({ reason: 'The customer puts the labels on' }))).toBe('door.held.pack')
    expect(doorHeld([both], said({ pack: pack('I looked: all are there') }))).toBe('door.held.why')
    const answered = said({ reason: 'The customer puts the labels on', pack: pack('I looked: all are there') })
    expect([doorHeld([both], answered), passedOf(both, answered)]).toEqual([null, { override: { reason: 'Tag, paper and bag: I looked: all are there · The customer puts the labels on', codes: ['PACK_POINTS_SAID', 'GARMENT_LABELS_OWED'] } }])
  })

  it('one that waits for a paper of the law stays, the others go; alone it goes when the paper is there', () => {
    const law = item('SH-3', 'Brand Beta', 'PPE_PAPERS_NOT_ON_FILE', 'PAYMENT_DUE_AT_SHIP')
    const items = [item('SH-1', 'Brand Alpha', 'PAYMENT_DUE_AT_SHIP'), law]
    expect(mayGo(items, EMPTY_DRAFT).map((one) => one.number)).toEqual(['SH-1'])
    expect([doorHeld(items, EMPTY_DRAFT), doorHeld([law], EMPTY_DRAFT)]).toEqual([null, 'door.held.papers'])
    const made = said({ solved: [solvedKey({ id: 'SH-3' }, 'PPE_PAPERS_NOT_ON_FILE')] })
    expect([doorHeld([law], made), passedOf(law, made)]).toEqual([null, { overrides: ['PAYMENT_DUE_AT_SHIP'] }])
  })

  it('a label is printed, or it leaves with a reason; printed, no reason is asked and none is sent', () => {
    const items = [item('SH-1', 'Brand Alpha', 'BOX_LABEL_AGAIN')]
    expect([doorHeld(items, EMPTY_DRAFT), asksWhy(items, EMPTY_DRAFT)]).toEqual(['door.held.why', true])
    const why = said({ reason: ' The address was put right by hand ' })
    expect([doorHeld(items, why), passedOf(items[0]!, why)]).toEqual([null, { override: { reason: 'The address was put right by hand', codes: ['BOX_LABEL_AGAIN'] } }])
    const printed = said({ solved: [solvedKey({ id: 'SH-1' }, 'BOX_LABEL_AGAIN')] })
    expect([doorHeld(items, printed), asksWhy(items, printed), passedOf(items[0]!, printed)]).toEqual([null, false, {}])
  })

  it('a paper of the LAW has a tick and words of its own: the word about a label never passes it, and the history tells them apart', () => {
    expect(doorStopsOf(refused('conflict', 'x', [{ path: 'override/PPE_PAPERS_NOT_ON_FILE', message: 'The declaration is missing.' }]))).toMatchObject([{ code: 'PPE_PAPERS_NOT_ON_FILE', way: 'LAW' }])
    const both: DoorItem = { id: 'SH-7', number: 'SH-7', stops: [{ code: 'PPE_PAPERS_NOT_ON_FILE', words: 'x', way: 'LAW' }, { code: 'GARMENT_LABELS_OWED', words: 'y', way: 'WORDS' }] }
    expect(doorHeld([both], said({ reason: 'The customer puts the labels on' }))).toBe('door.held.law')
    expect(doorHeld([both], said({ reason: 'The customer puts the labels on', law: law(true, ' ') }))).toBe('door.held.law')
    expect(doorHeld([both], said({ law: law(true, 'It comes tomorrow by mail') }))).toBe('door.held.why')
    const answered = said({ reason: 'The customer puts the labels on', law: law(true, 'It comes tomorrow by mail') })
    expect([doorHeld([both], answered), passedOf(both, answered)]).toEqual([null, { override: { reason: 'Paper of the law: It comes tomorrow by mail · The customer puts the labels on', codes: ['PPE_PAPERS_NOT_ON_FILE', 'GARMENT_LABELS_OWED'] } }])
    // Of two, one that nobody may let go stays; the other one is still asked for its own yes.
    const stops: DoorItem = { id: 'SH-8', number: 'SH-8', stops: [{ code: 'PPE_PAPERS_NOT_ON_FILE', words: 'x', way: 'STOP' }] }
    expect([asksLaw([stops, both], EMPTY_DRAFT), asksLaw([stops], EMPTY_DRAFT), mayGo([stops, both], EMPTY_DRAFT).map((one) => one.number)]).toEqual([true, false, ['SH-7']])
    // Alone it needs no name in front.
    expect(passedOf({ ...both, stops: [both.stops[0]!] }, answered)).toEqual({ override: { reason: 'It comes tomorrow by mail', codes: ['PPE_PAPERS_NOT_ON_FILE'] } })
  })

  it('asked again, no line stays green: who fetched them stays, a reason only for the very same question', () => {
    const before = said({ reason: 'By hand', who: { name: 'Seed Driver', plate: '' }, solved: ['SH-1.GARMENT_LABELS_OWED'], ticks: { PACK_WITHOUT_WEIGHTS: true } })
    expect(nextDraft(before, true)).toEqual({ ...before, solved: [], stuck: ['SH-1.GARMENT_LABELS_OWED'] })
    expect(nextDraft(before, false)).toEqual(said({ who: before.who, stuck: before.solved }))
    // Orders that are no shipment yet have a name each: what is put right for one is not put right for the other.
    const [one, two] = ['o-1', 'o-2'].map((id): DoorItem => ({ id: '', orderIds: [id], number: id, stops: [{ code: 'GARMENT_LABELS_OWED', words: 'x', way: 'WORDS' }] }))
    expect([nameOf(one!), nameOf({ id: '', orderIds: ['o-1', 'o-2'] })]).toEqual(['o-1', 'o-1+o-2'])
    expect(doorHeld([one!, two!], said({ solved: [solvedKey(one!, 'GARMENT_LABELS_OWED')] }))).toBe('door.held.why')
  })

  it('who fetched them is asked by name; a tick has its own yes; each goes with only what stopped it and what was passed before', () => {
    const fetched = item('SH-4', 'Brand Beta', WHO_TOOK, 'PACK_WITHOUT_WEIGHTS')
    expect(doorHeld([fetched], EMPTY_DRAFT)).toBe('took.nameFirst')
    expect(doorHeld([fetched], said({ who: { name: 'Seed Driver', plate: '??' } }))).toBe('took.plateWrong')
    expect(doorHeld([fetched], said({ who: { name: 'Seed Driver', plate: 'ab 123 cd' } }))).toBe('door.held.tick')
    const yes = said({ who: { name: 'Seed Driver', plate: '' }, ticks: { PACK_WITHOUT_WEIGHTS: true } })
    expect(doorHeld([fetched], yes)).toBeNull()
    expect(passedOf(fetched, yes, { overrides: ['PAYMENT_DUE_AT_SHIP'] }, 'The signed note comes later')).toEqual({ overrides: ['PAYMENT_DUE_AT_SHIP'], override: { reason: 'The signed note comes later', codes: ['PACK_WITHOUT_WEIGHTS', WHO_TOOK], ticked: ['PACK_WITHOUT_WEIGHTS'] } })
    // Asked again after a first answer: that answer stays with it.
    expect(passedOf(item('SH-5', 'Brand Beta', 'GARMENT_LABELS_OWED'), said({ reason: 'They sew them on' }), { override: { reason: 'By hand', codes: ['BOX_LABEL_AGAIN'] } })).toEqual({ override: { reason: 'By hand · They sew them on', codes: ['BOX_LABEL_AGAIN', 'GARMENT_LABELS_OWED'] } })
    expect(doorItems([{ row: { id: 'a', number: 'SH-9', version: 1, customer: 'Brand Alpha' }, stops: [], passed: {} }])).toEqual([{ id: 'a', number: 'SH-9', customer: 'Brand Alpha', stops: [] }])
  })

  it('every word of the window is there, in both languages', () => {
    const code = ['./DoorWindow.tsx', './NoteLine.tsx', './use-note-late.tsx', './door.ts', './use-door.tsx'].map((file) => readFileSync(new URL(file, import.meta.url), 'utf8')).join('')
    const keys = [...code.matchAll(/'((?:unpaid|took|open|door|act)\.[a-zA-Z.]+)'/g)].map((match) => match[1]!)
    expect(new Set(keys).size).toBeGreaterThan(25)
    for (const locale of ['en', 'it'] as const) for (const key of keys) expect(Object.keys(CATALOGUE[locale][LEAVING_NS]!).some((known) => known === key || known.startsWith(`${key}_`)), `${locale} ${key}`).toBe(true)
  })
})

describe('a note of another day', () => {
  it('is asked once for those that have one; the rest leaves with the same press', () => {
    const row = (id: string, noteDay: string | null) => ({ id, number: id, version: 1, noteDay })
    expect(oldNotes([row('a', null), row('b', '2026-12-20'), { id: 'c', number: 'c', version: 1 }]).map((one) => one.id)).toEqual(['b'])
    const code = readFileSync(new URL('./view/OldNoteWindow.tsx', import.meta.url), 'utf8')
    const said = [...code.matchAll(/'(note\.[a-zA-Z.]+)'/g)].map((match) => match[1]!)
    expect(said.length).toBeGreaterThan(4)
    for (const locale of ['en', 'it'] as const) for (const key of [...said, 'note.notOpened', 'problem.credit', 'problem.creditAsked']) expect(Object.keys(CATALOGUE[locale][LEAVING_NS]!).some((known) => known === key || known === `${key}_one`), `${locale} ${key}`).toBe(true)
  })
})

describe('the way back', () => {
  it('asks a word why; the Undo right after the press brings its own', () => {
    expect([whyHeld(''), whyHeld('  no '), whyHeld('The wrong box')]).toEqual([true, true, false])
    expect(undoWith('  The wrong box ')).toEqual({ reason: 'The wrong box', codes: ['SHIP_UNDO'] })
    expect(numbers([{ number: 'SH-1' }, { number: 'SH-2' }])).toBe('SH-1, SH-2')
  })
  it('says before the press on which day it left and what the customer hears', () => {
    expect(backLines({ leftOn: null, told: false })).toEqual([{ key: 'back.what', day: null }, { key: 'back.notTold', day: null }])
    expect(backLines({ leftOn: '2026-12-20', told: true })).toEqual([{ key: 'back.whatLater', day: '2026-12-20' }, { key: 'back.told', day: null }])
  })
  it('each stop of the way back has its own sentence, in both languages; one the page does not know keeps the server’s', () => {
    expect(stoppedOf(refused('conflict', 'An invoice …', [{ path: 'refusal/TRAVELS_WITH_INVOICE' }]))).toEqual({ kind: 'said', key: 'back.stop.TRAVELS_WITH_INVOICE', words: null })
    expect(stoppedOf(refused('conflict', 'Something new.', [{ path: 'refusal/NEW_STOP' }]))).toEqual({ kind: 'said', key: 'problem.said', words: 'Something new.' })
    for (const locale of ['en', 'it'] as const) for (const stop of BACK_STOPS) expect(Object.keys(CATALOGUE[locale][LEAVING_NS]!), `${locale} ${stop}`).toContain(`back.stop.${stop}`)
    expect(undoArrivalWith(' Not there ')).toEqual({ reason: 'Not there', codes: ['DELIVERY_UNDO'] })
  })
  it('every word the hook says is there, in both languages', () => {
    const code = readFileSync(new URL('./use-leaving.tsx', import.meta.url), 'utf8') + readFileSync(new URL('./model.ts', import.meta.url), 'utf8')
    const said = [...code.matchAll(/'((?:act|done|undo|problem|back)\.[a-zA-Z.]+)'/g)].map((match) => match[1]!)
    expect(said.length).toBeGreaterThan(10)
    for (const locale of ['en', 'it'] as const) for (const key of said) expect(Object.keys(CATALOGUE[locale][LEAVING_NS]!).some((known) => known === key || known === `${key}_one`), `${locale} ${key}`).toBe(true)
  })
})

describe('goods that several customers fetch, in one press', () => {
  const who = (id: string, customer: string): DoorItem => ({ id, number: id.toUpperCase(), customer, stops: [{ code: 'COLLECTION_INCOMPLETE', words: 'who took it', way: 'WHO' }] })
  const items = [who('sh-1', 'Seed Racing'), who('sh-2', 'Seed Moto'), who('sh-3', 'Seed Racing')]
  it('one name for each customer; a name that is kept already stays with its own goods', () => {
    expect(takerGroups(items, {}).map((group) => group.map((item) => item.id))).toEqual([['sh-1', 'sh-3'], ['sh-2']])
    // Another person came for the third one, and said so before.
    expect(takerGroups(items, { 'sh-3': { name: 'Seed Second Driver', plate: '' } }).map((group) => group.map((item) => item.id))).toEqual([['sh-1'], ['sh-2'], ['sh-3']])
    expect(takerGroups([items[0]!, items[2]!], {})).toHaveLength(1)
    // The same person with two cars: each plate stays with its own goods.
    expect(takerGroups([items[0]!, items[2]!], { 'sh-1': { name: 'Seed Driver', plate: 'AB123CD' }, 'sh-3': { name: 'Seed Driver', plate: 'EF456GH' } })).toHaveLength(2)
  })
  it('each goods have the name of their own taker, and nothing leaves while one of them is empty', () => {
    const one = { name: 'Seed Driver', plate: 'AB 123 CD' }
    const typed = { ...EMPTY_DRAFT, takers: { 'sh-1': one, 'sh-3': one } }
    expect([takerOf(typed, items[0]!), takerOf(typed, items[1]!), takerOf({ ...EMPTY_DRAFT, who: one }, items[1]!)]).toEqual([one, EMPTY_DRAFT.who, one])
    expect(doorHeld(items, typed)).toBe('took.nameFirst')
    const all = { ...typed, takers: { ...typed.takers, 'sh-2': { name: 'Seed Other', plate: '??' } } }
    expect([doorHeld(items, all), doorHeld(items, { ...all, takers: { ...all.takers, 'sh-2': { name: 'Seed Other', plate: '' } } })]).toEqual(['took.plateWrong', null])
    expect(nextDraft(all, false).takers).toEqual(all.takers)
  })
})

describe('a box without the courier’s label', () => {
  it('is a line of its own with "Buy it now…" to the shipment and "They have their own"; goods with no shipment yet have no such way', () => {
    const stop = { code: 'COURIER_LABEL_MISSING', words: '1 box has no courier label.', way: 'WORDS' as const }
    const item: DoorItem = { id: 'sh-1', number: 'SH-1', stops: [stop] }
    expect(doorHeld([item], EMPTY_DRAFT)).toBe('door.held.why')
    const said = { ...EMPTY_DRAFT, said: { [solvedKey(item, stop.code)]: { words: 'They have their own', code: stop.code } } }
    expect([doorHeld([item], said), passedOf(item, said)]).toEqual([null, { override: { reason: 'They have their own', codes: [stop.code] } }])
  })
})

describe('a label sent to the printer', () => {
  /** A printer that says these, one read after the other (the last one again and again), on a clock that a sleep moves on. */
  const at = (answers: readonly (readonly { parcelId: string; state: 'WAITS' | 'PRINTED' | 'FAILED' }[] | 'lost')[], stopsAt = Infinity) => {
    let clock = 0
    let reads = 0
    const read = async () => {
      const answer = answers[Math.min(reads++, answers.length - 1)]!
      if (answer === 'lost') throw new Error('no network')
      return answer
    }
    return { says: printerSays(['one', 'two'], read, { sleep: async () => void (clock += 1_500), now: () => clock, stopped: () => clock >= stopsAt }), clock: () => clock }
  }
  const [waits, one, both] = [[{ parcelId: 'one', state: 'WAITS' as const }], [{ parcelId: 'one', state: 'PRINTED' as const }, { parcelId: 'two', state: 'WAITS' as const }], [{ parcelId: 'one', state: 'PRINTED' as const }, { parcelId: 'two', state: 'PRINTED' as const }]]

  it('is on paper only when the printer says all of them are printed', async () => {
    expect([printSaid(['one', 'two'], waits), printSaid(['one', 'two'], one), printSaid(['one', 'two'], both), printSaid(['one'], [{ parcelId: 'one', state: 'FAILED' }])]).toEqual(['WAITS', 'WAITS', 'PRINTED', 'FAILED'])
    expect(await at([waits, 'lost', one, both]).says).toBe('PRINTED')
  })
  it('did not come out when it failed, or when nothing came in twenty seconds; a printer that is off is never a yes', async () => {
    expect(await at([waits, [{ parcelId: 'one', state: 'FAILED' }]]).says).toBe('LATE')
    const off = at([waits])
    expect(await off.says).toBe('LATE')
    expect(off.clock()).toBeGreaterThanOrEqual(COMES_WITHIN_MS)
  })
  it('thirty boxes need their time: while labels come out one after the other nobody hears that they did not', async () => {
    const boxes = Array.from({ length: 30 }, (_, index) => `box-${index}`)
    let clock = 0
    // One label every two seconds; the last one after a minute.
    const read = async () => boxes.map((parcelId, index) => ({ parcelId, state: clock >= (index + 1) * 2_000 ? ('PRINTED' as const) : ('WAITS' as const) }))
    expect(await printerSays(boxes, read, { sleep: async () => void (clock += 1_500), now: () => clock, stopped: () => false })).toBe('PRINTED')
    expect(clock).toBeGreaterThan(2 * COMES_WITHIN_MS)
  })
  it('ONE reading for the message and for the door’s window: a printer that never says anything is said when the time is over, never as "did not come out"', async () => {
    const came = (answers: Parameters<typeof at>[0], stopsAt = Infinity) => {
      let clock = 0
      let reads = 0
      const read = async () => {
        const answer = answers[Math.min(reads++, answers.length - 1)]!
        if (answer === 'lost') throw new Error('no network')
        return answer
      }
      return cameOf(['one', 'two'], read, { sleep: async () => void (clock += 1_500), now: () => clock, stopped: () => clock >= stopsAt }).then((said) => [said, clock])
    }
    expect(await came([[{ parcelId: 'one', state: 'WAITS' }, { parcelId: 'two', state: 'WAITS' }], []])).toEqual(['SILENT', expect.any(Number)])
    expect(Number((await came([[]]))[1])).toBeGreaterThanOrEqual(COMES_WITHIN_MS)
    // A new printer says its first "printed" in that time.
    expect((await came([waits, [], [], both]))[0]).toBe('CAME')
    // One of the two is at such a printer: the other one alone counts.
    expect([(await came([waits, [{ parcelId: 'one', state: 'PRINTED' }]]))[0], (await came([waits]))[0]]).toEqual(['CAME', 'LATE'])
    expect([(await came(['lost']))[0], (await came([waits, both], 3_000))[0]]).toEqual(['UNREAD', 'STOPPED'])
  })
  it('is not waited for any more when the person took the PDF', async () => {
    expect(await at([waits, both], 3_000).says).toBe('STOPPED')
  })
})

describe('what a person says of one line', () => {
  const item: DoorItem = { id: 'sh-1', number: 'SH-1', stops: [{ code: 'GARMENT_LABELS_OWED', words: 'no label', way: 'WORDS' }, { code: 'BOX_LABEL_NOT_OUT', words: 'did not come out', way: 'WORDS' }] }
  const said: DoorDraft = { ...EMPTY_DRAFT, said: { [solvedKey(item, 'BOX_LABEL_NOT_OUT')]: { words: 'The label is on the box', code: 'BOX_LABEL_NOT_OUT' } } }

  it('"The label is on the box" is no answer about the garments without a label', () => {
    expect(doorLines([item], said).map((line) => [line.code, line.done])).toEqual([['GARMENT_LABELS_OWED', false], ['BOX_LABEL_NOT_OUT', true]])
    expect([asksWhy([item], said), doorHeld([item], said)]).toEqual([true, 'door.held.why'])
  })
  it('each goes into the history with its own words', () => {
    expect(passedOf(item, { ...said, reason: 'The customer puts the labels on' })).toEqual({ override: { reason: 'The customer puts the labels on · The label is on the box', codes: ['GARMENT_LABELS_OWED', 'BOX_LABEL_NOT_OUT'] } })
    const alone: DoorItem = { ...item, stops: [item.stops[1]!] }
    expect([doorHeld([alone], said), passedOf(alone, said)]).toEqual([null, { override: { reason: 'The label is on the box', codes: ['BOX_LABEL_NOT_OUT'] } }])
  })
  it('printed after all, it needs no words any more; another question begins without them', () => {
    expect(passedOf({ ...item, stops: [item.stops[1]!] }, { ...said, solved: [solvedKey(item, 'BOX_LABEL_NOT_OUT')] })).toEqual({})
    expect(nextDraft(said, false).said).toEqual({})
  })
})

describe('a label on the box that is not true any more', () => {
  const old: DoorItem = { id: 'sh-1', number: 'SH-1', stops: [{ code: 'BOX_LABEL_AGAIN', words: 'not true any more', way: 'LABEL' }] }
  const other: DoorItem = { ...old, id: 'sh-2', number: 'SH-2' }
  const line = (...items: DoorItem[]) => doorLines(items, EMPTY_DRAFT)[0]!
  it('nobody may say "it is on the box" of it: only of a new one that this window sent, for every box of the line', () => {
    expect([mayBeOnBox(line(old), []), mayBeOnBox(line(old), ['sh-1']), mayBeOnBox(line(old, other), ['sh-1']), mayBeOnBox(line(old, other), ['sh-1', 'sh-2'])]).toEqual([false, true, false, true])
    // Another page sent the new one, and the printer is silent: the server says so, and the word is offered at once.
    expect(mayBeOnBox(line({ ...old, stops: [{ code: 'BOX_LABEL_OLD_ON', words: 'has not come out', way: 'LABEL' }] }), [])).toBe(true)
    expect(mayBeOnBox(line({ ...old, stops: [{ code: 'BOX_LABEL_NOT_OUT', words: 'did not come out', way: 'WORDS' }] }), [])).toBe(true)
  })
  it('"the new label is on the box" goes as an answer of its own: the server looks whether a new one was sent', () => {
    const said: DoorDraft = { ...EMPTY_DRAFT, said: { [solvedKey(old, 'BOX_LABEL_AGAIN')]: { words: 'The new label is on the box', code: 'BOX_LABEL_NEW_ON' } } }
    expect(passedOf(old, said)).toEqual({ override: { reason: 'The new label is on the box', codes: ['BOX_LABEL_NEW_ON', 'BOX_LABEL_NOT_OUT'] } })
  })
  it('a reason about the garments never passes it: the press waits for the label, or for a word about it', () => {
    const both: DoorItem = { ...old, stops: [{ code: 'GARMENT_LABELS_OWED', words: 'no label', way: 'WORDS' }, ...old.stops] }
    const garments: DoorDraft = { ...EMPTY_DRAFT, reason: 'The customer puts the labels on' }
    expect([doorHeld([both], garments), asksWhy([old], EMPTY_DRAFT)]).toEqual(['door.held.box', false])
    expect(passedOf(both, garments).override?.codes).toEqual(['GARMENT_LABELS_OWED'])
    const byHand: DoorDraft = { ...garments, said: { [solvedKey(both, 'BOX_LABEL_AGAIN')]: { words: 'The address was put right by hand', code: 'BOX_LABEL_BY_HAND' } } }
    expect([doorHeld([both], byHand), passedOf(both, byHand)]).toEqual([null, { override: { reason: 'The customer puts the labels on · The address was put right by hand', codes: ['GARMENT_LABELS_OWED', 'BOX_LABEL_BY_HAND'] } }])
  })
  it('asked about the old label once more, the word about the new one is gone', () => {
    const keys = ['BOX_LABEL_AGAIN', 'BOX_LABEL_NOT_OUT'].map((code) => solvedKey(old, code))
    const next = nextDraft({ ...EMPTY_DRAFT, printed: ['sh-1'], said: { [keys[0]!]: { words: 'new one', code: 'BOX_LABEL_NEW_ON' }, [keys[1]!]: { words: 'on it', code: 'BOX_LABEL_NOT_OUT' } } }, true)
    expect([next.said, next.printed]).toEqual([{ [keys[1]!]: { words: 'on it', code: 'BOX_LABEL_NOT_OUT' } }, []])
  })
  it('the version a press names: read anew only when this window moved the goods; a read that fails leaves the old one', async () => {
    const calls: string[] = []
    const api = (answer: () => Promise<unknown>) => ({ get: (path: string) => (calls.push(path), answer()) }) as unknown as ApiClient
    const now = api(() => Promise.resolve({ shipment: { id: 'sh-1', version: 7 } }))
    const printed: DoorDraft = { ...EMPTY_DRAFT, printed: ['sh-1'] }
    expect([await versionNow(now, printed, 'sh-1', 4), await versionNow(now, EMPTY_DRAFT, 'sh-1', 4), await versionNow(now, null, 'sh-1', 4), await versionNow(now, printed, 'sh-2', 4)]).toEqual([7, 4, 4, 4])
    expect(calls).toHaveLength(1)
    expect(await versionNow(api(() => Promise.reject(new Error('offline'))), printed, 'sh-1', 4)).toBe(4)
  })
  it('a label sent to a printer that never answered moved the goods on too: the press names the version they have now', () => {
    expect([movedByAnswer({ ...EMPTY_DRAFT, printed: ['sh-1'] }, 'sh-1'), movedByAnswer({ ...EMPTY_DRAFT, solved: ['sh-1.BOX_LABEL_AGAIN'] }, 'sh-1'), movedByAnswer({ ...EMPTY_DRAFT, printed: ['sh-1'] }, 'sh-2')]).toEqual([true, true, false])
    expect(readFileSync(new URL('./use-door.tsx', import.meta.url), 'utf8')).toContain('draft.printed.length > 0')
  })
})

describe('the boxes a press at the door prints', () => {
  const due = (...ids: string[]) => ids.map((parcelId) => ({ parcelId }))
  const says = (state: 'WAITS' | 'PRINTED' | 'FAILED', ...ids: string[]) => ids.map((parcelId) => ({ parcelId, state }))
  it('the printer never answered: "Open it as a PDF" and "Try the printer again" mean the boxes of the first press', () => {
    const first = boxesToPrint({ due: due('b1', 'b2'), prints: [] }, [])
    expect(first).toEqual(['b1', 'b2'])
    // Sent: the server's list is empty now, and the printer is silent.
    const second = boxesToPrint({ due: [], prints: says('WAITS', 'b1', 'b2') }, first)
    expect(second).toEqual(['b1', 'b2'])
    expect(boxesToPrint({ due: [], prints: says('WAITS', 'b1', 'b2') }, second)).toEqual(['b1', 'b2'])
  })
  it('of several, only those that did not come out; one that is due again is printed again', () => {
    expect(boxesToPrint({ due: [], prints: [...says('PRINTED', 'b1'), ...says('FAILED', 'b2')] }, ['b1', 'b2'])).toEqual(['b2'])
    expect(boxesToPrint({ due: due('b1'), prints: says('PRINTED', 'b1') }, ['b1'])).toEqual(['b1'])
  })
  it('sent by somebody else a moment ago: those; all came out: nothing is left to print', () => {
    expect(boxesToPrint({ due: [], prints: says('WAITS', 'b1') }, [])).toEqual(['b1'])
    expect([boxesToPrint({ due: [], prints: says('PRINTED', 'b1') }, ['b1']), boxesToPrint({ due: [] }, [])]).toEqual([[], []])
  })
  it('both buttons ask this one rule, and never the list of the server alone', () => {
    const window = readFileSync(new URL('./DoorWindow.tsx', import.meta.url), 'utf8')
    expect(window.match(/await chosen\(\)/g)).toHaveLength(2)
    expect(window).not.toContain('.due')
  })
})

describe('a ready answer speaks of its own line', () => {
  const item: DoorItem = { id: 'sh-1', number: 'SH-1', stops: [{ code: 'GARMENT_LABELS_OWED', words: 'no label', way: 'WORDS' }, { code: 'ANOTHER_ONE', words: 'something else', way: 'WORDS' }] }
  it('who puts the garment labels on says nothing of another line', () => {
    const draft: DoorDraft = { ...EMPTY_DRAFT, said: { [solvedKey(item, 'GARMENT_LABELS_OWED')]: { words: LABELS_BY_CUSTOMER.en, code: 'GARMENT_LABELS_OWED' } } }
    expect(doorLines([item], draft).filter((line) => line.done).map((line) => line.code)).toEqual(['GARMENT_LABELS_OWED'])
    expect([doorHeld([item], draft), passedOf(item, draft).override?.codes]).toEqual(['door.held.why', ['ANOTHER_ONE', 'GARMENT_LABELS_OWED']])
  })
  it('the words of the window are those the server knows again at our own warehouse', () => {
    for (const locale of ['en', 'it'] as const) {
      const words = JSON.parse(readFileSync(new URL(`../../../../messages/${locale}/leaving.json`, import.meta.url), 'utf8')) as { door: { labels: { byCustomer: string } } }
      expect(words.door.labels.byCustomer).toBe(LABELS_BY_CUSTOMER[locale])
    }
  })
})

describe('what became of the labels a press sent', () => {
  const api = (answers: readonly (readonly { readonly parcelId: string; readonly state: string }[] | null)[]) => {
    let turn = 0
    return { get: () => { const prints = answers[Math.min(turn++, answers.length - 1)]; return prints ? Promise.resolve({ prints }) : Promise.reject(new Error('offline')) } } as unknown as ApiClient
  }
  const no = () => Promise.resolve()
  /** Ten seconds pass between two looks. */
  const clock = () => {
    let at = 0
    return () => (at += 10_000)
  }
  const came = (answers: Parameters<typeof api>[0], boxIds = ['b1']) => newLabelsCame(api(answers), 'sh-1', boxIds, no, clock())
  it('of the boxes the press sent: they came out, or one failed, or the printer is silent; never read, or nothing sent: the page says nothing', async () => {
    const waits = [{ parcelId: 'b1', state: 'WAITS' }]
    expect(await came([waits, [{ parcelId: 'b1', state: 'PRINTED' }]])).toBe('CAME')
    expect(await came([null, [{ parcelId: 'b1', state: 'FAILED' }]])).toBe('LATE')
    expect(await came([waits])).toBe('LATE')
    expect([await came([null]), await came([waits], [])]).toEqual(['UNKNOWN', 'UNKNOWN'])
  })
  it('after "It left" a label that was sent just before is watched, unless somebody said what is on the box', async () => {
    const [waits, came] = [[{ parcelId: 'b1', state: 'WAITS' }, { parcelId: 'b2', state: 'PRINTED' }], [{ parcelId: 'b1', state: 'PRINTED' }, { parcelId: 'b2', state: 'PRINTED' }]]
    const last = (answers: Parameters<typeof api>[0], said: string[] = []) => lastLabelCame(api(answers), 'sh-1', said, no, clock())
    expect([await last([waits, came]), await last([waits]), await last([came]), await last([null])]).toEqual(['CAME', 'LATE', 'UNKNOWN', 'UNKNOWN'])
    expect([await last([waits], ['BOX_LABEL_NEW_ON']), await last([waits], ['BOX_LABEL_NOT_OUT']), await last([waits], ['GARMENT_LABELS_OWED'])]).toEqual(['UNKNOWN', 'UNKNOWN', 'LATE'])
    // The door asked about box 1, which is late; box 2 was sent just before, and somebody watches it all the same.
    const two = (state: string) => [{ parcelId: 'b1', state: 'WAITS', late: true }, { parcelId: 'b2', state, late: false }]
    expect([await last([two('WAITS'), two('PRINTED')], ['BOX_LABEL_NOT_OUT']), await last([two('WAITS')], ['BOX_LABEL_NOT_OUT']), await last([two('PRINTED')], ['BOX_LABEL_NOT_OUT'])]).toEqual(['CAME', 'LATE', 'UNKNOWN'])
  })
  it('a box at a printer that never says anything is not in the answer: nobody can say, and the others alone count', async () => {
    expect([await came([[]]), await came([[{ parcelId: 'b1', state: 'WAITS' }], []])]).toEqual(['UNKNOWN', 'UNKNOWN'])
    expect([await came([[{ parcelId: 'b1', state: 'PRINTED' }]], ['b1', 'b2']), await came([[{ parcelId: 'b1', state: 'WAITS' }]], ['b1', 'b2'])]).toEqual(['CAME', 'LATE'])
  })
  it('another box, whose print failed yesterday and whose label came from a PDF, says nothing about this one', async () => {
    expect(await came([[{ parcelId: 'old', state: 'FAILED' }, { parcelId: 'b1', state: 'PRINTED' }]])).toBe('CAME')
  })
  it('with nothing left to print the window says "printed" only when the printer said it of every box', () => {
    expect(allCameOut({ prints: [{ parcelId: 'b1', state: 'PRINTED' }, { parcelId: 'b2', state: 'PRINTED' }] })).toBe(true)
    expect([allCameOut({}), allCameOut({ prints: [] }), allCameOut({ prints: [{ parcelId: 'b1', state: 'PRINTED' }, { parcelId: 'b2', state: 'FAILED' }] })]).toEqual([false, false, false])
  })
})

describe('a delivery note that never came out of the paper printer', () => {
  const note: DoorItem = { id: 'SH-8', number: 'SH-8', stops: [{ code: 'GARMENT_LABELS_OWED', words: 'x', way: 'WORDS' }, ...doorStopsOf(refused('conflict', 'x', [{ path: 'override/NOTE_NOT_OUT', message: 'Delivery note 7 did not come out.' }]))!] }
  it('is a line of its own: a reason about the garments never passes it, an answer about it goes into the history', () => {
    const labels: DoorDraft = { ...EMPTY_DRAFT, reason: 'The customer puts the labels on' }
    expect(note.stops[1]!.way).toBe('LABEL')
    expect([doorHeld([note], labels), passedOf(note, labels).override?.codes]).toEqual(['door.held.note', ['GARMENT_LABELS_OWED']])
    const said: DoorDraft = { ...labels, said: { [solvedKey(note, 'NOTE_NOT_OUT')]: { words: 'The delivery note is with the goods', code: 'NOTE_WITH_GOODS' } } }
    expect([doorHeld([note], said), passedOf(note, said)]).toEqual([null, { override: { reason: 'The customer puts the labels on · The delivery note is with the goods', codes: ['GARMENT_LABELS_OWED', 'NOTE_WITH_GOODS'] } }])
    // Printed, or opened as a PDF: nothing of it goes with the press.
    expect(passedOf(note, { ...labels, solved: [solvedKey(note, 'NOTE_NOT_OUT')] }).override?.codes).toEqual(['GARMENT_LABELS_OWED'])
    // Beside a label of a box, that one is named first.
    const box: DoorItem = { ...note, stops: [...note.stops, { code: 'BOX_LABEL_AGAIN', words: 'x', way: 'LABEL' }] }
    expect(doorHeld([box], labels)).toBe('door.held.box')
  })
  it('is watched after the press: it came, it is late, or nobody can say; after "It left" only one that was sent just before', async () => {
    const api = (states: (string | null)[]) => {
      let turn = 0
      return { get: () => { const state = states[Math.min(turn++, states.length - 1)]!; return Promise.resolve({ note: state === null ? null : { number: '7', state } }) } } as unknown as ApiClient
    }
    const no = () => Promise.resolve()
    const clock = () => { let at = 0; return () => (at += 3_000) }
    const came = (...states: (string | null)[]) => noteCame(api(states), 'sh-1', no, clock())
    expect([await came('WAITS', 'PRINTED'), await came('WAITS'), await came('FAILED'), await came(null), await came('WAITS', null)]).toEqual(['CAME', 'LATE', 'LATE', 'UNKNOWN', 'UNKNOWN'])
    const last = (states: (string | null)[]) => lastNoteCame(api(states), 'sh-1', no, clock())
    expect([await last(['WAITS']), await last(['WAITS', 'WAITS', 'PRINTED']), await last(['PRINTED']), await last([null])]).toEqual(['LATE', 'CAME', 'UNKNOWN', 'UNKNOWN'])
    // Late already: the door asked about it, and somebody answered.
    expect(await lastNoteCame({ get: () => Promise.resolve({ note: { number: '7', state: 'WAITS', late: true } }) } as unknown as ApiClient, 'sh-1', no, clock())).toBe('UNKNOWN')
    expect(await noteCame({ get: () => Promise.reject(new Error('offline')) } as unknown as ApiClient, 'sh-1', no, clock())).toBe('UNKNOWN')
  })
  it('"It left" right after "Make paper…" watches the same print: a silent printer is said once, for the note and for the label', async () => {
    const silent = { get: () => Promise.resolve({ prints: [{ parcelId: 'b1', state: 'WAITS' }], note: { number: '7', state: 'WAITS' } }) } as unknown as ApiClient
    const step = () => new Promise<void>((resolve) => setTimeout(resolve, 1))
    const clock = () => { let at = 0; return () => (at += 3_000) }
    expect(await Promise.all([noteCame(silent, 'sh-1', step, clock()), lastNoteCame(silent, 'sh-1', step, clock()), noteCame(silent, 'sh-2', step, clock())])).toEqual(['UNKNOWN', 'LATE', 'LATE'])
    expect(await Promise.all([newLabelsCame(silent, 'sh-1', ['b1'], step, clock()), lastLabelCame(silent, 'sh-1', [], step, clock())])).toEqual(['UNKNOWN', 'LATE'])
  })
})
