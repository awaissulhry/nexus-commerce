'use client'

import { BringNext } from '../../../lib/next-page/BringNext'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Plus } from 'lucide-react'
import type { ApprovalDecision } from '@nexus/factory-domain/approvals-out/kinds'
import { isApiError } from '../../../lib/api/errors'
import { pictureReader } from '../../../lib/record-picture/api'
import { WithMessages } from '../../../record-panels/i18n'
import { pageBuilt } from '../../shell/nav/portal-nav'
import { usePortalTasks } from '../../shell/PortalShell'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive } from '../../shell/frame'
import { asksOf, changedAsksOf, colleagueAsksOf, isTyped, NS as ANSWERS_NS, type Ask } from '../answers/model'
import { useAnswers } from '../answers/use-answers'
import { ChangedAsks } from '../answers/ChangedAsks'
import { ColleagueAsks } from '../answers/ColleagueAsks'
import { fetchOpenItems, type OpenItemsRead } from '../documents/api'
import { decideOf } from '../waiting/model'
import { fetchWaiting, type WaitingApproval } from '../waiting/api'
import { answerApproval, approvalFileBytes, fetchApproval, fetchHomeOrders, fetchNewPrices, fetchOrdersWait, type ApprovalRead, type HomeOrdersRead, type NewPrices } from './api'
import { answerProblem, answerRefusal, homeWaitsOf, isFirstDay, isPdf, isPicture, neighbourOf, newestOf, NS, orderCountsOf, requestHeld, taskWaitsOf, tilesOf, workOf } from './model'
import { homeBandOf, hourIn } from './band'
import { useHomePackages } from '../packages/HomePackages'
import { NS as PACKAGES_NS, readsPackages } from '../packages/model'
import { RECORD_PICTURE_NS } from '../../../lib/record-picture/view/RecordPicture'
import { useFirstReads } from '../../../lib/stand-still/FirstRead'
import { CustomerHomeView } from './view/CustomerHomeView'
import type { ApproveDialogModel } from './view/ApproveDialog'
import { useHomeWords } from './words'
import { pageTimeZone } from '../../../lib/i18n/clock'

/** What the page Orders draws first, brought while Home is read. */
const ORDERS_LISTS = ['portal-orders', 'lists', 'order-draft', 'portal-ordering', 'portal-order-acts', 'request-compose', 'portal-order-page', 'portal-production', 'list-filters', 'change-log'] as const

/**
 * `/p/<party>` for a customer, and `/p/<party>/waiting`: what waits for the customer stands first and is answered here (the designs that need
 * a yes together, each question, new prices, an open deposit, a package the factory changed, what an order still needs), then how many orders
 * are in work, shipped and delivered, then the orders in work. The reads: the customer's own orders sheet, the frame's ONE task list, what the
 * factory asks a yes to (with its pictures), and, only for who may see them, the open deposits and the new prices; all again on the live
 * channel. A yes goes with one press and can be taken back for some seconds (../answers); what the law wants signed keeps its own window with
 * the typed name. `?decide=<id>` (a mail, the bell) opens the window on that one. No price, no worker, no office series.
 */
export function CustomerHome() {
  const packages = readsPackages(usePortalFrame())
  return (
    // With the words of its pictures and its packages: a picture that came after its card made the card grow.
    <WithMessages namespaces={[NS, ANSWERS_NS, 'portal', 'shell', 'ds-words', RECORD_PICTURE_NS, ...(packages ? [PACKAGES_NS] : [])]}>
      <HomeContainer />
    </WithMessages>
  )
}

type Async = 'loading' | 'error' | 'ready'

/** The card waits for its last rows (new prices, deposits, packages) no longer than this, counted from the opening of the page: for a customer with many
 * orders the new prices are counted longer, and they come over the card then. */
const LATE_ROWS_MS = 800

/** No connection: the browser says so, or the tab's one live channel lost its stream. */
function useOffline(live: string): boolean {
  const [online, setOnline] = useState(true)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return !online || live === 'offline'
}

