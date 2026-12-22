import type { ApprovalDecision, ApprovalKind, ApprovalStatus } from '@nexus/factory-domain/approvals-out/kinds'
import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import type { Locale } from '../../../lib/i18n/locales'
import { lifeOfStatus } from '../../../lib/order-cells/model'
import { withWaitsOpen } from '../../../lib/order-waits/model' // N14 (owner round 2026-12-17, Session 3)
import { rowNameOf, rowTitleOf } from '../orders/sheet/model' // owr-s2-31 (look S2-23b): the Sheet's and the List's ONE name rule
import type { ApprovalRead, HomeOrder, HomeOrdersRead } from './api'

// The document pop-up's rules are the documents' own (lifted by B-W2b-195); the Waiting for you page reads them from here.
export { isPdf, isPicture, neighbourOf } from '../documents/preview/model'

/**
 * The customer's Home (owb-po-lm1: the prototype's `portalHome()`, design portal.customer.home), pure: the four tiles (In work ·
 * Shipped · Waiting for you · Delivered) and where each opens, the cards of the orders in work, the rows of Waiting for you (what
 * an order still needs from the customer, and the frame's task list in the same row look), which request a row answers in the
 * Approve pop-up and the rules of that pop-up. No price anywhere (the sheet's money is never read), never an office series, never a
 * worker: an order is "Your order 14" once confirmed, "Your order" before.
 * owr-s2-31 (look S2-23b): a card is named as the Sheet and the List name the row (`rowNameOf`): the customer's own number ("Your order 12":
 * a sent order has its own since owr-s2-22), a draft "Draft", else "Your order"; no subject: "No subject yet" (the Sheet's words).
 */

export const NS = 'portal-customer-home'

// ── the orders' life ───────────────────────────────────────────────────────────────────────────────────────────────────
/** In work = draft + sent + confirmed + in production + ready (the prototype's tab "In work"; the tile, the cards and the tab count the same). */
export const WORK_LIVES: readonly OrderLife[] = Object.freeze(['DRAFT', 'SENT', 'CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP'])
/** Shipped = on the way, or at the factory's warehouse. */
export const SHIPPED_LIVES: readonly OrderLife[] = Object.freeze(['SHIPPED', 'AT_OUR_WAREHOUSE'])
/** What an order still needs is not asked of a draft (not sent: its own window lists it), a delivered or a withdrawn order. */
const NO_DETAIL_LIVES: readonly OrderLife[] = Object.freeze(['DRAFT', 'DELIVERED', 'WITHDRAWN'])

/** A row's life: the server's word, else from its kind or its customer status (an older answer). */
export function lifeOfRow(row: Pick<HomeOrder, 'life' | 'kind' | 'status'>): OrderLife | null {
  if (row.life) return row.life
  if (row.kind === 'DRAFT') return 'DRAFT'
  if (row.kind === 'REQUEST') return 'SENT'
  return row.status ? lifeOfStatus(row.status).life : null
}

/** A row's ONE page: its order, or its request (a draft or a sent order, until the factory confirms). */
export function pageOfRow(row: Pick<HomeOrder, 'kind' | 'id' | 'page'>): { readonly kind: 'order' | 'request'; readonly id: string } {
  return row.page ?? { kind: row.kind === 'ORDER' ? 'order' : 'request', id: row.id }
}

/** Where a row opens: the order page (one frame for both records, lead settle 2). */
export function pageHrefOf(prefix: string, page: { readonly kind: 'order' | 'request'; readonly id: string }): string {
  return page.kind === 'order' ? `${prefix}/orders/${encodeURIComponent(page.id)}` : `${prefix}/orders/requests/${encodeURIComponent(page.id)}`
}

/** Whose picture a row shows (the portal's batch read: an order, or a draft / sent order). */
export interface PictureRef {
  readonly source: 'customerOrder' | 'customerRequest'
  readonly id: string
}
export const pictureOfRow = (row: Pick<HomeOrder, 'kind' | 'id' | 'page'>): PictureRef => ({ source: row.kind === 'ORDER' ? 'customerOrder' : 'customerRequest', id: pageOfRow(row).id })

