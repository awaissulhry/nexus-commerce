'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useOfficeApi } from '../../../../lib/session/context'
import { placeHolds } from '../holds/api'
import { bulkProblem, holdable, HOLD_REFUSALS, type BulkHoldModel } from '../holds/model'
import { useCoalesced, useLive } from '../hooks'
import { atRisk as readAtRisk, openProblems, searchShipments, shipToday, type AtRisk, type ProblemList, type SearchPage, type ShipToday } from './api'
import { withoutField } from '../../../../list-frame/filters/model' // N33
import { gridOf, isSearch, type QueueDepthActions, type QueueDepthModel } from './model'
import { failed, LOADING, ready, writeWords, type DepthAbilities, type Read } from './shared/depth'

/** N33: a read and the filter bar's term it answers. */
interface Asked<V> {
  readonly term: string
  readonly read: Read<V>
}
const UNASKED: Asked<never> = { term: '', read: LOADING }
const answerOf = <V,>(asked: Asked<V>, term: string): Read<V> => (asked.term === term ? asked.read : LOADING)

/**
 * The shipments list in depth (SCR-590 / SCR-591), used by the W1 page: reads At risk (`GET /shipping/queue/at-risk`: the
 * sites the reader sees, their at-risk rows, the orders not planned), Ship today of the chosen site (`?site=`, else the first;
 * `GET /shipping/queue/today`), the open tracking problems (`GET /shipping/tracking-problems?open=true`: the Exceptions tile
 * and view) and, while a term is typed, the search (`GET /shipping/queue/search`, any status, 50 a page). Live: a shipment or
 * shipping event reads them again (coalesced). Hold N (the selection row) = ONE `POST /shipping/holds`.
 */
