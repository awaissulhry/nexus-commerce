'use client'

/**
 * The form of a maker, and its draft. Every change is kept a moment after the last one, under the person's own login, and the
 * address takes the draft's id: a reload, a closed tab or another computer goes on where they stopped. What could not be kept
 * is said, and only then leaving the page asks first. What was still on its way when the page was left is said by “New campaign”.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { usePermission } from '@/lib/auth/AuthProvider'
import type { AdsMaker } from '@nexus/shared/ads-makers'
import { forgetDraft, keepDraft, readDraft } from './api'
import { fromDraft } from './draft'
import { keptLate, lostLate } from './leftDrafts'

const AFTER_MS = 1200
/** `off`: this person may not keep one. */
export type Kept = 'none' | 'keeping' | 'kept' | 'not' | 'off'
export interface MakerForm<T> {
  form: T
  set: (patch: Partial<T> | ((f: T) => Partial<T>)) => void
  /** What the page fills in by itself (the first market, a start bid, a name from the product). Alone it makes no draft: a form that was only looked at is not kept. */
  fill: MakerForm<T>['set']
  /** false: the draft of the address is being read. */
  ready: boolean
  /** The draft of the address is not there: this is a new form. */
  gone: boolean
  kept: Kept
  /** Written in this visit. */
  touched: boolean
  /** The start took it over: the draft goes away and is not written again. */
  done: () => void
}

export function useMaker<T extends object>(maker: AdsMaker, start: () => T, about: (f: T) => { title: string; market: string | null; step: string }): MakerForm<T> {
  const asked = useSearchParams().get('draft'), first = useRef(asked), may = usePermission('ads.campaigns.manage')
  const [form, setForm] = useState<T>(start), [ready, setReady] = useState(!asked), [gone, setGone] = useState(false)
  const [kept, setKept] = useState<Kept>('none'), [touched, setTouched] = useState(false)
  const id = useRef<string | undefined>(undefined), now = useRef(form), say = useRef(about), over = useRef(false), busy = useRef(false), more = useRef(false), left = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  now.current = form; say.current = about

  useEffect(() => {
    if (!first.current) return
    let alive = true
    readDraft(first.current)
      .then((d) => { if (!alive) return; id.current = d.id; setForm(fromDraft(start(), d.body)); setKept('kept') })
      .catch(() => { if (alive) setGone(true) })
      .finally(() => { if (alive) setReady(true) })
    return () => { alive = false }
    // The draft of the address is read once: later the address follows the draft, not the other way round.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const write = useCallback(async (o?: { keepalive?: boolean }) => {
    clearTimeout(timer.current); timer.current = undefined
    if (over.current) return
    if (busy.current) { more.current = true; return }
    busy.current = true; setKept('keeping')
    const draft = { ...(id.current ? { id: id.current } : {}), maker, ...say.current(now.current), body: now.current }
    try {
      const d = await keepDraft(draft, o)
      // Built while it was being kept: it must not come back.
      if (over.current) { void forgetDraft(d.id).catch(() => undefined); return }
      if (id.current !== d.id) {
        id.current = d.id
        // Left already: the address is the one of another page now.
        if (!left.current) { const u = new URL(window.location.href); u.searchParams.set('draft', d.id); window.history.replaceState(window.history.state, '', u) }
      }
      if (left.current) keptLate(); else setKept('kept')
    } catch { if (left.current) lostLate(draft); else setKept('not') } finally {
      busy.current = false
      if (more.current) { more.current = false; void write() }
    }
  }, [maker])

  const fill = useCallback<MakerForm<T>['set']>((patch) => setForm((f) => ({ ...f, ...(typeof patch === 'function' ? patch(f) : patch) })), [])
  const set = useCallback<MakerForm<T>['set']>((patch) => {
    setTouched(true); fill(patch)
    if (over.current || !may) return
    clearTimeout(timer.current); timer.current = setTimeout(() => void write(), AFTER_MS)
  }, [write, fill, may])

  // Leaving inside of the pause: what was written last goes along.
  useEffect(() => {
    const now = () => { if (timer.current) void write({ keepalive: true }) }
    left.current = false
    window.addEventListener('pagehide', now)
    return () => { window.removeEventListener('pagehide', now); left.current = true; now() }
  }, [write])

  const done = useCallback(() => {
    over.current = true; clearTimeout(timer.current); timer.current = undefined
    if (id.current) void forgetDraft(id.current).catch(() => undefined)
    id.current = undefined; setKept('none')
    const u = new URL(window.location.href)
    if (u.searchParams.has('draft')) { u.searchParams.delete('draft'); window.history.replaceState(window.history.state, '', u) }
  }, [])
  return { form, set, fill, ready, gone, kept: may ? kept : 'off', touched, done }
}
