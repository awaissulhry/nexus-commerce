'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { browserAddress } from '../../../lib/api/browser-address'
import type { FilesViewActions } from '../../../lib/record-thread/files-view/view/FilesView'
import { actHeld, orderFilesOf, orderSectionsOf, orderShownFilesOf, type DetailStep, type FileActWindow, type FileActsState, type OrderFile, type OrderFilesModel, type OrderFilesRead } from '../../../lib/record-thread/files-view/model'
import { useFilePreviews, type PreviewAnswer } from '../../../lib/record-thread/files-view/use-file-previews'
import { actRefusalOf, removedStateOf, useTileRemoval, type RemovedRaw } from '../../../lib/record-thread/files-view/use-tile-removal'
import type { RemovedFile } from '../../../lib/record-thread/files-view/tiles'
import { fetchRemovedOrderFiles, previewPortalFile, putBackPortalFile, removePortalFile, renamePortalFile, replacePortalFile } from './api'

/**
 * s3-files (owner round 12-17, N11 + N31 "Files like Gmail"; contract § 3, § 4; picture 15, 16) — the portal's side of the ONE files list
 * (the body is lib/record-thread/files-view's, its customer face): the tick boxes (Download N · Remove N), "Removed (n)" (`?removed=true`)
 * with Put back, Remove with "File removed · Undo", Rename… (today's window) and Replace… (the versions window: a new version) on YOUR
 * own files — only where the read's `canChange` says yes (absent: nothing) —, and the tiles' previews (the generic preview route, a
 * picture's or a PDF's page 1; never a measurement sheet: that route records an opening). Every act on its portal route; the list read
 * again after each.
 */
export function usePortalFileTiles(input: { readonly api: ApiClient; readonly orderId: string; readonly read: OrderFilesRead | null; readonly reload: () => void; /** a preview session, offline: no act */ readonly held: string | null; /** a Draft / Sent order: the request read's own removed files; absent: the order's `?removed=true` read */ readonly removedFiles?: readonly RemovedRaw[] }): { readonly model: Partial<OrderFilesModel>; readonly actions: FilesViewActions } {
  const { api, orderId, read } = input
  const given = input.removedFiles
  const readsRemoved = given === undefined
  const latest = useRef(input)
  latest.current = input
  const [selected, setSelected] = useState<readonly string[]>([])
  const [notice, setNotice] = useState<FileActsState['notice']>(null)
  const [window, setWindow] = useState<FileActWindow | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<FileActsState['problem']>(null)

  // "Removed (n)": read again with each read of the list (each act reads the list again).
  const [removed, setRemoved] = useState<{ readonly files: readonly RemovedFile[]; readonly problem: boolean } | null>(null)
  const turn = useRef(0)
  useEffect(() => {
    if (!read || !readsRemoved) return
    const mine = ++turn.current
    fetchRemovedOrderFiles(api, orderId)
      .then((answer) => mine === turn.current && setRemoved(removedStateOf({ files: answer.groups.flatMap((group) => group.files) })))
      .catch((error: unknown) => mine === turn.current && setRemoved(removedStateOf({ failed: isApiError(error) && (error.kind === 'unavailable' || error.kind === 'internal') ? 'passing' : 'quiet' })))
  }, [api, orderId, read, readsRemoved])

  const removal = useTileRemoval({
    remove: input.held ? null : (fileId) => removePortalFile(api, fileId),
    putBack: input.held ? null : (fileId) => putBackPortalFile(api, fileId),
    reload: () => latest.current.reload(),
    notify: setNotice,
    onRemoved: (fileIds) => setSelected((now) => now.filter((id) => !fileIds.includes(id))),
  })

  // The tiles' previews: a picture, or page 1 of a small PDF (previewedFilesOf).
  const listed = useMemo(() => (read ? previewedFilesOf(read) : null), [read])
  const previews = useFilePreviews({ files: listed, ask: (fileIds) => Promise.all(fileIds.map((fileId) => previewOf(api, fileId, listed))) })

  const fileOf = (fileId: string) => (latest.current.read ? orderFilesOf(latest.current.read).find((file) => file.id === fileId) : undefined)
  const act = async (run: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await run()
    } catch (error) {
      const refusal = isApiError(error) && error.kind === 'conflict' ? actRefusalOf(error) : null // a closed order: the server's sentence, never "try again"
      setProblem(refusal?.why === 'words' ? { key: 'acts.problem.words', params: { detail: refusal.words } } : isApiError(error) && error.kind === 'not_found' ? { key: 'acts.problem.notFound' } : isApiError(error) && error.kind === 'forbidden' ? { key: 'acts.problem.forbidden' } : { key: 'acts.problem.failed' })
    } finally {
      setBusy(false)
      latest.current.reload()
    }
  }

  const actions: FilesViewActions = {
    onOrderSelect: setSelected,
    onOrderVisible: previews.visible,
    onOrderPreviewFailed: previews.stale,
    onTilesRemove: (fileIds) => {
      setNotice(null)
      removal.remove(fileIds)
    },
    ...(input.held === null ? { onPutBack: removal.putBack } : {}), // a preview, offline: no Put back, no Undo
    onActNoticeDismiss: () => setNotice(null),
    onTileAct: (which, fileId) => {
      const file = fileOf(fileId)
      if (!file || latest.current.held) return
      setNotice(null)
      setProblem(null)
      if (which === 'rename') setWindow({ kind: 'rename', items: [{ id: file.id, name: file.name, version: file.version ?? file.versionNo, visibility: ['PARTNER'], versions: file.versions ?? 1, versionNo: file.versionNo }], name: file.name })
      else if (which === 'replace') setWindow({ kind: 'details', fileId: file.id, name: '', reason: '', only: 'versions' })
    },
    onActChange: (next) => {
      setProblem(null)
      setWindow(next)
    },
    onActClose: () => {
      if (busy) return
      setProblem(null)
      setWindow(null)
    },
    onActSubmit: () => {
      const asked = window
      if (!asked || asked.kind !== 'rename' || busy || actHeld(asked)) return
      void act(async () => {
        await renamePortalFile(api, asked.items[0].id, asked.name.trim())
        setNotice({ ns: 'record-thread-files-view', key: 'acts.done.renamed', tone: 'success' })
        setWindow(null)
      })
    },
    onActDetail: (step: DetailStep, picked?: File) => {
      const asked = window
      if (!asked || asked.kind !== 'details' || step !== 'version' || !picked || busy) return
      const file = fileOf(asked.fileId)
      if (!file) return
      void act(async () => {
        const made = await replacePortalFile(api, file.id, picked, asked.name.trim().slice(0, 120) || file.name)
        setNotice(made.status === 'AVAILABLE' ? { ns: 'record-thread-files-view', key: 'acts.done.version', tone: 'success' } : { ns: 'record-thread-files-view', key: 'upload.heldTitle', params: { count: 1 }, tone: 'warning' })
        setWindow((now) => (now?.kind === 'details' && now.fileId === file.id ? { ...now, fileId: made.id, name: '' } : now))
      })
    },
  }
  const known = new Set(read ? orderFilesOf(read).map((file) => file.id) : [])
  return {
    model: {
      selected: selected.filter((id) => known.has(id)),
      previews: previews.previews,
      removed: given ? removedStateOf({ files: given }) : removed,
      undo: removal.undo,
      moving: removal.moving,
      acts: { window, busy, problem, notice, party: null },
      busy,
      readOnly: input.held !== null,
    },
    actions,
  }
}

