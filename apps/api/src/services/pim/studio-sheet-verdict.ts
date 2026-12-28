/**
 * The channel sheet's rows judged as Publish judges them (red dot repair, 2026-12-24).
 *
 * The sheet stored every problem of a mapped cell as an `error` and threw the KIND of problem away, so a row (and its dot)
 * said "Blocked" where Publish only warns: an eBay value not on eBay's list, a value the channel will retire, a field only
 * a Nexus rule asks for, a missing translation, an empty Condition on a live eBay item. Here each row's issues take their
 * severity from the SAME functions Publish calls:
 *   · which rows are in the listing      `listingStandings` (publication-members.ts);
 *   · one cell's problems                `publishCellJudge` (publish-cell-verdict.ts, value-verdict.ts);
 *   · one row's text                     `rowTextProblems` (publish-review-gate.ts);
 *   · stored item specifics with no column  `ebayStoredSpecificIssues` (handed in: it lives with the plan).
 *
 * No problem disappears: one Publish only warns about stays on the row as a warning. One exception, Publish's own: a
 * variation's copy of a field eBay takes from another row is named on that row alone.
 *
 * What Publish's cell check does not judge at all keeps the sheet's own severity: the price, stock and photos of a listing
 * that is not live yet (its publisher checks them), a missing category or missing rules, and the variation theme's checks.
 *
 * Pure: the caller reads the database.
 */
import { contentField } from './content-resolver.js'
import type { ListingLevelField } from './ebay-listing-level.js'
import type { ResolvedCell } from './mapping/resolve-batch.service.js'
import type { ReadinessIssue } from './sheet-rows.service.js'
import { familyMemberIssues, type listingStandings } from './publication-members.js'
import { publishCellJudge } from './publish-cell-verdict.js'
import type { RowTextProblem } from './publish-review-gate.js'

/** The sheet's own checks of the listing's set-up and structure: Publish's cell check says nothing about them. */
const OWN_KINDS: ReadonlySet<string> = new Set(['category-unset', 'rules-missing', 'theme-unset', 'theme-deprecated', 'collision', 'attribute-unbound', 'value-missing'])
/** The owners whose values another Publish step assembles and checks (`deferred`, resolve-batch.service.ts). */
const DEFERRED_OWNERS = ['Pricing', 'Inventory', 'Media', 'Product media', 'Channel-reported data']

export interface VerdictRow { id: string; sku: string; parentId: string | null; isParent: boolean; readiness: { issues: ReadinessIssue[] } }
export interface VerdictColumn { key: string; label: string }

export interface SheetVerdictInput {
  channel: string
  /** "eBay · IT", for the sentence that names who requires a value. */
  place: string
  familyId: string
  /** The rows of ONE listing (primary or alias) of ONE family. */
  rows: VerdictRow[]
  standings: ReturnType<typeof listingStandings>
  isFamily: boolean
  /** A row's resolved cells by the channel's own field name; undefined when the mapping run did not answer for it. */
  cellsOf: (productId: string) => Record<string, ResolvedCell> | undefined
  /** The sheet's column for a channel field (its first slot), when the sheet has one. */
  columnOf: (field: string) => VerdictColumn | undefined
  /** The sheet's column of a text field (`title`, `description`, `bulletPoints`, `keywords`). */
  textColumnOf?: (field: string) => VerdictColumn | undefined
  /** The sheet's column of an eBay item specific by its eBay name ("Other item specifics"). */
  specificColumnOf?: (name: string) => VerdictColumn | undefined
  /** eBay: the category's fields and the listing's axes (null: a single listing). */
  fields: readonly ListingLevelField[]
  axes: Set<string> | null
  /** The family's own variation axes, as the product stores them. */
  familyAxes?: readonly unknown[]
  live: (productId: string) => boolean
  /** What Publish says about this row's text in the sheet's language. */
  textOf: (productId: string, variationText: boolean) => RowTextProblem[]
  /** eBay's stored item specifics that no column shows (`ebayStoredSpecificIssues`), over the rows given. */
  storedSpecifics?: (rows: Array<{ productId: string; sku: string; isParent: boolean }>, axes: Set<string>) => Array<{ productId?: string; field?: string; message: string }>
}

