'use client'
/**
 * MCP.5 — the page Claude sends a person to when it asks to connect to Nexus (OAuth 2.1
 * authorization endpoint; the API is the authorization server, apps/api/src/routes/oauth.routes.ts).
 *
 * It reads Claude's request from the query, asks the API to check it, and shows the ConsentForm. The
 * person picks one business (C4: or the one business the connection's address names) and approves with a fresh 2FA
 * code; the API answers with Claude's redirect URI, and the browser goes there. A signed-out visitor signs in first and comes back with
 * the whole query (this path is public for exactly that; see lib/auth/public-paths.ts).
 */
import { useEffect, useMemo, useState } from 'react'
import { Clock, LogIn, Plug } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { useAuth } from '@/lib/auth/AuthProvider'
import { installAuthFetch } from '@/lib/auth/install-fetch'
import { setCsrfToken } from '@/lib/auth/csrf-store'
import { TEAM_LANGS, type TeamLang } from '../../_outside/languages'
import { LangPicker, OutsideFrame, OutsideSheet } from '../../_outside/OutsideFrame'
import { fill } from '../../_outside/teamWords'
import { useTeamLang } from '../../_outside/useTeamLang'
import { ConsentForm, type ConsentView } from './ConsentForm'
import { CONSENT } from './consentWords'
import s from '../../_outside/outside.module.css'

interface OAuthProblem {
  error?: string
  error_description?: string
  redirectTo?: string
}

type Stage =
  | { kind: 'checking' }
  | { kind: 'ready'; view: ConsentView }
  | { kind: 'problem'; message: string; redirectTo?: string; signIn?: boolean }
  | { kind: 'leaving'; message: string }

const describe = (problem: OAuthProblem, fallback: string) => problem.error_description || fallback

/** The frame (OutsideSheet) applies the saved theme: this page has no top bar that would do it (MCP.12). */
export function Consent({ lang: first }: { lang: TeamLang }) {
  const { lang, setLang, w } = useTeamLang(first)
  const c = w.consent
  const { status, user } = useAuth()
  const [search, setSearch] = useState<string | null>(null)
  const [stage, setStage] = useState<Stage>({ kind: 'checking' })
  const [workspaceId, setWorkspaceId] = useState('')
  const [allowWrite, setAllowWrite] = useState(true)
  // C5 — nexus.run starts unticked: the person chooses to let Claude run what their business set to run by rule.
  const [allowRun, setAllowRun] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    installAuthFetch()
    setSearch(window.location.search)
  }, [])
  const params = useMemo(() => Object.fromEntries(new URLSearchParams(search ?? '')), [search])
  const signInHref = `/login?next=${encodeURIComponent(`/oauth/authorize${search ?? ''}`)}`

  useEffect(() => {
    if (search === null || status !== 'authed') return
    let alive = true
    fetch(`${getBackendUrl()}/api/oauth/authorize/check${search}`)
      .then(async (response) => {
        const data = await response.json().catch(() => ({}))
        if (!alive) return
        if (response.ok) {
          const view = data as ConsentView
          // C4 — a business's own address names its business; otherwise the first one the person may connect.
          const first = view.businesses.find((business) => business.canConnect)?.id ?? ''
          setWorkspaceId(view.lockedWorkspaceId ? (first === view.lockedWorkspaceId ? first : '') : first)
          setAllowWrite(view.scopes.includes('nexus.write'))
          setStage({ kind: 'ready', view })
          return
        }
        const problem = data as OAuthProblem
        if (problem.error === 'mfa_required') {
          setStage({ kind: 'problem', message: c.factor, signIn: true })
          return
        }
        setStage({ kind: 'problem', message: describe(problem, c.unread), redirectTo: problem.redirectTo })
      })
      .catch(() => alive && setStage({ kind: 'problem', message: w.down }))
    return () => { alive = false }
  }, [search, status]) // eslint-disable-line react-hooks/exhaustive-deps -- a change of the language asks nothing again

  async function answer(decision: 'approve' | 'deny') {
    if (busy || stage.kind !== 'ready') return
    setBusy(true)
    setError(null)
    try {
      const csrf = await fetch(`${getBackendUrl()}/api/auth/csrf`).then((response) => response.json())
      setCsrfToken(csrf.csrfToken)
      const scopes = allowWrite ? ['nexus.read', 'nexus.write', ...(allowRun ? ['nexus.run'] : [])] : ['nexus.read']
      const response = await fetch(`${getBackendUrl()}/api/oauth/consent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ params, decision, workspaceId, scopes, code }),
      })
      const data = (await response.json().catch(() => ({}))) as OAuthProblem & { redirectTo?: string }
      if (response.ok && data.redirectTo) {
        setStage({ kind: 'leaving', message: decision === 'approve' ? fill(c.connected, { app: stage.view.clientName }) : c.cancelled })
        window.location.assign(data.redirectTo)
        return
      }
      if (data.redirectTo) {
        setStage({ kind: 'problem', message: describe(data, c.gone), redirectTo: data.redirectTo })
        return
      }
      setError(describe(data, fill(CONSENT[lang].failed, { app: stage.view.clientName })))
      if (data.error === 'mfa_invalid' || data.error === 'mfa_locked') setCode('')
    } catch {
      setError(w.down)
    } finally {
      setBusy(false)
    }
  }

  const frame = { who: 'nexus' as const, wide: true, lang, langs: TEAM_LANGS, onLang: setLang, icon: <Plug size={24} />, title: fill(c.title, { app: 'Claude' }), foot: user ? fill(w.signedInAs, { mail: user.email }) : w.nexus }
  if (status === 'anon') return <OutsideFrame {...frame} sub={c.signIn}><Button asChild variant="primary" size="lg" touch className={s.big}><a href={signInHref}><LogIn size={16} aria-hidden /> {c.signInB}</a></Button></OutsideFrame>
  if (stage.kind === 'ready') {
    return (
      <OutsideSheet who="nexus" wide lang={lang} aside={<LangPicker lang={lang} langs={TEAM_LANGS} onLang={setLang} />}>
        <ConsentForm
          words={CONSENT[lang]} view={stage.view} workspaceId={workspaceId} allowWrite={allowWrite} allowRun={allowRun} code={code} busy={busy} error={error}
          onWorkspace={setWorkspaceId} onAllowWrite={setAllowWrite} onAllowRun={setAllowRun} onCode={setCode} onApprove={() => void answer('approve')} onDeny={() => void answer('deny')}
        />
        {user && <footer className={s.foot}>{fill(w.signedInAs, { mail: user.email })}</footer>}
      </OutsideSheet>
    )
  }
  if (stage.kind === 'problem') {
    return (
      <OutsideFrame {...frame} tone="amber" icon={<Clock size={24} />} says="problem">
        <Banner tone="danger">{stage.message}</Banner>
        {stage.redirectTo && <Button variant="primary" size="lg" touch className={s.big} onClick={() => window.location.assign(stage.redirectTo!)}>{fill(c.back, { app: 'Claude' })}</Button>}
        {stage.signIn && <Button asChild variant="primary" size="lg" touch className={s.big}><a href={signInHref}><LogIn size={16} aria-hidden /> {c.againB}</a></Button>}
      </OutsideFrame>
    )
  }
  return <OutsideFrame {...frame} says={stage.kind} sub={<span role="status">{stage.kind === 'leaving' ? stage.message : c.checking}</span>}><div className={s.wait} aria-busy="true" /></OutsideFrame>
}
