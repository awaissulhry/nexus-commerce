'use client'

/** The small windows of the searches: take harvests back, lower the bid of one, a yes that makes a new campaign, switch harvest on again where a search was found. Nothing goes before the press. */
import { useEffect, useMemo, useState } from 'react'
import { Check, Undo2 } from 'lucide-react'
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import { Button, Input, Skeleton } from '@/design-system/primitives'
import { NotRead } from '../../../_parts/states'
import { HELD, waitWords } from '../../../_parts/stopTime'
import { currencySymbol, money } from '../../bid/_shared/format'
import { parseBid, MAX_BID_CENTS, MIN_BID_CENTS } from '../../bid/bids/bidsModel'
import { sendBids, type BidReason } from '../../bid/bids/bidsApi'
import { readHistory, resumeSources } from '../_shared/harvestApi'
import type { HistoryRow } from '../_shared/types'
import { undoPlanOf } from '../harvest-to/harvestToModel'
import { decideChanges } from '../terms/termsModel'
import { Go, Writes } from './parts'
import { cash, curOf, goesBack, goesTo, lowerBid, nameOf, pct, plural, searches, type Row } from './searchModel'
import type { SearchTasks } from './useSearchTasks'

const Later = () => <span className="ads-sub ads-h-foot">You can stop it for {waitWords()}</span>

