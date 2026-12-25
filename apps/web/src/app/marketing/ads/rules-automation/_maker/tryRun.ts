'use client'

/**
 * "If it ran today", live while a person types. A test is asked for a moment after the last key; a new one stops the one
 * before it; an answer is shown only for the rule it was asked with. Nothing is written by a test.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RuleTryAnswer } from '@nexus/shared/ads-rule-maker'
import { getBackendUrl } from '@/lib/backend-url'
import { keywordWords } from '../../campaigns/_manager/levels'

export type TryState =
  | { state: 'none' }
  | { state: 'reading' }
  | { state: 'ready'; answer: RuleTryAnswer }
  | { state: 'refused'; error: string; metrics: string[] }
  | { state: 'notRead' }

export type Ask = (body: string, signal: AbortSignal) => Promise<TryState>
export interface TryRunner { /** null: there is nothing to test. */ put: (body: string | null) => void; again: () => void; stop: () => void }

/** The clockwork, without React: `wait` after the last change, one test at a time, the newest rule only. */
export function tryRunner(ask: Ask, show: (s: TryState) => void, wait = 450): TryRunner {
  let current: string | null = null, timer: ReturnType<typeof setTimeout> | undefined, running: AbortController | null = null
  const halt = () => { clearTimeout(timer); running?.abort(); running = null }
  const go = (body: string) => {
    const mine = new AbortController()
    running = mine
    ask(body, mine.signal).catch((): TryState => ({ state: 'notRead' })).then((s) => { if (!mine.signal.aborted && current === body) show(s) })
  }
  return {
    put(body) {
      if (body === current) return
      halt(); current = body
      if (body == null) { show({ state: 'none' }); return }
      show({ state: 'reading' })
      timer = setTimeout(() => go(body), wait)
    },
    again() { if (current != null) { halt(); show({ state: 'reading' }); go(current) } },
    stop() { halt(); current = null },
  }
}

const post: Ask = async (body, signal) => {
  const res = await fetch(`${getBackendUrl()}/api/advertising/rule-maker/try`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal })
  const answer = (await res.json().catch(() => null)) as RuleTryAnswer | { ok: false; error?: string; metrics?: string[] } | null
  // Amazon's four aims of an automatic campaign come as codes: a person reads them in words, here as in the Ad Manager.
  if (res.ok && answer?.ok) return { state: 'ready', answer: { ...answer, rows: answer.rows.map((r) => ({ ...r, name: keywordWords(r.name) })) } }
  if (res.status === 400 && answer && !answer.ok) return { state: 'refused', error: answer.error ?? '', metrics: answer.metrics ?? [] }
  return { state: 'notRead' }
}

/** `input` null: nothing to test yet. */
export function useTry(input: unknown | null): { run: TryState; again: () => void } {
  const [run, setRun] = useState<TryState>({ state: input == null ? 'none' : 'reading' })
  const runner = useRef<TryRunner | null>(null)
  const body = useMemo(() => (input == null ? null : JSON.stringify(input)), [input])
  useEffect(() => { const r = tryRunner(post, setRun); runner.current = r; return () => { r.stop(); runner.current = null } }, [])
  useEffect(() => { runner.current?.put(body) }, [body])
  return { run, again: () => runner.current?.again() }
}
