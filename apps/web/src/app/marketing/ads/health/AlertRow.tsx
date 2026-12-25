'use client'

/** One alert: a sentence, what it costs, its 14 days, and the buttons. A repair that can wait goes from here, with its Stop; one that goes at once shows its lines first. */
import { ArrowUpRight, Check, CalendarClock, CircleAlert, CircleOff, Ellipsis, Eye, HandCoins, MousePointerClick, PackageX, SlidersHorizontal, Store, TrendingDown, TrendingUp, Undo2, VolumeX, type LucideIcon } from 'lucide-react'
import type { AdsTodayAlert, AdsTodayTrouble } from '@nexus/shared/ads-today'
import { Menu, Sparkline } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import { AdsLink, ChannelMark } from '../_frame'
import { Go } from '../campaigns/_manager/parts'
import { canStop, canTakeBack } from '../campaigns/_manager/send'
import { outcomeWords, PastLimits, stopLine, useFlow } from '../campaigns/_manager/windows/flow'
import { useStopClock } from '../_parts/stopChange'
import { inBusiness } from '../_shared/inBusiness'
import { atOnce, blockHref, moneyOf, pageOf, repairWords, sinceOf, textOf, titleOf, TROUBLE, whereOf, whyHref, writes } from './alert'
import { stepsOf } from './repair'
import { chartFormat, chartWords, markOf, type Mark } from './windows'

const ICON: Readonly<Record<AdsTodayTrouble, LucideIcon>> = {
  no_sale: MousePointerClick, too_expensive: CircleAlert, spend_jump: TrendingUp, sales_drop: TrendingDown, month_budget: HandCoins, out_of_budget: CalendarClock, sold_out: PackageX, buy_box: Store, old_stock: PackageX, still_low: TrendingDown,
  ebay_over_limit: TrendingUp, ebay_over_earn: CircleAlert, ebay_fees_jump: TrendingUp, ebay_clicks_fell: MousePointerClick, ebay_ended: CircleOff, changed_there: Store, not_compared: CircleAlert,
}

