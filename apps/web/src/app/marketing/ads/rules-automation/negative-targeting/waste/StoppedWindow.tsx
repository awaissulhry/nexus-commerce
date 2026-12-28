'use client'

/** The window of one stop: did it help? About how much it saved, how that is counted, where the same search still costs money, and the way back. */
import { useEffect, useState } from 'react'
import { CirclePause, LockOpen, Send, Sprout, Trash2 } from 'lucide-react'
import { Banner, Card, KeyValue, RecordLayout, SummaryTable } from '@/design-system/components'
import { DetailModal, type DetailNav } from '@/design-system/patterns'
import { Button, Tag } from '@/design-system/primitives'
import { AdsLink, marketName } from '../../../_frame'
import { Wraps } from '../../../_parts/Wraps'
import { dayWords } from '../../bid/_shared/format'
import { Go } from '../../_searches/parts'
import type { StopTab } from '../address'
import { Drop, Later, Place, StateCell } from '../parts'
import { HistoryTab, News, Spent, thereOf, WhereTab } from '../tabs'
import { useDetail } from '../../_searches/useDetail'
import { said } from './history'
import { ACCOUNTS, cash, isOwn, kindOf, KIND_WORD, plural, productWord } from './rows'
import { DAY_UNKNOWN, daysSince, endHeld, endKind, howSaid, isBlock, mayKeep, mayLoose, NO_SEND_AGAIN, savedOf, savedParts, sinceWhy, stopLock, stopName, stopperOf, stopState, type StoppedItem } from './stopped'
import { KEEPS, keepFor, looseFor, pauseAgain, type StopOpens } from './StoppedList'
import type { WasteTasks } from './useWasteTasks'
import { readRow } from './wasteApi'
import type { WasteRow } from './wasteTypes'
import { Swap } from '../../../_parts/Swap'

