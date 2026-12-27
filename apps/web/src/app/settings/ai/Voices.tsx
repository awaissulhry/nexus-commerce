'use client'

/** AI › Voices: how the texts of a brand should sound. Content › Brand kit shows the voice of one brand; here stand all of them, also for one market or language. */
import { useEffect, useMemo, useState } from 'react'
import { MessageSquareQuote, Plus, Trash2 } from 'lucide-react'
import { Banner, EmptyState, Field, Listbox, Modal, SuggestField } from '@/design-system/components'
import { Button, Input, Textarea, Toggle } from '@/design-system/primitives'
import { PlainList, type PlainColumn } from '../../_shared/plain-list/PlainList'
import { finds } from '../../_shared/plain-list/plainList'
import { get, seg, send, useRead } from '../../channels/_lib/api'
import { agoWords } from '../../channels/_lib/words'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { partStyles as p } from '../_parts/Lines'
import { LANGUAGE_CHOICES, languageName, MARKET_CHOICES, marketName } from '../terminology/wordsModel'
import { NEW_VOICE, voiceBody, voiceForm, type VoiceForm, type VoiceRow } from './aiModel'
import { NotRead } from './parts'
import c from './ai.module.css'

const PATH = '/ai/brand-voices', nameOf = (v: VoiceRow) => v.brand ?? 'All brands'
export function Voices() {
  const read = useRead<{ rows: VoiceRow[] }>(PATH), { done, failed } = useUndo(false), [open, setOpen] = useState<{ row: VoiceRow | null } | null>(null), rows = read.data?.rows ?? null
  const flip = async (v: VoiceRow) => {
    read.set((old) => ({ rows: old.rows.map((one) => (one.id === v.id ? { ...one, isActive: !v.isActive } : one)) }))
    const { error } = await send('PATCH', `${PATH}/${seg(v.id)}`, { isActive: !v.isActive })
    void read.reload()
    if (error) failed(error); else done(v.isActive ? `The voice of ${nameOf(v)} is off.` : `The voice of ${nameOf(v)} is on.`)
  }
  const drop = async (v: VoiceRow) => {
    setOpen(null)
    const { error } = await send('DELETE', `${PATH}/${seg(v.id)}`)
    void read.reload()
    if (error) failed(error); else done(`The voice of ${nameOf(v)} is deleted.`, async () => { const back = await send('POST', PATH, { ...voiceBody(voiceForm(v)), isActive: v.isActive }); void read.reload(); return back.error })
  }
  const columns = useMemo<PlainColumn<VoiceRow>[]>(() => [
    { id: 'brand', head: 'Brand', width: 180, first: 'asc', by: nameOf, phone: 'title', draw: (v) => <b>{nameOf(v)}</b> },
    { id: 'body', head: 'How it sounds', grow: 2, min: 260, draw: (v) => <span className={p.name}><span className={c.cut} title={v.body}>{v.body}</span>{v.notes && <span className={`${p.sub} ${c.cut}`} title={v.notes}>Note: {v.notes}</span>}</span> },
    { id: 'where', head: 'Where', width: 200, by: (v) => `${v.language ?? ''}${v.marketplace ?? ''}`, draw: (v) => [v.language ? languageName(v.language) : 'All languages', v.marketplace ? marketName(v.marketplace) : 'all markets'].join(', ') },
    { id: 'changed', head: 'Changed', width: 120, by: (v) => v.updatedAt, draw: (v) => agoWords(new Date(v.updatedAt), new Date()) },
    { id: 'on', head: 'On', width: 80, phone: 'aside', by: (v) => Number(!v.isActive), draw: (v) => <Toggle size="sm" checked={v.isActive} aria-label={`The voice of ${nameOf(v)}`} onChange={() => void flip(v)} /> },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [])
  const add = <Button size="sm" variant="primary" onClick={() => setOpen({ row: null })}><Plus size={13} aria-hidden /> New voice</Button>
  return (
    <div id="set-voices" className={c.stack}>
      {rows && <NotRead what="The voices" read={read} />}
      <PlainList label="Voices" noun={['voice', 'voices']} rows={read.error && !rows ? [] : rows} rowId={(v) => v.id} columns={columns} onOpen={(row) => setOpen({ row })} opens="change the voice" tools={add}
        empty={read.error && !rows ? <EmptyState title="The voices could not be read" description={read.error} action={<Button size="sm" onClick={() => void read.reload()}>Try again</Button>} /> : <EmptyState icon={<MessageSquareQuote size={20} aria-hidden />} title="No voice yet" description="For example: short sentences, technical, no big promises. AI follows it in every text it writes." action={add} />} />
      <VoiceWindow open={open} rows={rows ?? []} onClose={() => setOpen(null)} onDrop={(v) => void drop(v)} onSaved={(words) => { setOpen(null); void read.reload(); done(words) }} />
    </div>
  )
}

function VoiceWindow({ open, rows, onClose, onDrop, onSaved }: { open: { row: VoiceRow | null } | null; rows: readonly VoiceRow[]; onClose: () => void; onDrop: (row: VoiceRow) => void; onSaved: (words: string) => void }) {
  const [f, setF] = useState<VoiceForm>(NEW_VOICE), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), [brands, setBrands] = useState<string[]>([])
  const row = open?.row ?? null, held = busy ? 'Saving…' : f.body.trim() ? null : 'Write how it should sound.', set = (more: Partial<VoiceForm>) => setF((old) => ({ ...old, ...more }))
  useEffect(() => { if (open) { setF(open.row ? voiceForm(open.row) : NEW_VOICE); setProblem(null) } }, [open])
  useEffect(() => { if (open && !brands.length) void get<{ brands: Array<{ brand: string }> }>('/brand-kits/_meta/brands').then(({ data }) => setBrands([...new Set([...(data?.brands ?? []).map((one) => one.brand), ...rows.flatMap((one) => one.brand ?? [])])])) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const fits = f.brand.trim() && !brands.includes(f.brand.trim()) ? brands.filter((one) => finds(f.brand, one)).slice(0, 6) : []
  const save = async () => {
    if (held) return
    setBusy(true); setProblem(null)
    const { error } = row ? await send('PATCH', `${PATH}/${seg(row.id)}`, voiceBody(f)) : await send('POST', PATH, voiceBody(f))
    setBusy(false)
    if (error) setProblem(error); else onSaved('The voice is saved. AI follows it from the next text on.')
  }
  return (
    <Modal open={open !== null} onClose={onClose} size="lg" busy={busy} title={row ? `The voice of ${nameOf(row)}` : 'New voice'} footer={<>{row && <Button onClick={() => onDrop(row)}><Trash2 size={13} aria-hidden /> Delete</Button>}<span className="grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => void save()}>Save</Button></>}>
      <div className={p.stack}>
        {problem && <Banner tone="danger" title="Not saved">{problem}</Banner>}
        <Field label="How it sounds"><Textarea data-autofocus rows={7} value={f.body} placeholder="Short sentences. Technical, calm. No big promises. Speak to the rider." onChange={(e) => set({ body: e.target.value })} /></Field>
        <div className={c.three}>
          <Field label="Brand" hint="Empty: all brands"><SuggestField className={p.even} ariaLabel="Brand" value={f.brand} onChange={(brand) => set({ brand })} items={fits.map((one) => ({ id: one, name: one, onSelect: () => set({ brand: one }) }))} /></Field>
          <Field label="Language"><Listbox ariaLabel="Language" width="100%" value={f.language} onChange={(language) => set({ language })} options={[{ value: '', label: 'All languages' }, ...LANGUAGE_CHOICES]} /></Field>
          <Field label="Market"><Listbox ariaLabel="Market" width="100%" value={f.marketplace} onChange={(marketplace) => set({ marketplace })} options={[{ value: '', label: 'All markets' }, ...MARKET_CHOICES]} /></Field>
        </div>
        <Field label="A note for your team" hint="AI never sees it"><Input value={f.notes} maxLength={400} onChange={(e) => set({ notes: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}
