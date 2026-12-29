'use client'

import { usePresentationNavigationGuard } from '../Presentation/usePresentationNavigationGuard'

/**
 * DS-1 — Description Studio: the rebuilt eBay description-theme UI. One DS
 * Drawer (full height, min(1440px, 96vw)) replacing the tabbed modal with a
 * single always-visible surface:
 *
 *  - top context bar: a product chip set with a preview star and separate explicit
 *    push checkboxes (cap mirrors the push route), ONE market select (preview & push), Desktop/Mobile width toggle;
 *  - 3-pane body: theme rail (240px) | editor | always-mounted live preview
 *    with the status strip (the truth surface) docked under it;
 *  - collapsible push dock at the bottom (draft-copy escalation, verbatim
 *    per-listing results — PushResults).
 *
 * Contracts (DS-1): every fetch resolves to {data}|{error} and BOTH arms
 * render; one refetchAll(scope) drives real-time consistency; dirty state is
 * confirmed before every destructive path; open-reset fires only on the
 * false→true open transition. Built complete but wired into no page — DS-2
 * swaps the entry point.
 *
 * DS-5: seedProducts auto-discovers the whole flat file's eligible families
 * into the chip set on open (capped at MAX_PUSH_PRODUCTS with an honest amber
 * note), and 'Reload families' re-syncs on demand — never dropping chips
 * without a confirm.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Monitor, Plus, RefreshCw, Send, Smartphone, Star, Trash2, X } from 'lucide-react'
import { Drawer } from '@/design-system/components/Drawer'
import { Banner } from '@/design-system/components/Banner'
import { Disclosure } from '@/design-system/components/Disclosure'
import { Field } from '@/design-system/components/Field'
import { EmptyState } from '@/design-system/components/EmptyState'
import { Listbox } from '@/design-system/components/Listbox'
import { Button } from '@/design-system/primitives/Button'
import { Checkbox } from '@/design-system/primitives/Checkbox'
import { Input } from '@/design-system/primitives/Input'
import { Pill } from '@/design-system/primitives/Pill'
import { SegmentedControl } from '@/design-system/primitives/SegmentedControl'
import { Skeleton } from '@/design-system/primitives/Skeleton'
import { Textarea } from '@/design-system/primitives/Textarea'
import { getBackendUrl } from '@/lib/backend-url'
import { fetchJson } from './fetchJson'
import { ProductLookup } from './ProductLookup'
import { hasMismatch, PushResults, pushSummary } from './PushResults'
import { neverSent, StalenessPill } from './StalenessPill'
import { StatusStrip, type RenderStatus } from './StatusStrip'
import { EBAY_MARKETPLACES } from './markets'
import { useStudioConfirm } from './StudioConfirm'
import { noteIsFlagged, ThemeNote } from './ThemeNote'
import { THEME_TOKEN_INFO, THEME_TOKEN_NAME, THEME_TOKENS } from './tokens'
import { sayReason } from './words'
import styles from './description-studio.module.css'
import {
  MAX_PUSH_PRODUCTS,
  type PreviewProduct,
  type PreviewResponse,
  type PushResult,
  type StalenessEntry,
  type Theme,
  type ThemeUsage,
} from './types'

const DESKTOP_W = 920
const MOBILE_W = 375

export interface EbayDescriptionStudioProps {
  open: boolean
  accountId?: string
  aliasKey?: string
  allowPublish?: boolean
  /** Full workspace host; shares the editor and its preview with the drawer. */
  embedded?: boolean
  /** Lets a workspace protect scope changes while an explicit-save editor has pending work. */
  onPendingChange?: (pending: boolean) => void
  lockMarketplace?: boolean
  onClose: () => void
  marketplace: string
  /** DS-5 — auto-discovered families from the open flat file (grid row order,
   *  deduped by product id, isDescSyncEligible-gated by the caller). Seeds the
   *  whole chip set on open, capped at MAX_PUSH_PRODUCTS with an HONEST amber
   *  note — never silent truncation. */
  seedProducts?: Array<{ productId: string; sku: string }>
  /** A real product from the grid seeding the STAR within seedProducts (and
   *  the lone fallback chip when seedProducts is absent/empty). */
  sampleProductId?: string
  /** SKU label for that product, shown on the chip until the operator changes it. */
  sampleProductSku?: string
  /** Called after any create/update/delete/default change so the page can refresh its theme list. */
  onChanged?: () => void
  /** DS-1 — called after a push completes (DS-2 wires grid refreshes to it). */
  onPushed?: () => void
}

