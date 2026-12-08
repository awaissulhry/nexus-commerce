'use client'
import { sheetReadFailure } from './sheetReadFailure'


/**
 * PES.2 — the master sheet's data: one family, one market, and the ONE write path.
 *
 * READ. `GET /api/products/:id/studio/sheet` (PES.5 §3.2) when it exists; otherwise the live
 * catalogue read narrowed to this family (`?parentIds=<id>`, which already returns a parent with
 * its children) run through `adaptLegacySheet`. The two are distinguished on screen, never
 * silently: `meta.source` says which, and the status strip shows it.
 *
 * WRITE. Every edit goes through the DS `SheetWriter` — per-row `expectedVersion` that advances
 * from the server's answer, per-row batching, per-row serialisation, per-cell outcomes. This file
 * supplies only `commit`: the part that knows the endpoints.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { CellSaveTracker, SheetWriter, type GridApi, type SheetWriteRequest, type SheetWriteResult } from '@/design-system/grid'
import { getBackendUrl } from '@/lib/backend-url'
import { fetchStudioRead, StudioReadError, studioReadMessage } from '../../studio-read'
import { compactSheetUrl, masterSheetUrl } from '../../sheetUrls'
import { decodeSheetCells } from '@nexus/shared/sheet-cell-wire'

import { adaptLegacySheet, type LegacySheetPage } from './adaptLegacy'
import { recoverSheetRow } from '../sheetRecovery'
import { commitMasterRow } from './masterWrite'
import { runBulkOperation, type BulkSavePost, type BulkSend } from '@/design-system/grid/sheet/sheetOperation'
import { postBulkSave } from '../bulkOperation'
import { preserveContentVersions } from '../contentVersions'
import { readAgainOverRefused, rememberReadCells } from '@/design-system/grid/sheet/sheetStamps'
import { verifyContract, type SheetReadAddress, type SheetReadData, type StudioRow, type StudioSheet } from './types'
import type { SkuRename } from '../identitySkuEdit'

interface MasterSheetOptionsBase {
  locales?: string[] | null
  market: string
  locale: string
  /** Reported to PES.1's header so it can say "autosave ✓" without guessing. */
  onWriteStart?: (writeId: string, rowId: string) => void
  onWriteEnd?: (writeId: string, ok: boolean, message?: string, rowId?: string) => void
  /** An accepted variation-theme save changed the family's axes (`MasterCommitContext.onVariationThemeSaved`). */
  onVariationThemeSaved?: () => void
  /**
   * A batch SETTLED — the server answered, or we gave up on it.
   *
   * 🔴 `ok` is the whole point and ignoring it is the defect this exists to prevent (#705): this
   * fires for every settled batch, refusals included, so a caller stamping a "Saved" clock from it
   * unconditionally writes a false time over a refused write.
   */
  onSettled?: (info: { rowId: string; ok: boolean; savedAt: string }) => void
  /**
   * R-VT-15 — the server REFUSED these cells, with its own sentence. Fired once per settled batch,
   * never for a cell that got no answer (that is `unknown`, and it has its own sentence). The engine
   * reports; the adapter says it, because the toast provider belongs to the route.
   */
  onRefused?: (refusals: ReadonlyArray<{ rowId: string; colId: string; reason?: string }>) => void
  /** S11 — the server renamed product SKUs in a save, and says what each rename did on the channels (`skuRenames[]`). */
  onSkuRenames?: (renames: SkuRename[]) => void
  /**
   * The sender of one sheet operation (Bulk operations, 2026-12-08). The studio passes none: `postBulkSave`, byte for byte
   * as before. A host with its own rules for the save passes its own (the bulk page: `startDrafts: false`, whole families
   * of at most 25 products per request, the counts of what was sent). Read when an operation leaves, like every option here.
   */
  post?: BulkSavePost
}

/**
 * The studio reads one product's family (`productId`, which may be a parent or a child). Another host passes its own
 * `read` instead (contract C3, Bulk operations 2026-12-08): the page it shows, and a read-back of the touched families.
 */
export type UseMasterSheetOptions = MasterSheetOptionsBase & (
  | { /** The product whose family this sheet edits. May be a parent or a child. */ productId: string; read?: undefined }
  | { productId?: undefined; read: SheetReadAddress }
)

