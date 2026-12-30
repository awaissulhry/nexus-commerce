'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { isApiError } from '../../../lib/api/errors'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
// owr-ov-f2 (the override kit, BLOCKS F1, F9): a Draft PO's hold the person may pass asks why in the ONE window.
import { overrideWarningsOf, type OverrideWarning } from '../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../lib/window-shell/view/DoItAnywayWindow'
import { draftWarningsInWords } from '../../purchasing/requests/model'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { WithMessages } from '../../../record-panels/i18n'
import { findSuppliers, firstPlant, listSites, type SiteOption } from '../../_shared/buying/api'
import { downloadText, useCoalesced, useLive } from '../../_shared/buying/hooks'
import { formatDate } from '../../../lib/i18n/format'
import { buyingCan, csvOf, phrase, readProblem, todayIn, writeProblem, type Loaded } from '../../_shared/buying/model'
import { draftFromPlan, explainLine, firmLine, getLatestPlan, getShortages, listRuns, openDrafts, reopen, runPlan, sendChecks, sendMany, setAside, undoDraft, unfirmLine /* W1-BGF */, unusableStock, type Explain, type Plan, type PlanLine, type Shortages, type StockLine } from './api'
import { draftable, MESSAGE_BAR, moveFirmProblem, MRP_NAMESPACE, PLAN_BAR, placeOf, placeQuery /* N33 */, sendable, shortageAskKey, unfirmHeld /* W1-BGF */, type DraftDialog, type PlanDialog, type PlanModel, type PlanNotice, type PlanPlace } from './model'
import { PlanView } from './view/PlanView'
// B-W2b-332: "Ask to buy" on a shortage (requests/ask's dialog in its shortage mode).
import { listAsked } from '../../purchasing/requests/ask/api'
import { useAskToBuy } from '../../purchasing/requests/ask/AskToBuy'
import { ASK_NAMESPACE, type ShortageLine } from '../../purchasing/requests/ask/model'
// B-W2b-335: the W2b parts (To make, action messages, the run log, the projected stock of a material).
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { DEPTH_NAMESPACE } from './depth/model'
import { useDepth } from './depth/use-depth'
import { pageTimeZone } from '../../../lib/i18n/clock'
import { useUpdates } from '../../../shell/live/use-updates'

/**
 * `/w/<company>/planning/mrp` (SCR-055): the company's sites (`?site=`, else the first), the site's latest plan with its
 * tiles and every line, the stock it may not use (when lines are short although stock exists), the view (`?view=`) and
 * search (`?q=`) in the address, the Why drawer (`?line=`). Live: planning.* and purchase_order.* events read the plan
 * again (a newer run waits behind "1 update · Show"). Writes, one at a time: run the plan, Draft PO for one line or many
 * (purchasing's from-plan; Undo), set aside and put back (each line with the version the plan was read at).
 */
export function PlanPage() {
  return (
    <WithMessages namespaces={['buying', MRP_NAMESPACE, 'lists', ASK_NAMESPACE, DEPTH_NAMESPACE, 'purchasing-requests']}>
      <PlanContainer />
    </WithMessages>
  )
}