/**
 * The customer's own number ("Your order 14" — an order's, and owr-s2-31 a sent order's, as the Sheet and the List say it); null: none
 * (the view says "Draft" for a draft, else "Your order": `draftOfRow`). The Sheet's ONE rule (orders/sheet/model `rowNameOf`).
 */
export const numberOfRow = (row: Pick<HomeOrder, 'kind' | 'yourNumber'>, locale: Locale): string | null => {
  const name = rowNameOf(row, locale)
  return name.kind === 'NUMBER' ? name.words : null
}

/** owr-s2-31 (look S2-23b): a row with no number of its own that is a draft — "Draft", as the Sheet and the List say (D7). */
export const draftOfRow = (row: Pick<HomeOrder, 'kind' | 'yourNumber'>): boolean => rowNameOf(row, 'en').kind === 'DRAFT'

/** The row's subject, else its PO; null: none (the view says "No subject yet", as the Sheet). The Sheet's ONE rule (`rowTitleOf`). */
export const subjectOfRow = (row: Pick<HomeOrder, 'subject' | 'customerRef'>): string | null => rowTitleOf({ subject: row.subject ?? null, customerRef: row.customerRef })

const waits = (row: Pick<HomeOrder, 'waits'>, kind: string): boolean => (row.waits ?? []).some((wait) => wait.kind === kind && (wait.count === null || wait.count > 0))

// ── the four tiles ─────────────────────────────────────────────────────────────────────────────────────────────────────
export type TileId = 'work' | 'shipped' | 'waiting' | 'delivered'
export type TileTone = 'orange' | 'blue' | 'yellow' | 'emerald'

export interface HomeTile {
  readonly id: TileId
  /** A key of `portal-customer-home`. */
  readonly label: string
  readonly tone: TileTone
  /** null: not counted (read, or not readable): a dash, never 0. */
  readonly value: number | null
  /** Orders on its chip; null: no Orders page for this person. */
  readonly href: string | null
}

export interface OrderCounts {
  readonly work: number | null
  readonly shipped: number | null
  readonly delivered: number | null
}

/**
 * The tiles' numbers from the ONE read the cards come from: each row counted by its life. When the customer has more orders than one
 * read holds (more than 200), the server's chips count them (over every row; they never count a draft: the read's drafts are added).
 */
/** The person's organisation never had an order: nothing sent, nothing in work, no draft. */
export const isFirstDay = (read: HomeOrdersRead | null): boolean => read !== null && read.count === 0 && read.items.length === 0

export function orderCountsOf(read: HomeOrdersRead | null): OrderCounts {
  if (!read) return { work: null, shipped: null, delivered: null }
  const lives = read.items.map(lifeOfRow)
  const count = (set: readonly OrderLife[]) => lives.filter((life) => life !== null && set.includes(life)).length
  const listed = read.items.filter((row) => row.kind !== 'DRAFT').length
  if (listed >= read.count) return { work: count(WORK_LIVES), shipped: count(SHIPPED_LIVES), delivered: count(['DELIVERED']) }
  const chip = (name: string): number | null => read.chips.find((entry) => entry.chip === name)?.count ?? null
  const open = ['REQUESTED', 'CONFIRMED', 'IN_PRODUCTION', 'READY'].reduce<number | null>((sum, name) => {
    const value = chip(name)
    return sum === null || value === null ? null : sum + value
  }, 0)
  const drafts = read.items.filter((row) => row.kind === 'DRAFT').length
  return { work: open === null ? null : open + drafts, shipped: chip('SHIPPED'), delivered: chip('DELIVERED') }
}

/**
 * Where a tile opens: Orders on today's chips (In work = OPEN · Shipped · Delivered — the sheet's filter tabs); Waiting for you opens
 * Orders with every row (ALL: the "Waits · news" column says what waits, as the prototype's tile does).
 */
