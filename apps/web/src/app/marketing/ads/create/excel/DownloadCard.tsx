'use client'

/** Step 1: which campaigns, which lines and which days go into the file; a choice can be kept with a name. */
import { useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'next/navigation'
import { Download, FileSpreadsheet, Info, Moon, Trash2, TriangleAlert } from 'lucide-react'
import { Banner, Field, Listbox, Modal } from '@/design-system/components'
import { Button, Checkbox, Input, ToolbarButton } from '@/design-system/primitives'
import { useWorkspaceId } from '@/lib/workspaces/useWorkspace'
import { MARKET_NAME } from '../../_shell/adsMarkets'
import { count } from '../../campaigns/_manager/format'
import { handedOver, KINDS, readKept, START, writeKept, type Choice, type KeptChoice, type What } from './scope'
import { useDownload } from './useDownload'
import { TypedModal } from '../../_parts/TypedKept'

const WHAT: ReadonlyArray<{ value: What; label: string }> = [{ value: 'all', label: 'Everything' }, { value: 'portfolio', label: 'One portfolio' }, { value: 'product', label: 'One product' }, { value: 'view', label: 'What I see in the Ad Manager' }, { value: 'selected', label: 'The rows I picked' }]
const whatAsked = (v: string | null): What => WHAT.find((w) => w.value === v)?.value ?? 'all'
const n = (k: number, one: string) => `${count(k)} ${one}${k === 1 ? '' : 's'}`

export function DownloadChoices({ first, lead, closed }: { /** Why this person gets no file. */ closed: string | null; /** Nothing is uploaded yet: this is the next thing to press. */ first: boolean; /** Amazon or eBay. */ lead: ReactNode }) {
  const q = useSearchParams(), business = useWorkspaceId() ?? '', from = useMemo(() => handedOver(business), [business])
  const [c, setC] = useState<Choice>(() => ({ ...START, what: whatAsked(q.get('what')) })), set = (p: Partial<Choice>) => setC((was) => ({ ...was, ...p })), d = useDownload(c, from), o = d.options.data
  const [kept, setKept] = useState<KeptChoice[]>(() => readKept()), [ask, setAsk] = useState<'keep' | 'mine' | null>(null), [lost, setLost] = useState(false)
  const keep = (list: KeptChoice[]) => { setKept(list); setLost(!writeKept(list)) }, off = (id: string) => set({ off: c.off.includes(id) ? c.off.filter((x) => x !== id) : [...c.off, id] })
  const missing = d.est?.withheld ?? [], lines = (id: string) => { const k = KINDS.find((x) => x.id === id)!, by = d.est?.byEntity; return by && !c.off.includes(id) && id !== 'portfolios' ? k.entities.reduce((a, e) => a + (by[e] ?? 0), 0) : null }
  const portfolios = o?.portfolios ?? [], gone = c.what === 'portfolio' && !!c.portfolio && !!o && !portfolios.some((p) => p.id === c.portfolio)
  return (
    <>
      <div className="ads-row">{lead}<span className="ads-grow" />{kept.length > 0 && <Listbox size="sm" width={150} ariaLabel="My choices" value="" emptyIsPlaceholder placeholder={`My choices (${kept.length})`} onChange={(v) => { const k = kept.find((x) => x.name === v); if (k) setC(k.choice) }} options={kept.map((k) => ({ value: k.name, label: k.name }))} />}</div>
      <Field label="What"><Listbox width="100%" ariaLabel="What" value={c.what} onChange={(v) => set({ what: whatAsked(v) })} options={[...WHAT.map((w) => (w.value === 'all' && o ? { ...w, trailing: n(o.totalCampaigns, 'campaign') } : w.value === 'view' && from ? { ...w, trailing: n(from.view.length, 'campaign') } : w.value === 'selected' && from ? { ...w, trailing: n(from.picked.length, 'campaign') } : w)), { value: 'sbsd', label: 'Only Brands and Display: planned', disabled: true }]} /></Field>
      {c.what === 'product' && <Field label="SKU or product number" hint="More than one: put a comma between"><Input placeholder="ABC-JKT-BLK-M" value={c.product} onChange={(e) => set({ product: e.target.value })} /></Field>}
      {c.what === 'portfolio' && <Field label="Portfolio" error={gone ? 'This portfolio is not there any more, or has no campaigns' : undefined}><Listbox width="100%" searchable ariaLabel="Portfolio" value={c.portfolio} placeholder={d.options.state === 'reading' ? 'Reading your portfolios…' : 'Pick a portfolio'} onChange={(portfolio) => set({ portfolio })} options={portfolios.map((p) => ({ value: p.id, label: p.name, trailing: n(p.campaigns, 'campaign') }))} /></Field>}
      <div className="ads-three xl-three">
        <Field label="Market"><Listbox width="100%" ariaLabel="Market" value={c.market} onChange={(market) => set({ market })} options={[{ value: '', label: 'All' }, ...(o?.marketplaces ?? []).map((m) => ({ value: m.value, label: MARKET_NAME[m.value] ?? m.value, trailing: count(m.campaigns) }))]} /></Field>
        <Field label="Only"><Listbox width="100%" ariaLabel="Only" value={c.state} onChange={(v) => set({ state: v as Choice['state'] })} options={[{ value: '', label: 'All' }, { value: 'ENABLED', label: 'On' }, { value: 'PAUSED', label: 'Paused' }, { value: 'ARCHIVED', label: 'Archived' }, { value: 'both', label: 'On and paused: planned', disabled: true }]} /></Field>
        <Field label="Numbers of"><Listbox width="100%" ariaLabel="Numbers of" value={c.days} onChange={(v) => set({ days: v as Choice['days'] })} options={['7', '30', '60', '90'].map((x) => ({ value: x, label: `${x} days` }))} /></Field>
      </div>
      {d.options.state === 'notRead' && <p className="ads-check warn"><Info size={14} aria-hidden /><span>Your portfolios and markets could not be read. <Button variant="link" inline onClick={d.options.again}>Try again</Button></span></p>}
      {c.days === '7' && <p className="ads-small ads-sub">The last 7 days still move: Amazon corrects its numbers for up to 60 days.</p>}
      <Field label="Lines"><span className="ads-row xl-kinds">{KINDS.map((k) => { const m = lines(k.id); return <Checkbox key={k.id} checked={!c.off.includes(k.id)} onChange={() => off(k.id)} label={m ? <>{k.label} <span className="ads-muted">{count(m)}</span></> : k.label} /> })}</span></Field>
      {missing.length > 0 && !d.empty && <p className="ads-check warn"><Info size={14} aria-hidden /><span>{missing.map((m) => `${count(m.campaigns)} ${m.product.replace('Sponsored ', '')}`).join(' and ')} campaign{missing.reduce((a, m) => a + m.campaigns, 0) === 1 ? ' is' : 's are'} not in the file: they have no agreed sheet yet.</span></p>}
      {d.empty && <p className="ads-check bad" role="status"><TriangleAlert size={14} aria-hidden /><span>{d.empty}.</span></p>}
      {d.notCounted && <p className="ads-check bad" role="status"><TriangleAlert size={14} aria-hidden /><span>Nexus could not count the lines. <Button variant="link" inline onClick={d.again}>Try again</Button></span></p>}
      <p className="ads-check"><Moon size={14} aria-hidden /><span>Is a bid held low when you download? The file has your normal bid, for example €0.40, never the €0.02.</span></p>
      {d.bad && <Banner tone="danger" title="No file">{d.bad}</Banner>}
      {lost && <p className="ads-check warn"><Info size={14} aria-hidden /><span>This browser does not keep your choices: they are gone when you leave.</span></p>}
      <div className="ads-row xl-end"><Button variant={first ? 'primary' : undefined} heldReason={closed ?? d.held} onClick={() => void d.save()}><Download size={14} aria-hidden /> {d.busy ? 'Making the file…' : d.est?.rows ? `Download ${n(d.est.rows, 'line')}` : 'Download'}</Button>
        <Button variant="quiet" size="sm" onClick={() => setAsk('keep')}>Keep this choice…</Button>{kept.length > 0 && <Button variant="quiet" size="sm" onClick={() => setAsk('mine')}>My choices…</Button>}</div>
      {ask === 'keep' && <KeepWindow used={kept.map((k) => k.name)} idea={ideaOf(c, portfolios.find((p) => p.id === c.portfolio)?.name)} onClose={() => setAsk(null)} onKeep={(name) => { keep([...kept.filter((k) => k.name !== name), { name, choice: c }]); setAsk(null) }} />}
      {ask === 'mine' && <Modal open onClose={() => setAsk(null)} size="sm" title="My choices" subtitle="Kept on this computer." footer={<><span className="ads-grow" /><Button variant="primary" onClick={() => setAsk(null)}>Done</Button></>}>
        <div className="ads-col">{kept.map((k) => <div key={k.name} className="mk-draft"><FileSpreadsheet size={16} aria-hidden className="ads-muted" /><span className="ads-grow xl-name"><b>{k.name}</b></span><Button size="sm" onClick={() => { setC(k.choice); setAsk(null) }}>Use it</Button><ToolbarButton size="sm" icon={<Trash2 size={14} />} label={`Delete ${k.name}`} onClick={() => keep(kept.filter((x) => x.name !== k.name))} /></div>)}{!kept.length && <p className="ads-sub">No choices kept.</p>}</div></Modal>}
    </>
  )
}

function ideaOf(c: Choice, portfolio?: string): string {
  const what = c.what === 'portfolio' ? portfolio ?? 'One portfolio' : c.what === 'product' ? c.product.split(',')[0]!.trim() || 'One product' : WHAT.find((w) => w.value === c.what)!.label
  return [what, c.market && (MARKET_NAME[c.market] ?? c.market), `${c.days} days`].filter(Boolean).join(', ')
}
function KeepWindow({ used, idea, onClose, onKeep }: { used: readonly string[]; idea: string; onClose: () => void; onKeep: (name: string) => void }) {
  const [name, setName] = useState(idea), t = name.trim()
  return <TypedModal open onClose={onClose} size="sm" title="Keep this choice" subtitle="Next time you find it under “My choices”, on this computer." footer={<><Button onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={t ? null : 'Give it a name'} onClick={() => onKeep(t)}>{used.includes(t) ? 'Replace it' : 'Keep it'}</Button></>}>
    <Field label="Name" hint={used.includes(t) ? 'You have a choice with this name: this one takes its place' : undefined}><Input value={name} onChange={(e) => setName(e.target.value)} data-autofocus /></Field></TypedModal>
}
