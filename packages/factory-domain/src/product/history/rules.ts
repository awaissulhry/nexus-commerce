/**
 * owr-s4-14b item 14 (SP-22 / SP-23; design prototype prod.js:114-131 `prodHist` + `prodHistSec`) — a product's "What changed",
 * pure: the audit rows of the product's records (the Tech pack's history read, techpack/documents historyOf, without "since"),
 * one line per change, newest first. A line is a CODE (the web says it in its own words, en + it; never the API's English), a
 * subject (data: a revision number, a logo's letter, a cost's name, an ask's words), "from → to" values (data), when, and who:
 *
 *   who      ONE allow-list (owr-common § 5 "history faces through ONE allow-list"): an office person by name; a floor write
 *            "Floor"; a portal or link write "Customer"; a job "System" — never a floor operator's or a customer's person.
 *   money    a line of a cost (costing.*, the style's cost sheets and other costs) is a COST line: the owner's own list
 *            (prod.js:116 "Nobody else gets a money line"). The route sends cost lines only with the cost grain (a money.cost field
 *            of the answer: the grain filter drops it for everyone else) — never in `lines`.
 *   price    a price change (the size surcharges, sales.*, a price list) is never a line of the product's history: prices live with
 *            the agreed prices (Sam's read has no price; the owner's neither — the design's list has none).
 *   one row  a command that writes several audit rows (a new revision writes the revision's row and the style's) is ONE line.
 */

export const HISTORY_CODES = [
  'PRODUCT_MADE',
  'PRODUCT_CHANGED',
  'NAME',
  'CE_CLASS',
  'SIZED',
  'SIZES',
  'SIZES_CHANGED',
  'STATUS',
  'REVISION_STARTED',
  'REVISION_RELEASED',
  'DRAFT_DROPPED',
  'MATERIALS',
  'LEATHERS',
  'ROUTE',
  'PROTECTORS',
  'COLOURWAYS',
  'PICTURE_ADDED',
  'PICTURE_TAKEN_OUT',
  'PICTURE_CHANGED',
  'PINS',
  'LOGO_ADDED',
  'LOGO_CHANGED',
  'LOGO_TAKEN_OUT',
  'LOGO_PUT_BACK',
  'TECH_PACK_PDF',
  'COMPLIANCE',
  // owr-s5-f5 (row 8; prototype mat.js:75 `mlog(p, 'CE certificate', 'Check again', 'Checked')`): "It is checked" on Materials.
  'CE_CHECKED',
  'CHANGE_ASKED',
  'CHANGE_DONE',
  'CHANGE_REJECTED',
  'OTHER',
] as const
export type HistoryCode = (typeof HISTORY_CODES)[number]

/** The owner's own lines (prod.js:123 `S.costLog`): a cost, never shown without the cost grain. */
export const COST_CODES = ['STANDARD_COST_KEPT', 'STANDARD_COST_ASKED', 'COST_SHEET_MADE', 'COST_SHEET_APPROVED', 'COST_SHEET_CHANGED', 'OTHER_COST', 'COST_CHANGED'] as const
export type CostCode = (typeof COST_CODES)[number]

/** Who, through ONE allow-list: an office person (by name), the floor, the customer (portal or link), a job. */
export const HISTORY_SOURCES = ['OFFICE', 'FLOOR', 'CUSTOMER', 'SYSTEM'] as const
export type HistorySource = (typeof HISTORY_SOURCES)[number]

/** "How it is sized" values (prod.js:117 PH_F.mtm): the web says them in words. */
export const SIZED_VALUES = ['MADE_TO_MEASURE', 'IN_SIZES'] as const

/** One audit row as the history reads it (techpack/pdfs HistoryFacts with the row's record, before and audience). */
export interface HistoryRow {
  readonly action: string
  readonly recordType: string
  readonly recordId?: string
  readonly at: string
  /** The office person's name (an OFFICE row only); null: not an office person, or not known. */
  readonly by: string | null
  readonly audience?: string
  readonly before?: unknown
  readonly after: unknown
  /** One request's rows share the moment and the person: with the action they make one line. */
  readonly actorId?: string
}

export interface HistoryLine<C extends string = HistoryCode> {
  readonly code: C
  readonly subject: string | null
  readonly from: string | null
  readonly to: string | null
  readonly at: string
  readonly source: HistorySource
  readonly by: string | null
}