export const TILE_CHIPS: Readonly<Record<TileId, string>> = Object.freeze({ work: 'OPEN', shipped: 'SHIPPED', waiting: 'ALL', delivered: 'DELIVERED' })

/** The four tiles in the prototype's order and colours. */
export function tilesOf(input: { readonly counts: OrderCounts; readonly waiting: number | null; readonly ordersHref: string | null }): HomeTile[] {
  const href = (id: TileId) => (input.ordersHref ? `${input.ordersHref}?chip=${TILE_CHIPS[id]}` : null)
  return [
    { id: 'work', label: 'tiles.work', tone: 'orange', value: input.counts.work, href: href('work') },
    { id: 'shipped', label: 'tiles.shipped', tone: 'blue', value: input.counts.shipped, href: href('shipped') },
    { id: 'waiting', label: 'tiles.waiting', tone: 'yellow', value: input.waiting, href: href('waiting') },
    { id: 'delivered', label: 'tiles.delivered', tone: 'emerald', value: input.counts.delivered, href: href('delivered') },
  ]
}

// ── Your orders in work ────────────────────────────────────────────────────────────────────────────────────────────────
export interface WorkCard {
  readonly key: string
  readonly href: string
  readonly picture: PictureRef
  /** "Your order 14" (an order's, a sent order's own number); null: none — "Draft" (`draft`), else "Your order". */
  readonly number: string | null
  /** owr-s2-31: a draft with no number of its own (the view says "Draft", as the Sheet and the List). */
  readonly draft: boolean
  readonly subject: string | null
  readonly life: OrderLife
  /** The promise passed and pieces are still to ship (the server's LATE). */
  readonly late: boolean
  /** owb-po-lm1b: the department bar (each department of the route by its number and where the work stands); null: no bar. */
  readonly departments: readonly DepartmentStep[] | null
}

/** One segment of an order's department bar: a department by its number, its work done, here now, or to come. */
export interface DepartmentStep {
  readonly no: number
  readonly state: 'DONE' | 'NOW' | 'TO_COME'
}

/** One card per order in work, in the read's order (the drafts first, then the orders as Orders lists them). */
export function workCardsOf(read: HomeOrdersRead | null, prefix: string, locale: Locale): WorkCard[] {
  return (read?.items ?? []).flatMap((row): WorkCard[] => {
    const life = lifeOfRow(row)
    if (life === null || !WORK_LIVES.includes(life)) return []
    return [{ key: `${row.kind}:${row.id}`, href: pageHrefOf(prefix, pageOfRow(row)), picture: pictureOfRow(row), number: numberOfRow(row, locale), draft: draftOfRow(row), subject: subjectOfRow(row), life, late: waits(row, 'LATE'), departments: row.kind === 'ORDER' && row.departments && row.departments.length > 0 ? row.departments : null }]
  })
}

// ── Waiting for you ────────────────────────────────────────────────────────────────────────────────────────────────────
/** A row of the frame's task list, as Waiting for you reads it (shell/view/TasksView's TaskRowState fits). */
export interface WaitingTask {
  readonly id: string
  readonly kind: string
  readonly href: string
  readonly done?: unknown
  /** owr-s2-31: the record as the API's partner label names it (an approval: "<kind> · #12 · revision 2"); absent: not read. */
  readonly record?: string
  /**
   * owr-s2-36 step 6 (owr-s3-21 § 4, the frame passes them through): the customer's OWN number the label names (ORDER / QUOTE / REQUEST,
   * both languages; null: none, or none yet — never an office series) and what the label says after it (null: nothing). Absent: an older
   * read — the row then says the task's own words.
   */
  readonly yours?: { readonly kind: 'ORDER' | 'QUOTE' | 'REQUEST'; readonly seq: number; readonly words: Readonly<Record<Locale, string>> } | null
  readonly detail?: Readonly<Record<Locale, string>> | null
}

