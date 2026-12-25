'use client'

/**
 * MX.P — the Matrix's STATE: one `MatrixRead`, and the ONE door every write and every verb goes through.
 *
 * The read is the server's (`source.ts` parses it; a failed read is `error`, the load-error state — preview mode with its
 * fixture cells and in-memory store is gone, Owner 2026-10-08). Writes are `PATCH …/studio/matrix` and
 * `POST …/studio/matrix/verbs`; the server's verdict is refetched after every applied write, because the page derives no
 * number of its own. ONE line (2026-10-13): a cell write, a verb's preview, its run and its revert each wait their turn,
 * and every version they leave is recorded as this page's own move.
 *
 * Per-cell outcomes reach the SAME `CellSaveTracker` the sheet already uses (`useMasterSheet`'s),
 * keyed by `<coordinateKey>.<kind>`, so a Matrix cell wears exactly the round-trip marks an
 * Information cell wears — `saving` → `saved` (fades) | `refused` (stays, reason on hover). A
 * `conflict` repaints from the current read and refetches in live mode, like every sheet cell.
 *
 * Live (Amazon sheet gaps): `useListingValuesLive` re-reads when this family's listings change elsewhere — at once
 * when idle, otherwise owed until the write in flight settles or the open editor closes. An applied write tells the
 * other windows of this browser (`listing.values_changed`, local), so they move even without the server's stream.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { SAVED_FADE_MS, type CellSaveTracker, type GridApi } from '@/design-system/grid'
import { getBackendUrl } from '@/lib/backend-url'
import { emitInvalidation } from '@/lib/sync/invalidation-channel'

import { useListingValuesLive } from '../useListingValuesLive'
import {
  MATRIX_COPY,
  MATRIX_ENDPOINTS,
  type CoordinateKey,
  type MatrixCells,
  type MatrixRead,
  type MatrixRowRead,
  type MatrixVerbRequest,
  type MatrixDoorKind,
  type MatrixWriteCell,
  type MatrixWriteOutcome,
  type VerbOperation,
  type VerbPreview,
} from './contract'
import { fetchMatrix, MatrixWriteRefused, MatrixWriteUncertain, patchMatrix, type MatrixSource } from './source'
import { askAgain } from './askAgain'
import { afterLiveWrite } from './refusals'
import { rebaseOnOwnMoves, recordOwnMoves, recordServerMoves, type OwnMoves } from './stamps'
import { matrixFromColId } from './sellsFrom'

export const matrixColId = (key: CoordinateKey, kind: string): string => `${key}.${kind}`
/** The column a door write marks: its cell's, and "Sells from" (`source`) the group's From column. */
const doorColId = (key: CoordinateKey, cell: MatrixDoorKind): string => (cell === 'source' ? matrixFromColId(key) : matrixColId(key, cell))

export interface UseMatrixOptions {
  productId: string
  accountId: string | null
  locale: string | null
  /** The sheet's tracker — ONE set of round-trip marks for the page. */
  tracker: CellSaveTracker
  getApi: () => GridApi<{ id: string }> | null
  /** Every settled write, refusals included — the caller gates its clock on `ok` (#705). */
  onSettled?: (info: { ok: boolean; savedAt: string }) => void
  /** A cell the server refused, with its reason — the page says it the way it says its own refusals. */
  onRefused?: (reason: string) => void
}