/** The channel of an audit row through the allow-list; an unknown one is a job (never shown as an office person). */
export const sourceOf = (audience: string | undefined): HistorySource =>
  audience === 'OFFICE' ? 'OFFICE' : audience === 'FLOOR' ? 'FLOOR' : audience === 'PARTNER' || audience === 'LINK' ? 'CUSTOMER' : 'SYSTEM'

/** A price change: never a line (see the head). */
const PRICE = /price|surcharge|^sales\.|^portal\.|^pricing\./i
/** A cost: the owner's own list. */
const COST = /^costing\./

export const isPriceRow = (row: Pick<HistoryRow, 'action'>): boolean => PRICE.test(row.action) && !COST.test(row.action)
export const isCostRow = (row: Pick<HistoryRow, 'action'>): boolean => COST.test(row.action)

const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : null)
const sizesText = (value: unknown): string | null => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string').join(' · ') || null : null)
const numbers = (value: unknown): number[] => (Array.isArray(value) ? value.filter((entry): entry is number => typeof entry === 'number') : [])
/** A marked money value of an audit row (`{ $money, value }`, money/marked markMoney) or a plain one, as a decimal string. */
export const amountText = (value: unknown): string | null => { // owr-s5-f5: the cost log (costing/cost-log/rules) reads it too
  const marked = record(value)
  return marked && '$money' in marked ? text(marked['value']) : text(value)
}

/** One request's rows of the same action are ONE line: the first row of each (moment, person, action), the revision's first. */
export function oneRowPerChange<R extends HistoryRow>(rows: readonly R[]): R[] {
  const seen = new Map<string, R>()
  for (const row of rows) {
    const key = `${row.at}\u0000${row.actorId ?? row.by ?? ''}\u0000${row.action}`
    const kept = seen.get(key)
    if (!kept || (kept.recordType !== 'StyleRevision' && row.recordType === 'StyleRevision')) seen.set(key, row)
  }
  return [...seen.values()]
}

/** Newest first (the design's sort, prod.js:124), the same moment in the order read. */
export const newestFirst = <L extends { readonly at: string }>(lines: readonly L[]): L[] =>
  lines
    .map((line, index) => ({ line, index }))
    .sort((a, b) => (a.line.at < b.line.at ? 1 : a.line.at > b.line.at ? -1 : a.index - b.index))
    .map((entry) => entry.line)

const line = <C extends string>(row: HistoryRow, code: C, values: { subject?: string | null; from?: string | null; to?: string | null } = {}): HistoryLine<C> => ({
  code,
  subject: values.subject ?? null,
  from: values.from ?? null,
  to: values.to ?? null,
  at: row.at,
  source: sourceOf(row.audience),
  by: sourceOf(row.audience) === 'OFFICE' ? row.by : null,
})

/** A style's own fields the design names (prod.js:117 PH_F: how it is sized, sizes, CE class; and the name); the rest is "Product changed". */
function styleUpdateLines(row: HistoryRow): HistoryLine[] {
  const before = record(row.before) ?? {}
  const after = record(row.after) ?? {}
  const out: HistoryLine[] = []
  let rest = false
  for (const field of Object.keys(after)) {
    if (field === 'name') out.push(line(row, 'NAME', { from: text(before['name']), to: text(after['name']) }))
    else if (field === 'ppeClass') out.push(line(row, 'CE_CLASS', { from: text(before['ppeClass']), to: text(after['ppeClass']) }))
    else if (field === 'mtmAllowed') out.push(line(row, 'SIZED', { from: before['mtmAllowed'] === true ? 'MADE_TO_MEASURE' : before['mtmAllowed'] === false ? 'IN_SIZES' : null, to: after['mtmAllowed'] === true ? 'MADE_TO_MEASURE' : 'IN_SIZES' }))
    else if (field === 'sizes') out.push(line(row, 'SIZES', { from: sizesText(before['sizes']), to: sizesText(after['sizes']) }))
    else rest = true
  }
  if (rest || out.length === 0) out.push(line(row, 'PRODUCT_CHANGED'))
  return out
}

/** The words of a pin change (pictures.ts pinChangesOf in the audit row): the pins named, as the tech pack's history says them. */
function pinsOf(after: Record<string, unknown> | null): string | null {
  const pins = record(after?.['pins'])
  if (!pins) return null
  const all = [...new Set(['added', 'changed', 'moved', 'out', 'back', 'removed'].flatMap((key) => numbers(pins[key])))].sort((a, b) => a - b)
  return all.length > 0 ? all.join(', ') : null
}

