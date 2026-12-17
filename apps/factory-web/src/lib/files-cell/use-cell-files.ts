'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import { browserAddress } from '../api/browser-address'
import type { ApiClient } from '../api/client'
import { saveBytes } from '../order-lines/save-bytes'
import { queueOf } from '../record-thread/files-view/use-file-previews'
import { downloadLink } from '../../record-panels/api'
import { readFromStore } from '../../record-panels/store'
import { cellFacesOf, fileSignOf, type CellFile } from './model'
import type { FilesDoor } from './view/FilesWindow'

/** Small pictures are asked for this many files at most, and only of small ones: the rest show their sign, and open by a press. */
const PICTURES_MAX = 60
const PICTURE_MAX_BYTES = 3 * 1024 * 1024
const ASKED_AT_ONCE = 4

/**
 * Session 2 PR 4 (pr4-list 1) — the small pictures, View and Download of the files of a grid's rows, both doors: the files' own routes
 * (`GET /files/:id/preview | download`), each behind its own wall. `rows`: the files of each row; a picture is asked once.
 */
export function useCellFiles(api: ApiClient, rows: readonly (readonly CellFile[])[]): { readonly withPictures: (files: readonly CellFile[]) => CellFile[]; readonly door: Pick<FilesDoor, 'onView' | 'onDownload'> } {
  const [pictures, setPictures] = useState<Readonly<Record<string, string>>>({})
  const asked = useRef(new Set<string>())
  const [queue] = useState(() => queueOf(ASKED_AT_ONCE))
  useEffect(() => {
    for (const files of rows)
      for (const file of cellFacesOf(files).shown) {
        if (asked.current.size >= PICTURES_MAX) return
        if (asked.current.has(file.id) || file.thumbUrl || file.personal || file.status !== 'AVAILABLE' || file.sizeBytes > PICTURE_MAX_BYTES || fileSignOf(file) !== 'picture') continue
        asked.current.add(file.id)
        void queue(() => api.get(`/files/${encodeURIComponent(file.id)}/preview`, { schema: z.object({ preview: z.object({ url: z.string() }) }) }))
          .then(({ preview }) => setPictures((now) => ({ ...now, [file.id]: browserAddress(preview.url) })))
          .catch(() => undefined) // its sign stays
      }
  }, [api, queue, rows])
  const door = useMemo(() => {
    const read = (file: CellFile) => downloadLink(api, file.id).then(({ download }) => readFromStore(download))
    return {
      onView: (file: CellFile) => read(file).then((bytes) => URL.createObjectURL(new Blob([bytes], { type: file.contentType }))),
      onDownload: (file: CellFile) => read(file).then((bytes) => saveBytes(file.name ?? 'file', bytes, file.contentType)),
    }
  }, [api])
  return { withPictures: (files) => files.map((file) => (pictures[file.id] ? { ...file, thumbUrl: pictures[file.id]! } : file)), door }
}
