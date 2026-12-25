'use client'

/**
 * The red bar under the top bar, on every page of a business: a shop's sign-in ended, so nothing goes out and no order
 * comes in. It cannot be closed: it goes away by itself when the account works again.
 *
 * It stands over the whole width, above the menu and outside the page's own scroll, at the same place on every page: the
 * menu does not jump from page to page. The pages that bring their own rail measure their height from `--nds-chrome-top`;
 * the bar adds its own height there while it shows, so no page loses its last rows.
 *
 * While Nexus itself does not answer, the calm line about that stands in its place (`NoAnswerBar`).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { LogIn, TriangleAlert } from 'lucide-react'
import { NoAnswerBar, useNoAnswerShown } from '@/components/no-answer/NoAnswerBar'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { fireBrowserNotification } from '@/lib/notifications/browser-notifications'
import Link from '@/lib/workspaces/Link'
import { workspaceFromPath } from '@/lib/workspaces/paths'
import { SIGN_IN_PATH, keepState, signInStateOf, signInWords, stateKept, type SignInState } from './signInModel'
import s from './signInBar.module.css'
import { keptLong, keptTab } from '@/lib/workspaces/kept'

const POLL_MS = 60_000
const TIMEOUT_MS = 15_000
const KNOWN = 'nexus.signIn'

function useSignInState(): SignInState | null {
  const { status } = useAuth()
  const workspaceId = workspaceFromPath(usePathname() ?? '/')
  const [state, setState] = useState<{ for: string | null; value: SignInState } | null>(null)
  const busy = useRef(false)

  const read = useCallback(async () => {
    if (status !== 'authed' || busy.current || document.visibilityState === 'hidden') return
    busy.current = true
    try {
      const response = await fetch(`${getBackendUrl()}${SIGN_IN_PATH}`, { cache: 'no-store', credentials: 'include', signal: AbortSignal.timeout(TIMEOUT_MS) })
      const value = response.ok ? signInStateOf(await response.json()) : null
      // A failed read says nothing about the sign-in: what was known stays.
      if (value) { setState({ for: workspaceId, value }); keptLong.set(KNOWN, keepState(value, Date.now())) }
    } catch { /* the same */ } finally { busy.current = false }
  }, [status, workspaceId])

  // Before the first picture: what this browser knew of this business (signInModel.ts, `stateKept`).
  useLayoutEffect(() => {
    const value = stateKept(keptLong.get(KNOWN), Date.now())
    if (value) setState((now) => (now?.for === workspaceId ? now : { for: workspaceId, value }))
  }, [workspaceId])

  useEffect(() => {
    void read()
    const id = setInterval(() => void read(), POLL_MS)
    const again = () => void read()
    window.addEventListener('focus', again)
    // The sign-in window tells every tab that it worked: the bar goes away at once.
    let channel: BroadcastChannel | null = null
    try { channel = new BroadcastChannel('nexus-oauth'); channel.onmessage = again } catch { /* the next poll reads it */ }
    return () => { clearInterval(id); window.removeEventListener('focus', again); channel?.close() }
  }, [read])

  return state && state.for === workspaceId ? state.value : null
}

export function SignInBar() {
  const words = signInWords(useSignInState(), new Date())
  const silent = useNoAnswerShown()
  const shown = words !== null || silent
  // A message of the browser too, once for each ending, when somebody chose it (Settings › My account). It comes also in quiet hours.
  const title = words?.title ?? null, effect = words?.effect ?? ''
  useEffect(() => {
    if (!title || keptTab.get('nexus.signInTold') === title) return
    if (fireBrowserNotification('signInEnded', title, { body: effect })) keptTab.set('nexus.signInTold', title)
  }, [title, effect])
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const bar = ref.current
    const host = bar?.closest<HTMLElement>('.nds-chrome-host')
    if (!shown || !bar || !host) return
    const measure = () => host.style.setProperty('--nds-chrome-top', `calc(var(--nds-topbar-h) + ${bar.offsetHeight}px)`)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(bar)
    return () => { watch.disconnect(); host.style.removeProperty('--nds-chrome-top') }
  }, [shown, silent])

  if (silent) return <NoAnswerBar ref={ref} />
  if (!words) return null
  return (
    <div ref={ref} className={s.bar} role="alert" data-print-hide>
      <TriangleAlert size={16} aria-hidden />
      <p className={s.text}>
        <b>{words.title}</b> <span className={words.who ? undefined : s.more}>{words.effect}</span>{words.who && <> {words.who}</>}
      </p>
      {words.action && (
        <Button asChild size="sm" className={s.button}>
          <Link href={words.action.href}><LogIn size={14} aria-hidden /> {words.action.label}</Link>
        </Button>
      )}
    </div>
  )
}