/** What stops, and what opens again, line by line: from the record of each harvest. */
export function BackWindow({ rows, t, onClose }: { rows: Row[]; t: SearchTasks; onClose: () => void }) {
  const [read, setRead] = useState<HistoryRow[] | null>(null), [error, setError] = useState<string | null>(null), [round, setRound] = useState(0), ids = rows.flatMap((r) => r.c.lastHarvest?.harvestId ?? []).join()
  useEffect(() => {
    let live = true
    setRead(null); setError(null)
    readHistory({ market: [...new Set(rows.map((r) => r.c.market))].join(), ids: ids.split(',') }).then((a) => { if (live) setRead(a.rows) }, (e: Error) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [ids, round]) // eslint-disable-line react-hooks/exhaustive-deps
  const plan = useMemo(() => (read ? undoPlanOf(read.map((h) => ({ ...h, undo: { available: true, why: null } }))) : null), [read]), one = rows.length === 1 ? rows[0]! : null, sold = rows.filter((r) => (r.c.sinceHarvest?.orders ?? 0) > 5), asked = rows.filter((r) => goesBack(r.c)), bidOf = new Map(rows.map((r) => [r.c.lastHarvest?.harvestId, r]))
  const hold = error ? 'The record could not be read' : !plan ? 'Nexus reads what goes back…' : plan.rows.length ? null : 'Nothing of it is left to take back'
  return (
    <Modal open size="xl" initialFocus="dialog" onClose={onClose} title={one ? `Take back “${nameOf(one.c)}”` : `Take back ${rows.length} harvests`} subtitle="The search goes back to the places where it was found."
      footer={<><Button onClick={onClose}>Cancel</Button><Later /><span className="ads-grow" /><Button variant="primary" heldReason={hold} onClick={() => { onClose(); void t.goBack(rows) }}><Undo2 size={14} aria-hidden /> Take back{one ? '' : ` ${rows.length}`}</Button></>}>
      <div className="ads-col ads-gap">
        {sold.length > 0 && <Banner tone="warning" title={one ? `It sold ${plural(one.c.sinceHarvest!.orders, 'time')} as its own keyword` : `${sold.length} of them sold more than 5 times as their own keyword`}>If you take it back, it can cost sales. A lower bid is often better.</Banner>}
        {asked.length > 0 && !one && <p className="ads-sub">For {searches(asked.length)} this is your yes to a question that waits.</p>}
        {error ? <NotRead what="What goes back" onRetry={() => setRound((n) => n + 1)}>{error}</NotRead> : !plan ? <div className="ads-col" role="status" aria-label="Reading what goes back"><Skeleton height={40} /><Skeleton height={40} /></div>
          : <SummaryTable label="What goes back" density="roomy" stackOnPhone columns={['What', 'Where', 'Now', 'After']} widths={['32%', '32%', '16%', '20%']} align={[undefined, undefined, undefined, 'left']} rows={plan.rows.map((w) => { const own = w.kind === 'pause', r = own ? bidOf.get(w.id.slice(2)) : null, k = r?.c.lastHarvest?.keyword?.bidCents; return { id: w.id, cells: [<span key="q" className="ads-two-line ads-h-long"><b>{w.what}</b><em>{own ? 'its own keyword' : 'the block'}</em></span>, <span key="w" className="ads-h-wrap">{w.where.filter((x): x is NonNullable<typeof x> => !!x).map((x, i) => <span key={x.id}>{i > 0 && ', '}<Go href={x.href}>{x.name}</Go></span>)}</span>, own ? (r && k != null ? `Runs, ${cash(r.c, k)}` : 'Runs') : 'Blocked', <b key="a">{own ? 'Stops (paused)' : 'Open again'}</b>] } })} />}
        <p className="ads-sub">Nothing is deleted. You can harvest {one ? 'it' : 'them'} again.</p>
      </div>
    </Modal>
  )
}

const LOWER = 'Keyword harvest: lower bid' as BidReason
/** The gentle way before a take back: a lower bid for a keyword that does worse. */
export function LowerBid({ row, t, onClose }: { row: Row; t: SearchTasks; onClose: () => void }) {
  const { c } = row, k = c.lastHarvest?.keyword, now = k?.bidCents ?? null, cur = curOf(c), before = c.lastHarvest?.before?.acosPct, acos = c.sinceHarvest?.acosPct, best = now ? lowerBid(now, before, acos) : null
  const [text, setText] = useState(best ? (best / 100).toFixed(2) : ''), v = parseBid(text), ok = v != null && Number.isFinite(v)
  const no = k?.bidCents === undefined ? 'You need the permission to see money' : !k?.id || now === null ? 'Its keyword is not known' : !ok ? 'Type a bid, like 0.35' : v! < MIN_BID_CENTS || v! > MAX_BID_CENTS ? `From ${money(MIN_BID_CENTS, cur)} on` : v! >= now ? 'This is not lower' : null
  const send = () => { onClose(); void t.run('bid', [row], async () => { const [s] = await sendBids([{ targetId: k!.id!, bidCents: v! }], LOWER, HELD); return { rows: { [row.id]: { ok: !!s?.ok, words: s?.words ?? 'No answer' } }, queued: s?.queue ? [{ queueId: `queue:${s.queue.queueId}`, stopAt: s.queue.stopAt, rows: [row.id] }] : [], codes: [] } }, { word: `New bid ${money(v!, cur)}` }) }
  return (
    <Modal open size="md" initialFocus="dialog" onClose={onClose} title={`Lower the bid of “${nameOf(c)}”`} subtitle={goesTo(c)?.campaign}
      footer={<><Button onClick={onClose}>Cancel</Button><Later /><span className="ads-grow" /><Button variant="primary" heldReason={no} onClick={send}><Check size={14} aria-hidden /> {ok ? `Set ${money(v!, cur)}` : 'Set the bid'}</Button></>}>
      <div className="ads-col ads-gap">
        <div className="ads-row"><b>New bid</b><Input className="ads-hto-num" prefix={currencySymbol(cur)} inputMode="decimal" aria-label="New bid" value={text} data-autofocus onChange={(e) => setText(e.target.value)} />{now !== null && <span className="ads-sub">Now {money(now, cur)}. Nexus says {money(best!, cur)}.</span>}</div>
        <SummaryTable label="Change" density="roomy" stackOnPhone columns={['What', 'Now', 'After']} widths={['40%', '28%', '32%']} align={[undefined, undefined, 'left']} rows={[{ id: 'b', cells: [<b key="b">Bid</b>, cash(c, k?.bidCents), <b key="a">{ok ? money(v!, cur) : '–'}</b>] }, ...(typeof acos === 'number' && now && ok ? [{ id: 'a', cells: [<b key="b">ACoS, about</b>, pct(acos), pct((acos * v!) / now)] }] : [])]} />
        <p className="ads-sub">Fewer buyers may see it. The keyword and its blocks stay. “About” means: as if as many clicks buy as before.</p>
      </div>
    </Modal>
  )
}

/** A yes that makes a new campaign: its budget and every change stand here before it goes. */
export function YesWindow({ rows, t, onClose }: { rows: Row[]; t: SearchTasks; onClose: () => void }) {
  const list = decideChanges(rows.map((r) => r.c), 'approve').map((w) => ({ id: w.id, group: w.group, what: w.group === 'campaign' ? w.term.replace(/^Campaign · /, '') : w.term, change: w.group === 'campaign' ? `${String(w.next)}, bidding down only` : String(w.next).replace(' · ', ', ').replace('Negative', 'Block,'), where: w.place.filter((x): x is NonNullable<typeof x> => !!x) }))
  const camps = list.filter((w) => w.group === 'campaign'), n = rows.length
  return (
    <Modal open size="xl" initialFocus="dialog" onClose={onClose} title={n === 1 ? `Yes to “${nameOf(rows[0]!.c)}”?` : `Yes to ${searches(n)}?`} subtitle={`One yes sends ${plural(list.length, 'change')}${camps.length ? `, ${camps.length === 1 ? 'with a new campaign' : `with ${camps.length} new campaigns`}` : ''}.`}
      footer={<><Button onClick={onClose}>Cancel</Button><Later /><span className="ads-grow" /><Button variant="primary" onClick={() => { onClose(); void t.decide(rows, true) }}><Check size={14} aria-hidden /> Yes{n > 1 ? ` to ${n}` : ', harvest it'}</Button></>}>
      <Writes list={list} />
    </Modal>
  )
}

/** Harvest was switched off in the ad group where a search was found: on again there, for every search of it. */
export function SourceOn({ row, onDone, onClose }: { row: Row; onDone: (words: string) => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false), [no, setNo] = useState<string | null>(null), list = row.c.sources
  const go = async () => { setBusy(true); const o = await resumeSources(list.map((s) => s.adGroup.id)); setBusy(false); if (o.ok) { onDone(`Harvest is on again in ${plural(o.data.resumed, 'ad group')}.`); onClose() } else setNo(o.words) }
  return (
    <Modal open size="md" initialFocus="dialog" onClose={busy ? () => {} : onClose} title="Switch harvest on here again?" subtitle={`“${nameOf(row.c)}” was found where you switched it off.`} footer={<><Button heldReason={busy ? 'One moment…' : null} onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={busy ? 'One moment…' : null} onClick={() => void go()}>{busy ? 'Switching on…' : 'Switch it on'}</Button></>}>
      <div className="ads-col ads-gap">{no && <Banner tone="danger" title="It was not switched on">{no}</Banner>}<ul className="ads-b-end-list">{list.map((s) => <li key={s.adGroup.id}><Go href={s.campaign.href}>{s.campaign.name}</Go>, {s.adGroup.name}</li>)}</ul><p className="ads-sub">Rules, the Brain and you can harvest from there again. Only in Nexus: nothing goes to the shop.</p></div>
    </Modal>
  )
}
