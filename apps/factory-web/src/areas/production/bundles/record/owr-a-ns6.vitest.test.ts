import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../../lib/api/client'
import { ApiError } from '../../../../lib/api/errors'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { askCorrection, bundleScans, type RecordScan } from '../api'
import { BUNDLES_NAMESPACE, bundlesCanOf } from '../model'
import { ASK_REFUSALS, askable, askBody, askChanges, askFailure, askHeld, askProblem, draftOf, newLine, reasonsOf, reasonWords } from './ask-model'

/**
 * owr-a-ns6 (no-stops S6; design/order-workflow-rest-2026-11-29/no-stops-2026-12-05/research-BUILD-A.md row 4, plan-BUILD-A.md): the
 * office asks a correction of a report on a bundle's Scans (`POST /production/scans/corrections`, production.scan.correct, #2722) — the
 * report stays and another person decides it. Before, nobody could ask once the day was over or the worker was away. Made-up data.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const SCAN = '0192f1a2-7b3c-7d4e-8f50-00000000a601'
const OP = '0192f1a2-7b3c-7d4e-8f50-00000000a602'
const CHARGED = '0192f1a2-7b3c-7d4e-8f50-00000000a603'

const scan = (over: Partial<RecordScan> = {}): RecordScan => ({
  id: SCAN,
  kind: 'REPORT',
  bundleId: '0192f1a2-7b3c-7d4e-8f50-00000000a604',
  operation: { id: OP, seq: 3, code: 'STITCH', name: 'Stitching' },
  correctsId: null,
  goodQuantity: 18,
  scrapQuantity: 2,
  reworkQuantity: 0,
  scrapReason: 'TORN',
  deviceTime: null,
  serverTime: '2026-12-04T09:00:00.000Z',
  worker: null,
  station: null,
  approvedById: null,
  voidedById: null,
  defects: [{ kind: 'SCRAP', reason: 'TORN', quantity: 2, causedAtOperationId: CHARGED }],
  ...over,
})

const REASONS = [
  { kind: 'SCRAP' as const, code: 'TORN', label: { it: 'Strappato', en: 'Torn' }, sortOrder: 2 },
  { kind: 'SCRAP' as const, code: 'STAIN', label: { it: 'Macchia', en: 'Stain' }, sortOrder: 1 },
  { kind: 'REWORK' as const, code: 'SEAM', label: { it: 'Cucitura', en: 'Seam' }, sortOrder: 1 },
]

/** A made-up office: it records each call and answers it in turn (an Error is thrown). */
function office(answers: readonly unknown[]) {
  const calls: { method: HttpMethod; path: string; body: unknown; key: string | undefined }[] = []
  let next = 0
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    calls.push({ method, path, body: options.body, key: options.idempotencyKey })
    const value = answers[next++]
    if (value instanceof Error) throw value
    return (options.schema ? options.schema.parse(value) : value) as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => { throw new Error('no files here') } }
  return { api, calls }
}

describe('owr-a-ns6 — which row may be asked, and who', () => {
  it('a report or a correction that stands; never an undo or a voided row', () => {
    expect(askable(scan())).toBe(true)
    expect(askable(scan({ kind: 'CORRECTION' }))).toBe(true)
    expect(askable(scan({ kind: 'UNDO' }))).toBe(false)
    expect(askable(scan({ voidedById: CHARGED }))).toBe(false)
  })

  it('held in words while the work order is not open (released or in progress)', () => {
    expect(askHeld('RELEASED')).toBeNull()
    expect(askHeld('IN_PROGRESS')).toBeNull()
    expect(askHeld('COMPLETED')).toEqual({ key: 'scans.ask.held.notOpen' })
  })

  it('the right is production.scan.correct (Labour & corrections), nothing else', () => {
    expect(bundlesCanOf(['workorders.view']).correct).toBe(false)
    expect(bundlesCanOf(['production.scan.correct']).correct).toBe(true)
  })
})

