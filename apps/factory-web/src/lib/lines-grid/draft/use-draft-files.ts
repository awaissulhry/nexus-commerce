'use client'

import { useMemo, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../api/client'
import type { CellFile } from '../../files-cell/model'
import { useCellFiles } from '../../files-cell/use-cell-files'
import type { FilesDoor } from '../../files-cell/view/FilesWindow'
import type { UploadRow } from '../../order-draft/view/files'
import { actRefusalOf } from '../../record-thread/files-view/use-tile-removal'
import { cellFilesOf, gridFilesOf, takenOutBy, type DraftGridRequest, type GridFile } from './model'

/** The files' own routes of a door (session 3: `…/files/:id/rename | versions | remove | put-back`). */
export interface FileRoutes {
  readonly rename: (file: GridFile, name: string) => Promise<unknown>
  readonly replace: (file: GridFile, next: File) => Promise<unknown>
  readonly remove: (file: GridFile) => Promise<unknown>
  readonly putBack: (fileId: string) => Promise<unknown>
}

export interface DraftFilesInput {
  readonly api: ApiClient
  /** The request's own call for the small pictures of its files; null: there is no draft yet. */
  readonly route: string | null
  readonly request: (DraftGridRequest & { readonly status: string }) | null
  /** Nothing changes here now (a preview, offline, a closed order). */
  readonly held: boolean
  readonly routes: FileRoutes
  /** The draft's own way out for a file (its version and who saved it move with it); a sent order: its size sheets only. */
  readonly onTakeOut: (file: GridFile) => void
  /** Reads the draft again after an act. */
  readonly again: () => Promise<unknown>
  /** The words for a fault (no network, a store that does not answer); a refusal says the server's own sentence. */
  readonly failure: (error: unknown) => string
}

export interface DraftFiles {
  readonly withPictures: (files: readonly CellFile[]) => CellFile[]
  readonly door: Omit<FilesDoor, 'onFiles' | 'onDownloadAll'>
  /** A file going up in place of another, and what did not work: shown in the files window with the uploads. */
  readonly going: readonly UploadRow[]
}

/**
 * Session 2 PR 4 (pr4-list 1; "files like Gmail") — the files of a Draft / Sent order's lines in the grid, both doors: small pictures in
 * one call, View, Download, Rename, Replace, Remove and Put back. The server's `canChange` decides each button (model.ts cellFilesOf); a
 * refusal comes back in its words and stays in the window. On a draft, Remove is the draft's own route: the file is kept, "Put back"
 * brings it back.
 */
export function useDraftFiles(input: DraftFilesInput): DraftFiles {
  const { api, route, request, held, routes, onTakeOut, again, failure } = input
  const rows = useMemo(() => {
    // A file of the whole order stands alone: the Files tab shows its picture.
    const byLine = new Map<string, GridFile[]>()
    for (const file of request ? gridFilesOf(request) : []) byLine.set(file.lineId ?? file.id, [...(byLine.get(file.lineId ?? file.id) ?? []), file])
    return [...byLine.values()].map((files) => cellFilesOf({ files, removedFiles: [] }, false))
  }, [request])
  const reads = useCellFiles(api, rows, route)
  const [going, setGoing] = useState<readonly UploadRow[]>([])

  // The server's own sentence for a refusal (a closed order, a file the factory took out), else the host's words for a fault.
  const wordsOf = (error: unknown): string => {
    const refusal = actRefusalOf(error)
    return refusal.why === 'words' ? refusal.words : failure(error)
  }
  const fileOf = (id: string) => (request ? gridFilesOf(request).find((file) => file.id === id) : undefined)
  const act = (file: Pick<CellFile, 'id' | 'name'>, lineId: string | null, run: () => Promise<unknown>, goesUp = false) => {
    const row: UploadRow = { key: newIdempotencyKey(), part: 'REFERENCE', lineId, name: file.name ?? '', state: 'uploading' }
    // What an earlier try said about this line's files is answered by this one.
    setGoing((before) => [...before.filter((entry) => entry.lineId !== lineId || entry.state === 'uploading'), ...(goesUp ? [row] : [])])
    void run()
      .then(() => setGoing((before) => before.filter((entry) => entry.key !== row.key)))
      .catch((error: unknown) => setGoing((before) => [...before.filter((entry) => entry.key !== row.key), { ...row, state: 'failed', failure: wordsOf(error) }]))
      .finally(() => void again())
  }
  const door: DraftFiles['door'] = held
    ? reads.door
    : {
        ...reads.door,
        onRename: (cell, name) => {
          const file = fileOf(cell.id)
          if (file) act(cell, file.lineId, () => routes.rename(file, name))
        },
        onReplace: (cell, next) => {
          const file = fileOf(cell.id)
          if (file) act({ id: cell.id, name: next.name }, file.lineId, () => routes.replace(file, next), true)
        },
        onRemove: (cell) => {
          const file = fileOf(cell.id)
          if (!file) return
          if (takenOutBy(file, request!.status) === 'draft') onTakeOut(file)
          else act(cell, file.lineId, () => routes.remove(file))
        },
        onPutBack: (cell) => act(cell, request?.removedFiles?.find((file) => file.id === cell.id)?.lineId ?? null, () => routes.putBack(cell.id)),
      }
  return { withPictures: reads.withPictures, door, going }
}
