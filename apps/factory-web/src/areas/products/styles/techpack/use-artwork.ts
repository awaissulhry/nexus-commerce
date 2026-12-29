'use client'

import { useCallback, useRef, useState } from 'react'
import { isApiError, issuePath } from '../../../../lib/api/errors'
import type { ApiClient } from '../../../../lib/api/client'
import { addArtwork, moveArtwork, patchArtwork, readArtwork, type ArtworkPatchBody, type ArtworkView } from './api'
import { failed, ready, reading, readProblem, type Read } from './model'
import type { LogosActions, LogosModel } from './view/LogosWindow'

/** A refused logo write in the window's words (a key of products-techpack); the old value stays. */
export function artworkProblem(error: unknown): string {
  if (!isApiError(error)) return 'techpack.face.logos.problem.other'
  const paths = error.issues.map((issue) => issuePath(issue))
  if (paths.includes('refusal/FULL')) return 'techpack.face.logos.full'
  if (paths.includes('refusal/OUT')) return 'techpack.face.logos.problem.out'
  if (error.kind === 'conflict') return paths.some((path) => path.includes('ARCHIVED')) ? 'techpack.face.logos.problem.archived' : 'techpack.face.logos.problem.moved'
  if (error.kind === 'forbidden') return 'techpack.face.logos.problem.right'
  if (error.kind === 'invalid') return 'techpack.face.logos.problem.invalid'
  return 'techpack.face.logos.problem.other'
}

/**
 * The "Logos and artwork" window's container (owr-s4-7, round 38 techLogoWin and its acts; the server's logo rows, owr-s4-7s): it reads the
 * rows while the window is open, and each change goes at once — one write at a time, each at the row's version as last answered (a write
 * answers the whole list again: the letters follow the rows in). Text saves on blur, the place / the way / a size on change. A refusal says
 * why in our words and the old value stays (the list is read again). After each write the tab reads its copy again (`onChanged`).
 */
export function useArtwork({ api, styleId, onChanged }: { api: ApiClient; styleId: string; onChanged: () => void }): { model: LogosModel | null; open: () => void; actions: LogosActions } {
  const [isOpen, setOpen] = useState(false)
  const [read, setRead] = useState<Read<ArtworkView>>(reading())
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ key: string; params?: Record<string, string | number> } | null>(null)
  const latest = useRef<ArtworkView | null>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  const take = (view: ArtworkView) => {
    latest.current = view
    setRead(ready(view))
  }
  const load = useCallback(() => {
    setRead((current) => (current.status === 'ready' ? current : reading()))
    readArtwork(api, styleId)
      .then(take)
      .catch((error: unknown) => setRead(failed(readProblem(error))))
  }, [api, styleId])

  /** One write after the other; the version is read when the write's turn comes (never a stale one). */
  /** True: taken, or nothing to send. */
  const write = (work: (view: ArtworkView) => Promise<ArtworkView> | null, done?: { key: string; params?: Record<string, string | number> }): Promise<boolean> => {
    const next = queue.current.then(async () => {
      const view = latest.current
      if (!view) return false
      const call = work(view)
      if (!call) return true
      setBusy(true)
      try {
        take(await call)
        setSaid(done ?? null)
        onChanged()
        return true
      } catch (error) {
        setSaid({ key: artworkProblem(error) })
        load()
        return false
      } finally {
        setBusy(false)
      }
    })
    queue.current = next.catch(() => undefined)
    return next
  }
  const rowOf = (view: ArtworkView, id: string) => view.rows.find((row) => row.id === id) ?? null

  return {
    model: isOpen ? { read, busy, said } : null,
    open: () => {
      setSaid(null)
      setOpen(true)
      load()
    },
    actions: {
      onAdd: () => write((view) => (view.rows.length >= 12 ? (setSaid({ key: 'techpack.face.logos.full' }), null) : addArtwork(api, styleId))),
      onPatch: (id, patch: Omit<ArtworkPatchBody, 'version'>) =>
        write((view) => {
          const row = rowOf(view, id)
          return row ? patchArtwork(api, styleId, id, { version: row.version, ...patch }) : null
        }),
      onBadSize: (letter, side) => setSaid({ key: `techpack.face.logos.badMm.${side}`, params: { letter } }),
      onTakeOut: (id) =>
        write(
          (view) => {
            const row = rowOf(view, id)
            return row ? moveArtwork(api, styleId, id, 'take-out', row.version) : null
          },
          { key: 'techpack.face.logos.isOut', params: { letter: latest.current ? (rowOf(latest.current, id)?.letter ?? '') : '' } },
        ),
      onPutBack: (id) =>
        write((view) => {
          const row = view.out.find((entry) => entry.id === id)
          if (!row) return null
          if (view.rows.length >= 12) {
            setSaid({ key: 'techpack.face.logos.full' })
            return null
          }
          return moveArtwork(api, styleId, id, 'put-back', row.version)
        }),
      onRetry: load,
      onClose: () => setOpen(false),
    },
  }
}