describe('owr-a-ns6 — the draft and when Ask can go', () => {
  it('opens at the report as it stands: its good and its lines (the charged operation kept)', () => {
    const draft = draftOf(scan())
    expect(draft.good).toBe(18)
    expect(draft.scrap.map(({ reason, quantity, causedAtOperationId }) => ({ reason, quantity, causedAtOperationId }))).toEqual([{ reason: 'TORN', quantity: 2, causedAtOperationId: CHARGED }])
    expect(draft.rework).toEqual([])
    expect(draft.why).toBe('')
  })

  it('an older answer without lines: the one scrap reason it names, and a rework line to pick', () => {
    const draft = draftOf(scan({ defects: undefined, reworkQuantity: 1 }))
    expect(draft.scrap.map((line) => [line.reason, line.quantity])).toEqual([['TORN', 2]])
    expect(draft.rework.map((line) => [line.reason, line.quantity])).toEqual([['', 1]])
  })

  it('waits until something changed, every line has its reason and garments, and why has 3 characters', () => {
    const report = scan()
    const start = draftOf(report)
    expect(askProblem(report, start)).toEqual({ key: 'scans.ask.held.same' })
    expect(askProblem(report, { ...start, good: 20, why: 'ok' })).toEqual({ key: 'scans.ask.held.why', params: { min: 3 } })
    expect(askProblem(report, { ...start, good: 20, rework: [newLine()], why: 'Two were fine.' })).toEqual({ key: 'scans.ask.held.line' })
    expect(askProblem(report, { ...start, good: 0, scrap: [], why: 'Nothing was made.' })).toEqual({ key: 'scans.ask.held.none' })
    expect(askProblem(report, { ...start, good: 20, scrap: [], why: 'Two were fine.' })).toBeNull()
  })

  it('two lines of one reason are the same as one line (the API merges them)', () => {
    const report = scan()
    const start = draftOf(report)
    const split = { ...start, scrap: [{ ...start.scrap[0]!, quantity: 1 }, { ...start.scrap[0]!, key: 'x', quantity: 1 }] }
    expect(askChanges(report, split)).toBe(false)
  })

  it('the body: the report, the counts, the lines (the charged operation as the report has it) and why, trimmed', () => {
    const report = scan()
    const start = draftOf(report)
    const draft = { ...start, good: 19, scrap: [{ ...start.scrap[0]!, quantity: 1 }], rework: [{ ...newLine(), reason: 'SEAM' }], why: '  One was a seam, not torn.  ' }
    expect(askBody(report, draft)).toEqual({ scanId: SCAN, good: 19, scrap: [{ reason: 'TORN', quantity: 1, causedAtOperationId: CHARGED }], rework: [{ reason: 'SEAM', quantity: 1 }], reason: 'One was a seam, not torn.' })
  })

  it('the reasons of a kind in their order, and their words in the page language', () => {
    expect(reasonsOf(REASONS, 'SCRAP').map((reason) => reason.code)).toEqual(['STAIN', 'TORN'])
    expect(reasonWords('TORN', REASONS, 'it')).toBe('Strappato')
    expect(reasonWords('TORN', null, 'en')).toBe('TORN')
  })
})

describe('owr-a-ns6 — the calls', () => {
  it('Ask posts the office ask once, under the window key; the Scans read now keeps the lines', async () => {
    const { api, calls } = office([{ request: { id: CHARGED }, replayed: false }, { scans: [scan()] }])
    await askCorrection(api, askBody(scan(), { ...draftOf(scan()), good: 20, scrap: [], why: 'Two were fine.' }), 'key-1')
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/production/scans/corrections', key: 'key-1', body: { scanId: SCAN, good: 20, scrap: [], rework: [], reason: 'Two were fine.' } })
    const rows = await bundleScans(api, OP, SCAN)
    expect(rows[0]!.defects).toEqual([{ kind: 'SCRAP', reason: 'TORN', quantity: 2, causedAtOperationId: CHARGED }])
  })

  it('a refusal in this page words; another one in the general words; the rest by kind', () => {
    const refused = (code: string) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, [{ path: `refusal/${code}`, message: 'Refused.' }])
    expect(askFailure(refused('ASKED_ALREADY'))).toEqual({ key: 'scans.ask.refusal.ASKED_ALREADY' })
    expect(askFailure(refused('SOMETHING_NEW'))).toEqual({ key: 'scans.ask.refusal.other' })
    expect(askFailure(new ApiError('forbidden', 403, 'forbidden', 'No.', null, []))).toEqual({ key: 'scans.ask.problem.forbidden' })
    expect(askFailure(new Error('boom'))).toEqual({ key: 'scans.ask.problem.write' })
  })
})

describe('owr-a-ns6 — words and source', () => {
  const KEYS = ['open', 'title', 'body', 'good', 'scrap', 'rework', 'no.scrap', 'no.rework', 'add.scrap', 'add.rework', 'pickReason', 'why', 'whyHint', 'go', 'done', 'reasonsFailed', 'held.notOpen', 'held.line', 'held.good', 'held.none', 'held.same', 'held.why', 'held.noReasons', 'held.readingReasons', 'refusal.other', 'problem.forbidden', 'problem.gone', 'problem.offline', 'problem.write', ...ASK_REFUSALS.map((code) => `refusal.${code}`)]
  it.each(['en', 'it'] as const)('every word is there in %s, and the hint no longer says "never edited here"', (locale) => {
    const words = CATALOGUE[locale][BUNDLES_NAMESPACE]!
    for (const key of KEYS) expect(words[`scans.ask.${key}`], `${locale} scans.ask.${key}`).toBeTruthy()
    expect(words['scans.hint']).not.toMatch(/never edited here|mai qui/)
  })

  it('the row action shows only for the right on a row that stands, held while the work order is not open', () => {
    const view = read('./view/BundleRecordView.tsx')
    expect(view).toContain('model.can.correct && askable(scan) && (')
    expect(view).toContain('heldReason={askWait ? scoped(askWait.key, askWait.params) : null} onClick={() => actions?.onAskOpen?.(scan)}')
    const container = read('./BundleRecord.tsx')
    expect(container).toContain('askCorrection(api, askBody(sent.scan, sent.draft), askKey.current)')
    expect(container).toContain("setNotice({ tone: 'success', words: { key: 'scans.ask.done' } })")
  })
})
