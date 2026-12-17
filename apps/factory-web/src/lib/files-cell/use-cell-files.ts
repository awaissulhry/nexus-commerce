'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import type { ApiClient } from '../api/client'
import { saveBytes } from '../order-lines/save-bytes'
import { queueOf } from '../record-thread/files-view/use-file-previews'
import { downloadLink } from '../../record-panels/api'
import { readFromStore } from '../../record-panels/store'
import { cellFacesOf, fileSignOf, type CellFile } from './model'
import { pictureReader, type PictureAnswer } from './pictures'
import type { FilesDoor } from './view/FilesWindow'

/** Without the record's own call a picture is the file itself: only of small ones. */
const WHOLE_MAX_BYTES = 3 * 1024 * 1024
const ASKED_AT_ONCE = 4

const address = z.object({ url: z.string(), expiresAt: z.string() })
const previewsSchema = z.object({ previews: z.array(z.object({ fileId: z.string(), small: address.nullable(), later: z.boolean(), never: z.boolean().optional() })) })

/** The pictures of many files in the record's one call (its own walled list; never the original). */
const askRecord = (api: ApiClient, route: string, fileIds: readonly string[]): Promise<PictureAnswer[]> =>
  api.post(route, { body: { fileIds: [...fileIds] }, schema: previewsSchema }).then(({ previews }) => previews.map(({ fileId, small, later, never }) => ({ fileId, address: small, later, never })))
/** One file by its own route, where its record has no such call. */
const askFile = (api: ApiClient, fileId: string): Promise<PictureAnswer[]> =>
  api.get(`/files/${encodeURIComponent(fileId)}/preview`, { schema: z.object({ preview: address }) }).then(({ preview }) => [{ fileId, address: preview }])

export interface CellFilesRead {
  readonly withPictures: (files: readonly CellFile[]) => CellFile[]
  readonly door: Pick<FilesDoor, 'onView' | 'onDownload'>
}

/**
 * Session 2 PR 4 (pr4-list 1) — the small pictures, View and Download of the files of a grid's rows, both doors. `rows`: the files of each
 * row; `route`: the record's own call for many pictures (`…/files/previews`); null: each file's own route. View and Download are the
 * file's own routes (`GET /files/:id/download`), each behind its own wall. A measurement sheet is never drawn by itself: its opening is
 * recorded, so it takes a press.
 */
export function useCellFiles(api: ApiClient, rows: readonly (readonly CellFile[])[], route: string | null = null): CellFilesRead {
  const [pictures, setPictures] = useState<Readonly<Record<string, string>>>({})
  const [queue] = useState(() => queueOf(ASKED_AT_ONCE))
  const made = useRef<string[]>([])
  const reader = useRef<{ readonly want: (fileIds: readonly string[]) => void } | null>(null)
  useEffect(() => {
    const now = pictureReader({
      ask: (fileIds) => queue(() => (route ? askRecord(api, route, fileIds) : askFile(api, fileIds[0]!))),
      open: (from) => queue(() => readFromStore({ method: 'GET', url: from.url, headers: {}, expiresAt: from.expiresAt })).then((bytes) => URL.createObjectURL(new Blob([bytes]))),
      onPicture: (fileId, src) => {
        made.current.push(src)
        setPictures((before) => ({ ...before, [fileId]: src }))
      },
      ...(route ? {} : { perCall: 1 }),
    })
    reader.current = now
    return () => now.stop()
  }, [api, queue, route])
  useEffect(() => {
    reader.current?.want(
      rows.flatMap((files) =>
        cellFacesOf(files)
          .shown.filter((file) => !file.thumbUrl && !file.personal && file.status === 'AVAILABLE' && fileSignOf(file) === 'picture' && (route !== null || file.sizeBytes <= WHOLE_MAX_BYTES))
          .map((file) => file.id),
      ),
    )
  }, [api, queue, route, rows])
  useEffect(
    () => () => {
      for (const src of made.current.splice(0)) URL.revokeObjectURL(src)
    },
    [],
  )
  const door = useMemo(() => {
    const read = (file: CellFile) => downloadLink(api, file.id).then(({ download }) => readFromStore(download))
    return {
      onView: (file: CellFile) => read(file).then((bytes) => URL.createObjectURL(new Blob([bytes], { type: file.contentType }))),
      onDownload: (file: CellFile) => read(file).then((bytes) => saveBytes(file.name ?? 'file', bytes, file.contentType)),
    }
  }, [api])
  const withPictures = useCallback((files: readonly CellFile[]) => files.map((file) => (pictures[file.id] ? { ...file, thumbUrl: pictures[file.id]! } : file)), [pictures])
  return { withPictures, door }
}
