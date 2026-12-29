'use client'

/** Settings › My account: my name and photo, how I sign in, what reaches me and how, and which apps may use my account. */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { KeyRound, Laptop, Send, Smartphone, Upload } from 'lucide-react'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Input, Pill, Skeleton, Toggle } from '@/design-system/primitives'
import { ConnectedApps } from '@/components/connected-apps/ConnectedApps'
import { useAuth } from '@/lib/auth/AuthProvider'
import { ALERT_CLASS_META, DEFAULT_CONFIG, fireBrowserNotification, loadBrowserNotificationConfig, requestBrowserNotificationPermission, saveBrowserNotificationConfig, type AlertClass, type BrowserNotificationConfig } from '@/lib/notifications/browser-notifications'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { failureWords, send, url, useRead } from '../../channels/_lib/api'
import { agoWords } from '../../channels/_lib/words'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { saveProfile, saveQuietHours } from '../profile/actions'
import { pickFile } from '../_lib/pickFile'
import { NotInUse, SetCard, SettingsPage, settingsStyles as s } from '../_shell/SettingsShell'
import { useSettingsForm } from '../_shell/SettingsSaveBar'
import type { Me } from './loadMyAccount'
import { deviceOf, placeOf } from './deviceWords'
import { MyEmail } from './EmailWindow'
import { PasswordWindow, SignInLines, TwoStepWindow, type SignInRow, type TwoStepAsk } from './SecurityWindows'
import c from './account.module.css'
import { tellOtherTabs } from '@/lib/auth/session-channel'

interface Session { id: string; userAgent: string | null; ipAddress: string | null; ipCity: string | null; ipCountry: string | null; lastSeenAt: string; revokedAt: string | null; current?: boolean }
const SHOWN_SIGN_INS = 3, SHOWN_DEVICES = 5
const KINDS = Object.keys(ALERT_CLASS_META) as AlertClass[]

export function MyAccount({ me }: { me: Me | null }) {
  const router = useRouter()
  const { done, failed } = useUndo()
  const [name, setName] = useState(me?.name ?? ''), [quiet, setQuiet] = useState({ from: me?.quietFrom ?? '', to: me?.quietTo ?? '' })
  useEffect(() => { setName(me?.name ?? ''); setQuiet({ from: me?.quietFrom ?? '', to: me?.quietTo ?? '' }) }, [me])
  const nameNew = name.trim() !== (me?.name ?? ''), quietNew = quiet.from !== (me?.quietFrom ?? '') || quiet.to !== (me?.quietTo ?? '')
  const all = useCallback((over: Partial<{ displayName: string; avatarUrl: string }>) => ({
    displayName: me!.name, avatarUrl: me!.photo, phone: me!.phone, timezone: me!.timezone, language: me!.language, dateFormat: me!.dateFormat, weekStart: me!.weekStart, workingHoursStart: me!.workFrom, workingHoursEnd: me!.workTo, ...over,
  }), [me])
  const save = useCallback(async () => {
    if (nameNew) await saveProfile(all({ displayName: name.trim() }))
    if (quietNew) { const r = await saveQuietHours({ from: quiet.from || null, to: quiet.to || null }); if (!r.success) throw new Error(r.error) }
    router.refresh()
    done('Saved.')
  }, [nameNew, quietNew, name, quiet, all, router, done])
  const discard = useCallback(() => { setName(me?.name ?? ''); setQuiet({ from: me?.quietFrom ?? '', to: me?.quietTo ?? '' }) }, [me])
  const count = Number(nameNew) + Number(quietNew)
  useSettingsForm(useMemo(() => ({ id: 'settings/my-account', isDirty: count > 0, count, onSave: save, onDiscard: discard, held: !name.trim() ? 'Type your name first' : !quiet.from !== !quiet.to ? 'Type both times, or none' : null }), [count, save, discard, name, quiet]))

  if (!me) return <SettingsPage title="My account"><Banner tone="danger" title="Your account could not be read" action={<Button size="sm" onClick={() => router.refresh()}>Try again</Button>}>Nothing is lost. Reload the page.</Banner></SettingsPage>
  return (
    <SettingsPage title="My account" subtitle="You: your name, how you sign in, and what Nexus tells you.">
      <div className={s.cols}>
        <SetCard title="Profile" used="Your name stands on each change you make">
          <Photo me={me} name={name} onSaved={(photo) => { void saveProfile(all({ avatarUrl: photo })).then(() => { router.refresh(); done(photo ? 'Your photo is saved.' : 'Your photo is gone.', async () => { await saveProfile(all({ avatarUrl: me.photo })); router.refresh(); return null }) }) }} onFailed={failed} />
          <div id="set-my-name"><Field label="Your name"><Input value={name} maxLength={80} autoComplete="name" onChange={(e) => setName(e.target.value)} fieldClassName={s.wide} /></Field></div>
          <MyEmail email={me.email} hasPassword={me.hasPassword} onDone={done} onFailed={failed} />
          <NotInUse id="my-phone" label="Phone" value={me.phone || 'None'} />
          <NotInUse id="my-language" label="Language and date" value={[me.language, me.dateFormat, me.timezone].filter(Boolean).join(', ') || 'English'} />
          <NotInUse id="my-hours" label="Working hours" value={me.workFrom && me.workTo ? `${me.workFrom} to ${me.workTo}` : 'None'} />
        </SetCard>
        <div className={s.col}><Security me={me} onDone={done} onFailed={failed} /></div>
        <div className={s.col}>
          <MyAlerts quiet={quiet} savedQuiet={me.quietFrom && me.quietTo ? { from: me.quietFrom, to: me.quietTo } : null} onQuiet={setQuiet} onDone={done} onFailed={failed} />
          <div id="set-apps"><ConnectedApps scope="mine" /></div>
        </div>
      </div>
    </SettingsPage>
  )
}

