'use client'

import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { useToast, type MenuItemDef } from '@nexus/ui/components'
import { FilterChip } from '@nexus/ui/primitives' // owr-s2-10b step 1 (O8): the "Needs us now" door inside More
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { readUnreadWith } from '../../../../lib/last-message-cell/api'
import { pictureReader } from '../../../../lib/record-picture/api' // F-CL-202
import { PictureViewer } from '../../../../lib/record-picture/view/PictureViewer' // F-CL-202: the one viewer
import { useUnread } from '../../../../lib/last-message-cell/use-unread'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import type { PanelRead } from '../../../../record-panels/model'
import { createTasks, listAssignees, taskReadProblem, taskWriteProblem } from '../../../../record-panels/tasks/api'
import { batchBody, type Assignable, type BatchAnswer, type BatchAssignee, type BatchRecord, type TaskDraft } from '../../../../record-panels/tasks/model'
import { TaskNewDialog } from '../../../../record-panels/tasks/view/TaskNewDialog'
import { useLiveBus } from '../../../../shell/live/use-live'
import { companyToday } from '../../../finance/costing/model'
import { CUSTOMER_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales' // N33
import { listFilter } from '../../../../list-frame/filters/model' // N33
import type { PartyRow, PartyWorkGroup } from '../../../parties/_shared/api'
import type { ListDepthArgs, ListDepthSlot } from '../../../parties/_shared/PartiesList'
import { partyName, recordHref, SIDES, type ListSort, type SideBar } from '../../../parties/_shared/model'
import { hostTier, reaches } from '../../_shared/list-room' // F-CL-202: the list's own room (never the window)
import type { ListDepth } from '../../../parties/_shared/view/PartiesListView'
import { useOverdueColumns } from '../money/columns'
import { useOverdueList } from '../money/hooks'
import { customerBarActs, customerRowItems, customiseAboutOf, leanBarActs, useCustomerColumns } from './columns' // F-CL-301: + customiseAboutOf; owr-s2-32: + leanBarActs
import { CUSTOMERS_BAR, customerRightsOf, customerSortOf, CUSTOMERS_LIST_NS, namesOtherCustomer, workReadOf } from './model' // F-CL-301: + workReadOf
import { useCustomersWork } from './use-customers-work' // F-CL-201
import { useWorkBand } from './use-work-band' // F-CL-201
import { bandHintOf, CustomersBand, groupName } from './view/CustomersBand' // F-CL-202
import { useSupervisorMany } from './supervisor/use-supervisor-many'
import { SupervisorManyDialog } from './supervisor/view/SupervisorManyDialog'
import { LEAN_HIDDEN_COLUMNS, LEAN_PROMOTED, leanColumnGroupsOf, leanShown } from './lean' // owr-s2-10b step 1 (O8); owr-s2-10c: + leanColumnGroupsOf
import { CustomersTop } from './view/CustomersTop' // owr-s2-10b step 1 (O8)

/** The Add task window while open: the ticked customers as records, who may be given the tasks, the batch's one key. */
interface TaskWindow {
  readonly records: readonly BatchRecord[]
  readonly ticked: readonly PartyRow[]
  readonly people: PanelRead<readonly Assignable[]>
  readonly key: string
}

/**
 * F-CL-102 / F-CL-104 (customers list plan §1, 13-backend §8.1 / §8.4–§8.6): the customers' own parts of the shared list, with their
 * reads and windows. Reads fire only when shown and never per row: New messages = ONE `POST /threads/unread` per loaded page
 * (threads.read; read again, coalesced, on a live `thread.*` change), Overdue = the one read of who owes late (cu/money). The bar's
 * own acts — "Add task to N customers…" (the ONE batch window rp/tasks TaskNewDialog, in the customers' words, with the R-47 check)
 * and "Set production supervisor for N…" (the P2 window on the existing calls) — and the row's doors (Open thread, Open Work tab,
 * Add task…): each hidden without its own right. The slot it gives the list is called once per render of the list, at one place
 * (PartiesList.tsx), so its hooks keep their order; the windows mount beside the list.
 */
export function useCustomersDepth(): { readonly depth: ListDepthSlot; readonly windows: ReactNode; readonly sort: ListSort; readonly workTerm: boolean; readonly bar: SideBar } {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const c = useT(CUSTOMERS_LIST_NS)
  const r = useT('records')
  // F-CL-202: the words the band reuses (one word per thing).
  const p = useT('parties')
  const ord = useT('orders')
  const sheet = useT('orders-sheet')
  const { toast } = useToast()
  const rights = useMemo(() => customerRightsOf(session.permissions), [session.permissions])
  const workReads = useMemo(() => workReadOf(session.permissions), [session.permissions]) // F-CL-301 (walk W-11): + parties.view
  const prefix = companyPrefix(session.company?.code ?? '')
  const overdueList = useOverdueList() // F-CL-301: also says whether the reader sees prices (Customise's Overdue line)
  const overdue = useOverdueColumns(overdueList)
  const [tick, setTick] = useState(0)
  useLiveBus({ onChange: (change) => change.type.startsWith('thread.') && setTick((count) => count + 1), onReconnect: () => setTick((count) => count + 1) }, rights.threads)
  const readUnread = useMemo(() => (rights.threads ? readUnreadWith(api) : null), [api, rights.threads])
  /** A name in a receipt opens the customer with its thread open. */
  const receiptHref = useCallback((id: string) => `${recordHref(prefix, SIDES.customers, id)}?thread=open`, [prefix])

  // ---- Add task to N customers… (tasks.manage + threads.post): ONE POST /tasks/batch, each customer's supervisor by default ----
  const [task, setTask] = useState<TaskWindow | null>(null)
  const taskNow = useRef(task)
  taskNow.current = task
  const readPeople = useCallback(
    (records: readonly BatchRecord[]) => {
      const first = records[0]
      if (!first) return
      setTask((now) => (now && now.records === records ? { ...now, people: { status: 'loading' } } : now))
      listAssignees(api, { type: 'Party', id: first.id }).then(
        (people) => setTask((now) => (now && now.records === records ? { ...now, people: { status: 'ready', data: people } } : now)),
        (error: unknown) => setTask((now) => (now && now.records === records ? { ...now, people: { status: 'error', problem: taskReadProblem(error) } } : now)),
      )
    },
    [api],
  )
  const openTask = useCallback(
    (rows: readonly PartyRow[]) => {
      if (!rights.tasks || rows.length === 0) return
      // The list knows no customer's supervisor: unknown (null), the server names one with none (NO_SUPERVISOR) in the receipt.
      const records: BatchRecord[] = rows.map((row) => ({ type: 'Party', id: row.id, label: partyName(row), supervisor: null }))
      setTask({ records, ticked: rows, people: { status: 'loading' }, key: newIdempotencyKey() })
      readPeople(records)
    },
    [rights.tasks, readPeople],
  )
  const sendTasks = useCallback(
    async (draft: TaskDraft, assignee: BatchAssignee): Promise<BatchAnswer | null> => {
      const now = taskNow.current
      if (!now) return null
      try {
        return await createTasks(api, batchBody(draft, assignee, now.records), now.key)
      } catch (error) {
        toast(r(taskWriteProblem(error).key), 'danger')
        return null
      }
    },
    [api, r, toast],
  )

  // ---- Set production supervisor for N… (production.brand.manage + partners.view) ----
  const supervisor = useSupervisorMany(api)
  const openSupervisor = supervisor.open
  const openSupervisorFor = useCallback((rows: readonly PartyRow[]) => (rights.supervisor ? openSupervisor(rows.map((row) => ({ id: row.id, name: partyName(row) }))) : undefined), [rights.supervisor, openSupervisor])

  // ---- the row's doors (after "Open in new tab"), each with its own right ----
  const rowItems = useCallback((row: PartyRow): MenuItemDef[] => customerRowItems(rights, prefix, row, c, openTask), [rights, prefix, c, openTask])

  // ---- F-CL-202: the pictures' batch read, the one viewer, the list's own room (the band measures it) ----
  const readPictures = useMemo(() => pictureReader(api), [api])
  const [viewer, setViewer] = useState<{ readonly id: string; readonly number: string } | null>(null)
  const [room, setRoom] = useState<number | null>(null)
  const wide = reaches(hostTier(room), 'XL')
  const today = companyToday()
  const bandWords = useMemo(() => ({ c, ord, sheet, p }), [c, ord, sheet, p])
  const exportAbout = useMemo(() => ({ heading: c('export.heading'), note: c('export.note') }), [c])
  // F-CL-301 (walk W-13; 10-design §8): Customise tells the truth — the list's own columns, and Overdue not offered without prices.
  const prices = overdueList.can.price
  const customiseAbout = useMemo(() => customiseAboutOf(c, prices), [c, prices])
  const leanGroups = useMemo(() => leanColumnGroupsOf(c), [c]) // owr-s2-10c step 2 (O8)

  const depth: ListDepthSlot = function useCustomersSlot(list: ListDepthArgs): ListDepth {
    const asked = useMemo(() => list.rows.map((row) => ({ recordType: 'Party', id: row.id })), [list.rows])
    const unread = useUnread(readUnread, asked, tick)
    // F-CL-201: each page's work facts and the band — only with orders.view (else no band, no work column: the row as in W1).
    // F-CL-301 (walk W-11): and only for a reader of the list itself (parties.view): a no-access page asks for nothing.
    const work = useCustomersWork(api, list.rows, workReads)
    const band = useWorkBand(api, list.terms, workReads)
    // A company with no customer at all: no band — the empty state carries the page (settle T28 / A11).
    const unfiltered = list.view === 'open' && !list.terms.q?.trim() && !list.terms.f
    const nobody = !!band.band && band.band.groups.every((group) => group.customers === 0) && list.rows.length === 0 && unfiltered && list.work === null
    // owr-s2-10c step 2 (O8): the design face decides the cells too (the round letter, the design's chips, the qcard), so it is known first.
    const lean = leanShown(workReads, nobody)
    const columns = useCustomerColumns({ prefix, unread: rights.threads ? unread : null, overdue, work: workReads ? work : null, today, read: readPictures, onPicture: setViewer, wide, lean })
    const acts = customerBarActs(rights, list.selectedRows, c, { onTask: openTask, onSupervisor: openSupervisorFor })
    const bandNode = workReads && !nobody ? <CustomersBand band={band.band} problem={band.problem} work={list.work} onWork={list.onWork} wide={wide} about={p('customers.intro')} words={bandWords} onRoom={setRoom} /> : undefined
    const workChip = list.work
      ? { empty: list.work === 'NEEDS_US' ? c('empty.needs') : c('empty.work', { group: groupName(list.work, bandWords) }) } // N33: the door itself shows in the filter bar
      : null
    // owr-s2-10b step 1 (O8; prototype rec.js custList): the design's face — the "All customers" card with its six tiles in place of the head
    // and the band, the design's columns first (the rest in Customise), today's extras in ONE closed "More", the bar "Add a task · Export N".
    const needsCount = band.band?.groups.find((group) => group.group === 'NEEDS_US')?.customers ?? null
    const leanFace = lean
      ? {
          top: (more: ReactNode) => <CustomersTop band={band.band} problem={band.problem} total={list.total} work={list.work} onWork={list.onWork} c={c} p={p} more={more} />, // owr-s2-32 step 1b: + the page's ONE More
          count: c('lean.count', { count: list.total ?? list.rows.length }),
          foot: c('lean.rows', { count: list.rows.length }),
          promoted: LEAN_PROMOTED,
          columnGroups: leanGroups, // owr-s2-10c step 2 (O8): the strip CUSTOMER · NEEDS US · WORK · TALK (ListFrame columnGroups)
          ...(list.work === 'NEEDS_US'
            ? { open: true }
            : {
                moreTools: (
                  <FilterChip onClick={() => list.onWork('NEEDS_US')} count={needsCount ?? '—'} title={band.band ? bandHintOf('NEEDS_US', band.band, bandWords) : undefined}>
                    {c('band.needsNow')}
                  </FilterChip>
                ),
              }),
        }
      : null
    return {
      beforeName: columns.beforeName,
      nameColumn: columns.nameColumn,
      leadingColumns: columns.leadingColumns,
      hiddenColumns: lean ? LEAN_HIDDEN_COLUMNS : columns.hiddenColumns,
      card: columns.card,
      rowItems,
      acts: lean ? leanBarActs(acts, c) : acts, // owr-s2-32 step 1: the design's "+ Add a task"
      ...(bandNode && !lean ? { band: bandNode } : {}),
      workChip,
      exportAbout,
      customiseAbout, // F-CL-301
      lean: leanFace,
    }
  }

  const windows = (
    <>
      {task && (
        <TaskNewDialog
          recordLabel={null}
          people={task.people}
          me={session.user.id}
          onRetryPeople={() => readPeople(task.records)}
          onClose={() => setTask(null)}
          batch={{
            records: task.records,
            today: companyToday(),
            onSend: sendTasks,
            words: { ns: CUSTOMERS_LIST_NS, prefix: 'task' },
            namesOther: (text) => namesOtherCustomer(text, task.ticked),
            hrefOf: (record) => receiptHref(record.id),
            about: true, // F-CL-301 (walk W-5): the window as the picture (the customers as chips, where each task lives, who never sees it)
          }}
        />
      )}
      <SupervisorManyDialog model={supervisor.model} actions={supervisor.actions} hrefOf={receiptHref} />
      {viewer && (
        // F-CL-202: the newest order's picture large — the ONE viewer, the order one step away.
        <PictureViewer source="order" recordId={viewer.id} number={viewer.number} read={readPictures} prefix={prefix} recordHref={`${prefix}/sales/orders/${encodeURIComponent(viewer.id)}`} onClose={() => setViewer(null)} />
      )}
    </>
  )
  // F-CL-201 / F-CL-203: the order (Most urgent first with orders.view) and the band's door, read from the address.
  // N33: the filter bar, its values in the words of the columns, the views and the band.
  const bar = useMemo<SideBar>(
    () => ({
      term: CUSTOMERS_BAR.term,
      change: CUSTOMERS_BAR.change,
      view: CUSTOMERS_BAR.view,
      counts: CUSTOMERS_BAR.counts,
      filter: (term, onTerm) =>
        listFilter(CUSTOMER_FILTERS, {
          term,
          onTerm,
          words: { status: (value) => p(`status.${value}`), kind: (value) => p(`kind.${value}`), taxMode: (value) => p(`taxMode.${value}`), work: (value) => groupName(value as PartyWorkGroup, bandWords), overdue: () => c('filter.overdue') },
        }),
    }),
    [p, c, bandWords],
  )
  return { depth, windows, sort: customerSortOf(rights), workTerm: rights.orders, bar }
}
