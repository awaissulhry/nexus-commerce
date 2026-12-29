'use client'

/** How the campaigns are cut: a picture where one box is one campaign, or a structure of the person's own. */
import { Fragment, useState } from 'react'
import { ArrowDown, Bot, Check, Package, Plus, X } from 'lucide-react'
import { Banner, Field, Listbox, Thumbnail } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl, Tag, Textarea, Toggle, TokenChip, ToolbarButton } from '@/design-system/primitives'
import type { MakerForm } from '../_makers/useMaker'
import { Card } from '../_makers/parts'
import { typedWords } from '../_makers/plans'
import { cuts, MATCHES, PARTS, themeWords, THEMES, type PartKind, type Structure as How, type WizardForm, type WordGroup } from './wizard'
import { TypedModal } from '../../_parts/TypedKept'

export function Structure({ f, set }: { f: WizardForm; set: MakerForm<WizardForm>['set'] }) {
  const made = cuts(f), first = f.products[0]
  return (
    <Card step={2} done={made.length > 0} title="Structure" sub="How the campaigns are cut. One box is one campaign." right={<SegmentedControl wrap ariaLabel="Structure" value={f.structure} onChange={(v) => set({ structure: v as How, gone: [], ...(v === 'custom' ? { who: 'rules' as const } : {}) })} options={[{ value: 'standard', label: 'Standard, 5' }, { value: 'advanced', label: 'Advanced, 11' }, { value: 'custom', label: 'My own' }]} />}>
      {f.structure === 'custom' ? <Own f={f} set={set} /> : (
        <div className="mk-struct">
          <div className="prod"><Thumbnail src={first?.imageUrl ?? null} alt="" size="lg" /><span>{first ? first.name || first.sku : 'Your product'}</span></div>
          <div className="mk-mx"><span className="h">No words</span><span className="c1 wide"><Bot size={14} aria-hidden /> Automatic: Amazon finds the searches</span><span className="h" />{THEMES.map((k) => <span key={k} className="h c">{themeWords(k)}</span>)}
            {f.structure === 'advanced' ? MATCHES.map((m) => <Fragment key={m.word}><span className="h">{m.word}</span>{THEMES.map((k) => <span key={k} className="c1"><Check size={13} aria-hidden /> {m.word}</span>)}</Fragment>) : <><span className="h">All words</span>{THEMES.map((k) => <span key={k} className="c1"><Check size={13} aria-hidden /> One campaign</span>)}</>}
            <span className="h">Pages</span><span className="c1 wide"><Package size={14} aria-hidden /> Products: on the pages of others</span></div>
          <Apart f={f} set={set} />
        </div>
      )}
    </Card>
  )
}
const Apart = ({ f, set }: { f: WizardForm; set: MakerForm<WizardForm>['set'] }) => (
  <div className="iso"><span className="mk-lv"><Toggle checked={f.apart} onChange={(apart) => set({ apart })} aria-label="Keep them apart" /> <b>Keep them apart</b></span><span>{f.structure === 'standard' ? 'Blocks your words in the automatic campaign.' : 'A search goes to one campaign only: exact first, then phrase, then broad, then automatic.'}</span><span className="mk-lv ads-small"><ArrowDown size={13} aria-hidden /> The blocks change by themselves with your words</span></div>
)

