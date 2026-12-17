'use client'

import { useRef, useState } from 'react'
import type { FileActsState } from './model'
import { removedFilesOf, type RemovedBy, type RemovedFile } from './tiles'

type Notice = NonNullable<FileActsState['notice']>

/** A file as the removed read lists it (the office's and the portal's read alike). */
export type RemovedRaw = { readonly id: string; readonly name: string; readonly contentType: string; readonly sizeBytes: number; readonly status?: string | null; readonly removedAt?: string | null; readonly removedBy?: RemovedBy | undefined; readonly canPutBack?: boolean | undefined }

/**
 * s3-files (N11; contract § 3, § 4): Remove and Put back on the ONE list, the same on both doors — no "are you sure" (a removed file can
 * come back): each file is sent on its own route, its buttons wait meanwhile; after a Remove the list says "File removed · Undo" (`undo`,
 * a new `seq` for each Remove; Undo is Put back); a refusal is said once; the lists are read again after each. The removed read
 * (`?removed=true`) is kept here too: `readRemoved` again with the list.
 */
export function useTileRemoval(input: {
  readonly remove: ((fileId: string) => Promise<unknown>) | null
  readonly putBack: ((fileId: string) => Promise<unknown>) | null
  /** Read the list (and the removed read) again. */
  readonly reload: () => void
  readonly notify: (notice: Notice) => void
  /** The files left the list (the choice drops them). */
  readonly onRemoved?: (fileIds: readonly string[]) => void
}) {
  const latest = useRef(input)
  latest.current = input
  const [moving, setMoving] = useState<readonly string[]>([])
  const busy = useRef<readonly string[]>([])
  const [undo, setUndo] = useState<{ readonly seq: number; readonly ids: readonly string[] } | null>(null)
  const seq = useRef(0)

  const run = async (ids: readonly string[], act: 'remove' | 'putBack') => {
    const send = act === 'remove' ? latest.current.remove : latest.current.putBack
    const todo = [...new Set(ids)].filter((id) => !busy.current.includes(id))
    if (!send || todo.length === 0) return
    busy.current = [...busy.current, ...todo]
    setMoving(busy.current)
    const done: string[] = []
    let failed = false
    for (const id of todo) {
      try {
        await send(id)
        done.push(id)
      } catch {
        failed = true
      }
    }
    busy.current = busy.current.filter((id) => !todo.includes(id))
    setMoving(busy.current)
    if (act === 'remove' && done.length > 0) {
      seq.current += 1
      setUndo({ seq: seq.current, ids: done })
      latest.current.onRemoved?.(done)
    }
    if (failed) latest.current.notify({ ns: 'record-thread-files-view', key: act === 'remove' ? 'tiles.failed.remove' : 'tiles.failed.putBack', tone: 'danger' })
    latest.current.reload()
  }

  return {
    moving,
    undo,
    remove: (ids: readonly string[]) => void run(ids, 'remove'),
    putBack: (ids: readonly string[]) => void run(ids, 'putBack'),
  }
}

/**
 * The removed read's state: null before the first answer; a read that fails for a passing reason says so (`problem`); a server that
 * does not know `?removed=true` yet (it answers the live list, or refuses the word) shows no fold.
 */
export function removedStateOf(answer: { readonly files: readonly RemovedRaw[] } | { readonly failed: 'passing' | 'quiet' }): { readonly files: readonly RemovedFile[]; readonly problem: boolean } {
  if ('failed' in answer) return { files: [], problem: answer.failed === 'passing' }
  return { files: removedFilesOf(answer.files), problem: false }
}
