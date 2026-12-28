'use client'

/** "Started before": every start with what the shop took, the saved sets, and whether a product still fits its set. */
import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { CircleCheck, Plus, Trash2, TriangleAlert } from 'lucide-react'
import type { AdsStart } from '@nexus/shared/ads-makers'
import { Banner, EmptyState, Field, Listbox, Modal, SummaryTable } from '@/design-system/components'
import { Button, Input, Tag, ToolbarButton } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { AdsLink, ChannelMark, useWhere } from '../../_frame'
import { NotRead, ReadingLines } from '../../_parts/states'
import { NEEDS_ADS } from '../../_shared/whole'
import { MARKET_NAME } from '../../_shell/adsMarkets'
import { whenCap } from '../../campaigns/_manager/format'
import type { Read, Starts } from '../_makers/api'
import { StartedBefore, type View } from '../_makers/LaunchWindow'
import { CREATE } from '../_makers/MakerShell'
import { Planned } from '../_makers/parts'
import { BIDS, byWords, dayWords, makerHref, makerName, stateOf } from '../_makers/starts'
import { Finish } from './Finish'
import { setWords, useSets, useSources, type SavedSet } from './sets'
import '../_makers/makers.css'
import { Swap } from '../../_parts/Swap'

const SHOW = 25
export function Before({ starts, onNew }: { starts: Read<Starts>; onNew: () => void }) {
  const where = useWhere(), q = useSearchParams(), may = usePermission('ads.campaigns.manage'), no = may ? null : NEEDS_ADS, [open, setOpen] = useState<{ id: string; view: View } | null>(() => { const id = q.get('open'); return id ? { id, view: 'receipt' } : null }), [all, setAll] = useState(false)
  const list = (starts.data?.items ?? []).filter((s) => where.has(s.channel.toUpperCase(), s.market || null) || where.has(s.channel.toUpperCase())), building = list.some((s) => s.state === 'building'), { again } = starts
  // Something is being built: the list looks again until it is done.
  useEffect(() => { if (!building) return; const t = setInterval(again, 5000); return () => clearInterval(t) }, [building, again])
  const act = (s: AdsStart) => s.mine && s.bids === 'low' ? <Button size="sm" variant="tonal" heldReason={no} onClick={() => setOpen({ id: s.id, view: 'raise' })}>Raise the bids…</Button>
    : s.mine && s.bids === 'paused' ? <Button size="sm" variant="tonal" heldReason={no} onClick={() => setOpen({ id: s.id, view: 'raise' })}>Start it…</Button>
    : s.channel === 'amazon' && s.live > 0 && s.arrived > 0 && s.maker !== 'sponsored-brands' && s.maker !== 'sponsored-display' ? <Button size="sm" asChild><AdsLink href={`${CREATE}/replicate?campaigns=${s.campaignIds.slice(0, 60).join(',')}&market=${s.market}`}>Do it again</AdsLink></Button>
    : s.maker !== 'claude' && s.maker !== 'playbook' ? <Button size="sm" asChild><AdsLink href={makerHref(CREATE, s.maker, s.market ? `?market=${s.market}` : '')}>New one like it</AdsLink></Button> : null
  return (
    <>
      <section className="ads-card"><div className="hd"><div className="t"><h3>Started before</h3><p>Every start with what the shop took. Raise the bids, do it again, or take it back.</p></div><Button size="sm" variant="primary" onClick={onNew}><Plus size={14} aria-hidden /> New campaign</Button></div>
        {starts.state === 'notRead' && !starts.data ? <NotRead what="What was started" onRetry={again}>Your campaigns go on as before.</NotRead> : starts.state === 'reading' && !starts.data ? <ReadingLines label="what was started" rows={4} />
          : !list.length ? <EmptyState title="Nothing was started here yet" description={starts.data?.items.length ? 'There are starts in other markets or channels: change “Where” above.' : 'Every campaign you build in Nexus from now on stands here, with what arrived.'} action={<Button size="sm" variant="primary" onClick={onNew}>New campaign</Button>} />
          : <SummaryTable label="Starts" density="roomy" stackOnPhone columns={['What', 'Made with', 'When', 'By', 'At the shop', 'Bids now', 'Budget a day', '']} widths={['17%', '13%', '10%', '11%', '12%', '10%', '9%', '18%']} align={[undefined, undefined, undefined, undefined, undefined, undefined, 'right', 'right']} rows={list.slice(0, all ? undefined : SHOW).map((s) => { const st = stateOf(s); return { id: s.id, cells: [
            <span key="n" className="mk-lv"><ChannelMark channel={s.channel} /><b>{s.name}{s.market && ` ${s.market}`}</b></span>, makerName(s.maker), whenCap(s.at), byWords(s), <Tag key="o" tone={st.tone}>{st.words}</Tag>, s.arrived ? <Tag key="b" tone={s.bids === 'full' ? 'info' : 'neutral'}>{BIDS[s.bids]}</Tag> : <span key="b" className="ads-muted">–</span>, <span key="d" className="ads-keep">{dayWords(s)}</span>,
            <span key="a" className="ads-row tight" style={{ justifyContent: 'flex-end' }}>{act(s)}<Button size="sm" onClick={() => setOpen({ id: s.id, view: 'receipt' })}>Look</Button></span>] } })} />}
        {list.length > SHOW && !all && <span><Button size="sm" onClick={() => setAll(true)}>Show {list.length - SHOW} more</Button></span>}
        <p className="ads-small ads-sub">“Copy what works” kept its starts before. For all other makers this list begins with this page: what was built with them earlier is in the <AdsLink className="ads-link" href="/marketing/ads/campaigns">Ad Manager</AdsLink>.</p>
      </section>
      <SetsCard starts={starts.data?.items ?? []} no={no} />
      {open && <StartedBefore id={open.id} view={open.view} onClose={() => setOpen(null)} onChanged={again} finish={(d) => <Finish of={d} />} />}
    </>
  )
}