/** The families a read-back needs: each touched row's root (a variation's parent; a parent is its own). */
export function touchedRootIds(requests: ReadonlyArray<{ rowId: string; row?: { id: string; parentId?: string | null } | null }>): string[] {
  return [...new Set(requests.map((request) => request.row ? request.row.parentId ?? request.row.id : request.rowId))]
}

export interface MasterSheetState<S extends SheetReadData = StudioSheet> {
  sheet: S | null
  loading: boolean
  /**
   * Only the LANGUAGES changed and the new read is on its way (2026-09-27). The last sheet stays on screen — the
   * surface dims it and holds every edit — instead of blanking to a skeleton for the length of a multi-language read.
   */
  switching: boolean
  /**
   * `loading`, and the read is of the sheet already on screen — the same product, market and languages (a Reload, a
   * refresh after a stock switch, "changed elsewhere — refresh"). The grids keep its rows under the engine's loading
   * veil (`NexusGrid reloading`, grid audit F8) instead of emptying; only a first read or a new coordinate starts from
   * skeleton rows. Everything that holds on `loading` still holds.
   */
  reloading: boolean
  error: string | null
  /** Contract problems found in a response we still rendered — shown, never swallowed. */
  contractProblems: string[]
  reload: () => void
  refresh: () => void
  writer: SheetWriter<StudioRow>
  tracker: CellSaveTracker
  /** Rows the server moved under us; the sheet offers a refresh rather than fighting the 409. */
  conflicts: string[]
  bindGrid: (api: GridApi<StudioRow> | null) => void
}


/** An owed quiet read waits for the sheet to be idle, checking this often and this many times (as `FollowUpRead`). */
const OWED_READ_RETRY_MS = 1500
const OWED_READ_ATTEMPTS = 40