function Photo({ me, name, onSaved, onFailed }: { me: Me; name: string; onSaved: (url: string) => void; onFailed: (words: string) => void }) {
  const [busy, setBusy] = useState(false)
  const upload = async (f: File | null) => {
    if (!f) return
    const body = new FormData(); body.append('file', f)
    setBusy(true)
    try {
      const r = await fetch(url('/settings/profile/avatar'), { method: 'POST', body }), answer = await r.json().catch(() => null) as { avatarUrl?: string } | null
      if (r.ok && answer?.avatarUrl) onSaved(answer.avatarUrl); else onFailed(failureWords(r.status, answer))
    } catch { onFailed('The photo did not arrive. Try again.') } finally { setBusy(false) }
  }
  return (
    <div className={c.photo} id="set-photo">
      <span className={c.face} aria-hidden>{me.photo ? <img src={me.photo} alt="" /> : (name.trim()[0] ?? me.email[0] ?? '?').toUpperCase()}</span>
      <Button size="sm" heldReason={busy ? 'The photo is on its way…' : null} onClick={() => void pickFile('image/png,image/jpeg,image/webp').then(upload)}><Upload size={13} aria-hidden /> {me.photo ? 'Another photo' : 'Add a photo'}</Button>
      {me.photo && <Button size="sm" variant="quiet" onClick={() => onSaved('')}>Take away</Button>}
    </div>
  )
}