export type WaitingRow<T extends WaitingTask = WaitingTask> =
  /** A line whose leather or sizes are not told yet ("Race suit 3: tell us the leather" · "Your order 14 · You can do it later. The work goes on."). */
  | { readonly kind: 'detail'; readonly key: string; readonly href: string; readonly picture: PictureRef; readonly what: string | null; readonly seq: number; readonly open: 'leather' | 'sizes'; readonly number: string | null }
  /** The factory's warehouse waits for the customer's shipping label. */
  | { readonly kind: 'label'; readonly key: string; readonly href: string; readonly picture: PictureRef; readonly number: string | null }
  /** N14: an order with things that wait and no row of their own here (a payment, a file to check …): its window "Things that wait". */
  | { readonly kind: 'order'; readonly key: string; readonly href: string; readonly picture: PictureRef; readonly number: string | null; readonly subject: string | null; readonly count: number; /** Beside rows of its own. */ readonly more: boolean }
  /** A request of the frame's task list (a quote to accept, a document to upload, an approval …), in the same row look. */
  | { readonly kind: 'task'; readonly key: string; readonly task: T; readonly approval: string | null; readonly picture: PictureRef | null }

/**
 * What the orders still need from the customer, order by order in the read's order: each line (not a free-text one) whose leather is
 * not told, else whose sizes are not (one row per line, the leather first), then "Send the shipping label" when the factory's
 * warehouse waits for it. Not asked of a draft, a delivered or a withdrawn order.
 */
export function orderWaitsOf(read: HomeOrdersRead | null, prefix: string, locale: Locale): WaitingRow<never>[] {
  return (read?.items ?? []).flatMap((row): WaitingRow<never>[] => {
    const life = lifeOfRow(row)
    if (life === null || NO_DETAIL_LIVES.includes(life)) return []
    const href = pageHrefOf(prefix, pageOfRow(row))
    const picture = pictureOfRow(row)
    const number = numberOfRow(row, locale)
    const details = (row.lines ?? [])
      .filter((line) => line.model.kind !== 'TEXT' && (line.material === null || line.sizes === null))
      .map((line): WaitingRow<never> => ({ kind: 'detail', key: `detail:${row.id}:${line.id}`, href, picture, what: line.model.words, seq: line.seq, open: line.material === null ? 'leather' : 'sizes', number }))
    const label: WaitingRow<never>[] = waits(row, 'SEND_LABEL') ? [{ kind: 'label', key: `label:${row.id}`, href, picture, number }] : []
    return [...details, ...label]
  })
}

/** A task's order: its link names the order (the API's `/open/SalesOrder/<id>`, or the order page `/orders/<id>`). */
const SALES_ORDER_LINK = /\/(?:open\/SalesOrder|orders)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i

/**
 * The frame's task list as rows, in its reading order: an approval names its request (answered in the Approve pop-up — only for who
 * sees approvals, `answersHere`; else the row keeps its own link), an order's task shows the order's picture.
 * owr-s2-31 (look S2-23b: "Re-confirm the changed order" drew the shirt mark) → owr-s2-36 step 6: a task that names one of the customer's
 * own ORDERS (the server's `yours`) shows that order's picture too — the order found by its own number among Home's own orders (`orders`:
 * the read the cards come from; this customer's alone), never read anew.
 */
export function taskWaitsOf<T extends WaitingTask>(groups: readonly { readonly rows: readonly T[] }[], answersHere = true, orders: HomeOrdersRead | null = null): WaitingRow<T>[] {
  return groups.flatMap((group) =>
    group.rows.map((task): WaitingRow<T> => {
      const order = SALES_ORDER_LINK.exec(task.href)
      return { kind: 'task', key: `task:${task.id}`, task, approval: answersHere ? approvalOfTask(task) : null, picture: order ? { source: 'customerOrder', id: order[1]! } : ownOrderPictureOf(task, orders) }
    }),
  )
}

