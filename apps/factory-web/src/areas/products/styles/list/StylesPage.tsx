'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { useLiveChanges } from '../../../../record-panels/live'
import { archiveStyle, countStyles, createStyle, listBrands, listScales, listStyles, startRevision, updateStyle } from '../api'
import { listTypes } from '../../settings/api'
import { abilitiesOf, grainsOf, stylesCsv, viewOf, viewQuery } from '../model'
import { readProblem, writeProblem } from '../problems'
import { CHIP_VIEWS, CODE_TRIES, codeFromName, codeTry, isFamily, isTypeId, whoQuery, type NewStyleDraft, type NewStyleModel, type StyleFilters, type StylesListViewModel, type TypeChip } from './list-model'
import { StylesListView } from './view/StylesListView'
// owb-pd4 (step 4.1): the picture column's looks.
import { useGalleryLooks } from '../gallery/use-gallery-looks'
// B-W2b-237 (SCR-343): the release column's completeness and Set season.
import { readGateSummaries } from '../record/overview/api'
import { depthProblem } from '../record/overview/model'
import { NO_GATE, unreadIds, type ListGate, type SeasonResult } from './depth/model'
// B-TH-251: "Add to project" on the selected styles.
import { useAddToProject } from '../../projects/add-to/use-add-to-project'

const PPE_CATEGORIES = ['NOT_PPE', 'CATEGORY_I', 'CATEGORY_II', 'CATEGORY_III']

/** The filters in the address (`?view=waiting&type=<product type id>&ppe=CATEGORY_II&brand=<customer>&q=…`), so a filtered list can be shared. */
function filtersOf(params: URLSearchParams | null): StyleFilters {
  const type = params?.get('type') ?? ''
  const ppe = params?.get('ppe') ?? ''
  // owb-pd4 (step 4.1): the family "Made for ⟨customer⟩" — a party id (the API checks it; another brand's answers nothing).
  const brand = (params?.get('brand') ?? '').trim().slice(0, 64)
  // owb-pd5 (step 5.0): our range or made for a customer (pd4s `family=`).
  const family = params?.get('family')
  return { view: viewOf(params?.get('view')), q: params?.get('q') ?? '', type: isTypeId(type) ? type : '', ppe: PPE_CATEGORIES.includes(ppe) ? ppe : '', brand, family: !brand && isFamily(family) ? family : '' }
}

function searchOf(filters: StyleFilters): string {
  const search = new URLSearchParams()
  if (filters.view !== 'open') search.set('view', filters.view)
  if (filters.type) search.set('type', filters.type)
  if (filters.ppe) search.set('ppe', filters.ppe)
  if (filters.brand) search.set('brand', filters.brand)
  else if (filters.family) search.set('family', filters.family)
  if (filters.q.trim()) search.set('q', filters.q.trim())
  const text = search.toString()
  return text ? `?${text}` : ''
}

/** owr-s4-f1: a new product starts on the factory's first own product type (none: a jacket, as before). */
function emptyDraft(companyId: string | null, type: TypeChip | undefined): NewStyleDraft {
  return {
    companyId,
    name: '',
    productType: type?.productType ?? 'JACKET',
    productTypeProfileId: type?.id ?? null,
    season: '',
    brandPartyId: null,
    range: { sizeScaleId: '', sizes: [], baseSize: null },
    ppe: { ppeCategory: 'CATEGORY_II', ppeStandard: null, ppeClass: null },
    mtmAllowed: false,
  }
}

/**
 * `/w/<company>/products/styles` (SCR-040): reads the styles the person may see (product.styles.view over companies;
 * the API filters), the tiles' counts (one count per saved filter, so each number is the list's total under it), and
 * keeps live changes behind "N updates · Show". A new product (`?new=1`, `c`): its name, type and who it is for; "Make the draft" makes
 * the style (its code made from the name) and its first revision (a draft) and opens it.
 */
export function StylesPage() {
  return (
    <WithMessages namespaces={['products']}>
      <StylesContainer />
    </WithMessages>
  )
}

