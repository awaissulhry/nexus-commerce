'use client'

/** The four windows of Rules: an exception, a return address, a text in five languages, and what a word of a channel means. */
import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { REASON_IDS, REASONS, TEXT_KINDS, type ReasonId, type ReturnAddressInput, type ReturnExceptionView, type ReturnTextKind, type RuleText } from '@nexus/shared/returns'
import { DateField, Field, Listbox, MultiSelect, Tabs } from '@/design-system/components'
import { Button, Checkbox, Input, Textarea } from '@/design-system/primitives'
import { countryWords } from '../../../insights/_lib/words'
import { AskWindow, Problem, usePress, useQuestion, WAIT } from '../_asks/ask'
import { DESK, drop, press, put, read } from '../_lib/api'
import { FootWords, partStyles as s, Reading } from '../_parts/parts'

type Saved = (words: string, undo?: () => Promise<string | null>) => void
/** A press without a change sends nothing. */
const SAME = 'Nothing is changed yet.'
interface Frame { onClose: () => void; onSaved: Saved }
const COUNTRIES = ['IT', 'DE', 'FR', 'ES', 'UK', 'AT', 'BE', 'NL', 'PL', 'SE', 'IE', 'PT', 'CH', 'DK', 'FI', 'CZ'].map((id) => ({ value: id, label: countryWords(id) }))
const CHANNELS = [{ value: 'EBAY', label: 'eBay' }, { value: 'SHOPIFY', label: 'Shopify' }, { value: 'ETSY', label: 'Etsy' }]
const typeWords = (type: string) => { const words = type.replace(/_/g, ' ').toLowerCase(); return words.charAt(0).toUpperCase() + words.slice(1) }

