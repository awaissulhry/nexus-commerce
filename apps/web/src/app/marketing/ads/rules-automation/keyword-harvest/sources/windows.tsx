'use client'

/** The windows of the sources: one ad group with its searches, its rules and what came from it; give ad groups a rule; take a rule away. Only Nexus changes, never the shop. */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Sprout } from 'lucide-react'
import { Banner, Card, EmptyState, MetricStrip, Modal, SummaryTable, Timeline } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, Checkbox, RadioCard, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../../_frame'
import { NotRead } from '../../../_parts/states'
import { Swap } from '../../../_parts/Swap'
import { Wraps } from '../../../_parts/Wraps'
import { MODE_WORD, type BidRuleRow } from '../../bid/rules/bidRulesModel'
import { assignSources, detachSources, readCandidates, readHistory } from '../_shared/harvestApi'
import type { CandidatesAnswer, HistoryRow } from '../_shared/types'
import type { SourceTab } from '../address'
import { harvestPage } from '../rules/harvestPage'
import { harvestStatusView } from '../rules/harvestRulesModel'
import { cash, nameOf, pct, plural, rowOf, searches, sendHeld, stateOf, type Row } from '../searches/searchModel'
import type { SearchTasks } from '../searches/useSearchTasks'
import { detachOptions, detachPlan, EVERY_RULE, SCOPE_REFUSAL, type PickRule } from './sourcesModel'
import { SwitchHere, type SourceActs } from './SourcesList'
import type { Source } from './useSources'

const DOES: Record<string, string> = { OFF: 'Off', WATCH: 'Watch', ASK: 'Ask me', AUTO: 'Auto' }

