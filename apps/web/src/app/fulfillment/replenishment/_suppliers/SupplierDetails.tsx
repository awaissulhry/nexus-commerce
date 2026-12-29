'use client'

/** Suppliers › a supplier › Details and people. Each field is saved when you leave it. */
import { useState } from 'react'
import { MessageCircle, Plus, Trash2, UserRound } from 'lucide-react'
import { Banner, Card, Field, Modal, useActionConfirm, useToast } from '@/design-system/components'
import { Button, Input, Pill, Select, Textarea } from '@/design-system/primitives'
import { SteadyWords } from '@/app/_shared/steady-words/SteadyWords'
import { NOT_WHOLE, typedWhole } from '@/lib/typed-money'
import { SUPPLIERS_API, request, wordsOf } from '../_buying/api'
import { LANGUAGES } from '../_buying/buyingWords'
import { EMAIL } from '../_buying/orderModel'
import { DELETE_WORDS, deleteSupplierQuestion } from '../_buying/questions'
import { forgetSupplierNames } from '../_buying/useSupplierNames'
import { COUNTRIES, countryName, CURRENCIES } from './countries'
import { SavedInput } from './SupplierProducts'
import type { SupplierContact, SupplierWindowRead } from './supplierTypes'
import s from '../_buying/buying.module.css'

const SHIPS: Array<[string, string]> = [['ROAD', 'Road'], ['AIR', 'Air'], ['SEA_LCL', 'Sea, part of a container'], ['SEA_FCL_20', 'Sea, 20 ft container'], ['SEA_FCL_40', 'Sea, 40 ft container']]