function StylesContainer() {
  const t = useT('products')
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const filters = useMemo(() => filtersOf(params), [params])
  const prefix = pathname.replace(/\/products\/styles\/?$/, '')
  const can = useMemo(() => abilitiesOf(session.permissions), [session.permissions])
  const grains = useMemo(() => grainsOf(session.permissions), [session.permissions])
  const companyId = session.company?.id ?? null
  const [rows, setRows] = useState<StylesListViewModel['rows']>({ items: null, more: false, count: null, problem: null })
  // owb-pd4 (step 4.1): the pictures of the rows on screen (the list's picture column).
  const looks = useGalleryLooks(api, true, useMemo(() => (rows.items ?? []).map((row) => row.id), [rows.items]))
  const [cursor, setCursor] = useState<string | null>(null)
  const [tiles, setTiles] = useState<StylesListViewModel['tiles']>({})
  const [updates, setUpdates] = useState(0)
  const [notice, setNotice] = useState<StylesListViewModel['notice']>(null)
  const [busy, setBusy] = useState(false)
  const [newStyle, setNewStyle] = useState<NewStyleModel | null>(null)
  // owr-s4-f1 (finish row 1): the factory's own product types (ACTIVE), the type chips of the list and of "A new product".
  const [types, setTypes] = useState<readonly TypeChip[] | null>(null)
  useEffect(() => {
    const stop = new AbortController()
    listTypes(api, companyId, stop.signal)
      .then((all) => setTypes(all.filter((type) => type.status === 'ACTIVE').map((type) => ({ id: type.id, name: type.name, productType: type.productType }))))
      .catch(() => setTypes((current) => (stop.signal.aborted ? current : [])))
    return () => stop.abort()
  }, [api, companyId])
  const readSeq = useRef(0)
  // B-W2b-237: the gate summed up for the rows on screen (25 per call), read again when the rows are read again.
  const [gate, setGate] = useState<ListGate>(NO_GATE)
  const gateRef = useRef<ListGate>(NO_GATE)
  const [season, setSeason] = useState<{ result: SeasonResult | null }>({ result: null })
  const addToProject = useAddToProject('Style', false) // B-TH-251

  const query = useCallback(
    (from: StyleFilters, at: string | null) => ({ ...viewQuery(from.view), q: from.q, productTypeProfileId: from.type || undefined, ppeCategory: from.ppe || undefined, ...whoQuery(from), cursor: at }),
    [],
  )

  const load = useCallback(async () => {
    const mine = ++readSeq.current
    setRows((current) => ({ ...current, items: null, problem: null }))
    try {
      const page = await listStyles(api, query(filters, null))
      if (mine !== readSeq.current) return
      setRows({ items: page.styles, more: page.nextCursor !== null, count: page.count, problem: null })
      setCursor(page.nextCursor)
      setUpdates(0)
    } catch (error) {
      if (mine === readSeq.current) setRows({ items: null, more: false, count: null, problem: readProblem(error) })
    }
  }, [api, filters, query])

  const loadTiles = useCallback(() => {
    // owb-pd-lm1 (A1): every status chip carries its own count (Open too), read as the tiles were.
    for (const tile of CHIP_VIEWS) {
      setTiles((current) => ({ ...current, [tile]: current[tile] ?? null }))
      countStyles(api, viewQuery(tile))
        .then((count) => setTiles((current) => ({ ...current, [tile]: count })))
        .catch(() => setTiles((current) => ({ ...current, [tile]: null })))
    }
  }, [api])

  useEffect(() => {
    void load()
  }, [load])

  // B-W2b-237: a new read of the rows starts the column again; more rows read only the ones not summed up yet.
  useEffect(() => {
    if (rows.items === null) {
      gateRef.current = NO_GATE
      setGate(NO_GATE)
      return
    }
    const ids = unreadIds(rows.items, gateRef.current)
    if (ids.length === 0) return
    const controller = new AbortController()
    const loading: ListGate = { state: 'loading', byStyle: gateRef.current.byStyle }
    gateRef.current = loading
    setGate(loading)
    readGateSummaries(api, ids, controller.signal)
      .then((summaries) => {
        const next: ListGate = { state: 'ready', byStyle: { ...gateRef.current.byStyle, ...Object.fromEntries(summaries.map((row) => [row.styleId, row])) } }
        gateRef.current = next
        setGate(next)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const next: ListGate = { state: 'error', problem: depthProblem(error, 'read').key, byStyle: gateRef.current.byStyle }
        gateRef.current = next
        setGate(next)
      })
    return () => controller.abort()
  }, [api, rows.items])

  /** B-W2b-237: Set season — each style at its own version, one after another; the refused ones said by code. */
  const setSeasonMany = async (ids: string[], value: string | null): Promise<void> => {
    setBusy(true)
    const result: SeasonResult = { done: 0, refused: [] }
    for (const id of ids) {
      const row = (rows.items ?? []).find((entry) => entry.id === id)
      if (!row) continue
      try {
        await updateStyle(api, row, { season: value })
        result.done++
      } catch (error) {
        result.refused.push({ id: row.id, code: row.code, key: depthProblem(error, 'type').key })
      }
    }
    setSeason({ result })
    setBusy(false)
    void load()
  }
  useEffect(() => {
    loadTiles()
  }, [loadTiles])

  // `?new=1` (Today's New ▾, the `c` key from elsewhere) opens New style once.
  const askedNew = params?.get('new') === '1'
  useEffect(() => {
    if (askedNew && (can.manage || can.draftsEdit)) openNew(true) // owb-pd4: the designer makes a product too
    // Only when the address asks.
  }, [askedNew])

  useLiveChanges({
    onChange: (change) => {
      if (change.type.startsWith('style.')) setUpdates((count) => count + 1)
    },
    // gh-s4 (glitch hunt ST-2): a resync (the 30 s fallback poll, a reconnect) means "read everything again" (shell/live/bus.ts), never "one
    // more update": counted, it said "N updates" every 30 s while nothing changed.
    onReconnect: () => {
      void load()
      loadTiles()
    },
  })

  const setFilters = (next: StyleFilters) => router.replace(`${pathname}${searchOf(next)}`)

  const more = async () => {
    if (!cursor) return
    try {
      const page = await listStyles(api, query(filters, cursor))
      setRows((current) => ({ items: [...(current.items ?? []), ...page.styles], more: page.nextCursor !== null, count: page.count, problem: null }))
      setCursor(page.nextCursor)
    } catch (error) {
      setNotice({ key: readProblem(error), tone: 'danger' })
    }
  }

  const exportCsv = (ids: string[]) => {
    const picked = (rows.items ?? []).filter((row) => ids.includes(row.id))
    const csv = stylesCsv(picked, {
      header: [t('csv.code'), t('csv.name'), t('csv.type'), t('csv.season'), t('csv.brand'), t('csv.status'), t('csv.released'), t('csv.draft'), t('csv.sizes'), t('csv.base'), t('csv.colourways'), t('csv.skus'), t('csv.ppe'), t('csv.class')],
      status: (status) => t(`status.${status}`),
      type: (type) => t(`productType.${type}`),
      ppe: (category) => t(`ppe.short.${category}`),
    })
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `products-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const archiveMany = async (ids: string[], reason: string): Promise<boolean> => {
    setBusy(true)
    let done = 0
    try {
      for (const id of ids) {
        const row = (rows.items ?? []).find((entry) => entry.id === id)
        if (!row || row.status === 'ARCHIVED') continue
        await archiveStyle(api, row, reason || undefined)
        done++
      }
      setNotice({ key: 'notice.archivedMany', tone: 'success', params: { count: done } })
      return true
    } catch (error) {
      setNotice({ key: writeProblem(error).key, tone: 'danger', params: { count: done } })
      return false
    } finally {
      setBusy(false)
      void load()
      loadTiles()
    }
  }

  function openNew(open: boolean) {
    if (!open) {
      setNewStyle(null)
      if (askedNew) router.replace(`${pathname}${searchOf(filters)}`)
      return
    }
    setNewStyle({ draft: emptyDraft(companyId, types?.[0]), scales: null, brands: null, busy: false, problem: null, refused: [] })
    listScales(api, companyId)
      .then((scales) =>
        setNewStyle((current) =>
          current ? { ...current, scales, draft: current.draft.range.sizeScaleId || scales.length === 0 ? current.draft : { ...current.draft, range: { sizeScaleId: scales[0]!.id, sizes: [], baseSize: null } } } : current,
        ),
      )
      .catch((error: unknown) => setNewStyle((current) => (current ? { ...current, problem: readProblem(error) } : current)))
    if (can.brands)
      listBrands(api)
        .then((brands) => setNewStyle((current) => (current ? { ...current, brands } : current)))
        .catch(() => undefined)
  }

  const create = async () => {
    const model = newStyle
    if (!model) return
    const draft = model.draft
    setNewStyle({ ...model, busy: true, problem: null, refused: [] })
    // owb-pd-wf1 (walk O11): the window has no Code field — the code is made from the name; where another product holds it, the next
    // try ("-2" … "-9") is made, never a refusal about a code the person cannot see (Product facts › Change gives it another).
    const make = async (attempt: number): Promise<{ id: string }> => {
      try {
        return await createStyle(api, {
          companyId: draft.companyId,
          code: codeTry(codeFromName(draft.name), attempt),
          name: draft.name.trim(),
          productType: draft.productType,
          productTypeProfileId: draft.productTypeProfileId,
          season: draft.season.trim() || null,
          brandPartyId: draft.brandPartyId,
          sizeScaleId: draft.range.sizeScaleId,
          sizes: draft.range.sizes,
          baseSize: draft.range.baseSize,
          ppeCategory: draft.ppe.ppeCategory,
          ppeStandard: draft.ppe.ppeStandard,
          ppeClass: draft.ppe.ppeClass,
          mtmAllowed: draft.mtmAllowed,
        })
      } catch (error) {
        if (attempt < CODE_TRIES && writeProblem(error).key === 'problem.write.codeTaken') return make(attempt + 1)
        throw error
      }
    }
    try {
      const style = await make(1)
      // Revision 1, the draft its BOM, routing and label go into (design: "Create draft style → revision 1 (draft)").
      await startRevision(api, style.id).catch(() => undefined)
      router.push(`${prefix}/products/styles/${style.id}?tab=overview`)
    } catch (error) {
      const problem = writeProblem(error)
      setNewStyle((current) => (current ? { ...current, busy: false, problem: problem.key, refused: problem.paths } : current))
    }
  }

  const model: StylesListViewModel = {
    prefix,
    can,
    grains,
    looks,
    filters,
    types,
    rows,
    tiles,
    updates,
    newStyle,
    busy,
    notice,
    // B-W2b-237
    gate,
    season,
    // B-TH-251
    addToProject: { manage: addToProject.manage, offline: false, dialog: addToProject.model },
  }

  return (
    <StylesListView
      model={model}
      actions={{
        onFilters: setFilters,
        onRetry: () => void load(),
        onMore: () => void more(),
        onShowUpdates: () => {
          void load()
          loadTiles()
        },
        onOpen: (id) => router.push(`${prefix}/products/styles/${id}`),
        onExport: exportCsv,
        onArchiveMany: archiveMany,
        onNewStyle: openNew,
        onNewDraft: (draft) => setNewStyle((current) => (current ? { ...current, draft, refused: [] } : current)),
        onCreate: () => void create(),
        onDismissNotice: () => setNotice(null),
        // B-W2b-237
        onSetSeason: setSeasonMany,
        onSeasonClosed: () => setSeason({ result: null }),
        // B-TH-251
        onAddToProject: addToProject.open,
        addToProject: addToProject.actions,
      }}
    />
  )
}