export function SourceWindow({ r, loading, tab, onTab, nav, days, rules, acts, held, t, onTo, onLook, onTerm, onRule, onAll, news, onClose, returnFocusTo }: {
  r: Source | null; loading: boolean; tab: SourceTab; onTab: (t: SourceTab) => void; nav?: DetailNav; days: number; rules: ReadonlyMap<string, BidRuleRow>; acts: SourceActs; held: string | null; t: SearchTasks
  onTo: (rows: Row[]) => void; onLook: (rows: Row[]) => void; onTerm: (id: string) => void; onRule: (id: string) => void; onAll: (r: Source) => void; news?: ReactNode; onClose: () => void; returnFocusTo?: () => HTMLElement | null
}) {
  const [found, setFound] = useState<{ id: string; a: CandidatesAnswer | null; error: string | null }>({ id: '', a: null, error: null }), [past, setPast] = useState<{ id: string; rows: HistoryRow[] | null; error: string | null }>({ id: '', rows: null, error: null }), [round, setRound] = useState(0), id = r?.id, market = r?.market
  useEffect(() => {
    if (!id || !market || tab !== 'searches') return
    let live = true
    readCandidates({ market, adGroupId: id, state: ['all'], pageSize: 100, sort: '-orders' }).then((a) => { if (live) setFound({ id, a, error: null }) }, (e: Error) => { if (live) setFound({ id, a: null, error: e.message }) })
    return () => { live = false }
  }, [id, market, tab, round, t.news])
  useEffect(() => {
    if (!id || !market || tab !== 'history') return
    let live = true
    readHistory({ market, days: 365 }).then((a) => { if (live) setPast({ id, rows: a.rows.filter((h) => h.sources.some((s) => s.adGroup.id === id)), error: null }) }, (e: Error) => { if (live) setPast({ id, rows: null, error: e.message }) })
    return () => { live = false }
  }, [id, market, tab, round])
  if (!r) return <DetailModal open fixedHeight onClose={onClose} title="Ad group" loading={loading} error={loading ? undefined : 'This ad group is not in the list: your filters leave it out, or it gives no searches.'} onRetry={onClose} returnFocusTo={returnFocusTo} />
  const { s } = r, mine = found.id === r.id ? found : null, rows = mine?.a?.rows.map((c) => rowOf(c, r.block)) ?? null, log = past.id === r.id ? past : null, no = held ?? r.block
  return (
    <DetailModal open fixedHeight onClose={onClose} returnFocusTo={returnFocusTo} title={<Wraps>{s.campaign.name}</Wraps>} subtitle={<Wraps>{`Ad group “${s.adGroup.name}”${s.product ? `, ${s.product.name}` : ''}, Amazon ${marketName(r.market)}`}</Wraps>} nav={nav} activeTab={tab} onTabChange={(x) => onTab(x as SourceTab)}
      meta={<>{r.block ? <Tag>Only read</Tag> : <Tag tone={s.paused ? 'neutral' : 'positive'}>{s.paused ? 'Harvest is off here' : 'Harvest is on here'}</Tag>}{s.rules.map((x) => <Tag key={x.id} tone="info" className="ads-wraps">{x.name}</Tag>)}</>}
      tabs={[{ id: 'searches', label: 'Its searches', count: s.terms || undefined }, { id: 'rules', label: 'Rules', count: s.rules.length || undefined }, { id: 'history', label: 'History' }]}
      footer={<><span className="ads-row tight"><SwitchHere r={r} acts={acts} held={held} /><span className="ads-sub">Harvest from here</span></span><span className="ads-grow" /><Button heldReason={no} onClick={() => acts.assign([r])}>Give it a rule…</Button>{s.adGroup.href && <Button asChild><AdsLink href={s.adGroup.href}>Open the ad group</AdsLink></Button>}</>}>
      {news && <div className="ads-b-news">{news}</div>}
      {tab === 'searches' && <div className="ads-col ads-gap">
        <MetricStrip size="sm" metrics={[{ label: `Searches, ${days} days`, value: s.terms }, { label: 'Sold', value: s.sellingTerms, hint: s.salesCents ? cash({ market: r.market, currency: null }, s.salesCents, true) : undefined }, { label: 'Harvested', value: s.harvested }, { label: 'No sale', value: s.terms - s.sellingTerms, hint: 'See Negative targeting' }]} />
        {mine?.error ? <NotRead what="Its searches" onRetry={() => setRound((n) => n + 1)}>{mine.error}</NotRead> : !rows ? <div className="ads-col" role="status" aria-label="Reading its searches"><Skeleton height={40} /><Skeleton height={40} /><Skeleton height={40} /></div>
          : rows.length ? <SummaryTable label="Its searches" density="roomy" stackOnPhone columns={['Search', 'Clicks', 'Orders', 'ACoS', 'State', '']} widths={['34%', '10%', '10%', '10%', '18%', '18%']} align={[undefined, 'right', 'right', 'right', undefined, 'right']} rows={rows.slice(0, 50).map((x) => { const st = stateOf(x), act = t.acts[x.id], isNew = x.c.state === 'NEEDS_CAMPAIGN'; return { id: x.id, cells: [<b key="q" className="ads-h-wrap"><Button variant="link" size="xs" inline wrap onClick={() => onTerm(x.id)}>{nameOf(x.c)}</Button></b>, x.c.metrics.clicks.toLocaleString('en-GB'), x.c.metrics.orders, pct(x.c.metrics.acosPct), <Tag key="s" tone={act ? 'info' : st.tone}>{act?.words ?? st.word}</Tag>, act ? '' : x.group === 'ready' ? <Button key="b" size="sm" heldReason={no} onClick={() => (isNew ? onLook([x]) : void t.harvest([x]))}>{isNew ? 'Harvest…' : 'Harvest'}</Button> : x.group === 'place' ? <Button key="b" size="sm" heldReason={no ?? sendHeld(x)} onClick={() => onTo([x])}>Harvest to…</Button> : ''] } })} /> : <p className="ads-sub">None of its searches sold in {days} days.</p>}
        {rows && rows.length > 0 && <p className="ads-sub">These sold here or in another place of the product. <Button variant="link" size="xs" inline wrap onClick={() => onAll(r)}>See them in the list</Button></p>}</div>}
      {tab === 'rules' && (s.rules.length ? <SummaryTable label="Rules" density="roomy" stackOnPhone columns={['Rule', 'What it does', 'Mode', '']} widths={['28%', '40%', '12%', '20%']} align={[undefined, undefined, undefined, 'right']} rows={s.rules.map((x) => { const row = rules.get(x.id); return { id: x.id, cells: [<b key="b" className="ads-h-wrap"><Button variant="link" size="xs" inline wrap onClick={() => onRule(x.id)}>{x.name}</Button></b>, row ? harvestPage.says(row) : '–', row ? DOES[row.mode.set] ?? MODE_WORD[row.mode.set] : '–', <Button key="t" size="sm" heldReason={no} onClick={() => acts.detach([r])}>Take away…</Button>] } })} />
        : <EmptyState icon={<Sprout size={24} aria-hidden />} title="No rule looks here" description={r.block ? `${r.block}. A rule can only watch here.` : `${searches(s.sellingTerms)} sold here in ${days} days. Give it a rule, so Nexus asks you by itself.`} action={r.block ? undefined : <Button variant="primary" heldReason={held} onClick={() => acts.assign([r])}>Give it a rule…</Button>} />)}
      {tab === 'history' && (log?.error ? <NotRead what="The history" onRetry={() => setRound((n) => n + 1)}>{log.error}</NotRead> : !log?.rows ? <div className="ads-col" role="status" aria-label="Reading the history"><Skeleton height={40} /><Skeleton height={40} /></div>
        : log.rows.length || s.paused ? <Timeline label="History" steps={[...(s.paused ? [{ key: 'off', tone: 'neutral' as const, label: 'Harvest was switched off here', at: s.paused.at }] : []), ...log.rows.map((h) => ({ key: h.harvestId, at: h.at, tone: harvestStatusView(h.status).tone === 'danger' ? 'danger' as const : 'success' as const, label: `${h.by.kind === 'PERSON' ? 'You' : h.by.kind === 'RULE' ? `“${h.by.name}”` : h.by.kind === 'BRAIN' ? 'The Brain' : h.by.name} harvested “${h.term}”`, detail: `${harvestStatusView(h.status).word}${h.destination?.campaign ? `, in ${h.destination.campaign.name}` : ''}` }))]} /> : <p className="ads-sub">Nothing was harvested from here in a year.</p>)}
    </DetailModal>
  )
}