export function useMasterSheet<S extends SheetReadData = StudioSheet>(opts: UseMasterSheetOptions): MasterSheetState<S> {
  const { productId, market, locale } = opts
  const localesQuery = opts.locales ? `&locales=${encodeURIComponent(opts.locales.join(','))}` : ''
  /* Contract C3 — the read of the page on screen: the host's, or the studio's own (one family; byte for byte as before). */
  const readUrl = opts.read ? opts.read.url() : masterSheetUrl(opts.productId, market, locale, opts.locales)
  const [sheet, setSheet] = useState<S | null>(null)
  const [loading, setLoading] = useState(true)
  const [switching, setSwitching] = useState(false)
  const [reloading, setReloading] = useState(false)
  const lastRead = useRef<{ coordinate: string; locales: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [contractProblems, setProblems] = useState<string[]>([])
  const [conflicts, setConflicts] = useState<string[]>([])
  const [nonce, setNonce] = useState(0)
  const quietRead = useRef(false)
  /* A quiet read an open editor kept from applying is still owed: a formula a save fed may have changed other cells, and
     a receipt moved their tokens, not their values. Tried again once the sheet is idle — the editor closed (with or
     without an edit), nothing in flight, nothing waiting for an answer — never read over an open editor (as the
     channel's `FollowUpRead`, saveSettle.ts). A refused cell keeps its value and mark through the read. */
  const owedRead = useRef<ReturnType<typeof setTimeout> | null>(null)
  const requestRef = useRef(0)
  const apiRef = useRef<GridApi<StudioRow> | null>(null)
  const sheetRef = useRef<S | null>(null)
  sheetRef.current = sheet
  const optsRef = useRef(opts)
  optsRef.current = opts

  const unsettledWrites = useRef(new Map<string, string>())

  const tracker = useMemo(() => new CellSaveTracker(), [])

  /* ── the write path ─────────────────────────────────────────────────────────────────────── */

  const commit = useCallback(
    // The refs are read HERE, at call time, so the write always sees the current sheet and options
    // rather than the ones that existed when this callback was built.
    // `bulkSend` present = this row is one unit of a sheet operation, sent with every other row it changed as ONE
    // bulk-save request (`runBulkOperation`, `bulkOperation.ts`). Everything else about the row's save is the same.
    async (req: SheetWriteRequest<StudioRow>, bulkSend?: BulkSend): Promise<SheetWriteResult> => {
      let completed: Parameters<NonNullable<UseMasterSheetOptions['onWriteEnd']>> | undefined
      const result = await commitMasterRow(req, { sheet: sheetRef.current, bulkSend, opts: {
        onWriteStart: (id, rowId) => optsRef.current.onWriteStart?.(id, rowId),
        onWriteEnd: (...args) => { completed = args },
        onSkuRenames: (renames) => optsRef.current.onSkuRenames?.(renames),
      }, locale, market, onVariationThemeSaved: () => optsRef.current.onVariationThemeSaved?.() })
      if (completed) {
        if (result.unreachable) unsettledWrites.current.set(req.rowId, completed[0])
        else optsRef.current.onWriteEnd?.(...completed)
      }
      return result
    },
    [locale, market],
  )

  const writer: SheetWriter<StudioRow> = useMemo(
    () => {
      /* Contract C3 — a read-back asks the host's read for the touched families only; the studio's own read is the one
         family, read at call time (the reason is at `readBack` below), byte for byte as before. */
      const readBackUrl = (requests: ReadonlyArray<{ rowId: string; row?: StudioRow | null }>): string => {
        const now = optsRef.current
        return now.read ? now.read.url(touchedRootIds(requests)) : masterSheetUrl(now.productId, market, locale, now.locales)
      }
      return new SheetWriter<StudioRow>({
        mergeRow: preserveContentVersions,
        tracker,
        commit,
        // A fill, a paste, an undo — every row it changed leaves as ONE request (measured 2026-09-29 on the channel
        // scope: one request per row made 224 of 250 rows fail or go unconfirmed; this scope sent the same shape).
        commitBatch: (requests) => runBulkOperation(requests, commit, { post: optsRef.current.post ?? postBulkSave, retrySignal: writer.retrySignal }),
        // ONE read for every row a lost answer left unknown, for the reason `readBack` below reads quietly.
        readBackBatch: async (requests) => {
          const url = readBackUrl(requests)
          const res = await fetch(url, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(30_000) }).catch(() => null)
          if (!res?.ok) return null
          const page = await res.json().catch(() => null)
          const reads = await Promise.all(requests.map((request) => recoverSheetRow(page, request, { channel: 'MASTER', market, locale })))
          return new Map(requests.flatMap((request, i) => (reads[i] ? [[request.rowId, reads[i]!] as const] : [])))
        },
        getApi: () => apiRef.current,
        /* 🔴 A QUIET read — never `reload()`. `reload()` begins `setLoading(true)`, which drops the
           grid's rows and takes the `unknown` mark with them; measured against a real outage, the
           operator's edit vanished and the sheet sat empty for the whole cold boot. This fetches the
           one row and touches no React state, so the mark and the typed value stay on screen while
           the writer keeps asking.
           `null` means the read did not answer — still unreachable — never "the row is empty". */
        readBack: async (request) => {
          // 🔴 The product at call time (`readBackUrl` reads `optsRef`), not a captured `productId`. This memo's deps are
          // `[tracker, commit, localesQuery]` — adding the id would rebuild the writer and orphan its queue — so a captured
          // `productId` goes stale the moment the route's param changes without a remount, and the reconcile would then read
          // a DIFFERENT product's sheet, never find the row, and retry forever behind an outage banner for a server that is
          // perfectly well. Read at call time, as `commit` does.
          const url = readBackUrl([request])
          const res = await fetch(url, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(30_000) }).catch(() => null)
          if (!res?.ok) return null
          return recoverSheetRow(await res.json().catch(() => null), request, { channel: 'MASTER', market, locale })
        },
        // Through `optsRef` for the reason `readRow` gives above: this memo's deps are
        // `[tracker, commit]`, and adding the callback would rebuild the writer and orphan its queue.
        onSettled: (info) => {
          optsRef.current.onSettled?.(info)
          // Re-resolve inherited rows, formulas and validation after a confirmed
          // save. The quiet reader preserves pending/refused cells and focus.
          // G1 — a refused cell does not hold the read back (its answer is in): only an edit still on its way does.
          if (info.ok && writer.pending === 0 && !tracker.hasOpenChanges) {
            quietRead.current = true; setNonce(n => n + 1)
          }
        },
        onReconciled: (info) => {
          const ok = info.ok && !Object.keys(sheetRef.current?.rows.find(row => row.id === info.rowId)?.values ?? {}).some(key => tracker.get(info.rowId, key)?.state === 'refused')
          optsRef.current.onWriteEnd?.(unsettledWrites.current.get(info.rowId) ?? `recovery:${info.rowId}`, ok, ok ? undefined : 'Review the highlighted edits against the stored values.', info.rowId)
          unsettledWrites.current.delete(info.rowId)
          optsRef.current.onSettled?.({ ...info, ok })
          if (ok && writer.pending === 0 && !tracker.hasOpenChanges) { quietRead.current = true; setNonce(n => n + 1) }
        },
        // R-VT-15 — through `optsRef` like every other callback here, for the reason `readBack` gives:
        // this memo's deps are `[tracker, commit, localesQuery]` and a callback in them would rebuild
        // the writer and orphan its queue.
        onRefused: (refusals) => optsRef.current.onRefused?.(refusals),
        /* Field stamps (2026-10-13) — a conflict now means the field itself moved: the row is read again quietly, so the
           other change shows on every other cell; the refused cell keeps its value and its "changed elsewhere" mark, and
           the refresh offer stays while it does. */
        onConflict: (rowId) => { setConflicts((prev) => (prev.includes(rowId) ? prev : [...prev, rowId])); oweQuietRead() },
      })
    },
    [tracker, commit, localesQuery],
  )
  /* 🔴 `arm()` in the BODY, not just `destroy()` in the cleanup. StrictMode runs mount → cleanup →
     mount, and `useMemo` hands back the SAME writer on the second mount because its deps did not
     change — so a cleanup-only effect left this sheet holding a destroyed writer, and every edit
     was discarded silently before it reached the network. Arming on each mount undoes the previous
     cleanup; the queue survives, so nothing in flight is lost. */
  useEffect(() => {
    writer.arm()
    return () => writer.destroy()
  }, [writer])

  /* ── the read ───────────────────────────────────────────────────────────────────────────── */

  useEffect(() => {
    const mine = ++requestRef.current
    let cancelled = false
    const abort = new AbortController()
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(30_000)])
    const quiet = quietRead.current
    /* A language switch on the same product, market and first language keeps the sheet it has until the new one
       arrives. Any other change (product, market, first language) is a new sheet and shows the skeleton. */
    const coordinate = JSON.stringify([productId, market, locale])
    const languageSwitch = !quiet && !!sheetRef.current && lastRead.current?.coordinate === coordinate && lastRead.current.locales !== localesQuery
    const sameRead = !quiet && !!sheetRef.current && lastRead.current?.coordinate === coordinate && lastRead.current.locales === localesQuery
    lastRead.current = { coordinate, locales: localesQuery }
    // This read pays any owed one; if an open editor drops it too, it is owed again.
    if (owedRead.current) { clearTimeout(owedRead.current); owedRead.current = null }
    if (languageSwitch) {
      apiRef.current?.stopEditing(true)
      setSwitching(true)
    } else if (!quiet) {
      setLoading(true)
      setReloading(sameRead)
    }
    quietRead.current = false
    setError(null)
    setProblems([])
    // A quiet read keeps the refresh offer for a row that still shows a refused cell (its value is not the server's).
    setConflicts((prev) => quiet ? prev.filter((rowId) => Object.keys(sheetRef.current?.rows.find((row) => row.id === rowId)?.values ?? {})
      .some((key) => tracker.get(rowId, key)?.state === 'refused')) : [])

    /**
     * 🔴 `?market=`, NOT `?marketplace=` (the studio's own read, `masterSheetUrl`, built above as `readUrl`).
     *
     * PES.5 §3.2's doc example writes `&marketplace=`, and the route rejects it — it SELECTS a
     * market with `?market=IT`, while `scope.marketplace` in the RESPONSE is the resolved
     * coordinate, a different thing. The route answers 400 with that explanation because PES.3
     * lost debugging time to exactly this, and then so did I. The scope is derived server-side
     * from the presence of `channel`, so master sends neither `scope` nor `channel`.
     */
    const load = async (): Promise<S> => {
      // P2 — the compact wire form (each column's shared cell once); decoded here to today's shape.
      const studio = await fetchStudioRead(compactSheetUrl(readUrl), signal)
      if (studio && studio.ok) {
        const body = decodeSheetCells((await studio.json()) as S)
        // Field stamps: these cells are what the server holds; an edit made over one is stamped from it (`../sheetStamps.ts`).
        rememberReadCells(body.rows)
        return { ...body, meta: { ...body.meta, source: 'studio' } }
      }
      const failureBody: unknown = await studio?.json().catch(() => null)
      const failure = sheetReadFailure(studio?.status ?? 0, failureBody)
      // The catalogue read of the studio's one family is the studio's fallback; a host with its own read has none.
      if (!failure.fallback || productId === undefined) throw new StudioReadError(studio.status, failureBody)
      const legacyUrl = `${getBackendUrl()}/api/products/sheet?market=${encodeURIComponent(market)}&parentIds=${encodeURIComponent(productId)}&limit=1`
      const res = await fetch(legacyUrl, { credentials: 'include', cache: 'no-store', signal })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(body?.message || body?.error || `HTTP ${res.status}`)
      return adaptLegacySheet(body as LegacySheetPage, productId) as S
    }

    void load()
      .then((next) => {
        if (cancelled || mine !== requestRef.current) return
        const api = apiRef.current
        /* An open editor is never repainted under the person: a re-read of the rows on screen waits for it to close,
           and then lands quietly (so the cell it commits keeps its saving state, as any quiet read does). */
        if ((quiet || sameRead) && api && !api.isDestroyed() && api.getEditingCells().length > 0) { oweQuietRead(); return }
        if (quiet) {
          const labels = new Map(next.columns.map((column) => [column.key, column.optionLabels]))
          for (const row of next.rows) {
            const previous = sheetRef.current?.rows.find(old => old.id === row.id)
            if (!previous) continue
            for (const key of Object.keys(row.values)) {
              const state = tracker.get(row.id, key)?.state
              /* Field stamps (review of #611) — this read gives the row its version, so a refused cell kept over it names what
                 the server holds now, and "Try again" replaces exactly that (`../sheetStamps.ts`). */
              const words = state === 'refused' && previous.values[key] ? readAgainOverRefused(previous.values[key], row.values[key], labels.get(key)) : undefined
              if (words) tracker.set(row.id, key, 'refused', words)
              if (state && ['refused', 'unknown', 'saving', 'pending'].includes(state) && previous.values[key]) row.values[key] = previous.values[key]
            }
          }
        } else {
          /* A full read ("changed elsewhere — refresh", Reload) replaces every cell it reads, refused ones included: their
             refusal marks go with the values they were about (#663; review of #607, finding 2 — a mark left on another
             person's value made the next edit's undo put back the remembered value over theirs). */
          for (const row of next.rows) for (const key of Object.keys(row.values)) writer.forgetRefused(row.id, key)
        }
        setProblems(verifyContract(next))
        setSheet(next)
        // Teach the writer every row's version BEFORE the first edit can be made.
        writer.seed(next.rows.map((r) => ({ id: r.id, version: r.version, row: r })))
      })
      .catch((err: unknown) => {
        if (cancelled || mine !== requestRef.current) return
        setError(studioReadMessage(err))
      })
      .finally(() => {
        if (!cancelled && mine === requestRef.current) { setLoading(false); setSwitching(false); setReloading(false) }
      })

    return () => { cancelled = true; abort.abort() }
  }, [productId, market, locale, localesQuery, readUrl, nonce, writer])

  /** Check every OWED_READ_RETRY_MS, without reading, until the sheet is idle; then read quietly once. */
  function oweQuietRead(attempt = 1): void {
    if (owedRead.current || attempt > OWED_READ_ATTEMPTS) return
    owedRead.current = setTimeout(() => {
      owedRead.current = null
      const api = apiRef.current
      const editing = !!api && !api.isDestroyed() && api.getEditingCells().length > 0
      if (editing || writer.pending > 0 || tracker.hasOpenChanges) { oweQuietRead(attempt + 1); return }
      quietRead.current = true; setNonce(n => n + 1)
    }, OWED_READ_RETRY_MS)
  }
  useEffect(() => () => { if (owedRead.current) clearTimeout(owedRead.current); owedRead.current = null }, [])

  const reload = useCallback(() => setNonce((n) => n + 1), [])
  const refresh = useCallback(() => { quietRead.current = true; setNonce(n => n + 1) }, [])
  const bindGrid = useCallback((api: GridApi<StudioRow> | null) => { apiRef.current = api }, [])

  return { sheet, loading, switching, reloading, error, contractProblems, reload, refresh, writer, tracker, conflicts, bindGrid }
}
