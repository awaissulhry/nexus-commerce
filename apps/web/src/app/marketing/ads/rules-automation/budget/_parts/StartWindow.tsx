'use client'

/** Start values: the budget a person gave a campaign. Rules count their % from it. Three lists: moved away from it, none at all, all campaigns; every value can be typed. Nothing here but "Put back" goes to Amazon. */
import { useMemo, useState } from 'react'
import { AlertTriangle, Undo2 } from 'lucide-react'
import { Banner, EmptyState, Modal } from '@/design-system/components'
import { Button, Checkbox, Input, RadioCard, SegmentedControl } from '@/design-system/primitives'
import { AdsLink } from '../../../_frame'
import { WAITS, waitSaid } from '../../../_parts/money/back'
import { budgetFault, euro, many } from '../../../_parts/money/format'
import { EditNum, resultsOf, WhoTag, type Line } from '../../../_parts/money/parts'
import { allFailed, Review, type Results } from '../../../_parts/money/Review'
import { emitAdsChange } from '../../_shared/adsBus'
import type { Said } from '../../_money/RuleTasks'
import { call } from '../../dayparting/_data/api'
import { whenSaid } from '../../dayparting/_model/clock'
import type { Board, Camp, Move, MoverKind } from '../_data/board'
import { Table } from '../../../_parts/money/Fit'