export function useShipmentsDepth({ rows, q, term, todayTerm, countsTerm, carrier, site, companySites, prefix, can, onSite, onCarrier, onOpen, onPlan, onExport }: {
  rows: string
  q: string
  /** N33: the filter bar; as a cut-off card's press asks it of Ship today (the cards and tiles count under it); without its state (the Exceptions tile). */
  term: string
  todayTerm: string
  countsTerm: string | undefined
  carrier: string | null
  /** The site whose day is read (`?site=`, else the first the bar asks). */
  site: string | null
  /** The current company's sites the person reaches (the session's): Ship today offers only those (none known: every site At risk read). */
  companySites: readonly string[]
  prefix: string
  can: DepthAbilities
  onSite: (siteId: string) => void
  onCarrier: (carrier: string | null) => void
  onOpen: (id: string) => void
  onPlan: (salesOrderId: string) => void
  onExport: QueueDepthActions['onExport']
}): { model: QueueDepthModel; actions: QueueDepthActions } {
  const api = useOfficeApi()
  // N33: each read with the term it answers, so a grid never shows the rows of the filter before.
  const [risk, setRisk] = useState<Asked<AtRisk>>(UNASKED)
  const [today, setToday] = useState<Asked<ShipToday>>(UNASKED)
  const [exceptions, setExceptions] = useState<Asked<ProblemList>>(UNASKED)
  const [search, setSearch] = useState<Read<SearchPage> | null>(null)
  const [hold, setHold] = useState<BulkHoldModel | null>(null)
  const holdRef = useRef(hold)
  holdRef.current = hold
  const holdKey = useRef<string | null>(null)
  const readId = useRef(0)
  const read = risk.read.state === 'ready' ? risk.read.value.sites : null
  const sites = read && companySites.length > 0 ? read.filter((entry) => companySites.includes(entry.siteId)) : read
  const siteId = site && sites?.some((entry) => entry.siteId === site) ? site : (sites?.[0]?.siteId ?? null)
  const searching = isSearch(q)
  const riskTerm = rows === 'atRisk' ? term : ''
  const problemsTerm = (rows === 'exceptions' ? term : countsTerm) ?? ''
  // The newest question of each read: an answer to an older one is not shown.
  const asked = useRef({ risk: 0, today: 0, problems: 0 })

  const loadToday = useCallback(
    async (id: string | null, quiet: boolean) => {
      if (!id) return
      const ask = ++asked.current.today
      // Another site's day: the cards go; only another filter: they stay, and the rows wait (rowsStale).
      if (!quiet) setToday((state) => (state.read.state === 'ready' && state.read.value.site.siteId === id ? state : UNASKED))
      try {
        const value = await shipToday(api, id, todayTerm)
        if (ask === asked.current.today) setToday({ term: todayTerm, read: ready(value) })
      } catch (error) {
        if (ask === asked.current.today) setToday((state) => (quiet && state.read.state === 'ready' && state.term === todayTerm ? state : { term: todayTerm, read: failed(error) }))
      }
    },
    [api, todayTerm],
  )

  const loadSearch = useCallback(
    async (cursor: string | null) => {
      if (!searching) return setSearch(null)
      const id = ++readId.current
      if (!cursor) setSearch(LOADING)
      try {
        const page = await searchShipments(api, { q: q.trim(), f: term, cursor })
        if (id !== readId.current) return
        setSearch((state) => (cursor && state?.state === 'ready' ? ready({ ...page, shipments: [...state.value.shipments, ...page.shipments.filter((row) => !state.value.shipments.some((seen) => seen.id === row.id))] }) : ready(page)))
      } catch (error) {
        if (id === readId.current) setSearch(failed(error))
      }
    },
    [api, q, term, searching],
  )

  const loadRisk = useCallback(
    (quiet = false) => {
      const ask = ++asked.current.risk
      readAtRisk(api, null, riskTerm)
        .then((value) => ask === asked.current.risk && setRisk({ term: riskTerm, read: ready(value) }))
        .catch((error: unknown) => ask === asked.current.risk && setRisk((state) => (quiet && state.read.state === 'ready' && state.term === riskTerm ? state : { term: riskTerm, read: failed(error) })))
    },
    [api, riskTerm],
  )

  const loadProblems = useCallback(
    (quiet = false) => {
      const ask = ++asked.current.problems
      openProblems(api, problemsTerm)
        .then((value) => ask === asked.current.problems && setExceptions({ term: problemsTerm, read: ready(value) }))
        .catch((error: unknown) => ask === asked.current.problems && setExceptions((state) => (quiet && state.read.state === 'ready' && state.term === problemsTerm ? state : { term: problemsTerm, read: failed(error) })))
    },
    [api, problemsTerm],
  )

  useEffect(() => loadRisk(), [loadRisk])
  useEffect(() => loadProblems(), [loadProblems])

  useEffect(() => {
    void loadToday(siteId, false)
  }, [loadToday, siteId])

  useEffect(() => {
    void loadSearch(null)
  }, [loadSearch])

  const reread = useCoalesced(() => {
    loadRisk(true)
    loadProblems(true)
    void loadToday(siteId, true)
    if (searching) void loadSearch(null)
  }, 900)
  useLive(
    (change) => {
      if (change.type.startsWith('shipment.') || change.type === 'shipping.cut_offs_saved' || change.type === 'shipping.carton_packed') reread()
    },
    () => reread(),
  )

  const actions = useMemo<QueueDepthActions>(
    () => ({
      onSite,
      onCarrier,
      onOpen,
      onPlan,
      onExport,
      onRetry: () => {
        loadRisk()
        loadProblems()
        void loadToday(siteId, false)
        if (searching) void loadSearch(null)
      },
      onSearchMore: () => {
        if (search?.state === 'ready' && search.value.nextCursor) void loadSearch(search.value.nextCursor)
      },
      onHold: (picked) => {
        holdKey.current = newIdempotencyKey()
        setHold({ picked: picked.map((row) => ({ id: row.id, number: row.number, status: row.status })), reason: null, text: '', busy: false, problem: null, outcome: null })
      },
      onHoldReason: (reason) => setHold((state) => (state ? { ...state, reason, problem: null } : state)),
      onHoldText: (text) => setHold((state) => (state ? { ...state, text, problem: null } : state)),
      onHoldClose: () => setHold((state) => (state?.busy ? state : null)),
      onHoldGo: () => {
        const state = holdRef.current
        if (!state || state.busy || state.outcome || bulkProblem(state) || !state.reason) return
        const text = state.text.trim()
        const shipmentIds = state.picked.filter((row) => holdable(row.status)).map((row) => row.id)
        setHold({ ...state, busy: true, problem: null })
        placeHolds(api, { shipmentIds, reason: state.reason, words: text === '' ? null : text }, holdKey.current ?? newIdempotencyKey())
          .then((outcome) => {
            holdKey.current = null
            setHold((current) => (current ? { ...current, busy: false, outcome } : current))
            reread()
          })
          .catch((error: unknown) => {
            const problem = writeWords(error, 'holds.refusal', HOLD_REFUSALS)
            setHold((current) => (current ? { ...current, busy: false, problem: { key: problem.key, params: problem.params } } : current))
          })
      },
    }),
    [api, loadRisk, loadProblems, loadToday, loadSearch, search, siteId, searching, reread, onSite, onCarrier, onOpen, onPlan, onExport],
  )

  const model: QueueDepthModel = {
    grid: gridOf(rows, q),
    sites,
    siteId,
    today: today.read,
    rowsStale: today.term !== todayTerm,
    cardsFiltered: withoutField(todayTerm, 'carrier') !== '',
    atRisk: answerOf(risk, riskTerm),
    exceptions: answerOf(exceptions, problemsTerm),
    search,
    searchMore: search?.state === 'ready' && search.value.nextCursor !== null,
    carrier,
    hold,
    mayHold: can.holdsManage,
    mayManage: can.manage,
    viewOrders: can.viewOrders,
    prefix,
  }
  return { model, actions }
}
