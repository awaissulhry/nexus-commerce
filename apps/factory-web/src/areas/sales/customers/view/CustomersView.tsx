'use client'

import { useMemo, type ReactNode } from 'react'
import type { UnreadMap } from '../../../../lib/last-message-cell/model'
import { LAST_MESSAGE_NS } from '../../../../lib/last-message-cell/view/LastMessageCell'
import { WithMessages } from '../../../../record-panels/i18n'
import type { PartyWorkBand } from '../../../parties/_shared/api'
import type { PartiesListModel } from '../../../parties/_shared/model'
import { PartiesListView, type ListDepth, type PartiesListActions } from '../../../parties/_shared/view/PartiesListView'
import { useT } from '../../../../lib/i18n/provider'
import { customerBarActs, customerRowItems, customiseAboutOf, leanBarActs, useCustomerColumns } from '../list/columns' // F-CL-301: + customiseAboutOf; owr-s2-32: + leanBarActs
import { CUSTOMERS_LIST_NS, WORK_WORDS, type CustomerRights, type CustomersWorkModel } from '../list/model'
import { bandHintOf, CustomersBand, groupName } from '../list/view/CustomersBand'
import { CustomersTop } from '../list/view/CustomersTop' // owr-s2-10b step 1 (O8)
import { LEAN_HIDDEN_COLUMNS, LEAN_PROMOTED, leanColumnGroupsOf } from '../list/lean' // owr-s2-10b step 1 (O8); owr-s2-10c: + leanColumnGroupsOf
import { useOverdueColumns, type OverdueListModel } from '../money/columns'
import { CUSTOMER_MONEY_NAMESPACE } from '../money/model'
import '../list/list.css' // owr-s2-32 step 1: `.fw-cul`

/**
 * SCR-032 Customers (design sales.customers): the parties list seen from Sales — the roles we sell to (Customer, Brand). The
 * list is the shared one (areas/parties/_shared): Suppliers draws the same parts from the buying side. The band's Import
 * (B-W2a-49, design pop:customers.import) comes in as `headActions`: the container mounts it. B-W2a-81: the Overdue column
 * (price grain, receivables.view) from `overdue`, the one read of who owes late. F-CL-102: the customers' own parts (the
 * Customer cell, New messages from `unread`, the identity columns hidden at first, the phone card) — drawn from what it is given.
 * F-CL-104: the bar's own acts and the row's doors for the `rights` given (the windows are the container's: no-op here).
 * F-CL-202: with `work` (orders.view) the band in the head row, the picture, Needs us, Work, Next promise and Last order.
 */
export interface CustomersViewWork {
  /** Each customer's work facts (orders.view); absent: the row as without orders.view. */
  readonly facts: CustomersWorkModel
  /** The band's read. */
  readonly band: { readonly band: PartyWorkBand | null; readonly problem: string | null }
  /** Today in the site's zone (YYYY-MM-DD). */
  readonly today: string
  /** The list room is wide (1920). */
  readonly wide?: boolean
  /** owr-s2-10b step 1 (O8): today's classic face (the band in the head row) in place of the design's face. */
  readonly classic?: boolean
}

export function CustomersView({ model, actions, headActions, overdue, unread, rights, work }: { model: PartiesListModel; actions?: PartiesListActions; headActions?: ReactNode; overdue?: OverdueListModel; unread?: UnreadMap | null; rights?: CustomerRights; work?: CustomersViewWork | null }) {
  return (
    <WithMessages namespaces={[CUSTOMER_MONEY_NAMESPACE, CUSTOMERS_LIST_NS, LAST_MESSAGE_NS, ...WORK_WORDS]}>
      <Customers model={model} actions={actions} headActions={headActions} overdue={overdue} unread={unread ?? null} rights={rights ?? NO_RIGHTS} work={work ?? null} />
    </WithMessages>
  )
}

/** A reader with none of the customers' own rights (no bar act, no door of theirs). */
const NO_RIGHTS: CustomerRights = { threads: false, orders: false, tasks: false, supervisor: false }
const nothing = () => undefined

