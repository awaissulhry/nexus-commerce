'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { browserApi } from '../../../lib/api/browser'
import { readCookie, writeCookie } from '../../../lib/cookies'
import { LOCALE_COOKIE } from '../../../lib/i18n/locales'
import { SCOPE_COOKIE } from '../../../lib/session/scope-memory'
import { forgetInAddress } from '../../../lib/links/forget-in-address'
import { acceptInvitation, chooseRequiredPassword, confirmReset, firstPageRule, previewInvitation, requestReset, signIn, type OpenSession, type SignInOutcome } from './auth-api'
import { signedInDestination, TENANT_COOKIE, linkAsksCode, tokenFromFragment } from './auth-model'
import { OfficeAuthView, type AuthAction, type AuthScreen, type OfficeAuthViewModel } from './view/OfficeAuthView'

/**
 * The live SCR-001: one flow per entry address, drawn by `OfficeAuthView`.
 *   /sign-in            company, email, password → the code (app or recovery) → or a required new password → office
 *                       (`?next=`: the office page that sent the person here, glitch hunt B25)
 *   /forgot-password    a reset link by email; the same answer for every address
 *   /reset-password     `#token=…` from the mail → a new password → sign in
 *   /accept-invitation  `#token=…` from the mail → name and password → signed in → the authenticator offered
 * Secrets stay in this component's memory (a ref): the password until the code step is done, the forced-change and the
 * link tokens. A link's token is read from the address's fragment once and removed from the address bar.
 */

export type AuthStart = 'sign-in' | 'forgot' | 'reset' | 'invite'

function firstScreen(start: AuthStart, company: string): AuthScreen {
  switch (start) {
    case 'sign-in':
    case 'forgot':
      return { kind: start, company, email: '' }
    case 'reset':
      return { kind: 'reset' }
    case 'invite':
      return { kind: 'invite-checking' }
  }
}

/** What was asked ahead for the code is used so long; later it is asked anew. */
const READY_MS = 5 * 60_000

interface Held {
  company?: string
  email?: string
  password?: string
  /** The forced new password's token (sign-in answer). */
  resetToken?: string
  /** A mailed link's token (reset or invitation). */
  linkToken?: string
  /** The invitation's address, for the password rules. */
  inviteEmail?: string
  /** `/auth/csrf`, asked while the person types the code: one way there and back less after it. */
  ready?: { readonly at: number; readonly answer: Promise<unknown> }
  /** Where an accepted invitation's session goes. */
  opened?: OpenSession
}

/**
 * `company`: the sign-in name remembered on this device (the page reads its cookie on the server). `next`: the office page
 * a signed-out person asked for (`/sign-in?next=`, glitch hunt B25): a session the sign-in opens goes there.
 */
