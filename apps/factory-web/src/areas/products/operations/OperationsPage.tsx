'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { WithMessages } from '../../../record-panels/i18n'
import { useLiveChanges } from '../../../record-panels/live'
import { downloadCsv, libraryCan, readProblem, writeProblem, type Notice } from '../library/model'
import { useSheetImport } from '../styles/import/sheet-import'
import { archiveOperation, countOperations, createOperation, listOperations, reactivateOperation } from './api'
import { bodyOf, emptyDraft, filtersOf, listQuery, OPERATION_TILES, operationsCsv, operationsHeld, searchOf, tileQuery, type OperationFilters, type OperationTile } from './model'
import { OperationsListView, type NewOperationModel, type OperationsListViewModel } from './view/OperationsListView'
// B-W2b-235: the tile "SMV changes waiting for approval" with its rows, and Propose SMV change from the SMV cell.
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { connectionsOf, smvCanOf } from './depth/model'
import { useOperationMinutes } from './depth/use-minutes'
import { useWaiting } from './depth/use-waiting'
import { pageDayOf } from '../../../lib/i18n/clock'
import { useUpdates } from '../../../shell/live/use-updates'

/**
 * `/w/<company>/products/operations` (SCR-049): the operation library the person may read (product.routing.view), the
 * tiles' counts (one count per saved view), live operation.* changes behind "N updates · Show", New operation
 * (`?new=1`, `c`: creates and opens the record), Archive N / Reactivate N one by one with their versions.
 */
export function OperationsPage() {
  return (
    <WithMessages namespaces={['library']}>
      <Container />
    </WithMessages>
  )
}

