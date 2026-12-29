'use client'

/**
 * "Paola invites you": what the person will be able to do, then a name and a password, and they are inside. Two kinds share this page:
 *   business  an invitation to a business (business profiles on). Somebody who has a Nexus already signs in and joins.
 *   login     the older invitation to the whole installation (business profiles off).
 * The token is the key: it leaves the address at once and is only ever sent in a request's body.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Clock, LogIn, UserPlus, X } from 'lucide-react'
import { Banner, Field } from '@/design-system/components'
import { Button, Input, PasswordInput, Spinner } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { setCsrfToken } from '@/lib/auth/csrf-store'
import { installAuthFetch } from '@/lib/auth/install-fetch'
import { getBackendUrl } from '@/lib/backend-url'
import { useRouter } from '@/lib/workspaces/navigation'
import { dayOf, dayWords } from '../_outside/days'
import { TEAM_LANGS, type TeamLang } from '../_outside/languages'
import { OutsideFrame } from '../_outside/OutsideFrame'
import { signOut } from '../_outside/signIn'
import { fill, type TeamWords } from '../_outside/teamWords'
import { useTeamLang } from '../_outside/useTeamLang'
import s from '../_outside/outside.module.css'
import { unsavedDrafts } from '@/lib/workspaces/kept'

export interface Invited {
  email: string
  /** The business; absent on the older kind. */
  name?: string
  roleNames: string[]
  expiresAt: string
  signInRequired: boolean
  invitedBy?: string | null
  can?: string[]
  cannot?: string[]
}
const STORAGE_KEY = 'nexus.pending-workspace-invitation'
const PASSWORD_MIN = 12
const said = <K extends string>(words: Record<K, string>, keys: string[] | undefined) => (keys ?? []).flatMap((key) => (key in words ? [words[key as K]] : []))

