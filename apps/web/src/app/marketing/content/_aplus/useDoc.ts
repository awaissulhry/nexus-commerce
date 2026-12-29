'use client'

/** One open document: read, changed with undo, and saved by itself. Two windows never overwrite each other (`revision`). */
import { useCallback, useEffect, useRef, useState } from 'react'
import { get, send } from '../_lib/api'
import { redo, startTrack, step, undo, type AplusKind, type DocView, type Draft, type PictureInfo, type Track } from './model'

const WAIT = 900
const draftOf = (doc: DocView): Draft => ({ name: doc.name, modules: doc.modules, asins: doc.asins })
export type Saved = 'saved' | 'waits' | 'saves' | 'failed'

export function useDoc(kind: AplusKind, id: string) {
  const base = kind === 'aplus' ? '/aplus' : '/story', path = `${base}/docs/${encodeURIComponent(id)}`
  const [doc, setDoc] = useState<DocView | null>(null), [track, setTrack] = useState<Track | null>(null), [error, setError] = useState<string | null>(null), [state, setState] = useState<Saved>('saved'), [clash, setClash] = useState(false), [added, setAdded] = useState<Record<string, PictureInfo>>({})
  const line = useRef<Track | null>(null), now = useRef<Draft | null>(null), kept = useRef<Draft | null>(null), revision = useRef(0), running = useRef<Promise<boolean> | null>(null), timer = useRef<number | null>(null), alive = useRef(true), stuck = useRef(false)
  const take = useCallback((next: DocView) => { revision.current = next.revision; kept.current = draftOf(next); now.current = kept.current; stuck.current = false; setDoc(next); line.current = startTrack(kept.current); setTrack(line.current); setState('saved'); setError(null); setClash(false) }, [])
  const load = useCallback(async () => { const a = await get<DocView>(path); if (!alive.current) return; if (a.data) take(a.data); else setError(a.error) }, [path, take])
  useEffect(() => { alive.current = true; line.current = null; setDoc(null); setTrack(null); setAdded({}); void load(); return () => { alive.current = false } }, [load])

  /** Saves what stands there; true = the server has it all. */
  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null }
    if (running.current) { await running.current; return flush() }
    const what = now.current
    if (!what || what === kept.current) return true
    if (stuck.current) return false
    const work = (async () => {
      setState('saves')
      const old = kept.current!, a = await send<DocView>('PUT', path, { revision: revision.current, ...(what.name !== old.name ? { name: what.name } : {}), ...(what.modules !== old.modules ? { modules: what.modules } : {}), ...(what.asins !== old.asins ? { asins: what.asins } : {}) })
      if (a.data) { revision.current = a.data.revision; kept.current = what; if (alive.current) { setDoc(a.data); setState(now.current === what ? 'saved' : 'waits'); setError(null) } return true }
      if (a.status === 409) stuck.current = true
      if (alive.current) { setState('failed'); setError(a.error); setClash(a.status === 409) }
      return false
    })()
    running.current = work; const good = await work; running.current = null
    return good && now.current !== kept.current ? flush() : good
  }, [path])
  const put = useCallback((next: Track) => { line.current = next; now.current = next.now; setTrack(next); setState('waits'); if (timer.current !== null) window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void flush(), WAIT) }, [flush])
  const change = useCallback((next: (draft: Draft) => Draft, tag: string | null = null) => { if (line.current) put(step(line.current, next(line.current.now), tag, Date.now())) }, [put])
  const back = useCallback(() => { if (line.current?.past.length) put(undo(line.current)) }, [put]), again = useCallback(() => { if (line.current?.next.length) put(redo(line.current)) }, [put])
  // A closed tab still saves: the browser finishes this one request.
  useEffect(() => { const leave = () => { const what = now.current; if (what && what !== kept.current && !running.current && !stuck.current) void send('PUT', path, { revision: revision.current, name: what.name, modules: what.modules, asins: what.asins }, { keepalive: true }) }; window.addEventListener('pagehide', leave); return () => { window.removeEventListener('pagehide', leave); if (timer.current !== null) void flush() } }, [path, flush])
  const pictures = { ...added, ...(doc?.pictures ?? {}) }
  return { base, path, doc, draft: track?.now ?? null, canUndo: !!track?.past.length, canRedo: !!track?.next.length, state, error, clash, pictures, take, load, flush, change, back, again, addPicture: (key: string, info: PictureInfo) => setAdded(a => ({ ...a, [key]: info })), setDoc }
}
export type OpenDoc = ReturnType<typeof useDoc>
