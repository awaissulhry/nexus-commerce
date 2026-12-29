'use client'

/**
 * My account › Your e-mail: the address, what waits, and the window that changes it. The new address counts only after its own mail is
 * opened (app/confirm-email). The server says if mails may leave and if a code of the phone is needed
 * (api services/account/email-change.service.ts); an address that has a login already gets no mail, and nobody is told so.
 */
import { useEffect, useId, useState } from 'react'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { send, useRead } from '../../channels/_lib/api'
import { momentWords } from '../../channels/_lib/words'
import { settingsStyles as s } from '../_shell/SettingsShell'
import { emailHeld, waitsWords, type EmailChange, type EmailForm } from './emailChangeModel'
import c from './account.module.css'

const PATH = '/auth/email/change'
const EMPTY: EmailForm = { mail: '', password: '', code: '' }

export function MyEmail({ email, hasPassword, onDone, onFailed }: { email: string; hasPassword: boolean; onDone: (words: string) => void; onFailed: (words: string) => void }) {
  const read = useRead<EmailChange>(PATH), [open, setOpen] = useState(false)
  const state = read.data, now = new Date()
  const held = read.error ? 'It could not be read if this can be changed. Reload the page.' : !state ? 'One moment…' : !hasPassword ? 'Make a password first' : !state.mailsOn ? 'No mail can leave yet, so the new address cannot be proved. An owner sets it up in Settings, Mail' : null
  return (
    <div id="set-my-mail" className={c.mail}>
      <Field label="Your e-mail"><Input value={email} readOnly fieldClassName={s.wide} /></Field>
      <Button heldReason={held} onClick={() => setOpen(true)}>Change</Button>
      <p className={s.note}>{waitsWords(state?.open ?? null, (at) => momentWords(at, now))}</p>
      <EmailWindow open={open} now={email} state={state} onClose={() => setOpen(false)} onChanged={() => void read.reload()} onDone={onDone} onFailed={onFailed} />
    </div>
  )
}

function EmailWindow({ open, now, state, onClose, onChanged, onDone, onFailed }: { open: boolean; now: string; state: EmailChange | null; onClose: () => void; onChanged: () => void; onDone: (words: string) => void; onFailed: (words: string) => void }) {
  const form = useId(), [v, setV] = useState<EmailForm>(EMPTY), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setV(EMPTY); setError(null) } }, [open])
  const set = (patch: Partial<EmailForm>) => { setV((o) => ({ ...o, ...patch })); setError(null) }
  const held = busy ? 'One moment…' : emailHeld(v, now, !!state?.needsCode)
  const ask = async () => {
    if (held) return
    setBusy(true); setError(null)
    const { data, error: no } = await send<{ open: { mail: string } }>('POST', PATH, { newEmail: v.mail.trim(), password: v.password, ...(state?.needsCode ? { code: v.code } : {}) })
    setBusy(false)
    if (!data) { setError(no); return }
    onChanged(); onClose()
    onDone(`Look into the mails of ${data.open.mail}. Nothing is changed until you press the button there.`)
  }
  const stop = async () => {
    setBusy(true)
    const { error: no } = await send('DELETE', PATH)
    setBusy(false); onChanged()
    if (no) onFailed(no); else { onClose(); onDone('Stopped. The link does not work any more.') }
  }
  return (
    <Modal open={open} onClose={onClose} size="sm" busy={busy} title="Change your e-mail" subtitle={`Now you sign in with ${now}.`} footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" form={form} variant="primary" heldReason={held}>Send the link</Button></>}>
      <form id={form} className={c.stack} onSubmit={(e) => { e.preventDefault(); void ask() }}>
        {state?.open && <Banner tone="info" title={`A link waits at ${state.open.mail}`} action={<Button size="sm" type="button" heldReason={busy ? 'One moment…' : null} onClick={() => void stop()}>Stop it</Button>}>A new link ends the old one.</Banner>}
        {error && <Banner tone="danger" title="No link was sent">{error}</Banner>}
        <Field label="New e-mail"><Input autoFocus type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={v.mail} onChange={(e) => set({ mail: e.target.value })} fieldClassName={s.wide} /></Field>
        <Field label="Your password"><Input type="password" autoComplete="current-password" value={v.password} onChange={(e) => set({ password: e.target.value })} fieldClassName={s.wide} /></Field>
        {state?.needsCode && <Field label="The 6 numbers of your phone"><Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={v.code} onChange={(e) => set({ code: e.target.value.replace(/\D/g, '') })} fieldClassName={s.wide} /></Field>}
        <ul className={c.steps}>
          <li>A link goes to the new address. It works for one hour, once.</li>
          <li>Your old address gets a mail that somebody asked for this.</li>
          <li>After your press all your other devices are signed out.</li>
          <li>Reports, stock alerts and orders to approve go on to the address that is typed there. Change it there too.</li>
        </ul>
        <p className={s.note}>No link after some minutes? Look at the address. One that has a Nexus login already gets none.</p>
      </form>
    </Modal>
  )
}