function Own({ f, set }: { f: WizardForm; set: MakerForm<WizardForm>['set'] }) {
  const [open, setOpen] = useState<string | null>(null), names = cuts(f), group = (id: string, p: Partial<WordGroup>) => set((x) => ({ groups: x.groups.map((g) => (g.id === id ? { ...g, ...p } : g)) })), part = (i: number, p: { kind?: PartKind; text?: string }) => set((x) => ({ parts: x.parts.map((y, j) => (j === i ? { ...y, ...p } : y)) }))
  const at = f.groups.find((g) => g.id === open), twice = names.length !== new Set(names.map((n) => n.name)).size
  return (
    <div className="ads-col ads-gap">
      <Field label="Kinds of campaigns"><span className="ads-row">{([['auto', 'Automatic'], ['words', 'With words'], ['products', 'Products']] as const).map(([k, l]) => <Checkbox key={k} checked={f.kinds[k]} onChange={(e) => set((x) => ({ kinds: { ...x.kinds, [k]: e.target.checked } }))} label={l} />)}</span></Field>
      {f.kinds.words && <Field label="Groups of words" hint="Each tick makes one campaign with the words of its group">
        <div className="mk-lines">{f.groups.map((g) => (
          <div className="mk-line" key={g.id}><span className="mk-w230"><Input size="sm" value={g.name} onChange={(e) => group(g.id, { name: e.target.value })} aria-label="Name of the group" /></span>
            {MATCHES.map((m) => <Checkbox key={m.word} checked={g.matches.includes(m.match)} onChange={(e) => group(g.id, { matches: e.target.checked ? [...g.matches, m.match] : g.matches.filter((x) => x !== m.match) })} label={m.word} />)}{!g.matches.length && <span className="mk-over ads-small">Tick a match</span>}
            <span className="ads-grow" /><Button size="sm" onClick={() => setOpen(g.id)}>{g.words.length ? `${g.words.length} words` : <><Plus size={12} aria-hidden /> Words</>}</Button><ToolbarButton size="sm" icon={<X size={14} />} label={`Remove ${g.name}`} onClick={() => set((x) => ({ groups: x.groups.filter((y) => y.id !== g.id) }))} /></div>))}
          <span><Button size="sm" onClick={() => set((x) => ({ groups: [...x.groups, { id: crypto.randomUUID().slice(0, 8), name: `Group ${x.groups.length + 1}`, matches: ['BROAD'], words: [] }] }))}><Plus size={13} aria-hidden /> Add a group</Button></span></div></Field>}
      <Field label="How the names are made"><div className="ads-row"><Tag>{f.group.trim() || 'Campaign'}</Tag>{f.parts.map((t, i) => <Fragment key={i}><span className="ads-muted">–</span><TokenChip onRemove={() => set((x) => ({ parts: x.parts.filter((_, j) => j !== i) }))} removeLabel="Remove this part"><span className="ads-row tight"><Listbox size="sm" width={160} ariaLabel="Part of the name" value={t.kind} onChange={(kind) => part(i, { kind: kind as PartKind })} options={[...PARTS]} />{t.kind === 'text' && <span className="mk-w120"><Input size="sm" value={t.text} placeholder="Your text" onChange={(e) => part(i, { text: e.target.value })} aria-label="My own text" /></span>}</span></TokenChip></Fragment>)}<Button size="sm" onClick={() => set((x) => ({ parts: [...x.parts, { kind: 'text', text: '' }] }))}><Plus size={13} aria-hidden /> Add a part</Button></div></Field>
      <div className="ads-live"><section><h4>This makes {names.length} {names.length === 1 ? 'campaign' : 'campaigns'}</h4><div className="mk-names">{names.slice(0, 12).map((n) => <span key={n.id}>{n.name}</span>)}{names.length > 12 && <span>and {names.length - 12} more</span>}</div></section></div>
      {twice && <Banner tone="warning" title="Two campaigns have the same name">Add “Match” or “Group of words” to the name, so each one is different.</Banner>}
      {names.length > 40 && <Banner tone="warning" title={`${names.length} campaigns are a lot`}>Each needs its own words and its own budget. Fewer groups are easier to look after.</Banner>}
      <Apart f={f} set={set} />
      <p className="ads-small ads-sub">This structure is kept with your draft. To use it again for another product, copy the campaigns with “Copy what works”.</p>
      {at && <GroupWords g={at} onClose={() => setOpen(null)} onSave={(words) => { group(at.id, { words }); setOpen(null) }} />}
    </div>
  )
}
function GroupWords({ g, onClose, onSave }: { g: WordGroup; onClose: () => void; onSave: (w: string[]) => void }) {
  const [text, setText] = useState(g.words.join('\n')), words = typedWords(text)
  return <TypedModal open onClose={onClose} size="md" title={`Words of “${g.name}”`} subtitle="They go into every campaign of this group." footer={<><span className="ads-sub">{words.length} {words.length === 1 ? 'word' : 'words'}</span><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => onSave(words)}>Keep these words</Button></>}><Textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder="One word or search on each line" aria-label="Words of the group" data-autofocus /></TypedModal>
}