export function Invitation({ lang: first, kind }: { lang: TeamLang; kind: 'business' | 'login' }) {
  const { lang, setLang, w } = useTeamLang(first)
  const router = useRouter()
  const { status, user, refresh } = useAuth()
  const [invited, setInvited] = useState<Invited | null>(null)
  const [state, setState] = useState<'reading' | 'open' | 'ended' | 'down'>('reading')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ field?: 'name' | 'password'; words: string } | null>(null)
  const token = useRef('')
  const pressed = useRef(false)
  const paths = kind === 'business' ? { read: '/api/auth/workspace-invitations/preview', join: '/api/auth/workspace-invitations/accept' } : { read: '/api/auth/invitations/accept/preview', join: '/api/auth/invitations/accept' }

  const read = async () => {
    setState('reading')
    try {
      const answer = await fetch(`${getBackendUrl()}${paths.read}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token.current }) })
      const data = await answer.json().catch(() => ({}))
      if (answer.ok) { setInvited(kind === 'business' ? data : { email: data.email, roleNames: [data.roleName], expiresAt: data.expiresAt, signInRequired: false }); setState('open') }
      else setState(answer.status >= 500 && answer.status !== 503 ? 'down' : 'ended')
    } catch { setState('down') }
  }
  useEffect(() => {
    installAuthFetch()
    const given = new URLSearchParams(window.location.hash.slice(1)).get('token') ?? new URLSearchParams(window.location.search).get('token')
    // Kept for this tab only: signing in on the way must not lose it.
    try {
      token.current = given ?? sessionStorage.getItem(STORAGE_KEY) ?? ''
      if (given) { sessionStorage.setItem(STORAGE_KEY, given); window.history.replaceState(window.history.state, '', window.location.pathname) }
    } catch { token.current = given ?? '' }
    void read()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const matching = kind === 'business' && status === 'authed' && user?.email.toLowerCase() === invited?.email.toLowerCase()
  const join = async (event: FormEvent) => {
    event.preventDefault()
    if (pressed.current) return
    if (!matching && kind === 'business' && name.trim().length < 2) { setProblem({ field: 'name', words: w.invite.needName }); return }
    if (!matching && password.length < PASSWORD_MIN) { setProblem({ field: 'password', words: w.reset.need }); return }
    pressed.current = true; setBusy(true); setProblem(null)
    try {
      const csrf = await fetch(`${getBackendUrl()}/api/auth/csrf`).then((r) => r.json())
      setCsrfToken(csrf.csrfToken)
      const answer = await fetch(`${getBackendUrl()}${paths.join}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token.current, displayName: name.trim(), password }) })
      const data = await answer.json().catch(() => ({}))
      if (answer.ok) {
        try { sessionStorage.removeItem(STORAGE_KEY) } catch { /* private window */ }
        if (data.csrfToken) setCsrfToken(data.csrfToken)
        if (kind === 'business') window.location.assign(`/w/${data.workspaceId}`)
        else { await refresh(); router.replace('/') }
        return // still busy: the page leaves
      }
      if (data.code === 'weak_password') setProblem({ field: 'password', words: w.invite.weak })
      else if (data.code === 'invalid_name') setProblem({ field: 'name', words: w.invite.needName })
      else if (['invalid_invitation', 'invalid_invite', 'invite_used', 'invalid_roles', 'bad_token'].includes(data.code)) setState('ended')
      else if (data.code === 'sign_in_required') setInvited((was) => (was ? { ...was, signInRequired: true } : was))
      else setProblem({ words: data.code === 'mfa_required' ? w.invite.factor : answer.status === 429 ? w.invite.slow : answer.status >= 500 ? w.down : w.invite.failed })
    } catch { setProblem({ words: w.down }) }
    pressed.current = false; setBusy(false)
  }
  const [askedUnsaved, setAskedUnsaved] = useState(false)
  const switchLogin = async () => {
    const drafts = unsavedDrafts()
    if (drafts > 0 && !askedUnsaved) { setAskedUnsaved(true); setProblem({ words: fill(w.otherUnsaved, { n: drafts }) }); return }
    setBusy(true); setProblem(null)
    if (await signOut()) { window.location.assign('/accept-workspace-invite'); return }
    setBusy(false); setProblem({ words: w.otherFailed })
  }

  const shop = invited?.name ?? null
  const frame = { who: shop ? { name: shop, email: '' } : 'nexus' as const, lang, langs: TEAM_LANGS, onLang: setLang, says: state === 'reading' ? 'open' : state }
  if (state === 'ended') return <OutsideFrame {...frame} who="nexus" foot={w.nexus} tone="amber" icon={<Clock size={24} />} title={w.invite.ended} sub={w.invite.endedS}><Button asChild size="lg" touch className={s.big}><a href="/login"><LogIn size={16} aria-hidden /> {w.invite.toSignIn}</a></Button></OutsideFrame>
  if (!invited || (kind === 'business' && status === 'loading')) {
    return (
      <OutsideFrame {...frame} foot={w.nexus} icon={<UserPlus size={24} />} title={w.invite.titleNobody} sub={w.loading}>
        {state === 'down' ? <><Banner tone="warning">{w.down}</Banner><Button size="lg" touch className={s.big} onClick={() => void read()}>{w.again}</Button></> : <><div className={s.wait} aria-busy="true" /><div className={s.waitLow} /></>}
      </OutsideFrame>
    )
  }
  const to = shop ?? 'Nexus'
  const otherLogin = kind === 'business' && !matching && status === 'authed'
  const mustSignIn = !matching && !otherLogin && invited.signInRequired
  const button = (words: string) => <Button type="submit" variant="primary" size="lg" touch className={s.big} heldReason={busy ? w.invite.joining : null}>{busy && <Spinner size={16} />}{busy ? w.invite.joining : words}</Button>
  return (
    <OutsideFrame {...frame} icon={<UserPlus size={24} />} title={invited.invitedBy ? fill(w.invite.title, { who: invited.invitedBy }) : w.invite.titleNobody} sub={shop ? fill(w.invite.sub, { shop }) : w.invite.subNexus} foot={invited.expiresAt ? fill(w.invite.until, { day: until(invited.expiresAt, lang) }) : null}>
      <form className={s.form} method="post" onSubmit={(event) => void join(event)} noValidate aria-busy={busy}>
        <WillBe invited={invited} w={w} />
        {problem && !problem.field && <Banner tone="danger">{problem.words}</Banner>}
        {otherLogin ? (
          <><p className={s.quiet}>{fill(w.invite.otherS, { mail: invited.email, me: user?.email ?? '' })}</p><Button variant="primary" size="lg" touch className={s.big} heldReason={busy ? w.invite.joining : null} onClick={() => void switchLogin()}>{busy && <Spinner size={16} />}{askedUnsaved ? w.otherAnyway : fill(w.invite.switch, { mail: invited.email })}</Button></>
        ) : mustSignIn ? (
          <><p className={s.quiet}>{fill(w.invite.haveS, { mail: invited.email, shop: to })}</p><Button asChild variant="primary" size="lg" touch className={s.big}><a href="/login?next=%2Faccept-workspace-invite"><LogIn size={16} aria-hidden /> {w.invite.signIn}</a></Button></>
        ) : matching ? button(fill(w.invite.join, { shop: to })) : (
          <>
            <Input fieldClassName={s.hiddenFile} type="text" name="username" autoComplete="username" value={invited.email} readOnly tabIndex={-1} aria-hidden />
            <Field label={w.invite.name} error={problem?.field === 'name' ? problem.words : undefined}><Input touch name="name" autoComplete="name" maxLength={100} required={kind === 'business'} value={name} onChange={(e) => { setName(e.target.value); setProblem(null) }} /></Field>
            <Field label={w.invite.pass} hint={problem?.field === 'password' ? undefined : w.reset.long} error={problem?.field === 'password' ? problem.words : undefined}><PasswordInput touch name="new-password" autoComplete="new-password" minLength={PASSWORD_MIN} maxLength={512} required labels={{ show: w.in.show }} value={password} onChange={(e) => { setPassword(e.target.value); setProblem(null) }} /></Field>
            {button(fill(w.invite.join, { shop: to }))}
            <Button asChild variant="link" touch className={s.link}><a href={kind === 'business' ? '/login?next=%2Faccept-workspace-invite' : '/login'}>{w.invite.have}</a></Button>
          </>
        )}
      </form>
    </OutsideFrame>
  )
}
/** The day the invitation ends, on this person's own clock. */
const until = (at: string, lang: TeamLang) => dayWords(dayOf(at, Intl.DateTimeFormat().resolvedOptions().timeZone), lang)

function WillBe({ invited, w }: { invited: Invited; w: TeamWords }) {
  const closed = invited.cannot ?? []
  // The settings are worth a line only when nothing bigger is closed.
  const can = said(w.invite.can, invited.can), cannot = said(w.invite.no, closed.includes('money') ? closed.filter((key) => key !== 'settings') : closed)
  return (
    <section className={`${s.block} ${s.pad} ${s.form}`}>
      <h2 className={s.h}>{fill(w.invite.you, { role: invited.roleNames.join(' · ') })}</h2>
      {(can.length > 0 || cannot.length > 0) && (
        <ul className={s.lines}>
          {can.map((words) => <li key={words}><Check size={17} className={s.yes} aria-hidden /><span>{words}</span></li>)}
          {cannot.map((words) => <li key={words}><X size={17} className={s.no} aria-hidden /><span>{fill(w.invite.cannot, { what: words })}</span></li>)}
        </ul>
      )}
    </section>
  )
}