export interface MatrixState {
  read: MatrixRead | null
  /** `loading` until the read has answered; `error` = it failed (the load-error state, never a picture of cells). */
  status: 'loading' | 'ready' | 'error'
  /** A Reload of the family on screen is under way: the cells stay, the grid draws its loading veil (grid audit F8). */
  reloading: boolean
  error: string | null
  reload: () => void
  /** Read again QUIETLY (the live re-read): the grid keeps its read; it waits for an open editor or a write in flight. */
  refresh: () => void
  /**
   * The one door. Per-cell outcomes are painted through the tracker; the read is replaced. `quiet`: a refusal is not
   * said by the page (the caller says it — the From pop-up keeps it on screen).
   *
   * Writes go ONE AT A TIME, in the order they were asked: `cells` may be a function, called when this write's turn comes
   * (an undo builds its writes from the cells as the writes before it left them), and `onSend` runs right before it is
   * sent (the page takes its history snapshot then).
   */
  write: (cells: readonly MatrixWriteCell[] | (() => readonly MatrixWriteCell[]), opts?: { quiet?: boolean; onSend?: () => void }) => Promise<MatrixWriteOutcome[]>
  /** Resolves once every write asked so far has settled (an undo waits for it before it takes its step). */
  settled: () => Promise<void>
  /** The writes, runs and reverts asked and not settled yet (Publish waits for them, and holds while there are any). */
  pending: () => number
  /**
   * The verbs go through the SAME line as every cell write (2026-10-13, one save line): the preview reads the cells as the
   * writes asked before it left them, the run and the revert wait their turn, and the versions they leave are recorded as
   * this page's own moves — a cell typed before they landed is never refused against them.
   */
  previewVerbRun: (req: MatrixVerbRequest) => Promise<VerbPreview>
  /** The operation, and each cell's outcome (a cell refused at the run says why). */
  applyVerbRun: (preview: VerbPreview) => Promise<VerbOperation & { results?: readonly MatrixWriteOutcome[] }>
  /** Puts a verb's change back; the server's answer — what it put back, and each cell's outcome (a refusal says why). */
  revert: (op: VerbOperation) => Promise<VerbOperation & { results?: readonly MatrixWriteOutcome[] }>
  /** A row's cells on a coordinate, read at PAINT time. */
  cellsOf: (rowId: string, key: CoordinateKey) => MatrixCells | null
  /** The same cells as the server last read them — never the grid's edited clone (⌘Z keeps what a cell WAS). */
  savedCellsOf: (rowId: string, key: CoordinateKey) => MatrixCells | null
  rowOf: (rowId: string) => MatrixRowRead | null
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** The `listing.values_changed` fields a cell write moves — the words the server's write services announce with. */
const FIELDS_OF: Readonly<Record<MatrixDoorKind, readonly string[]>> = {
  syncMode: ['quantityMode', 'quantity'], syncQty: ['quantityMode', 'quantity'], syncBuffer: ['stockBuffer', 'quantity'],
  fulfilment: ['fulfilment'], price: ['price'], salePrice: ['salePrice'], source: ['stockSource', 'quantity'],
  businessPrice: ['businessPrice'], businessTiers: ['businessPrice'],
}

/** Each cell names the listing it was read from (the PRISTINE read), so a write onto another listing is a conflict. */
const withListing = (c: MatrixWriteCell, read: MatrixRead): MatrixWriteCell => {
  if (c.expectedListingId) return c
  const listingId = read.rows.find((r) => r.id === c.rowId)?.cells[c.coordinateKey]?.listingId
  return listingId ? { ...c, expectedListingId: listingId } : c
}

type ChangedListing = { listingId: string; productId: string; version: number }

/** The listings an applied write moved, at their new versions: the server's list, else the cell's own listing. */
function changedListings(outcomes: readonly MatrixWriteOutcome[], read: MatrixRead): ChangedListing[] {
  const out = new Map<string, ChangedListing>()
  for (const o of outcomes) {
    if (o.outcome !== 'applied') continue
    if (o.listings?.length) { for (const l of o.listings) out.set(l.listingId, { listingId: l.listingId, productId: l.productId, version: l.version }); continue }
    const listingId = read.rows.find((r) => r.id === o.rowId)?.cells[o.coordinateKey]?.listingId
    if (listingId) out.set(listingId, { listingId, productId: o.rowId, version: o.version })
  }
  return [...out.values()]
}

export function useMatrix(opts: UseMatrixOptions): MatrixState {
  const { productId, accountId, locale, tracker, getApi } = opts
  const [probe, setProbe] = useState<MatrixSource | null>(null)
  const [read, setRead] = useState<MatrixRead | null>(null)
  const [nonce, setNonce] = useState(0)
  const [reloading, setReloading] = useState(false)
  const readRef = useRef<MatrixRead | null>(null)
  const byRow = useRef(new Map<string, MatrixRowRead>())
  const optsRef = useRef(opts)
  optsRef.current = opts
  /* The live rule's view of what this page holds — refilled IN PLACE by `commitRead`, so an event dispatched in the
     same tick as a commit (this tab's own echo) already sees the new versions. */
  const liveMembers = useRef(new Set<string>())
  const liveVersions = useRef(new Map<string, number>())
  /* Every read is ticketed when its fetch STARTS: a read that started before the one already shown is older, and never
     paints over it (28 writes of a paste used to re-read in parallel, and whichever answered last won). */
  const readTicket = useRef(0)
  const shownTicket = useRef(0)

  /* The read, its ref and its row index move TOGETHER, synchronously: a repaint issued in the same
     tick as a store write must already see the new cells, and React state alone lands a frame late. */
  /* Cells whose write got NO answer (the connection was lost): `unknown` until a read that STARTED after the failure lands
     — that read shows what the server holds, so the mark is answered (as the Information page drops its marks on a
     reload). `failedAt` = how many reads had started when the write failed. */
  const unanswered = useRef(new Map<string, { rowId: string; colId: string; failedAt: number }>())

  /* `ticket` is given for a FRESH read from the server (numbered when its fetch started); a re-commit of the stored read
     takes the next number and answers nothing. */
  const commitRead = useCallback((next: MatrixRead | null, fresh?: number) => {
    const ticket = fresh ?? ++readTicket.current
    if (ticket < shownTicket.current) return
    shownTicket.current = ticket
    readRef.current = next
    if (fresh !== undefined && next?.source === 'live') {
      const marks = optsRef.current.tracker
      let answered = false
      for (const [key, u] of unanswered.current) {
        if (u.failedAt >= fresh) continue
        unanswered.current.delete(key)
        if (marks.get(u.rowId, u.colId)?.state === 'unknown') { marks.clear(u.rowId, u.colId); answered = true }
      }
      // The typed value goes from the cell with this read: before, without a word.
      if (answered) optsRef.current.onRefused?.('The server failed while it saved. The table shows what is saved now. Type your change again if it is not there.')
    }
    liveMembers.current.clear()
    liveVersions.current.clear()
    if (next?.source === 'live') {
      for (const r of next.rows) {
        liveMembers.current.add(r.id)
        for (const c of Object.values(r.cells)) if (c.listingId) liveVersions.current.set(c.listingId, Math.max(liveVersions.current.get(c.listingId) ?? -1, c.version))
      }
    }
    /* 🔴 The grid reads CLONES. The engine's `valueSetter` MUTATES the `MatrixCells` object the
       column's reader returns (AG discards a value whose getter did not move), and `applyCells`
       must compare the write against the PRISTINE read — on the same object a Buffer/Mode/Sale write
       compares equal to itself and answers `noop` (MX.G, departure 7; the grid lab isolates the
       same way). Every commit rebuilds the clones, so the grid never paints a stale draft. */
    const m = new Map<string, MatrixRowRead>()
    for (const r of clone(next?.rows ?? [])) m.set(r.id, r)
    byRow.current = m
    setRead(next)
  }, [])

  useEffect(() => {
    /* The rows AG holds are the sheet's; the cells live here. A new read must repaint every cell,
       because nothing in `rowData` changed identity. */
    const api = getApi()
    if (api && !api.isDestroyed()) api.refreshCells({ force: true })
  }, [read, getApi])

  /* ── the probe ──────────────────────────────────────────────────────────────────────────── */

  useEffect(() => {
    const ctrl = new AbortController()
    setProbe(null)
    fetchMatrix(productId, { accountId, locale, signal: ctrl.signal }).then((r) => { if (!ctrl.signal.aborted) setProbe(r) })
    return () => ctrl.abort()
  }, [productId, accountId, locale, nonce])

  /* The read: the server's, or nothing (loading / the load-error state). */
  useEffect(() => { commitRead(probe?.kind === 'live' ? probe.read : null) }, [probe, commitRead])

  /* Reload reads again. */
  /* ── live: this family's listings changed elsewhere ─────────────────────────────────────── */

  /* `seq` counts live requests; `owedSeq` is the newest one still owed (0 = none). A write whose own re-read started
     after every owed request already shows them, so it pays the debt; anything later is fetched once it settles. */
  const live = useMemo(() => {
    const l = { writes: 0, writeEpoch: 0, seq: 0, owedSeq: 0, fetching: false, again: false, alive: true }
    let watching: { api: GridApi<{ id: string }>; onStop: () => void } | null = null
    const openEditor = (): GridApi<{ id: string }> | null => {
      const api = optsRef.current.getApi()
      return api && !api.isDestroyed() && api.getEditingCells().length > 0 ? api : null
    }
    const idle = () => l.writes === 0 && !openEditor()
    const unwatch = () => {
      if (watching && !watching.api.isDestroyed()) watching.api.removeEventListener('cellEditingStopped', watching.onStop)
      watching = null
    }
    /* An open editor is never repainted under the person: the re-read waits for it to close (and, when the close
       commits a value, for that write to settle). */
    const owe = () => {
      l.owedSeq = l.seq
      const api = openEditor()
      if (!api || watching?.api === api) return
      unwatch()
      const onStop = () => { unwatch(); setTimeout(flush, 0) }
      api.addEventListener('cellEditingStopped', onStop)
      watching = { api, onStop }
    }
    const run = async (): Promise<void> => {
      if (l.fetching) { l.again = true; return }
      l.fetching = true
      const { productId: pid, accountId: acc, locale: loc } = optsRef.current
      const epoch = l.writeEpoch
      const ticket = ++readTicket.current
      const got = await fetchMatrix(pid, { accountId: acc, locale: loc })
      l.fetching = false
      const o = optsRef.current
      const stale = !l.alive || o.productId !== pid || o.accountId !== acc || o.locale !== loc || readRef.current?.source !== 'live'
      /* A transport failure keeps what the page holds; the next event or Reload reads again. */
      if (!stale && got.kind === 'live') {
        if (l.writeEpoch !== epoch || !idle()) owe()
        else commitRead(got.read, ticket)
      }
      const more = l.again && !stale
      l.again = false
      if (more) void run()
      else setReloading(false)
    }
    function flush() {
      if (!l.alive || l.owedSeq === 0 || !idle()) return
      l.owedSeq = 0
      void run()
    }
    return {
      state: l,
      idle,
      request: () => { l.seq += 1; if (idle()) void run(); else owe() },
      /** A live write (a cell, a verb, a revert) starts: no live re-read lands while one is in flight. */
      begin: () => { l.writes += 1; l.writeEpoch += 1 },
      /** It settled; `coveredSeq` = `seq` when its own re-read started, `null` when it did not re-read. */
      end: (coveredSeq: number | null) => {
        l.writes -= 1
        if (l.owedSeq !== 0 && coveredSeq !== null && l.owedSeq <= coveredSeq) l.owedSeq = 0
        flush()
      },
      dispose: () => { l.alive = false; unwatch() },
    }
  }, [commitRead])
  useEffect(() => { live.state.alive = true; return live.dispose }, [live])

  /* A Reload of the family on screen is the live re-read (grid audit F8): the cells stay, under the grid's loading veil
     while it runs, and an open editor or a write in flight is waited for, so a typed value is never repainted away. The
     re-read after a stock-source switch (MatrixSurface `reloadSoonAgain`) lands the same way. A first read, or one after
     a failed read, starts from nothing. */
  const reload = useCallback(() => {
    if (readRef.current?.source !== 'live') { setNonce((n) => n + 1); return }
    if (live.idle()) setReloading(true)
    live.request()
  }, [live])

  const liveFamily = read?.source === 'live' ? read.productId : null
  useListingValuesLive({
    familyId: liveFamily,
    memberIds: liveMembers.current,
    knownVersions: liveVersions.current,
    enabled: liveFamily !== null,
    onStock: live.request,
    onFull: live.request,
  })

  /* ── the marks ──────────────────────────────────────────────────────────────────────────── */

  const repaint = useCallback((rowId: string, colId: string) => {
    const api = getApi()
    if (!api || api.isDestroyed()) return
    const node = api.getRowNode(rowId)
    if (node) api.refreshCells({ rowNodes: [node], columns: [colId], force: true })
  }, [getApi])

  const mark = useCallback((outcomes: readonly MatrixWriteOutcome[], quiet = false) => {
    const savedAt = new Date().toISOString()
    let anyOk = false
    for (const o of outcomes) {
      const colId = doorColId(o.coordinateKey, o.cell)
      if (o.outcome === 'applied' || o.outcome === 'noop') {
        anyOk = anyOk || o.outcome === 'applied'
        tracker.set(o.rowId, colId, 'saved')
        setTimeout(() => { if (tracker.get(o.rowId, colId)?.state === 'saved') { tracker.clear(o.rowId, colId); repaint(o.rowId, colId) } }, SAVED_FADE_MS)
      } else {
        /* A conflict is never retried: the cell says so (its hover leads with the reason, then the fresh read). */
        const reason = o.reason ?? (o.outcome === 'conflict' ? MATRIX_COPY.changedElsewhere : 'Refused')
        tracker.set(o.rowId, colId, 'refused', reason)
        if (o.outcome === 'refused' && !quiet) optsRef.current.onRefused?.(reason)
      }
      repaint(o.rowId, colId)
    }
    optsRef.current.onSettled?.({ ok: anyOk || outcomes.every((o) => o.outcome === 'noop'), savedAt })
  }, [tracker, repaint])

  /* ── the one door ───────────────────────────────────────────────────────────────────────── */

  /* The writes in line, one at a time; and each listing's moves by THIS page's applied writes (version → version), so a cell
     edited on the view before an earlier write of this page landed is sent at the version that write left — the same
     person's next edit, never "changed elsewhere" against itself. A move by anyone else is decided by the cell's field
     stamp (`stamps.ts`): applied when its own field is as the person saw it, a conflict when that field moved. */
  const writeChain = useRef<Promise<unknown>>(Promise.resolve())
  const moves = useRef<OwnMoves>(new Map())

  const sendNow = useCallback(async (asked: readonly MatrixWriteCell[] | (() => readonly MatrixWriteCell[]), wopts?: { quiet?: boolean; onSend?: () => void }): Promise<MatrixWriteOutcome[]> => {
    const current = readRef.current
    const quiet = wopts?.quiet === true
    if (!current) return []
    const cells = (typeof asked === 'function' ? asked() : asked).map((c) => rebaseOnOwnMoves(withListing(c, current), moves.current, current))
    if (cells.length === 0) return []
    for (const c of cells) { tracker.set(c.rowId, doorColId(c.coordinateKey, c.cell), 'saving'); repaint(c.rowId, doorColId(c.coordinateKey, c.cell)) }
    wopts?.onSend?.()
    live.begin()
    let covered: number | null = null
    try {
      const first = await patchMatrix(productId, cells, { accountId })
      recordOwnMoves(moves.current, cells, first.results)
      /* A price under a floor in other money: the door asks, the person answers here, and a yes sends those cells once more. */
      const result = await askAgain(cells, first.results, async (words) => (await import('@/app/_shared/limits-ask/askLimits')).askLimits(words), async (again) => {
        const now = again.map((c) => rebaseOnOwnMoves(c, moves.current, current))
        const second = await patchMatrix(productId, now, { accountId })
        recordOwnMoves(moves.current, now, second.results)
        return second.results
      })
      const after = afterLiveWrite(result.results)
      if (after === 'reread') {
        const seqAtReread = live.state.seq
        const ticket = ++readTicket.current
        const again = await fetchMatrix(productId, { accountId, locale })
        if (again.kind === 'live') { commitRead(again.read, ticket); covered = seqAtReread }
      } else if (after === 'restore' && readRef.current) {
        /* A refusal wrote nothing, but the grid EDITED its clone of the cells (the engine's valueSetter): the typed
           number would stay on screen, and the cell's own hover would describe it as saved. Re-commit the stored read
           — a new object, so every cell repaints from fresh clones of what the server holds. */
        commitRead({ ...readRef.current })
      }
      const changed = changedListings(result.results, current)
      for (const c of changed) liveVersions.current.set(c.listingId, Math.max(liveVersions.current.get(c.listingId) ?? -1, c.version))
      mark(result.results, quiet || result.left)
      if (changed.length) {
        /* The other windows of this browser move at once, server stream or not; this tab already holds these versions. */
        const fields = [...new Set(result.results.filter((o) => o.outcome === 'applied').flatMap((o) => FIELDS_OF[o.cell] ?? []))]
        emitInvalidation({ type: 'listing.values_changed', id: current.productId, fields, meta: { source: 'local', productId: current.productId, listings: changed, fields } })
      }
      return [...result.results]
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e)
      const refused = cells.map((c) => ({ rowId: c.rowId, coordinateKey: c.coordinateKey, cell: c.cell, outcome: 'refused' as const, reason, version: c.expectedVersion }))
      /* The server REFUSED the write (a 4xx and its words, checked before anything is written): nothing was stored, and
         that is known — a refusal, said like the door's own; the typed value leaves the grid's clone. Never `unknown`. */
      if (e instanceof MatrixWriteRefused) {
        if (readRef.current) commitRead({ ...readRef.current })
        mark(refused, quiet)
        return refused
      }
      /* No answer (the connection was lost), or the server FAILED (a 5xx: part of the write may be stored): an UNKNOWN
         outcome, never a refusal. The cells say so, and the Matrix reads again at once — that read (it starts after the
         failure) shows what the server holds and answers the marks; while the server stays down it fails and they stay. */
      const failedAt = readTicket.current
      const why = e instanceof MatrixWriteUncertain
        ? `The server failed (HTTP ${e.status}) — reading the Matrix again to see whether this saved. (${reason})`
        : `Connection lost — refresh to see whether this saved. (${reason})`
      for (const c of cells) {
        const colId = doorColId(c.coordinateKey, c.cell)
        tracker.set(c.rowId, colId, 'unknown', why)
        unanswered.current.set(`${c.rowId}|${colId}`, { rowId: c.rowId, colId, failedAt })
        repaint(c.rowId, colId)
      }
      optsRef.current.onSettled?.({ ok: false, savedAt: new Date().toISOString() })
      live.request()
      return refused.map((o) => ({ ...o, reason: why }))
    } finally {
      live.end(covered)
    }
  }, [productId, accountId, locale, tracker, repaint, mark, commitRead, live])

