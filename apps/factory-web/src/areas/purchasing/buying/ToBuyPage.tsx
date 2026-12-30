'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { SetAsideReason } from '@nexus/factory-domain/planning/decisions'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError, issuePath, issueSaid } from '../../../lib/api/errors'
import { formatDate } from '../../../lib/i18n/format'
import { useLocale } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { useUndo } from '../../../lib/undo/use-undo'
import { findMaterials, findSuppliers, getMaterial, listSites, type SupplierOption } from '../../_shared/buying/api'
import { WithMessages } from '../../../record-panels/i18n'
import { useCoalesced, useLive } from '../../_shared/buying/hooks'
import { dayAt, todayIn } from '../../_shared/buying/model'
import { supplyLateList } from '../../planning/exceptions/supply-late/api'
import { reopen } from '../../planning/mrp/api'
import { useChase } from '../orders/depth/use-chase'
import { ChaseDialog } from '../orders/depth/view/ChaseDialog'
import { listRequests, readNotCounted, rejectPlanLines, type BuyRequest, type NotCounted, type RequestPage } from '../requests/api'
import { listAsked, nameMaterial, rejectAsked, type AskedRequest } from '../requests/ask/api'
import { useAskToBuy } from '../requests/ask/AskToBuy'
import { useAlways } from './always/use-always'
import { countNow, readRunTime, rememberSupplier } from './api'
import { useAskPerson } from './ask/use-ask-person'
import { lateLinesOf } from './late'
import { asTyped, buyingRights, countedAt, typedQuantity, usualTicks } from './model'
import { useBackHere } from './order/use-back-here'
import { useOrderWindow } from './order/use-order-window'
import { useBuyingCounts } from './use-counts'
import type { LateLine } from './view/LateLines'
import { NameMaterialWindow, type NameMaterialState } from './view/NameMaterialWindow'
import { NoWindow, type NoState } from './view/NoWindow'
import { SupplierWindow, type SupplierPick } from './view/SupplierWindow'
import { ToBuyView, type ToBuyAction, type ToBuyModel } from './view/ToBuyView'
import { useBuyingWords } from './words'
import { pageTimeZone } from '../../../lib/i18n/clock'

/**
 * Buying › To buy (`/w/<company>/purchasing/requests`): reads the open things to buy, groups them by supplier and orders the ticked ones of
 * a supplier in one press. "Comes too late" reads each plant's late deliveries; "Ask to buy…", "You want … always", "Not now", "No…" and
 * "Pick a supplier…" are its small windows. A live change reads the list again; what was ticked and typed stays.
 */
const EVENTS = ['purchase_requests.', 'planning.', 'purchase_order.', 'supplier_item.', 'supply_late.'] as const