/**
 * The tiles that are asked a preview: every shown file but a library document (it opens as before) and a measurement sheet — the preview
 * route records an opening of it (files.measurementSheetOpened), and a tile scrolled into view is none: its icon and word only, opened by a
 * press.
 */
export const previewedFilesOf = (read: OrderFilesRead): OrderFile[] => orderShownFilesOf(orderSectionsOf(read, 'customer')).filter((file) => !file.documentWords && file.category !== 'MEASUREMENTS' && !file.bodyData)

/** One tile's preview through the generic preview route: a picture as it is, a PDF's page 1 drawn here (≤ 3 MiB), else its kind. */
export async function previewOf(api: ApiClient, fileId: string, files: readonly { readonly id: string; readonly contentType: string; readonly sizeBytes: number; readonly versionNo: number }[] | null): Promise<PreviewAnswer> {
  const file = files?.find((one) => one.id === fileId)
  const versionNo = file?.versionNo ?? 1
  const kind = file?.contentType.startsWith('image/') ? 'PICTURE' : file?.contentType === 'application/pdf' ? 'PDF' : 'OTHER'
  if (kind === 'OTHER') return { fileId, versionNo, kind, small: null, pdfDrawable: false, inline: null, later: false }
  try {
    const link = await previewPortalFile(api, fileId)
    return kind === 'PICTURE'
      ? { fileId, versionNo, kind, small: { url: browserAddress(link.url), expiresAt: link.expiresAt }, pdfDrawable: false, inline: null, later: false }
      : { fileId, versionNo, kind, small: null, pdfDrawable: true, inline: { url: link.url, expiresAt: link.expiresAt }, later: false }
  } catch {
    return { fileId, versionNo, kind, small: null, pdfDrawable: false, inline: null, later: false, never: true }
  }
}
