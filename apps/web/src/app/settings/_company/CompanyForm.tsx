'use client'

/** Settings › Company: everything about the firm, each thing typed one time. The server writes it where it is used. */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { FileText, Upload } from 'lucide-react'
import { Banner, Field, Listbox } from '@/design-system/components'
import { Button, Input, SegmentedControl, Skeleton, Textarea } from '@/design-system/primitives'
import { failureWords, get, send, url } from '../../channels/_lib/api'
import { count } from '../../channels/_lib/words'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { pickFile } from '../_lib/pickFile'
import { NotInUse, SetCard, SettingsPage, settingsStyles as s } from '../_shell/SettingsShell'
import { useSettingsForm } from '../_shell/SettingsSaveBar'
import { amountError, typedCents } from '@/lib/typed-money'
import { asksWords, clockMoves, clockWords, COUNTRIES, countryLabel, MARKETS, zoneChoices, type CompanyField, type CompanyValues, type CompanyView } from './companyModel'
import c from './company.module.css'

type Text = Exclude<CompanyField, 'approval' | 'approvalCents' | 'timeZone'>
export function CompanyForm() {
  const { done, failed } = useUndo()
  const [view, setView] = useState<CompanyView | null>(null), [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<CompanyValues | null>(null), [amount, setAmount] = useState(''), [wrong, setWrong] = useState<Partial<Record<CompanyField, string>>>({})
  const [old, setOld] = useState(false), [busy, setBusy] = useState<'logo' | 'pdf' | null>(null)
  const take = useCallback((v: CompanyView) => { setView(v); setDraft(v.values); setAmount(v.values.approvalCents === null ? '' : (v.values.approvalCents / 100).toFixed(2)); setWrong({}) }, [])
  const load = useCallback(async () => { setError(null); const { data, error: no } = await get<CompanyView>('/settings/company'); if (data) take(data); else setError(no) }, [take])
  useEffect(() => { void load() }, [load])

  const changed = useMemo(() => (view && draft ? (Object.keys(draft) as CompanyField[]).filter((k) => draft[k] !== view.values[k]) : []), [view, draft])
  // "Over an amount" with its amount is one change, not two.
  const n = changed.filter((k) => k !== 'approvalCents' || !changed.includes('approval')).length
  const set = <K extends CompanyField>(key: K, value: CompanyValues[K]) => { setDraft((d) => d && { ...d, [key]: value }); setWrong((w) => (w[key] ? { ...w, [key]: undefined } : w)) }
  const save = useCallback(async () => {
    if (!view || !draft) return
    const { data, error: no, body, status } = await send<CompanyView>('PATCH', '/settings/company', { version: view.version, values: Object.fromEntries(changed.map((k) => [k, draft[k]])) })
    if (status === 409) {
      // Somebody was faster: their values come in, and what this person typed stays on top of them.
      const fresh = await get<CompanyView>('/settings/company')
      if (fresh.data) { setView(fresh.data); setDraft({ ...fresh.data.values, ...Object.fromEntries(changed.map((k) => [k, draft[k]])) } as CompanyValues); throw new Error('Somebody else saved the company in between. What you typed still stands here. Look at it, then save again.') }
    }
    if (!data) { setWrong((body as { fields?: typeof wrong } | null)?.fields ?? {}); throw new Error(no) }
    const before = view.values, keys = changed
    take(data)
    done('Saved.', async () => {
      const back = await send<CompanyView>('PATCH', '/settings/company', { version: data.version, values: Object.fromEntries(keys.map((k) => [k, before[k]])) })
      if (back.data) take(back.data)
      return back.error
    })
  }, [view, draft, changed, take, done])
  const discard = useCallback(() => { if (view) take(view) }, [view, take])
  useSettingsForm(useMemo(() => ({ id: 'settings/company', isDirty: n > 0, count: n, onSave: save, onDiscard: discard }), [n, save, discard]))

  const country = draft?.country ?? 'IT', zones = useMemo(() => zoneChoices(country), [country])
  const uploadLogo = async (f: File | null) => {
    if (!f) return
    const body = new FormData(); body.append('file', f)
    setBusy('logo')
    try {
      const r = await fetch(url('/settings/brand/logo'), { method: 'POST', body }), answer = await r.json().catch(() => null)
      if (r.ok) { done('The new logo is saved.'); const { data } = await get<CompanyView>('/settings/company'); if (data) setView((v) => v && { ...v, logoUrl: data.logoUrl, version: data.version }) } else failed(failureWords(r.status, answer))
    } catch { failed('The logo did not arrive. Try again.') } finally { setBusy(null) }
  }
  const testOrder = async () => {
    setBusy('pdf')
    try {
      const r = await fetch(url('/settings/company/test-order'), { cache: 'no-store' })
      if (!r.ok) { failed(failureWords(r.status, await r.json().catch(() => null))); return }
      const href = URL.createObjectURL(await r.blob())
      window.open(href, '_blank', 'noopener'); window.setTimeout(() => URL.revokeObjectURL(href), 60_000)
    } catch { failed('The test order could not be made. Try again.') } finally { setBusy(null) }
  }

  const page = (children: React.ReactNode) => <SettingsPage title="Company" subtitle="Your firm: used on invoices, purchase orders and labels. You type each thing one time.">{children}</SettingsPage>
  if (error && !draft) return page(<Banner tone="danger" title="The company could not be read" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>{error}</Banner>)
  if (!view || !draft) return page(<div className={s.cols}><Skeleton height={420} /><Skeleton height={420} /><Skeleton height={420} /></div>)

  const text = (key: Text, label: string, hint?: string, more?: { type?: string; auto?: string }) => (
    <div id={`set-${key}`}><Field label={label} hint={hint} error={wrong[key]}><Input value={draft[key]} type={more?.type} autoComplete={more?.auto ?? 'off'} data-changed={changed.includes(key) || undefined} onChange={(e) => set(key, e.target.value)} fieldClassName={s.wide} /></Field></div>
  )
  const moves = clockMoves(view, draft)
  // "1.200" is 1200 or 1.2: the box asks, and nothing is saved before it is one amount.
  const setLimit = (typed: string) => { setAmount(typed); set('approvalCents', typedCents(typed) ?? null) }
  const people = view.people.some((p) => p.email === draft.approver) || !draft.approver ? view.people : [{ name: draft.approver, email: draft.approver }, ...view.people]
  return page(
    <div className={s.cols}>
      <div className={s.col}>
        <SetCard title="Name and address" used="On invoices, purchase orders, labels and letters">
          {view.documentName && <Banner tone="info" title={`On documents stands “${view.documentName}”`} action={<Button size="sm" onClick={() => set('name', view.documentName!)}>Take this name</Button>}>When you save a name here, it stands everywhere.</Banner>}
          {text('name', 'Company name', undefined, { auto: 'organization' })}
          {view.documentAddress && <Banner tone="info" title="On documents stands another address">{view.documentAddress.join(', ')}. When you save the address here, it stands everywhere.</Banner>}
          {text('street', 'Street', undefined, { auto: 'address-line1' })}
          {(draft.street2 || view.values.street2) && text('street2', 'Street, second line')}
          <div className={s.zip}>{text('postcode', 'Postcode')}{text('city', 'City')}{text('province', 'Prov.')}</div>
          <div id="set-country"><Field label="Country" error={wrong.country}><Listbox ariaLabel="Country" width="100%" searchable value={draft.country} onChange={(v) => set('country', v)} options={COUNTRIES.map((x) => ({ value: x, label: countryLabel(x) }))} /></Field></div>
          <div className={s.pair}>{text('email', 'E-mail', undefined, { type: 'email' })}{text('phone', 'Phone', undefined, { type: 'tel' })}</div>
          {text('website', 'Website')}
        </SetCard>
      </div>
      <div className={s.col}>
        <SetCard title="Tax" used="On every invoice you send">
          <div className={s.pair}>{text('vat', 'VAT number (P.IVA)')}{text('taxCode', 'Tax code')}</div>
          <div className={s.pair}>{text('sdi', 'SDI code')}{text('pec', 'PEC address')}</div>
          <div id="set-vatScheme"><Field label="VAT scheme" error={wrong.vatScheme}><Listbox ariaLabel="VAT scheme" width="100%" value={draft.vatScheme} onChange={(v) => set('vatScheme', v)} options={[{ value: '', label: 'Not chosen' }, { value: 'ORDINARIO', label: 'Normal (ordinario)' }, { value: 'FORFETTARIO', label: 'Flat (forfettario)' }, { value: 'OSS', label: 'One Stop Shop (OSS)' }, { value: 'IOSS', label: 'Import One Stop Shop (IOSS)' }, { value: 'ESENTE', label: 'No VAT (esente)' }]} /></Field></div>
          {old || view.values.oldTaxNumber ? text('oldTaxNumber', 'Old tax number', 'Only for old documents') : <div id="set-oldTaxNumber" className={s.between}><span className={s.note}>Old tax number: none</span><Button size="sm" variant="quiet" onClick={() => setOld(true)}>Add</Button></div>}
        </SetCard>
        <SetCard title="Defaults">
          <div id="set-market"><Field label="Main market" hint="New products start here" error={wrong.market}><Listbox ariaLabel="Main market" width="100%" value={draft.market} onChange={(v) => set('market', v)} options={[{ value: '', label: 'None' }, ...(MARKETS.includes(draft.market) || !draft.market ? MARKETS : [draft.market, ...MARKETS]).map((x) => ({ value: x, label: countryLabel(x) }))]} /></Field></div>
          {text('payOnDelivery', 'Pay on delivery is called', 'The name in your shop, for example Contrassegno. Several: put a comma between them. Nexus then does not call such an order “Not paid yet”.')}
          <div id="set-timezone" className={c.approval}>
            <Field label="Time zone" hint={clockWords(view.clock)} error={wrong.timeZone}><Listbox ariaLabel="Time zone" width="100%" searchable value={draft.timeZone} onChange={(v) => set('timeZone', v)} options={zones} /></Field>
            {moves && <Banner tone="warning" title={moves.title}>{moves.text}</Banner>}
          </div>
          <div className={c.approval}><NotInUse id="currency" label="Currency" value={view.unused.currency || 'None'} /></div>
        </SetCard>
      </div>
      <div className={s.col}>
        <SetCard title="Purchase order approval" used="Also on Purchase orders, behind the gear">
          <div id="set-approval" className={c.approval}>
            <span className={c.label} id="approval-label">When must somebody say yes?</span>
            <SegmentedControl ariaLabel="When must somebody say yes?" value={draft.approval} onChange={(v) => { set('approval', v as CompanyValues['approval']); if (v !== 'over') { set('approvalCents', null) } else setLimit(amount) }} options={[{ value: 'never', label: 'Never' }, { value: 'over', label: 'Over an amount' }, { value: 'always', label: 'Always' }]} />
          </div>
          {draft.approval !== 'never' && (
            <div className={s.pair}>
              {draft.approval === 'over' && <Field label="Amount" error={amountError(amount) ?? wrong.approvalCents}><Input inputMode="decimal" value={amount} suffix="EUR" fieldClassName={s.wide} onChange={(e) => setLimit(e.target.value)} /></Field>}
              <div id="set-approver"><Field label="Who says yes" error={wrong.approver}><Listbox ariaLabel="Who says yes" width="100%" value={draft.approver} placeholder="Choose a person" onChange={(v) => set('approver', v)} options={people.map((p) => ({ value: p.email, label: p.name }))} /></Field></div>
            </div>
          )}
          <p className={s.note}>{asksWords(view.lastOrders, draft.approval, draft.approvalCents)}</p>
        </SetCard>
        <SetCard title="Documents" used="On purchase orders and supplier e-mails" action={<Button size="sm" title={n ? 'The test order shows what is saved' : 'Opens a test order as PDF. Nothing is sent'} heldReason={busy === 'pdf' ? 'The PDF is being made…' : null} onClick={() => void testOrder()}><FileText size={13} aria-hidden /> See a test order</Button>}>
          <div id="set-logo" className={c.logoRow}>
            {view.logoUrl ? <img className={c.logo} src={view.logoUrl} alt="Your logo" /> : <span className={c.logo}>No logo</span>}
            <span className={c.logoWords}><b>Logo</b><small>PNG or JPG, 600 px wide or more</small></span>
            <Button size="sm" heldReason={busy === 'logo' ? 'The logo is on its way…' : null} onClick={() => void pickFile('image/png,image/jpeg').then(uploadLogo)}><Upload size={13} aria-hidden /> {view.logoUrl ? 'Change' : 'Add'}</Button>
          </div>
          {text('signature', 'Signature')}
          <div id="set-orderText"><Field label="Text on purchase orders" hint={draft.orderText ? `${count(draft.orderText.length)} letters` : undefined}><Textarea rows={3} style={{ minBlockSize: 60 }} value={draft.orderText} onChange={(e) => set('orderText', e.target.value)} /></Field></div>
          {text('sender', 'Sender of supplier e-mails')}
        </SetCard>
      </div>
    </div>,
  )
}