export interface Told { good: string; /** One sentence more. */ say?: string; bad: string[]; back?: () => Promise<Told> }
/** Pick rules, see the ad groups, save. A rule that finds its ad groups by its place is changed in the rule itself. */
export function AssignWindow({ rows, picks, rules, onDone, onClose }: { rows: Source[]; picks: readonly PickRule[]; rules: ReadonlyMap<string, BidRuleRow>; onDone: (t: Told) => void; onClose: () => void }) {
  const list = picks.filter((r) => r.offered && !rules.get(r.id)?.archived), [on, setOn] = useState<ReadonlySet<string>>(new Set()), [busy, setBusy] = useState(false), n = rows.length, one = n === 1 ? rows[0]! : null
  const fits = (r: PickRule): string | null => { if (r.reach !== 'mapping') return SCOPE_REFUSAL; const m = rules.get(r.id)?.market; return m && !rows.some((x) => x.market === m) ? `It works in ${marketName(m)} only` : null }
  const save = async () => {
    setBusy(true)
    const done: Array<{ id: string; name: string; ids: string[] }> = [], bad: string[] = []
    for (const r of list.filter((x) => on.has(x.id))) { const m = rules.get(r.id)?.market, mine = rows.filter((x) => (!m || x.market === m) && !x.s.rules.some((y) => y.id === r.id)).map((x) => x.id); if (!mine.length) continue; const o = await assignSources(r.id, mine); if (o.ok && o.data.ok) done.push({ id: r.id, name: r.name, ids: mine }); else bad.push(`“${r.name}”: ${o.ok ? o.data.error ?? 'not saved' : o.words}`) }
    onDone({ good: done.length ? `${done.map((d) => `“${d.name}”`).join(' and ')} ${done.length === 1 ? 'looks' : 'look'} at ${plural(Math.max(...done.map((d) => d.ids.length)), 'more ad group')} from the next check on.` : bad.length ? '' : 'They had it already: nothing changed.', bad, ...(done.length ? { back: async () => { const no: string[] = []; for (const d of done) { const o = await detachSources(d.ids, d.id); if (!o.ok) no.push(o.words) } return { good: no.length ? '' : 'Taken back: the rule does not look there any more.', bad: no } } } : {}) }); onClose()
  }
  return (
    <Modal open size="xl" initialFocus="dialog" onClose={busy ? () => {} : onClose} title={<Wraps>{one ? `Give “${one.s.campaign.name}” a rule` : `Give ${n} ad groups a rule`}</Wraps>} subtitle="Pick one or more. Nothing changes at the shop now: the rule looks there at its next check."
      footer={<><Button heldReason={busy ? 'One moment…' : null} onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'One moment…' : on.size ? null : 'Pick at least one rule'} onClick={() => void save()}><Swap now={busy ? 'Saving…' : 'Save'} all={['Saving…']} /></Button></>}>
      <div className="ads-col ads-gap">
        {!list.length ? <EmptyState title="No harvest rule yet" description="Make a rule first: then you can give it to ad groups here." action={<Button variant="primary" asChild><AdsLink href="/marketing/ads/rules-automation/builder/harvesting">New rule</AdsLink></Button>} />
          : <SummaryTable label="Rules" density="roomy" stackOnPhone columns={['Pick', 'Rule', 'Mode']} widths={['60px', '72%', '18%']} rows={list.map((r) => { const no = fits(r), row = rules.get(r.id); return { id: r.id, tone: no ? 'muted' as const : undefined, cells: [<Checkbox key="c" aria-label={`Pick ${r.name}`} aria-description={no ?? undefined} disabled={!!no} checked={on.has(r.id)} onChange={(e) => setOn((s) => { const x = new Set(s); if (e.target.checked) x.add(r.id); else x.delete(r.id); return x })} />, <span key="r" className="ads-two-line ads-h-long"><b>{r.name}</b><em>{no ?? (row ? harvestPage.says(row) : '')}</em></span>, row ? DOES[row.mode.set] : '–'] } })} />}
        <Card header={plural(n, 'ad group')} headingLevel={3}><div className="ads-h-tags">{rows.slice(0, 30).map((r) => <Tag key={r.id} className="ads-wraps">{r.s.campaign.name}, {r.s.adGroup.name}</Tag>)}{n > 30 && <span className="ads-sub">and {n - 30} more</span>}</div></Card>
      </div>
    </Modal>
  )
}