function Security({ me, onDone, onFailed }: { me: Me; onDone: (words: string) => void; onFailed: (words: string) => void }) {
  const two = useRead<{ enabled: boolean; recoveryCodesRemaining: number }>('/settings/2fa/status')
  const sessions = useRead<{ sessions: Session[] }>('/settings/sessions'), signIns = useRead<{ events: SignInRow[] }>('/settings/login-history')
  const [ask, setAsk] = useState<TwoStepAsk | null>(null), [password, setPassword] = useState(false), [all, setAll] = useState(false), [devices, setDevices] = useState(false), [everywhere, setEverywhere] = useState(false), [busy, setBusy] = useState<string | null>(null)
  const now = new Date()
  const open = (sessions.data?.sessions ?? []).filter((x) => !x.revokedAt).sort((a, b) => Number(!!b.current) - Number(!!a.current) || Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))
  const events = signIns.data?.events ?? []
  const end = async (x: Session) => {
    setBusy(x.id)
    const { error } = await send('POST', `/settings/sessions/${x.id}/revoke`)
    setBusy(null); void sessions.reload()
    if (error) onFailed(error); else onDone(`${deviceOf(x.userAgent).words} is signed out.`)
  }
  const [noEnd, setNoEnd] = useState<string | null>(null)
  const endAll = async () => {
    setBusy('all'); setNoEnd(null)
    const { error } = await send('POST', '/settings/sessions/revoke-all')
    if (error) { setBusy(null); setNoEnd(error); return }
    tellOtherTabs()
    window.location.assign('/login')
  }
  return <>
    <SetCard title="Sign-in and security">
      <ul className={s.lines}>
        <li id="set-password"><span><b>Password</b><small>{me.hasPassword ? 'you have one' : 'not set yet'}</small></span><Button size="sm" onClick={() => setPassword(true)}>{me.hasPassword ? 'Change' : 'Make one'}</Button></li>
        <li id="set-two-step"><span><b>Two-step sign-in</b><small>a code from your phone</small></span>{two.error ? <span className={c.none} title={two.error}>Not known</span> : !two.data ? <Skeleton width={60} height={20} /> : two.data.enabled ? <span className={s.row}><Pill tone="success" dot size="sm">On</Pill><Button size="sm" variant="quiet" onClick={() => setAsk('off')}>Switch off</Button></span> : <Button size="sm" variant="primary" onClick={() => setAsk('on')}>Switch on</Button>}</li>
        {two.data?.enabled && <li id="set-codes"><span><b>Recovery codes</b><small>{two.data.recoveryCodesRemaining} left</small></span><Button size="sm" onClick={() => setAsk('codes')}><KeyRound size={13} aria-hidden /> New codes</Button></li>}
      </ul>
      <b id="set-sessions">Where you are signed in</b>
      {sessions.error && <Banner tone="danger" title="Could not be read" action={<Button size="sm" onClick={() => void sessions.reload()}>Try again</Button>}>{sessions.error}</Banner>}
      {sessions.loading && !sessions.error && <Skeleton height={90} />}
      <ul className={s.lines}>
        {(devices ? open : open.slice(0, SHOWN_DEVICES)).map((x) => { const d = deviceOf(x.userAgent), Icon = d.phone ? Smartphone : Laptop; return (
          <li key={x.id}><span><b><Icon size={13} aria-hidden /> {x.current ? 'This device' : d.words}</b><small>{[x.current ? d.words : null, placeOf(x), x.current ? 'now' : agoWords(new Date(x.lastSeenAt), now)].filter(Boolean).join(', ')}</small></span>{!x.current && <Button size="sm" heldReason={busy === x.id ? 'One moment…' : null} aria-label={`Sign out ${d.words}`} onClick={() => void end(x)}>Sign out</Button>}</li>
        ) })}
      </ul>
      {open.length > 0 && <div className={s.row}>{open.length > SHOWN_DEVICES && <Button size="sm" variant="link" onClick={() => setDevices((v) => !v)}>{devices ? 'Show less' : `and ${open.length - SHOWN_DEVICES} more`}</Button>}<Button size="sm" variant="danger-outline" onClick={() => { setNoEnd(null); setEverywhere(true) }}>Sign out everywhere</Button></div>}
    </SetCard>
    <SetCard title="Last sign-ins" id="sign-ins" action={events.length > SHOWN_SIGN_INS ? <Button size="sm" variant="quiet" onClick={() => setAll(true)}>All</Button> : undefined}>
      {signIns.error ? <p className={s.note}>{signIns.error}</p> : signIns.loading ? <Skeleton height={90} /> : events.length === 0 ? <p className={s.note}>None is written down yet.</p> : <SignInLines rows={events.slice(0, SHOWN_SIGN_INS)} />}
    </SetCard>
    <PasswordWindow open={password} hasPassword={me.hasPassword} onClose={() => setPassword(false)} onDone={() => onDone('Your new password is saved.')} />
    <TwoStepWindow ask={ask} onClose={() => setAsk(null)} onChanged={() => void two.reload()} />
    <Modal open={all} onClose={() => setAll(false)} size="md" title="Last sign-ins" subtitle="If one was not you: change the password, then sign out everywhere." footer={<Button onClick={() => setAll(false)}>Close</Button>}><SignInLines rows={events} /></Modal>
    <Modal open={everywhere} onClose={() => setEverywhere(false)} size="sm" busy={busy === 'all'} title="Sign out everywhere?" subtitle="Also here. You sign in again right after it." footer={<><Button onClick={() => setEverywhere(false)}>Cancel</Button><Button variant="danger" heldReason={busy === 'all' ? 'One moment…' : null} onClick={() => void endAll()}>Sign out {open.length} {open.length === 1 ? 'device' : 'devices'}</Button></>}><div className={c.stack}>{noEnd && <Banner tone="danger" title="This did not work">{noEnd}</Banner>}<p className={c.plain}>Use it when a phone or a laptop is lost.</p></div></Modal>
  </>
}

