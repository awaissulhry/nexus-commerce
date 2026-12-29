'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useStateOf } from '../../../../lib/use-state-of'
import { useCoalesced, useLive } from '../../../_shared/buying/hooks'
import { listLocations } from '../../../_shared/stock/api'
import { phrase, readProblem, writeProblem, type Phrase } from '../../../_shared/stock/model'
import { completeKit, createPickLists, listPickLists, pickListSheets, reopenKit, stageKit, type CreateResult, type KitRecord, type PickRow, type PickSheet, type PickTiles } from '../api'
import { addressOf, addressText, createChoices, isPickingEvent, kitProblem, PICKING_BAR, pickingCan, printHref, stagingChoices, type PickingAddress } from '../model'
import { PickingMessages } from '../parts'
import type { CreateModel, Notice, PickingListModel, SiteChoice } from '../view-model'
import { PickingListView } from './view/PickingListView'
// B-W2b-320: Use a substitute (pk-sub) and the substitutes waiting for approval (pk-metrics W2b).
import { useSubstitute } from '../substitute/use-substitute'
import { useSubstitutes } from '../substitute/use-substitutes'
import { pageTimeZone } from '../../../../lib/i18n/clock'
import { useUpdates } from '../../../../shell/live/use-updates'

/**
 * `/w/<company>/warehouse/picking` (SCR-237): the saved row (`?view=`), the search (`?q=`) and the filter bar (N33: `?f=`, one
 * site as `?site=`) in the address, `?open=<work order>` the pick list dialog, `?new=1` Create pick lists; rows 50 a page with "Show more"; the
 * tiles; live issues, reservations, holds and purchase order changes behind "N updates · Show" (the tiles follow at once).
 * Print opens the paper of the selection (or of the rows shown, at most 20) in a new tab. B-W2b-15: the pick list's kit —
 * its place (the site's places, `GET /inventory/locations`), "Mark kit complete" and "Open again" (`/inventory/kits/…`),
 * each one write with the kit's version; the answer updates the sheet and the row at once.
 */
export function PickingPage() {
  return (
    <PickingMessages>
      <PickingContainer />
    </PickingMessages>
  )
}

const PAGE = 50

