'use client'

/**
 * Phase S3 — client-side session + permission provider.
 *
 * On the interim cross-site setup the Next server can't read the API-origin
 * session cookie, so we resolve auth in the browser: install the fetch
 * wrapper, fetch the CSRF token, then GET /api/auth/me for the user +
 * effective permission set. Everything downstream (usePermission, <Can>,
 * nav filtering) reads this context.
 *
 * DEPLOY-SAFE rollout: the anon→login redirect only fires when
 * NEXT_PUBLIC_AUTH_ENFORCE is on — flipped together with the API's
 * NEXUS_RBAC_MODE=enforce (S3 go-live). Until then the app stays open for
 * anonymous use (shadow), so shipping this changes nothing user-visible.
 *
 * A sign-in that ends while a person works does not take their page away: a layer lies over it (`SignedOut`), and the same page is
 * there again after the sign-in. `session-step.ts` holds the rule.
 */

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { usePathname, useRouter } from '@/lib/workspaces/navigation'
import { getBackendUrl } from '@/lib/backend-url'
import { installAuthFetch } from './install-fetch'
import { setCsrfToken } from './csrf-store'
import { setBrowserUserId } from '../workspaces/browser-identity'
import { isPublicPath } from './public-paths'
import { ANSWERS_AGAIN, nexusAnswers, useNexusAnswers, watchConnection } from './nexus-answers'
import { readSession, rendersBeforeSession, type SessionAnswer } from './session-read'
import { onOtherTab } from './session-channel'
import { REFUSED, REFUSED_CALM_MS, sessionStep } from './session-step'
import { SignedOut } from '@/components/sign-in/SignedOut'
import { HOME, signInHref } from '../workspaces/paths'

/** Read only when the first answer does not come: this provider stands around every page. */
const NoAnswer = dynamic(() => import('@/app/_outside/NoAnswer'), { ssr: false })

export interface AuthUser {
  id: string
  email: string
  displayName: string
  roleKeys: string[]
  mfaEnabled: boolean
  mfaRequired: boolean
  /** This sign-in proved the second factor. */
  mfaSatisfied?: boolean
  /** Two-factor applies to this login and this sign-in did not complete it: business pages refuse it (see /profiles). */
  mfaIncomplete?: boolean
}

type Status = 'loading' | 'authed' | 'anon'