  /* Everything that moves or reads the cells for a change — a cell write, a verb's preview, its run, its revert — waits
     its turn in ONE line. `counts`: a write, a run or a revert (Publish waits for them); a preview only reads. */
  const inFlight = useRef(0)
  const inLine = useCallback(<T,>(task: () => Promise<T>, counts = true): Promise<T> => {
    if (counts) inFlight.current += 1
    const run = writeChain.current.then(task, task)
    const settle = () => { if (counts) inFlight.current -= 1 }
    run.then(settle, settle)
    writeChain.current = run.catch(() => undefined)
    return run
  }, [])
  const write = useCallback((cells: readonly MatrixWriteCell[] | (() => readonly MatrixWriteCell[]), wopts?: { quiet?: boolean; onSend?: () => void }): Promise<MatrixWriteOutcome[]> =>
    inLine(() => sendNow(cells, wopts)), [inLine, sendNow])
  const settled = useCallback((): Promise<void> => writeChain.current.then(() => undefined), [])
  const pending = useCallback((): number => inFlight.current, [])

  /* ── verbs: preview → apply → revert, in line with the writes ───────────────────────────── */

  const previewVerbRun = useCallback((req: MatrixVerbRequest): Promise<VerbPreview> => inLine(async () => {
    if (!readRef.current) throw new Error('The Matrix has not loaded')
    const res = await fetch(`${getBackendUrl()}${MATRIX_ENDPOINTS.verbs(productId)}`, {
      method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...req, commit: false }),
    })
    const body = await res.json().catch(() => null)
    if (!res.ok) throw new Error((body as { message?: string } | null)?.message ?? `The verb preview was refused (HTTP ${res.status})`)
    return body as VerbPreview
  }, false), [productId, inLine])

  /** A run or a revert: sent in its turn, its moves recorded as this page's own, then the cells read again. */
  const runInLine = useCallback((send: () => Promise<Response>, refusal: string, valueOf: (o: MatrixWriteOutcome) => unknown) => inLine(async () => {
    const asked = readRef.current
    if (!asked) throw new Error('The Matrix has not loaded')
    live.begin()
    let covered: number | null = null
    try {
      const res = await send()
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error((body as { message?: string } | null)?.message ?? `${refusal} (HTTP ${res.status})`)
      const answer = body as { operation?: VerbOperation; results?: MatrixWriteOutcome[] } | null
      recordServerMoves(moves.current, asked, answer?.results ?? [], valueOf)
      const seqAtReread = live.state.seq
      const ticket = ++readTicket.current
      const again = await fetchMatrix(productId, { accountId, locale })
      if (again.kind === 'live') { commitRead(again.read, ticket); covered = seqAtReread }
      return answer
    } finally {
      live.end(covered)
    }
  }), [inLine, productId, accountId, locale, commitRead, live])

  const applyVerbRun = useCallback(async (preview: VerbPreview): Promise<VerbOperation & { results?: readonly MatrixWriteOutcome[] }> => {
    // What the run wrote on each cell: the preview's own value there.
    const valueOf = (o: MatrixWriteOutcome) => preview.changes.find((c) => c.rowId === o.rowId && c.coordinateKey === o.coordinateKey)?.to
    const answer = await runInLine(() => fetch(`${getBackendUrl()}${MATRIX_ENDPOINTS.verbs(productId)}`, {
      method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ params: { verb: preview.verb }, targets: preview.changes.map((c) => ({ rowId: c.rowId, coordinateKey: c.coordinateKey })), commit: true, preview }),
    }), 'The verb was refused', valueOf)
    return { ...answer!.operation!, results: answer!.results }
  }, [productId, runInLine])

  const revert = useCallback(async (op: VerbOperation): Promise<VerbOperation & { results?: readonly MatrixWriteOutcome[] }> => {
    // A revert puts back what each cell held before the run: the page records the move, and a later stamp is taken again.
    const answer = await runInLine(() => fetch(`${getBackendUrl()}${MATRIX_ENDPOINTS.revert(productId, op.id)}`, { method: 'POST', credentials: 'include' }), 'The revert was refused', () => undefined)
    // The server's answer (`{ operation, results }`): an Undo counts what was put back, never what was asked for.
    return answer?.operation ? { ...answer.operation, results: answer.results } : { ...op, applied: 0, refused: 0, results: [] }
  }, [productId, runInLine])

  const cellsOf = useCallback((rowId: string, key: CoordinateKey): MatrixCells | null => byRow.current.get(rowId)?.cells[key] ?? null, [])
  const rowOf = useCallback((rowId: string): MatrixRowRead | null => byRow.current.get(rowId) ?? null, [])
  const savedCellsOf = useCallback((rowId: string, key: CoordinateKey): MatrixCells | null =>
    readRef.current?.rows.find((r) => r.id === rowId)?.cells[key] ?? null, [])

  const status: MatrixState['status'] = probe?.kind === 'error' ? 'error' : read ? 'ready' : 'loading'
  return {
    read,
    status,
    reloading,
    error: probe?.kind === 'error' ? probe.message : null,
    reload,
    refresh: live.request,
    write,
    settled,
    pending,
    previewVerbRun,
    applyVerbRun,
    revert,
    cellsOf,
    savedCellsOf,
    rowOf,
  }
}
