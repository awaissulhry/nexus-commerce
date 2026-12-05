'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FILE_KINDS, type FileKind } from '../../../record-panels/model'
import { viewerShow, type ViewerFile } from '../popups/model'
import type { OrderFile } from './model'
import { isInvoiceFile } from './model' // owr-s2-41 step 2: "Open Money" on an invoice's paper
import { readFromStore } from '../../../record-panels/store'

/**
 * F-OP-127 (order page plan N7 "files like Gmail"; 10-order-page §9.3) — the ONE viewer of the order's files, walked like a mail
 * client's: ← / → over every file the reader may open in display order (photos AND PDFs; "3 of 7"), each fetched through the order's
 * own open route only when it is shown (its bytes once, kept as a blob address while the viewer is open); a body-data file shows a lock
 * card and loads only when the person asks ("Open — this opening is recorded": the open route records it); Download is asked at the
 * click (mode download); a file no browser draws (Word, Excel, a ZIP …) shows its card with Download. Esc closes and the focus goes
 * back to the card that opened it. The container (use-order-files) gives it the files and the route; the body draws `viewer`.
 */

/**
 * owr-s2-39a (S1's ask 2026-12-01 09:19, owr-s1-21; prototype dl.js:22 "File n of m · <who> · <day>"): an order's file as the viewer opens
 * it, with what the files read ALREADY says of it — who added it (`addedBy`: a person or the customer by name, the floor never by a
 * worker's name; office only — absent on the portal's read) and when (`at`). Additive: the viewer's own ViewerFile stays as it is (S1's).
 */
export type OrderViewerFile = ViewerFile & { readonly addedBy?: OrderFile['addedBy']; readonly at?: string }

export interface OrderViewerModel {
  readonly files: readonly OrderViewerFile[]
  readonly index: number
  readonly returnTo: HTMLElement | null
}

/** The order's open route: a signed address of one file (inline for a picture or a PDF; the opening of body data is recorded there). */
export type OpenRoute = (fileId: string, mode: 'preview' | 'download') => Promise<{ readonly mode: 'inline' | 'download'; readonly url: string; readonly headers: Readonly<Record<string, string>>; readonly expiresAt: string }>

const KINDS: readonly string[] = FILE_KINDS
const kindOf = (file: Pick<OrderFile, 'kind'>): FileKind => (KINDS.includes(file.kind) ? (file.kind as FileKind) : 'ATTACHMENT')

const NONE_FAILED: ReadonlySet<string> = new Set()

/**
 * The walk as the viewer reads it: every listed file in display order (worksheets open by their own route, never in the walk); its
 * source once fetched; body data locked until opened here. F-OF-104: `failed` — the files whose open failed (the viewer says so with
 * Try again; nothing is asked again by itself).
 */
export function viewerFilesOf(files: readonly OrderFile[], sources: ReadonlyMap<string, string | Uint8Array>, opened: ReadonlySet<string>, failed: ReadonlySet<string> = NONE_FAILED): OrderViewerFile[] {
  return files.map((file) => ({
    id: file.id,
    name: file.name,
    contentType: file.contentType,
    kind: kindOf(file),
    sizeBytes: file.sizeBytes,
    status: 'AVAILABLE' as const,
    quarantineReason: null,
    src: sources.get(file.id) ?? null,
    downloadHref: null,
    mayOpen: true,
    messageId: file.inThread?.messageId ?? null,
    versionNo: file.versionNo,
    locked: file.bodyData && !opened.has(file.id),
    ...(failed.has(file.id) ? { failed: true } : {}), // F-OF-104
    // owr-s2-39a (S1's ask): who added it and when — the read's own facts, nothing new is read.
    ...(file.addedBy !== undefined ? { addedBy: file.addedBy } : {}),
    at: file.at,
  }))
}

/**
 * owr-s2-41 step 2 (S1's yes, LF2/shared-asks.md 2026-12-01 09:44; prototype dl.js:80 `fileViewer` mfoot) — the design's acts on the file
 * the ONE viewer shows, in the design's order:
 *   details   "Versions and details…" — the order's own file whose card menu holds the design's per-file window (FileDetailsWindow,
 *             owr-s2-13; the design's `e.doc`); `details(file)` is the card's own rule (cardMenuOf over orderFileActsOf), never a second one
 *   money     "Open Money" — an invoice's paper (the design's `e.inv`): the order's Money tab, where the page has one (`money`)
 *   zoom      owr-s1-32 (the full list's row 2, the Owner's 1A 2026-12-02: the words "Zoom…", the window draws no scan code): a line's
 *             design page (the design's `e.open`, first in its foot) — the host's own big page window (S2's BigPage, on the page's print
 *             read); `zoom(file)` is the host's: only a file that IS one of the read's pages (the read answers only who prints or the
 *             order's designer).
 *   measurements owr-s4-f9 (OFFICE-ORDERS row 55; dl.js:20, :80 "Open the measurements…"; the lead 12-05 pick A): a rider's measurement
 *             file of a line — no measurement window on the order page, so the rider's measurement profile page in a new tab; `measurements`
 *             is the host's and is given ONLY to a reader who may read measures (body measures are personal data): without it, no act.
 * A file the read does not list (null) gets none.
 */
