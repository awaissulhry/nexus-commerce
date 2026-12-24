'use client'

/** One page behind a link: read it, answer it, and read it again. No sign-in: the link is the key. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'

export type LinkFail = 'unknown' | 'load'
export interface Answered { ok: boolean; code: string | null; body: Record<string, unknown> }

export function usePublicLink<Body>(kind: 'ack' | 'approve', token: string) {
  const [body, setBody] = useState<Body | null>(null)
  const [fail, setFail] = useState<LinkFail | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const pressed = useRef(false)
  const base = `${getBackendUrl()}/api/po/${kind}/${encodeURIComponent(token)}`

  const load = useCallback(async () => {
    try {
      const res = await fetch(base, { cache: 'no-store' })
      if (!res.ok) { setFail(res.status === 404 ? 'unknown' : 'load'); return }
      setBody(await res.json() as Body); setFail(null)
    } catch { setFail('load') }
  }, [base])
  useEffect(() => { void load() }, [load])

  /** One press, one answer: a second press while the first one runs does nothing. */
  const send = useCallback(async (what: string, input?: object): Promise<Answered> => {
    if (pressed.current) return { ok: false, code: 'BUSY', body: {} }
    pressed.current = true; setBusy(what)
    try {
      const res = await fetch(`${base}/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input ?? {}) })
      const answer = await res.json().catch(() => ({})) as Record<string, unknown>
      await load() // The server says what happened, also after a refusal.
      return { ok: res.ok, code: res.ok ? null : typeof answer.code === 'string' ? answer.code : 'FAILED', body: answer }
    } catch { return { ok: false, code: 'FAILED', body: {} } } finally { pressed.current = false; setBusy(null) }
  }, [base, load])
  return { body, fail, busy, load, send, base }
}
