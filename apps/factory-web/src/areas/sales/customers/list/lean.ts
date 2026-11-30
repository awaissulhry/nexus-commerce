import { CheckCheck, Factory, Hourglass, Package, Printer, Truck, type LucideIcon } from 'lucide-react'
import type { PartyWorkBand, PartyWorkGroup } from '../../../parties/_shared/api'
import type { DepartmentTone } from '../../../../lib/department/model'
import { CUSTOMER_HIDDEN_COLUMNS, WIDE_ONLY_COLUMNS } from './model'

/**
 * owr-s2-10b step 1 (O8; prototype rec.js custList, :254) — the customers list as the design, pure: the "All customers" card (its
 * count, the sentence "n customers need you now. m orders in work.", the six group tiles of the customers' orders) and the design's
 * simple table (Customer · Needs us · Work · Next promise · New messages). Today's working extras (the search, Filters, the views,
 * Import, New customer, the Picture column, Last order, Overdue, the row's menu) stay — in ONE closed "More" or in Customise; nothing a
 * person uses is lost. The counts are the band's read (the server's), never summed from the loaded rows.
 */

/** The six tiles of the card, in the design's order (Needs us is the sentence, not a tile). */
export const LEAN_GROUPS: readonly Exclude<PartyWorkGroup, 'NEEDS_US'>[] = Object.freeze(['NOT_SENT', 'NOT_STARTED', 'IN_PRODUCTION', 'READY', 'SHIPPED', 'DONE'] as const)

/** Each tile's mark and tone (prototype GRP_ICON and ORD_GROUPS: printer violet · hourglass blue · factory orange · package emerald · truck cyan · checks emerald). */
export const LEAN_TILE_LOOK: Readonly<Record<(typeof LEAN_GROUPS)[number], { readonly icon: LucideIcon; readonly tone: DepartmentTone; readonly key: string }>> = Object.freeze({
  NOT_SENT: { icon: Printer, tone: 'violet', key: 'lean.group.NOT_SENT' },
  NOT_STARTED: { icon: Hourglass, tone: 'blue', key: 'lean.group.NOT_STARTED' },
  IN_PRODUCTION: { icon: Factory, tone: 'orange', key: 'lean.group.IN_PRODUCTION' },
  READY: { icon: Package, tone: 'emerald', key: 'lean.group.READY' },
  SHIPPED: { icon: Truck, tone: 'cyan', key: 'lean.group.SHIPPED' },
  DONE: { icon: CheckCheck, tone: 'emerald', key: 'lean.group.DONE' },
})

/** The groups whose orders are "in work" (the design: every confirmed order that is not delivered yet). */
const IN_WORK: ReadonlySet<PartyWorkGroup> = new Set(['NOT_SENT', 'NOT_STARTED', 'IN_PRODUCTION', 'READY', 'SHIPPED'])

export interface LeanTile {
  readonly group: (typeof LEAN_GROUPS)[number]
  /** The group's orders (null: not read yet — "—", never 0). */
  readonly count: number | null
  readonly icon: LucideIcon
  readonly tone: DepartmentTone
  /** The tile's words (a `customers-list` key). */
  readonly key: string
}

/** The six tiles with the band's order counts (no band yet: every count null). */
export function leanTilesOf(band: PartyWorkBand | null): LeanTile[] {
  return LEAN_GROUPS.map((group) => {
    const entry = band?.groups.find((item) => item.group === group)
    return { group, count: band ? (entry?.orders ?? 0) : null, ...LEAN_TILE_LOOK[group] }
  })
}

/** The card's sentence: how many customers need us now, how many orders are in work (null: not read yet). */
export function leanAnswerOf(band: PartyWorkBand | null): { readonly needs: number; readonly inWork: number } | null {
  if (!band) return null
  const needs = band.groups.find((item) => item.group === 'NEEDS_US')?.customers ?? 0
  const inWork = band.groups.filter((item) => IN_WORK.has(item.group)).reduce((sum, item) => sum + (item.orders ?? 0), 0)
  return { needs, inWork }
}

/**
 * The columns hidden at first on the design's face (prototype custList: Customer · Needs us · Work · Next promise · New messages): today's
 * identity columns, Last order and Overdue, the Picture and the row's ⋯ — every one still in Customise (a saved view shows it again) and
 * in the exported file. The row's doors stay without its ⋯: the name opens the customer (⌘ / Ctrl: a new tab), New messages its thread,
 * a Work chip its Work tab, the bar on ticked rows Add a task · Check VIES · Block · Archive; Unblock and Bring back are on its page.
 */
export const LEAN_HIDDEN_COLUMNS: readonly string[] = Object.freeze([...CUSTOMER_HIDDEN_COLUMNS, ...WIDE_ONLY_COLUMNS, 'picture', 'actions'])

/** The bar on ticked rows: the design's Add a task, then Export N; Set production supervisor and the shared acts in its More ▾. */
export const LEAN_PROMOTED = 1

/**
 * The design's face is drawn for a reader of where the work stands (parties.view + orders.view: the tiles and the sentence are the band's
 * read) whose company has customers; else today's face, unchanged (a company with no customer: the empty state carries the page).
 */
export function leanShown(workReads: boolean, nobody: boolean): boolean {
  return workReads && !nobody
}