function SetsCard({ starts, no }: { starts: readonly AdsStart[]; /** Why this person may not change anything here. */ no: string | null }) {
  const sets = useSets(''), q = useSearchParams(), [inside, setInside] = useState<string | null>(q.get('set')), [gone, setGone] = useState<SavedSet | null>(null), [bad, setBad] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const used = (id: string) => { const n = starts.filter((s) => s.setId === id).length; return n === 0 ? 'Not yet' : n === 1 ? 'Once' : `${n} times` }, look = sets.items?.find((s) => s.id === inside)
  const drop = async () => { if (!gone) return; setBusy(true); setBad(null); try { await sets.drop(gone.id); setGone(null) } catch (e) { setBad((e as Error).message) } finally { setBusy(false) } }
  return (
    <section className="ads-card"><div className="hd"><div className="t"><h3>My saved sets</h3><p>A set remembers which campaigns. It copies them as they are on that day, not as they were.</p></div></div>
      {sets.state === 'notRead' ? <NotRead what="Your sets" onRetry={sets.again}>They are not lost.</NotRead> : !sets.items ? <p className="ads-sub">Reading your sets…</p> : !sets.items.length ? <p className="ads-sub">No sets. Tick “Keep this as a set” in “Copy what works”.</p>
        : <SummaryTable label="Saved sets" density="roomy" stackOnPhone columns={['Set', 'Campaigns in it', 'When it was saved', 'Used', '']} widths={['22%', '16%', '28%', '10%', '24%']} align={[undefined, undefined, undefined, undefined, 'right']} rows={sets.items.map((s) => ({ id: s.id, cells: [<b key="b" className="ads-any">{s.name}</b>, `${s.sourceCampaignIds.length} campaigns, ${MARKET_NAME[s.marketplace] ?? s.marketplace}`, setWords(s), used(s.id),
          <span key="a" className="ads-row tight" style={{ justifyContent: 'flex-end' }}><Button size="sm" asChild><AdsLink href={`${CREATE}/replicate?set=${encodeURIComponent(s.id)}&market=${s.marketplace}`}>Use it</AdsLink></Button><Button size="sm" onClick={() => setInside(s.id)}>Look inside</Button><ToolbarButton size="sm" icon={<Trash2 size={14} />} label={`Delete ${s.name}`} onClick={() => { setBad(null); setGone(s) }} /></span>] }))} />}
      {!!sets.items?.length && <Fit sets={sets.items} />}
      {look && <SetWindow set={look} onClose={() => setInside(null)} />}
      {gone && <Modal open onClose={() => setGone(null)} size="sm" busy={busy} title={`Delete the set ${gone.name}?`} subtitle="Only the set goes. The campaigns in it, and the ones made with it, stay." footer={<><Button onClick={() => setGone(null)}>Keep it</Button><span className="ads-grow" /><Button variant="danger" heldReason={no ?? (busy ? 'One moment…' : null)} onClick={() => void drop()}>Delete the set</Button></>}>{bad && <Banner tone="danger" title="Not deleted">{bad}</Banner>}</Modal>}
    </section>
  )
}

