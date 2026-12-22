'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { approvalFileBytes } from '../home/api'
import { isPdfFile, isPictureFile, type AskFile } from './model'

/** A file of an ask as the page draws it: a picture's address, a PDF's bytes; read once, let go when the page is left. */
export type FileState = { readonly state: 'loading' | 'error' } | { readonly state: 'picture'; readonly url: string } | { readonly state: 'pdf'; readonly bytes: Uint8Array }

export interface AskFiles {
  readonly of: (file: Pick<AskFile, 'id'>) => FileState | null
  /** Asks for it (a second ask of the same file does nothing); `again` after an error. */
  readonly want: (file: AskFile, again?: boolean) => void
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
      if (!isPictureFile(file) && !isPdfFile(file)) return void put({ state: 'error' })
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
  return useMemo(() => ({ of: (file) => files[file.id] ?? null, want }), [files, want])
}