export type OrderViewerAct = 'zoom' | 'measurements' | 'details' | 'money'
export function orderViewerActsOf(file: OrderFile | null | undefined, may: { readonly details: (file: OrderFile) => boolean; readonly money: boolean; readonly zoom?: (file: OrderFile) => boolean; readonly measurements?: (file: OrderFile) => boolean }): OrderViewerAct[] {
  if (!file) return []
  const out: OrderViewerAct[] = []
  if (may.zoom?.(file)) out.push('zoom')
  if (may.measurements?.(file)) out.push('measurements') // owr-s4-f9 (row 55): the design's `e.open` slot for a measurement sheet
  if (may.details(file)) out.push('details')
  if (may.money && isInvoiceFile(file)) out.push('money')
  return out
}

/** Whether the viewer fetches a file when it is shown: a photo or a PDF it draws, not locked, not fetched yet. */
export const fetchesOf = (file: ViewerFile, sources: ReadonlyMap<string, unknown>): boolean => !file.locked && /* F-OF-104 (F7-B1): never again by itself */ !file.failed && !sources.has(file.id) && (viewerShow(file) === 'photo' || viewerShow(file) === 'pdf')

export function useOrderFileViewer(input: { readonly files: readonly OrderFile[] | null; readonly open: OpenRoute | null; readonly onProblem?: (key: string) => void }) {
  const { files, open } = input
  const [at, setAt] = useState<{ index: number; returnTo: HTMLElement | null } | null>(null)
  const [sources, setSources] = useState<ReadonlyMap<string, string | Uint8Array>>(new Map())
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  // F-OF-104 (F7-B1): a failed open is a state of its file ("The file could not be opened · Try again"), never a loop of asks.
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set())
  const asking = useRef(new Set<string>())
  const blobs = useRef<string[]>([])
  const onProblem = useRef(input.onProblem)
  onProblem.current = input.onProblem
  // F-OF-104 (F7-B1): the walk is made again only when what it shows changes (a new list every render re-ran the fetch).
  const list = useMemo(() => viewerFilesOf(files ?? [], sources, opened, failed), [files, sources, opened, failed])
  const current = at ? list[Math.max(0, Math.min(list.length - 1, at.index))] : undefined

  /** The file's bytes through the open route, once: a picture as a blob address, a PDF as its bytes. */
  const fetchOne = useCallback(
    async (file: ViewerFile) => {
      if (!open || asking.current.has(file.id)) return
      asking.current.add(file.id)
      try {
        const answer = await open(file.id, 'preview')
        const bytes = await readFromStore({ method: 'GET', url: answer.url, headers: { ...answer.headers }, expiresAt: answer.expiresAt })
        let source: string | Uint8Array = bytes
        if (viewerShow(file) === 'photo') {
          source = URL.createObjectURL(new Blob([bytes], { type: file.contentType }))
          blobs.current.push(source)
        }
        setSources((known) => new Map(known).set(file.id, source))
      } catch {
        // F-OF-104 (F7-B1): the viewer says it on the file, with Try again (no notice that re-draws the page and asks again).
        setFailed((known) => new Set(known).add(file.id))
      } finally {
        asking.current.delete(file.id)
      }
    },
    [open],
  )

  // The file shown is fetched when it needs to be (never a locked one: that waits for its Open).
  useEffect(() => {
    if (current && fetchesOf(current, sources)) void fetchOne(current)
  }, [current, sources, fetchOne])

  // Closed: the blob addresses go, and a body-data file is locked again (it never loads by itself the next time).
  const close = useCallback(() => {
    setAt(null)
    for (const url of blobs.current) URL.revokeObjectURL(url)
    blobs.current = []
    setSources(new Map())
    setOpened(new Set())
    setFailed(new Set()) // F-OF-104: opened again later, a file is asked again
  }, [])
  useEffect(() => close, [close])

  return {
    model: at && list.length > 0 ? ({ files: list, index: at.index, returnTo: at.returnTo } satisfies OrderViewerModel) : null,
    /** Open the viewer at this file (the card that opened it gets the focus back). */
    openAt: (fileId: string, returnTo: HTMLElement | null) => {
      const index = list.findIndex((file) => file.id === fileId)
      if (index >= 0) setAt({ index, returnTo })
    },
    onIndex: (index: number) => setAt((known) => (known ? { ...known, index } : known)),
    onClose: close,
    /** F-OF-104 (F7-B1): "Try again" on a file whose open failed — asked once more, by the person. */
    onRetry: (fileId: string) =>
      setFailed((known) => {
        const left = new Set(known)
        left.delete(fileId)
        return left
      }),
    /** Body data: the person asks it — the open route records the opening — then it is shown. */
    onOpenLocked: (fileId: string) => {
      const file = list.find((entry) => entry.id === fileId)
      if (!file) return
      setOpened((known) => new Set(known).add(fileId))
      if (viewerShow(file) === 'photo' || viewerShow(file) === 'pdf') void fetchOne({ ...file, locked: false })
      else void open?.(fileId, 'preview').catch(() => onProblem.current?.('order.openFailed'))
    },
  }
}
