'use client'

/** "Look at every line": the campaigns, then every line in them. What two of the person's campaigns would want is decided here. */
import { useState } from 'react'
import { RotateCcw, Search } from 'lucide-react'
import { Banner, Field, Listbox, Pagination, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl, Tag } from '@/design-system/primitives'
import { currencySymbol } from '../../_shell/adsMarkets'
import { count, money, readNumber, unitsOf } from '../../campaigns/_manager/format'
import { Card } from '../_makers/parts'
import { bidWhy, dayWhy, type Product } from '../_makers/plans'
import { TriTick } from '../_makers/TriTick'
import { CampWindow, placeOf } from './CampWindow'
import { isAuto, isWord, lineText, SHOWS, type Show } from './copy'
import { decide, fightsOf, linesOut, MATCH, putLine, setKeyed, setOut, type Decided, type Line, type Look as LookData, type PlanEdits, type PlanTotals } from './edits'
import { Late } from './Late'
import { TypedModal } from '../../_parts/TypedKept'

const ROWS = 25
type Win = { camp: string } | 'bids' | 'budgets' | 'lines' | null
export function Look({ step, look, totals, products, currency, asking, onChange }: { step: number; look: LookData; totals: PlanTotals; products: readonly Product[]; currency: string; asking: boolean; onChange: (c: (x: { edits: PlanEdits; decided: Decided }) => { edits: PlanEdits; decided: Decided }) => void }) {
  const [win, setWin] = useState<Win>(null), [picked, setShow] = useState<Show | null>(null), [find, setFind] = useState(''), [tick, setTick] = useState<string[]>([]), [page, setPage] = useState(1)
  const units = unitsOf(currency), sign = currencySymbol(currency), fights = fightsOf(look), open = fights.filter((f) => f.open), show: Show = picked ?? (fights.length ? 'fight' : 'all'), is = SHOWS.find((s) => s.id === show)!.is, q = find.trim().toLowerCase()
  const list = look.lines.filter((l) => is(l) && (!q || l.text.toLowerCase().includes(q))), pages = Math.max(1, Math.ceil(list.length / ROWS)), at = Math.min(page, pages), rows = list.slice((at - 1) * ROWS, at * ROWS), on = look.lines.filter((l) => tick.includes(l.id)), camp = win && typeof win === 'object' ? look.campaigns.find((c) => c.id === win.camp) : null
  const edit = (f: (e: PlanEdits) => PlanEdits) => onChange((x) => ({ ...x, edits: f(x.edits) })), say = (keys: readonly string[], as: 'skip' | 'accept' | 'open') => onChange((x) => decide(x.edits, x.decided, fights.filter((f) => keys.includes(f.key)), as)), put = (l: Line, p: Parameters<typeof putLine>[2]) => edit((e) => putLine(e, l, p))
  const bidOf = (v: string): number | null => (bidWhy(v, currency) ? null : Math.round(readNumber(v)! * units)), change = (id: Show) => { setShow(id); setTick([]); setPage(1) }
  const words = (c: LookData['campaigns'][number]) => { const mine = c.groups.flatMap((g) => g.lines).filter((l) => !l.out); return { on: mine.filter((l) => !l.blocks).length, no: mine.filter((l) => l.blocks).length, ads: new Set(c.groups.filter((g) => !g.out).flatMap((g) => g.asins)).size } }
  const doubt = (l: Line) => { const key = l.text.toLowerCase(), f = fights.find((x) => x.key === key), more = f && f.lines.length > 1 ? ` in all ${f.lines.length} places` : ''; return { key, more } }
  return (
    <Card step={step} done={!open.length && !asking} title="Look at every line" sub="First the campaigns, then every line in them. Change all you like: nothing is sent yet.">
      {open.length > 0 ? <Banner tone="danger" title={`${open.length} ${open.length === 1 ? 'word is' : 'words are'} in campaigns you run already`} action={<span className="ads-row tight"><Button size="sm" onClick={() => say(open.map((f) => f.key), 'skip')}>Leave out all {open.length}</Button><Button size="sm" onClick={() => say(open.map((f) => f.key), 'accept')}>Keep all {open.length}</Button></span>}>Two of your campaigns would want the same word, and you pay more for each click. Say for each word: leave it out, or keep it.</Banner>
        : fights.length > 0 && <Banner tone="success" title={fights.length === 1 ? 'The word is decided' : `All ${fights.length} words are decided`} action={<Button size="sm" onClick={() => say(fights.map((f) => f.key), 'open')}><RotateCcw size={13} aria-hidden /> Start over</Button>}>{fights.filter((f) => f.decided === 'accept').length} kept, {fights.filter((f) => f.decided !== 'accept').length} left out.</Banner>}
      <div className="ads-row"><span className="ads-grow ads-sub">Press a campaign to change its settings and its ad groups.</span><Button size="sm" onClick={() => setWin('bids')}>All bids…</Button><Button size="sm" onClick={() => setWin('budgets')}>All budgets…</Button></div>
      <SummaryTable label="Campaigns" density="roomy" stackOnPhone columns={['New campaign', 'Words', 'Blocked', 'Products', 'Places', 'Bidding type', 'Budget a day', '']} widths={['28%', '8%', '9%', '9%', '14%', '12%', '12%', '8%']} align={[undefined, 'right', 'right', 'right', 'right', undefined, 'right', 'right']} rows={[
        ...look.campaigns.map((c) => { const w = words(c); return { id: c.id, tone: c.out ? 'muted' as const : undefined, cells: [<span key="n" className="ads-two-line ads-wraps"><Button variant="link" inline wrap onClick={() => setWin({ camp: c.id })}><b>{c.name}</b></Button><em>{c.auto ? 'Automatic' : 'By hand'} · {c.groups.length} {c.groups.length === 1 ? 'ad group' : 'ad groups'}{c.out && ' · is not built'}</em></span>, count(w.on), count(w.no), `${w.ads} of ${products.length}`, <span key="p" className="ads-keep">{placeOf(c, 'top')}% · {placeOf(c, 'rest')}% · {placeOf(c, 'page')}%</span>, 'Down only', <span key="d" className="ads-keep">{money(Math.round(c.budget * units), currency)}</span>, c.out ? <Button key="o" size="sm" onClick={() => edit((e) => setOut(e, 'removedCampaigns', [c.id], false))}>Put back</Button> : <Button key="o" size="sm" aria-label={`Open ${c.name}`} onClick={() => setWin({ camp: c.id })}>Open</Button>] } }),
        { id: 'sum', tone: 'total' as const, cells: [`All ${totals.campaigns} campaigns`, count(totals.positives), count(totals.negatives), '', '', '', money(Math.round(totals.dailyBudgetTotal * units), currency), ''] },
      ]} />
      <h4 className="ads-h">Every line</h4>
      <div className="ads-row"><SegmentedControl size="sm" overflow="scroll" ariaLabel="Show" value={show} onChange={(v) => change(v as Show)} options={SHOWS.map((s) => ({ value: s.id, label: `${s.label}, ${count(look.lines.filter(s.is).length)}` }))} /><span className="mk-w230"><Input size="sm" leadingIcon={<Search size={14} />} value={find} onChange={(e) => { setFind(e.target.value); setPage(1) }} placeholder="Find a word" aria-label="Find a word" /></span></div>
      <div className="ads-row"><TriTick on={rows.length > 0 && rows.every((l) => tick.includes(l.id))} some={rows.some((l) => tick.includes(l.id))} disabled={!rows.length} onChange={(v) => setTick((t) => (v ? [...new Set([...t, ...rows.map((l) => l.id)])] : t.filter((id) => !rows.some((l) => l.id === id))))} label={on.length ? `${on.length} ticked` : 'Tick these lines'} />
        {on.length > 0 && <><Button size="sm" heldReason={on.some((l) => !l.blocks) ? null : 'Blocked words have no bid'} onClick={() => setWin('lines')}>Bid…</Button><Listbox size="sm" width={120} ariaLabel="Match for all" value="" emptyIsPlaceholder placeholder="Match…" onChange={(m) => edit((e) => on.filter(isWord).reduce((x, l) => putLine(x, l, { match: m }), e))} options={Object.entries(MATCH).map(([value, label]) => ({ value, label }))} /><Button size="sm" onClick={() => { edit((e) => linesOut(e, on, true)); setTick([]) }}>Leave out</Button><Button size="sm" onClick={() => edit((e) => linesOut(e, on, false))}>Put back</Button>{on.some((l) => l.rivals) && <Button size="sm" onClick={() => say(on.filter((l) => l.rivals).map((l) => l.text.toLowerCase()), 'accept')}>Keep, I bid twice</Button>}{list.length > rows.length && on.length < list.length && <Button size="sm" variant="link" onClick={() => setTick(list.map((l) => l.id))}>Tick all {count(list.length)}</Button>}<Button size="sm" variant="link" onClick={() => setTick([])}>Clear</Button></>}</div>
      <SummaryTable label="Lines" density="roomy" stackOnPhone columns={['', 'Word', 'Match', 'Bid', 'Goes into', 'Good to know', '']} widths={['4%', '24%', '12%', '12%', '20%', '14%', '14%']} align={[undefined, undefined, undefined, undefined, 'left', undefined, 'right']} rows={rows.map((l) => {
        const auto = isAuto(l), word = isWord(l), d = doubt(l), name = lineText(l)
        return { id: l.id, tone: l.out ? 'muted' as const : undefined, cells: [
          <Checkbox key="c" checked={tick.includes(l.id)} aria-label={`Tick ${name}`} onChange={(e) => setTick((t) => (e.target.checked ? [...t, l.id] : t.filter((x) => x !== l.id)))} />,
          auto ? <b key="w" className="ads-any">{name}</b> : <Late key="w" aria={`Word: ${l.text}`} value={l.text} disabled={l.out} onDone={(v) => { if (!v.trim()) return false; put(l, { text: v.trim() }) }} />,
          !word ? (auto ? 'Automatic' : 'Product') : <Listbox key="m" size="sm" width="100%" ariaLabel={`Match of ${l.text}`} disabled={l.out} value={l.match} onChange={(m) => put(l, { match: m })} options={Object.entries(MATCH).filter(([k]) => !l.blocks || k !== 'BROAD').map(([value, label]) => ({ value, label }))} />,
          l.blocks ? <span key="b" className="ads-muted">Blocked</span> : <Late key="b" money width="mk-w90" prefix={sign} aria={`Bid of ${l.text}`} disabled={l.out} value={l.bidCents == null ? '' : (l.bidCents / units).toFixed(2)} placeholder={l.paysCents == null ? undefined : (l.paysCents / units).toFixed(2)} onDone={(v) => { const c = bidOf(v); if (c == null) return false; put(l, { bidCents: c }) }} />,
          <span key="g" className="ads-two-line mk-into" title={`${l.campaignName}, ${l.adGroupName}`}><Button variant="link" inline onClick={() => setWin({ camp: l.campaignId })}><b>{l.campaignName}</b></Button><em>{l.adGroupName}</em></span>,
          l.out ? <Tag key="t">Left out</Tag> : l.rivals ? l.decided === 'accept' ? <Tag key="t" tone="info">Kept, you bid twice</Tag> : <span key="t" title={l.rivals.map((r) => r.campaignName).join(', ')}><Tag tone="danger">You bid on it already</Tag></span> : l.changed ? <Tag key="t" tone="info">{l.added ? 'Your own' : 'Changed'}</Tag> : <Tag key="t" tone="positive">Is built</Tag>,
          l.out ? <Button key="x" size="sm" onClick={() => (l.rivals ? say([d.key], 'open') : edit((e) => linesOut(e, [l], false)))}>Put back</Button>
            : l.rivals && l.decided !== 'accept' ? <span key="x" className="ads-row tight mk-end"><Button size="sm" title={`Leave it out${d.more}`} onClick={() => say([d.key], 'skip')}>Leave out</Button><Button size="sm" title={`Keep it${d.more}: you bid on it twice`} onClick={() => say([d.key], 'accept')}>Keep it</Button></span>
            : <Button key="x" size="sm" onClick={() => edit((e) => linesOut(e, [l], true))}>{l.added ? 'Take away' : 'Leave out'}</Button>] }
      })} />
      {!list.length && <p className="ads-sub">{show === 'fight' ? 'No word that two of your campaigns want.' : 'No line fits.'}</p>}
      <div className="ads-row"><span className="ads-small ads-muted ads-grow">{list.length ? `${count((at - 1) * ROWS + 1)} to ${count(Math.min(at * ROWS, list.length))} of ${count(list.length)} lines` : ''}</span>{pages > 1 && <Pagination page={at} pageCount={pages} onPage={setPage} />}</div>
      {camp && <CampWindow key={camp.id} c={camp} products={products} currency={currency} onClose={() => setWin(null)} onKeep={(f) => { edit(f); setWin(null) }} />}
      {(win === 'bids' || win === 'budgets' || win === 'lines') && <OneNumber title={win === 'budgets' ? 'The same budget for all campaigns' : win === 'bids' ? 'The same bid for all words' : `The same bid for ${on.filter((l) => !l.blocks).length} lines`} hint={win === 'budgets' ? 'A day, for each campaign' : 'Blocked words have no bid'} currency={currency} why={(v) => (win === 'budgets' ? dayWhy(v, currency) : bidWhy(v, currency))} onClose={() => setWin(null)} onUse={(v) => {
        const cents = Math.round(v * units), lines = (win === 'lines' ? on : look.lines).filter((l) => !l.blocks)
        edit((e) => win === 'budgets' ? look.campaigns.reduce((x, c) => setKeyed(x, 'campaignBudgets', { id: c.id, dailyBudget: v }), e) : lines.reduce((x, l) => putLine(x, l, { bidCents: cents }), win === 'bids' ? { ...e, adGroupBids: look.campaigns.flatMap((c) => c.groups.map((g) => ({ id: g.id, defaultBidCents: cents }))) } : e)); setWin(null)
      }} />}
    </Card>
  )
}
function OneNumber({ title, hint, currency, why, onClose, onUse }: { title: string; hint: string; currency: string; why: (v: string) => string | null; onClose: () => void; onUse: (v: number) => void }) {
  const [v, setV] = useState(''), no = v.trim() ? why(v) : 'Type a number first'
  return <TypedModal open onClose={onClose} size="sm" title={title} footer={<><Button onClick={onClose}>Cancel</Button><span className="ads-grow" /><Button variant="primary" heldReason={no} onClick={() => onUse(readNumber(v)!)}>Use it</Button></>}><Field label="New value" hint={hint} error={v.trim() ? no ?? undefined : undefined}><Input prefix={currencySymbol(currency)} inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} data-autofocus /></Field></TypedModal>
}