export function SupplierDetails({ w, narrow, held, onChanged, onGone }: { w: SupplierWindowRead; narrow: boolean; held: string | null; onChanged: () => void; onGone: () => void }) {
  const { toast } = useToast()
  const { ask, element } = useActionConfirm(DELETE_WORDS)
  const x = w.supplier
  const [person, setPerson] = useState<SupplierContact | 'new' | null>(null)
  const run = async (work: () => Promise<unknown>, words: string) => { try { await work(); forgetSupplierNames(); toast(words, 'success') } catch (e) { toast(wordsOf(e), 'danger', { duration: 8000 }) } onChanged() }
  const save = (body: Record<string, unknown>) => void run(() => request('PATCH', `${SUPPLIERS_API}/${x.id}`, body), 'Saved')
  const field = (label: string, key: string, value: string | null, extra: { type?: string; placeholder?: string } = {}) => <Field label={label}><SavedInput narrow={narrow} readOnly={!!held} type={extra.type} placeholder={extra.placeholder ?? 'Not known'} maxLength={300} value={value ?? ''} onSave={(text) => save({ [key]: text.trim() || null })} /></Field>
  const remove = async () => {
    if (!(await ask(deleteSupplierQuestion(x.name)))) return
    try { await request('DELETE', `${SUPPLIERS_API}/${x.id}`); forgetSupplierNames(); toast(`${x.name} is deleted`, 'info'); onGone() } catch (e) { toast(wordsOf(e), 'danger', { duration: 9000 }) }
  }
  return (
    <div className={s.two}>
      <Card header="Details">
        <div className={s.fields}>
          <div className={s.wide2}><Field label="Name" required><SavedInput narrow={narrow} readOnly={!!held} maxLength={200} value={x.name} onSave={(text) => { if (text.trim()) save({ name: text.trim() }); else toast('A supplier needs a name', 'danger') }} /></Field></div>
          <Field label="Country"><Select size="sm" touch={narrow} disabled={!!held} value={x.countryCode ?? ''} onChange={(e) => save({ country: e.target.value || null })}><option value="">Not known</option>{[...new Set([...(x.countryCode ? [x.countryCode] : []), ...COUNTRIES])].map((c) => <option key={c} value={c}>{countryName(c)}</option>)}</Select></Field>
          <Field label="State"><Select size="sm" touch={narrow} disabled={!!held} value={x.isActive ? 'on' : 'off'} onChange={(e) => save({ isActive: e.target.value === 'on' })}><option value="on">Active</option><option value="off">Paused</option></Select></Field>
          <div className={s.wide2}><Field label="E-mail for orders" error={x.email ? undefined : 'Without it, orders go out by link only'}><SavedInput narrow={narrow} readOnly={!!held} type="email" value={x.email ?? ''} placeholder="name@supplier.com" onSave={(text) => { if (!text.trim() || EMAIL.test(text.trim())) save({ email: text.trim() || null }); else toast('This is not an e-mail address', 'danger') }} /></Field></div>
          <div className={s.wide2}>{field('Phone', 'phone', x.phone, { type: 'tel' })}</div>
          <Field label="Currency"><Select size="sm" touch={narrow} disabled={!!held} title="Old prices keep their currency" value={x.currency} onChange={(e) => save({ defaultCurrency: e.target.value })}>{[...new Set([x.currency, ...CURRENCIES])].map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label="Language" hint={x.ownLanguage ? undefined : `Now ${LANGUAGES[x.language]}`}><Select size="sm" touch={narrow} disabled={!!held} value={x.ownLanguage ?? ''} onChange={(e) => save({ language: e.target.value || null })}><option value="">By country</option>{Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</Select></Field>
          <div className={s.wide2}><Field label="Ships by"><Select size="sm" touch={narrow} disabled={!!held} value={w.shipping?.mode ?? ''} onChange={(e) => { if (e.target.value) void run(() => request('PUT', `/api/fulfillment/supplier-shipping-profiles/${x.id}`, { ...w.shipping, mode: e.target.value }), 'Saved. To order shows how full the container gets.') }}><option value="" disabled>Not known</option>{SHIPS.map(([v, words]) => <option key={v} value={v}>{words}</option>)}</Select></Field></div>
          <div className={s.wide2}>{field('Street', 'addressLine1', x.addressLine1)}</div>
          {field('Post code', 'postalCode', x.postalCode)}{field('City', 'city', x.city)}
          <div className={s.wide2}>{field('Contact person', 'contactName', x.contactName)}</div>
          {field('VAT number', 'taxId', x.taxId)}
          <Field label="Pieces a day" hint="What they can make"><SavedInput narrow={narrow} readOnly={!!held} placeholder="Not known" value={x.productionUnitsPerDay == null ? '' : String(x.productionUnitsPerDay)} onSave={(text) => { const n = typedWhole(text); if (n === undefined) toast(NOT_WHOLE, 'danger'); else save({ productionUnitsPerDay: n || null }) }} /></Field>
          <div className={s.full}><Notes value={x.notes ?? ''} readOnly={!!held} onSave={(notes) => save({ notes: notes.trim() || null })} /></div>
          <div className={s.full}><Button size="sm" variant="danger-outline" touch={narrow} heldReason={held ?? (w.orderCount ? `They have ${w.orderCount} orders: set the state to Paused` : null)} onClick={() => void remove()}><Trash2 size={13} aria-hidden /> Delete supplier</Button></div>
        </div>
      </Card>
      <Card header="People" headerAction={<Button size="sm" touch={narrow} heldReason={held} onClick={() => setPerson('new')}><Plus size={13} aria-hidden /> Add person</Button>}>
        <div className={s.list}>
          {w.contacts.length === 0 && <span className={s.muted}>{x.contactName ? `${x.contactName} gets the orders at ${x.email ?? 'no address yet'}.` : 'No person yet.'}</span>}
          {w.contacts.map((c) => (
            <div className={s.item} key={c.id}>
              <UserRound size={16} aria-hidden />
              <span className={s.stack}><Button variant="link" inline className={s.tap} onClick={() => setPerson(c)}><b>{c.name}</b></Button><span className={`${s.sub} ${s.whole}`}>{[c.role, c.email ?? 'no e-mail', c.phone].filter(Boolean).join(' · ')}</span></span>
              <span className={s.grow} />
              {c.whatsapp && <Button size="sm" touch={narrow} asChild><a href={`https://wa.me/${c.whatsapp.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp to ${c.name}`}><MessageCircle size={13} aria-hidden /></a></Button>}
              {c.email && c.email.toLowerCase() === x.email?.toLowerCase() ? <Pill tone="success" size="sm">Gets the orders</Pill> : <Button size="sm" touch={narrow} heldReason={held ?? (c.email ? null : 'No e-mail address yet')} onClick={() => void run(() => request('POST', `${SUPPLIERS_API}/${x.id}/contacts/${c.id}/main`), `${c.name} gets the orders from now on`)}>Send orders to them</Button>}
            </div>
          ))}
        </div>
      </Card>
      {person && <Person supplierId={x.id} person={person === 'new' ? null : person} narrow={narrow} held={held} onClose={() => setPerson(null)} onDone={(words) => { setPerson(null); toast(words, 'success'); onChanged() }} />}
      {element}
    </div>
  )
}

function Notes({ value, readOnly, onSave }: { value: string; readOnly: boolean; onSave: (text: string) => void }) {
  const [text, setText] = useState<string | null>(null)
  return <Field label="Notes (only your team sees them)"><Textarea rows={3} className={s.noteBox} readOnly={readOnly} maxLength={4000} value={text ?? value} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text !== null && text !== value) onSave(text); setText(null) }} /></Field>
}