function HomeContainer() {
  const frame = usePortalFrame()
  const api = usePortalApi()
  const tasks = usePortalTasks()
  const { t, locale } = useHomeWords()
  const prefix = frame.prefix
  const can = useCallback((permission: string) => frame.me.permissions.includes(permission), [frame.me.permissions])
  const seesOrders = can('portal.salesOrders.view')
  const seesApprovals = can('portal.approvals.view')
  const mayDraft = can('portal.orderDrafts.edit')
  const buyer = can('portal.orderRequests.manage')
  const preview = frame.me.preview
  const seesPayments = can('portal.payments.view')
  // The session says it at once; the office's preview holds no money right: there My access says it. (The API refuses anyone else.)
  const seesPrices = can('money.price') || frame.access?.role?.seesPrices === true
  const pictures = useMemo(() => pictureReader(api), [api])
  const router = useRouter()
  const search = useSearchParams()

  // ── the customer's own orders (one read: the tiles, the cards and what the orders need) ──
  const [orders, setOrders] = useState<{ state: Async; value: HomeOrdersRead | null }>({ state: seesOrders ? 'loading' : 'ready', value: null })
  // N14: the server's own count over every order, only when there are more orders than one read holds (its rows carry theirs otherwise).
  const [allOrders, setAllOrders] = useState<number | null>(null)
  const reading = useRef<AbortController | null>(null)
  const readOrders = useCallback(() => {
    if (!seesOrders) return
    reading.current?.abort()
    const control = new AbortController()
    reading.current = control
    fetchHomeOrders(api, { drafts: mayDraft }, control.signal).then(
      (value) => {
        if (control.signal.aborted) return
        setOrders({ state: 'ready', value })
        if (value.items.filter((row) => row.kind !== 'DRAFT').length >= value.count) return setAllOrders(null)
        fetchOrdersWait(api, control.signal).then(
          (count) => (control.signal.aborted ? undefined : setAllOrders(count)),
          () => undefined, // the number read before stays; the next news reads it again
        )
      },
      () => {
        // A read again that fails keeps what was read (offline); a first read that fails says so (never an empty list).
        if (!control.signal.aborted) setOrders((current) => ({ state: current.value ? 'ready' : 'error', value: current.value }))
      },
    )
  }, [api, seesOrders, mayDraft])
  useEffect(() => {
    readOrders()
    return () => reading.current?.abort()
  }, [readOrders])

  // ── what the factory asks a yes to, with its pictures ──
  const [approvals, setApprovals] = useState<{ state: Async; items: readonly WaitingApproval[] }>({ state: seesApprovals ? 'loading' : 'ready', items: [] })
  const readApprovals = useCallback(() => {
    if (!seesApprovals) return
    fetchWaiting(api).then(
      ({ items }) => setApprovals({ state: 'ready', items }),
      () => setApprovals((current) => (current.state === 'ready' ? current : { state: 'error', items: [] })),
    )
  }, [api, seesApprovals])
  useEffect(() => readApprovals(), [readApprovals])

  // ── the open deposits and the new prices: only for who may see them; a failed read says nothing (its page says it) ──
  const [items, setItems] = useState<OpenItemsRead | null>(null)
  const [newPrices, setNewPrices] = useState<NewPrices | null>(null)
  /** Which of the two answered, well or not. */
  const [told, setTold] = useState({ items: false, prices: false })
  const readMoney = useCallback(() => {
    const over = (which: 'items' | 'prices') => setTold((now) => (now[which] ? now : { ...now, [which]: true }))
    if (seesPayments)
      fetchOpenItems(api).then(
        (read) => {
          setItems(read)
          over('items')
        },
        () => over('items'),
      )
    if (seesPrices && seesOrders)
      fetchNewPrices(api).then(
        (read) => {
          setNewPrices(read)
          over('prices')
        },
        () => over('prices'),
      )
  }, [api, seesPayments, seesPrices, seesOrders])
  useEffect(() => readMoney(), [readMoney])
  const packages = useHomePackages()
  // Their rows stand between the others: the card comes once, with all of them.
  const late = useFirstReads((seesPayments && !told.items) || (seesPrices && seesOrders && !told.prices) || packages.reading, LATE_ROWS_MS)

  // An order, a request or a task of this customer moved: the page follows in place.
  const live = usePortalLive({
    onChange: (change) => {
      if (orders.value?.live.events.includes(change.type) || change.type.startsWith('partner_task.') || change.type.startsWith('inquiry.')) readOrders()
      if (change.type.startsWith('approval_request.') || change.type.startsWith('partner_task.') || change.type === 'partner_notification.created') readApprovals()
      if (change.type.startsWith('payment') || change.type.startsWith('deposit') || change.type.startsWith('agreed_price.')) readMoney()
    },
    onReconnect: () => {
      readOrders()
      readApprovals()
      readMoney()
    },
  })
  const offline = useOffline(live)

  // "Still loading…" after about a second.
  const anyLoading = (seesOrders && orders.state === 'loading') || tasks.model.state === 'loading' || late
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!anyLoading) {
      setSlow(false)
      return
    }
    const timer = window.setTimeout(() => setSlow(true), 1000)
    return () => window.clearTimeout(timer)
  }, [anyLoading])

  // ── the pop-up with the typed name: a concession, a signature ──
  const [approve, setApprove] = useState<(Omit<ApproveDialogModel, 'held' | 'position'> & { queue: string[] }) | null>(null)
  const filePicture = useRef<string | null>(null)
  const dropFile = () => {
    if (filePicture.current) URL.revokeObjectURL(filePicture.current)
    filePicture.current = null
  }
  const readApproval = (requestId: string, queue: string[]) => {
    dropFile()
    setApprove({ requestId, queue, state: 'loading', page: null, decision: null, comment: '', answer: 'idle', problem: null, field: null, file: null })
    fetchApproval(api, requestId)
      .then((page) => setApprove((current) => (current?.requestId === requestId ? { ...current, state: 'ready', page } : current)))
      .catch((error: unknown) => setApprove((current) => (current?.requestId === requestId ? { ...current, state: isApiError(error) && error.kind === 'not_found' ? 'gone' : 'error' } : current)))
  }
  const mayApprove = can('portal.approve') || (frame.access ? frame.access.capabilities.includes('portal.approve') : false)
  const admins = (frame.access?.admins ?? []).map((admin) => admin.displayName)
  const approveHeld = (page: ApprovalRead | null, busy: boolean): string | null => {
    if (preview) return t('held.preview')
    if (!mayApprove) return admins.length > 0 ? t('held.mayApproveAsk', { admins: admins.join(', ') }) : t('held.mayApprove')
    if (offline) return t('held.offline')
    if (busy) return t('held.busy')
    if (!page) return t('held.reading')
    const own = requestHeld(page)
    return own ? t(own) : null
  }
  const signApproval = (typedName: string) => {
    const current = approve
    if (!current?.page || current.answer === 'busy' || approveHeld(current.page, false)) return
    const problem = answerProblem(current.decision, current.comment)
    if (problem) {
      setApprove({ ...current, problem: problem.key, field: problem.field })
      return
    }
    const page = current.page
    setApprove({ ...current, answer: 'busy', problem: null, field: null })
    answerApproval(api, page.request.id, { decision: current.decision as ApprovalDecision, answer: current.comment.trim() || null, typedName: typedName.trim(), version: page.request.version, files: page.files.map((file) => file.id) })
      .then((answered) => {
        setApprove((now) => (now?.requestId === page.request.id ? { ...now, page: answered, answer: 'done' } : now))
        frame.refreshTasks()
        readOrders()
        readApprovals()
      })
      .catch((error: unknown) => {
        const refusal = answerRefusal(isApiError(error) ? error.kind : null)
        setApprove((now) => (now?.requestId === page.request.id ? { ...now, answer: 'idle', problem: refusal.key, field: null, ...(refusal.gone ? { state: 'gone' as const } : {}) } : now))
        if (refusal.reload) fetchApproval(api, page.request.id).then((fresh) => setApprove((now) => (now?.requestId === page.request.id ? { ...now, page: fresh } : now)), () => undefined)
      })
  }
  const openFile = (fileId: string | null) => {
    dropFile()
    const page = approve?.page
    if (!fileId || !page) {
      setApprove((current) => (current ? { ...current, file: null } : current))
      return
    }
    const file = page.files.find((entry) => entry.id === fileId)
    if (!file) return
    const pdf = isPdf(file.contentType)
    setApprove((current) => (current ? { ...current, file: { id: fileId, name: file.originalName, state: 'loading', src: null, pdf } } : current))
    approvalFileBytes(api, fileId)
      .then((bytes) => {
        const src = pdf ? bytes : isPicture(file.contentType) ? URL.createObjectURL(new Blob([bytes as BlobPart], { type: file.contentType })) : null
        if (typeof src === 'string') filePicture.current = src
        setApprove((current) => (current?.file?.id === fileId ? { ...current, file: { ...current.file, state: src ? 'ready' : 'error', src } } : current))
      })
      .catch(() => setApprove((current) => (current?.file?.id === fileId ? { ...current, file: { ...current.file, state: 'error' } } : current)))
  }
  const stepApproval = (step: 1 | -1) => {
    if (!approve) return
    const next = neighbourOf(approve.queue, approve.requestId, step)
    if (next) readApproval(next, approve.queue)
  }
  const closeApproval = () => {
    dropFile()
    setApprove(null)
    leaveDecide()
  }
  useEffect(() => () => dropFile(), [])

  // ── the window with one yes for all ──
  const asks = useMemo(() => asksOf(approvals.items, locale), [approvals.items, locale])
  const colleagueAsks = useMemo(() => colleagueAsksOf(approvals.items, locale), [approvals.items, locale])
  const changedAsks = useMemo(() => changedAsksOf(approvals.items, locale), [approvals.items, locale])
  const answers = useAnswers({
    held: preview ? t('held.preview') : offline ? t('held.offline') : null,
    onChanged: () => {
      readApprovals()
      readOrders()
      frame.refreshTasks()
    },
    onClose: () => leaveDecide(),
  })
  const openAsk = (ask: Ask) => (isTyped(ask.kind) ? readApproval(ask.id, asks.filter((other) => isTyped(other.kind)).map((other) => other.id)) : answers.open([ask]))

  // `?decide=<id>`: where a mail, the bell and a task lead. The window opens once the asks are read; closed, the address is Home's own.
  const decide = decideOf(search)
  const decided = useRef<string | null>(null)
  const leaveDecide = () => (decide ? router.replace(prefix, { scroll: false }) : undefined)
  useEffect(() => {
    // Closed: the same link (the bell's, pressed again) opens it again.
    if (!decide) decided.current = null
    if (!decide || decided.current === decide || approvals.state !== 'ready') return
    decided.current = decide
    const ask = asks.find((entry) => entry.id.toLowerCase() === decide.toLowerCase())
    // One that is not theirs to answer, or no longer waits: the reading window says so in words.
    if (ask) openAsk(ask)
    else readApproval(decide, [decide])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decide, approvals.state])

  // ── the band: "Good morning, <first name>" with New order ──
  const ordersBuilt = pageBuilt('orders.list') && seesOrders
  // New order for who may order and for who keeps drafts (the brand's Designer starts one there); nothing is sent from a preview.
  const newOrderHref = (buyer || mayDraft) && pageBuilt('orders.new') && !preview ? `${prefix}/orders/new` : null

  // ── the model ──
  const waits = homeWaitsOf({
    orders: seesOrders ? orders.value : null,
    tasks: tasks.model.state === 'loading' ? [] : taskWaitsOf(tasks.model.groups, seesApprovals, seesOrders ? orders.value : null),
    ...(seesApprovals && approvals.state === 'ready' ? { asks, about: approvals.items.flatMap((row) => (row.order ? [row.order.id] : [])) } : {}),
    prices: newPrices,
    deposits: items?.deposits ?? [],
    prefix,
    locale,
    allOrders,
    mayTell: can('portal.salesOrders.ask'),
  })
  const states: readonly Async[] = [tasks.model.state, orders.state, approvals.state]
  const waitingState: Async = late || states.includes('loading') ? 'loading' : states.includes('error') ? 'error' : 'ready'
  const work = workOf(seesOrders ? orders.value : null, prefix, locale)
  const waitingRows = waits.rows

  // The first day: nothing was ever ordered and nothing waits. A preview shows the office the ordinary page.
  const start = seesOrders && !preview && orders.state === 'ready' && isFirstDay(orders.value) && waitingState === 'ready' && waitingRows.length === 0 && waits.looks.length === 0 ? { newOrderHref, files: frame.me.filesOpen !== false, peopleHref: can('portal.colleagues.manage') && pageBuilt('people') ? `${prefix}/people` : null } : null

  // On the first day the first door is the first order: no second button for it.
  usePortalBand(homeBandOf({ t, name: frame.me.user.displayName.split(' ')[0] || frame.me.user.displayName, hour: hourIn(new Date(), pageTimeZone()), ordersKey: ordersBuilt, newOrder: newOrderHref && !start ? { href: newOrderHref, icon: <Plus size={16} aria-hidden /> } : null }))

  return (
    <>
      <BringNext page="portal.orders" href={ordersBuilt && seesOrders ? `${prefix}/orders` : null} lists={ORDERS_LISTS} />
    <CustomerHomeView
      packages={packages.rows}
      answers={answers}
      model={{
        prefix,
        start,
        tiles: seesOrders ? { state: orders.state, items: tilesOf({ counts: orderCountsOf(orders.value), ordersHref: ordersBuilt ? `${prefix}/orders` : null }) } : null,
        newest: seesOrders ? newestOf(orders.value, prefix, locale) : null,
        work: seesOrders ? { state: orders.state, items: work.cards, all: work.all, drafts: mayDraft ? work.drafts : 0, ordersHref: ordersBuilt ? `${prefix}/orders` : null } : null,
        waiting: { state: waitingState, looks: waits.looks, colleagues: colleagueAsks.length + changedAsks.length > 0 ? <><ColleagueAsks asks={colleagueAsks} api={api} held={preview ? t('held.preview') : offline ? t('held.offline') : null} /><ChangedAsks asks={changedAsks} /></> : null, items: waitingRows, count: waits.count + packages.count, inWork: seesOrders ? orderCountsOf(orders.value).work : null },
        pictures,
        slow,
        approve: approve
          ? {
              ...approve,
              held: approveHeld(approve.page, approve.answer === 'busy'),
              position: approve.queue.length > 1 && approve.queue.includes(approve.requestId) ? { index: approve.queue.indexOf(approve.requestId) + 1, count: approve.queue.length } : null,
            }
          : null,
      }}
      actions={{
        onChat: () => frame.ask(null),
        onRetryOrders: () => {
          setOrders({ state: 'loading', value: null })
          readOrders()
        },
        onRetryWaiting: () => {
          if (tasks.model.state === 'error') tasks.onRetry()
          if (orders.state === 'error') {
            setOrders({ state: 'loading', value: null })
            readOrders()
          }
          if (approvals.state === 'error') {
            setApprovals({ state: 'loading', items: [] })
            readApprovals()
          }
        },
        onAsk: openAsk,
        onDone: tasks.onDone,
        onUndo: tasks.onUndo,
        approve: {
          onClose: closeApproval,
          onRetry: () => approve && readApproval(approve.requestId, approve.queue),
          onDecision: (decision) => setApprove((current) => (current ? { ...current, decision, problem: current.field === 'decision' ? null : current.problem, field: current.field === 'decision' ? null : current.field } : current)),
          onComment: (comment) => setApprove((current) => (current ? { ...current, comment, ...(current.field === 'comment' ? { problem: null, field: null } : {}) } : current)),
          onSign: signApproval,
          onStep: stepApproval,
          onOpenFile: openFile,
        },
      }}
    />
    </>
  )
}
