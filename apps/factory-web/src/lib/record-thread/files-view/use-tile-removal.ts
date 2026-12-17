'use client'

import { useRef, useState } from 'react'
import { isApiError, issuePath } from '../../api/errors'
import type { FileActsState } from './model'
import { removedFilesOf, type RemovedBy, type RemovedFile } from './tiles'

type Notice = NonNullable<FileActsState['notice']>

/** A file as the removed read lists it (the office's and the portal's read alike). */
export type RemovedRaw = { readonly id: string; readonly name: string; readonly contentType: string; readonly sizeBytes: number; readonly status?: string | null; readonly removedAt?: string | null; readonly removedBy?: RemovedBy | undefined; readonly canPutBack?: boolean | undefined }

/**
 * Why an act on a file did not go through: `words` the server's own sentence for a refusal (403, 409: a closed order, a file the factory
 * removed, a fiscal paper …), `again` a fault that passes (no network, a busy or failing server), `gone` the file is no longer there,
 * `no` anything else (nothing says that trying again helps).
 */
export type ActRefusal = { readonly why: 'words'; readonly words: string } | { readonly why: 'again' | 'gone' | 'no' }
export function actRefusalOf(error: unknown): ActRefusal {
  if (!isApiError(error)) return { why: 'again' }
  if (error.status === 403 || error.status === 409) {
    // a refusal with its code carries the sentence in the reader's language; `http_…`: the answer had no words of its own
    const coded = error.issues.find((issue) => issuePath(issue).replace(/\./g, '/').startsWith('refusal/'))?.message
    const words = (coded ?? (error.code.startsWith('http_') ? '' : error.message)).trim()
    return words ? { why: 'words', words } : { why: 'no' }
  }
  if (error.kind === 'not_found') return { why: 'gone' }
  return error.kind === 'unavailable' || error.kind === 'rate_limited' || error.status >= 500 ? { why: 'again' } : { why: 'no' }
}

/** What is said once after a Remove or a Put back that did not go through for some files: a refusal's own sentences first, else the fault. */
export function removalNoticeOf(act: 'remove' | 'putBack', errors: readonly unknown[]): Notice {
  const refusals = errors.map(actRefusalOf)
  const sentences = [...new Set(refusals.flatMap((one) => (one.why === 'words' ? [one.words] : [])))]
  const said = (key: string, params?: Notice['params']): Notice => ({ ns: 'record-thread-files-view', key, ...(params ? { params } : {}), tone: 'danger' })
  if (sentences.length > 0) return said(`tiles.refused.${act}`, { detail: sentences.join(' ') })
  if (refusals.some((one) => one.why === 'again')) return said(`tiles.failed.${act}`)
  return refusals.some((one) => one.why === 'gone') ? said('acts.problem.notFound') : said(`tiles.refused.${act}Plain`)
}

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
    const errors: unknown[] = []
    for (const id of todo) {
      try {
        await send(id)
        done.push(id)
      } catch (error) {
        errors.push(error)
      }
    }
    busy.current = busy.current.filter((id) => !todo.includes(id))
    setMoving(busy.current)
    if (act === 'remove' && done.length > 0) {
      seq.current += 1
      setUndo({ seq: seq.current, ids: done })
      latest.current.onRemoved?.(done)
    }
    if (errors.length > 0) latest.current.notify(removalNoticeOf(act, errors))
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