export const WHO: Record<MoverKind, string> = { you: 'You', rule: 'Rule', schedule: 'Schedule', plan: 'Hourly plan', manager: 'Budget Manager', pool: 'Budget pool', brain: 'Brain', claude: 'Claude', other: 'Nexus' }
export type StartView = 'moved' | 'none' | 'all'
const MOST = 60
export function StartWindow({ board, inside, first, held, onAnchor, onSaid, onClose }: {
  board: Board; inside: (c: Camp) => boolean; first: StartView; held: string | null; onAnchor: () => void; onSaid: (s: Said) => void; onClose: () => void
}) {
  const [show, setShow] = useState(first), [off, setOff] = useState<ReadonlySet<string>>(new Set()), [v, setV] = useState<Record<string, number | null>>({}), [find, setFind] = useState(''), [busy, setBusy] = useState(false), [look, setLook] = useState(false), [bad, setBad] = useState<Record<string, string>>({}), [more, setMore] = useState(false)
  const all = useMemo(() => board.campaigns.filter(inside).sort((a, b) => a.name.localeCompare(b.name)), [board, inside]), none = all.filter((c) => c.startCents == null), moved = all.filter((c) => c.startCents != null && c.budgetCents != null && c.startCents !== c.budgetCents)
  const by = useMemo(() => { const m = new Map<string, Move>(); for (const x of board.moves) if (!m.has(x.campaignId) || m.get(x.campaignId)!.last < x.last) m.set(x.campaignId, x); return m }, [board.moves])
  const value = (c: Camp) => (c.id in v ? v[c.id]! : c.startCents ?? null), n = Object.keys(v).length, wrong = Object.values(v).map((x) => (x == null ? null : budgetFault(x))).find(Boolean) ?? null, no = (c: Camp) => c.noWrite?.why ?? (c.locked ? 'You locked its budget' : null)
  const yes = moved.filter((c) => !off.has(c.id) && !no(c) && by.get(c.id)?.kind !== 'you'), list = (show === 'none' ? none : all).filter((c) => c.name.toLowerCase().includes(find.trim().toLowerCase())), seen = more ? list : list.slice(0, MOST)
  const box = (c: Camp) => <EditNum value={value(c)} was={c.startCents ?? null} quiet none="None" currency={c.currency} held={c.noWrite?.kind === 'read' ? c.noWrite.why : held} bad={bad[c.id] ?? (value(c) == null ? null : budgetFault(value(c)))} unit="€" w={84} label={`Start value of ${c.name}`} onChange={(x) => setV((o) => { const { [c.id]: _was, ...rest } = o; return x === (c.startCents ?? null) ? rest : { ...rest, [c.id]: x } })} />
  const save = async () => {
    setBusy(true)
    const r = await call<{ lines: Line[] }>('POST', 'money-pages/start-values', { values: Object.entries(v).map(([id, cents]) => ({ id, cents })) }), failed = (r.body?.lines ?? []).filter((l) => !l.ok)
    setBusy(false)
    if (!r.body?.lines) { setBad({}); onSaid({ tone: 'danger', title: 'The start values are not saved', words: r.error }); return }
    emitAdsChange('ads.schedule.changed')
    const ok = r.body.lines.length - failed.length
    if (failed.length) { setBad(Object.fromEntries(failed.map((l) => [l.id, l.error ?? 'Not saved']))); setV((o) => Object.fromEntries(Object.entries(o).filter(([id]) => failed.some((l) => l.id === id)))); onSaid({ tone: 'warning', title: `${ok} of ${r.body.lines.length} start values are saved`, words: failed.map((l) => `“${all.find((c) => c.id === l.id)?.name}”: ${l.error}`).join('. ') }); return }
    onSaid({ tone: 'success', title: `${many(ok, 'start value')} ${ok === 1 ? 'is' : 'are'} saved`, words: 'Rules count from them at their next check. Nothing went to Amazon.' }); onClose()
  }
  return (<>
    <Modal open className="ads-m-top" onClose={onClose} size="xl" title="Start values" subtitle="The start value is the budget you gave a campaign. Every % of a rule counts from it, so it does not add up day after day."
      footer={<><Button heldReason={held} onClick={onAnchor}>Use today’s budgets as start values…</Button><span className="ads-grow" />{wrong && <span className="ads-m-bad ads-small">{wrong}</span>}<Button onClick={onClose}>Cancel</Button>{n > 0 ? <Button variant="primary" heldReason={held ?? wrong ?? (busy ? 'Saving' : null)} onClick={() => void save()}>Save {many(n, 'start value')}</Button> : show === 'moved' ? <Button variant="primary" heldReason={held ?? (yes.length ? null : 'Pick a campaign first')} onClick={() => setLook(true)}><Undo2 size={14} aria-hidden /> Put back {yes.length}…</Button> : null}</>}>
      <div className="ads-col ads-gap">
        <div className="ads-row"><SegmentedControl size="sm" overflow="scroll" ariaLabel="Which campaigns" value={show} onChange={(x) => { setShow(x as StartView); setMore(false) }} options={[{ value: 'moved', label: `Moved away (${moved.length})` }, { value: 'none', label: `No start value (${none.length})` }, { value: 'all', label: `All (${all.length})` }]} />{show !== 'moved' && <><span className="ads-grow" /><span className="ads-search"><Input size="sm" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search campaigns" aria-label="Search campaigns" /></span></>}</div>
        {show === 'none' && none.length > 0 && <Banner tone="warning" title={`${many(none.length, 'campaign')} ${none.length === 1 ? 'has' : 'have'} no start value`}>There a rule counts from the budget of now. With +20% every day it adds up: €5, €6, €7.20, €8.64 … Type a value, or use the budget of today.</Banner>}
        {show === 'moved' ? moved.length ? (
          <Table label="Budgets away from their start value" density="roomy" stackOnPhone columns={['Pick', 'Campaign', 'Now', 'Start value', 'Who moved it', 'When']} widths={['52px', '32%', '11%', '15%', '24%', '13%']} align={[undefined, undefined, 'right', 'right', undefined, undefined]}
            rows={moved.map((c) => { const m = by.get(c.id), why = no(c); return { id: c.id, cells: [<Checkbox key="c" checked={yes.includes(c)} disabled={!!why || m?.kind === 'you'} title={why ?? (m?.kind === 'you' ? 'You gave it this budget yourself. Type a start value instead' : undefined)} aria-label={`Put back ${c.name}`} onChange={(e) => setOff((s) => { const x = new Set(s); if (e.target.checked) x.delete(c.id); else x.add(c.id); return x })} />, <AdsLink key="n" className="ads-link" href={`/marketing/ads/campaigns/${c.id}`}>{c.name}</AdsLink>, euro(c.budgetCents, c.currency), <span key="s">{box(c)}</span>, <span key="w" className="ads-two-line"><span><WhoTag who={m ? WHO[m.kind] : 'Not known'} title={m ? undefined : 'More than 7 days ago'} /></span>{m?.name && m.kind !== 'you' && <em>{m.name}</em>}</span>, m ? whenSaid(m.last) : 'Over 7 days ago'] } })} />
        ) : <EmptyState title="Every campaign has its start value now" description="Nothing moved away from it." />
          : seen.length ? <Table label="Start values" density="roomy" stackOnPhone columns={['Campaign', 'Budget now', 'Start value', 'Away from it']} widths={['46%', '16%', '20%', '18%']} align={[undefined, 'right', 'right', 'right']} rows={seen.map((c) => { const x = value(c), away = x && !Number.isNaN(x) && c.budgetCents ? Math.round((c.budgetCents / x - 1) * 100) : null; return { id: c.id, cells: [<b key="n">{c.name}</b>, euro(c.budgetCents, c.currency), <span key="s">{box(c)}</span>, away == null ? <span key="d" className="ads-warn">None</span> : away ? `${away > 0 ? '+' : '−'}${Math.abs(away)}%` : <span key="d" className="ads-muted">Same</span>] } })} />
          : <EmptyState title={find ? 'No campaign has this name' : 'Every campaign has a start value'} description={find ? 'Try other words.' : 'Nothing to do here.'} />}
        {show !== 'moved' && list.length > seen.length && <div><Button size="sm" onClick={() => setMore(true)}>Show all {list.length}</Button></div>}
        {show === 'moved' && moved.length > 0 && <p className="ads-sub">All others have their start value now. A schedule does not use it: it gives back the budget from just before its hours.</p>}
      </div>
    </Modal>
    {look && <Review title={`Put back ${many(yes.length, 'budget')}`} saveLabel={`Put back ${yes.length}`} summary={`${WAITS}. You can take it back for 7 days, in the change log.`} doneVerb="put back" changes={yes.map((c) => ({ id: c.id, where: c.name, what: 'Budget a day', now: euro(c.budgetCents, c.currency), next: euro(c.startCents, c.currency) }))}
      send={async () => { const ids = yes.map((c) => c.id), r = await call<{ results: Array<{ id: string; outcome: 'restored' | 'skipped' | 'failed'; why?: string }> }>('POST', 'budget-baselines/restore', { campaignIds: ids }); emitAdsChange('ads.schedule.changed'); return r.body?.results ? resultsOf(r.body.results.map((x) => ({ id: x.id, ok: x.outcome !== 'failed', ...(x.outcome === 'skipped' ? { same: true as const } : {}), error: x.why })), `Goes in ${waitSaid()}`) : allFailed(ids, r.error) as Results }}
      onClose={(r) => { setLook(false); if (r) onClose() }} />}
  </>)
}

/** Use today's budgets as start values: how many, who is left out, and write over the old ones or not. */
export function AnchorWindow({ board, inside, onSaid, onClose }: { board: Board; inside: (c: Camp) => boolean; onSaid: (s: Said) => void; onClose: () => void }) {
  const [over, setOver] = useState(false), [busy, setBusy] = useState(false), all = board.campaigns.filter(inside), read = all.filter((c) => c.noWrite?.kind === 'read'), may = all.filter((c) => c.noWrite?.kind !== 'read'), low = may.filter((c) => (c.budgetCents ?? 0) <= 100), fit = may.filter((c) => !low.includes(c)), none = fit.filter((c) => c.startCents == null), get = over ? fit : none, away = fit.filter((c) => c.startCents != null && c.startCents !== c.budgetCents).length
  const save = async () => {
    setBusy(true)
    let captured = 0; const bad: string[] = []
    for (let i = 0; i < get.length; i += 500) { const r = await call<{ captured: number }>('POST', 'budget-baselines/capture', { campaignIds: get.slice(i, i + 500).map((c) => c.id), overwrite: over }); if (r.ok) captured += r.body?.captured ?? 0; else bad.push(r.error) }
    setBusy(false); emitAdsChange('ads.schedule.changed')
    onSaid({ tone: bad.length ? 'warning' : 'success', title: `${many(captured, 'start value')} ${captured === 1 ? 'is' : 'are'} set`, words: bad.length ? bad.join(' ') : 'Rules count their % from the budgets of today. Nothing went to Amazon.' }); onClose()
  }
  return (
    <Modal open className="ads-m-top" onClose={onClose} size="lg" title="Use today’s budgets as start values" subtitle="From then on, rules count their % from the budget of today." footer={<><span className="ads-sub">Nothing goes to Amazon.</span><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={busy ? 'Saving' : get.length ? null : 'No campaign is left'} onClick={() => void save()}>Set {many(get.length, 'start value')}</Button></>}>
      <div className="ads-col ads-gap">
        <div className="ads-two"><RadioCard name="over" checked={!over} selected={!over} onChange={() => setOver(false)} title={`Only where there is none (${none.length})`} description="The start values you have stay." /><RadioCard name="over" checked={over} selected={over} onChange={() => setOver(true)} title={`All ${fit.length}, write over the old ones`} description="Only when the budgets of today are the ones you want." /></div>
        <Table label="Who gets one" density="roomy" columns={['Campaigns', '']} align={[undefined, 'right']} rows={[{ id: 'a', cells: ['Get the budget of today', <b key="b">{get.length}</b>] }, { id: 'b', cells: ['Keep the start value they have', over ? 0 : fit.length - none.length] }, { id: 'c', cells: [<span key="c" className="ads-two-line ads-m-wrapall"><span>At €1, the lowest: left out</span><em>€1 as a start value would keep them at the bottom for ever. Type a real one by hand</em></span>, low.length] }, ...(read.length ? [{ id: 'd', cells: ['Only read by Nexus: left out', read.length] }] : [])]} />
        {over && away > 0 && <span className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span>{many(away, 'campaign')} {away === 1 ? 'is' : 'are'} away from {away === 1 ? 'its' : 'their'} start value now. This forgets the old value: “Put back” would not find it any more.</span></span>}
      </div>
    </Modal>
  )
}
