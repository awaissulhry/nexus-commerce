'use client'

/** One keyword: its bid and who sets it, the searches of its ad group, what was changed. And one ad with its numbers. */
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { useEffect, useState } from 'react'
import { Info, Lock, Package } from 'lucide-react'
import type { AdsManagerAdLine, AdsManagerKeywordLine, AdsManagerSearchLine } from '@nexus/shared/ads-manager'
import { Banner, Field, MetricStrip, SummaryTable } from '@/design-system/components'
import { DetailModal } from '@/design-system/patterns'
import { Button, Input, Tag } from '@/design-system/primitives'
import { AdsLink } from '../../../_frame'
import { currencySymbol } from '../../../_shell/adsMarkets'
import { isTest, shopHeldWhy } from '../changes'
import { outsideShop } from '../lowest'
import { goesSays } from '../wait'
import { setterWords } from '../columns'
import { SETTER_WORDS, isGoingBack, keywordWords, matchOf, refusedLow, refusedSays } from '../levels'
import { acosWords, count, money, ordersWords, percent, readNumber, whenWords } from '../format'
import { Go, NotRead, Reading, Table } from '../parts'
import { getJson } from '../read'
import { post, type Outcome } from '../send'
import { bidPlan, bidWaits } from '../small'
import { DoneFoot, PastLimits, Results, useFlow } from './flow'
import type { WindowProps } from './Windows'
import { askedBack } from '../../../_shared/askedBack'
import { normalBackWords } from '../../../_shared/normalBack'
import { notBackSaid, plainWords, serverWords } from '../../../_shared/serverWords'
import { moveOf, valueWords, whyWords } from '../why'
import { NEEDS_LEAVES, NEEDS_MONEY } from '../../../_shared/whole'
import { limitsFrom, secondWords } from '../../../_shared/leaves'
import { wentBack, whyNotBack } from '../../../_shared/wentBack'

const hrefOf = (l: { channel: string; campaign: { id: string } }) => (l.channel === 'EBAY' ? `/marketing/ads/ebay/campaigns/${l.campaign.id}` : `/marketing/ads/campaigns/${l.campaign.id}`)
const Numbers = ({ l, over }: { l: AdsManagerKeywordLine | AdsManagerAdLine; over?: number | null }) => <MetricStrip size="sm" metrics={[{ label: 'Spend', value: money(l.numbers.spendCents, l.currency) }, { label: 'Sales', value: money(l.numbers.salesCents, l.currency) }, { label: 'ACoS', value: acosWords(l.numbers.acos), hint: over == null ? undefined : l.level === 'ads' ? `loses over ${percent(over, 0)}` : `goal ${percent(over, 0)}` }, { label: 'Orders', value: l.numbers.orders == null ? count(null) : ordersWords(l.numbers.orders) }, { label: 'Clicks', value: count(l.numbers.clicks), hint: l.numbers.cpcCents === undefined ? undefined : `${money(l.numbers.cpcCents, l.currency)} for a click` }]} />

function useOnce<T>(path: string | null): { data: T | null; error: string | null; again: () => void } {
  const [got, setGot] = useState<{ path: string; data: T | null; error: string | null } | null>(null), [round, setRound] = useState(0)
  useEffect(() => { if (!path) return; const stop = new AbortController(); getJson<T>(path, stop.signal).then((data) => setGot({ path, data, error: null })).catch((e: unknown) => { if (!stop.signal.aborted) setGot({ path, data: null, error: e instanceof Error ? e.message : String(e) }) }); return () => stop.abort() }, [path, round])
  const mine = got?.path === path ? got : null
  return { data: mine?.data ?? null, error: mine?.error ?? null, again: () => setRound((n) => n + 1) }
}

