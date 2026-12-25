'use client'

/** The windows of "Sign-in and security": another password, two-step sign-in (switch on, new codes, switch off), and every last sign-in. */
import { useEffect, useState } from 'react'
import { Copy, Download } from 'lucide-react'
import { Banner, Field, Modal, useToast } from '@/design-system/components'
import { Button, Input, Pill } from '@/design-system/primitives'
import { send } from '../../channels/_lib/api'
import { momentWords } from '../../channels/_lib/words'
import { changePassword } from '../profile/actions'
import { settingsStyles as s } from '../_shell/SettingsShell'
import { deviceOf, outcomeOf, PASSWORD_MIN, placeOf } from './deviceWords'
import c from './account.module.css'

export function PasswordWindow({ open, hasPassword, onClose, onDone }: { open: boolean; hasPassword: boolean; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' }), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setV({ currentPassword: '', newPassword: '', confirmPassword: '' }); setError(null) } }, [open])
  const held = busy ? 'Saving…' : hasPassword && !v.currentPassword ? 'Type the old password first' : v.newPassword.length < PASSWORD_MIN ? `The new password needs ${PASSWORD_MIN} letters or more` : v.newPassword !== v.confirmPassword ? 'Type the new password two times the same' : null
  const save = async () => {
    if (held) return
    setBusy(true); setError(null)
    try { const r = await changePassword(v); if (r.success) { onDone(); onClose() } else setError(r.error) } catch { setError('The password was not changed. Try again.') }
    setBusy(false)
  }
  const box = (key: keyof typeof v, label: string, auto: string, hint?: string) => <Field label={label} hint={hint}><Input type="password" autoComplete={auto} value={v[key]} onChange={(e) => setV((o) => ({ ...o, [key]: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} fieldClassName={s.wide} /></Field>
  return (
    <Modal open={open} onClose={onClose} size="sm" busy={busy} title={hasPassword ? 'Change the password' : 'Make a password'} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void save()}>Save</Button></>}>
      <div className={c.stack}>
        {error && <Banner tone="danger" title="Not saved">{error}</Banner>}
        {hasPassword && box('currentPassword', 'Old password', 'current-password')}
        {box('newPassword', 'New password', 'new-password', `${PASSWORD_MIN} letters or more. A sentence is good.`)}
        {box('confirmPassword', 'New password again', 'new-password')}
      </div>
    </Modal>
  )
}

export type TwoStepAsk = 'on' | 'codes' | 'off'
export function TwoStepWindow({ ask, onClose, onChanged }: { ask: TwoStepAsk | null; onClose: () => void; onChanged: () => void }) {
  const { toast } = useToast()
  const [qr, setQr] = useState<{ secret: string; qrDataUrl: string } | null>(null), [codes, setCodes] = useState<string[] | null>(null)
  const [code, setCode] = useState(''), [password, setPassword] = useState(''), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false)
  useEffect(() => {
    setQr(null); setCodes(null); setCode(''); setPassword(''); setError(null)
    if (ask !== 'on') return
    let mine = true
    void send<{ secret: string; qrDataUrl: string }>('POST', '/settings/2fa/enroll/start').then(({ data, error: no }) => { if (!mine) return; setQr(data); setError(no) })
    return () => { mine = false }
  }, [ask])
  const run = async (path: string, body: unknown, then: (data: { recoveryCodes?: string[] }) => void) => {
    setBusy(true); setError(null)
    const { data, error: no } = await send<{ recoveryCodes?: string[] }>('POST', path, body)
    setBusy(false)
    if (!data) { setError(no); return }
    onChanged(); then(data)
  }
  const text = codes?.join('\n') ?? ''
  const copy = async () => { try { await navigator.clipboard.writeText(text); toast('Copied.', 'success') } catch { toast('The browser did not allow it. Mark the codes and copy them.', 'warning') } }
  const save = () => { const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' })), a = document.createElement('a'); a.href = url; a.download = 'nexus-recovery-codes.txt'; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000) }
  const title = codes ? 'Your recovery codes' : ask === 'on' ? 'Switch two-step sign-in on' : ask === 'codes' ? 'Make new recovery codes?' : 'Switch two-step sign-in off?'
  const verify = () => void run('/settings/2fa/enroll/verify', { code: code.trim() }, (d) => setCodes(d.recoveryCodes ?? []))
  return (
    <Modal open={!!ask} onClose={onClose} size="sm" busy={busy} title={title} subtitle={codes ? 'Each code works one time, when your phone is not there. You do not see them again.' : ask === 'on' ? 'After the password, Nexus asks for a code from your phone.' : undefined}
      footer={codes ? <Button variant="primary" onClick={onClose}>I kept them</Button> : <>
        <Button onClick={onClose}>Cancel</Button>
        {ask === 'on' && <Button variant="primary" heldReason={busy ? 'Checking…' : code.trim().length === 6 ? null : 'Type the 6 numbers first'} onClick={verify}>Switch on</Button>}
        {ask === 'codes' && <Button variant="primary" heldReason={busy ? 'One moment…' : null} onClick={() => void run('/settings/2fa/recovery-codes/regenerate', {}, (d) => setCodes(d.recoveryCodes ?? []))}>Make new codes</Button>}
        {ask === 'off' && <Button variant="danger" heldReason={busy ? 'One moment…' : password ? null : 'Type your password first'} onClick={() => void run('/settings/2fa/disable', { password }, () => { toast('Two-step sign-in is off.', 'success'); onClose() })}>Switch off</Button>}
      </>}>
      <div className={c.stack}>
        {error && <Banner tone="danger" title="This did not work">{error}</Banner>}
        {codes ? <><ul className={c.codes}>{codes.map((x) => <li key={x}>{x}</li>)}</ul><div className={s.row}><Button size="sm" onClick={() => void copy()}><Copy size={13} aria-hidden /> Copy</Button><Button size="sm" onClick={save}><Download size={13} aria-hidden /> Save as a file</Button></div></>
          : ask === 'on' ? <>
            <ol className={c.steps}><li>Open an authenticator app on your phone.</li><li>Scan this picture, or type the key.</li><li>Type the 6 numbers that the app shows.</li></ol>
            {qr ? <div className={c.qr}><img src={qr.qrDataUrl} alt="Picture for the authenticator app" width={168} height={168} /><code>{qr.secret}</code></div> : !error && <p className={s.note}>Making the picture…</p>}
            <Field label="The 6 numbers"><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => { if (e.key === 'Enter' && code.length === 6) verify() }} fieldClassName={s.wide} /></Field>
          </> : ask === 'codes' ? <p className={c.plain}>The old codes stop working at once.</p>
          : <><p className={c.plain}>Then a stolen password is enough to open Nexus.</p><Field label="Your password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} fieldClassName={s.wide} /></Field></>}
      </div>
    </Modal>
  )
}

export interface SignInRow { id: string; outcome: string; userAgent: string | null; ipAddress: string | null; ipCity: string | null; ipCountry: string | null; createdAt: string }
export function SignInLines({ rows }: { rows: readonly SignInRow[] }) {
  const now = new Date()
  return <ul className={s.lines}>{rows.map((r) => { const o = outcomeOf(r.outcome), when = momentWords(new Date(r.createdAt), now); return <li key={r.id}><span><b>{when.charAt(0).toUpperCase() + when.slice(1)}</b><small>{placeOf(r)}, {deviceOf(r.userAgent).words}</small></span><Pill tone={o.tone} dot size="sm">{o.words}</Pill></li> })}</ul>
}
