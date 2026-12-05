import { ArrowLeftRight, CheckCheck, Clock, Factory, Flag, Hourglass, Mail, MessageSquare, Package, Printer, Tag, Truck, type LucideIcon } from 'lucide-react'
import type { PartyWorkBand, PartyWorkGroup } from '../../../parties/_shared/api'
import type { DepartmentTone } from '../../../../lib/department/model'
import type { Translate } from '../../../../lib/i18n/messages'
import type { ListColumnGroup } from '../../../../list-frame/ListFrame'
import type { CustomerWork } from './api'
import type { WorkDoorTerm } from './doors'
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
 * a Work chip its Work tab, the bar on ticked rows Add a task · Check VIES · Archive (owr-s2-20: no Block — a customer goes on hold on its
 * Terms tab); Unblock (of one already blocked) and Bring back are on its page.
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

// ---- owr-s2-10c step 2 (O8, look round 2 Batch F C-O8; prototype rec.js custList :254-260, needChips :176, ORD_GROUPS :170) ----------

/**
 * The design's strip over the column names (`tr.strip`: CUSTOMER slate · NEEDS US yellow · WORK orange over Work + Next promise · TALK
 * blue), drawn by the list frame's ONE `columnGroups` prop. The Picture (hidden at first) rides with Customer.
 */
export const LEAN_COLUMN_GROUPS: ReadonlyArray<{ readonly id: string; readonly key: string; readonly tone: ListColumnGroup['tone']; readonly columns: readonly string[] }> = Object.freeze([
  { id: 'customer', key: 'lean.strip.customer', tone: 'slate', columns: ['picture', 'name'] },
  { id: 'needs', key: 'lean.strip.needs', tone: 'yellow', columns: ['needs'] },
  { id: 'work', key: 'lean.strip.work', tone: 'orange', columns: ['work', 'nextPromise'] },
  { id: 'talk', key: 'lean.strip.talk', tone: 'blue', columns: ['messages'] },
])

/** The strip's groups in the page's words (`c` = customers-list). */
export function leanColumnGroupsOf(c: Translate): ListColumnGroup[] {
  return LEAN_COLUMN_GROUPS.map((group) => ({ id: group.id, label: c(group.key), tone: group.tone, columns: group.columns }))
}

/** One chip of the design's face: the count FIRST, then its words in small letters ("1 late", "2 in production"), a tone, a door. */
export interface LeanChip {
  readonly id: string
  readonly count: number
  /** Its words: a key with `{count}` — the band's own three (`parties` customers.band.need.*: one word per thing), else `customers-list`. */
  readonly ns: 'parties' | 'customers-list'
  readonly key: string
  readonly tone: DepartmentTone
  /** Needs us chips carry the design's icon; Work chips none. */
  readonly icon: LucideIcon | null
  readonly door: WorkDoorTerm
}

/**
 * Needs us as the design (needChips: "n to confirm" blue mail · "n asks" yellow swap · "n late" red clock), then what the design has no
 * chip for and the office still uses, in the same count-first words: waiting for a yes, to reply, the customer's urgent orders, our Top
 * / High, last the quiet "waiting for deposit" (it waits on the customer). Zero makes no chip; a part without its right is absent.
 * owr-s4-f3: + "n price asked" for a price holder (the read leaves it out for anyone else: Sales reads no price); no "problem" chip (the
 * list read has no floor problem per customer).
 */
export function leanNeedsChipsOf(work: CustomerWork): LeanChip[] {
  const chips: LeanChip[] = []
  const add = (count: number | null | undefined, chip: Omit<LeanChip, 'count'>) => {
    if (count && count > 0) chips.push({ ...chip, count })
  }
  add(work.beforeOrder?.toAnswer, { id: 'toAnswer', ns: 'parties', key: 'customers.band.need.toConfirm', tone: 'blue', icon: Mail, door: { kind: 'quotes', group: 'TO_ANSWER' } })
  add(work.waitsForYes, { id: 'waitsForYes', ns: 'customers-list', key: 'lean.needs.waitsForYes', tone: 'blue', icon: Mail, door: { kind: 'waitsForYes' } })
  add(work.requests.open, { id: 'requests', ns: 'parties', key: 'customers.band.need.asks', tone: 'yellow', icon: ArrowLeftRight, door: { kind: 'requests', firstId: work.requests.firstId } })
  // owr-s4-f3 (PRODUCTS row 13; design rec.js:171 `ch(n.priceAsks, 'price asked', 'yellow', 'tag')`): only a price holder's read carries it.
  add(work.beforeOrder?.priceAsks, { id: 'priceAsks', ns: 'parties', key: 'customers.band.need.priceAsks', tone: 'yellow', icon: Tag, door: { kind: 'priceAsks' } })
  add(work.replies, { id: 'replies', ns: 'customers-list', key: 'lean.needs.replies', tone: 'yellow', icon: MessageSquare, door: { kind: 'replies' } })
  add(work.late, { id: 'late', ns: 'parties', key: 'customers.band.need.late', tone: 'red', icon: Clock, door: { kind: 'late' } })
  add(work.customerUrgent.count, { id: 'customerUrgent', ns: 'customers-list', key: 'lean.needs.urgent', tone: 'orange', icon: Flag, door: { kind: 'customerUrgent' } })
  add(work.priority.top, { id: 'top', ns: 'customers-list', key: 'lean.needs.top', tone: 'red', icon: Flag, door: { kind: 'priority', level: 'URGENT' } })
  add(work.priority.high, { id: 'high', ns: 'customers-list', key: 'lean.needs.high', tone: 'orange', icon: Flag, door: { kind: 'priority', level: 'HIGH' } })
  add(work.depositOpen, { id: 'deposit', ns: 'customers-list', key: 'lean.needs.deposit', tone: 'slate', icon: Hourglass, door: { kind: 'deposit' } })
  return chips
}

/**
 * Work as the design: one chip per group of the six, in their order and tone, "n waiting for the print" · "n printed, not started" ·
 * "n in production" · "n ready to ship" · "n shipped" · "n delivered" (no icon). No open quotes here (the design's Work holds orders
 * only; quotes are the customer's Incoming & price asks). None: "No order in work".
 */
export function leanWorkChipsOf(work: Pick<CustomerWork, 'phases'>): LeanChip[] {
  return LEAN_GROUPS.flatMap((phase): LeanChip[] => {
    const count = work.phases.find((entry) => entry.phase === phase)?.count ?? 0
    return count > 0 ? [{ id: phase, count, ns: 'customers-list', key: `lean.work.${phase}`, tone: LEAN_TILE_LOOK[phase].tone, icon: null, door: { kind: 'phase', phase } }] : []
  })
}

/** The phone card's line under the name (prototype qcard: "n orders in work · next promise <date>"): the orders in work, the promise. */
export function leanCardLineOf(work: Pick<CustomerWork, 'phases' | 'nextPromise'>, today: string): { readonly inWork: number; readonly promise: string | null } {
  const inWork = work.phases.filter((entry) => (IN_WORK as ReadonlySet<string>).has(entry.phase)).reduce((sum, entry) => sum + entry.count, 0)
  return { inWork, promise: work.nextPromise && work.nextPromise >= today ? work.nextPromise : null }
}