export function StoppedWindow({ ruleName, r, loading, onRetry, tab, onTab, nav, t, opens, held, onOpen, brainHref, onClose, returnFocusTo }: {
  /** The names of the rules. */ ruleName: (id: string) => string | null
  r: StoppedItem | null; loading: boolean; onRetry: () => void; tab: StopTab; onTab: (t: StopTab) => void; nav?: DetailNav; t: WasteTasks; opens: StopOpens; held: string | null
  /** Another row, in the list where it stands. */ onOpen: (id: string) => void; /** Where a person says whether the Brain may block. */ brainHref: string; onClose: () => void; returnFocusTo?: () => HTMLElement | null
}) {
  const d = useDetail(r?.id ?? null, readRow, t.news), [going, setGoing] = useState<string | null>(null)
  useEffect(() => { if (!t.busy) setGoing(null) }, [t.busy])
  if (!r) return <DetailModal open fixedHeight onClose={onClose} title="Stopped" loading={loading} error={loading ? undefined : 'It is not in this list: your filters leave it out, or it is gone.'} onRetry={onRetry} returnFocusTo={returnFocusTo} />
  const { s } = r, block = isBlock(s), own = isOwn(s) && !block, act = t.acts[r.id] ?? null, no = stopLock(r, held), end = endHeld(s), k = endKind(s), saved = savedOf(s), parts = savedParts(s), days = daysSince(s.since), from = s.owner.kind === 'HARVEST' && block, brain = s.owner.kind === 'BRAIN' && block
  const still = d.a?.runsIn.filter((x) => x.state === 'RUNNING' && x.rowId !== r.id) ?? null, as: WasteRow = { ...s, channel: 'AMAZON', productCount: 1, via: null, adGroup: s.adGroup ?? { id: '', name: '' }, state: 'RUNNING', verb: { action: 'NEGATE_EXACT', where: 'adGroup', held: null }, test: { met: true, by: null, sentence: '', windowDays: 60, clicksNeeded: 0, xCpaBar: null }, d: null, d90: null, stockOutDays: 0, waiting: null, skipped: null, stillServesIn: 0, lastChange: null }
  const answer = s.state === 'TURNED_ON_ELSEWHERE' ? { tone: 'danger' as const, title: 'Somebody switched it on again, outside Nexus', text: 'You wanted it paused. It costs money again. “Pause again” stops it and keeps it stopped.' }
    : s.state === 'NOT_AT_AMAZON' ? { tone: 'warning' as const, title: 'Amazon never took this block: it stops nothing', text: 'Only Nexus knows it. Remove it here, then block the search again if you still want that.' }
      : from ? { tone: 'info' as const, title: 'Harvest keeps this block', text: `It stops the search where Harvest moved it from. “${s.text}” has a keyword of its own now. To open it here again, take the harvest back.${saved.cents !== null ? ` It saved about ${saved.word} here.` : ''}` }
        : brain ? { tone: 'info' as const, title: 'The Brain keeps this block', text: 'It holds the search in one place, so that two campaigns do not bid against each other. You choose in the settings of the Brain if it may block.' }
          : saved.cents === null ? { tone: 'info' as const, title: saved.word === 'Too early' ? 'Too early to say' : saved.word === 'Hidden' ? 'Money is not shown to you' : 'Nobody can say what it saved', text: saved.word === 'Too early' ? `It is stopped since ${dayWords(s.since)}. Nexus compares after 14 days: before that, late sales are still missing.` : `${saved.why ?? 'There are not enough days to compare'}.` }
            : s.stillServesIn ? { tone: 'warning' as const, title: saved.cents > 0 ? `It saved about ${saved.word}, but the same search still costs money in another place` : 'The same search still costs money in another place', text: `Below you see where. You can block it there too.` }
              : saved.cents > 0 ? { tone: 'success' as const, title: `It saved about ${saved.word} so far`, text: parts ? `Before, it cost ${cash(s, parts.perDay)} a day here. Since ${dayWords(s.since)} it cost ${cash(s, parts.after)}.` : '' }
                : { tone: 'info' as const, title: saved.cents === 0 ? 'It cost nothing before and after' : 'It costs more here than before', text: saved.cents === 0 ? 'So there is nothing to save here.' : 'The stop did not lower the cost in this place. Look at “Where it runs”.' }
  const there = (x: Parameters<typeof thereOf>[1]) => thereOf(as, x), here = (x: NonNullable<typeof still>[number]) => { const row = there(x), done = row ? t.acts[row.id] : null; return done ? <span className="ads-sub">{done.words}</span> : row ? <Button size="sm" heldReason={no ?? (x.held ? 'Nexus may not stop it there' : null)} onClick={() => void t.stopRows([row])}>Block here too</Button> : null }
  const foot = act ? <><span className="ads-grow" /><Button variant="primary" onClick={onClose}>Done</Button></> : <>
    {mayKeep(s) && <Drop label="Keep paused" held={no} items={KEEPS.map((x) => ({ id: String(x.days), label: x.label, onSelect: () => void keepFor(t, [r], x.days) }))} />}
    <Later>{own ? (s.state === 'KEPT_PAUSED' ? 'While it is kept paused, no rule or plan can switch it on.' : s.state === 'PAUSED' ? 'A rule may switch it on again. “Keep paused” holds it.' : '') : s.state === 'NOT_AT_AMAZON' ? 'Amazon never had it, so this changes only Nexus.' : from || brain ? '' : 'If you unblock it, your ad can show for this search again.'}</Later><span className="ads-grow" />
    {r.block ? <Button variant="primary" asChild><AdsLink href={ACCOUNTS}>Open {marketName(s.market)}…</AdsLink></Button>
      : s.state === 'TURNED_ON_ELSEWHERE' ? <><Button heldReason={no ?? (mayLoose(s) ? null : 'It is not kept paused')} onClick={() => void looseFor(t, [r])}>Leave it on</Button><Button variant="primary" heldReason={no} onClick={() => void pauseAgain(t, [r])}><CirclePause size={14} aria-hidden /> Pause again</Button></>
        : k === 'clean' ? <><Button heldReason={NO_SEND_AGAIN}><Send size={14} aria-hidden /> Send again</Button><Button variant="primary" heldReason={no ?? end} onClick={() => opens.end([r])}><Trash2 size={14} aria-hidden /> Remove in Nexus…</Button></>
          : <>{mayLoose(s) && <Button heldReason={no} onClick={() => void looseFor(t, [r])}><LockOpen size={14} aria-hidden /> Let rules switch it on again</Button>}<Button heldReason={no ?? end} onClick={() => opens.end([r])}><Swap now={own ? 'Switch on…' : 'Unblock…'} all={['Switch on…', 'Unblock…']} /></Button>
            {from && <Button variant="primary" heldReason={no} onClick={() => opens.harvest(r)}><Sprout size={14} aria-hidden /> Take the harvest back…</Button>}{brain && <Button asChild><AdsLink href={brainHref}>The Brain’s product settings</AdsLink></Button>}</>}</>
  return (
    <DetailModal open fixedHeight onClose={onClose} returnFocusTo={returnFocusTo} title={<Wraps>{stopName(s)}</Wraps>} subtitle={<Wraps>{`${KIND_WORD[kindOf(s)]}, ${howSaid(s).a.replace(/^./, (x) => x.toLowerCase())} in ${s.campaign.name}`}</Wraps>} nav={nav} activeTab={tab} onTabChange={(x) => onTab(x as StopTab)}
      meta={<><Tag className="ads-wraps">{productWord(s)}</Tag><Tag>Amazon {marketName(s.market)}</Tag><StateCell s={stopState(r)} act={act} /></>}
      tabs={[{ id: 'help', label: 'Did it help?' }, { id: 'where', label: 'Where it runs', count: d.a?.runsIn.length || undefined }, { id: 'history', label: 'History' }]} footer={foot}>
      {tab === 'help' && <div className="ads-col ads-gap"><News t={t} /><RecordLayout asideLabel="About it" main={<div className="ads-col ads-gap">
        <Banner tone={answer.tone} title={<Wraps>{answer.title}</Wraps>}>{answer.text}</Banner>
        {parts && <><div className="ads-n-sum" data-n="4"><div><span>It cost a day</span><b>{cash(s, parts.perDay)}</b><em>before the stop</em></div><i aria-hidden>×</i><div><span>Days that count</span><b>{parts.days}</b><em>from {dayWords(s.since)}, until 3 days ago</em></div><i aria-hidden>−</i><div><span>It still cost</span><b>{cash(s, parts.after)}</b><em>here, since then</em></div><i aria-hidden>=</i><div><span>Saved, about</span><b className="ads-n-saved" data-tone={saved.tone}>{saved.word}</b><em>in this place only</em></div></div><p className="ads-sub">Nexus takes the days before the stop as they were. A season or a new price changes them, so it says “about”.</p></>}
        {s.stillServesIn > 0 && still && still.length > 0 && <Card header="It still runs here" headingLevel={3}><SummaryTable label="It still runs here" density="roomy" stackOnPhone columns={['Campaign', 'Spent', 'Sold', '']} widths={[undefined, '114px', '80px', '24%']} align={[undefined, 'right', 'right', 'right']} rows={still.slice(0, 8).map((x, i) => ({ id: String(i), cells: [<Place key="p" campaign={x.campaign} adGroup={x.adGroup} />, <Spent key="m" w={s} x={x} days={null} />, x.d?.orders ?? '–', <span key="a">{here(x)}</span>] }))} /></Card>}</div>}
        aside={<Card header="About it" headingLevel={3}><KeyValue dense labelCase="sentence" items={[
          { label: own ? 'Paused by' : 'Blocked by', value: stopperOf(s, ruleName), hint: s.since ? `${dayWords(s.since)}, ${days === 0 ? 'today' : `${plural(days ?? 0, 'day')} ago`}` : `${DAY_UNKNOWN}: ${sinceWhy(s).replace(/^./, (x) => x.toLowerCase())}` },
          own ? { label: 'Until', value: s.state === 'KEPT_PAUSED' ? (s.keptPaused?.until ? dayWords(s.keptPaused.until) : 'Always') : 'Not kept' } : { label: 'Block', value: `${howSaid(s).a.replace('Blocked, ', '').replace(/^./, (x) => x.toUpperCase())}, ${howSaid(s).b}` },
          ...(s.keptPaused?.reason ? [{ label: 'Why', value: <span className="ads-h-wrap">{said(s.keptPaused.reason)}</span> }] : []),
          { label: 'Product', value: s.product ? <Go href={s.product.href}>{s.product.name}</Go> : 'No product' },
          { label: 'Where', value: <span className="ads-h-wrap">{s.portfolio && <><Go href={s.portfolio.href}>{s.portfolio.name}</Go> › </>}<Go href={s.campaign.href}>{s.campaign.name}</Go>{s.adGroup && <> › <Go href={s.adGroup.href}>{s.adGroup.name}</Go></>}</span> },
          { label: 'Cost before', value: cash(s, s.spendBeforeCents), hint: 'in the 30 days before' },
          ...(block && s.places > 1 ? [{ label: 'The same block', value: `in ${plural(s.places, 'place')}`, hint: 'see “Where it runs”' }] : []),
        ]} /></Card>} /></div>}
      {tab === 'where' && <WhereTab id={r.id} w={s} detail={d.a} error={d.error} again={d.again} t={t} held={no} there={there} row={r} days={60} one="this one" title="Where it runs" onOpen={onOpen} />}
      {tab === 'history' && <HistoryTab items={d.a?.history ?? null} error={d.error} again={d.again} held={no ?? (from || brain ? end : null)} t={t} busy={going} onBack={(it) => { setGoing(it.changeId ?? it.changeSetId ?? it.at); void t.backLine(r, it) }} />}
    </DetailModal>
  )
}