function Customers({ model, actions, headActions, overdue, unread, rights, work }: { model: PartiesListModel; actions?: PartiesListActions; headActions?: ReactNode; overdue?: OverdueListModel | undefined; unread: UnreadMap | null; rights: CustomerRights; work: CustomersViewWork | null }) {
  const c = useT(CUSTOMERS_LIST_NS)
  const p = useT('parties')
  const ord = useT('orders')
  const sheet = useT('orders-sheet')
  const overdueColumns = useOverdueColumns(overdue ?? null)
  // owr-s2-10b step 1 (O8): with the work facts the design's face, as the page draws it (the "All customers" card, the design's columns
  // first, today's extras in ONE closed "More", the bar "Add a task · Export N"); the classic face only with `work.classic`.
  const lean = !!work && work.classic !== true
  // owr-s2-10c step 2 (O8): the design face's cells and strip, as the page draws them.
  const columns = useCustomerColumns({ prefix: model.prefix, unread, overdue: overdueColumns, work: work?.facts ?? null, ...(work ? { today: work.today, wide: work.wide === true } : {}), lean })
  const leanGroups = useMemo(() => leanColumnGroupsOf(c), [c])
  const ticked = useMemo(() => (model.rows.items ?? []).filter((row) => model.selected.includes(row.id)), [model.rows.items, model.selected])
  const bandWords = useMemo(() => ({ c, ord, sheet, p }), [c, ord, sheet, p])
  const pressed = model.work ?? null
  const depth = useMemo<ListDepth>(
    () => ({
      beforeName: columns.beforeName,
      nameColumn: columns.nameColumn,
      leadingColumns: columns.leadingColumns,
      hiddenColumns: lean ? LEAN_HIDDEN_COLUMNS : columns.hiddenColumns,
      card: columns.card,
      rowItems: (row) => customerRowItems(rights, model.prefix, row, c, nothing),
      acts: lean ? leanBarActs(customerBarActs(rights, ticked, c, { onTask: nothing, onSupervisor: nothing }), c) : customerBarActs(rights, ticked, c, { onTask: nothing, onSupervisor: nothing }), // owr-s2-32 step 1: the design's "+ Add a task"
      ...(work && !lean ? { band: <CustomersBand band={work.band.band} problem={work.band.problem} work={pressed} onWork={(group) => actions?.onWork?.(group)} wide={work.wide === true} about={p('customers.intro')} words={bandWords} /> } : {}),
      ...(work && lean
        ? {
            lean: {
              top: (more: ReactNode) => <CustomersTop band={work.band.band} problem={work.band.problem} total={model.total} work={pressed} onWork={(group) => actions?.onWork?.(group)} c={c} p={p} more={more} />, // owr-s2-32 step 1b
              count: c('lean.count', { count: model.total ?? (model.rows.items ?? []).length }),
              foot: c('lean.rows', { count: (model.rows.items ?? []).length }),
              promoted: LEAN_PROMOTED,
              columnGroups: leanGroups, // owr-s2-10c step 2 (O8)
              ...(pressed === 'NEEDS_US' ? { open: true } : {}),
            },
          }
        : {}),
      workChip: pressed ? { label: groupName(pressed, bandWords), ...(work?.band.band ? { hint: bandHintOf(pressed, work.band.band, bandWords) } : {}), empty: pressed === 'NEEDS_US' ? c('empty.needs') : c('empty.work', { group: groupName(pressed, bandWords) }) } : null,
      exportAbout: { heading: c('export.heading'), note: c('export.note') },
      customiseAbout: customiseAboutOf(c, overdue?.can.price === true), // F-CL-301 (walk W-13)
    }),
    [columns, rights, model.prefix, model.total, model.rows.items, c, p, ticked, work, lean, leanGroups, pressed, bandWords, actions, overdue],
  )
  // owr-s2-32 step 1 (look C-O8): the same wrapper as the page (square row ticks, list.css `.fw-cul`).
  return (
    <div className="fw-cul">
      <PartiesListView model={{ ...model, side: 'customers' }} actions={actions} headActions={headActions} depth={depth} />
    </div>
  )
}