/** A row's issues become Publish's answer about that row. Mutates `readiness.issues` only; the caller restates the state. */
export function applyPublishVerdict(input: SheetVerdictInput): void {
  const { channel, familyId, standings } = input
  // The rows this listing sends — for a listing that does not exist yet, every row of the family: what is still to fill.
  const included = input.rows.filter(row => standings.included.has(row.id)).map(row => ({ productId: row.id, sku: row.sku, isParent: row.id === familyId }))
  const axes = included.length > 1 && included.some(row => row.isParent) ? input.axes : null
  const judge = publishCellJudge({ channel, familyId, rows: included, fields: input.fields, axes, familyAxes: input.familyAxes,
    valueOf: (productId, field) => input.cellsOf(productId)?.[field]?.value, live: input.live })

  for (const row of input.rows) {
    const issues = row.readiness.issues
    const cells = input.cellsOf(row.id)
    if (!standings.included.has(row.id) || !cells) {
      // Not sent, or the mapping run did not answer: the sheet's own words stay. A missing translation never blocks.
      row.readiness.issues = issues.map(translationWarns)
      continue
    }
    const blocks = new Map<string, ReadinessIssue>(), warns = new Map<string, ReadinessIssue>()
    /** Columns Publish's cell check answered for; columns whose value eBay takes from another row; columns it leaves to a later step. */
    const judged = new Set<string>(), elsewhere = new Set<string>(), later = new Set<string>()
    for (const [field, cell] of Object.entries(cells)) {
      const column = input.columnOf(field) ?? { key: field, label: cell.label ?? field }
      const answer = judge(row.id, field, cell)
      if (answer === 'otherRow') { elsewhere.add(column.key); continue }
      const owner = cell.sourceOwner?.label
      if (answer !== 'notContent' && !input.live(row.id) && owner && (channel === 'SHOPIFY' || DEFERRED_OWNERS.includes(owner))) later.add(column.key)
      judged.add(column.key)
      for (const problem of answer === 'notContent' ? [] : answer) {
        const into = problem.severity === 'error' ? blocks : warns
        if (!into.has(column.key)) into.set(column.key, { key: column.key, label: column.label, message: problem.rule === 'required' && problem.severity === 'error' ? `${column.label} is required by ${input.place}` : withoutName(cell.label ?? field, problem.message), severity: problem.severity === 'error' ? 'error' : 'warn', rule: problem.rule })
      }
    }
    const kept: ReadinessIssue[] = []
    for (const issue of issues) {
      if (issue.kind && OWN_KINDS.has(issue.kind)) { kept.push(issue); continue }
      if (elsewhere.has(issue.key) && !judged.has(issue.key)) continue
      if (issue.severity === 'warn' || issue.kind === 'language-fallback') { kept.push(translationWarns(issue)); continue }
      const block = blocks.get(issue.key), warn = warns.get(issue.key)
      if (block) kept.push({ ...issue, rule: block.rule, ...(block.rule === 'required' ? { message: block.message } : {}) })
      else if (later.has(issue.key)) kept.push(issue)
      // Publish does not block it: a warning. Its own sentence where that says more (eBay keeps the Condition it has).
      else kept.push({ ...issue, severity: 'warn', ...(warn ? { rule: warn.rule } : {}), ...(warn?.rule === 'required' ? { message: warn.message } : {}) })
    }
    // What only Publish's check found. A blocked field is named as an error even beside a warning about the same field.
    for (const [key, block] of blocks) if (!kept.some(issue => issue.key === key && issue.severity === 'error')) kept.push(block)
    for (const [key, warn] of warns) if (!kept.some(issue => issue.key === key)) kept.push(warn)

    for (const problem of input.textOf(row.id, !!axes && row.id !== familyId)) {
      const column = input.textColumnOf?.(problem.field)
      const key = column?.key ?? problem.field
      const label = column?.label ?? problem.field
      if (problem.severity === 'error') {
        if (!kept.some(issue => issue.key === key && issue.severity === 'error')) kept.push({ key, label, message: problem.message, severity: 'error', rule: 'nexus' })
      } else if (!kept.some(issue => issue.key === key)) kept.push({ key, label, message: problem.message, severity: 'warn', rule: 'nexus' })
    }
    row.readiness.issues = kept
  }

  if (axes && input.storedSpecifics) for (const issue of input.storedSpecifics(included, axes)) {
    const row = input.rows.find(r => r.id === issue.productId)
    const label = String(issue.field ?? '').replace(/^itemSpecifics\./, '')
    const column = input.specificColumnOf?.(label)
    const key = column?.key ?? issue.field ?? ''
    if (!row) continue
    row.readiness.issues = [...row.readiness.issues.filter(own => own.key !== key), { key, label: column?.label ?? label, message: withoutName(label, issue.message), severity: 'error', rule: 'length' }]
  }
  // Who is in the listing: Publish refuses a family with no variants, or without its main row.
  if (standings.started) {
    const main = input.rows.find(row => row.id === familyId)
    for (const message of familyMemberIssues({ isFamily: input.isFamily, familyId, members: standings.members }))
      main?.readiness.issues.push({ key: '', label: 'Variants', message, severity: 'error' })
  }
}

const translationWarns = (issue: ReadinessIssue): ReadinessIssue => issue.kind === 'language-fallback' ? { ...issue, severity: 'warn' } : issue
/** The cell's sentence without Publish's "Label: " head — the issue carries its label apart. */
const withoutName = (name: string, message: string) => message.startsWith(`${name}: `) ? message.slice(name.length + 2) : message

/** The sheet's column of a text field, by the field its key stands for. */
export const textColumns = <C extends { key: string }>(columns: readonly C[]) => {
  const byField = new Map<string, C>()
  for (const column of columns) { const field = contentField(column.key); if (!byField.has(field)) byField.set(field, column) }
  return (field: string) => byField.get(field)
}