export function EbayDescriptionStudio({ open, accountId, aliasKey = '', allowPublish = true, embedded = false, lockMarketplace = false, onPendingChange, onClose, marketplace, seedProducts, sampleProductId, sampleProductSku, onChanged, onPushed }: EbayDescriptionStudioProps) {
  // DS-6 — every confirmation renders INSIDE this drawer (see StudioConfirm):
  // the app-wide confirm portals a z-50 Modal, which the z-61 drawer panel
  // covered, so discard / delete / reload / push gates were all invisible.
  const { confirm, overlay: confirmOverlay, isOpen: confirmOpen, cancel: cancelConfirm } = useStudioConfirm()

  // ── theme rail ──
  const [themes, setThemes] = useState<Theme[] | null>(null) // null = loading
  const [themesError, setThemesError] = useState<string | null>(null)
  // ── editor ──
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ name: string; notes: string; html: string; active: boolean }>({ name: '', notes: '', html: '', active: true })
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<{ currentVersion: number | null } | null>(null)
  // ── unified product chip set (preview AND push selection) ──
  const [products, setProducts] = useState<PreviewProduct[]>([])
  const [pushSelection, setPushSelection] = useState<Set<string>>(() => new Set())
  const pushProducts = useMemo(() => products.filter(p => pushSelection.has(p.id)), [products, pushSelection])
  const [starredId, setStarredId] = useState<string | null>(null)
  const [addFeedback, setAddFeedback] = useState<{ text: string; tone: 'info' | 'warn' } | null>(null)
  /** DS-5 — persistent honest-truncation note when seedProducts exceeds the cap. */
  const [seedCapNote, setSeedCapNote] = useState<string | null>(null)
  // ── market + preview width ──
  const [market, setMarket] = useState('IT')
  const [previewWidth, setPreviewWidth] = useState<'desktop' | 'mobile'>('desktop')
  // ── usage / staleness ──
  const [usage, setUsage] = useState<ThemeUsage | null>(null)
  const [usageError, setUsageError] = useState<string | null>(null)
  const [usageTick, setUsageTick] = useState(0)
  const [staleness, setStaleness] = useState<Record<string, StalenessEntry>>({})
  const [stalenessError, setStalenessError] = useState<string | null>(null)
  const [stalenessTick, setStalenessTick] = useState(0)
  // ── preview ──
  const [render, setRender] = useState<RenderStatus>({ phase: 'idle', warnings: [] })
  const [refreshTick, setRefreshTick] = useState(0)
  // ── push dock ──
  const [dockOpen, setDockOpen] = useState(false)
  const [pushBusy, setPushBusy] = useState(false)
  const [pushError, setPushError] = useState<string | null>(null)
  const [pushResult, setPushResult] = useState<{ res: PushResult; themeName: string; at: string } | null>(null)
  useEffect(() => { onPendingChange?.(dirty || busy || pushBusy) }, [onPendingChange, dirty, busy, pushBusy])
  useEffect(() => () => onPendingChange?.(false), [onPendingChange])

  const htmlRef = useRef<HTMLTextAreaElement>(null)
  const previewBoxRef = useRef<HTMLDivElement>(null)
  const pushOutcomeRef = useRef<HTMLDivElement>(null)
  const [previewBox, setPreviewBox] = useState({ w: 0, h: 0 })

  const selected = useMemo(() => themes?.find((t) => t.id === selectedId) ?? null, [themes, selectedId])
  const isNew = selectedId === null
  const previewProduct = useMemo(() => products.find((p) => p.id === starredId) ?? null, [products, starredId])
  const draftHtml = draft.html

  // Refs mirror selection/dirty so background refetches (focus, mutations)
  // never read stale closures when deciding whether to touch the editor.
  const selectedIdRef = useRef(selectedId)
  const dirtyRef = useRef(dirty)
  useEffect(() => { selectedIdRef.current = selectedId }, [selectedId])
  useEffect(() => { dirtyRef.current = dirty }, [dirty])

  // ── loaders — every arm renders somewhere (DS-1 contract) ──────────────────

  const applyThemeToEditor = (t: Theme) => {
    setDraft({ name: t.name, notes: t.notes ?? '', html: t.html, active: t.active })
    setDirty(false)
    setConflict(null)
  }

  const loadThemes = useCallback(async (keepSelection: boolean) => {
    const r = await fetchJson<{ themes: Theme[] }>(`${getBackendUrl()}/api/ebay/description-themes`)
    if (!r.ok) { if (!r.aborted) setThemesError(r.error); return }
    setThemesError(null)
    const list = r.data.themes
    setThemes(list)
    if (keepSelection) {
      const curId = selectedIdRef.current
      if (curId === null) {
        // A NEW-theme draft owns the editor — never steal it. (After a delete
        // the refs are cleared first, so the reselect below still runs.)
        if (dirtyRef.current) return
      } else {
        const cur = list.find((t) => t.id === curId)
        if (cur) {
          // Refresh the editor from the server copy ONLY when clean — a dirty
          // draft is never clobbered by a background refetch (409 owns that).
          if (!dirtyRef.current) applyThemeToEditor(cur)
          return
        }
        // fall through: the selected theme vanished (deleted elsewhere)
      }
    }
    const first = list.find((t) => t.isDefault) ?? list[0]
    if (first) {
      setSelectedId(first.id)
      selectedIdRef.current = first.id
      applyThemeToEditor(first)
    } else {
      setSelectedId(null)
    }
  }, [])

  // Usage — market-scoped, root-counted (DS-0). Failure = 'usage unavailable' chip.
  useEffect(() => {
    if (!open) return
    const ctrl = new AbortController()
    void (async () => {
      const r = await fetchJson<ThemeUsage>(
        `${getBackendUrl()}/api/ebay/description-themes/usage?marketplace=${encodeURIComponent(market)}&aliasKey=${encodeURIComponent(aliasKey)}${accountId ? `&accountId=${encodeURIComponent(accountId)}` : ''}${embedded && sampleProductId ? `&productId=${encodeURIComponent(sampleProductId)}` : ''}`,
        { signal: ctrl.signal },
      )
      if (!r.ok) { if (!r.aborted) { setUsage(null); setUsageError(r.error) } return }
      if (ctrl.signal.aborted) return
      setUsageError(null)
      setUsage(r.data)
    })()
    return () => ctrl.abort()
  }, [open, market, accountId, aliasKey, embedded, sampleProductId, usageTick])

  // Staleness — the whole chip set at once. Failure = gray "unknown" pill.
  useEffect(() => {
    if (!open) return
    const ids = [...new Set(products.map((p) => p.id))]
    if (ids.length === 0) { setStaleness({}); setStalenessError(null); return }
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      void (async () => {
        const r = await fetchJson<{ products: StalenessEntry[] }>(
          `${getBackendUrl()}/api/ebay/description-themes/staleness?productIds=${encodeURIComponent(ids.join(','))}&marketplace=${encodeURIComponent(market)}&aliasKey=${encodeURIComponent(aliasKey)}${accountId ? `&accountId=${encodeURIComponent(accountId)}` : ''}`,
          { signal: ctrl.signal },
        )
        if (!r.ok) { if (!r.aborted) setStalenessError(r.error); return }
        if (ctrl.signal.aborted) return
        setStalenessError(null)
        const next: Record<string, StalenessEntry> = {}
        for (const p of r.data.products) next[p.productId] = p
        setStaleness(next)
      })()
    }, 300)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [open, products, market, accountId, aliasKey, stalenessTick])

  // ── ONE real-time funnel: what changed decides what refreshes ──────────────
  //  mutation (save/delete/setDefault/push) → themes + usage + staleness + preview
  //  selection (chips/star/market)          → staleness (+ preview via its deps)
  //  typing                                 → preview only (draftHtml dep)
  //  window focus / visibility              → usage + staleness
  const refetchAll = useCallback((scope: 'mutation' | 'selection' | 'focus') => {
    if (scope === 'mutation') {
      void loadThemes(true)
      setUsageTick((n) => n + 1)
      setStalenessTick((n) => n + 1)
      setRefreshTick((n) => n + 1)
    } else if (scope === 'selection') {
      setStalenessTick((n) => n + 1)
      // preview follows via its own deps (previewProduct / market)
    } else {
      setUsageTick((n) => n + 1)
      setStalenessTick((n) => n + 1)
    }
  }, [loadThemes])

  useEffect(() => {
    if (!open) return
    const onFocus = () => refetchAll('focus')
    const onVis = () => { if (document.visibilityState === 'visible') refetchAll('focus') }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [open, refetchAll])

  // ── DS-5 — seed derivation: auto-discovered families → chips ───────────────
  // Dedupes defensively (the caller already dedupes), caps at the push limit
  // and reports the TRUE total so truncation is always announced. Falls back
  // to the single sampleProductId chip when no seedProducts arrive (old
  // callers / an empty sheet).
  const deriveSeed = useCallback((): { chips: PreviewProduct[]; total: number } => {
    const seen = new Set<string>()
    const all: PreviewProduct[] = []
    for (const p of seedProducts ?? []) {
      if (!p.productId || seen.has(p.productId)) continue
      seen.add(p.productId)
      all.push({ id: p.productId, sku: p.sku })
    }
    if (all.length === 0 && sampleProductId) {
      all.push({ id: sampleProductId, sku: sampleProductSku ?? 'This product' })
    }
    return { chips: all.slice(0, MAX_PUSH_PRODUCTS), total: all.length }
  }, [seedProducts, sampleProductId, sampleProductSku])

  /** Current seed snapshot — 'Reload families (N)' shows the TRUE family count. */
  const seedInfo = useMemo(() => deriveSeed(), [deriveSeed])

  const capNoteFor = (total: number): string | null =>
    total > MAX_PUSH_PRODUCTS
      ? `These are the first ${MAX_PUSH_PRODUCTS} of ${total} products. Take some out, then add the ones you want.`
      : null

  // Star seed: the grid's sampleProductId if it made the chip set, else chip #1.
  const starFor = (chips: PreviewProduct[], preferred?: string | null): string | null =>
    preferred && chips.some((p) => p.id === preferred)
      ? preferred
      : sampleProductId && chips.some((p) => p.id === sampleProductId)
        ? sampleProductId
        : chips[0]?.id ?? null

  // ── open-reset — keyed ONLY on the false→true transition ───────────────────
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open && !wasOpen.current) {
      setActionError(null); setConflict(null)
      setMarket(EBAY_MARKETPLACES.includes(marketplace) ? marketplace : 'IT')
      // DS-5 — the WHOLE flat file's eligible families seed the chip set.
      const { chips, total } = deriveSeed()
      setProducts(chips)
      setPushSelection(new Set())
      setStarredId(starFor(chips))
      setSeedCapNote(capNoteFor(total))
      setAddFeedback(null)
      setDockOpen(false); setPushResult(null); setPushError(null)
      setRender({ phase: 'idle', warnings: [] })
      setThemes(null); setThemesError(null)
      setUsage(null); setUsageError(null)
      setStaleness({}); setStalenessError(null)
      setSelectedId(null); selectedIdRef.current = null
      setDirty(false); dirtyRef.current = false
      void loadThemes(false)
    }
    wasOpen.current = open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, marketplace, deriveSeed, loadThemes])

  // ── DS-5 — 'Reload families' re-syncs chips from seedProducts (same cap
  // rule). Chips the reload would drop — manually-added ones, or seeded ones
  // beyond the cap — are NEVER wiped silently: a confirm lists them first. ────
  const reloadFamilies = useCallback(async () => {
    const { chips, total } = deriveSeed()
    const nextIds = new Set(chips.map((c) => c.id))
    const dropped = products.filter((p) => !nextIds.has(p.id))
    if (dropped.length > 0) {
      const shown = dropped.slice(0, 6).map((p) => p.sku).join(', ')
        + (dropped.length > 6 ? ` … and ${dropped.length - 6} more` : '')
      const ok = await confirm({
        title: 'Take the products of the file again?',
        body: `The list becomes the ${Math.min(total, MAX_PUSH_PRODUCTS)} products of the file. ${dropped.length === 1 ? 'This one goes' : `These ${dropped.length} go`} from the list: ${shown}.`,
        confirmLabel: 'Take the products of the file',
        tone: 'warning',
        testId: 'studio-confirm-reload',
      })
      if (!ok) return
    }
    setProducts(chips)
    setStarredId((cur) => starFor(chips, cur))
    setSeedCapNote(capNoteFor(total))
    setAddFeedback(null)
    refetchAll('selection')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deriveSeed, products, confirm, sampleProductId, refetchAll])

  // ── dirty guard — confirmed before EVERY destructive path ──────────────────
  const guardDirty = useCallback(async (): Promise<boolean> => {
    if (!dirty) return true
    return confirm({
      title: 'Throw away your changes?',
      body: `${draft.name || 'The new theme'} has changes that are not saved. The saved version stays as it is.`,
      confirmLabel: 'Throw away',
      cancelLabel: 'Keep editing',
      tone: 'warning',
      testId: 'studio-confirm-discard',
    })
  }, [dirty, draft.name, confirm])
  usePresentationNavigationGuard(open && (dirty || busy || pushBusy), async () => !busy && !pushBusy && await guardDirty())

  // Esc, backdrop and the drawer's × all land here (Drawer calls onClose).
  const requestClose = useCallback(() => {
    // A pending in-drawer confirmation owns the panel: Esc/backdrop cancels
    // THAT, never the whole Studio out from under it.
    if (confirmOpen) { cancelConfirm(); return }
    if (busy || pushBusy) return
    void (async () => {
      if (await guardDirty()) onClose()
    })()
  }, [confirmOpen, cancelConfirm, busy, pushBusy, guardDirty, onClose])

  const selectTheme = async (t: Theme) => {
    if (t.id === selectedId) return
    if (!(await guardDirty())) return
    setSelectedId(t.id)
    applyThemeToEditor(t)
    setActionError(null)
  }

  const startNew = async (from?: Theme) => {
    if (!(await guardDirty())) return
    setSelectedId(null)
    setDraft({
      name: from ? `${from.name} copy` : '',
      notes: from?.notes ?? '',
      html: from?.html ?? '<div style="font-family:Arial,sans-serif;">\n  <h1>{{title}}</h1>\n  {{body}}\n  {{gallery}}\n  {{specs_table}}\n  {{policies}}\n</div>',
      active: true,
    })
    setDirty(true)
    setConflict(null)
    setActionError(null)
  }

  // ── mutations — every error renders as a Banner near the action ────────────

  const save = useCallback(async () => {
    if (busy) return
    if (!draft.name.trim() || !draft.html.trim()) { setActionError('Give the theme a name and some HTML first.'); return }
    setBusy(true); setActionError(null); setConflict(null)
    const r = isNew
      ? await fetchJson<{ theme: Theme }>(`${getBackendUrl()}/api/ebay/description-themes`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: draft.name, html: draft.html, notes: draft.notes || undefined }),
        })
      : await fetchJson<{ theme: Theme }>(`${getBackendUrl()}/api/ebay/description-themes/${selectedId}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          // DS-0 optimistic concurrency: a stale editor loses LOUDLY (409).
          body: JSON.stringify({ name: draft.name, html: draft.html, notes: draft.notes, active: draft.active, expectedVersion: selected?.version }),
        })
    setBusy(false)
    if (!r.ok) {
      if (r.aborted) return
      if (r.status === 409 && !isNew) {
        const cv = (r.body as { currentVersion?: number } | null)?.currentVersion
        setConflict({ currentVersion: typeof cv === 'number' ? cv : null })
      } else {
        setActionError(`The theme was not saved. ${r.error}`)
      }
      return
    }
    if (r.data.theme?.id) { setSelectedId(r.data.theme.id); selectedIdRef.current = r.data.theme.id }
    setDirty(false); dirtyRef.current = false
    refetchAll('mutation')
    onChanged?.()
  }, [busy, draft, isNew, selectedId, selected?.version, refetchAll, onChanged])

  // The 409 Banner's action: replace the draft with the other session's saved
  // version (the label says it discards the local draft — that IS the action).
  const reloadTheme = useCallback(async () => {
    const r = await fetchJson<{ themes: Theme[] }>(`${getBackendUrl()}/api/ebay/description-themes`)
    if (!r.ok) { setActionError(`The theme could not be read again. ${r.error}`); return }
    setThemesError(null)
    setThemes(r.data.themes)
    const fresh = r.data.themes.find((t) => t.id === selectedIdRef.current)
    if (fresh) applyThemeToEditor(fresh)
    else setActionError('This theme is not there any more: somebody deleted it.')
    setConflict(null)
  }, [])

  const setDefault = async (t: Theme) => {
    setBusy(true); setActionError(null)
    const r = await fetchJson<{ ok: boolean }>(`${getBackendUrl()}/api/ebay/description-themes/${t.isDefault ? 'none' : t.id}/default`, { method: 'POST' })
    setBusy(false)
    if (!r.ok) { setActionError(`The standard theme was not changed. ${r.error}`); return }
    refetchAll('mutation')
    onChanged?.()
  }

  const remove = async (t: Theme) => {
    const assigned = usage?.byThemeId[t.id] ?? 0
    const ok = await confirm({
      title: `Delete ${t.name}?`,
      body: (
        <>
          <p>Listings with this theme use the standard theme the next time they are sent. The descriptions that are on eBay now do not change.</p>
          {assigned > 0 && <p><strong>{assigned} {assigned === 1 ? 'product has' : 'products have'} this theme on {market}.</strong></p>}
          <p><strong>This cannot be undone.</strong></p>
        </>
      ),
      confirmLabel: 'Delete the theme',
      tone: 'danger',
      testId: 'studio-confirm-delete',
    })
    if (!ok) return
    setBusy(true); setActionError(null)
    const r = await fetchJson<{ ok: boolean }>(`${getBackendUrl()}/api/ebay/description-themes/${t.id}`, { method: 'DELETE' })
    setBusy(false)
    if (!r.ok) { setActionError(`The theme was not deleted. ${r.error}`); return }
    // Clear the refs BEFORE the refetch so loadThemes reselects the default.
    setSelectedId(null); selectedIdRef.current = null
    setDirty(false); dirtyRef.current = false
    refetchAll('mutation')
    onChanged?.()
  }

  // ── Cmd/Ctrl+S saves (while open) ──────────────────────────────────────────
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        // A pending confirmation owns the panel — never save behind it.
        if (dirty && !busy && !pushBusy && !confirmOpen) void save()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, dirty, busy, pushBusy, confirmOpen, save])

  // ── unified chip set — add / remove / star (never a silent no-op) ──────────
  const addProduct = useCallback((p: PreviewProduct) => {
    if (products.some((x) => x.id === p.id)) {
      setAddFeedback({ text: `${p.sku} is already in the list.`, tone: 'info' })
      return
    }
    if (products.length >= MAX_PUSH_PRODUCTS) {
      setAddFeedback({ text: `The list holds ${MAX_PUSH_PRODUCTS} products. Take one out first.`, tone: 'warn' })
      return
    }
    setProducts([...products, p])
    if (starredId === null) setStarredId(p.id)
    setAddFeedback({ text: `${p.sku} was added.`, tone: 'info' })
    refetchAll('selection')
  }, [products, starredId, refetchAll])

  const removeProduct = (id: string) => {
    const remaining = products.filter((p) => p.id !== id)
    setProducts(remaining)
    if (starredId === id) setStarredId(remaining[0]?.id ?? null)
    setAddFeedback(null)
    refetchAll('selection')
  }

  const starProduct = (id: string) => {
    if (id === starredId) return
    setStarredId(id)
    refetchAll('selection')
  }

  const skuById = useMemo(() => {
    const map: Record<string, string> = {}
    for (const p of products) map[p.id] = p.sku
    return map
  }, [products])

  // ── live preview — debounced render, aborting stale requests. Gated ONLY on
  // [open, previewProduct, market, draftHtml, refreshTick, accountId, aliasKey] — NO tab gate; the
  // pane is always mounted. A failure keeps the last GOOD frame (dimmed). ────
  useEffect(() => {
    if (!open) return
    if (!previewProduct?.id || !draftHtml.trim()) {
      setRender({ phase: 'idle', warnings: [] })
      return
    }
    const ctrl = new AbortController()
    const t = setTimeout(async () => {
      setRender((prev) => ({ ...prev, phase: 'rendering' }))
      const r = await fetchJson<PreviewResponse>(`${getBackendUrl()}/api/ebay/description-preview`, {
        // `mode` is deliberately NOT sent: the endpoint derives it from the
        // family exactly as the push service does (children → 'group', else
        // 'single'). Hardcoding 'group' made the preview of a standalone
        // product render gallery sections the push would never send.
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: previewProduct.id, marketplace: market, themeHtml: draftHtml, accountId, aliasKey }),
        signal: ctrl.signal,
      })
      if (!r.ok) {
        if (r.aborted) return
        // Keep prev.html — the stale frame stays visible but DIMMED, never blank.
        setRender((prev) => ({ ...prev, phase: 'failed', errorStatus: r.status, errorBody: r.error }))
        return
      }
      setRender({
        phase: 'ok',
        html: r.data.html,
        renderedAt: new Date().toLocaleTimeString('en-GB'),
        themed: r.data.themed,
        themeName: r.data.themeName,
        themeVersion: r.data.themeVersion,
        warnings: r.data.warnings ?? [],
      })
    }, 500)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [open, previewProduct, market, draftHtml, refreshTick, accountId, aliasKey])

  // Measure the preview pane so the 920px desktop frame scales to fit (same
  // math as the modal, no tab gate — the pane exists whenever the drawer does).
  useEffect(() => {
    if (!open) return
    const el = previewBoxRef.current
    if (!el) return
    const measure = () => setPreviewBox({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [open])

  // Sandboxed document: sandbox="" blocks scripts/navigation and the srcDoc
  // wrapper keeps theme CSS inside the frame instead of leaking into the app.
  const srcDoc = useMemo(() => {
    if (!render.html) return ''
    return `<!doctype html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><style>html,body{margin:0;padding:0;background:#ffffff;}body{padding:12px;font-family:Arial,Helvetica,sans-serif;color:#111827;}img{max-width:100%;}</style></head><body>${render.html}</body></html>`
  }, [render.html])

  /** Where the caret must land once React has committed an inserted token. */
  const pendingCaretRef = useRef<number | null>(null)

  // The caret is restored in an EFFECT, not a rAF: the textarea is controlled,
  // so React re-assigns `.value` on commit and that moves the caret. A rAF can
  // fire before that commit, in which case the restore is overwritten and the
  // next insert reads a caret of 0 — tokens then pile up at the start of the
  // theme instead of landing where the operator clicked.
  useEffect(() => {
    const pos = pendingCaretRef.current
    if (pos == null) return
    pendingCaretRef.current = null
    const el = htmlRef.current
    if (!el) return
    el.focus()
    el.selectionStart = el.selectionEnd = pos
  }, [draft.html])

  const insertToken = (token: string) => {
    const el = htmlRef.current
    if (!el) return
    const start = el.selectionStart ?? draft.html.length
    const end = el.selectionEnd ?? start
    pendingCaretRef.current = start + token.length
    setDraft((d) => ({ ...d, html: d.html.slice(0, start) + token + d.html.slice(end) }))
    setDirty(true)
  }

  const frameW = previewWidth === 'desktop' ? DESKTOP_W : MOBILE_W
  const frameScale = previewBox.w > 24 ? Math.min(1, (previewBox.w - 24) / frameW) : 1
  const frameH = Math.max(360, previewBox.h - 24)

  // ── send — the SAVED theme only, behind a question ─────────────────────────
  const pushDraftCopy = noteIsFlagged(selected?.notes)
  const pushBlockReason = isNew
    ? 'Save the theme first. A send takes the saved theme.'
    : dirty
      ? 'Save or throw away your changes first. A send takes the saved theme.'
      : selected && !selected.active
        ? 'This theme is switched off. Switch it on and save it first.'
        : pushProducts.length === 0
          ? 'Tick at least one product in the list above.'
          : null

  /** Staleness across the whole chip set — drives the dock pill AND the
   *  "already in sync" line in the confirmation. */
  const staleSummary = useMemo(() => {
    const entries = pushProducts.map((p) => staleness[p.id]).filter((e): e is StalenessEntry => !!e)
    return { total: entries.length, stale: entries.filter((e) => e.stale).length }
  }, [pushProducts, staleness])

  const runPush = async () => {
    if (!allowPublish || !selected || dirty || pushProducts.length === 0 || pushBusy) return
    const families = `${pushProducts.length} ${pushProducts.length === 1 ? 'product' : 'products'}`
    const ok = await confirm({
      title: `Change the descriptions buyers see on eBay ${market}?`,
      tone: 'danger',
      testId: 'studio-confirm-push',
      confirmLabel: pushDraftCopy ? 'Send the unchecked text to eBay' : 'Change the descriptions',
      cancelLabel: 'Cancel, send nothing',
      acknowledge: pushDraftCopy ? 'I read the warning. Buyers may see this text.' : undefined,
      body: (
        <>
          <p><strong>Every listing on eBay</strong> of {families === '1 product' ? 'this product' : `these ${families}`} gets the theme {selected.name} (version {selected.version}) around its own text:</p>
          <ul className={styles.confirmList}>
            {pushProducts.map((p) => <li key={p.id}>{p.sku}{p.hasEbayListing === false && ' (not on eBay yet: nothing is sent)'}</li>)}
          </ul>
          <p>Only the description changes. The price, the stock, the title and the variants stay. Nexus reads each listing back and shows the result here.</p>
          {staleSummary.total > 0 && staleSummary.stale === 0 && <p>eBay already has the newest description of {staleSummary.total === 1 ? 'this product' : 'these products'}. A second send is safe, but not needed.</p>}
          {pushDraftCopy && <Banner tone="warning" title="Nobody signed off this text yet"><ThemeNote notes={selected.notes} /></Banner>}
        </>
      ),
    })
    if (!ok) return
    setPushBusy(true)
    setPushError(null)
    setPushResult(null)
    const r = await fetchJson<PushResult>(`${getBackendUrl()}/api/ebay/description-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productIds: pushProducts.map((p) => p.id), marketplace: market, themeId: selected.id }),
    })
    setPushBusy(false)
    if (!r.ok || !Array.isArray(r.data?.listings)) {
      setPushError(r.ok ? 'The server did not say what happened to the listings. Look at the listings on eBay before you send again.' : r.error)
      return
    }
    // DS-4 — full date + time: push results persist until the drawer closes,
    // so a bare time ("14:03") loses its meaning across day boundaries.
    setPushResult({ res: r.data, themeName: selected.name, at: new Date().toLocaleString('en-GB') })
    refetchAll('mutation') // theme assignments + staleness stamps changed server-side
    onChanged?.()
    onPushed?.()
  }

  // A finished push reports per ItemID inside a scrolling dock — bring the
  // outcome into view so nobody reads "Pushing…" turning back into a button
  // and assumes silence meant success.
  useEffect(() => {
    if (!pushResult && !pushError) return
    const t = setTimeout(() => pushOutcomeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60)
    return () => clearTimeout(t)
  }, [pushResult, pushError])

  /** The state of the send on the closed section: the last result first, else how old the texts on eBay are. */
  const dockPill = useMemo(() => {
    if (pushResult) {
      const { listings, products: sent } = pushResult.res
      const bad = listings.filter((l) => l.outcome === 'failed' || hasMismatch(l)).length + sent.filter((p) => p.error).length
      const waiting = listings.filter((l) => l.outcome === 'inventory-managed' || l.outcome === 'skipped-empty-body').length
      return { tone: bad ? 'danger' as const : waiting || !listings.length ? 'warning' as const : 'success' as const, label: pushSummary(listings) }
    }
    if (pushProducts.length === 0) return null
    if (stalenessError) return { tone: 'neutral' as const, label: 'Not known if eBay has the newest text' }
    if (staleSummary.total === 0) return null
    return staleSummary.stale > 0
      ? { tone: 'warning' as const, label: `${staleSummary.stale} of ${staleSummary.total} not the newest on eBay` }
      : { tone: 'success' as const, label: 'eBay has the newest' }
  }, [pushResult, pushProducts.length, staleSummary, stalenessError])

  if (!open) return null
  const workingReason = busy ? 'Saving. Wait a moment.' : pushBusy ? 'Nexus is sending to eBay. Wait for the result.' : confirmOpen ? 'Answer the question first.' : null
  const edit = (patch: Partial<typeof draft>) => { setDraft((d) => ({ ...d, ...patch })); setDirty(true) }

  const themeRail = (
    <section className={styles.library} aria-label="Themes">
      <Button size="sm" block onClick={() => void startNew()}><Plus size={14} aria-hidden /> New theme</Button>
      <div className={styles.themes}>
        {themesError ? (
          <Banner tone="danger" title="The themes could not be read" action={<Button size="sm" onClick={() => { setThemesError(null); setThemes(null); void loadThemes(true) }}>Try again</Button>}>{themesError}</Banner>
        ) : themes === null ? (
          <div className={styles.loading} role="status" aria-label="Reading the themes">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} height={40} />)}</div>
        ) : themes.length === 0 ? (
          <EmptyState title="No themes yet" description="Press New theme to make the first one." />
        ) : themes.map((t) => {
          const assigned = usage?.byThemeId[t.id] ?? 0
          return (
            <Button key={t.id} variant="quiet" block wrap className={styles.theme} aria-current={selectedId === t.id || undefined} onClick={() => void selectTheme(t)}>
              <span className={styles.themeName}>{t.name}</span>
              <span className={styles.themeMeta}>
                {t.isDefault && <Pill tone="success">Standard</Pill>}
                {!t.active && <Pill tone="warning">Off</Pill>}
                {noteIsFlagged(t.notes) && <Pill tone="warning">Text not checked</Pill>}
                <span className={styles.muted}>
                  {[t.builtIn ? 'Made by Nexus' : null, usage ? `${assigned} ${assigned === 1 ? 'product' : 'products'}${t.isDefault && usage.default > 0 ? ` and ${usage.default} without a choice` : ''}` : null].filter(Boolean).join(' · ')}
                </span>
              </span>
            </Button>
          )
        })}
      </div>
      <p className={styles.muted}>
        {usageError ? 'Nexus could not read which products use a theme.'
          : usage ? `${market}: ${usage.total} ${usage.total === 1 ? 'product' : 'products'} · ${usage.default} without a choice · ${usage.raw} with no theme` : ''}
      </p>
    </section>
  )

  const editor = (
    <section className={styles.editor} aria-label="The theme">
      <div className={styles.editorHead}>
        <Input value={draft.name} placeholder="Name of the theme" aria-label="Name of the theme" fieldClassName={styles.grow} onChange={(e) => edit({ name: e.target.value })} />
        {selected && <>
          <Button size="sm" onClick={() => void startNew(selected)}><Copy size={14} aria-hidden /> Copy</Button>
          <Button size="sm" aria-pressed={selected.isDefault} active={selected.isDefault} heldReason={workingReason} onClick={() => void setDefault(selected)}
            title={selected.isDefault ? 'Press to have no standard theme' : 'Listings without a choice of their own use the standard theme'}>
            <Star size={14} aria-hidden /> {selected.isDefault ? 'Standard theme' : 'Make it the standard'}
          </Button>
          {!selected.builtIn && <Button size="sm" tone="danger" heldReason={workingReason} onClick={() => void remove(selected)}><Trash2 size={14} aria-hidden /> Delete</Button>}
          <Checkbox checked={draft.active} label="On" title="A theme that is off is not used: its listings use the standard theme" onChange={(e) => edit({ active: e.target.checked })} />
        </>}
      </div>
      {actionError && <Banner tone="danger" title="That did not work" onDismiss={() => setActionError(null)}>{actionError}</Banner>}
      {conflict && (
        <Banner tone="danger" title={`Somebody changed this theme${conflict.currentVersion != null ? ` (version ${conflict.currentVersion})` : ''}`}
          action={<Button size="sm" onClick={() => void reloadTheme()}>Show the newest version</Button>}>
          Nothing was saved. Your text is still here. Copy it first if you want to keep it: the newest version takes its place.
        </Banner>
      )}
      <Field label="Note">
        <Textarea value={draft.notes} rows={2} honourRows spellCheck={false} placeholder="For your team. Put ⚠ before a text that somebody must check." onChange={(e) => edit({ notes: e.target.value })} />
      </Field>
      {noteIsFlagged(draft.notes) && <Banner tone="warning" title="Somebody must check the text of this theme before listings use it"><ThemeNote notes={draft.notes} /></Banner>}
      <div className={styles.tokens} role="group" aria-label="Put a field into the theme">
        <span className={styles.muted}>Put in:</span>
        {THEME_TOKENS.map((token) => (
          // The press must not take the cursor out of the HTML: the field lands where the cursor is.
          <Button key={token} size="xs" onMouseDown={(e) => e.preventDefault()} onClick={() => insertToken(token)} title={`${token} — ${THEME_TOKEN_INFO[token]}`}>{THEME_TOKEN_NAME[token]}</Button>
        ))}
      </div>
      <Textarea ref={htmlRef} value={draft.html} spellCheck={false} aria-label="HTML of the theme" data-role="theme-html" className={styles.html} placeholder="The HTML of the theme. The buttons above put a field of the product in." onChange={(e) => edit({ html: e.target.value })} />
    </section>
  )

  const preview = (
    <section className={styles.preview} aria-label="Preview">
      <div className={styles.previewHead}>
        <strong>{previewProduct ? `${previewProduct.sku} on eBay ${market}` : 'Preview'}</strong>
        <SegmentedControl ariaLabel="Preview width" size="sm" value={previewWidth} onChange={(v) => setPreviewWidth(v as 'desktop' | 'mobile')}
          options={[{ value: 'desktop', label: 'Computer', icon: <Monitor size={13} aria-hidden /> }, { value: 'mobile', label: 'Phone', icon: <Smartphone size={13} aria-hidden /> }]} />
        <Button size="sm" heldReason={render.phase === 'rendering' ? 'The preview is being drawn.' : null} onClick={() => setRefreshTick((n) => n + 1)}><RefreshCw size={14} aria-hidden /> Draw again</Button>
      </div>
      <div ref={previewBoxRef} className={styles.stage}>
        {srcDoc ? (
          // A failed drawing dims the last good picture, it never empties the frame.
          <div className={styles.sheet} data-old={render.phase === 'failed' || undefined} style={{ width: Math.round(frameW * frameScale), height: frameH }}>
            <iframe title="Preview of the description" sandbox="" srcDoc={srcDoc} style={{ width: frameW, height: frameH / frameScale, transform: `scale(${frameScale})` }} />
          </div>
        ) : (
          <p className={styles.stageText}>
            {render.phase === 'rendering' ? 'Drawing the preview…'
              : render.phase === 'failed' ? 'There is no preview. The reason is below.'
                : !previewProduct ? 'Find a product above. The preview shows its own photos and text.'
                  : !draft.html.trim() ? 'Write the HTML of the theme first.'
                    : 'The preview comes when you type.'}
          </p>
        )}
      </div>
      {frameScale < 1 && srcDoc && <p className={styles.muted}>Shown at {Math.round(frameScale * 100)}% of its size.</p>}
      <StatusStrip render={render} onRetryRender={() => setRefreshTick((n) => n + 1)} dirty={dirty} isNew={isNew} savedName={selected?.name ?? null} savedVersion={selected?.version ?? null}
        themeInactive={!!selected && !selected.active} staleEntry={previewProduct ? staleness[previewProduct.id] ?? null : null} stalenessError={previewProduct ? stalenessError : null} skuById={skuById} allowPublish={allowPublish} />
    </section>
  )

  return (
    <Drawer
      mode={embedded ? 'embedded' : 'modal'}
      open
      onClose={requestClose}
      // The channel's own page has its header above this panel.
      title={embedded && allowPublish ? 'All themes' : 'Description themes'}
      subtitle={embedded && allowPublish ? undefined : "A theme puts the photos, the details and your policies around the text of a listing."}
      width={embedded ? '100%' : 'min(1440px, 96vw)'}
      // Questions are asked inside the panel, never behind it.
      overlay={confirmOverlay}
      footer={
        <>
          <span className={styles.footNote} role="status">
            {pushBusy ? 'Nexus is sending to eBay. This stays open until every listing has its result.' : dirty ? 'Your changes are not saved.' : 'Ctrl+S or ⌘S saves.'}
          </span>
          <Button onClick={requestClose} heldReason={workingReason}>Close</Button>
          <Button variant="primary" onClick={() => void save()} aria-busy={busy || undefined} heldReason={workingReason ?? (dirty ? null : 'There is nothing to save.')}>
            {busy ? 'Saving…' : isNew && themes !== null ? 'Create the theme' : 'Save the theme'}
          </Button>
        </>
      }
    >
      <div className={styles.workspace}>
        <Banner tone="info">{allowPublish
          ? 'The star shows a product in the preview. Tick a product to send its description to eBay. Saving a theme sends nothing.'
          : 'These themes are shared. A change here changes every listing that uses the theme. Which theme this listing uses is on the page before this one.'}</Banner>
        <div className={styles.bar}>
          <div className={styles.barMain}>
            <div className={styles.barLine}>
              <ProductLookup onSelect={addProduct} />
              {(seedProducts?.length ?? 0) > 0 && <Button size="sm" heldReason={workingReason} onClick={() => void reloadFamilies()}><RefreshCw size={14} aria-hidden /> Products of the file ({seedInfo.total})</Button>}
              {allowPublish && <span className={styles.muted}>{products.length} of {MAX_PUSH_PRODUCTS}</span>}
            </div>
            {products.length > 0 ? (
              <ul className={styles.products} aria-label="Products in the preview">
                {products.map((p) => {
                  const shown = p.id === starredId
                  const entry = staleness[p.id]
                  return (
                    <li key={p.id} className={styles.product} data-shown={shown || undefined}>
                      {allowPublish && <Checkbox checked={pushSelection.has(p.id)} disabled={pushBusy} aria-label={`Send the description of ${p.sku}`}
                        onChange={(event) => setPushSelection((previous) => {
                          const next = new Set(previous)
                          if (event.target.checked) next.add(p.id); else next.delete(p.id)
                          return next
                        })} />}
                      <Button size="xs" variant="ghost" aria-pressed={shown} aria-label={shown ? `${p.sku} is in the preview` : `Show ${p.sku} in the preview`} onClick={() => starProduct(p.id)}>
                        <Star size={13} fill={shown ? 'currentColor' : 'none'} aria-hidden /> {p.sku}
                      </Button>
                      {p.hasEbayListing === false ? <Pill tone="neutral">Not on eBay yet</Pill>
                        : !stalenessError && entry?.stale && <span title={entry.reasons.map(sayReason).join(' ')}><Pill tone="warning">{neverSent(entry) ? 'Not sent yet' : 'Older on eBay'}</Pill></span>}
                      <Button size="xs" variant="ghost" aria-label={`Take ${p.sku} out of the list`} heldReason={pushBusy ? workingReason : null} onClick={() => removeProduct(p.id)}><X size={13} aria-hidden /></Button>
                    </li>
                  )
                })}
              </ul>
            ) : <p className={styles.muted}>Find a product to see the theme with its own photos and text.</p>}
            {seedCapNote && <p className={styles.muted}>{seedCapNote}</p>}
            <p className={styles.muted} role="status">{addFeedback?.text ?? ''}</p>
          </div>
          <Field label="Market">
            <Listbox size="sm" ariaLabel="Market" value={market} disabled={lockMarketplace} options={EBAY_MARKETPLACES.map((m) => ({ value: m, label: m }))}
              onChange={(m) => { setMarket(m); setPushSelection(new Set()); refetchAll('selection') }} />
          </Field>
        </div>

        <div className={styles.panes}>{themeRail}{editor}{preview}</div>

        {allowPublish && (
          <Disclosure className={styles.dock} open={dockOpen} onToggle={(e) => setDockOpen(e.currentTarget.open)}
            summary={<span className={styles.dockHead}><strong>Send to eBay: {pushProducts.length} {pushProducts.length === 1 ? 'product' : 'products'} on {market}</strong>{dockPill && <Pill tone={dockPill.tone}>{dockPill.label}</Pill>}</span>}>
            <div className={styles.dockBody}>
              {selected && pushDraftCopy && (
                <Banner tone="warning" title={`Nobody signed off the text of ${selected.name} yet`}><ThemeNote notes={selected.notes} /></Banner>
              )}
              <p>Nexus changes the description of <strong>every listing</strong> of the ticked products on eBay {market}. The price, the stock, the title and the variants stay.</p>
              <StalenessPill entries={pushProducts.map((p) => staleness[p.id]).filter((e): e is StalenessEntry => !!e)} skuById={skuById} checkError={pushProducts.length > 0 ? stalenessError : null} />
              <div>
                <Button variant="danger" aria-busy={pushBusy || undefined} heldReason={pushBusy || confirmOpen ? workingReason : pushBlockReason} data-testid="description-push-button" onClick={() => void runPush()}>
                  <Send size={14} aria-hidden /> {pushBusy ? 'Sending…' : `Send ${pushProducts.length === 1 ? 'the description' : `${pushProducts.length} descriptions`} to eBay…`}
                </Button>
              </div>
              {pushBlockReason && <p className={styles.muted}>{pushBlockReason}</p>}
              <div ref={pushOutcomeRef} className={styles.results}>
                {pushError && <Banner tone="danger" title="Nexus does not know if the descriptions were sent">{pushError}</Banner>}
                {pushResult && <PushResults res={pushResult.res} themeName={pushResult.themeName} at={pushResult.at} />}
              </div>
            </div>
          </Disclosure>
        )}
      </div>
    </Drawer>
  )
}