function PickingContainer() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const prefix = companyPrefix(session.company?.code ?? '')
  const can = useMemo(() => pickingCan(session.permissions), [session.permissions])
  const address = addressOf(params)
  const { view, q, siteId } = address
  const f = PICKING_BAR.term(address) // N33

  const [rows, setRows] = useState<PickingListModel['rows']>({ items: null, more: false, total: null, problem: null })
  const [cursor, setCursor] = useState<string | null>(null)
  const [tiles, setTiles] = useState<PickTiles | null>(null)
  const [sites, setSites] = useState<SiteChoice[]>([])
  const [asOf, setAsOf] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [notice, setNotice] = useState<Notice | null>(null)
  const readId = useRef(0)

  const go = useCallback((next: Partial<PickingAddress>) => router.replace(`${pathname}${addressText({ ...address, ...next })}`, { scroll: false }), [router, pathname, address])

  const load = useCallback(async () => {
    if (!can.view) return
    const id = ++readId.current
    try {
      const page = await listPickLists(api, { view, q, f, limit: PAGE })
      if (id !== readId.current) return
      setRows({ items: page.rows, more: page.nextCursor !== null, total: page.total, problem: null })
      setCursor(page.nextCursor)
      setTiles(page.tiles)
      setSites(page.sites)
      setAsOf(page.asOf)
      setUpdates(0)
    } catch (error) {
      if (id !== readId.current) return
      setRows({ items: null, more: false, total: null, problem: readProblem(error) })
      setTiles(null)
    }
  }, [api, can.view, view, q, f])

  useEffect(() => {
    setRows({ items: null, more: false, total: null, problem: null })
    void load()
  }, [load])

  const more = useCallback(async () => {
    if (!cursor) return
    const id = readId.current
    try {
      const page = await listPickLists(api, { view, q, f, cursor, limit: PAGE })
      if (id !== readId.current) return
      setRows((current) => ({ items: [...(current.items ?? []), ...page.rows.filter((row) => !current.items?.some((seen) => seen.workOrder.id === row.workOrder.id))], more: page.nextCursor !== null, total: page.total, problem: null }))
      setCursor(page.nextCursor)
    } catch (error) {
      setRows((current) => ({ ...current, more: false, problem: current.items ? null : readProblem(error) }))
    }
  }, [api, cursor, view, q, f])

  const refreshTiles = useCoalesced(() => {
    const id = readId.current
    listPickLists(api, { view: 'all', q, f, limit: 1 })
      .then((page) => id === readId.current && setTiles(page.tiles))
      .catch(() => undefined)
  }, 1500)

  // ---- the pick list dialog (`?open=`) ---------------------------------------------------------------------------------------
  const [sheet, setSheet] = useState<{ id: string; sheet: PickSheet | null; problem: string | null } | null>(null)
  const openId = address.open
  const readSheet = useCallback(
    (id: string) => {
      setSheet((current) => ({ id, sheet: current?.id === id ? current.sheet : null, problem: null }))
      pickListSheets(api, [id])
        .then((answer) => setSheet((current) => (current?.id === id ? { id, sheet: answer.sheets[0] ?? null, problem: answer.sheets[0] ? null : 'problem.gone' } : current)))
        .catch((error: unknown) => setSheet((current) => (current?.id === id ? { id, sheet: null, problem: readProblem(error) } : current)))
    },
    [api],
  )
  useEffect(() => {
    if (!can.view || !openId) {
      setSheet(null)
      return
    }
    readSheet(openId)
  }, [can.view, openId, readSheet])

  // ---- B-W2b-15: the kit of the open pick list (place, check, open again) -----------------------------------------------------
  const [places, setPlaces] = useState<{ siteId: string; items: ReturnType<typeof stagingChoices> | null; problem: string | null } | null>(null)
  const [kitBusy, setKitBusy] = useState(false)
  const [kitError, setKitError] = useState<Phrase | null>(null)
  const [reopen, setReopen] = useStateOf<{ reason: string } | null>([openId], null)
  const sheetSite = sheet?.sheet?.workOrder.siteId ?? null
  useEffect(() => setKitError(null), [openId])
  useEffect(() => {
    if (!can.places || !sheetSite || places?.siteId === sheetSite) return
    setPlaces({ siteId: sheetSite, items: null, problem: null })
    listLocations(api, { siteId: sheetSite })
      .then((answer) => setPlaces((current) => (current?.siteId === sheetSite ? { siteId: sheetSite, items: stagingChoices(answer.sites.find((site) => site.id === sheetSite)), problem: null } : current)))
      .catch((error: unknown) => setPlaces((current) => (current?.siteId === sheetSite ? { siteId: sheetSite, items: null, problem: readProblem(error) } : current)))
  }, [api, can.places, sheetSite, places?.siteId])

  /** A kit write answered: the sheet and the row show its place, check and version at once (the rest re-reads live). */
  const kitAnswered = useCallback((kit: KitRecord) => {
    const view = { status: kit.status, location: kit.location, checkedAt: kit.checkedAt, version: kit.version }
    setSheet((current) => (current?.sheet && current.id === kit.workOrderId ? { ...current, sheet: { ...current.sheet, kit: { ...current.sheet.kit, ...view } } } : current))
    setRows((current) => ({ ...current, items: current.items ? current.items.map((row) => (row.workOrder.id === kit.workOrderId ? { ...row, kit: view } : row)) : current.items }))
  }, [])
  const kitWrite = useCallback(
    async (write: (current: PickSheet) => Promise<KitRecord>) => {
      const current = sheet?.sheet
      if (!current || kitBusy) return
      setKitBusy(true)
      setKitError(null)
      try {
        kitAnswered(await write(current))
        setReopen(null)
        refreshTiles()
      } catch (error) {
        setKitError(kitProblem(error))
        readSheet(current.workOrder.id)
      } finally {
        setKitBusy(false)
      }
    },
    [openId, sheet, kitBusy, kitAnswered, refreshTiles, readSheet],
  )

  // B-W2b-320: the substitutes' tile and list (`?subs=1`, or `?substitution=<id>` from Home › Approvals), and the dialog.
  const focusSub = params?.get('substitution') ?? null
  const [subsOpen, setSubsOpen] = useState(params?.get('subs') === '1' || focusSub !== null)
  const subs = useSubstitutes(api, { siteId, can: { ask: can.kits, view: can.view }, open: subsOpen, focus: focusSub, onChanged: () => void load() })
  const substitute = useSubstitute(api, session.permissions, () => {
    subs.reread()
    if (openId) readSheet(openId)
    refreshTiles()
  })
  const live = useLive(
    (change) => {
      if (change.type === 'inventory.substitution_changed') subs.reread()
      if (!isPickingEvent(change.type)) return
      news(change)
      refreshTiles()
      if (openId) readSheet(openId)
    },
    () => {
      void load()
      subs.reread()
    },
    can.view,
  )

  // ---- Create pick lists (`?new=1`) ------------------------------------------------------------------------------------------
  const [create, setCreate] = useState<Omit<CreateModel, 'sites'> | null>(null)
  const creating = address.create && can.view
  const readChoices = useCallback(
    (site: string | null) => {
      setCreate((current) => (current ? { ...current, siteId: site, choices: { items: null, problem: null }, picked: [] } : current))
      listPickLists(api, { siteId: site, view: 'toCreate', limit: 200 })
        .then((page) => setCreate((current) => (current && current.siteId === site ? { ...current, choices: { items: createChoices(page.rows), problem: null } } : current)))
        .catch((error: unknown) => setCreate((current) => (current && current.siteId === site ? { ...current, choices: { items: null, problem: readProblem(error) } } : current)))
    },
    [api],
  )
  useEffect(() => {
    if (!creating) {
      setCreate(null)
      return
    }
    if (create) return
    setCreate({ siteId, choices: { items: null, problem: null }, picked: [], busy: false, results: null, problem: null })
    readChoices(siteId)
  }, [creating, create, siteId, readChoices])

  const confirmCreate = useCallback(async () => {
    if (!create || create.busy || create.picked.length === 0) return
    // In the order shown: by cut date (the work order cut first is served first); one call per site of the rows ticked.
    const order = (create.choices.items ?? []).filter((row: PickRow) => create.picked.includes(row.workOrder.id))
    const bySite = new Map<string, string[]>()
    for (const row of order) bySite.set(row.workOrder.siteId, [...(bySite.get(row.workOrder.siteId) ?? []), row.workOrder.id])
    setCreate({ ...create, busy: true, problem: null })
    const results: CreateResult[] = []
    try {
      for (const [site, ids] of bySite) results.push(...(await createPickLists(api, site, ids)).results)
      const created = results.filter((result) => result.outcome === 'CREATED').length
      setCreate((current) => (current ? { ...current, busy: false, results } : current))
      setNotice({ tone: created > 0 ? 'success' : 'warning', words: phrase('create.notice', { created, count: results.length }) })
      void load()
    } catch (error) {
      setCreate((current) => (current ? { ...current, busy: false, results: results.length > 0 ? results : null, problem: writeProblem(error) } : current))
      if (results.length > 0) void load()
    }
  }, [api, create, load])

  const print = useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return
      window.open(printHref(prefix, ids), '_blank', 'noopener')
    },
    [prefix],
  )

  const model: PickingListModel = {
    prefix,
    can,
    address,
    sites,
    rows,
    tiles,
    asOf,
    live,
    updates,
    timeZone: pageTimeZone(),
    sheet: sheet
      ? {
          id: sheet.id,
          ids: (rows.items ?? []).map((row) => row.workOrder.id),
          sheet: sheet.sheet,
          problem: sheet.problem,
          places: can.places ? (places && places.siteId === sheetSite ? { items: places.items, problem: places.problem } : { items: null, problem: null }) : null,
          kitBusy,
          kitProblem: kitError,
          reopen,
        }
      : null,
    create: create ? { ...create, sites } : null,
    notice,
    subCan: substitute.can,
    substitute: substitute.model,
    subs: { waiting: subs.waiting, open: subsOpen, model: subs.model },
  }

  return (
    <PickingListView
      model={model}
      actions={{
        onView: (next) => go({ view: next }),
        onSearch: (next) => go({ q: next }),
        onFilter: (term) => go(PICKING_BAR.change(address, term)), // N33
        onClear: () => go({ view: 'all', q: '', siteId: null, f: '' }),
        onMore: () => void more(),
        onRetry: () => void load(),
        onShowUpdates: () => void load(),
        onOpen: (id) => go({ open: id }),
        onRetrySheet: () => openId && readSheet(openId),
        onStageKit: (locationId) => void kitWrite((current) => stageKit(api, current.workOrder.id, current.kit.version, locationId)),
        onCompleteKit: () => void kitWrite((current) => completeKit(api, current.workOrder.id, current.kit.version)),
        onReopenKit: (reason) => setReopen(reason === null ? null : { reason }),
        onReopenReason: (reason) => setReopen({ reason }),
        onConfirmReopen: () => reopen?.reason.trim() && void kitWrite((current) => reopenKit(api, current.workOrder.id, current.kit.version, reopen.reason.trim())),
        onPrint: print,
        onCreate: () => go({ create: true, open: null }),
        onCloseCreate: () => go({ create: false }),
        onCreateSite: (site) => readChoices(site),
        onPick: (ids) => setCreate((current) => (current ? { ...current, picked: ids } : current)),
        onConfirmCreate: () => void confirmCreate(),
        onDismissNotice: () => setNotice(null),
        onSubstitute: substitute.open,
        substitute: substitute.actions,
        onSubs: setSubsOpen,
        subs: subs.actions,
      }}
    />
  )
}