export function ToBuyPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const t = useBuyingWords()
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  const prefix = companyPrefix(session.company?.code ?? '')
  const companyId = session.company?.id ?? null
  const rights = useMemo(() => buyingRights(session.permissions), [session.permissions])
  const today = todayIn(pageTimeZone())
  const counts = useBuyingCounts()

  const [rows, setRows] = useState<readonly BuyRequest[] | null>(null)
  const [words, setWords] = useState<readonly AskedRequest[]>([])
  const [naming, setNaming] = useState<NameMaterialState | null>(null)
  const [more, setMore] = useState(false)
  const [counted, setCounted] = useState<RequestPage['counted']>([])
  const [failed, setFailed] = useState(false)
  const [q, setQ] = useState('')
  /** Every tick that was set, also of a row that went into an order: taken back, it comes again ticked as it was. */
  const [ticks, setTicked] = useState<readonly string[]>([])
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({})
  const [notice, setNotice] = useState<ToBuyModel['notice']>(null)
  const [runTime, setRunTime] = useState<string | null | undefined>(undefined)
  const [late, setLate] = useState<readonly LateLine[]>([])
  const [allLate, setAllLate] = useState(false)
  const [busy, setBusy] = useState(false)
  const [no, setNo] = useState<NoState | null>(null)
  const [pick, setPick] = useState<(SupplierPick & { readonly rows: readonly BuyRequest[] }) | null>(null)
  /** Every row seen once: a new one is ticked when it comes, one a person unticked stays so. */
  const seen = useRef(new Set<string>())
  const plants = useRef<readonly string[]>([])

  const load = useCallback(async () => {
    try {
      const page = await listRequests(api, { status: 'OPEN', limit: 500 })
      const waiting = await listRequests(api, { status: 'WAITING_APPROVAL', limit: 100 })
      const all = [...page.requests, ...waiting.requests]
      const asked = rights.ask ? (await listAsked(api, { mine: false, status: 'OPEN' }).catch(() => null))?.requests : null
      setWords((asked ?? []).filter((row) => row.item === null))
      setRows(all)
      setMore(page.nextCursor !== null)
      setCounted(page.counted)
      setFailed(false)
      const fresh = usualTicks(all).filter((id) => !seen.current.has(id))
      for (const row of all) seen.current.add(row.id)
      setTicked((current) => [...new Set([...current, ...fresh])])
    } catch {
      setFailed(true)
    }
  }, [api, rights.ask])
  const ticked = useMemo(() => ticks.filter((id) => (rows ?? []).some((row) => row.id === id)), [ticks, rows])
  useEffect(() => void load(), [load])

  // What the page does not ask for: said once, quietly; without it the page works all the same.
  const [notCounted, setNotCounted] = useState<NotCounted | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    readNotCounted(api, controller.signal).then(setNotCounted, () => undefined)
    return () => controller.abort()
  }, [api])

  // ---- the plants: do they count by themselves, and what comes too late there ----
  const loadLate = useCallback(async () => {
    if (!rights.plan) return
    const lists = await Promise.all(plants.current.map((id) => supplyLateList(api, id).catch(() => null)))
    setLate(lateLinesOf(lists.flatMap((list) => (list ? [list] : [])), companyId ?? ''))
  }, [api, companyId, rights.plan])
  useEffect(() => {
    if (!rights.plan || !rights.sites) return
    void (async () => {
      try {
        plants.current = (await listSites(api, companyId)).map((site) => site.id)
        const times = await Promise.all(plants.current.map((id) => readRunTime(api, id).catch(() => undefined)))
        // Said only when it is true of every plant shown: the latest hour they look, or that one of them does not.
        setRunTime(times.some((time) => time === null) ? null : (times.filter((time): time is string => typeof time === 'string').sort().at(-1) ?? undefined))
        await loadLate()
      } catch {
        setRunTime(undefined)
      }
    })()
  }, [api, companyId, loadLate, rights.plan, rights.sites])

  const again = useCallback(() => {
    void load()
    void loadLate()
  }, [load, loadLate])
  const soon = useCoalesced(again, 1200)
  useLive((change) => (EVENTS.some((prefixOf) => change.type.startsWith(prefixOf)) ? soon() : undefined), again)

  const order = useOrderWindow({ api, prefix, companyId, seesCost: rights.cost, maySend: rights.order, onChanged: again })
  const always = useAlways({ api, onChanged: again })
  const person = useAskPerson({ api })
  const ask = useAskToBuy({ api, prefix, permissions: session.permissions, onAsked: again })
  const chase = useChase({ api, onSent: (to) => setNotice({ tone: 'success', key: 'late.asked', params: { address: to } }) })

  const openOrder = useCallback(
    (chosen: readonly BuyRequest[], supplierId?: string) => {
      const first = chosen[0]
      const supplier = supplierId ?? first?.supplier?.id
      if (!first || !supplier) return
      setNotice(null)
      order.open({ place: { companyId: first.companyId, siteId: first.siteId, supplierId: supplier }, requests: chosen.map((row) => ({ kind: row.kind, id: row.refId })), typed })
    },
    [order, typed],
  )

  // ---- pick a supplier ----
  const finding = useRef(0)
  const findFor = useCallback(
    async (text: string) => {
      const id = ++finding.current
      setPick((current) => (current ? { ...current, q: text } : current))
      try {
        const found = await findSuppliers(api, text)
        if (id === finding.current) setPick((current) => (current ? { ...current, found } : current))
      } catch {
        if (id === finding.current) setPick((current) => (current ? { ...current, failed: true } : current))
      }
    },
    [api],
  )
  useBackHere(pick !== null, () => void findFor(pick?.q ?? ''))
  const pickSupplier = useCallback(
    async (supplier: SupplierOption) => {
      if (!pick) return
      const chosen = pick.rows
      // What cannot keep this supplier (a material of all the companies, a supplier of one) is ordered from it all the same.
      const kept: string[] = []
      let why = ''
      setPick({ ...pick, busy: true, failed: false })
      if (pick.remember && pick.mayRemember)
        for (const [itemId, thing] of new Map(chosen.map((row) => [row.item.id, row.item.name])))
          try {
            await rememberSupplier(api, itemId, supplier.id, newIdempotencyKey())
          } catch (error) {
            const issue = isApiError(error) && error.kind === 'invalid' ? error.issues.find((one) => issuePath(one).endsWith('defaultSupplierId')) : undefined
            if (!issue) return setPick((current) => (current ? { ...current, busy: false, failed: true } : current))
            kept.push(thing)
            why = issueSaid(issue)
          }
      setPick(null)
      again()
      openOrder(chosen, supplier.id)
      if (kept.length > 0) setNotice({ tone: 'warning', key: 'supplierWindow.notKept', params: { things: kept.join(', '), supplier: supplier.tradeName ?? supplier.legalName, why } })
    },
    [again, api, openOrder, pick],
  )

  // ---- which material is it ----
  const findThing = useCallback(
    async (text: string) => {
      const id = ++finding.current
      setNaming((current) => (current ? { ...current, q: text } : current))
      try {
        const found = await findMaterials(api, text)
        if (id === finding.current) setNaming((current) => (current ? { ...current, found } : current))
      } catch {
        if (id === finding.current) setNaming((current) => (current ? { ...current, failed: true } : current))
      }
    },
    [api],
  )
  const pickThing = useCallback(
    async (itemId: string) => {
      try {
        const picked = await getMaterial(api, itemId)
        const units = [picked.units.purchase.uom, picked.units.base.uom, picked.units.consumption.uom]
        const only = picked.colours.filter((colour) => colour.status === 'ACTIVE')
        setNaming((current) => (current ? { ...current, picked, colourId: only.length === 1 ? only[0]!.id : '', uom: units.includes(current.uom) ? current.uom : picked.units.purchase.uom } : current))
      } catch {
        setNaming((current) => (current ? { ...current, failed: true } : current))
      }
    },
    [api],
  )
  const saveName = useCallback(async () => {
    const amount = naming ? typedQuantity(naming.quantity) : null
    if (!naming?.picked || naming.busy || amount === null) return
    setNaming({ ...naming, busy: true, failed: false })
    try {
      await nameMaterial(api, naming.row, { itemId: naming.picked.id, itemColourId: naming.colourId || null, quantity: amount, uom: naming.uom as AskedRequest['uom'] }, newIdempotencyKey())
      setNaming(null)
      again()
    } catch {
      setNaming((current) => (current ? { ...current, busy: false, failed: true } : current))
    }
  }, [again, api, naming])

  // ---- no, not now ----
  const sendNo = useCallback(async () => {
    if (!no || no.busy) return
    const { target } = no
    const said = no.words.trim()
    setNo({ ...no, busy: true, failed: false })
    try {
      if (target.kind === 'ASKED') {
        await rejectAsked(api, { requests: [{ id: target.id, version: target.version }], reason: said }, newIdempotencyKey())
        setNotice({ tone: 'success', key: 'noWindow.doneAsked', params: { name: target.asker } })
      } else {
        const decided = await rejectPlanLines(api, [{ id: target.id, version: target.version }], no.reason as SetAsideReason, said || null)
        doneWithUndo({ message: t('noWindow.donePlan', { thing: target.name }), undo: async () => void (await reopen(api, decided.lines)), onAnswer: again })
      }
      setNo(null)
      again()
    } catch {
      setNo((current) => (current ? { ...current, busy: false, failed: true } : current))
    }
  }, [again, api, doneWithUndo, no, t])

  const count = useCallback(async () => {
    if (busy) return
    setBusy(true)
    setNotice(null)
    try {
      for (const id of plants.current) await countNow(api, id, newIdempotencyKey())
      setNotice({ tone: 'success', key: 'countDone' })
      again()
    } catch {
      setNotice({ tone: 'warning', key: 'countFailed' })
    } finally {
      setBusy(false)
    }
  }, [again, api, busy])

  const onAction = (action: ToBuyAction): void => {
    switch (action.type) {
      case 'find':
        return setQ(action.q)
      case 'tick':
        return setTicked((current) => (action.on ? [...new Set([...current, ...action.ids])] : current.filter((id) => !action.ids.includes(id))))
      case 'typed':
        return setTyped((current) => ({ ...current, [action.key]: action.text }))
      case 'order':
        return openOrder(action.rows)
      case 'supplier':
        setPick({ rows: action.rows, names: action.rows.map((row) => row.item.name), q: '', found: [], remember: true, mayRemember: rights.materials, addAt: session.permissions.includes('parties.manage') ? prefix : null, busy: false, failed: false })
        return void findFor('')
      case 'no':
        return setNo({ target: { kind: action.row.kind === 'ASKED' ? 'ASKED' : 'PLAN', id: action.row.refId, version: action.row.version, name: [action.row.item.name, action.row.colour?.name].filter(Boolean).join(', '), asker: action.row.asked?.requestedBy.name ?? '' }, reason: null, words: '', busy: false, failed: false })
      case 'noWords':
        return setNo({ target: { kind: 'ASKED', id: action.row.id, version: action.row.version, name: action.row.description ?? '', asker: action.row.requestedBy.name }, reason: null, words: '', busy: false, failed: false })
      case 'name':
        setNaming({ row: action.row, q: '', found: [], picked: null, colourId: '', quantity: asTyped(action.row.quantity, locale === 'it'), uom: action.row.uom, busy: false, failed: false })
        return void findThing('')
      case 'always':
        return always.open({ siteId: action.row.siteId, itemId: action.row.item.id, itemColourId: action.row.colour?.id ?? null })
      case 'ask':
        return ask.open(null)
      case 'new':
        return void order.openNew()
      case 'count':
        return void count()
      case 'retry':
        return again()
      case 'dismiss':
        return setNotice(null)
    }
  }

  const day = (value: string | null) => (value ? formatDate(dayAt(value), { locale }) : '–')
  return (
    <>
      <ToBuyView
        model={{
          prefix,
          permissions: session.permissions,
          rights,
          counts,
          rows,
          words,
          more,
          failed,
          today,
          q,
          ticked,
          typed,
          countedAt: countedAt(counted, session.sites),
          runTime,
          notCounted,
          late: {
            lines: late,
            all: allLate,
            maySend: rights.order,
            mayPromise: rights.promise,
            mayAsk: rights.tasks,
            onAskThem: (line) => chase.open({ orderId: line.order.id, number: line.order.number, supplier: line.supplier }),
            onAskBuyer: (line) => person.open({ act: 'BUY', companyId: line.companyId, siteId: line.siteId, words: t('late.wordsBuyer', { supplier: line.supplier, order: line.order.number, thing: line.thing, day: day(line.needed) }) }),
            onOurDay: (line) => router.push(`${prefix}/planning/promise?site=${line.siteId}&repromise=${line.waits[0]!.orderLineId}`),
            onAskSales: (line) => person.open({ act: 'SALES', companyId: line.companyId, siteId: line.siteId, words: t('late.wordsSales', { orders: line.waits.map((entry) => entry.number).join(', '), thing: line.thing, comes: day(line.comes), day: day(line.needed) }) }),
            onAll: () => setAllLate(true),
          },
          notice,
          busy,
        }}
        onAction={onAction}
      />
      {order.element}
      {always.element}
      {person.element}
      {ask.element}
      {chase.model ? (
        <WithMessages namespaces={['purchasing-orders-depth', 'buying']}>
          <ChaseDialog model={chase.model} status={null} can={{ send: rights.order }} actions={chase.actions} />
        </WithMessages>
      ) : null}
      {no ? <NoWindow model={no} onReason={(reason) => setNo({ ...no, reason, failed: false })} onWords={(said) => setNo({ ...no, words: said, failed: false })} onSend={() => void sendNo()} onClose={() => (no.busy ? undefined : setNo(null))} /> : null}
      {naming ? <NameMaterialWindow model={naming} prefix={prefix} onFind={(text) => void findThing(text)} onPick={(material) => void pickThing(material.id)} onChange={(next) => setNaming({ ...naming, ...next })} onSend={() => void saveName()} onClose={() => (naming.busy ? undefined : setNaming(null))} /> : null}
      {pick ? <SupplierWindow model={pick} onFind={(text) => void findFor(text)} onRemember={(remember) => setPick({ ...pick, remember })} onPick={(supplier) => void pickSupplier(supplier)} onClose={() => (pick.busy ? undefined : setPick(null))} /> : null}
    </>
  )
}