function MyAlerts({ quiet, savedQuiet, onQuiet, onDone, onFailed }: { quiet: { from: string; to: string }; savedQuiet: { from: string; to: string } | null; onQuiet: (q: { from: string; to: string }) => void; onDone: (words: string) => void; onFailed: (words: string) => void }) {
  const { status, has } = useAuth()
  const mine = useRead<{ signInEnded: { mail: boolean; forMe: boolean }; ruleNotice?: { mail: boolean; forMe: boolean }; mailsLeave?: boolean }>('/settings/my-alerts')
  const [config, setConfig] = useState<BrowserNotificationConfig>(DEFAULT_CONFIG), [allowed, setAllowed] = useState<NotificationPermission | null>(null)
  useEffect(() => { setConfig(loadBrowserNotificationConfig()); setAllowed(typeof Notification === 'undefined' ? null : Notification.permission) }, [])
  // The quiet hours stand with the person; the browser that shows the messages needs them too.
  useEffect(() => { setConfig((old) => { const next = { ...old, ...loadBrowserNotificationConfig(), quiet: savedQuiet }; saveBrowserNotificationConfig(next); return next }) }, [savedQuiet?.from, savedQuiet?.to]) // eslint-disable-line react-hooks/exhaustive-deps
  const keep = (next: BrowserNotificationConfig) => { setConfig(next); saveBrowserNotificationConfig(next) }
  const allow = async () => { const answer = await requestBrowserNotificationPermission(); setAllowed(answer); if (answer !== 'granted') onFailed('This browser blocks messages. Allow them in the settings of the browser for this page.'); return answer === 'granted' }
  const flip = async (kind: AlertClass, on: boolean) => {
    if (on && allowed !== 'granted' && !(await allow())) return
    // The first one that is switched on switches the browser messages on; the others keep what they had.
    const start = config.enabled ? config.classes : Object.fromEntries(KINDS.map((k) => [k, false])) as Record<AlertClass, boolean>
    keep({ ...config, enabled: true, classes: { ...start, [kind]: on } })
  }
  const flipMail = async (kind: 'signInEnded' | 'ruleNotice', mail: boolean) => {
    mine.set((v) => ({ ...v, [kind]: { ...v[kind], mail } }))
    const { error } = await send('PUT', '/settings/my-alerts', { [`${kind}Mail`]: mail })
    if (error) { onFailed(error); void mine.reload() }
  }
  const test = async () => {
    if (allowed !== 'granted' && !(await allow())) return
    if (!config.enabled) keep({ ...config, enabled: true })
    if (fireBrowserNotification('signInEnded', 'Nexus: a test', { body: 'Messages of the browser work.' })) onDone('A test is on your screen now.')
    else onFailed('Switch “A sign-in ended” on for the browser first.')
  }
  const none = (why: string) => <span className={c.none} title={why} aria-label={why}>–</span>
  const m = mine.data?.signInEnded, rules = mine.data?.ruleNotice
  return (
    <SetCard title="My alerts" used="What reaches you, and how" id="my-alerts" action={<Button size="sm" onClick={() => void test()}><Send size={13} aria-hidden /> Test</Button>}>
      <ul className={s.lines}>
        <li aria-hidden><span><small>What happened</small></span><span className={s.ways}><small>Bell</small><small>Mail</small><small>Browser</small></span></li>
        {KINDS.map((k) => { const { label, description } = ALERT_CLASS_META[k]; return (
          <li key={k}>
            <span><b>{label}</b><small>{description}</small></span>
            <span className={s.ways}>
              {k === 'signInEnded' ? <small className={c.always} title="The red bar on every page tells everybody. The bell tells the owners">always</small> : k === 'dlq' ? <small className={c.always} title="When many changes fail in an hour, the bell tells the owners">owners</small> : none('Nexus has no bell for this')}
              {k === 'signInEnded' ? (m?.forMe ? <Toggle size="sm" checked={m.mail} onChange={() => void flipMail('signInEnded', !m.mail)} aria-label={`${label}: mail`} /> : none(mine.error ?? 'Only people who may sign a channel in again get this mail')) : none(k === 'dlq' ? 'Switch it on in Settings › Alerts, “By mail to me”' : 'Nexus has no mail for this')}
              <Toggle size="sm" checked={config.enabled && allowed === 'granted' && config.classes[k]} disabled={allowed === null} onChange={() => void flip(k, !(config.enabled && allowed === 'granted' && config.classes[k]))} aria-label={`${label}: browser`} />
            </span>
          </li>
        ) })}
        {rules?.forMe && (
          <li>
            <span><b>A rule of Replenishment did something</b><small>{mine.data?.mailsLeave === false ? 'no mail can leave yet: an owner sets it up in Settings, Mail' : 'the mail once a day for each rule'}</small></span>
            <span className={s.ways}>
              <small className={c.always} title="The bell tells everybody who may run Replenishment">always</small>
              <Toggle size="sm" checked={rules.mail} onChange={() => void flipMail('ruleNotice', !rules.mail)} aria-label="A rule of Replenishment did something: mail" />
              {none('Nexus has no message in the browser for this')}
            </span>
          </li>
        )}
        {(status !== 'authed' || has('pages.settings')) && <li><span><b>Stock runs out</b><small>set for the whole business</small></span><Button asChild size="sm" variant="quiet"><Link href="/settings/alerts?find=stock-alerts">Open</Link></Button></li>}
      </ul>
      <div id="set-quiet" className={s.pair}>
        <Field label="Quiet from"><Input type="time" value={quiet.from} onChange={(e) => onQuiet({ ...quiet, from: e.target.value })} fieldClassName={s.wide} /></Field>
        <Field label="to"><Input type="time" value={quiet.to} onChange={(e) => onQuiet({ ...quiet, to: e.target.value })} fieldClassName={s.wide} /></Field>
      </div>
      <p className={s.note}>In quiet hours the browser shows nothing. A sign-in that ended comes through also then. The browser column counts for this browser only.</p>
    </SetCard>
  )
}