function Container() {
  const t = useT('library')
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const address = useMemo(() => filtersOf(params), [params])
  // N33: what the operations are read by, without the bar of the waiting SMV changes (`address.f2`): a pick there reads only its own list.
  const filters = useMemo(() => address, [address.view, address.q, address.kind, address.f])
  const can = useMemo(() => libraryCan(session.permissions), [session.permissions])
  const prefix = pathname.replace(/\/products\/operations\/?$/, '')
  const companyId = session.company?.id ?? null
  const [rows, setRows] = useState<OperationsListViewModel['rows']>({ items: null, more: false, count: null, problem: null })
  const [cursor, setCursor] = useState<string | null>(null)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [tiles, setTiles] = useState<OperationsListViewModel['tiles']>({})
  const [updates, setUpdates, news] = useUpdates()
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const [newOperation, setNewOperation] = useState<NewOperationModel | null>(null)
  const readSeq = useRef(0)
  const tilesSeq = useRef(0)
  const locale = useLocale()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const companies = useMemo(() => session.companies.map((company) => ({ id: company.id, name: company.name })), [session.companies])
  const importRights = useMemo(() => ({ view: held.has('imports.view'), run: held.has('imports.run') && held.has('files.upload'), apply: held.has('imports.apply'), people: false }), [held])
  // W2a: Import (importer product.operations, keyed by code): new operations and changed minutes, names, machines.
  const importHeld = !can.operationsManage ? 'held.noManage' : !importRights.run ? 'operations.import.held' : null

  // B-W2b-235: the SMV changes waiting (the tile always, its rows in its view) and Propose SMV change of one operation.
  const smvCan = useMemo(() => smvCanOf(session.permissions), [session.permissions])
  const connections = useMemo(() => connectionsOf(prefix, OFFICE_PAGES, session.permissions), [prefix, session.permissions])
  const [smvFor, setSmvFor] = useState<string | null>(null)
  const [smvNotice, setSmvNotice] = useState<Notice | null>(null)
  const reloadRef = useRef<() => void>(() => undefined)
  const waiting = useWaiting({ api, companyId, open: filters.view === 'smv', f: address.f2, enabled: smvCan.view, onApproved: () => reloadRef.current() })
  const smv = useOperationMinutes({ api, operationId: smvFor, enabled: smvFor !== null, userId: session.user.id, can: smvCan, connections })

  // gh-s4 (glitch hunt SW-4): without product.routing.view the list says "forbidden" at once and neither it nor the tiles are asked.
  const listHeld = operationsHeld(can)
  const load = useCallback(async () => {
    const mine = ++readSeq.current
    if (listHeld) {
      setRows({ items: null, more: false, count: null, problem: listHeld })
      return
    }
    setRows((current) => ({ ...current, items: null, problem: null }))
    try {
      const page = await listOperations(api, listQuery(filters, null))
      if (mine !== readSeq.current) return
      setRows({ items: page.operations, more: page.nextCursor !== null, count: page.count, problem: null })
      setCursor(page.nextCursor)
      setAsOf(new Date().toISOString())
      setUpdates(0)
    } catch (error) {
      if (mine === readSeq.current) setRows({ items: null, more: false, count: null, problem: readProblem(error) })
    }
  }, [api, filters, listHeld])

  const loadTiles = useCallback(() => {
    if (listHeld) return
    const mine = ++tilesSeq.current
    const put = (tile: OperationTile, count: number | null) => {
      if (mine === tilesSeq.current) setTiles((current) => ({ ...current, [tile]: count }))
    }
    for (const tile of OPERATION_TILES) {
      countOperations(api, tileQuery(filters, tile))
        .then((count) => put(tile, count))
        .catch(() => put(tile, null))
    }
  }, [api, listHeld, filters])

  useEffect(() => {
    void load()
  }, [load])
  reloadRef.current = () => {
    void load()
    loadTiles()
  }
  useEffect(() => {
    loadTiles()
  }, [loadTiles])

  const askedNew = params?.get('new') === '1'
  useEffect(() => {
    if (askedNew && can.operationsManage) openNew(true)
  }, [askedNew])

  useLiveChanges({
    onChange: (change) => {
      if (change.type.startsWith('operation.') || change.type === 'style.routing_changed') news(change)
    },
    // gh-s4 (glitch hunt ST-2): a resync (the 30 s fallback poll, a reconnect) means "read everything again" (shell/live/bus.ts), never "one
    // more update": counted, it said "N updates" every 30 s while nothing changed.
    onReconnect: () => {
      void load()
      loadTiles()
    },
  })

  const setFilters = (next: OperationFilters) => router.replace(`${pathname}${searchOf(next)}`, { scroll: false })

  const more = async () => {
    if (!cursor) return
    // N33: an answer for older filters never comes under the new ones.
    const mine = readSeq.current
    try {
      const page = await listOperations(api, listQuery(filters, cursor))
      if (mine !== readSeq.current) return
      setRows((current) => ({ items: [...(current.items ?? []), ...page.operations], more: page.nextCursor !== null, count: page.count, problem: null }))
      setCursor(page.nextCursor)
    } catch (error) {
      if (mine === readSeq.current) setNotice({ key: readProblem(error), tone: 'danger' })
    }
  }

  const exportCsv = (ids: string[]) => {
    const picked = (rows.items ?? []).filter((row) => ids.includes(row.id))
    const csv = operationsCsv(picked, {
      header: ['csv.code', 'csv.name', 'csv.department', 'csv.machine', 'csv.skill', 'csv.smv', 'csv.usedIn', 'csv.differing', 'csv.status'].map((key) => t(key)),
      kind: (kind) => t(`department.${kind}`),
      status: (status) => t(`status.${status}`),
    })
    downloadCsv(`operations-${pageDayOf(new Date())}.csv`, csv)
  }

  const statusMany = async (ids: string[], to: 'ARCHIVED' | 'ACTIVE', reason: string): Promise<boolean> => {
    setBusy(true)
    let done = 0
    try {
      for (const id of ids) {
        const row = (rows.items ?? []).find((entry) => entry.id === id)
        if (!row || row.status === to) continue
        await (to === 'ARCHIVED' ? archiveOperation(api, row, reason || undefined) : reactivateOperation(api, row))
        done++
      }
      setNotice({ key: to === 'ARCHIVED' ? 'operations.notice.archived' : 'operations.notice.reactivated', tone: 'success', params: { count: done } })
      return true
    } catch (error) {
      setNotice({ key: writeProblem(error).key, tone: 'danger' })
      return false
    } finally {
      setBusy(false)
      void load()
      loadTiles()
    }
  }

  function openNew(open: boolean) {
    if (!open) {
      setNewOperation(null)
      if (askedNew) router.replace(`${pathname}${searchOf(address)}`)
      return
    }
    setNewOperation({ draft: emptyDraft(companyId), companies: session.companies.map((company) => ({ id: company.id, name: company.name })), busy: false, problem: null, refused: [] })
  }

  const create = async () => {
    const model = newOperation
    if (!model) return
    setNewOperation({ ...model, busy: true, problem: null, refused: [] })
    try {
      const operation = await createOperation(api, bodyOf(model.draft))
      router.push(`${prefix}/products/operations/${operation.id}`)
    } catch (error) {
      const problem = writeProblem(error)
      setNewOperation((current) => (current ? { ...current, busy: false, problem: problem.key, refused: problem.paths } : current))
    }
  }

  const sheetImport = useSheetImport(api, {
    importerKey: 'product.operations',
    companyId: companyId ?? (companies.length === 1 ? companies[0]!.id : ''),
    companies,
    everyCompany: t('operations.import.everyCompany'),
    rights: importRights,
    locale,
    onApplied: () => {
      void load()
      loadTiles()
    },
  })

  const model: OperationsListViewModel = {
    prefix,
    can,
    filters: address,
    rows,
    tiles,
    asOf,
    updates,
    newOperation,
    busy,
    notice,
    importHeld,
    sheetImport: sheetImport.model,
    // B-W2b-235
    waiting: smvCan.view ? waiting.model : undefined,
    canPropose: smvCan.propose,
    smvChange: smvFor ? smv.model : null,
    smvNotice,
    userId: session.user.id,
  }
  return (
    <OperationsListView
      model={model}
      actions={{
        onFilters: setFilters,
        onRetry: () => void load(),
        onMore: () => void more(),
        onShowUpdates: () => {
          void load()
          loadTiles()
        },
        onOpen: (id) => router.push(`${prefix}/products/operations/${id}`),
        onExport: exportCsv,
        onStatusMany: statusMany,
        onNew: openNew,
        onDraft: (draft) => setNewOperation((current) => (current ? { ...current, draft, refused: [] } : current)),
        onCreate: () => void create(),
        onDismissNotice: () => setNotice(null),
        onImport: () => {
          if (!importHeld) sheetImport.open()
        },
        sheetImport: sheetImport.actions,
        // B-W2b-235
        waiting: { ...waiting.actions, onOpen: (href) => router.push(href) },
        onProposeSmv: (operationId) => {
          setSmvNotice(null)
          setSmvFor(operationId)
        },
        smvChange: {
          ...smv.actions,
          onPropose: async (draft) => {
            const code = smv.model.part.status === 'ready' ? smv.model.part.value.operation.code : ''
            const ok = (await smv.actions.onPropose?.(draft)) ?? false
            if (ok) {
              setSmvFor(null)
              setSmvNotice({ key: draft.replace ? 'notice.replaced' : 'notice.proposed', tone: 'success', params: { code } })
            }
            return ok
          },
        },
        onDismissSmvNotice: () => setSmvNotice(null),
      }}
    />
  )
}
