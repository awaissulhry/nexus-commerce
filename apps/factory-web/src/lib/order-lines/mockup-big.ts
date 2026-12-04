'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import type { ApiClient } from '../api/client'
import { viewerShow, type ViewerFile } from '../record-thread/popups/model'
import { downloadLink } from '../../record-panels/api'
import { FILE_KINDS, type FileKind, type QuarantineReason, QUARANTINE_REASONS } from '../../record-panels/model'
import { readFromStore } from '../../record-panels/store'
import { saveBytes } from './save-bytes'

/**
 * owr-s4-f2b: moved here word for word from portal/customer/orders/ (S2's yes) — the office's prices page opens a line's mockup too.
 * owr-s2-19 step 2 ("Open big"; prototype ui.js:231 mockViewer `mk-stage` "Open big" → the mockup window, rec.js:370 the line's picture
 * "Open the mockup of line N") — the portal order page opens a line's design file big in the ONE file viewer (S1's
 * lib/record-thread FileViewer: called, never copied). The file is the line's own `mockup.fileId` (owr-s2-9c #2353: the order's newest
 * ARTWORK file of that line, shared with THIS customer, available, past the content wall) — never an id typed or taken elsewhere:
 *
 *   facts    GET /files/:fileId — its name, type, size and state (files.read, record scope: the partner's own shared file only)
 *   bytes    GET /files/:fileId/download — the 60-second address, read once while the viewer is open (a picture as a blob address,
 *            a PDF as its bytes); a file no browser draws shows the viewer's card with Download
 *   Download asked at the click (the same route), saved under the file's own name
 * A failed read is a state of the file in the viewer ("The file could not be opened · Try again"), never asked again by itself.
 * Closed: the blob address goes; a late answer of an earlier opening is dropped.
 */

const metaSchema = z.object({
  file: z.object({
    id: z.string(),
    originalName: z.string(),
    contentType: z.string(),
    sizeBytes: z.number(),
    kind: z.string(),
    status: z.string(),
    quarantineReason: z.string().nullable().optional(),
    versionNo: z.number().int().optional(),
  }),
})
type FileMeta = z.infer<typeof metaSchema>['file']

/** GET /files/:fileId — the file's own facts through its own walls. */
export function readFileFacts(api: ApiClient, fileId: string): Promise<{ file: FileMeta }> {
  return api.get(`/files/${encodeURIComponent(fileId)}`, { schema: metaSchema })
}

/** The type a name says, until the file's facts are read (a PDF, a picture; anything else: a card). */
export function typeOfName(name: string): string {
  const ext = (name.split('.').pop() ?? '').toLowerCase()
  if (ext === 'pdf') return 'application/pdf'
  if (ext === 'png') return 'image/png'
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'gif') return 'image/gif'
  return 'application/octet-stream'
}

const KINDS: readonly string[] = FILE_KINDS
const REASONS: readonly string[] = QUARANTINE_REASONS

/** The one file as the viewer reads it: its facts once read (else the line's mockup name), its source once fetched, failed when it failed. */
export function viewerFileOf(input: { readonly fileId: string; readonly name: string; readonly meta: FileMeta | null; readonly src: string | Uint8Array | null; readonly failed: boolean }): ViewerFile {
  const { fileId, name, meta, src, failed } = input
  const status = meta?.status === 'QUARANTINED' ? 'QUARANTINED' : 'AVAILABLE'
  return {
    id: fileId,
    name: meta?.originalName ?? name,
    contentType: meta?.contentType ?? typeOfName(name),
    kind: meta && KINDS.includes(meta.kind) ? (meta.kind as FileKind) : 'DOCUMENT',
    sizeBytes: meta?.sizeBytes ?? 0,
    status,
    quarantineReason: meta?.quarantineReason && REASONS.includes(meta.quarantineReason) ? (meta.quarantineReason as QuarantineReason) : null,
    src,
    downloadHref: null,
    mayOpen: true,
    versionNo: meta?.versionNo ?? null,
    ...(failed ? { failed: true } : {}),
  }
}

/** What the page draws: the viewer's one file and where the focus goes back; null: closed. */
export interface MockupBigModel {
  readonly files: readonly ViewerFile[]
  readonly returnTo: HTMLElement | null
}

interface Shown {
  readonly fileId: string
  readonly name: string
  readonly returnTo: HTMLElement | null
  readonly meta: FileMeta | null
  readonly src: string | Uint8Array | null
  readonly failed: boolean
}

export function useMockupBig(api: ApiClient, onProblem?: (key: string) => void) {
  const [shown, setShown] = useState<Shown | null>(null)
  const ticket = useRef(0)
  const blob = useRef<string | null>(null)
  const problem = useRef(onProblem)
  problem.current = onProblem

  const release = () => {
    if (blob.current) URL.revokeObjectURL(blob.current)
    blob.current = null
  }

  const bytesOf = useCallback(
    async (fileId: string) => {
      const { download } = await downloadLink(api, fileId)
      return readFromStore({ method: 'GET', url: download.url, headers: download.headers ?? {}, expiresAt: download.expiresAt })
    },
    [api],
  )

  /** Read the file's facts, then (a picture or a PDF that is not held) its bytes — for THIS opening only. */
  const run = useCallback(
    async (fileId: string, name: string) => {
      const mine = ++ticket.current
      const still = () => ticket.current === mine
      try {
        const { file: meta } = await readFileFacts(api, fileId)
        if (!still()) return
        if (meta.status !== 'AVAILABLE' && meta.status !== 'QUARANTINED') throw new Error('not available')
        setShown((current) => (current && current.fileId === fileId ? { ...current, meta } : current))
        const file = viewerFileOf({ fileId, name, meta, src: null, failed: false })
        const show = viewerShow(file)
        if (show !== 'photo' && show !== 'pdf') return
        const bytes = await bytesOf(fileId)
        if (!still()) return
        let src: string | Uint8Array = bytes
        if (show === 'photo') {
          release()
          src = URL.createObjectURL(new Blob([bytes], { type: file.contentType }))
          blob.current = src
        }
        setShown((current) => (current && current.fileId === fileId ? { ...current, src } : current))
      } catch {
        if (still()) setShown((current) => (current && current.fileId === fileId ? { ...current, failed: true } : current))
      }
    },
    [api, bytesOf],
  )

  const close = useCallback(() => {
    ticket.current += 1
    release()
    setShown(null)
  }, [])
  useEffect(() => close, [close])

  return {
    model: shown ? ({ files: [viewerFileOf(shown)], returnTo: shown.returnTo } satisfies MockupBigModel) : null,
    /** Open the line's mockup big: its own `mockup.fileId` and name (the picture that opened it gets the focus back). */
    open: (file: { readonly fileId: string; readonly name: string }, returnTo: HTMLElement | null) => {
      release()
      setShown({ fileId: file.fileId, name: file.name, returnTo, meta: null, src: null, failed: false })
      void run(file.fileId, file.name)
    },
    onClose: close,
    /** "Try again" on a file whose open failed: asked once more, by the person. */
    onRetry: (fileId: string) => {
      if (!shown || shown.fileId !== fileId) return
      setShown({ ...shown, meta: null, src: null, failed: false })
      void run(fileId, shown.name)
    },
    /** Download asked at the click: the bytes through the files' own route, saved under the file's name. */
    onDownload: (fileId: string) => {
      if (!shown || shown.fileId !== fileId) return
      const file = viewerFileOf(shown)
      bytesOf(fileId)
        .then((bytes) => saveBytes(file.name, bytes, file.contentType))
        .catch(() => problem.current?.('docs.downloadFailed'))
    },
  }
}