interface Change { id: string; at: string; origin: { name: string }; field: string; oldValue: string | null; newValue: string | null; reason: string | null; undoable: boolean; undoActionLogId: string | null; undoBlockedReason: string | null }
function History({ id, currency, onChanged }: { id: string; currency: string | null; onChanged: (o: readonly Outcome[]) => void }) {
  const from = new Date(Date.now() - 90 * 86_400_000).toISOString(), [path] = useState(`/advertising/changes?${new URLSearchParams({ entityId: id, from, limit: '30' })}`), read = useOnce<{ items: Change[] }>(path), [said, setSaid] = useState<string | null>(null)
  const undo = async (c: Change) => { const { status, body } = await askedBack((yes) => post({ method: 'POST', path: `/api/advertising/changes/${encodeURIComponent(c.undoActionLogId!)}/undo`, body: { reason: 'taken back in the Ad Manager', ...yes } })).catch(() => ({ status: 0, body: {} as Record<string, unknown> })); setSaid(wentBack(status, body) ? `Taken back. ${normalBackWords(body) ?? 'The old value is on its way'}.` : `${notBackSaid(serverWords(whyNotBack(body), { currency, status: status || 500 }))}.`); read.again(); onChanged([]) }
  const value = (c: Change, v: string | null) => (v == null ? '–' : /bid/i.test(c.field) && /^\d+$/.test(v) ? money(Number(v), currency) : valueWords(v))
  if (read.error) return <NotRead what="The history" why={read.error} again={read.again} />
  if (!read.data) return <Reading rows={4} label="the history" />
  return (
    <div className="am-col am-gap">
      {said && <Banner tone="info" title={said} onDismiss={() => setSaid(null)} />}
      {read.data.items.length ? <Table min={640} label="History" density="roomy" stackOnPhone columns={['When', 'Who', 'What', 'Why', '']} widths={['17%', '17%', '20%', '30%', '16%']} align={[undefined, undefined, undefined, undefined, 'right']} rows={read.data.items.map((c) => ({ id: c.id, cells: [whenWords(c.at), c.origin.name, moveOf(c.oldValue, c.newValue, (v) => value(c, v)), <span key="w" className="am-sub">{whyWords(c.reason, { currency }) || '–'}</span>, c.undoable && c.undoActionLogId ? <Button key="u" size="sm" onClick={() => void undo(c)}>Take back</Button> : <span key="u" className="am-small am-muted" title={plainWords(c.undoBlockedReason) || undefined}>Not any more</span>] }))} /> : <p className="am-sub">Nothing was changed in the last 90 days.</p>}
    </div>
  )
}

