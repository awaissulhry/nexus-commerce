import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { answerFor, BACK_STOPS, backLines, byCustomer, kindsOf, LEAVING_NS, nextQuestion, numbers, oldNotes, passedWith, WHO_TOOK, warningsOf, type Waiting, stoppedOf, undoArrivalWith, undoWith, whyHeld } from './model'

/** "It left" and its way back: what stops it, what is asked, what goes with the second press. Made-up data. */

const refused = (kind: ConstructorParameters<typeof ApiError>[0], message: string, issues: { path: string; message?: string }[] = []) => new ApiError(kind, kind === 'forbidden' ? 403 : 409, 'invalid_state', message, 'req-1', issues as never)

describe('what stops it', () => {
  it('a payment that is due is asked, and passed by its own list', () => {
    const stopped = stoppedOf(refused('conflict', 'x', [{ path: 'warning/PAYMENT_DUE_AT_SHIP', message: 'The balance is due.' }]))
    expect(stopped).toEqual({ kind: 'ask', open: true, warnings: [{ code: 'PAYMENT_DUE_AT_SHIP', words: 'The balance is due.' }] })
    if (stopped.kind === 'ask') expect(passedWith(stopped, { reason: 'They pay tomorrow', codes: ['PAYMENT_DUE_AT_SHIP'] })).toEqual({ overrides: ['PAYMENT_DUE_AT_SHIP'] })
  })
  it('a stop the person may pass goes back with the reason, and keeps what was passed before', () => {
    const stopped = stoppedOf(refused('conflict', 'x', [{ path: 'override/MATERIAL', message: 'A piece is not released.' }]))
    expect(stopped).toMatchObject({ kind: 'ask', open: false })
    const override = { reason: 'The customer knows', codes: ['MATERIAL'] }
    if (stopped.kind === 'ask') expect(passedWith(stopped, override, { overrides: ['PAYMENT_DUE_AT_SHIP'] })).toEqual({ overrides: ['PAYMENT_DUE_AT_SHIP'], override })
  })
  it('a paper of the law is never asked: it says which', () => {
    expect(stoppedOf(refused('conflict', 'The declaration of the gloves is missing.', [{ path: 'check/PPE_PAPERS_NOT_ON_FILE' }]))).toEqual({ kind: 'papers', words: 'The declaration of the gloves is missing.' })
  })
  it('somebody else changed it, the role does not do it, no answer came: each its own sentence', () => {
    expect(stoppedOf(refused('conflict', 'x', [{ path: 'body/version' }]))).toMatchObject({ key: 'problem.moved' })
    expect(stoppedOf(refused('forbidden', 'x'))).toMatchObject({ key: 'problem.forbidden' })
    expect(stoppedOf(refused('conflict', 'On hold.'))).toEqual({ kind: 'said', key: 'problem.said', words: 'On hold.' })
    expect(stoppedOf(new Error('network'))).toEqual({ kind: 'said', key: 'problem.lost', words: null })
  })
})