/** owr-s2-36 step 6: the picture of the customer's own ORDER a task names (`yours`), when Home's own orders hold it; else null (the mark). */
function ownOrderPictureOf(task: WaitingTask, orders: HomeOrdersRead | null): PictureRef | null {
  const no = task.yours?.kind === 'ORDER' ? task.yours.seq : null
  const row = !orders || no === null ? undefined : orders.items.find((item) => item.kind === 'ORDER' && item.yourNumber?.seq === no)
  return row ? pictureOfRow(row) : null
}

/** An approval task's link (the API's `/open/ApprovalRequest/<id>`): its words are "<what to do> <label>" (APPROVE, RECONFIRM_ORDER). */
const APPROVAL_LINK = /\/open\/ApprovalRequest\//i

/** The record word the API writes for a record with no number of its own (platform/portal/tasks/partner-label.ts NO_NUMBER). */
const NO_NUMBER = '—'

/** A task whose record is an order or a part of one (its link: the API's `/open/<type>/<id>`, or the order page `/orders/<id>`). */
const ORDER_RECORD_LINK = /\/open\/(?:SalesOrder|Shipment|SalesOrderLine|SalesOrderAmendment)\/|\/orders\/[0-9a-f]{8}-[0-9a-f]{4}-/i

/**
 * owb-po-lm1c: a task's words as a row says them — its title without a dangling "—" (the API's "Accept quote —" for a quote with no
 * number of its own: the row says "Accept quote") and the record it names under it, when the title does not say it already.
 * owb-po-lm1d: a task of an order names it first under the title, as the prototype's rows do ("Your order 14 · …"): `order.no` from
 * the API's partner label ("#14", "#14 · line 30": the customer's own number), null when the order has none yet ("Your order");
 * `record` is then the rest of the label ("line 30"), if any.
 * owr-s2-36 step 6 (owr-s3-21 § 4; the work-around that read an approval's label back is gone): an APPROVAL whose read names the
 * customer's own number (`yours`) says the server's words — the title without the label that ends it ("Re-confirm the changed order",
 * "Approve": both in the reader's language since owr-s3-21), `name` the server's "Your order 11" (its order number in `order`: the
 * picture), `record` the server's `detail` ("revision 1"). `yours: null` (a concession, a sample — no number of the customer's), absent
 * (an older read) or another kind of task ("Upload the document we asked for on #40": its label is part of its sentence): the task's
 * own words, as before.
 */
export function taskWordsOf(task: { readonly title: string; readonly record: string; readonly href?: string; readonly yours?: WaitingTask['yours']; readonly detail?: WaitingTask['detail'] }, locale?: Locale): { readonly title: string; readonly record: string | null; readonly order: { readonly no: number | null } | null; readonly name?: string } {
  const record = task.record.trim()
  if (locale && task.yours && task.href !== undefined && APPROVAL_LINK.test(task.href)) {
    const label = record !== '' && task.title.endsWith(record) ? record : null
    const title = label ? task.title.slice(0, task.title.length - label.length).replace(/\s*[—–:-]?\s*$/, '').trim() : task.title
    return { title, record: task.detail?.[locale] ?? null, order: task.yours.kind === 'ORDER' ? { no: task.yours.seq } : null, name: task.yours.words[locale] }
  }
  const bare = record === '' || record === NO_NUMBER
  const title = bare ? task.title.replace(/\s*[—–-]\s*$/, '').trim() : task.title
  if (task.href !== undefined && ORDER_RECORD_LINK.test(task.href)) {
    const own = /^#(\d+)\s*(?:·\s*)?(.*)$/.exec(record)
    return { title, record: own ? own[2]!.trim() || null : null, order: { no: own ? Number(own[1]) : null } }
  }
  return { title, record: bare || title.includes(record) ? null : record, order: null }
}

/**
 * How many things wait: the card's pill and the tile say the same. A task just marked done stays where it is and counts no more; N14
 * (owner round 2026-12-17): an order's own row counts what its window lists, and a detail that may come later ("You can do it later. The
 * work goes on.") is no thing that waits — the order's header, the list's chip and Home say ONE number.
 */
