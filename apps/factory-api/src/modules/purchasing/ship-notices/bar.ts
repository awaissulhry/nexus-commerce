import type { Prisma } from '@nexus/factory-db'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { SHIP_NOTICE_STATUSES, type NoticeState } from '@nexus/factory-domain/purchasing/ship-notices/rules'
import { PORTAL_SHIP_NOTICES_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal-supplier'
import { rowTest, type Ask } from '@nexus/factory-domain/views/filters/spec'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'

/**
 * N33 F3 — the filter bar of the supplier's ship notices (GET /portal/ship-notices?f=). The term narrows the read BEFORE its cut
 * (`portalNoticesWhere`: the notice's status for its state, the order, the expected day), and the rows read are kept by the exact test
 * after (`portalNoticeKeeps`: a sent notice is "announced" or "in transit" by its ship day, a received one "with differences" by its
 * lines). Both stand BEFORE the counts, so each state's count is said of the notices the term keeps. The page's state chip is the
 * bar's one state (`?state=`, the web's DELIVERIES_BAR): it narrows the rows and leaves the counts to the rest of the bar.
 */

/** What the term asks (400: a field the list does not have; 403: a field the person may not use). */
export const portalNoticesAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_SHIP_NOTICES_FILTERS, term)

type NoticeStatus = (typeof SHIP_NOTICE_STATUSES)[number]

/** The status a state is read from (`noticeStateOf`, the other way round). */
const STATUS_OF: Readonly<Record<NoticeState, NoticeStatus>> = {
  DRAFT: 'DRAFT',
  ANNOUNCED: 'SENT',
  IN_TRANSIT: 'SENT',
  RECEIVED: 'RECEIVED',
  RECEIVED_WITH_DIFFERENCES: 'RECEIVED',
  CANCELLED: 'CANCELLED',
}
export const statusesOfNoticeStates = (states: readonly string[]): NoticeStatus[] => SHIP_NOTICE_STATUSES.filter((status) => states.some((state) => STATUS_OF[state as NoticeState] === status))

/** A notice still a draft or on its way: only then is a past expected day late. */
export const OPEN_NOTICE_STATUSES: readonly NoticeStatus[] = ['DRAFT', 'SENT']

/** The term as a where beside the list's own wall: it only narrows. */
export const portalNoticesWhere = (asks: ReadonlyMap<string, Ask>, today: BusinessDate): { AND: Prisma.ShipNoticeWhereInput[] } =>
  filterWhere<typeof PORTAL_SHIP_NOTICES_FILTERS, Prisma.ShipNoticeWhereInput>(PORTAL_SHIP_NOTICES_FILTERS, asks, {
    state: (ask) => ({ status: { in: statusesOfNoticeStates(ask.values) } }),
    order: (ask) => ({ purchaseOrderId: { in: [...ask.values] } }),
    expectedOn: (ask) => dayWhere<Prisma.ShipNoticeWhereInput>(ask, { today, column: (expectedDate) => (expectedDate ? { expectedDate } : { expectedDate: null }), open: { status: { in: [...OPEN_NOTICE_STATUSES] } } }),
  })

/** What the bar reads of one notice of the list (as the row shows it). */
export interface NoticeBarRow {
  readonly status: string
  readonly state: NoticeState
  readonly purchaseOrder: { readonly id: string }
  readonly expectedDate: BusinessDate | string | null
}

/** The test of a notice: true when it meets every ask. */
export const portalNoticeKeeps = (asks: ReadonlyMap<string, Ask>, today: BusinessDate): ((row: NoticeBarRow) => boolean) =>
  rowTest(
    PORTAL_SHIP_NOTICES_FILTERS,
    asks,
    { state: (row) => row.state, order: (row) => row.purchaseOrder.id, expectedOn: (row) => ({ day: row.expectedDate, open: (OPEN_NOTICE_STATUSES as readonly string[]).includes(row.status) }) },
    today,
  )
