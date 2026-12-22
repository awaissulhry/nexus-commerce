'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ApprovalDecision } from '@nexus/factory-domain/approvals-out/kinds'
import { isApiError } from '../../../lib/api/errors'
import { DEFAULT_TIME_ZONE } from '../../../lib/i18n/format'
import { pictureReader } from '../../../lib/record-picture/api'
import { WithMessages } from '../../../record-panels/i18n'
import { pageBuilt } from '../../shell/nav/portal-nav'
import { usePortalTasks } from '../../shell/PortalShell'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive } from '../../shell/frame'
import { answerApproval, approvalFileBytes, fetchApproval, fetchHomeOrders, fetchOrdersWait, type ApprovalRead, type HomeOrdersRead } from './api'
import { answerProblem, answerRefusal, approvalIds, homeWaitsOf, isFirstDay, isPdf, isPicture, neighbourOf, NS, orderCountsOf, requestHeld, taskWaitsOf, tilesOf, workCardsOf } from './model'
import { homeBandOf, hourIn } from './band'
import { HomePackages } from '../packages/HomePackages'
import { CustomerHomeView } from './view/CustomerHomeView'
import type { ApproveDialogModel } from './view/ApproveDialog'
import { useHomeWords } from './words'

/**
 * `/p/<party>` for a customer (owb-po-lm1 — the prototype's `portalHome()`; design portal.customer.home): the band "Good morning,
 * <first name>", the four tiles, Your orders in work and Waiting for you, all from TWO reads — the customer's own orders sheet (GET
 * /portal/sales-orders/sheet, chip ALL, its drafts for who keeps drafts; pictures through the portal's batch read) and the frame's ONE
 * task list (`usePortalTasks`) — read again on the live channel. An approval row opens the Approve pop-up (answered here, the same
 * command as the Approve link); a request with no answer of its own is marked done in place. No price, no worker, no office series.
 * Search is the top bar's; Documents, drafts and the conversations live on their own pages (Documents, Orders, the top bar's Chat).
 */
export function CustomerHome() {
  return (
    <WithMessages namespaces={[NS, 'portal', 'shell', 'ds-words']}>
      <HomeContainer />
    </WithMessages>
  )
}

type Async = 'loading' | 'error' | 'ready'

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
  const pictures = useMemo(() => pictureReader(api), [api])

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

  // An order, a request or a task of this customer moved: the page follows in place.
  const live = usePortalLive({
    onChange: (change) => {
      if (orders.value?.live.events.includes(change.type) || change.type.startsWith('partner_task.') || change.type.startsWith('inquiry.')) readOrders()
    },
    onReconnect: readOrders,
  })
  const offline = useOffline(live)

  // "Still loading…" after about a second.
  const anyLoading = (seesOrders && orders.state === 'loading') || tasks.model.state === 'loading'
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!anyLoading) {
      setSlow(false)
      return
    }
    const timer = window.setTimeout(() => setSlow(true), 1000)
    return () => window.clearTimeout(timer)
  }, [anyLoading])

  // ── the Approve pop-up ──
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
    answerApproval(api, page.request.id, { decision: current.decision as ApprovalDecision, answer: current.comment.trim() || null, typedName: typedName.trim(), version: page.request.version })
      .then((answered) => {
        setApprove((now) => (now?.requestId === page.request.id ? { ...now, page: answered, answer: 'done' } : now))
        frame.refreshTasks()
        readOrders()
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
  }
  useEffect(() => () => dropFile(), [])

  // ── the band: "Good morning, <first name>" ──
  const ordersBuilt = pageBuilt('orders.list') && seesOrders
  usePortalBand(homeBandOf({ t, name: frame.me.user.displayName.split(' ')[0] || frame.me.user.displayName, hour: hourIn(new Date(), DEFAULT_TIME_ZONE), ordersKey: ordersBuilt }))

  // ── the model ──
  const queue = approvalIds(tasks.model.groups)
  // N14 (owner round 2026-12-17, Session 3): ONE number — the orders' windows, the lists and Home count the same things.
  const { rows: waitingRows, count: waitingCount } = homeWaitsOf({
    orders: seesOrders ? orders.value : null,
    tasks: tasks.model.state === 'loading' ? [] : taskWaitsOf(tasks.model.groups, seesApprovals, seesOrders ? orders.value : null),
    prefix,
    locale,
    allOrders,
  })
  const waitingState: Async = tasks.model.state === 'loading' || (seesOrders && orders.state === 'loading') ? 'loading' : tasks.model.state === 'error' || (seesOrders && orders.state === 'error') ? 'error' : 'ready'
  // New order for who may order and for who keeps drafts (the brand's Designer starts one there); nothing is sent from a preview.
  const newOrderHref = (buyer || mayDraft) && pageBuilt('orders.new') && !preview ? `${prefix}/orders/new` : null

  // The first day: nothing was ever ordered and nothing waits. A preview shows the office the ordinary page.
  const start = seesOrders && !preview && orders.state === 'ready' && isFirstDay(orders.value) && waitingState === 'ready' && waitingRows.length === 0 ? { newOrderHref, peopleHref: can('portal.colleagues.manage') && pageBuilt('people') ? `${prefix}/people` : null } : null

  return (
    <CustomerHomeView
      packages={<HomePackages />}
      model={{
        prefix,
        start,
        tiles: seesOrders
          ? {
              state: orders.state === 'loading' || tasks.model.state === 'loading' ? 'loading' : orders.state,
              items: tilesOf({ counts: orderCountsOf(orders.value), waiting: waitingState === 'ready' ? waitingCount : null, ordersHref: ordersBuilt ? `${prefix}/orders` : null }),
            }
          : null,
        work: seesOrders ? { state: orders.state, items: workCardsOf(orders.value, prefix, locale), newOrderHref } : null,
        // owr-s2-3 (P5; prototype portal.js:40): the Waiting for you card has no "All waiting" door (the page stays in the menu, pick F).
        waiting: { state: waitingState, items: waitingRows, count: waitingCount },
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
        },
        ...(seesApprovals ? { onApprove: (requestId: string) => readApproval(requestId, queue) } : {}),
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
  )
}