/** Take one rule away, or every rule, with the rules before and after. */
export function DetachWindow({ rows, picks, onDone, onClose }: { rows: Source[]; picks: readonly PickRule[]; onDone: (t: Told) => void; onClose: () => void }) {
  const reach = useMemo(() => new Map(picks.map((r) => [r.id, r.reach])), [picks]), options = useMemo(() => detachOptions(rows.map((r) => r.s), reach), [rows, reach]), [at, setAt] = useState(() => options.find((o) => !o.heldReason)?.value ?? ''), [busy, setBusy] = useState(false)
  const gone = (r: Source) => r.s.rules.filter((x) => (at === EVERY_RULE || x.id === at) && reach.get(x.id) === 'mapping'), hit = rows.filter((r) => gone(r).length), byScope = options.filter((o) => o.heldReason)
  const save = async () => {
    setBusy(true)
    const bad: string[] = [], done: Array<[string, string[]]> = []
    for (const [id, ids] of detachPlan(rows.map((r) => r.s), at, reach)) { const o = await detachSources(ids, id), res = o.ok ? o.data.results.find((x) => x.id === id) : null; if (o.ok && (!res || res.ok)) done.push([id, ids]); else bad.push(o.ok ? res?.error ?? 'Not saved' : o.words) }
    onDone({ good: done.length ? `Taken away from ${plural(new Set(done.flatMap((d) => d[1])).size, 'ad group')}. Keywords that were harvested stay.` : '', bad, ...(done.length ? { back: async () => { const no: string[] = []; for (const [id, ids] of done) { const o = await assignSources(id, ids); if (!o.ok || !o.data.ok) no.push(o.ok ? o.data.error ?? 'Not saved' : o.words) } return { good: no.length ? '' : 'Taken back: the rule looks there again.', bad: no } } } : {}) }); onClose()
  }
  return (
    <Modal open size="xl" initialFocus="dialog" onClose={busy ? () => {} : onClose} title={<Wraps>{rows.length === 1 ? `Take a rule away from “${rows[0]!.s.campaign.name}”` : `Take a rule away from ${rows.length} ad groups`}</Wraps>} subtitle="Only in Nexus. Keywords that were harvested stay."
      footer={<><Button heldReason={busy ? 'One moment…' : null} onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'One moment…' : hit.length ? null : 'None of these ad groups has a rule that can be taken away here'} onClick={() => void save()}><Swap now={busy ? 'Saving…' : `Take away from ${plural(hit.length, 'ad group')}`} all={['Saving…', `Take away from ${plural(rows.length, 'ad group')}`]} /></Button></>}>
      <div className="ads-col ads-gap">
        <div className="ads-choices" role="radiogroup" aria-label="Which rule">{options.filter((o) => !o.heldReason).map((o) => <RadioCard key={o.value} name="harvest-detach" checked={at === o.value} selected={at === o.value} onChange={() => setAt(o.value)} title={o.label} description={o.value === EVERY_RULE ? 'No rule looks at these ad groups any more' : `It looks at ${plural(rows.filter((r) => r.s.rules.some((x) => x.id === o.value)).length, 'ad group')} of these`} />)}</div>
        <SummaryTable label="Ad groups" density="roomy" stackOnPhone columns={['Ad group', 'Rules now', 'After']} widths={['36%', '32%', '32%']} align={[undefined, undefined, 'left']} rows={rows.map((r) => { const out = gone(r), stay = r.s.rules.filter((x) => !out.includes(x)); return { id: r.id, cells: [<span key="c" className="ads-two-line ads-h-long"><b>{r.s.campaign.name}</b><em>{r.s.adGroup.name}</em></span>, r.s.rules.map((x) => x.name).join(', ') || '–', stay.map((x) => x.name).join(', ') || <span key="n" className="ads-muted">No rule</span>] } })} />
        {byScope.length > 0 && <Banner tone="info" title={`${byScope.map((o) => `“${o.label}”`).join(' and ')} ${byScope.length === 1 ? 'finds its ad groups by its place' : 'find their ad groups by their place'}`}>You cannot take {byScope.length === 1 ? 'it' : 'them'} away from one ad group: switch harvest off there, or change the rule.</Banner>}
      </div>
    </Modal>
  )
}