function PlanContainer() {
  const t = useT('buying')
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const prefix = pathname.replace(/\/planning\/mrp\/?$/, '')
  const can = useMemo(() => buyingCan(session.permissions), [session.permissions])
  // N33: the view, the searches, the four filter bars (the lines, the short list, the planned orders, the messages), the site and what is open.
  const place = useMemo(() => placeOf(params), [params])
  const { view, q, f, f2, f3, mq, f4, messages, site: siteParam, line: lineParam, profile: profileParam } = place

  const [sites, setSites] = useState<Loaded<SiteOption[]>>({ status: 'loading' })
  const [plan, setPlan] = useState<Loaded<Plan>>({ status: 'loading' })
  const [held, setHeld] = useState<StockLine[] | null>(null)
  const [heldProblem, setHeldProblem] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [running, setRunning] = useState(false)
  const [drafting, setDrafting] = useState<string[]>([])
  const [notice, setNotice] = useState<PlanNotice | null>(null)
  const [dialog, setDialog] = useState<PlanDialog | null>(null)
  const [explain, setExplain] = useState<{ lineId: string; explain: Loaded<Explain> } | null>(null)
  const [shortages, setShortages] = useState<Loaded<Shortages> | null>(null)
  const today = useMemo(() => todayIn(pageTimeZone()), [])
  const locale = useLocale()
  const canFirm = session.permissions.includes('planning.firm')
  // B-W2b-332: Ask to buy on a shortage; the shortages asked already (their request waits for the buyers or for a yes).
  const tAsk = useT(ASK_NAMESPACE)
  const canAsk = session.permissions.includes('purchasing.requests.ask')
  const [asked, setAsked] = useState<string[]>([])
  const readId = useRef(0)
  const planRef = useRef<Plan | null>(null)

  const siteId = sites.status === 'ready' ? (firstPlant(sites.value, siteParam)?.id ?? null) : null

  const loadAsked = useCallback(async () => {
    if (!canAsk || !siteId) return
    try {
      const page = await listAsked(api, { siteId, source: 'SHORTAGE', status: 'LIVE', limit: 200 })
      setAsked(page.requests.flatMap((row) => (row.workOrder && row.item ? [shortageAskKey({ workOrderId: row.workOrder.id, itemId: row.item.id, itemColourId: row.colour?.id ?? null })] : [])))
    } catch {
      setAsked([])
    }
  }, [api, canAsk, siteId])
  useEffect(() => {
    void loadAsked()
  }, [loadAsked])
  const ask = useAskToBuy({
    api,
    prefix,
    permissions: session.permissions,
    onAsked: () => {
      void loadAsked()
      if (siteId) getShortages(api, siteId).then((answer) => setShortages({ status: 'ready', value: answer })).catch(() => undefined)
    },
    reasonFor: (line: ShortageLine) => tAsk('shortage.reason', { number: line.workOrder.number, material: line.material.label }),
  })

  const address = useCallback((next: Partial<PlanPlace>) => `${pathname}${placeQuery({ ...place, ...next })}`, [pathname, place])

  const loadSites = useCallback(async () => {
    if (!can.planView) return
    setSites({ status: 'loading' })
    try {
      setSites({ status: 'ready', value: await listSites(api, session.company?.id ?? null) })
    } catch (error) {
      setSites({ status: 'error', problem: readProblem(error) })
      setPlan({ status: 'error', problem: readProblem(error) })
    }
  }, [api, can.planView, session.company?.id])

  useEffect(() => {
    void loadSites()
  }, [loadSites])

  const load = useCallback(async () => {
    if (!siteId) {
      if (sites.status === 'ready') setPlan({ status: 'error', problem: 'plan.noSite' })
      return
    }
    const id = ++readId.current
    try {
      const value = await getLatestPlan(api, siteId)
      if (id !== readId.current) return
      planRef.current = value
      setPlan({ status: 'ready', value })
      setUpdates(0)
      // B-W2a-70: the work orders short of material, computed now from the live plan (the section and its tile).
      getShortages(api, siteId)
        .then((answer) => id === readId.current && setShortages({ status: 'ready', value: answer }))
        .catch((error: unknown) => id === readId.current && setShortages({ status: 'error', problem: readProblem(error) }))
      if (value.summary.shortWithHeldStock > 0) {
        unusableStock(api, siteId)
          .then((lines) => {
            if (id !== readId.current) return
            setHeld(lines)
            setHeldProblem(null)
          })
          .catch((error: unknown) => {
            if (id !== readId.current) return
            setHeld(null)
            setHeldProblem(readProblem(error))
          })
      } else {
        setHeld([])
        setHeldProblem(null)
      }
    } catch (error) {
      if (id !== readId.current) return
      setPlan({ status: 'error', problem: isApiError(error) && error.kind === 'forbidden' ? 'problem.forbidden' : readProblem(error) })
    }
  }, [api, siteId, sites.status])

  useEffect(() => {
    if (sites.status !== 'ready') return
    setPlan({ status: 'loading' })
    void load()
  }, [load, sites.status])

  // B-W2b-335: the W2b parts read beside the plan (again after a run, a W2b write or a W2b event).
  const depth = useDepth({
    api,
    siteId,
    runId: plan.status === 'ready' ? (plan.value.run?.id ?? null) : null,
    permissions: session.permissions,
    enabled: can.planView,
    built: OFFICE_PAGES,
    f3,
    mq,
    f4,
    allMessages: messages === 'all',
    profileLine: profileParam,
    setProfileLine: (lineId) => router.replace(address({ profile: lineId })),
    materialOf: (lineId) => {
      const line = linesById([lineId])[0]
      return line ? { itemId: line.item.id, itemColourId: line.colour?.id ?? null } : null
    },
    onPlanChanged: () => void load(),
  })

  // Live: a run of this site finished (the plan shown changes under the person: "1 update · Show"); a decision or an
  // order moved (read again quietly: rows never move under the cursor, only their words change).
  const reread = useCoalesced(() => void load(), 800)
  const live = useLive(
    (change) => {
      const own = change.fields.siteId === undefined || change.fields.siteId === siteId
      depth.onLive(change.type, change.fields.siteId)
      if (change.type === 'planning.run_finished' && own) news(change)
      else if ((change.type.startsWith('planning.') && own) || change.type.startsWith('purchase_order.')) reread()
    },
    () => void load(),
    can.planView,
  )

  // The Why drawer: `?line=` reads the line's explanation.
  useEffect(() => {
    if (!lineParam) {
      setExplain(null)
      return
    }
    let gone = false
    setExplain({ lineId: lineParam, explain: { status: 'loading' } })
    explainLine(api, lineParam)
      .then((value) => !gone && setExplain({ lineId: lineParam, explain: { status: 'ready', value } }))
      .catch((error: unknown) => !gone && setExplain({ lineId: lineParam, explain: isApiError(error) && error.kind === 'not_found' ? { status: 'not_found' } : { status: 'error', problem: readProblem(error) } }))
    return () => {
      gone = true
    }
  }, [api, lineParam])

  const linesById = (ids: readonly string[]): PlanLine[] => (planRef.current?.lines ?? []).filter((line) => ids.includes(line.id))

  const run = useCallback(async () => {
    if (!siteId || running) return
    setRunning(true)
    setNotice(null)
    try {
      await runPlan(api, siteId)
      await load()
      setNotice({ tone: 'success', words: phrase('plan.notice.ran') })
    } catch (error) {
      setNotice({ tone: 'danger', words: writeProblem(error, (_paths, info) => (info.kind === 'conflict' ? phrase('plan.notice.runBusy') : null)) })
      void load()
    } finally {
      setRunning(false)
    }
  }, [api, siteId, running, load])

  /** One line, one click: into the supplier's open draft (or a new one); the notice says which and offers Undo. */
  // owr-ov-f2 (BLOCKS F1, F9): the Draft PO waiting for its reason — its warnings and how it is sent again.
  const [override, setOverride] = useState<{ warnings: OverrideWarning[]; words: string; retry: (passed: OverrideInput) => void } | null>(null)
  const tRequests = useT('purchasing-requests')

  const draftOne = useCallback(
    async (lineId: string, passed?: OverrideInput) => {
      const line = linesById([lineId])[0]
      if (!line || drafting.includes(lineId)) return
      if (!line.supplier) {
        // No supplier on record: the dialog asks for one.
        void openDraftDialog([lineId])
        return
      }
      setDrafting((current) => [...current, lineId])
      setNotice(null)
      try {
        const answer = await draftFromPlan(api, { lines: [{ id: line.id, version: line.version }], ...(passed ? { override: passed } : {}) })
        setOverride(null)
        const order = answer.orders[0]
        await load()
        if (order) {
          setNotice({
            tone: 'success',
            words: phrase(order.created ? 'plan.notice.draftedNew' : 'plan.notice.draftedInto', { number: order.number, count: order.lineCount }),
            open: { href: `${prefix}/purchasing/orders/${order.id}`, label: t('plan.notice.openOrder', { number: order.number }) },
            undo: { kind: 'draft', purchaseOrderLineIds: answer.lines.map((entry) => entry.purchaseOrderLineId), cancelOrderIds: answer.orders.filter((entry) => entry.created).map((entry) => entry.id) },
          })
        }
      } catch (error) {
        const warnings = overrideWarningsOf(error)
        if (warnings) {
          setOverride({ warnings: draftWarningsInWords(warnings, (code) => tRequests(`warning.${code}`)), words: t('plan.draftOne', { material: line.item.code }), retry: (again) => void draftOne(lineId, again) })
          return
        }
        setOverride(null)
        setNotice({ tone: 'danger', words: draftProblem(error) })
        void load()
      } finally {
        setDrafting((current) => current.filter((id) => id !== lineId))
      }
    },
    // linesById reads the ref: no dependency on the plan.
    [api, drafting, load, prefix, t, tRequests],
  )

  const openDraftDialog = useCallback(
    async (lineIds: string[]) => {
      if (!siteId) return
      const lines = draftable(linesById(lineIds))
      const base: DraftDialog = { lines, drafts: null, draftsProblem: null, into: {}, suppliers: {}, supplierQuery: '', supplierOptions: null, busy: false, problem: null, result: null }
      setDialog({ kind: 'draft', draft: base })
      const needsSupplier = lines.some((line) => !line.supplier)
      if (needsSupplier && can.parties) {
        findSuppliers(api, '')
          .then((options) => setDialog((current) => (current?.kind === 'draft' ? { kind: 'draft', draft: { ...current.draft, supplierOptions: options } } : current)))
          .catch(() => setDialog((current) => (current?.kind === 'draft' ? { kind: 'draft', draft: { ...current.draft, supplierOptions: [] } } : current)))
      }
      try {
        const drafts = await openDrafts(api, siteId)
        setDialog((current) => (current?.kind === 'draft' ? { kind: 'draft', draft: { ...current.draft, drafts } } : current))
      } catch (error) {
        setDialog((current) => (current?.kind === 'draft' ? { kind: 'draft', draft: { ...current.draft, drafts: [], draftsProblem: readProblem(error) } } : current))
      }
    },
    [api, siteId, can.parties],
  )

  const createDrafts = useCallback(async (passed?: OverrideInput) => {
    if (dialog?.kind !== 'draft' || dialog.draft.busy) return
    const draft = dialog.draft
    setDialog({ kind: 'draft', draft: { ...draft, busy: true, problem: null } })
    const into = Object.entries(draft.into).map(([supplierId, purchaseOrderId]) => ({ supplierId, purchaseOrderId }))
    try {
      const answer = await draftFromPlan(api, {
        lines: draft.lines.map((line) => ({ id: line.id, version: line.version, ...(!line.supplier && draft.suppliers[line.id] ? { supplierId: draft.suppliers[line.id]!.id } : {}) })),
        ...(into.length > 0 ? { into } : {}),
        ...(passed ? { override: passed } : {}),
      })
      setOverride(null)
      setDialog({ kind: 'draft', draft: { ...draft, busy: false, result: answer } })
      setNotice({
        tone: 'success',
        words: phrase('plan.notice.draftedMany', { lines: answer.lines.length, count: answer.orders.length }),
        undo: { kind: 'draft', purchaseOrderLineIds: answer.lines.map((entry) => entry.purchaseOrderLineId), cancelOrderIds: answer.orders.filter((entry) => entry.created).map((entry) => entry.id) },
      })
      void load()
    } catch (error) {
      const warnings = overrideWarningsOf(error)
      if (warnings) {
        setDialog({ kind: 'draft', draft: { ...draft, busy: false } })
        setOverride({ warnings: draftWarningsInWords(warnings, (code) => tRequests(`warning.${code}`)), words: t('plan.draft.create', { count: draft.lines.length }), retry: (again) => void createDrafts(again) })
        return
      }
      setOverride(null)
      setDialog({ kind: 'draft', draft: { ...draft, busy: false, problem: draftProblem(error) } })
      void load()
    }
  }, [api, dialog, load, t, tRequests])

  const confirmSetAside = useCallback(async () => {
    if (dialog?.kind !== 'setAside' || dialog.busy || !dialog.reason) return
    const lines = linesById(dialog.lineIds).filter((line) => line.decision === 'OPEN')
    setDialog({ ...dialog, busy: true, problem: null })
    try {
      const answer = await setAside(
        api,
        lines.map((line) => ({ id: line.id, version: line.version })),
        dialog.reason,
        dialog.note,
      )
      setDialog(null)
      setNotice({ tone: 'success', words: phrase('plan.notice.setAside', { count: answer.lines.length }), undo: { kind: 'setAside', lines: answer.lines } })
      void load()
    } catch (error) {
      setDialog({ ...dialog, busy: false, problem: writeProblem(error, (_paths, info) => (info.kind === 'conflict' ? phrase('plan.notice.planChanged') : null)) })
      void load()
    }
  }, [api, dialog, load])

  const putBack = useCallback(
    async (ids: string[], undo = false) => {
      const lines = undo ? ids : linesById(ids).filter((line) => line.decision === 'IGNORED').map((line) => line.id)
      const refs = (planRef.current?.lines ?? []).filter((line) => lines.includes(line.id)).map((line) => ({ id: line.id, version: line.version }))
      if (refs.length === 0) return
      setNotice(null)
      try {
        const answer = await reopen(api, refs)
        setNotice({ tone: 'success', words: phrase('plan.notice.putBack', { count: answer.lines.length }) })
        void load()
      } catch (error) {
        setNotice({ tone: 'danger', words: writeProblem(error, (_paths, info) => (info.kind === 'conflict' ? phrase('plan.notice.planChanged') : null)) })
        void load()
      }
    },
    [api, load],
  )

  const undo = useCallback(async () => {
    const what = notice?.undo
    if (!what) return
    setNotice(null)
    try {
      if (what.kind === 'draft') {
        await undoDraft(api, what.purchaseOrderLineIds, what.cancelOrderIds)
        setNotice({ tone: 'info', words: phrase('plan.notice.undoneDraft') })
      } else {
        await reopen(api, what.lines)
        setNotice({ tone: 'info', words: phrase('plan.notice.undoneAside', { count: what.lines.length }) })
      }
    } catch (error) {
      setNotice({ tone: 'danger', words: writeProblem(error, (_paths, info) => (info.kind === 'conflict' ? phrase('plan.notice.undoTooLate') : null)) })
    }
    void load()
  }, [api, notice, load])

  /** B-W2a-70 (MOVE_FIRM): the firm planned order again with its quantity, on an earlier day. */
  const moveFirm = useCallback(async () => {
    if (dialog?.kind !== 'moveFirm' || dialog.busy) return
    const line = linesById([dialog.requirementId])[0] ?? null
    const problem = moveFirmProblem(line, dialog.date, todayIn(pageTimeZone())) // gh-s4 (PL-15): today when it is pressed (a page open past midnight)
    if (problem || !line?.firm) {
      setDialog({ ...dialog, problem: problem ?? 'held.notFirm' })
      return
    }
    setDialog({ ...dialog, busy: true, problem: null })
    try {
      await firmLine(api, line.id, { version: line.version, quantity: line.firm.quantity, date: dialog.date, ...(line.firm.supplier ? { supplierId: line.firm.supplier.id } : {}) })
      setDialog(null)
      setNotice({ tone: 'success', words: phrase('mrp:notice.moved', { material: line.item.code, date: formatDate(dialog.date, { locale }) }) }) // gh-s4 (PL-14): the date in words
      void load()
    } catch (error) {
      setDialog({ ...dialog, busy: false, problem: isApiError(error) && error.kind === 'conflict' ? 'move.changed' : isApiError(error) && error.kind === 'invalid' ? 'move.refused' : 'move.failed' })
      void load()
    }
  }, [api, dialog, load, locale])

  // ── W1-BGF: Plan it again (not firm): the line's firm planned order taken back, so Draft PO buys what the plan suggests ──
  const unfirm = useCallback(
    async (lineId: string) => {
      const line = linesById([lineId])[0]
      if (!line || unfirmHeld(line, canFirm)) return
      try {
        await unfirmLine(api, line.id, line.version)
        setNotice({ tone: 'success', words: phrase('mrp:notice.unfirmed', { material: line.item.code }) })
      } catch (error) {
        setNotice({ tone: 'danger', words: writeProblem(error) })
      }
      void load()
    },
    [api, canFirm, load],
  )
  // ── end W1-BGF ──

  /** B-W2a-70 (Send n): the drafts just made, each with its checks, then each sent on its own. */
  const sendStep = useCallback(async () => {
    if (dialog?.kind !== 'draft' || !dialog.draft.result) return
    const draft = dialog.draft
    const ids = draft.result!.orders.map((order) => order.id)
    setDialog({ kind: 'draft', draft: { ...draft, send: { cards: null, problem: null, busy: false, outcomes: null } } })
    try {
      const cards = await sendChecks(api, ids)
      setDialog((current) => (current?.kind === 'draft' ? { kind: 'draft', draft: { ...current.draft, send: { cards, problem: null, busy: false, outcomes: null } } } : current))
    } catch (error) {
      setDialog((current) => (current?.kind === 'draft' ? { kind: 'draft', draft: { ...current.draft, send: { cards: [], problem: readProblem(error), busy: false, outcomes: null } } } : current))
    }
  }, [api, dialog])

  const sendConfirm = useCallback(async () => {
    if (dialog?.kind !== 'draft' || !dialog.draft.send || dialog.draft.send.busy) return
    const draft = dialog.draft
    const send = draft.send!
    const orders = sendable(send.cards)
    if (orders.length === 0) return
    setDialog({ kind: 'draft', draft: { ...draft, send: { ...send, busy: true, problem: null } } })
    try {
      const outcomes = await sendMany(api, orders)
      setDialog((current) => (current?.kind === 'draft' ? { kind: 'draft', draft: { ...current.draft, send: { ...send, busy: false, outcomes } } } : current))
      setNotice({ tone: 'success', words: phrase('mrp:notice.sent', { count: outcomes.filter((outcome) => outcome.outcome === 'SENT').length }) })
      void load()
    } catch (error) {
      setDialog((current) => (current?.kind === 'draft' ? { kind: 'draft', draft: { ...current.draft, send: { ...send, busy: false, problem: readProblem(error) } } } : current))
    }
  }, [api, dialog, load])

  const exportLines = useCallback(
    (ids: string[]) => {
      const picked = linesById(ids)
      const header = ['material', 'name', 'colour', 'action', 'need', 'usable', 'onOrder', 'short', 'unit', 'buy', 'buyUnit', 'hides', 'needDate', 'orderBy', 'supplier', ...(can.cost ? ['value', 'currency'] : []), 'orders', 'decision'].map((column) => t(`plan.csv.${column}`))
      const rows = picked.map((line) => [
        line.item.code,
        line.item.name,
        line.colour?.code ?? '',
        t(`plan.action.${line.action}`),
        line.grossQuantity,
        line.usableStock,
        line.onOrder,
        line.netQuantity,
        line.uom,
        line.suggestedQuantity,
        line.suggestedUom,
        line.estimatedHides ?? '',
        line.needDate,
        line.orderBy?.date ?? '',
        line.supplier?.name ?? '',
        ...(can.cost ? [line.expectedAmount === null || line.expectedAmount === undefined ? '' : (line.expectedAmount / 100).toFixed(2), line.currency] : []),
        line.orders.map((order) => order.number).join(' '),
        line.decision,
      ])
      downloadText(`what-to-buy-${todayIn(pageTimeZone())}.csv`, csvOf(header, rows)) // the page's own day, never the UTC one
    },
    [can.cost, t],
  )

  const model: PlanModel = {
    prefix,
    can,
    sites,
    siteId,
    plan,
    view,
    f, // N33
    f2,
    q,
    held,
    heldProblem,
    live,
    updates,
    running,
    drafting,
    notice,
    dialog,
    why: explain,
    shortages,
    today,
    canFirm,
    canAsk,
    asked,
    depth: depth.model,
  }

  return (
    <>
    <PlanView
      model={model}
      actions={{
        onAskToBuy: (row) =>
          siteId &&
          ask.open({ siteId, workOrder: { id: row.workOrder.id, number: row.workOrder.number }, material: { itemId: row.material.itemId, itemColourId: row.material.itemColourId, label: row.material.label, uom: row.material.uom }, word: row.word, short: row.short, neededBy: row.neededBy }),
        onSite: (next) => router.replace(address({ site: next, line: null, profile: null })),
        // N33: a view picked takes the bar's word of the same thing with it; a pick keeps the page where it is.
        onView: (next) => router.replace(address(PLAN_BAR.view(place, next)), { scroll: false }),
        onSearch: (next) => router.replace(address({ q: next }), { scroll: false }),
        onFilter: (term) => router.replace(address(PLAN_BAR.change(place, term)), { scroll: false }),
        onShortFilter: (term) => router.replace(address({ f2: term }), { scroll: false }),
        onClear: () => router.replace(address({ view: 'open', q: '', f: '' }), { scroll: false }),
        onRetry: () => (sites.status === 'error' ? void loadSites() : void load()),
        onShowUpdates: () => void load(),
        onRun: () => void run(),
        onDraftOne: (lineId) => void draftOne(lineId),
        onDraftMany: (lineIds) => void openDraftDialog(lineIds),
        onSetAside: (lineIds) => setDialog({ kind: 'setAside', lineIds, reason: '', note: '', busy: false, problem: null }),
        onReopen: (lineIds) => void putBack(lineIds),
        onExport: exportLines,
        onWhy: (lineId) => router.replace(address({ line: lineId })),
        onHistory: () => {
          setDialog({ kind: 'history', runs: null, problem: null })
          if (!siteId) return
          listRuns(api, siteId)
            .then((runs) => setDialog((current) => (current?.kind === 'history' ? { ...current, runs } : current)))
            .catch((error: unknown) => setDialog((current) => (current?.kind === 'history' ? { ...current, problem: readProblem(error) } : current)))
        },
        onExplainer: () => setDialog({ kind: 'explainer' }),
        onKeys: () => setDialog({ kind: 'keys' }),
        onCloseDialog: () => setDialog(null),
        onUndo: () => void undo(),
        onDismissNotice: () => setNotice(null),
        draft: {
          onInto: (supplierId, purchaseOrderId) => setDialog((current) => (current?.kind === 'draft' ? { kind: 'draft', draft: { ...current.draft, into: { ...current.draft.into, [supplierId]: purchaseOrderId } } } : current)),
          onSupplierQuery: (text) => {
            setDialog((current) => (current?.kind === 'draft' ? { kind: 'draft', draft: { ...current.draft, supplierQuery: text } } : current))
            findSuppliers(api, text)
              .then((options) => setDialog((current) => (current?.kind === 'draft' && current.draft.supplierQuery === text ? { kind: 'draft', draft: { ...current.draft, supplierOptions: options } } : current)))
              .catch(() => undefined)
          },
          onPickSupplier: (lineId, supplier) =>
            setDialog((current) => {
              if (current?.kind !== 'draft') return current
              const suppliers = { ...current.draft.suppliers }
              if (supplier) suppliers[lineId] = supplier
              else delete suppliers[lineId]
              return { kind: 'draft', draft: { ...current.draft, suppliers } }
            }),
          onCreate: () => void createDrafts(),
        },
        onRetryShortages: () => {
          if (!siteId) return
          setShortages({ status: 'loading' })
          getShortages(api, siteId)
            .then((answer) => setShortages({ status: 'ready', value: answer }))
            .catch((error: unknown) => setShortages({ status: 'error', problem: readProblem(error) }))
        },
        onUnfirm: (lineId) => void unfirm(lineId), // W1-BGF
        onMoveFirm: (requirementId) => {
          const line = linesById([requirementId])[0]
          setDialog({ kind: 'moveFirm', requirementId, date: line?.firm?.date ?? todayIn(pageTimeZone()), busy: false, problem: null })
        },
        moveFirm: {
          onDate: (date) => setDialog((current) => (current?.kind === 'moveFirm' ? { ...current, date, problem: null } : current)),
          onConfirm: () => void moveFirm(),
        },
        depth: {
          ...depth.actions,
          // N33: the two lists of To make, each with its own terms in the address.
          onMakeFilter: (term) => router.replace(address({ f3: term }), { scroll: false }),
          onMakeSearch: (text) => router.replace(address({ mq: text }), { scroll: false }),
          onMessageFilter: (term) => router.replace(address(MESSAGE_BAR.change(place, term)), { scroll: false }),
          onAllMessages: (all) => router.replace(address(MESSAGE_BAR.view(place, all ? 'all' : 'open')), { scroll: false }),
          onMessages: () => router.replace(address({ ...PLAN_BAR.view(place, 'toMake'), messages: 'open', f4: '' }), { scroll: false }),
        },
        onSendDrafts: () => void sendStep(),
        onSendConfirm: () => void sendConfirm(),
        setAside: {
          onReason: (reason) => setDialog((current) => (current?.kind === 'setAside' ? { ...current, reason } : current)),
          onNote: (note) => setDialog((current) => (current?.kind === 'setAside' ? { ...current, note } : current)),
          onConfirm: () => void confirmSetAside(),
        },
      }}
    />
    {ask.element}
    {/* owr-ov-f2 (the override kit, BLOCKS F1, F9): a Draft PO's holds this person may pass, with a reason kept in the history. */}
    <DoItAnywayWindow open={override !== null} onClose={() => setOverride(null)} warnings={override?.warnings ?? []} act={{ words: override?.words ?? '', run: (passed) => override?.retry(passed) }} />
    </>
  )
}

/**
 * A refused Draft PO in words: a blocked supplier, a line a newer plan replaced, a changed line, a line with no supplier,
 * else by kind. The API answers these as plain 409s without a path, so its message is read to pick the words (never drawn).
 */
function draftProblem(error: unknown) {
  const message = isApiError(error) ? error.english : ''
  return writeProblem(error, (paths, info) => {
    if (info.kind === 'conflict' && /blocked|archived/i.test(message)) return phrase('plan.notice.supplierBlocked')
    if (info.kind === 'conflict' && /newer plan|superseded/i.test(message)) return phrase('plan.notice.planChanged')
    if (info.kind === 'conflict' && /nothing to buy/i.test(message)) return phrase('plan.notice.nothingToBuy')
    if (info.kind === 'conflict') return phrase('plan.notice.lineChanged')
    if (info.kind === 'invalid' && paths.some((path) => path.includes('supplierId'))) return phrase('plan.notice.needsSupplier')
    return null
  })
}