export function WordWindow({ line, all, onClose, onChanged, onOpen, days }: WindowProps & { line: AdsManagerKeywordLine; all: AdsManagerKeywordLine[] }) {
  const [at, setAt] = useState(line.key), [tab, setTab] = useState('bid'), k = all.find((x) => x.key === at) ?? line, flow = useFlow(onChanged)
  const [text, setText] = useState(''), held = shopHeldWhy(k), bidHeld = held ?? (k.bid && k.bid.bidCents === undefined ? NEEDS_MONEY : null), eb = k.channel === 'EBAY'
  useEffect(() => { setText(k.bid?.bidCents === undefined ? '' : (k.bid.bidCents / 100).toFixed(2)) }, [k])
  const ideas = useOnce<{ rows: Array<{ targetId: string; low: number | null; mid: number | null; high: number | null }> }>(eb ? null : `/advertising/bids/suggested?adGroupId=${encodeURIComponent(k.group.id)}`), idea = ideas.data?.rows.find((r) => r.targetId === k.id)?.mid ?? null
  const searches = useOnce<{ lines: AdsManagerSearchLine[]; page: { lines: number } }>(`/advertising/manager/lines?${new URLSearchParams({ level: 'searches', group: k.group.id, size: '25', sort: 'spend', ...(days ? { from: days.from, to: days.to } : {}) })}`)
  const n = readNumber(text), cents = n == null ? null : Math.round(n * 100), low = cents ? outsideShop(k, 'bid', cents) : null, plan = cents && !low ? bidPlan(k, cents) : null, step = plan?.state === 'change' ? plan.step : null, done = flow.phase === 'done', mine = k.setBy?.kind === 'person', refused = refusedLow(k.low)
  return (
    <>
      <DetailModal open onClose={onClose} nav={{ ids: all.map((x) => x.key), current: k.key, onGo: setAt, noun: 'keyword' }} title={keywordWords(k.name)} subtitle={<AdsLink className="am-link" href={hrefOf(k)}>{k.campaign.name}</AdsLink>} meta={<><Tag>{matchOf(k)}</Tag><Tag tone={k.setBy?.kind === 'nobody' ? 'warning' : mine ? 'neutral' : 'info'}>{setterWords(k.setBy)}</Tag></>}
        activeTab={tab} onTabChange={setTab} tabs={[{ id: 'bid', label: 'Bid' }, { id: 'searches', label: 'Searches', count: searches.data?.page.lines }, { id: 'history', label: 'History' }]}
        footer={tab !== 'bid' ? undefined : done ? <DoneFoot flow={flow} onClose={onClose} test={isTest(k)} /> : <>{!eb && <Go room="Let Nexus set it again…" heldReason={held} onClick={() => onOpen({ kind: 'mode', to: mine ? 'AUTO' : 'MANUAL', lines: [k] })}><Lock size={13} aria-hidden /> {mine ? 'Let Nexus set it again…' : 'Only I set it…'}</Go>}<Go room="Pause the keyword…" heldReason={held} onClick={() => onOpen(k.keptOff ? { kind: 'kept', line: k } : { kind: 'run', to: k.status === 'paused' ? 'on' : 'pause', lines: [k] })}>{k.status === 'paused' ? 'Turn it on…' : 'Pause the keyword…'}</Go><span className="am-grow" /><Go variant="primary" busy={flow.phase === 'sending'} heldReason={bidHeld ?? (!cents ? 'Type a bid first' : low ? low : step ? null : plan?.state === 'out' ? plan.why : 'The bid is the same as now')} onClick={() => step && flow.start([step])}>Save bid {cents ? money(cents, k.currency) : ''}</Go></>}>
        {tab === 'bid' && <div className="am-col am-gap">
          {done && <Results outcomes={flow.outcomes} noun="Keyword" />}
          {refused && k.bid?.lowNowCents != null ? <Banner tone="warning" title={`Amazon refuses the old bid of ${money(k.bid.bidCents, k.currency)}`}>{refusedSays(refused, k.kind)}.</Banner> : k.bid?.lowNowCents != null && <Banner tone="info" title={isGoingBack(k.low) ? `The old bid of ${money(k.bid.bidCents, k.currency)} is coming back now.` : `The bid is very low now (${money(k.bid.lowNowCents, k.currency)}). ${money(k.bid.bidCents, k.currency)} comes back.`}>{k.low && !isGoingBack(k.low) ? `${k.low.by.kind === 'nobody' ? 'Since' : `By ${k.low.by.name ?? SETTER_WORDS[k.low.by.kind]}, since`} ${whenWords(k.low.since)}. ` : ''}A new bid you type now waits, and comes when the stop ends.</Banner>}
          {k.bid?.waits && <Banner tone="info" title="A stop is on">A new bid you type now waits, and comes when the stop ends.</Banner>}
          {k.keptOff && <Banner tone="info" title="You keep this word off">Since {whenWords(k.keptOff.since)}{k.keptOff.until ? `, until ${whenWords(k.keptOff.until)}` : ', until you turn it on again'}. No rule and no plan does it.</Banner>}
          {bidHeld && <Banner tone="info" title="Its bid cannot be changed from here">{bidHeld}</Banner>}
          <Numbers l={k} over={k.targetAcosPct} />
          {!done && <div className="am-setbox"><Field label="Bid"><span className="am-w136"><Input size="sm" prefix={currencySymbol(k.currency)} inputMode="decimal" value={text} disabled={!!bidHeld} onChange={(e) => setText(e.target.value)} aria-label="Bid" /></span></Field>{idea != null && <Button size="sm" heldReason={bidHeld} onClick={() => setText((idea / 100).toFixed(2))}>Amazon’s idea {money(idea, k.currency)}</Button>}<span className="am-sub">{!k.setBy || k.setBy.kind === 'nobody' ? <>Nobody sets it now.</> : <>Now set by <b>{setterWords(k.setBy)}</b>{k.setBy.name && k.setBy.kind !== 'engine' ? ` (${k.setBy.name})` : ''}.</>} {isTest(k) ? 'Test mode: a new bid stays in Nexus.' : bidWaits(k.bid, k.low) ? 'A new bid waits for the end of the stop.' : goesSays([{ to: 'shop', line: k }])}</span></div>}
          {!done && low && <p className="am-check bad"><Info size={14} aria-hidden /><span>{low}</span></p>}
          {!done && step?.past && <p className="am-check warn"><Info size={14} aria-hidden /><span>{step.past}. It is your own limit: you are asked before it is sent.</span></p>}
        </div>}
        {tab === 'searches' && (searches.error ? <NotRead what="The searches" why={searches.error} again={searches.again} /> : !searches.data ? <Reading rows={4} label="the searches" /> : <div className="am-col am-gap"><p className="am-sub">What buyers typed in the ad group “{k.group.name}”. The shop does not say which keyword brought each one.</p>{searches.data.lines.length ? <SummaryTable label="Searches" density="roomy" stackOnPhone columns={['What buyers typed', 'Clicks', 'Spend', 'Orders', 'ACoS', '']} align={[undefined, 'right', 'right', 'right', 'right', 'right']} rows={searches.data.lines.map((r) => ({ id: r.key, cells: [<b key="q">{r.name}</b>, count(r.numbers.clicks), money(r.numbers.spendCents, r.currency), count(r.numbers.orders), acosWords(r.numbers.acos), r.state === 'new' && !eb && !held ? <span key="a" className="am-row am-tight am-right"><Button size="xs" onClick={() => onOpen({ kind: 'keyword', lines: [r] })}>Keyword</Button><Button size="xs" onClick={() => onOpen({ kind: 'block', lines: [r] })}>Block</Button></span> : <span key="a" className="am-muted">{r.state === 'keyword' ? 'Is a keyword' : r.state === 'blocked' ? 'Blocked' : '–'}</span>] }))} /> : <p className="am-sub">Nobody came in by a search in these days.</p>}</div>)}
        {tab === 'history' && <History key={k.id} id={k.id} currency={k.currency} onChanged={onChanged} />}
      </DetailModal>
      <PastLimits flow={flow} />
    </>
  )
}