export const waitingCountOf = (rows: readonly WaitingRow[]): number =>
  rows.reduce((sum, row) => sum + (row.kind === 'detail' ? 0 : row.kind === 'order' ? row.count : row.kind === 'task' && row.task.done ? 0 : 1), 0)

const ORDER_PAGE_LINK = /\/(?:open\/(?:SalesOrder|PortalOrderRequest)|orders(?:\/requests)?)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i
/** The order of Home's read a task is about: its link names it, or the customer's own number does (the server's `yours`). */
function orderOfTask(task: WaitingTask, orders: HomeOrdersRead): HomeOrder | null {
  const id = ORDER_PAGE_LINK.exec(task.href)?.[1]?.toLowerCase() ?? null
  const no = task.yours?.kind === 'ORDER' ? task.yours.seq : null
  return orders.items.find((row) => (id !== null && (row.id.toLowerCase() === id || pageOfRow(row).id.toLowerCase() === id)) || (no !== null && row.yourNumber?.seq === no)) ?? null
}

/**
 * N14 (contract § 9.5) — Home's card "Waiting for you" and its ONE number. Each thing with a row of its own as before (the shipping label, a
 * task: an approval answers in its pop-up); then, for an order whose window lists MORE than that (a payment, a file to check …), one row
 * that opens that window; then the details that may come later. `allOrders`: the server's count over every order, when the customer has more
 * than one read holds — what the rows cannot show is counted still.
 */
export function homeWaitsOf<T extends WaitingTask>(input: { readonly orders: HomeOrdersRead | null; readonly tasks: readonly WaitingRow<T>[]; readonly prefix: string; readonly locale: Locale; readonly allOrders?: number | null }): { readonly rows: WaitingRow<T>[]; readonly count: number } {
  const { orders, prefix, locale } = input
  const own = orderWaitsOf(orders, prefix, locale)
  const labels = own.filter((row) => row.kind === 'label')
  const shown = new Map<string, number>()
  const say = (id: string) => shown.set(id, (shown.get(id) ?? 0) + 1)
  for (const row of labels) say(row.key.slice('label:'.length))
  for (const row of input.tasks) {
    const order = orders && row.kind === 'task' ? orderOfTask(row.task, orders) : null
    if (order) say(order.id)
  }
  const orderRows = (orders?.items ?? []).flatMap((row): WaitingRow<never>[] => {
    const rows = shown.get(row.id) ?? 0
    const count = (row.waitCounts?.forYou ?? 0) - rows
    return count > 0 ? [{ kind: 'order', key: `order:${row.id}`, href: withWaitsOpen(pageHrefOf(prefix, pageOfRow(row))), picture: pictureOfRow(row), number: numberOfRow(row, locale), subject: subjectOfRow(row), count, more: rows > 0 }] : []
  })
  const rows: WaitingRow<T>[] = [...labels, ...input.tasks, ...orderRows, ...own.filter((row) => row.kind === 'detail')]
  const read = (orders?.items ?? []).reduce((sum, row) => sum + (row.waitCounts?.forYou ?? 0), 0)
  return { rows, count: waitingCountOf(rows) + Math.max(0, (input.allOrders ?? 0) - read) }
}

// ── What waits for you: the rows the Approve pop-up answers ────────────────────────────────────────────────────────────
const APPROVAL_TASK_KINDS: ReadonlySet<string> = new Set(['APPROVE', 'RECONFIRM_ORDER', 'ACCEPT_PRICE'])

/** The approval request a task row asks to answer (its link names it), or null: the row keeps its own verb. */
export function approvalOfTask(row: { kind: string; href: string }): string | null {
  if (!APPROVAL_TASK_KINDS.has(row.kind)) return null
  const match = /\/open\/ApprovalRequest\/([0-9a-f-]{36})/i.exec(row.href)
  return match ? match[1]! : null
}

