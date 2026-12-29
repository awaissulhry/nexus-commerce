'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Download, Mail, Plus, Search, ShieldOff } from 'lucide-react'
import { Banner, Card, EmptyState, Field, MetricStrip } from '@nexus/ui/components'
import { actionsColumn, SelectionLabel, type ColDef, type ICellRendererParams } from '@nexus/ui/grid'
import { Button, Input, Pill, Select, Spinner, Tag } from '@nexus/ui/primitives'
import { DateField, Modal } from '../../../../../lib/i18n/ds-parts'
import { ListFrame } from '../../../../../list-frame/ListFrame'
import { listKeys, type ListKey } from '../../../../../list-frame/model'
import { formatDate, formatTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { dayAt, money } from '../../../../_shared/buying/model'
import type { OrderRow } from '../../api'
import { cancelHeld, confirmationPhrase, ORDER_TILES, ROW_VIEWS, STATUS_TONE, type OrdersListActions, type OrdersListModel, type OrderView } from '../../model'
import { SendManyDialog } from './SendManyDialog'
// B-W2b-333: Confirmed later than needed (tile and view), What it blocks, the row verbs Resend link · Chase · Duplicate.
import { blocksByOrder, CHASE_STATUSES, chaseVerbHeld, DEPTH } from '../../depth/model'
import { ChaseDialog } from '../../depth/view/ChaseDialog'
import { ConfirmedLateSection, confirmedLateTile, OrderBlocksCell } from '../../depth/view/ListDepth'
import '../../depth/depth.css'
import { DocumentNumberLine } from '../../../../admin/documents/override/view/DocumentNumberLine'
import '../../../../_shared/buying/buying.css'
// B-TH-240: Supplier replies (the saved view, its tile, the Supplier wrote and Waiting cells) and the New messages column.
import { LAST_MESSAGE_NS, LastMessageCell } from '../../../../../lib/last-message-cell/view/LastMessageCell'
import { unreadValue } from '../../../../../lib/last-message-cell/model'
import { newMessagesHref, REPLIES_VIEW, replyCell, repliesEmpty, repliesLine, repliesValue, tilesFor, viewsFor } from '../supplier-replies'
// N33: the filter bar above the list (and above the lines confirmed later than needed).
import { PURCHASE_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/purchasing'
import { ListFilterBar } from '../../../../../list-frame/filters/ListFilterBar'
import { listFilter } from '../../../../../list-frame/filters/model'
import { ActLine } from '../../../../../lib/undo/ActLine'
import { staysOpen } from '../../../../../lib/undo/stays'
import { KeyText } from '../../../../../lib/keys/keys'

/** What was done and asks something more, or cannot be taken back: it stays until the person closes it. */
const STAYS = ['notice.chased']

/** B-W2a-69's tiles and views: their words are in this step's catalogue (`purchasing-orders`); B-TH-240's Supplier replies too. */
const DAILY_IDS: ReadonlySet<string> = new Set(['dueThisWeek', 'deliveryLate', 'pastConfirmBy', REPLIES_VIEW])
const DELIVERY_TONE = { LATE: 'danger', THIS_WEEK: 'warning', LATER: 'neutral' } as const

export type { OrdersListActions, OrdersListModel } from '../../model'

/**
 * SCR-058 — Purchase orders (Purchasing; design purchasing.orders, 00 §2.1 list frame): the tiles "Where POs stand"
 * (drafts to send, waiting for the supplier, not confirmed after 48 h, changes proposed, declined — each a saved view),
 * the shared list frame (search by number; Rows ▾ views; select-all, shift range, x; Export N (CSV) while rows are
 * selected; live changes behind "N updates · Show"), each number a real link to the PO studio, the supplier's answer in
 * words, the need and confirmed dates, the value (cost grain only: the column is not drawn without it), and New purchase
 * order (`c`, `?new=1`): supplier, delivery site, requested date — the number comes from the series when it is made.
 */
export function OrdersListView({ model, actions }: { model: OrdersListModel; actions?: OrdersListActions }) {
  return (
    <WithMessages namespaces={['buying', 'purchasing-orders', DEPTH, 'lists', LAST_MESSAGE_NS /* B-TH-240 */]}>
      <OrdersList model={model} actions={actions} />
    </WithMessages>
  )
}

function OrdersList({ model, actions }: { model: OrdersListModel; actions?: OrdersListActions }) {
  const t = useT('buying')
  const td = useT('purchasing-orders')
  const tw = useT(DEPTH)
  const tileWords = (id: string) => (DAILY_IDS.has(id) ? td(`tile.${id}`) : t(`po.tile.${id}`))
  const viewWords = (id: string) => (id === 'confirmedLate' ? tw('view.confirmedLate') : DAILY_IDS.has(id) ? td(`view.${id}`) : t(`po.view.${id}`))
  const worklist = model.worklist ?? null
  const blocks = useMemo(() => (worklist?.status === 'ready' ? blocksByOrder(worklist.rows) : null), [worklist])
  const lists = useT('lists')
  const lm = useT(LAST_MESSAGE_NS) // B-TH-240
  const locale = useLocale()
  const place = { locale, timeZone: model.timeZone }
  const now = useMemo(() => (model.now ? new Date(model.now) : new Date()), [model.now])
  const [query, setQuery] = useState(model.q)
  useEffect(() => setQuery(model.q), [model.q])
  const typed = useRef(false)
  const latest = useRef(actions)
  latest.current = actions
  useEffect(() => {
    if (!typed.current) return
    const timer = setTimeout(() => latest.current?.onSearch?.(query), 300)
    return () => clearTimeout(timer)
  }, [query])
  const [selected, setSelected] = useState<readonly string[]>(model.selected ?? [])
  const [help, setHelp] = useState(!!model.helpOpen)
  const items = model.rows.items
  const rowsKey = items?.map((row) => row.id).join(',') ?? ''
  useEffect(() => setSelected((current) => current.filter((id) => rowsKey.includes(id))), [rowsKey])
  useEffect(() => setSelected(model.selected ?? []), [model.selected])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.metaKey || event.ctrlKey || event.altKey || model.newOrder || model.sendMany || help) return
      if (target && (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]') || target.isContentEditable)) return
      if (event.key === 'c' && model.can.poManage) {
        event.preventDefault()
        actions?.onNew?.(true)
      }
      // B-W2a-69: s sends the selected drafts (x selects the focused row first).
      if (event.key === 's' && model.can.poSend && pickedDrafts.length > 0) {
        event.preventDefault()
        actions?.onSendMany?.(pickedDrafts.map((row) => row.id))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const ownKeys: ListKey[] = [
    { keys: ['c'], does: t('po.list.keyNew') },
    { keys: ['s'], does: td('list.keySend') },
  ]
  const siteName = (id: string) => model.sites.find((site) => site.id === id)?.code ?? '—'
  const picked = (items ?? []).filter((row) => selected.includes(row.id))
  const pickedDrafts = picked.filter((row) => row.status === 'DRAFT')
  const sendHeld = !model.can.poSend ? t('held.noSend') : model.live === 'offline' ? td('sendMany.held.offline') : pickedDrafts.length === 0 ? td('list.sendNoDraft') : null

  const columns = useMemo<ColDef<OrderRow>[]>(() => {
    const href = (row: OrderRow) => `${model.prefix}/purchasing/orders/${row.id}`
    const NumberCell = ({ data }: ICellRendererParams<OrderRow>) =>
      data ? (
        <span className="fw-by-cell">
          <Link className="fw-by-link" href={href(data)}>
            {data.number}
          </Link>
          <span className="fw-by-cell-sub">{data.revision > 1 ? t('po.list.revision', { revision: data.revision }) : formatDate(dayAt(data.orderDate), place)}</span>
        </span>
      ) : null
    const StatusCell = ({ data }: ICellRendererParams<OrderRow>) => (data ? <Pill tone={STATUS_TONE[data.status]}>{t(`poStatus.${data.status}`)}</Pill> : null)
    const ConfirmationCell = ({ data }: ICellRendererParams<OrderRow>) => {
      if (!data) return null
      const words = confirmationPhrase(data, now)
      const text = t(words.key, words.params)
      // B-W2a-69: a sent order says when the supplier is asked to answer by, or that the time passed.
      if (data.status === 'SENT' && data.confirmBy)
        return (
          <span className="fw-by-cell fw-by-grow">
            <span className="fw-by-wrap">{text}</span>
            <span className="fw-by-cell-sub">{Date.parse(data.confirmBy) <= now.getTime() ? td('list.pastConfirmBy', { time: formatDate(data.confirmBy, place) }) : td('list.answerBy', { time: formatDate(data.confirmBy, place) })}</span>
          </span>
        )
      return (
        <span className="fw-by-cell fw-by-grow">
          {data.status === 'CHANGES_PROPOSED' ? (
            <Link className="fw-by-link fw-by-wrap" href={`${href(data)}?tab=answer`}>
              {text}
            </Link>
          ) : (
            <span className="fw-by-wrap">{text}</span>
          )}
        </span>
      )
    }
    const DatesCell = ({ data }: ICellRendererParams<OrderRow>) =>
      data ? (
        <span className="fw-by-cell fw-by-grow">
          <span>{data.earliestNeedDate ? formatDate(dayAt(data.earliestNeedDate), place) : '—'}</span>
          <span className="fw-by-cell-sub">{data.latestConfirmedDate ? t('po.list.confirmedFor', { date: formatDate(dayAt(data.latestConfirmedDate), place) }) : t('po.list.noConfirmedDate')}</span>
        </span>
      ) : null
    const ValueCell = ({ data }: ICellRendererParams<OrderRow>) => (data ? <span className="fw-by-num">{money(data.netAmount ?? null, data.currency, locale)}</span> : null)
    const ExpectedCell = ({ data }: ICellRendererParams<OrderRow>) =>
      data ? (
        data.nextExpectedDate ? (
          <span className="fw-by-cell">
            <span>{formatDate(dayAt(data.nextExpectedDate), place)}</span>
            {data.delivery && (
              <span>
                <Pill tone={DELIVERY_TONE[data.delivery]}>{td(`delivery.${data.delivery}`)}</Pill>
              </span>
            )}
          </span>
        ) : (
          <span className="fw-by-cell-sub">—</span>
        )
      ) : null
    // B-W2b-333: the customer and work orders the order's late or unconfirmed lines put at risk (the worklist's, one read).
    // A draft, a closed or cancelled order blocks nothing on the worklist (it lists sent orders' open lines only).
    // owr-s5-gh-visual-1 (V09-P20): such a row says "—" like every other empty cell, never a blank.
    const BlocksCell = ({ data }: ICellRendererParams<OrderRow>) => {
      if (!data) return null
      if (!CHASE_STATUSES.has(data.status)) return <span className="fw-by-cell-sub">—</span>
      return <OrderBlocksCell blocks={blocks?.get(data.id)} known={worklist?.status === 'ready' && (worklist.complete || !!blocks?.has(data.id))} prefix={model.prefix} />
    }
    const SupplierCell = ({ data }: ICellRendererParams<OrderRow>) =>
      data ? (
        <span className="fw-by-cell fw-by-grow">
          <span className="fw-by-wrap">{data.supplierName}</span>
        </span>
      ) : null
    // ---- B-TH-240: Supplier wrote (who, the first words, when — a door to the order's thread at that message) and Waiting (the one
    // rule's working time; amber past 3 working days). Built from the conversation alone: never a customer or brand of the order.
    const replyOf = (row: OrderRow) => (model.replies?.status === 'ready' ? (model.replies.byOrder[row.id] ?? null) : null)
    const ReplyCell = ({ data }: ICellRendererParams<OrderRow>) => {
      if (!data) return null
      const reply = replyOf(data)
      if (!reply) return <span className="fw-by-cell-sub">{model.replies?.status === 'loading' ? td('replies.reading') : '—'}</span>
      const cell = replyCell(reply, model.prefix, now.getTime())
      return (
        <span className="fw-by-cell">
          <Link className="fw-by-link fw-by-ellipsis" href={cell.href} title={td('replies.door', { number: data.number })}>
            {cell.excerpt || td('replies.noWords')}
          </Link>
          <span className="fw-by-cell-sub">{td('replies.by', { who: cell.who, time: formatTime(cell.at, place) })}</span>
        </span>
      )
    }
    const WaitCell = ({ data }: ICellRendererParams<OrderRow>) => {
      if (!data) return null
      const reply = replyOf(data)
      if (!reply) return <span className="fw-by-cell-sub">—</span>
      const cell = replyCell(reply, model.prefix, now.getTime())
      return (
        <span title={td(cell.tip.key, cell.tip.params)}>
          <Pill tone={cell.amber ? 'warning' : 'neutral'}>{td(cell.wait.key, cell.wait.params)}</Pill>
        </span>
      )
    }
    const replyColumns: ColDef<OrderRow>[] = model.replies
      ? [
          { colId: 'reply', headerName: td('replies.col'), minWidth: 220, flex: 1.8, sortable: false, valueGetter: (params) => (params.data ? (replyOf(params.data)?.lastMessage.excerpt ?? '') : ''), cellRenderer: ReplyCell },
          { colId: 'replyWaiting', headerName: td('replies.colWaiting'), headerTooltip: td('replies.colWaitingHint'), minWidth: 120, flex: 0.7, valueGetter: (params) => (params.data ? (replyOf(params.data)?.waiting.workingMinutes ?? null) : null), cellRenderer: WaitCell },
        ]
      : []
    // The reader's own new messages (only for a reader of conversations): a door to the order's thread at the first new one.
    const newColumns: ColDef<OrderRow>[] = model.unread
      ? [{ colId: 'newMessages', headerName: lm('column'), headerTooltip: lm('columnHint'), minWidth: 116, flex: 0.6, wrapHeaderText: true, autoHeaderHeight: true, valueGetter: (params) => unreadValue(params.data ? model.unread?.[params.data.id] : undefined), cellRenderer: ({ data }: ICellRendererParams<OrderRow>) => (data ? <LastMessageCell unread={model.unread?.[data.id]} href={newMessagesHref(model.prefix, data.id)} record={data.number} /> : null) }]
      : []
    // ---- end B-TH-240
    return [
      // owr-s5-gh-visual-1 (V09-P20): at 1440 the facts were cut so four rows read the same ("Seed Customer One …", "Confirmed,
      // recorded in th…", "Sent 33 days ago, no ans…"): the supplier, the answer and the dates' second line wrap and the row grows
      // to them (AG autoHeight; the row height stays the least); "New messages" wraps its header rather than cut. Widths unchanged.
      { colId: 'number', headerName: t('po.col.number'), field: 'number', minWidth: 140, flex: 1, cellRenderer: NumberCell },
      { colId: 'supplier', headerName: t('po.col.supplier'), field: 'supplierName', minWidth: 170, flex: 1.5, autoHeight: true, tooltipField: 'supplierName', cellRenderer: SupplierCell },
      ...replyColumns, // B-TH-240
      { colId: 'status', headerName: t('po.col.status'), field: 'status', minWidth: 160, flex: 0.9, cellRenderer: StatusCell },
      ...newColumns, // B-TH-240
      { colId: 'confirmation', headerName: t('po.col.confirmation'), minWidth: 200, flex: 1.6, autoHeight: true, cellRenderer: ConfirmationCell },
      { colId: 'dates', headerName: t('po.col.need'), minWidth: 150, flex: 1.1, autoHeight: true, cellRenderer: DatesCell },
      { colId: 'expected', headerName: td('list.colExpected'), minWidth: 130, flex: 0.9, cellRenderer: ExpectedCell },
      ...(model.worklist !== undefined ? [{ colId: 'blocks', headerName: tw('blocks.colList'), minWidth: 150, flex: 1.1, cellRenderer: BlocksCell } satisfies ColDef<OrderRow>] : []),
      { colId: 'lines', headerName: t('po.col.lines'), field: 'lineCount', minWidth: 92, flex: 0.4, type: 'rightAligned' },
      ...(model.can.cost ? [{ colId: 'value', headerName: t('po.col.value'), minWidth: 110, flex: 0.8, type: 'rightAligned', cellRenderer: ValueCell } satisfies ColDef<OrderRow>] : []),
      { colId: 'site', headerName: t('po.col.site'), minWidth: 80, flex: 0.5, valueGetter: (params) => (params.data ? siteName(params.data.siteId) : '') },
      actionsColumn<OrderRow>({
        items: (data) => [
          { id: 'open', label: t('common.open'), href: href(data) },
          { id: 'tab', label: t('common.openNewTab'), href: href(data), target: '_blank' },
          { id: 'answer', label: t('po.tab.answer'), href: `${href(data)}?tab=answer` },
          { id: 'receipts', label: t('po.tab.receipts'), href: `${href(data)}?tab=receipts` },
          // B-W2a-69: row verbs Send (drafts) and Cancel (with its reach, on the record).
          ...(data.status === 'DRAFT' && model.can.poSend ? [{ id: 'send', label: td('list.send'), onSelect: () => actions?.onSendMany?.([data.id]) }] : []),
          // B-W2b-333: Resend link (a sent order waiting), Chase (sent, not all received), Duplicate (a new draft from its lines).
          ...(data.status === 'SENT' && model.can.poSend ? [{ id: 'newLink', label: tw('list.resendLink'), href: `${href(data)}?newLink=1` }] : []),
          ...(model.depthCan && chaseVerbHeld(data.status, model.depthCan) === null ? [{ id: 'chase', label: tw('chase.open'), onSelect: () => actions?.chase?.onOpen?.({ orderId: data.id, number: data.number, supplier: data.supplierName }) }] : []),
          ...(model.can.poManage ? [{ id: 'duplicate', label: tw('duplicate.open'), href: `${href(data)}?duplicate=1` }] : []),
          ...(cancelHeld(data, model.can) === null ? [{ id: 'cancel', label: t('po.record.cancel'), tone: 'danger' as const, href: `${href(data)}?cancel=1` }] : []),
        ],
        menuLabel: (data) => t('po.list.rowMenu', { number: data.number }),
      }),
    ]
  }, [t, td, tw, locale, model.prefix, model.can.cost, model.can.poSend, model.can.poManage, model.sites, model.depthCan, model.worklist, blocks, worklist, now, lm, model.replies, model.unread /* B-TH-240 */])

  if (!model.can.poView) {
    return (
      <div className="fw-by">
        <Card padded>
          <EmptyState icon={<ShieldOff size={24} aria-hidden />} title={t('po.noAccess.title')} description={t('po.noAccess.body')} />
        </Card>
      </div>
    )
  }

  // N33: ONE bar above both grids (a pick of a status may change which one is drawn), so a pick never closes its menu.
  const bar = listFilter(PURCHASE_ORDER_FILTERS, {
    term: model.filter ?? '',
    onTerm: (term) => actions?.onFilter?.(term),
    words: { status: (value) => t(`poStatus.${value}`), confirmation: (value) => td(`bar.confirmation.${value}`) },
    hide: model.sites.length === 1 ? ['site'] : [],
    drawn: true,
  })
  // With only the bar on, the frame says "No rows with these filters" itself.
  const filtered = model.q.trim() !== '' || (model.view !== 'all' && !bar.term)
  const searchBox = (
    <Input
      size="sm"
      type="search"
      leadingIcon={<Search size={13} aria-hidden />}
      aria-label={t('po.list.search')}
      placeholder={t('po.list.search')}
      value={query}
      onChange={(event) => {
        typed.current = true
        setQuery(event.target.value)
      }}
    />
  )
  const clearAll = () => {
    setQuery('')
    actions?.onClear?.()
  }

  const tileView = ORDER_TILES.find((tile) => tile.view === model.view)?.view ?? null
  const rowsMenu = (
    <Select size="sm" aria-label={t('po.list.viewLabel')} value={model.view} onChange={(event) => actions?.onView?.(event.target.value as OrderView)}>
      {/* N33: one status is the bar's; the saved row of one status (an old link, a pressed tile) is named here while it is on. */}
      {viewsFor(ROW_VIEWS.includes(model.view) ? ROW_VIEWS : [...ROW_VIEWS, model.view], model.can).map((view) => (
        <option key={view} value={view}>
          {viewWords(view)}
        </option>
      ))}
    </Select>
  )
  const state = model.rows.problem ? (
    <EmptyState title={t('po.list.failed')} description={t(model.rows.problem)} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('common.retry')}</Button>} />
  ) : items && items.length === 0 && bar.term && !filtered ? undefined /* N33 */ : items && items.length === 0 && model.view === REPLIES_VIEW && repliesEmpty(model.can, model.q.trim() !== '') ? (
    // B-TH-240: nothing waits on us — not an error, and not "no match": the view's own words (or why a reader cannot have it).
    <EmptyState title={td(repliesEmpty(model.can, false)!.title.key)} description={td(repliesEmpty(model.can, false)!.body.key)} action={<Button size="sm" onClick={() => actions?.onView?.('all')}>{td('replies.empty.all')}</Button>} />
  ) : items && items.length === 0 ? (
    filtered ? (
      <EmptyState
        title={t('po.list.noMatch.title')}
        description={t('po.list.noMatch.body')}
        action={
          <Button size="sm" onClick={clearAll}>
            {t('common.clearFilters')}
          </Button>
        }
      />
    ) : (
      <EmptyState
        title={t('po.list.empty.title')}
        description={
          <>
            {t('po.list.empty.body')}{' '}
            {model.can.planView && (
              <Link className="fw-by-link" href={`${model.prefix}/planning/mrp`}>
                {t('po.list.empty.fromPlan')}
              </Link>
            )}
          </>
        }
        action={
          model.can.poManage ? (
            <Button size="sm" variant="primary" onClick={() => actions?.onNew?.(true)}>
              <Plus size={14} aria-hidden /> {t('po.list.new')}
            </Button>
          ) : undefined
        }
      />
    )
  ) : undefined

  return (
    <div className="fw-by">
      <div className="fw-by-head">
        <span className="fw-by-status" role="status">
          {model.asOf ? t('common.updated', { time: formatTime(model.asOf, place) }) : t('common.notYet')}
          {' · '}
          {t(`live.${model.live}`)}
        </span>
        <span className="fw-by-actions">
          {model.can.planView && (
            <Button size="sm" asChild>
              <Link href={`${model.prefix}/planning/mrp`}>{t('po.list.fromPlan')}</Link>
            </Button>
          )}
          <Button size="sm" variant="primary" heldReason={model.can.poManage ? null : t('held.noManage')} onClick={() => actions?.onNew?.(true)} aria-keyshortcuts="c">
            <Plus size={14} aria-hidden /> {t('po.list.new')}
          </Button>
        </span>
      </div>

      {model.notice && (
        <ActLine
          said={model.notice}
          tone={model.notice.tone}
          title={t(model.notice.words.key, model.notice.words.params)}
          onSaid={staysOpen(STAYS, model.notice.words) ? undefined : actions?.onDismissNotice}
          action={
            <Button size="sm" variant="quiet" onClick={() => actions?.onDismissNotice?.()}>
              {t('common.dismiss')}
            </Button>
          }
        />
      )}

      {/* owr-s5-gh-visual-1 (V09-P20): nine tiles at the default 150 px left "Supplier replies" alone on a second row at 1440;
          from 120 px all nine share one row (a label wraps to two lines, the numbers stay on one line). */}
      <MetricStrip
        minTileWidth={120}
        metrics={tilesFor(ORDER_TILES, model.can).flatMap((tile) => [
          {
            label: tileWords(tile.id),
            // B-TH-240: Supplier replies says "—" until known (never 0 for a reader the API cannot count for).
            value: tile.view === REPLIES_VIEW ? repliesValue(model.summary, model.can) : model.summary ? (tile.count(model.summary) === null ? '—' : String(tile.count(model.summary))) : '—',
            onClick: () => actions?.onView?.(model.view === tile.view ? 'all' : tile.view),
            active: tileView === tile.view,
          },
          // B-W2b-333 (design sec:tiles "Confirmed later than needed (W2b)"): after "Not confirmed after 48 h"; a saved view.
          ...(tile.id === 'late' && model.worklist !== undefined
            ? [{ label: tw('tile.confirmedLate'), value: confirmedLateTile(model.lateTile ?? model.worklist, tw), onClick: () => actions?.onView?.(model.view === 'confirmedLate' ? 'all' : 'confirmedLate'), active: model.view === 'confirmedLate' }]
            : []),
        ])}
      />
      {model.worklist?.status === 'error' && <p className="fw-by-hint fw-by-warning">{tw('list.worklistFailed', { problem: t(model.worklist.problem) })}</p>}
      {/* B-TH-240: the Supplier replies view says how many wait on us, or that its cells are partial or could not be read. */}
      {model.view === REPLIES_VIEW && !model.rows.problem && (
        <p className={model.replies?.status === 'error' ? 'fw-by-hint fw-by-warning' : 'fw-by-hint'} role="status">
          {(() => {
            const line = repliesLine(model.summary, model.replies, model.can)
            return td(line.key, line.params)
          })()}
        </p>
      )}

      <ListFilterBar filter={bar} />
      {model.view === 'confirmedLate' && model.confirmedLate ? (
        <ConfirmedLateSection
          filter={bar}
          search={searchBox}
          onClearSearch={model.q.trim() ? clearAll : undefined}
          part={model.confirmedLate}
          more={model.confirmedLate.more}
          can={model.depthCan ?? { send: model.can.poSend }}
          prefix={model.prefix}
          selected={model.selected}
          tools={rowsMenu}
          actions={{
            onMore: actions?.late?.onMore,
            onRetry: actions?.late?.onRetry,
            onExport: actions?.late?.onExport,
            onChase: (row) => actions?.chase?.onOpen?.({ orderId: row.purchaseOrderId, number: row.number, supplier: row.supplierName }),
            onOpen: (row) => actions?.onOpen?.(row.purchaseOrderId),
          }}
        />
      ) : (
      <ListFrame<OrderRow>
        label={t('po.list.tableLabel')}
        rows={state ? [] : items}
        rowId={(row) => row.id}
        columns={columns}
        count={items ? t(model.rows.more ? 'common.countMore' : 'common.count', { count: items.length }) : '—'}
        search={searchBox}
        filter={bar}
        tools={rowsMenu}
        selection={{
          selected,
          onChange: setSelected,
          actions: (
            <>
              <Button size="sm" variant="primary" heldReason={sendHeld} aria-label={td('list.sendN', { count: pickedDrafts.length })} aria-keyshortcuts="s" onClick={() => actions?.onSendMany?.(pickedDrafts.map((row) => row.id))}>
                <Mail size={13} aria-hidden /> <SelectionLabel>{td('list.sendN', { count: pickedDrafts.length })}</SelectionLabel>
              </Button>
              <Button size="sm" aria-label={t('po.bulk.export', { count: picked.length })} onClick={() => actions?.onExport?.(picked.map((row) => row.id))}>
                <Download size={13} aria-hidden /> <SelectionLabel>{t('po.bulk.export', { count: picked.length })}</SelectionLabel>
              </Button>
            </>
          ),
        }}
        updates={model.updates > 0 ? { count: model.updates, onShow: () => actions?.onShowUpdates?.() } : null}
        more={model.rows.more && items && items.length > 0 ? { label: t('common.more'), onMore: () => actions?.onMore?.() } : null}
        keys={ownKeys}
        onHelp={() => setHelp(true)}
        onOpen={(row) => actions?.onOpen?.(row.id)}
        state={state}
        focusRow={model.focusRow}
      />
      )}
      {model.view !== 'all' && <p className="fw-by-hint">{t('po.list.viewing', { view: viewWords(model.view) })}</p>}

      {model.newOrder && <NewOrderDialog model={model} actions={actions} />}
      {model.sendMany && <SendManyDialog model={model} actions={actions} />}
      {model.chase && <ChaseDialog model={model.chase} status={(model.rows.items ?? []).find((row) => row.id === model.chase!.orderId)?.status ?? (model.confirmedLate?.rows ?? []).find((row) => row.purchaseOrderId === model.chase!.orderId)?.status ?? null} can={model.depthCan ?? { send: model.can.poSend }} offline={model.live === 'offline'} actions={actions?.chase} />}
      {help && (
        <Modal open onClose={() => setHelp(false)} title={t('common.shortcuts')} size="sm">
          <ul className="fw-by-list">
            {listKeys(ownKeys, true).map((entry) => (
              <li key={entry.does}>
                <b><KeyText>{entry.keys.join(' ')}</KeyText></b> — {entry.does.startsWith('keys.') ? lists(entry.does) : entry.does}
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </div>
  )
}

/** New purchase order: an active supplier, the delivery site, a requested date; the number comes from the series. */
function NewOrderDialog({ model, actions }: { model: OrdersListModel; actions?: OrdersListActions }) {
  const t = useT('buying')
  const locale = useLocale()
  const draft = model.newOrder!
  const supplier = draft.supplier
  // owr-ov-f2 (BLOCKS F9): a blocked supplier is drafted with a reason by a holder of purchasing.supplier.override (Create asks why).
  const blocked = supplier && (supplier.status === 'ARCHIVED' || (supplier.status === 'BLOCKED' && !model.can.supplierOverride))
  const held = draft.busy ? t('held.busy') : !supplier ? t('po.new.pickSupplier') : blocked ? t('po.new.blocked', { supplier: supplier.legalName }) : !draft.siteId ? t('po.new.pickSite') : null
  return (
    <Modal
      open
      onClose={() => actions?.onNew?.(false)}
      title={t('po.new.title')}
      size="md"
      footer={
        <>
          <span className="grow" />
          <Button size="sm" onClick={() => actions?.onNew?.(false)}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" variant="primary" heldReason={held} onClick={() => actions?.newOrder?.onCreate?.()} aria-keyshortcuts="Meta+Enter Control+Enter">
            {draft.busy && <Spinner size={12} />} {t('po.new.create')}
          </Button>
        </>
      }
    >
      <div
        className="fw-by-dialog"
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !held) {
            event.preventDefault()
            actions?.newOrder?.onCreate?.()
          }
        }}
      >
        <Field label={t('po.new.supplier')} required hint={t('po.new.supplierHint')}>
          <Input size="sm" type="search" leadingIcon={<Search size={13} aria-hidden />} value={draft.query} onChange={(event) => actions?.newOrder?.onQuery?.(event.target.value)} placeholder={t('po.new.supplierSearch')} autoFocus />
        </Field>
        {draft.suppliersProblem ? (
          <Banner tone="danger" title={t(draft.suppliersProblem)} />
        ) : draft.suppliers === null ? (
          <p className="fw-by-hint" role="status">
            <Spinner size={14} /> {t('common.loading')}
          </p>
        ) : draft.suppliers.length === 0 ? (
          <p className="fw-by-hint">{t('po.new.noSupplier')}</p>
        ) : (
          <div className="fw-by-stack" role="radiogroup" aria-label={t('po.new.supplier')}>
            {draft.suppliers.slice(0, 8).map((option) => (
              <Button key={option.id} size="sm" variant={supplier?.id === option.id ? 'tonal' : 'quiet'} active={supplier?.id === option.id} aria-pressed={supplier?.id === option.id} onClick={() => actions?.newOrder?.onSupplier?.(option)}>
                <span className="fw-by-inline">
                  <b>{option.legalName}</b>
                  <span className="fw-by-hint">
                    {option.code} · {option.country} · {option.currency}
                  </span>
                  {option.status !== 'ACTIVE' && <Tag tone={option.status === 'PROSPECT' ? 'warning' : 'danger'}>{t(`party.${option.status}`)}</Tag>}
                </span>
              </Button>
            ))}
          </div>
        )}
        {supplier?.status === 'PROSPECT' && <Banner tone="warning" title={t('po.new.prospect')} />}
        <div className="fw-by-fields">
          <Field label={t('po.new.site')} required>
            <Select size="sm" value={draft.siteId ?? ''} onChange={(event) => actions?.newOrder?.onSite?.(event.target.value)}>
              <option value="">{t('po.new.pickSite')}</option>
              {model.sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.code} · {site.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('po.new.requested')} hint={t('po.new.requestedHint')}>
            <DateField value={draft.requestedDate} onChange={(value) => actions?.newOrder?.onRequestedDate?.(value)} locale={locale === 'it' ? 'it-IT' : 'en-GB'} clearable clearLabel={t('common.clear')} />
          </Field>
        </div>
        {draft.number && <DocumentNumberLine model={draft.number} actions={actions?.newOrder?.number} />}
        <KeyFacts supplierCurrency={supplier?.currency ?? null} numberShown={draft.number !== undefined} />
        {draft.problem && <Banner tone="danger" title={t(draft.problem.key, draft.problem.params)} />}
      </div>
    </Modal>
  )
}

function KeyFacts({ supplierCurrency, numberShown = false }: { supplierCurrency: string | null; numberShown?: boolean }) {
  const t = useT('buying')
  return (
    <ul className="fw-by-list">
      <li>{supplierCurrency ? t('po.new.currency', { currency: supplierCurrency }) : t('po.new.currencyLater')}</li>
      {!numberShown && <li>{t('po.new.number')}</li>}
      <li>{t('po.new.afterCreate')}</li>
    </ul>
  )
}