function SetWindow({ set, onClose }: { set: SavedSet; onClose: () => void }) {
  const tree = useSources(set.marketplace), by = new Map((tree.data?.portfolios ?? []).flatMap((p) => p.campaigns).map((c) => [c.id, c])), known = tree.state === 'ready'
  return (
    <Modal open onClose={onClose} size="md" title={set.name} subtitle={`${set.sourceCampaignIds.length} campaigns. When it was saved: ${setWords(set)}.`} footer={<><Button onClick={onClose}>Close</Button><span className="ads-grow" /><Button variant="primary" asChild><AdsLink href={`${CREATE}/replicate?set=${encodeURIComponent(set.id)}&market=${set.marketplace}`}>Use it</AdsLink></Button></>}>
      <div className="ads-col ads-gap">
        {tree.state === 'notRead' && <NotRead what="Its campaigns" onRetry={tree.again}>The set is not lost.</NotRead>}
        <SummaryTable label="Campaigns" density="roomy" stackOnPhone={false} columns={['Campaign', 'Now']} widths={['58%', '42%']} align={[undefined, 'left']} rows={set.sourceCampaignIds.map((id, i) => { const c = by.get(id); return { id, cells: [<b key="b" className="ads-any">{c?.name ?? set.roles[i] ?? 'A campaign'}</b>, !known ? <span key="t" className="ads-muted">{tree.state === 'reading' ? 'Reading…' : 'Not read'}</span> : c ? <Tag key="t" tone="positive">Is there</Tag> : <Tag key="t" tone="warning">Gone, or archived</Tag>] } })} />
        <p className="ads-sub">“{set.productToken}” becomes the name of the new product. Keep a set exactly as it is today: <Planned /></p>
      </div>
    </Modal>
  )
}

interface Diff { conforms: boolean; matched: number; entries: Array<{ role: string; kind: string; detail: string }> }
/** Nexus only says what is different; the person adds it with "Copy what works". */
function Fit({ sets }: { sets: readonly SavedSet[] }) {
  const q = useSearchParams(), [id, setId] = useState(q.get('fit') && sets.some((s) => s.id === q.get('fit')) ? q.get('fit')! : sets[0]!.id), set = sets.find((s) => s.id === id) ?? sets[0]!, [word, setWord] = useState(''), [start, setStart] = useState(''), [out, setOut] = useState<Diff | null>(null), [bad, setBad] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true); setBad(null); setOut(null)
    try {
      const r = await fetch(`${getBackendUrl()}/api/advertising/blueprints/${encodeURIComponent(set.id)}/diff`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ namePrefix: start.trim(), marketplace: set.marketplace, productToken: word.trim() }) })
      const j = (await r.json().catch(() => null)) as (Diff & { error?: string }) | null
      if (!r.ok || !j || j.error) throw new Error(/no campaigns matched/i.test(j?.error ?? '') ? `No campaign in ${MARKET_NAME[set.marketplace] ?? set.marketplace} starts with “${start.trim()}”` : j?.error || 'Nexus could not compare them')
      setOut(j)
    } catch (e) { setBad((e as Error).message) } finally { setBusy(false) }
  }
  return <>
    <div className="hd"><div className="t"><h3>Does a product still fit its set?</h3><p>Nexus compares the campaigns of today with the set. It changes nothing.</p></div></div>
    <div className="mk-setbox">
      <Field label="Set"><Listbox size="sm" width={190} ariaLabel="Set" value={set.id} onChange={(v) => { setId(v); setOut(null) }} options={sets.map((s) => ({ value: s.id, label: s.name }))} /></Field>
      <Field label="Product word"><Input size="sm" value={word} placeholder="Its word in the names" onChange={(e) => setWord(e.target.value)} /></Field>
      <Field label="Its campaigns start with"><Input size="sm" value={start} placeholder={`${word.trim() || 'Word'} | ${set.marketplace}`} onChange={(e) => setStart(e.target.value)} /></Field>
      <Button size="sm" variant={out ? undefined : 'primary'} heldReason={busy ? 'One moment…' : !word.trim() ? 'Type the product word first' : !start.trim() ? 'Say how its campaigns start' : null} onClick={() => void run()}><Swap now={busy ? 'Comparing…' : 'Compare'} all={['Comparing…', 'Compare']} /></Button>
    </div>
    {bad && <Banner tone="warning" title="Not compared">{bad}.</Banner>}
    {out && (out.conforms ? <p className="ads-check ok"><CircleCheck size={15} aria-hidden /><span><b>It fits.</b> {out.matched} campaigns are like the ones of the set.</span></p> : <>
      <SummaryTable label="Different" density="roomy" stackOnPhone columns={['Campaign of the set', 'What is different']} widths={['34%', '66%']} align={[undefined, 'left']} rows={out.entries.slice(0, 25).map((e, i) => ({ id: `${i}`, cells: [<span key="a" className="mk-lv"><TriangleAlert size={14} aria-hidden className="mk-warnic" /><b>{e.role}</b></span>, <span key="d" className="ads-any">{e.detail}</span>] }))} />
      {out.entries.length > 25 && <span className="ads-small ads-muted">and {out.entries.length - 25} more</span>}
      <p className="ads-sub">{out.matched} campaigns are like the ones of the set.</p></>)}
    {out && !out.conforms && <div className="ads-row"><Button size="sm" asChild><AdsLink href={`${CREATE}/replicate?set=${encodeURIComponent(set.id)}&market=${set.marketplace}`}>Open “Copy what works”</AdsLink></Button><span className="ads-sub">Add what is missing for you: <Planned /></span></div>}
  </>
}