/** The waiting approvals in the list's order (J / K in the pop-up). */
export function approvalIds(groups: readonly { rows: readonly { kind: string; href: string; done?: unknown }[] }[]): string[] {
  return groups.flatMap((group) => group.rows.filter((row) => !row.done).map(approvalOfTask)).filter((id): id is string => id !== null)
}

// ── the Approve pop-up (B-W2b-184's portal page; the same rules as the Approve link, SCR-198) ──────────────────────────
/** The limits the API checks (factory-domain approvals-out/rules APPROVAL_LIMITS: that module is server-only). */
export const ANSWER_LIMITS = Object.freeze({ answer: 4000, typedName: 200 })

/** Approve · Approve with changes (where the kind allows) · Refuse. */
export const decisionsOf = (page: Pick<ApprovalRead, 'may'>): ApprovalDecision[] => (page.may.withChanges ? ['APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED'] : ['APPROVED', 'REFUSED'])

/** Words are needed with changes and with a refusal (the API refuses either without). */
export const commentNeeded = (decision: ApprovalDecision | null): boolean => decision === 'APPROVED_WITH_CHANGES' || decision === 'REFUSED'

/** Why the signed answer cannot go yet (a key of `portal-customer-home`), in the order the person fixes it. */
export function answerProblem(decision: ApprovalDecision | null, comment: string): { key: string; field: 'decision' | 'comment' } | null {
  if (decision === null) return { key: 'approve.problem.choose', field: 'decision' }
  const words = comment.trim()
  if (decision === 'REFUSED' && words === '') return { key: 'approve.problem.why', field: 'comment' }
  if (decision === 'APPROVED_WITH_CHANGES' && words === '') return { key: 'approve.problem.what', field: 'comment' }
  if (words.length > ANSWER_LIMITS.answer) return { key: 'approve.problem.long', field: 'comment' }
  return null
}

/** A refused answer in this page's words (`reload`: read the request again). */
export function answerRefusal(kind: string | null): { key: string; reload?: boolean; gone?: boolean } {
  switch (kind) {
    case 'not_found':
      return { key: 'approve.problem.gone', gone: true }
    case 'forbidden':
      return { key: 'approve.problem.forbidden' }
    case 'conflict':
      return { key: 'approve.problem.changed', reload: true }
    case 'invalid':
      return { key: 'approve.problem.invalid' }
    case 'unavailable':
    case 'rate_limited':
      return { key: 'approve.problem.unavailable' }
    default:
      return { key: 'approve.problem.internal' }
  }
}

/** Why the pop-up cannot take an answer (a key), from the request itself: answered, withdrawn or past its date. */
export function requestHeld(page: Pick<ApprovalRead, 'may' | 'request'>): string | null {
  if (page.may.answer) return null
  const status: ApprovalStatus = page.request.status
  return status === 'APPROVED' || status === 'APPROVED_WITH_CHANGES' || status === 'REFUSED' ? 'held.answered' : 'held.closed'
}

/** The reference a request names, without the API's own words after it ("SO-2026-0042 · line 2" → "SO-2026-0042"). */
export const referenceOf = (label: string): string => label.split(' · ')[0]!.trim()

/** The pop-up's title: the kind in our words and the reference (a revised order names its revision). */
export function approvalTitle(page: Pick<ApprovalRead, 'request' | 'content'>, t: (key: string, params?: Readonly<Record<string, string | number>>) => string): string {
  const order = page.content.revisedOrder
  const label = order ? t('approve.order', { number: order.orderNumber, revision: order.revision }) : referenceOf(page.request.label)
  return t('approve.title', { kind: t(`kind.${page.request.kind satisfies ApprovalKind}`), label })
}

/** The answer's tone on the end (an approval succeeds; a refusal is said plainly). */
export const decidedTone = (status: ApprovalStatus): 'success' | 'warning' | 'neutral' => (status === 'REFUSED' ? 'warning' : status === 'APPROVED' || status === 'APPROVED_WITH_CHANGES' ? 'success' : 'neutral')