/**
 * The lines of one product row (not a cost, not a price): the product, its revisions, the material list, the route, the sizes, the
 * protectors, the colourways, the pictures and logos, the tech pack PDFs. `revisionOf` names a StyleRevision row's number.
 */
export function productLinesOf(row: HistoryRow, revisionOf: (revisionId: string) => number | null): HistoryLine[] {
  if (isCostRow(row) || isPriceRow(row)) return []
  const after = record(row.after)
  const revision = row.recordType === 'StyleRevision' && row.recordId ? revisionOf(row.recordId) : null
  const revisionText = revision === null ? text(record(after?.['revision'])?.['revision'] ?? after?.['revision']) : String(revision)
  const action = row.action
  if (action === 'product.styles.create' || action === 'product.styles.duplicate' || action === 'product.styles.commerceImport') return [line(row, 'PRODUCT_MADE')]
  if (action === 'product.styles.update') return styleUpdateLines(row)
  if (action === 'product.styles.archive' || action === 'product.styles.reactivate' || action === 'product.styles.setStatus') {
    const before = record(row.before)
    return [line(row, 'STATUS', { from: text(before?.['status']), to: text(after?.['status']) ?? (action === 'product.styles.archive' ? 'ARCHIVED' : null) })]
  }
  // An import was taken back, or brought back: put away and there again is its status; else only colours and sizes went or came.
  if (action === 'imports.takeBack' || action === 'imports.bringBack') {
    const to = text(after?.['status'])
    return [to === null ? line(row, 'COLOURWAYS') : line(row, 'STATUS', { from: text(record(row.before)?.['status']), to })]
  }
  if (action === 'product.styles.createRevision' || action === 'product.bom.copyRevision') return [line(row, 'REVISION_STARTED', { subject: revisionText })]
  if (action === 'product.bom.release' || action.startsWith('product.release.')) return [line(row, 'REVISION_RELEASED', { subject: revisionText })]
  if (action === 'product.bom.obsolete') return [line(row, 'DRAFT_DROPPED', { subject: revisionText })]
  if (/^product\.styles\.(addSizes|reorderSizes|updateSize)$/.test(action) || action.startsWith('product.measures.') || action.startsWith('product.mtm') || action.startsWith('product.grading.')) return [line(row, 'SIZES_CHANGED')]
  if (/^product\.styles\.(addColourway|updateColourway|generateSkus|updateSku)$/.test(action) || action.startsWith('product.colours.')) return [line(row, 'COLOURWAYS')]
  if (action === 'product.leathers.set') return [line(row, 'LEATHERS')]
  // owr-s5-f5 (row 8): "It is checked" — "CE certificate · Check again → Checked" (the web says both values in words), before the
  // material list's own rule (the action is the BOM module's).
  if (action === 'product.bom.ceChecked') return [line(row, 'CE_CHECKED', { from: 'CHECK_AGAIN', to: 'CHECKED' })]
  if (action.startsWith('product.bom') || action.startsWith('product.bomLines.') || action.startsWith('product.bomStructure.')) return [line(row, 'MATERIALS')]
  if (action.startsWith('product.routing.') || action.startsWith('product.minutes') || action.startsWith('product.routes')) return [line(row, 'ROUTE')]
  if (action.startsWith('product.protectors.')) return [line(row, 'PROTECTORS')]
  if (action === 'product.pictures.add' || action === 'product.pictures.copy') return [line(row, 'PICTURE_ADDED')]
  if (action === 'product.pictures.remove') return [line(row, 'PICTURE_TAKEN_OUT')]
  if (action === 'product.pictures.update') {
    const pins = pinsOf(after)
    return [pins ? line(row, 'PINS', { subject: pins }) : line(row, 'PICTURE_CHANGED')]
  }
  if (action.startsWith('product.pictures.')) return [line(row, 'PICTURE_CHANGED')]
  if (action === 'product.artwork.add') return [line(row, 'LOGO_ADDED', { subject: text(after?.['name']) })]
  if (action === 'product.artwork.change') return [line(row, 'LOGO_CHANGED', { subject: text(after?.['letter']) ?? text(after?.['name']) })]
  if (action === 'product.artwork.takeOut') return [line(row, 'LOGO_TAKEN_OUT', { subject: text(after?.['name']) })]
  if (action === 'product.artwork.putBack') return [line(row, 'LOGO_PUT_BACK', { subject: text(after?.['name']) })]
  if (action.startsWith('product.techpack.')) return [line(row, 'TECH_PACK_PDF', { subject: revisionText })]
  if (action.startsWith('product.compliance.')) return [line(row, 'COMPLIANCE')]
  if (action.startsWith('product.styles.')) return [line(row, 'PRODUCT_CHANGED')]
  return [line(row, 'OTHER')]
}