describe('ten boxes and one driver', () => {
  const row = (number: string, customer: string) => ({ id: number, number, version: 1, customer })
  const unpaid = (number: string, customer = 'Brand Alpha'): Waiting => ({ row: row(number, customer), passed: {}, stopped: { kind: 'ask', open: true, warnings: [{ code: 'PAYMENT_DUE_AT_SHIP', words: 'due' }] } })
  const other = (number: string, ...codes: string[]): Waiting => ({ row: row(number, 'Brand Beta'), passed: { overrides: ['PAYMENT_DUE_AT_SHIP'] }, stopped: { kind: 'ask', open: false, warnings: codes.map((code) => ({ code, words: `${code}.` })) } })

  it('every open payment is one question, every other stop the next one; nothing waits: no question', () => {
    const waiting = [unpaid('SH-1'), other('SH-2', 'PACK_WITHOUT_WEIGHTS'), unpaid('SH-3', 'Brand Beta')]
    const first = nextQuestion(waiting)!
    expect([first.question, first.items.map((one) => one.row.number), first.later.map((one) => one.row.number)]).toEqual(['OPEN', ['SH-1', 'SH-3'], ['SH-2']])
    expect(nextQuestion(first.later)).toMatchObject({ question: 'OTHER', later: [] })
    // Goods the customer fetches: who took them; with another stop beside it, each with its own yes.
    expect(nextQuestion([other('SH-4', WHO_TOOK)])).toMatchObject({ question: 'WHO_TOOK' })
    expect(nextQuestion([other('SH-4', WHO_TOOK, 'A')])).toMatchObject({ question: 'OTHER' })
    expect(nextQuestion([])).toBeNull()
    expect(byCustomer(waiting.map((one) => one.row)).map((one) => [one.customer, numbers(one.rows)])).toEqual([['Brand Alpha', 'SH-1'], ['Brand Beta', 'SH-2, SH-3']])
  })

  it('a payment and what is open about the price are one question; each shipment passes only its own', () => {
    const asked = (number: string, ...codes: string[]): Waiting => ({ row: row(number, 'Brand Alpha'), passed: {}, stopped: { kind: 'ask', open: true, warnings: codes.map((code) => ({ code, words: code })) } })
    const both = [asked('SH-1', 'PAYMENT_DUE_AT_SHIP', 'PRICE_TO_FOLLOW'), asked('SH-2', 'PRICE_YES_WAITS')]
    expect(nextQuestion(both)).toMatchObject({ question: 'OPEN', later: [] })
    expect(kindsOf(both)).toEqual(['PAYMENT_DUE_AT_SHIP', 'PRICE_YES_WAITS', 'PRICE_TO_FOLLOW'])
    expect(answerFor(both[0]!, { reason: '', codes: [] })).toEqual({ overrides: ['PAYMENT_DUE_AT_SHIP', 'PRICE_TO_FOLLOW'] })
    expect(answerFor(both[1]!, { reason: '', codes: [] })).toEqual({ overrides: ['PRICE_YES_WAITS'] })
  })

  it('one answer goes to each with only what stopped it; of several each stop says which shipment', () => {
    const items = [other('SH-1', 'A', 'PACK_WITHOUT_WEIGHTS'), other('SH-2', 'A')]
    expect(warningsOf(items).map((warning) => warning.words)).toEqual(['SH-1: A.', 'SH-1: PACK_WITHOUT_WEIGHTS.', 'SH-2: A.'])
    expect(warningsOf([items[1]!])[0]!.words).toBe('A.')
    const said = { reason: 'They know', codes: ['A', 'PACK_WITHOUT_WEIGHTS'], ticked: ['PACK_WITHOUT_WEIGHTS'] }
    expect(answerFor(items[0]!, said)).toEqual({ overrides: ['PAYMENT_DUE_AT_SHIP'], override: said })
    expect(answerFor(items[1]!, said)).toEqual({ overrides: ['PAYMENT_DUE_AT_SHIP'], override: { reason: 'They know', codes: ['A'] } })
    expect(answerFor(unpaid('SH-3'), { reason: '', codes: [] })).toEqual({ overrides: ['PAYMENT_DUE_AT_SHIP'] })
  })

  it('every word of the two windows is there, in both languages', () => {
    const code = ['./view/OpenWindow.tsx', './view/WhoTookWindow.tsx'].map((file) => readFileSync(new URL(file, import.meta.url), 'utf8')).join('')
    const said = [...[...code.matchAll(/'((?:unpaid|took|open)\.[a-zA-Z.]+)'/g)].map((match) => match[1]!), 'took.reason']
    expect(said.length).toBeGreaterThan(12)
    for (const locale of ['en', 'it'] as const) for (const key of said) expect(Object.keys(CATALOGUE[locale][LEAVING_NS]!).some((known) => known === key || known.startsWith(`${key}_`)), `${locale} ${key}`).toBe(true)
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
