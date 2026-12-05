import { isOpen } from '@nexus/factory-domain/production/scans/rules'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import type { Phrase } from '../../_shared/model'
import type { WorkOrderStatus } from '../../_shared/api'
import type { CorrectionAsk, DefectLine, RecordScan, ScanReason } from '../api'

/**
 * owr-a-ns6 (no-stops S6; research-BUILD-A.md row 4; BLOCKS C37, the office half) — "Ask a correction…" on a bundle's Scans, pure.
 * The office asks a correction of a report for the person who took it (`POST /production/scans/corrections`, production.scan.correct,
 * #2722): the report's counts and its scrap and rework lines, changed, and why. The report stays (c.c. art. 2101); ANOTHER person decides
 * the ask in Labour & corrections or on the floor (four eyes: the server's SELF_APPROVAL). Keys of `production-bundles` (`scans.ask.*`).
 */

export type AskKind = 'SCRAP' | 'REWORK'

/** One scrap or rework line of the ask: a reason with its garments (`key`: the row's own id on the screen). */
export interface AskLine {
  readonly key: string
  readonly reason: string
  readonly quantity: number
  /** The operation the defect is charged to, kept as the report has it (never shown, never changed here). */
  readonly causedAtOperationId: string | null
}

export interface AskDraft {
  readonly good: number
  readonly scrap: readonly AskLine[]
  readonly rework: readonly AskLine[]
  readonly why: string
}

/** The ask's window: the report, the draft, the reasons read, and the send. */
export interface AskState {
  readonly scan: RecordScan
  readonly draft: AskDraft
  readonly reasons: { readonly value: readonly ScanReason[] | null; readonly problem: boolean }
  readonly busy: boolean
  readonly problem: Phrase | null
}

/** The reason's limits: the API's (3 to 300 characters, trimmed). */
export const ASK_WHY = Object.freeze({ min: 3, max: 300 })

const phrase = (key: string, params?: Phrase['params']): Phrase => (params ? { key, params } : { key })

/** A row that stands: a report or a correction no undo or later correction voided (an undo is never corrected). */
export const askable = (scan: Pick<RecordScan, 'kind' | 'voidedById'>): boolean => scan.kind !== 'UNDO' && scan.voidedById === null

/** Why "Ask a correction…" waits on this bundle: its work order is not open (released or in progress), so its reports do not change. */
export const askHeld = (status: WorkOrderStatus): Phrase | null => (isOpen(status) ? null : phrase('scans.ask.held.notOpen'))

let lineSeq = 0
const lineKey = (): string => `l${(lineSeq += 1)}`

const lineOf = (line: Pick<DefectLine, 'reason' | 'quantity' | 'causedAtOperationId'>): AskLine => ({ key: lineKey(), reason: line.reason, quantity: line.quantity, causedAtOperationId: line.causedAtOperationId ?? null })

/** The report's own lines of a kind: its `defects`; an older answer without them: the one scrap reason it names, else one line to pick. */
function reportLines(scan: RecordScan, kind: AskKind): AskLine[] {
  if (scan.defects) return scan.defects.filter((line) => line.kind === kind).map(lineOf)
  const count = kind === 'SCRAP' ? scan.scrapQuantity : scan.reworkQuantity
  if (count < 1) return []
  return [lineOf({ reason: kind === 'SCRAP' ? (scan.scrapReason ?? '') : '', quantity: count, causedAtOperationId: null })]
}

/** The window opens at the report as it stands. */
export function draftOf(scan: RecordScan): AskDraft {
  return { good: scan.goodQuantity, scrap: reportLines(scan, 'SCRAP'), rework: reportLines(scan, 'REWORK'), why: '' }
}

export const linesTotal = (lines: readonly AskLine[]): number => lines.reduce((total, line) => total + line.quantity, 0)

/** The lines as the API merges them (per reason and charged operation, sorted), to tell whether the ask changes anything. */
function merged(lines: readonly Pick<AskLine, 'reason' | 'quantity' | 'causedAtOperationId'>[]): string {
  const sums = new Map<string, number>()
  for (const line of lines) {
    const key = `${line.reason}|${line.causedAtOperationId ?? ''}`
    sums.set(key, (sums.get(key) ?? 0) + line.quantity)
  }
  return [...sums.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, quantity]) => `${key}=${quantity}`)
    .join(';')
}