/** The lines of one ask (a ChangeRequest row of the product): asked, done (ACCEPTED or DONE, prod.js:182 "→ Done"), rejected. */
export function askLinesOf(row: HistoryRow, titleOf: (requestId: string) => string | null): HistoryLine[] {
  const title = row.recordId ? titleOf(row.recordId) : null
  if (row.action === 'product.changes.raiseRequest' || row.action === 'product.changes.reportFromFloor') return [line(row, 'CHANGE_ASKED', { to: title })]
  if (row.action === 'product.changes.moveRequest' || row.action === 'product.changes.requestDone') {
    const status = text(record(row.after)?.['status'])
    if (status === 'ACCEPTED' || status === 'DONE') return [line(row, 'CHANGE_DONE', { from: title })]
    if (status === 'REJECTED') return [line(row, 'CHANGE_REJECTED', { from: title })]
  }
  return []
}

/**
 * The lines of one cost row (the owner's own list, prod.js:116): a kept standard cost or one sent for a yes (costing.keepCost on the
 * style), a cost sheet version made, approved or changed (`sheetOf` names its version), an other cost added, changed or taken out
 * (its name, the amounts before and after), any other cost of the product.
 */
export function costLinesOf(row: HistoryRow, sheetOf: (sheetId: string) => number | null): HistoryLine<CostCode>[] {
  if (!isCostRow(row)) return []
  const before = record(row.before)
  const after = record(row.after)
  if (row.action === 'costing.keepCost') {
    const version = text(after?.['sheetVersion'])
    return [line(row, after?.['mode'] === 'SENT_FOR_APPROVAL' ? 'STANDARD_COST_ASKED' : 'STANDARD_COST_KEPT', { subject: version })]
  }
  if (row.recordType === 'CostSheet') {
    const version = row.recordId ? sheetOf(row.recordId) : null
    const subject = version === null ? null : String(version)
    if (row.action === 'costing.createCostSheetVersion') return [line(row, 'COST_SHEET_MADE', { subject })]
    if (row.action === 'costing.approveCostSheetVersion') return [line(row, 'COST_SHEET_APPROVED', { subject })]
    return [line(row, 'COST_SHEET_CHANGED', { subject })]
  }
  if (row.recordType === 'StyleOtherCost') return [line(row, 'OTHER_COST', { subject: text(after?.['name']) ?? text(before?.['name']), from: amountText(before?.['amount']), to: amountText(after?.['amount']) })]
  return [line(row, 'COST_CHANGED')]
}

/** A released revision as its own row says it (StyleRevision.releasedAt / releasedById, the person's office name). */
export interface ReleasedRevisionFacts {
  readonly revision: number
  readonly releasedAt: string
  /** Who released it; null: not known (no person on the row). */
  readonly releasedById: string | null
  /** The office name of that person; null: not known. */
  readonly by: string | null
}

/**
 * owr-s4-15b (look round 3 TP-5 a: the Tech pack's part 11 said "Revision 1 · released" while Versions › What changed said "No change
 * yet"; design prod.js:173 `plog(p, 'Revision', 'Rev n draft', 'Rev n released')` and techpack.js:128 part 11 read ONE history): a
 * revision released is a change on both — every released revision is ONE line REVISION_RELEASED; from its own row when no audit row of
 * the release names it (a revision released by a seed, an import, or before the audit kept it). Who: the office person of the row
 * (by name, else "A colleague"), no person: the system.
 */
export function releaseLinesOf(revisions: readonly ReleasedRevisionFacts[], lines: readonly Pick<HistoryLine, 'code' | 'subject'>[]): HistoryLine<'REVISION_RELEASED'>[] {
  const said = new Set(lines.filter((entry) => entry.code === 'REVISION_RELEASED').map((entry) => entry.subject))
  return revisions
    .filter((revision) => !said.has(String(revision.revision)))
    .map((revision) => ({
      code: 'REVISION_RELEASED' as const,
      subject: String(revision.revision),
      from: null,
      to: null,
      at: revision.releasedAt,
      source: revision.releasedById ? ('OFFICE' as const) : ('SYSTEM' as const),
      by: revision.releasedById ? revision.by : null,
    }))
}

/** "n older lines are kept" (prod.js:130): the design shows the newest 12. */
export const HISTORY_SHOWN = 12