export function AdWindow({ line, all, onClose, onOpen }: WindowProps & { line: AdsManagerAdLine; all: AdsManagerAdLine[] }) {
  const [at, setAt] = useState(line.key), a = all.find((x) => x.key === at) ?? line, on = a.status === 'on' || a.status === 'sleeping', held = shopHeldWhy(a)
  const also = useOnce<{ lines: AdsManagerAdLine[] }>(a.product ? `/advertising/manager/lines?${new URLSearchParams({ level: 'ads', product: a.product.familyId, q: a.sku ?? a.product.sku, size: '25' })}` : null)
  const rows = (also.data?.lines ?? []).filter((x) => x.key !== a.key && x.product?.id === a.product?.id)
  return (
    <DetailModal open onClose={onClose} nav={{ ids: all.map((x) => x.key), current: a.key, onGo: setAt, noun: 'ad' }} title={a.product?.name ?? a.name} subtitle={[a.sku, a.shopItem].filter(Boolean).join(' · ')} meta={<><Tag tone={on ? 'positive' : 'warning'}>{on ? 'On' : 'Off'}</Tag>{a.listing && <Tag>{a.listing.label}</Tag>}</>}
      actions={<>{a.product && <Button size="sm" onClick={() => window.open(workspaceHref(browserWorkspaceId(), `/products/${a.product!.familyId}/edit`), '_blank', 'noopener')}><Package size={13} aria-hidden /> Open the product</Button>}<Button size="sm" heldReason={held} onClick={() => onOpen({ kind: 'run', to: on ? 'pause' : 'on', lines: [a] })}>{on ? 'Pause…' : 'Turn on…'}</Button></>}>
      <div className="am-col am-gap">
        <Numbers l={a} over={a.losesOverPct} />
        {a.made && a.made !== 'read' && <p className="am-sub">These numbers are shared out: {a.made === 'equal_parts' ? 'the shop gives only the number of the campaign, so it is cut in equal parts.' : 'the number of the campaign, by the parts of the shop’s product report.'}</p>}
        <SummaryTable label="Where it stands" density="roomy" columns={['', '']} widths={['34%', '66%']} align={[undefined, 'left']} rows={[{ id: 'c', cells: ['Campaign', <AdsLink key="c" className="am-link" href={hrefOf(a)}>{a.campaign.name}</AdsLink>] }, { id: 's', cells: ['Pieces to sell', a.stock == null ? 'Nexus does not know this product' : a.stock || 'None'] }, { id: 'l', cells: ['Loses money when the ads cost over', a.losesOverPct === undefined ? NEEDS_LEAVES : a.losesOverPct == null ? 'Its product cost is not known' : `${percent(a.losesOverPct, 0)} of a sale${secondWords(limitsFrom(a.losesOverPct, a.losesOverTax)!) ? `, ${secondWords(limitsFrom(a.losesOverPct, a.losesOverTax)!)}` : ''}`] }]} />
        <div><h4 className="am-h">Also in</h4>{!a.product ? <p className="am-sub">Nexus does not know this product.</p> : also.error ? <NotRead what="Its other campaigns" why={also.error} again={also.again} /> : !also.data ? <Reading rows={2} label="its other campaigns" /> : rows.length ? <SummaryTable label="Also in" density="roomy" stackOnPhone columns={['Runs in', 'Spend', 'Sales', 'ACoS', 'On']} align={[undefined, 'right', 'right', 'right', undefined]} rows={rows.map((x) => ({ id: x.key, cells: [<AdsLink key="n" className="am-link" href={hrefOf(x)}>{x.campaign.name}</AdsLink>, money(x.numbers.spendCents, x.currency), money(x.numbers.salesCents, x.currency), percent(x.numbers.acos), x.status === 'on' ? 'On' : 'Off'] }))} /> : <p className="am-sub">In no other campaign.</p>}</div>
      </div>
    </DetailModal>
  )
}
