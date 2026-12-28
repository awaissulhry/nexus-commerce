'use client'

/** The three windows of "choose a business" (and of Settings › Businesses): a new one, another name, archive or bring back. */
import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { BUSINESS_COUNTRIES } from '@nexus/shared/business-profile'
import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Input, Select, Spinner } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { fill, type TeamWords } from '../_outside/teamWords'
import type { BusinessProfile } from '../_shared/ProfileScope'
import s from '../_outside/outside.module.css'

type Words = TeamWords['choose']

/** One press, one request; the server's own sentence when it refuses. */
function useSave(w: Words) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)
  /** Null: refused (the window says why) or pressed twice. */
  const save = async <T,>(path: string, method: 'POST' | 'PATCH', body: object): Promise<T | null> => {
    if (inFlight.current) return null
    inFlight.current = true; setBusy(true); setError(null)
    try {
      const response = await fetch(`${getBackendUrl()}/api/workspaces${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error ?? w.failedSave)
      return data as T
    } catch (err) {
      setError(err instanceof Error && err.message && !(err instanceof TypeError) ? err.message : w.failedSave)
      setBusy(false); inFlight.current = false
      return null
    }
  }
  return { busy, error, save }
}
const Foot = ({ w, busy, form, held, danger, words, onClose }: { w: Words; busy: boolean; form: string; held?: string | null; danger?: boolean; words: string; onClose: () => void }) => (
  <>
    <Button touch heldReason={busy ? w.saving : null} onClick={onClose}>{w.cancel}</Button>
    <Button touch variant={danger ? 'danger' : 'primary'} type="submit" form={form} heldReason={busy ? w.saving : held ?? null}>{busy && <Spinner size={16} />}{busy ? w.saving : words}</Button>
  </>
)

export function ChangeProfileStatus({ w, profile, onClose, onSaved }: { w: Words; profile: BusinessProfile; onClose: () => void; onSaved: () => Promise<void> }) {
  const formId = useId()
  const { busy, error, save } = useSave(w)
  const [typed, setTyped] = useState('')
  const back = profile.status === 'archived'
  const ask = fill(w.confirm, { name: profile.name })
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (typed !== profile.name) return
    if (!(await save(`/${profile.id}/${back ? 'restore' : 'archive'}`, 'POST', { name: typed, version: profile.version }))) return
    if (!back && window.location.pathname.startsWith(`/w/${profile.id}/`)) { window.location.assign('/profiles'); return }
    await onSaved(); onClose()
  }
  return (
    <Modal open onClose={() => { if (!busy) onClose() }} title={fill(back ? w.restoreT : w.archiveT, { name: profile.name })} footer={<Foot w={w} busy={busy} form={formId} danger={!back} held={typed === profile.name ? null : ask} words={back ? w.restore : w.archive} onClose={onClose} />}>
      <form id={formId} onSubmit={submit} className={s.form} aria-busy={busy}>
        <p className={s.quiet}>{back ? w.restoreS : w.archiveS}</p>
        {error && <Banner tone="danger">{error}</Banner>}
        <Field label={ask}><Input touch data-autofocus required autoComplete="off" value={typed} onChange={(event) => setTyped(event.target.value)} disabled={busy} /></Field>
      </form>
    </Modal>
  )
}

export function CreateProfile({ w, lang = 'en', onClose }: { w: Words; lang?: string; onClose: () => void }) {
  const formId = useId()
  const { busy, error, save } = useSave(w)
  const key = useRef(crypto.randomUUID())
  const [name, setName] = useState('')
  const [country, setCountry] = useState('')
  const [currency, setCurrency] = useState('')
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  const options = useMemo(() => {
    const intl = Intl as typeof Intl & { supportedValuesOf(key: 'currency' | 'timeZone'): string[] }
    const names = new Intl.DisplayNames([lang], { type: 'region' })
    return {
      countries: BUSINESS_COUNTRIES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) => a.name.localeCompare(b.name)),
      currencies: intl.supportedValuesOf('currency'),
      timezones: [...new Set(['UTC', timezone, ...intl.supportedValuesOf('timeZone')])].sort(),
    }
  }, [timezone, lang])
  async function submit(event: FormEvent) {
    event.preventDefault()
    const made = await save<{ workspace: { id: string } }>('', 'POST', { name, country, currency, timezone, creationKey: key.current })
    if (made) window.location.assign(`/w/${encodeURIComponent(made.workspace.id)}/channels`)
  }
  return (
    <Modal open onClose={() => { if (!busy) onClose() }} title={w.makeT} subtitle={w.makeS} size="md" footer={<Foot w={w} busy={busy} form={formId} words={w.makeB} onClose={onClose} />}>
      <form id={formId} className={s.form} onSubmit={submit} aria-busy={busy}>
        {error && <Banner tone="danger">{error}</Banner>}
        <Field label={w.nameL} required hint={w.nameH}><Input touch data-autofocus value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={80} disabled={busy} autoComplete="organization" /></Field>
        <Field label={w.country} required><Select touch value={country} onChange={(event) => setCountry(event.target.value)} required disabled={busy}><option value="">{w.countryP}</option>{options.countries.map((option) => <option key={option.code} value={option.code}>{option.name}</option>)}</Select></Field>
        <Field label={w.currency} required hint={w.currencyH}><Select touch value={currency} onChange={(event) => setCurrency(event.target.value)} required disabled={busy}><option value="">{w.currencyP}</option>{options.currencies.map((code) => <option key={code} value={code}>{code}</option>)}</Select></Field>
        <Field label={w.zone} required><Select touch value={timezone} onChange={(event) => setTimezone(event.target.value)} required disabled={busy}>{options.timezones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}</Select></Field>
        <p className={s.quiet}>{w.ownerS}</p>
      </form>
    </Modal>
  )
}

export function RenameProfile({ w, profile, onClose, onSaved }: { w: Words; profile: BusinessProfile; onClose: () => void; onSaved: () => Promise<void> }) {
  const formId = useId()
  const { busy, error, save } = useSave(w)
  const [name, setName] = useState(profile.name), same = name.trim() === profile.name.trim()
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (same) return
    if (!(await save(`/${profile.id}`, 'PATCH', { name, version: profile.version }))) return
    await onSaved(); onClose()
  }
  return (
    <Modal open onClose={() => { if (!busy) onClose() }} title={fill(w.renameT, { name: profile.name })} footer={<Foot w={w} busy={busy} form={formId} held={same ? w.same : null} words={w.save} onClose={onClose} />}>
      <form id={formId} className={s.form} onSubmit={submit} aria-busy={busy}>
        {error && <Banner tone="danger">{error}</Banner>}
        <Field label={w.nameL} required><Input touch data-autofocus required minLength={2} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} disabled={busy} /></Field>
      </form>
    </Modal>
  )
}