/** The ask changes a count or a reason of the report. */
export function askChanges(scan: RecordScan, draft: AskDraft): boolean {
  const before = draftOf(scan)
  return draft.good !== before.good || merged(draft.scrap) !== merged(before.scrap) || merged(draft.rework) !== merged(before.rework)
}

/** Why Ask waits (null: it can go): a line without its reason or garments, no garment at all, nothing changed, or no reason why. */
export function askProblem(scan: RecordScan, draft: AskDraft): Phrase | null {
  const lines = [...draft.scrap, ...draft.rework]
  if (lines.some((line) => line.reason === '' || !Number.isInteger(line.quantity) || line.quantity < 1)) return phrase('scans.ask.held.line')
  if (!Number.isInteger(draft.good) || draft.good < 0) return phrase('scans.ask.held.good')
  if (draft.good + linesTotal(lines) < 1) return phrase('scans.ask.held.none')
  if (!askChanges(scan, draft)) return phrase('scans.ask.held.same')
  const why = draft.why.trim().length
  if (why < ASK_WHY.min || why > ASK_WHY.max) return phrase('scans.ask.held.why', { min: ASK_WHY.min })
  return null
}

const bodyLine = (line: AskLine) => ({ reason: line.reason, quantity: line.quantity, ...(line.causedAtOperationId ? { causedAtOperationId: line.causedAtOperationId } : {}) })

/** The body of `POST /production/scans/corrections`. */
export function askBody(scan: RecordScan, draft: AskDraft): CorrectionAsk {
  return { scanId: scan.id, good: draft.good, scrap: draft.scrap.map(bodyLine), rework: draft.rework.map(bodyLine), reason: draft.why.trim() }
}

/** A new empty line of a kind (its reason to pick, one garment). */
export const newLine = (): AskLine => ({ key: lineKey(), reason: '', quantity: 1, causedAtOperationId: null })

/** The refusals of the ask that have their own words (any other: the general one). */
export const ASK_REFUSALS = [
  'SAME_COUNTS',
  'ASKED_ALREADY',
  'VOIDED_ALREADY',
  'NOT_A_REPORT',
  'WORK_ORDER_NOT_OPEN',
  'MORE_THAN_BUNDLE',
  'MORE_THAN_PASSED',
  'LESS_THAN_TAKEN',
  'PREVIOUS_NOT_REPORTED',
  'NO_COUNT',
  'UNKNOWN_SCAN',
  'UNKNOWN_REASON',
  'UNPLANNED_GOOD_ONLY',
  'CHARGED_OPERATION_UNKNOWN',
] as const
const REFUSALS: ReadonlySet<string> = new Set(ASK_REFUSALS)

/** The API's answer to a refused or failed ask, in this page's words. */
export function askFailure(error: unknown): Phrase {
  if (!isApiError(error)) return phrase('scans.ask.problem.write')
  const code = error.issues.map(issuePath).find((path) => path.startsWith('refusal/'))?.split('/')[1]
  if (code) return REFUSALS.has(code) ? phrase(`scans.ask.refusal.${code}`) : phrase('scans.ask.refusal.other')
  switch (error.kind) {
    case 'forbidden':
    case 'step_up':
      return phrase('scans.ask.problem.forbidden')
    case 'not_found':
      return phrase('scans.ask.problem.gone')
    case 'unavailable':
      return phrase('scans.ask.problem.offline')
    default:
      return phrase('scans.ask.problem.write')
  }
}

/** A reason's words in the page's language (the code when the list is not read). */
export function reasonWords(code: string, reasons: readonly ScanReason[] | null, locale: 'it' | 'en'): string {
  const reason = reasons?.find((entry) => entry.code === code)
  return reason ? reason.label[locale] || reason.label.en : code
}

/** The reasons of a kind to pick from, in their order. */
export const reasonsOf = (reasons: readonly ScanReason[] | null, kind: AskKind): ScanReason[] => (reasons ?? []).filter((reason) => reason.kind === kind).sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
