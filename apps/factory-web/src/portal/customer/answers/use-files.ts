'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { approvalFileBytes } from '../home/api'
import { saveBytes } from '../../../lib/order-lines/save-bytes'
import { isPdfFile, isPictureFile, type AskFile, type Sight } from './model'

/** A file of an ask as the page draws it: a picture's address, a PDF's bytes; read once, let go when the page is left. */
/** `other`: a kind this page cannot draw; `opened`: the person opened it on their own device. */
export type FileState = { readonly state: 'loading' | 'error' | 'other' | 'opened' } | { readonly state: 'picture'; readonly url: string } | { readonly state: 'pdf'; readonly bytes: Uint8Array }

export interface AskFiles {
  readonly of: (file: AskFile) => FileState | null
  /** Asks for it (a second ask of the same file does nothing); `again` after an error. */
  readonly want: (file: AskFile, again?: boolean) => void
  /** The browser could not draw it though it came. */
  readonly lost?: (file: AskFile) => void
  /** Gives a file this page cannot draw to the person's device: then it was seen. */
  readonly open?: (file: AskFile) => void
}

/** Whether the file is on the screen, as a yes asks it. */
export const sightOf = (files: Pick<AskFiles, 'of'>) => (file: AskFile): Sight => {
  const state = files.of(file)?.state
  return state === 'picture' || state === 'pdf' || state === 'opened' ? 'seen' : state === 'error' ? 'failed' : state === 'other' ? 'other' : 'loading'
}

export function useAskFiles(api: ApiClient): AskFiles {
  const [files, setFiles] = useState<Readonly<Record<string, FileState>>>({})
  const asked = useRef(new Set<string>())
  const urls = useRef<string[]>([])
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
      for (const url of urls.current) URL.revokeObjectURL(url)
      urls.current = []
      asked.current.clear()
    }
  }, [])
  const want = useCallback(
    (file: AskFile, again = false) => {
      if (asked.current.has(file.id) && !again) return
      asked.current.add(file.id)
      const put = (state: FileState) => (gone.current ? undefined : setFiles((now) => ({ ...now, [file.id]: state })))
      if (!isPictureFile(file) && !isPdfFile(file)) return void put({ state: 'other' })
      put({ state: 'loading' })
      approvalFileBytes(api, file.id).then(
        (bytes) => {
          if (gone.current) return
          if (isPdfFile(file)) return void put({ state: 'pdf', bytes })
          const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: file.contentType }))
          urls.current.push(url)
          put({ state: 'picture', url })
        },
        () => put({ state: 'error' }),
      )
    },
    [api],
  )
  const lost = useCallback((file: AskFile) => setFiles((now) => ({ ...now, [file.id]: { state: 'error' } })), [])
  const open = useCallback(
    (file: AskFile) => {
      approvalFileBytes(api, file.id).then(
        (bytes) => {
          if (gone.current) return
          saveBytes(file.originalName, bytes, file.contentType)
          setFiles((now) => ({ ...now, [file.id]: { state: 'opened' } }))
        },
        () => (gone.current ? undefined : lost(file)),
      )
    },
    [api, lost],
  )
  return useMemo(() => ({ of: (file) => files[file.id] ?? null, want, lost, open }), [files, want, lost, open])
}
