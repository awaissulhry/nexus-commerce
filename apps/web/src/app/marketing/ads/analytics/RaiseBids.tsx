'use client'

/** "Raise the bid": every keyword with these words, its bid of now and the new one, your limit and who sets it. One press for all of them. */
import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Gavel } from 'lucide-react'
import type { AdsSearchAnswer, AdsSearchLine, AdsSearchRow } from '@nexus/shared/ads-insight'
import { Banner, Modal } from '@/design-system/components'
import { Button, Checkbox, Input, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../_frame'
import { LaterSays, SentFoot, sentState } from '../_insight/parts'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { Wraps } from '../_parts/Wraps'
import { currencySymbol } from '../_shell/adsMarkets'
import { setterWords } from '../campaigns/_manager/columns'
import { money, percent } from '../campaigns/_manager/format'
import { ReadingRows } from '../rules-automation/_searches/parts'
import { getJson } from '../rules-automation/_searches/requests'
import { plural, searches } from '../rules-automation/_searches/words'
import { matchWord } from '../rules-automation/keyword-tracker/bidLines'
import { partWords } from './marketWords'
import { firstBid, outOf, typedBid } from './raise'
import type { NewBid, SearchActs } from './useSearchActs'

export const RAISE_MOST = 30
export const readSearch = (r: Pick<AdsSearchRow, 'market' | 'word'>, week: string | null) => getJson<AdsSearchAnswer>(`/api/advertising/insight/search?${new URLSearchParams({ market: r.market, word: r.word, ...(week ? { week } : {}) })}`)
const sets = (l: AdsSearchLine): boolean => !!l.setBy && l.setBy.kind !== 'person' && l.setBy.kind !== 'nobody'

export function RaiseBids({ rows: all, week, currency, t, held, onClose }: { rows: readonly AdsSearchRow[]; week: string | null; currency: (market: string) => string; t: SearchActs; held: string | null; onClose: () => void }) {
  const [rows] = useState(() => all.slice(0, RAISE_MOST)), one = rows.length === 1 ? rows[0]! : null, [got, setGot] = useState<Array<{ row: AdsSearchRow; line: AdsSearchLine }> | null>(null), [error, setError] = useState<string | null>(null), [round, setRound] = useState(0)
  const [text, setText] = useState<Record<string, string>>({}), [off, setOff] = useState<ReadonlySet<string>>(new Set()), [keep, setKeep] = useState(false), [pressed, setPressed] = useState<NewBid[] | null>(null), [said, setSaid] = useState<Record<string, { ok: boolean; words: string }>>({})
  useEffect(() => {
    let live = true
    setGot(null); setError(null)
    const read = async () => { const out: Array<{ row: AdsSearchRow; line: AdsSearchLine }> = []; for (let i = 0; i < rows.length; i += 5) out.push(...(await Promise.all(rows.slice(i, i + 5).map((row) => readSearch(row, week).then((a) => a.lines.map((line) => ({ row, line })))))).flat()); return out }
    read().then((x) => { if (live) setGot(x) }, (e: Error) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [rows, week, round])
  const lines = useMemo(() => (got ?? []).map(({ row, line }) => { const cur = currency(row.market), first = firstBid(line), typed = text[line.id] ?? (first === null ? '' : (first / 100).toFixed(2)); return { row, line, cur, out: outOf(line), typed, bid: typedBid(typed, line, cur) } }), [got, text, currency])
  const go = lines.filter((l) => !l.out && !off.has(l.line.id)), bad = go.find((l) => l.bid.bad), rules = [...new Set(go.filter((l) => sets(l.line)).map((l) => setterWords(l.line.setBy)))], ids = rows.map((r) => r.id), state = sentState(t, ids, !!pressed), n = pressed?.length ?? go.length
  const why = held ?? (error ? 'The bids could not be read' : !got ? 'Nexus reads your bids…' : !lines.length ? 'You have no keyword with these words' : !go.length ? 'No bid changes' : bad ? `${bad.line.campaign.name}: ${bad.bid.bad}` : null)
  const press = async () => { const bids = go.map((l): NewBid => ({ row: l.row, line: l.line, cents: l.bid.cents! })); setPressed(bids); setSaid(await t.raise(bids, keep)) }
  const spent = one ? one.ads : null
  return (
    <Modal open size={one ? 'lg' : 'xl'} initialFocus="dialog" onClose={onClose} title={<Wraps>{one ? `Raise the bid of “${one.word}”` : `Raise the bids of ${searches(rows.length)}`}</Wraps>}
      subtitle={one ? `You get ${partWords(one.parts[0])} of the views in ${marketName(one.market)}.${spent?.acosPct != null ? ` ACoS ${percent(spent.acosPct, 0)} in 30 days${one.goalPct !== null ? `, goal ${percent(one.goalPct, 0)}` : ''}.` : ''}` : all.length > rows.length ? `The first ${rows.length} of ${all.length}: do the others after them.` : 'Each keyword with these exact words.'}
      footer={state !== 'no' ? <SentFoot t={t} ids={ids} state={state} n={n} back="take them back in the Change log for 24 hours" onClose={onClose} />
        : <><Button onClick={onClose}>Cancel</Button><LaterSays>Goes to Amazon.</LaterSays><span className="ads-grow" /><Button variant="primary" heldReason={why} onClick={() => void press()}><Gavel size={14} aria-hidden /> Raise {plural(go.length, 'bid')}</Button></>}>
      <div className="ads-col ads-gap">
        {error ? <NotRead what="Your bids" onRetry={() => setRound((x) => x + 1)}>{error}</NotRead> : !got ? <ReadingRows label="your bids" n={3} /> : !lines.length ? <p className="ads-sub">You have no keyword with exactly these words. Make one first.</p>
          : <Table narrow label="Bids" columns={['Keyword', 'Now', 'New bid', 'Your limit', 'Who sets it']} widths={['38%', '12%', '20%', '13%', '17%']} align={[undefined, 'right', 'right', 'right', undefined]} rows={lines.map(({ row, line: l, cur, out, typed, bid }) => { const done = said[l.id]; return { id: l.id, ...(out ? { tone: 'muted' as const } : {}), cells: [
            <span key="n" className="ads-two-line ads-i-long"><b>{one ? matchWord(l.match) : `${row.word}, ${matchWord(l.match).toLowerCase()}`}</b><em><AdsLink className="ads-link" href={`/marketing/ads/campaigns/${encodeURIComponent(l.campaign.id)}`}>{l.campaign.name}</AdsLink>{out ? `. Left out: ${out.replace(/^(?!Nexus)./, (c) => c.toLowerCase())}` : done && !done.ok ? `. Refused: ${done.words}` : ''}</em></span>,
            l.bidCents === undefined ? 'Hidden' : money(l.bidCents, cur),
            out ? <span key="i" className="ads-muted">–</span> : <Input key="i" size="sm" fieldClassName="ads-i-price" prefix={currencySymbol(cur)} inputMode="decimal" aria-label={`New bid in ${l.campaign.name}`} aria-invalid={!!bid.bad || undefined} title={bid.bad ?? undefined} maxLength={7} value={typed} disabled={!!pressed || off.has(l.id)} onChange={(e) => setText((x) => ({ ...x, [l.id]: e.target.value }))} />,
            l.maxCents == null ? <span key="m" className="ads-muted">None</span> : money(l.maxCents, cur), out ? <span key="w" className="ads-muted">–</span> : <span key="w" className="ads-row tight"><Tag tone={sets(l) ? 'info' : 'neutral'}>{setterWords(l.setBy)}</Tag>{lines.length > 1 && !pressed && <Checkbox aria-label={`Raise it in ${l.campaign.name}`} checked={!off.has(l.id)} onChange={(e) => setOff((x) => { const y = new Set(x); if (e.target.checked) y.delete(l.id); else y.add(l.id); return y })} />}</span>] } })} />}
        {go.some((l) => l.bid.past) && <span className="ads-check warn"><AlertTriangle size={14} aria-hidden /><span><b>Over your own limit.</b> You are asked once more before such a bid is sent.</span></span>}
        {rules.length > 0 && !pressed && <Banner tone="info" title={rules.length === 1 && go.length === 1 ? `${rules[0]} also sets this bid` : 'Something else also sets these bids'}>It may change {go.length === 1 ? 'it' : 'them'} again at its next look.</Banner>}
        {rules.length > 0 && <Checkbox checked={keep} disabled={!!pressed} onChange={(e) => setKeep(e.target.checked)} label={`Keep my ${go.length === 1 ? 'bid' : 'bids'}: from now on only I change ${go.length === 1 ? 'it' : 'them'}`} />}
      </div>
    </Modal>
  )
}
