'use client'

/**
 * One alert in the plan of the day: the sentence, what it costs and the button of the page Alerts & health. A repair that can wait goes
 * from here with its Stop, and then its way back; one that goes at once shows its lines first.
 */
import { Check, Undo2 } from 'lucide-react'
import type { AdsTodayAlert } from '@nexus/shared/ads-today'
import { Button } from '@/design-system/primitives'
import { AdsLink } from '../_frame'
import { useStopClock } from '../_parts/stopChange'
import { atOnce, blockHref, moneyOf, repairWords, textOf, titleOf, writes } from '../health/alert'
import { stepsOf } from '../health/repair'
import { ALERT_ICON, markOf, type Mark } from '../health/mark'
import { Go } from '../campaigns/_manager/parts'
import { canStop, canTakeBack } from '../campaigns/_manager/send'
import { outcomeWords, PastLimits, stopLine, useFlow } from '../campaigns/_manager/windows/flow'

/** Its lines are shown before anything goes: nothing could stop it, or it is a choice of the person. */
export const looksFirst = (a: AdsTodayAlert): boolean => { const c = a.choices.find(writes); return !c || atOnce(a, c) || c.repair === 'month_more' || a.trouble === 'month_budget' }
export function PlanAlert({ a, held, test, onOpen, onMark }: { a: AdsTodayAlert; held: string | null; test: boolean; onOpen: (pick: string | null) => void; onMark: Mark }) {
  const c = a.choices.find(writes) ?? null, flow = useFlow((o) => { const m = markOf(o); if (m && c) void onMark(m, [a], null, m === 'fixed' ? repairWords(a, c).label : undefined) }, test), { outcomes: o, phase } = flow
  const now = useStopClock(o.flatMap((x) => (x.stopAt ? [{ stopAt: x.stopAt }] : []))), done = phase === 'done', good = (done && markOf(o) === 'fixed') || (phase === 'look' && a.mark?.state === 'fixed'), stop = done && o.some((x) => canStop(x, now)), back = done && !stop && o.some(canTakeBack), bad = done ? o.find((x) => x.state === 'refused' || x.state === 'failed') : undefined
  const I = ALERT_ICON[a.trouble], m = moneyOf(a), blocks = a.choices.some((x) => x.repair === 'block')
  return (
    <li className="ads-o-sentence"><span className="ads-t-tone" data-tone={good ? 'success' : a.serious ? 'danger' : 'warning'}>{good ? <Check size={16} aria-hidden /> : <I size={16} aria-hidden />}</span>
      <span className="say"><b>{titleOf(a)}</b><span role="status">{done ? <>{outcomeWords(o)}. {test ? 'Test mode: nothing went to the shop.' : stopLine(o, now)}{bad?.why ? ` ${bad.why}` : ''}{flow.no && <b className="ads-t-bad"> {flow.no}</b>}</> : good ? 'Repaired. It stays away for 3 days, until the numbers can show it.' : textOf(a)}</span></span>
      {a.moneyCents == null ? <span /> : <span className="ads-t-money"><b>{m.sum}</b><em>{m.under}</em></span>}
      <span className="acts">{done || phase === 'sending' ? <>
        {(stop || flow.open) && <Go size="sm" busy={flow.busy} onClick={flow.stop}><Undo2 size={13} aria-hidden /> Stop</Go>}{back && <Go size="sm" busy={flow.busy} onClick={flow.back}><Undo2 size={13} aria-hidden /> Take back</Go>}{done && !good && <Button size="sm" onClick={flow.look}>Try again…</Button>}</>
        : good ? <Button size="sm" asChild><AdsLink href="/marketing/ads/changelog">Change log</AdsLink></Button> : <>
          {c ? <Button size="sm" variant="tonal" heldReason={held} onClick={() => (looksFirst(a) ? onOpen(c.repair) : flow.start(stepsOf(a, c)))}>{repairWords(a, c).label}{looksFirst(a) ? '…' : ''}</Button> : blocks ? <Button size="sm" variant="tonal" asChild><AdsLink href={blockHref(a)}>Block searches…</AdsLink></Button> : null}
          <Button size="sm" onClick={() => onOpen(null)}>Look</Button></>}</span>
      <PastLimits flow={flow} />
    </li>
  )
}