interface AuthContextValue {
  status: Status
  user: AuthUser | null
  isOwner: boolean
  permissions: Set<string>
  has: (permission: string) => boolean
  refresh: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue>({
  status: 'loading',
  user: null,
  isOwner: false,
  permissions: new Set(),
  has: () => false,
  refresh: async () => {},
})

const ENFORCE = process.env.NEXT_PUBLIC_AUTH_ENFORCE === '1' || process.env.NEXT_PUBLIC_WORKSPACES_ENABLED === '1'

// Routes reachable without a session live in ./public-paths — the profile routing reads the same list.
export { isPublicPath }

export function AuthProvider({ children }: { children: ReactNode }) {
  /*
   * 2026-09-30 — the fetch wrapper goes in HERE, during the first render, before any child renders.
   *
   * It used to be installed only inside `load()`, which runs from this component's mount EFFECT — and React runs a
   * child's effects BEFORE its parent's. So a child that fetches in its own mount effect went first, on the plain
   * `fetch`: no `credentials: 'include'`, no session cookie, a 401. The notifications bell did exactly that on every
   * page load wherever the app renders its children while auth is still loading (enforce off: local dev), and was
   * only right 30 s later. With enforce on, the splash below kept the children out until `load()` had run, which is
   * why production never showed it.
   *
   * Safe during render: `installAuthFetch` is idempotent (one install per page), a no-op on the server (no `window`),
   * and changes nothing React renders, so hydration is untouched.
   */
  installAuthFetch()
  const [status, setStatus] = useState<Status>('loading')
  const [user, setUser] = useState<AuthUser | null>(null)
  const [isOwner, setIsOwner] = useState(false)
  const [permissions, setPermissions] = useState<Set<string>>(new Set())
  const pathname = usePathname() ?? '/'
  const router = useRouter()
  const loadedOnce = useRef(false)
  /** Whose page this is, and whether their sign-in ended while they were on it. */
  const known = useRef<string | null>(null)
  const [ended, setEnded] = useState(false)
  const over = useRef(false)
  const asking = useRef(false)
  const calmUntil = useRef(0)

  // The fetch patch (credentials, workspace header, CSRF) must be in place before ANY child effect runs: a route that
  // draws while the session loads (`rendersBeforeSession`) starts its reads in effects that run before this provider's.
  useState(() => { installAuthFetch(); return null })

  /** The layer over a page whose sign-in ended comes, goes, or gives way to another person's own page. True: nothing more to do. */
  function covered({ state, me }: Pick<SessionAnswer, 'state' | 'me'>): boolean {
    if (!ENFORCE) return false
    const id = (me as { user?: AuthUser | null } | null)?.user?.id ?? null
    const step = sessionStep(known.current, { state, id }, isPublicPath(window.location.pathname))
    if (step === 'other') { over.current = true; setEnded(true); window.location.replace(HOME); return true }
    if (step === 'ended') { over.current = true; setEnded(true); return true }
    if (step === 'same' && over.current) {
      over.current = false; setEnded(false)
      // What stood still meanwhile is read again, as when the person comes back to the tab.
      setTimeout(() => document.dispatchEvent(new Event('visibilitychange')), 0)
    }
    return false
  }
  /** Is the person of this page still signed in? Asked once for each doubt; an answer "yes" changes nothing on the page. */
  async function ask(): Promise<void> {
    if (!ENFORCE || !known.current || asking.current) return
    asking.current = true
    const answer = await readSession(getBackendUrl())
    asking.current = false
    calmUntil.current = Date.now() + REFUSED_CALM_MS
    if (answer.csrfToken) setCsrfToken(answer.csrfToken)
    covered(answer)
  }

  async function load(): Promise<void> {
    installAuthFetch() // already installed by the first render; kept so `refresh` can never run without it
    // CSRF and the session together (P2, I4-2): the token is needed by the first write, not by the session read.
    const { csrfToken, state, me } = await readSession(getBackendUrl())
    if (csrfToken) setCsrfToken(csrfToken)
    if (covered({ state, me })) return
    // No answer is not "signed out": who the person is stays as it was (at the first load: not known, and nothing is shown),
    // and the connection asks again by itself.
    if (state === 'none') { nexusAnswers.lose(); return }
    if (me) {
      const data = me as { user?: AuthUser | null; isOwner?: boolean; permissions?: string[] }
      known.current = data.user?.id ?? null
      setUser(data.user ?? null)
      setBrowserUserId(data.user?.id ?? null)
      setIsOwner(!!data.isOwner)
      setPermissions(new Set<string>(data.permissions ?? []))
      setStatus('authed')
    } else {
      known.current = null
      setBrowserUserId(null)
      setUser(null)
      setIsOwner(false)
      setPermissions(new Set())
      setStatus('anon')
    }
  }

  useEffect(() => {
    if (loadedOnce.current) return
    loadedOnce.current = true
    void load()
  }, [])

  // Nexus answers again: first who the person is now (a sign-in can have ended meanwhile), then every open page reads again, as
  // when the person comes back to the tab.
  useEffect(() => {
    watchConnection()
    const again = () => void load().then(() => document.dispatchEvent(new Event('visibilitychange')))
    window.addEventListener(ANSWERS_AGAIN, again)
    return () => window.removeEventListener(ANSWERS_AGAIN, again)
  }, [])

  // The doubts: a call that was refused, a sign-in or sign-out in another tab, a page that the browser brings back from before
  // (its Back button), and a look at a tab that is covered.
  useEffect(() => {
    const refused = () => { if (!over.current && Date.now() >= calmUntil.current) void ask() }
    const back = (event: PageTransitionEvent) => { if (event.persisted) void ask() }
    const look = () => { if (over.current && document.visibilityState === 'visible') void ask() }
    const other = onOtherTab(() => void ask())
    window.addEventListener(REFUSED, refused)
    window.addEventListener('pageshow', back)
    document.addEventListener('visibilitychange', look)
    window.addEventListener('focus', look)
    return () => { other(); window.removeEventListener(REFUSED, refused); window.removeEventListener('pageshow', back); document.removeEventListener('visibilitychange', look); window.removeEventListener('focus', look) }
  }, [])

  // Enforce-only: bounce anonymous users off protected routes to login. It comes back to exactly this page.
  useEffect(() => {
    if (!ENFORCE) return
    if (status === 'anon' && !isPublicPath(pathname)) {
      router.replace(signInHref(window.location.pathname + window.location.search))
    }
  }, [status, pathname, router])

  const { lost } = useNexusAnswers()
  const has = (permission: string): boolean => isOwner || permissions.has(permission)

  // No flash of forbidden content: while resolving on a protected route in
  // enforce mode, render nothing (a splash) instead of the app chrome — except on a route that draws its frame and
  // starts its reads meanwhile (`rendersBeforeSession`); the API refuses those reads without a session either way.
  if (ENFORCE && status === 'loading' && !isPublicPath(pathname) && !rendersBeforeSession(pathname)) {
    return lost ? <NoAnswer /> : <div aria-busy="true" style={{ minHeight: '100vh' }} />
  }

  return (
    <AuthContext.Provider value={{ status, user, isOwner, permissions, has, refresh: load }}>
      {children}
      {ended && <SignedOut mail={user?.email ?? null} />}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext)
}

export function usePermission(permission: string): boolean {
  return useContext(AuthContext).has(permission)
}

export function Can({
  permission,
  children,
  fallback = null,
}: {
  permission: string
  children: ReactNode
  fallback?: ReactNode
}) {
  return usePermission(permission) ? <>{children}</> : <>{fallback}</>
}