const FIELDS: Array<[Exclude<keyof SupplierContact, 'id' | 'isPrimary' | 'notes'>, string, string?]> = [['name', 'Name'], ['role', 'What they do', 'Orders, quality…'], ['email', 'E-mail'], ['phone', 'Phone'], ['whatsapp', 'WhatsApp'], ['wechat', 'WeChat']]
function Person({ supplierId, person, narrow, held, onClose, onDone }: { supplierId: string; person: SupplierContact | null; narrow: boolean; held: string | null; onClose: () => void; onDone: (words: string) => void }) {
  const [f, setF] = useState<Record<string, string>>(Object.fromEntries([...FIELDS.map(([k]) => [k, (person?.[k] as string | null) ?? '']), ['notes', person?.notes ?? '']]))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const url = `${SUPPLIERS_API}/${supplierId}/contacts`
  const run = async (work: () => Promise<unknown>, words: string) => { setBusy(true); setError(null); try { await work(); onDone(words) } catch (e) { setError(wordsOf(e)); setBusy(false) } }
  const reason = held ?? (busy ? 'Saving…' : !f.name.trim() ? 'Write the name first' : f.email.trim() && !EMAIL.test(f.email.trim()) ? 'Write a whole e-mail address' : null)
  const save = () => { if (!reason) void run(() => (person ? request('PATCH', `${url}/${person.id}`, f) : request('POST', url, f)), person ? 'Saved' : `${f.name.trim()} is added`) }
  return (
    <Modal open onClose={onClose} size="md" busy={busy} title={person ? person.name : 'Add a person'}
      footer={<div className={s.foot}>{person && <Button variant="danger-outline" touch={narrow} heldReason={held ?? (busy ? 'One moment' : null)} onClick={() => void run(() => request('DELETE', `${url}/${person.id}`), `${person.name} is removed`)}><Trash2 size={14} aria-hidden /> Remove</Button>}<span className={s.grow} /><Button touch={narrow} onClick={onClose}>Cancel</Button><Button variant="primary" touch={narrow} heldReason={reason} onClick={save}><SteadyWords now={busy ? 'Saving…' : 'Save'} all={['Save', 'Saving…']} /></Button></div>}>
      <div className={s.fields3}>
        {error && <div className={s.full}><Banner tone="danger" title="Not saved">{error}</Banner></div>}
        {FIELDS.map(([k, label, placeholder]) => <Field key={k} label={label} required={k === 'name'}><Input touch={narrow} type={k === 'email' ? 'email' : undefined} placeholder={placeholder} value={f[k]} maxLength={200} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') save() }} /></Field>)}
        <div className={s.full}><Field label="Notes"><Textarea rows={2} value={f.notes} maxLength={2000} onChange={(e) => setF((x) => ({ ...x, notes: e.target.value }))} /></Field></div>
      </div>
    </Modal>
  )
}