export function AlertRow({ a, days, held, test, onOpen, onMark, onLimits }: { a: AdsTodayAlert; days: number; held: string | null; test: boolean; onOpen: (pick: string | null) => void; onMark: Mark; onLimits: () => void }) {
  const flow = useFlow((o) => { const m = markOf(o); if (m) void onMark(m, [a], null, m === 'fixed' ? repairWords(a, a.choices.find((c) => o[0]?.step.id.startsWith(`${a.id}:${c.repair}:`)) ?? a.choices[0]!).label : undefined) }, test)
  const { outcomes: o, phase } = flow, now = useStopClock(o.flatMap((x) => (x.stopAt ? [{ stopAt: x.stopAt }] : []))), done = phase === 'done', good = done && markOf(o) === 'fixed', stop = done && o.some((x) => canStop(x, now)), back = done && !stop && o.some(canTakeBack), bad = done ? o.filter((x) => x.state === 'refused' || x.state === 'failed') : []
  const I = ICON[a.trouble], m = moneyOf(a), title = titleOf(a), seen = a.mark?.state === 'seen', told = phase === 'look' && a.mark && !seen ? a.mark.state : null
  return (
    <article className="ads-t-alert" data-done={good || told === 'fixed' || undefined}>
      <span className="ads-t-tone" data-tone={good || told === 'fixed' ? 'success' : a.serious ? 'danger' : 'warning'}>{good || told === 'fixed' ? <Check size={17} aria-hidden /> : <I size={17} aria-hidden />}</span>
      <div className="b">
        <div className="top">
          <h3><Button variant="link" inline wrap onClick={() => onOpen(null)}>{title}</Button></h3>
          <p>{done ? <><b>{outcomeWords(o)}.</b> {test ? 'Test mode: nothing went to the shop.' : stopLine(o, now)}{bad.length > 0 && ` ${bad[0]!.why ?? ''}`}</> : told === 'fixed' ? 'Repaired. It stays away for 3 days, until the numbers can show it.' : told ? 'On quiet now. You find it under “Quiet”.' : textOf(a)}</p>
          <div className="meta"><Tag tone={a.serious ? 'danger' : 'warning'}>{a.serious ? 'Serious' : 'To look at'}</Tag><span>{TROUBLE[a.trouble]}</span><span className="ads-row tight"><ChannelMark channel={a.channel} size={14} />{whereOf(a)}</span><span>{sinceOf(a, days)}</span>{seen && <span>Seen by {a.mark!.by ?? 'somebody'}</span>}</div>
        </div>
        <div className="fix">
          {done || phase === 'sending' ? <>
            {(stop || flow.open) && <Go size="sm" busy={flow.busy} onClick={flow.stop}><Undo2 size={13} aria-hidden /> Stop</Go>}{back && <Go size="sm" busy={flow.busy} onClick={flow.back}><Undo2 size={13} aria-hidden /> Take back</Go>}
            {done && !good && <Button size="sm" onClick={flow.look}>Back to its buttons</Button>}
          </> : told ? told === 'quiet' && <Button size="sm" heldReason={held} onClick={() => void onMark('open', [a])}><Undo2 size={13} aria-hidden /> Undo</Button> : <>
            {a.choices.filter(writes).slice(0, 2).map((c, i) => { const once = atOnce(a, c) || c.repair === 'month_more' || a.trouble === 'month_budget'; return <Button key={c.repair} size="sm" variant={i === 0 ? 'tonal' : 'secondary'} heldReason={held} title={once ? 'You see its lines first' : 'You can stop it for 20 seconds'} onClick={() => (once ? onOpen(c.repair) : flow.start(stepsOf(a, c)))}>{repairWords(a, c).label}{once ? '…' : ''}</Button> })}
            {a.choices.some((c) => c.repair === 'block') && <Button size="sm" asChild><AdsLink href={blockHref(a)}>Block searches…</AdsLink></Button>}
            {(a.trouble === 'sales_drop' || a.trouble === 'spend_jump') && <Button size="sm" asChild><AdsLink href={whyHref(a)}>Why did it change?</AdsLink></Button>}
          </>}
          <Button size="sm" variant="link" onClick={() => onOpen(null)}>Look and choose…</Button>
        </div>
      </div>
      <div className="sp">{a.chart && a.chart.values.some((v) => v != null) && <><Sparkline values={a.chart.values} label={chartWords(a)} shape="line" fluid height={40} format={chartFormat(a)} /><em>{chartWords(a)}, {a.chart.days.length} days</em></>}</div>
      <div className="ads-t-money"><b>{m.sum}</b><em>{m.under}</em>
        <Menu align="right" triggerProps={{ className: 'nds-btn sm icon', 'aria-label': `More for: ${title}` }} label={<Ellipsis size={14} aria-hidden />} items={[
          ...(held ? [] : [seen ? { id: 's', label: 'Not seen yet', icon: <Eye size={14} aria-hidden />, onSelect: () => void onMark('open', [a]) } : { id: 's', label: 'I have seen it', icon: <Eye size={14} aria-hidden />, onSelect: () => void onMark('seen', [a]) }, { id: '7', label: 'Quiet for 7 days', icon: <VolumeX size={14} aria-hidden />, onSelect: () => void onMark('quiet', [a], 7) }, { id: 'x', label: 'Quiet for good', icon: <VolumeX size={14} aria-hidden />, onSelect: () => void onMark('quiet', [a], null) }, { id: 'l', separator: true }]),
          { id: 'c', label: 'Change this limit…', icon: <SlidersHorizontal size={14} aria-hidden />, onSelect: onLimits }, { id: 'o', label: 'Open the page', icon: <ArrowUpRight size={14} aria-hidden />, href: inBusiness(pageOf(a)) },
        ]} />
      </div>
      <PastLimits flow={flow} />
    </article>
  )
}