export function ExceptionWindow({ one, types, onClose, onSaved }: Frame & { one: ReturnExceptionView | null; types: readonly string[] }) {
  const { busy, run } = usePress()
  const [problem, setProblem] = useState<string | null>(null)
  const [form, setForm] = useState(() => ({
    name: one?.name ?? '', channels: one?.channels ?? [], countries: one?.countries ?? [], productTypes: one?.productTypes ?? [], boughtFrom: one?.boughtFrom?.slice(0, 10) ?? '', boughtTo: one?.boughtTo?.slice(0, 10) ?? '', companies: one?.companies ?? false,
    windowDays: one?.windowDays ? String(one.windowDays) : '', backUntil: one?.backUntil?.slice(0, 10) ?? '', askFirst: one?.askFirst ?? false, feePercent: one?.feePercent ? String(one.feePercent) : '', notTaken: one?.notTaken ?? false,
  }))
  const [first] = useState(form), same = one !== null && JSON.stringify(form) === JSON.stringify(first)
  const set = (next: Partial<typeof form>) => setForm({ ...form, ...next })
  const body = { ...form, name: form.name.trim(), boughtFrom: form.boughtFrom || null, boughtTo: form.boughtTo || null, backUntil: form.backUntil || null, windowDays: form.windowDays ? Number(form.windowDays) : null, feePercent: form.feePercent ? Number(form.feePercent) : null }
  const path = one ? `${DESK}/rules/exceptions/${encodeURIComponent(one.id)}` : `${DESK}/rules/exceptions`
  const save = () => run(async () => {
    setProblem(null)
    const answer = one ? await put<{ id: string; undo: Record<string, unknown> | null }>(path, body) : await press<{ id: string; undo: Record<string, unknown> | null }>(path, body)
    if (!answer.data) { setProblem(answer.error); return }
    const { id, undo } = answer.data
    onSaved(`“${body.name}” is saved.`, async () => (undo ? await put(`${DESK}/rules/exceptions/${encodeURIComponent(id)}`, undo) : await drop(`${DESK}/rules/exceptions/${encodeURIComponent(id)}`)).error)
  })
  const remove = () => run(async () => {
    const answer = await drop<{ undo: Record<string, unknown> }>(path)
    if (!answer.data) { setProblem(answer.error); return }
    const back = answer.data.undo
    onSaved(`“${one!.name}” is gone.`, async () => (await press(`${DESK}/rules/exceptions`, back)).error)
  })
  const nothing = !body.windowDays && !body.backUntil && !body.askFirst && !body.feePercent && !body.notTaken
  return (
    <AskWindow title={one ? 'Change the exception' : 'New exception'} about="It wins over the table, only for the returns that fit" size="lg" busy={busy} onClose={onClose} no={null}
      foot={one ? <Button variant="danger-outline" size="sm" heldReason={busy ? WAIT : null} onClick={() => void remove()}><Trash2 size={13} aria-hidden /> Delete</Button> : undefined}
      main={<><Button heldReason={busy ? WAIT : null} onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={busy ? WAIT : !body.name ? 'Give it a name first.' : nothing ? 'Say what is different.' : same ? SAME : null} onClick={() => void save()}>Save</Button></>}>
      <div className={s.ask}>
        {problem && <Problem title="It was not saved">{problem}</Problem>}
        <Field label="Name"><Input value={form.name} data-autofocus maxLength={80} placeholder="Christmas: bought 1 Nov to 25 Dec" onChange={(e) => set({ name: e.target.value })} /></Field>
        <h3 className={s.h}>For which returns</h3>
        <div className={s.three}>
          <Field label="Channels"><MultiSelect value={form.channels} onChange={(channels) => set({ channels })} options={CHANNELS} placeholder="All but Amazon" /></Field>
          <Field label="Countries"><MultiSelect value={form.countries} onChange={(countries) => set({ countries })} options={COUNTRIES} placeholder="All" /></Field>
          <Field label="Kinds of product"><MultiSelect value={form.productTypes} onChange={(productTypes) => set({ productTypes })} options={[...new Set([...types, ...form.productTypes])].map((type) => ({ value: type, label: typeWords(type) }))} placeholder="All" /></Field>
          <Field label="Bought from"><DateField value={form.boughtFrom} onChange={(boughtFrom) => set({ boughtFrom })} clearable /></Field>
          <Field label="Bought until"><DateField value={form.boughtTo} onChange={(boughtTo) => set({ boughtTo })} clearable /></Field>
        </div>
        <Checkbox checked={form.companies} onChange={() => set({ companies: !form.companies })} label="Only companies (they have no right to withdraw)" />
        <h3 className={s.h}>What is different</h3>
        <div className={s.three}>
          <Field label="Days to send back" hint="14 at least"><Input value={form.windowDays} inputMode="numeric" placeholder="As the table" onChange={(e) => set({ windowDays: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Back until"><DateField value={form.backUntil} onChange={(backUntil) => set({ backUntil })} clearable /></Field>
          <Field label="Fee in percent" hint="After the 14 days. Never on eBay"><Input value={form.feePercent} inputMode="numeric" placeholder="As the table" onChange={(e) => set({ feePercent: e.target.value.replace(/\D/g, '') })} /></Field>
        </div>
        <Checkbox checked={form.askFirst} onChange={() => set({ askFirst: !form.askFirst })} label="Never say yes by itself: a person looks first" />
        <Checkbox checked={form.notTaken} onChange={() => set({ notTaken: !form.notTaken })} label="Not taken back. Ask a lawyer first: a private buyer has rights" />
      </div>
    </AskWindow>
  )
}

export function AddressWindow({ country, own, version, onClose, onSaved }: Frame & { country: string; own: ReturnAddressInput | null; version: number }) {
  const { busy, run } = usePress()
  const [problem, setProblem] = useState<string | null>(null)
  const [form, setForm] = useState<ReturnAddressInput>(own ?? { country, name: '', address: '', address2: '', postalCode: '', city: '', toCountry: country === '*' ? 'IT' : country })
  const [first] = useState(form), same = own !== null && JSON.stringify(form) === JSON.stringify(first)
  const set = (next: Partial<ReturnAddressInput>) => setForm({ ...form, ...next })
  const send = (body: Record<string, unknown>, words: string) => run(async () => {
    setProblem(null)
    const answer = await put<{ undo: Record<string, unknown> }>(`${DESK}/rules/addresses`, { ...body, version })
    if (!answer.data) { setProblem(answer.error); return }
    const back = answer.data.undo
    onSaved(words, async () => (await put(`${DESK}/rules/addresses`, back)).error)
  })
  const missing = !form.name.trim() || !form.address.trim() || !form.postalCode.trim() || !form.city.trim()
  const who = country === '*' ? 'every other country' : countryWords(country)
  return (
    <AskWindow title={`Return address for ${who}`} about="Labels of buyers there lead to it" size="md" busy={busy} onClose={onClose} no={null}
      foot={own ? <Button variant="danger-outline" size="sm" heldReason={busy ? WAIT : null} onClick={() => void send({ country, address: null }, 'The address is gone. The next one counts.')}><Trash2 size={13} aria-hidden /> Take it away</Button> : undefined}
      main={<><Button heldReason={busy ? WAIT : null} onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={busy ? WAIT : missing ? 'Name, street, code and city are needed.' : same ? SAME : null} onClick={() => void send({ address: { ...form, address2: form.address2?.trim() || null } }, 'The address is saved. New labels lead there.')}>Save</Button></>}>
      <div className={s.ask}>
        {problem && <Problem title="It was not saved">{problem}</Problem>}
        <Field label="Name"><Input value={form.name} data-autofocus onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Street and number"><Input value={form.address} onChange={(e) => set({ address: e.target.value })} /></Field>
        <Field label="Second line" hint="If there is one"><Input value={form.address2 ?? ''} onChange={(e) => set({ address2: e.target.value })} /></Field>
        <div className={s.three}>
          <Field label="Post code"><Input value={form.postalCode} onChange={(e) => set({ postalCode: e.target.value })} /></Field>
          <Field label="City"><Input value={form.city} onChange={(e) => set({ city: e.target.value })} /></Field>
          <Field label="Country"><Listbox value={form.toCountry} onChange={(v) => set({ toCountry: String(v) })} options={COUNTRIES} ariaLabel="Country" width="100%" /></Field>
        </div>
      </div>
    </AskWindow>
  )
}

export function TextWindow({ kind, held, onClose, onSaved }: Frame & { kind: ReturnTextKind; held: string | null }) {
  const { busy, run } = usePress()
  const { data, error, again } = useQuestion<RuleText>(kind, () => read<RuleText>(`${DESK}/rules/texts/${kind}`))
  const [language, setLanguage] = useState('it')
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const about = TEXT_KINDS[kind].says
  if (!data) return <AskWindow title={TEXT_KINDS[kind].name} about={about} busy={false} onClose={onClose} no="Close"><Reading error={error} again={again} /></AskWindow>
  const one = data.languages.find((lang) => lang.id === language) ?? data.languages[0]
  const text = typed[one.id] ?? one.text
  const save = (next: string | null, words: string) => run(async () => {
    setProblem(null)
    const answer = await put<{ undo: Record<string, unknown> }>(`${DESK}/rules/texts`, { kind, language: one.id, text: next, version: data.version })
    if (!answer.data) { setProblem(answer.error); if (answer.code === 'CHANGED') again(); return }
    setTyped(({ [one.id]: _gone, ...rest }) => rest)
    again()
    const back = answer.data.undo
    onSaved(words, async () => { const undone = await put(`${DESK}/rules/texts`, back); again(); return undone.error })
  })
  return (
    <AskWindow title={TEXT_KINDS[kind].name} about={about} busy={busy} onClose={onClose} no="Close" foot={<FootWords>Nexus fills these in: {data.fields.map((field) => `{${field}}`).join(' ')}</FootWords>}
      main={<Button variant="primary" heldReason={busy ? WAIT : held ?? (text.trim() === one.text.trim() ? 'Nothing changed.' : text.trim() ? null : 'Write the text first.')} onClick={() => void save(text.trim(), `The ${one.name} text is saved.`)}>Save {one.name}</Button>}>
      <div className={s.ask}>
        {problem && <Problem title="It was not saved">{problem}</Problem>}
        <Tabs ariaLabel="Language" active={one.id} onChange={setLanguage} tabs={data.languages.map((lang) => ({ id: lang.id, label: `${lang.name}${typed[lang.id] !== undefined && typed[lang.id].trim() !== lang.text.trim() ? ' •' : ''}` }))} />
        <Field label={`The text in ${one.name}`}><Textarea value={text} rows={7} readOnly={!!held} lang={one.id} onChange={(e) => setTyped({ ...typed, [one.id]: e.target.value })} /></Field>
        {one.own && !held && <span><Button size="sm" variant="quiet" heldReason={busy ? WAIT : null} onClick={() => void save(null, `The ${one.name} text of Nexus is back.`)}>Take the text of Nexus again</Button></span>}
      </div>
    </AskWindow>
  )
}

export function WordWindow({ version, onClose, onSaved }: Frame & { version: number }) {
  const { busy, run } = usePress()
  const [channel, setChannel] = useState('EBAY')
  const [word, setWord] = useState('')
  const [reason, setReason] = useState<ReasonId>('small')
  const [problem, setProblem] = useState<string | null>(null)
  const save = () => run(async () => {
    const answer = await put<{ undo: Record<string, unknown> }>(`${DESK}/rules/words`, { channel, word: word.trim(), reason, version })
    if (!answer.data) { setProblem(answer.error); return }
    const back = answer.data.undo
    onSaved(`“${word.trim()}” means: ${REASONS[reason].toLowerCase()}.`, async () => (await put(`${DESK}/rules/words`, back)).error)
  })
  return (
    <AskWindow title="A word of a channel" about="When a return comes with this word, it gets our reason" size="md" busy={busy} onClose={onClose} main={<Button variant="primary" heldReason={busy ? WAIT : word.trim() ? null : 'Write the word first.'} onClick={() => void save()}>Save</Button>}>
      <div className={s.ask}>
        {problem && <Problem title="It was not saved">{problem}</Problem>}
        <Field label="Their word" hint="As the channel writes it"><Input value={word} data-autofocus maxLength={120} placeholder="NOT_AS_DESCRIBED" onChange={(e) => setWord(e.target.value)} /></Field>
        <div className={s.two}>
          <Field label="Channel"><Listbox value={channel} onChange={(v) => setChannel(String(v))} options={[{ value: 'AMAZON', label: 'Amazon' }, ...CHANNELS]} ariaLabel="Channel" searchable={false} width="100%" /></Field>
          <Field label="Our word"><Listbox value={reason} onChange={(v) => setReason(v as ReasonId)} options={REASON_IDS.filter((id) => id !== 'none').map((id) => ({ value: id, label: REASONS[id] }))} ariaLabel="Our word" searchable={false} width="100%" /></Field>
        </div>
      </div>
    </AskWindow>
  )
}