export function OfficeAuth({ start, company = '', next = null, reads = null }: { start: AuthStart; company?: string; next?: string | null; /** The language the reader chose (an invitation): the app stays in it. */ reads?: string | null }) {
  const api = useMemo(() => browserApi(), [])
  const [model, setModel] = useState<OfficeAuthViewModel>(() => ({ screen: firstScreen(start, company), autoFocus: true }))
  const held = useRef<Held>({})
  /** A link's token is read once (and removed from the address bar once), even when React runs the effect twice. */
  const started = useRef(false)

  const show = useCallback((screen: AuthScreen, extra: Partial<OfficeAuthViewModel> = {}) => setModel({ screen, autoFocus: true, ...extra }), [])
  const wait = useCallback(() => setModel((current) => ({ ...current, busy: true, problem: null })), [])
  const refuse = useCallback((problem: OfficeAuthViewModel['problem']) => setModel((current) => ({ ...current, busy: false, problem })), [])

  /**
   * A session is open: remember the company's sign-in name on this device and go in.
   * owr-b-14 (14.3; BASE look B-1): first the person's own language into the language cookie (as OfficeShell keeps it), then a FULL load
   * of the first page (as the portal's sign-in, portal/signin/PortalSignIn.tsx `window.location.replace`): the root layout is rendered
   * once and kept across client navigations, so after a client-side replace its skip link and `<html lang>` kept the sign-in page's
   * language ("Vai al contenuto" on an English page) until the next load. The fresh render reads the cookie: the reader's language.
   */
  const enter = useCallback((opened: OpenSession, to = opened.to) => {
    writeCookie(TENANT_COOKIE, opened.tenantSlug)
    writeCookie(LOCALE_COOKIE, opened.locale)
    held.current = {}
    window.location.replace(to)
  }, [])

  const follow = useCallback(
    (outcome: SignInOutcome) => {
      const { email = '' } = held.current
      switch (outcome.kind) {
        case 'open':
          return enter(outcome, signedInDestination(outcome, next))
        case 'code':
          held.current.ready = { at: Date.now(), answer: api.get('/auth/csrf') }
          held.current.ready.answer.catch(() => undefined) // asked again with the code
          return show({ kind: 'code', email, recovery: false })
        case 'change':
          held.current.resetToken = outcome.resetToken
          return show({ kind: 'change', email })
        case 'problem':
          // A forced change whose time ran out goes back to the start, with the reason.
          if (outcome.problem === 'changeExpired') {
            held.current = { company: held.current.company, email }
            return show({ kind: 'sign-in', company: held.current.company ?? '', email }, { problem: outcome.problem })
          }
          return refuse(outcome.problem)
      }
    },
    [api, enter, next, refuse, show],
  )

  /**
   * What an invitation opens. Glitch hunt B24: the token stays in this page's memory (never back in the address), so a read
   * that failed in passing (the API away or restarting, a network blip, too many tries) is asked again with Try again.
   */
  const readInvitation = useCallback(
    (token: string) => {
      void previewInvitation(api, token).then((answer) => {
        if (answer.kind === 'invitation') {
          held.current.inviteEmail = answer.invitation.email
          show({ kind: 'invite', tenant: answer.invitation.tenant.name, email: answer.invitation.email, displayName: answer.invitation.displayName, expiresAt: answer.invitation.expiresAt, ...(answer.invitation.asksCode ? { code: true } : {}) })
        } else if (answer.kind === 'link-invalid') show({ kind: 'link-invalid', link: 'invite' })
        else show({ kind: 'invite-checking' }, { problem: answer.problem })
      })
    },
    [api, show],
  )

  // The rule of the first page comes while the person types (auth-api.ts openSession).
  useEffect(() => void firstPageRule().catch(() => undefined), [])

  // A mailed link's first screen: its token, read once and then gone from the address bar.
  useEffect(() => {
    if (started.current || (start !== 'reset' && start !== 'invite')) return
    started.current = true
    const token = tokenFromFragment(window.location.hash)
    const asksCode = linkAsksCode(window.location.hash)
    forgetInAddress('fragment')
    if (!token) return show({ kind: 'link-missing' })
    held.current.linkToken = token
    if (start === 'invite') readInvitation(token)
    else if (asksCode) show({ kind: 'reset', code: true })
  }, [readInvitation, show, start])

  const onAction = async (action: AuthAction) => {
    const scope = readCookie(SCOPE_COOKIE)
    switch (action.type) {
      case 'sign-in':
        held.current = { company: action.company.trim(), email: action.email.trim(), password: action.password }
        wait()
        return follow(await signIn(api, action, scope))
      case 'code': {
        const { company = '', email = '', password = '', ready } = held.current
        held.current.ready = undefined
        wait()
        return follow(await signIn(api, { company, email, password, code: action.code }, scope, ready && Date.now() - ready.at < READY_MS ? ready.answer : null))
      }
      case 'recovery':
        return show({ kind: 'code', email: held.current.email ?? '', recovery: action.on })
      case 'restart':
        held.current = { company: held.current.company }
        return show({ kind: 'sign-in', company: held.current.company ?? '', email: '' })
      case 'new-password': {
        wait()
        if (model.screen.kind === 'change') {
          const { company = '', email = '', resetToken = '' } = held.current
          held.current.password = action.password
          return follow(await chooseRequiredPassword(api, { resetToken, company, email, password: action.password }, scope))
        }
        const answer = await confirmReset(api, { token: held.current.linkToken ?? '', password: action.password, ...(action.code ? { code: action.code } : {}) })
        if (answer.kind === 'done') {
          held.current = {}
          return show({ kind: 'reset-done' })
        }
        if (answer.kind === 'link-invalid') return show({ kind: 'link-invalid', link: 'reset' })
        return refuse(answer.problem)
      }
      case 'forgot': {
        wait()
        const answer = await requestReset(api, action)
        if (answer.kind === 'problem') return refuse(answer.problem)
        return show({ kind: 'forgot-sent', email: action.email.trim() })
      }
      case 'retry': {
        const token = held.current.linkToken
        if (!token) return show({ kind: 'link-missing' })
        show({ kind: 'invite-checking' })
        return readInvitation(token)
      }
      case 'accept': {
        wait()
        const answer = await acceptInvitation(api, { token: held.current.linkToken ?? '', displayName: action.displayName, password: action.password, locale: reads, ...(action.code ? { code: action.code } : {}) }, scope)
        if (answer.kind === 'link-invalid') return show({ kind: 'link-invalid', link: 'invite' })
        // B31: joined (the link is used now), only the read after it failed: the form does not come back.
        if (answer.kind === 'joined') {
          held.current = {}
          return show({ kind: 'invite-joined' })
        }
        // Joined, but no role yet: the invitation is used, so the form does not come back.
        if (answer.kind === 'problem' && answer.problem === 'noCompany') return show({ kind: 'invite-done', mfaRequired: false, noCompany: true })
        if (answer.kind === 'problem') return refuse(answer.problem)
        held.current = { opened: answer }
        return show({ kind: 'invite-done', mfaRequired: answer.mfaRequired })
      }
      case 'enrol': {
        const opened = held.current.opened
        if (!opened) return
        setModel((current) => ({ ...current, busy: true }))
        return enter(opened, action.now ? opened.authenticator : opened.entry)
      }
    }
  }

  return <OfficeAuthView model={model} onAction={(action) => void onAction(action)} />
}
