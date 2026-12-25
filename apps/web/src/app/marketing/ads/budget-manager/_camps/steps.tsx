'use client'

/**
 * "Look and save" for campaigns: the lines before the click, then one press through the change engine of the Ad Manager, its
 * answer line by line, "Stop" for the time it waits, "Take back" after. A budget past one's own limits goes only with a tick.
 */
import { useState } from 'react'
import { Checkbox } from '@/design-system/primitives'
import type { Metric } from '@/design-system/components'
import type { Step } from '../../campaigns/_manager/changes'
import { sendSteps, stopWaiting, takeBack, wrote, type Outcome } from '../../campaigns/_manager/send'
import { emitAdsChange } from '../../rules-automation/_shared/adsBus'
import { many } from '../../_parts/money/format'
import { Review, type Results } from '../../_parts/money/Review'
import { waitWords, secondsLeft, type Queued } from '../../_parts/stopTime'
import { reviewSteps } from '../_model/camps'

const shopOf = (s: Step) => (s.line.channel === 'EBAY' ? 'eBay' : 'Amazon')
/** What the answer says of one line. */
export function outcomeSaid(o: Outcome, now = Date.now()): { ok: boolean; words: string; verb?: string } {
  switch (o.state) {
    case 'on_its_way': return { ok: true, words: o.stopAt && o.stopAt > now ? `Goes in ${waitWords(secondsLeft(o.stopAt, now))}` : o.why ?? `On its way to ${shopOf(o.step)}` }
    case 'saved': case 'nothing': return { ok: true, words: o.why ?? (o.step.to === 'nexus' ? 'Saved in Nexus' : 'Saved') }
    case 'back': return { ok: true, words: 'As before', verb: 'taken back' }
    case 'stopped': return { ok: true, words: 'Stopped: nothing changed', verb: 'stopped' }
    case 'waits': return { ok: false, words: `Not sent: ${o.why ?? 'it goes past a limit you set'}. Tick “Send it anyway” to send it` }
    case 'not_sent': return { ok: false, words: 'Not sent: it goes past a limit you set' }
    default: return { ok: false, words: o.why ?? 'Nexus did not answer. Look at the change log before you send it again' }
  }
}
const resultsOf = (o: readonly Outcome[]): Results => Object.fromEntries(o.map((x) => [x.step.id, outcomeSaid(x)]))
export const queuedOf = (o: readonly Outcome[]): Queued[] => o.flatMap((x) => (x.state === 'on_its_way' && x.queueId && x.stopAt ? [{ queueId: x.queueId, stopAt: x.stopAt, ...(x.pressId ? { pressId: x.pressId } : {}) }] : []))
/** Which pages have to read again. */
export function tellSteps(steps: readonly Step[]) {
  const kinds = new Set(steps.map((s) => s.kind))
  if (kinds.has('budget')) emitAdsChange('ads.budget.changed')
  if (kinds.has('limits') || kinds.has('may') || kinds.has('acos')) emitAdsChange('ads.guardrail.changed')
  if (kinds.has('places')) emitAdsChange('ads.placement.changed')
  if (kinds.has('bid') || kinds.has('onoff')) emitAdsChange('ads.bid.changed')
  if (kinds.has('run')) emitAdsChange('ads.keyword.changed')
}

export function StepsReview({ steps, title, metrics, onSent, onClose }: { steps: readonly Step[]; title?: string; metrics?: Metric[]; onSent: (sent: Outcome[]) => void; onClose: () => void }) {
  // What stands in the window is what goes: the page may read again under it.
  const [fixed] = useState(steps), [any, setAny] = useState(false), [out, setOut] = useState<Outcome[]>([])
  const past = fixed.filter((s) => s.past), shop = [...new Set(fixed.filter((s) => s.to === 'shop').map(shopOf))], nexus = fixed.some((s) => s.to === 'nexus'), go = past.length && !any ? fixed.filter((s) => !s.past) : fixed
  const told = (o: Outcome[]) => { setOut(o); tellSteps(fixed); onSent(o) }
  return <Review size={'xl ads-m-top' as 'xl'} title={title ?? `Look at ${many(fixed.length, 'change')}`} saveLabel={`Save ${go.length || fixed.length}`} metrics={metrics} changes={reviewSteps(fixed)}
    summary={[shop.length ? `Budgets go to ${shop.join(' and ')}${shop.includes('Amazon') ? `. They wait ${waitWords()} first, so you can stop them` : ' at once'}.` : '', nexus ? `${shop.length ? 'The rest stays' : 'It stays'} in Nexus.` : '', shop.length ? 'You can take a budget back for 7 days.' : ''].filter(Boolean).join(' ')}
    warnings={past.length ? [<Checkbox key="a" checked={any} onChange={(e) => setAny(e.target.checked)} label={`${past.length === 1 ? '1 budget goes' : `${past.length} budgets go`} past a limit you set yourself. Send ${past.length === 1 ? 'it' : 'them'} anyway`} />] : undefined}
    problems={go.length ? undefined : ['Every change goes past a limit you set yourself: tick “Send it anyway”, or change the number']}
    send={async () => { const o = await sendSteps(go, { over: any }), left = fixed.filter((s) => !go.includes(s)).map((step): Outcome => ({ step, state: 'not_sent' })); told([...o, ...left]); return resultsOf([...o, ...left]) }}
    queued={queuedOf(out)} back={async (_went, stop) => { const o = stop ? await stopWaiting(out) : await takeBack(out); told(o); return resultsOf(o.filter((x) => wrote(x) || x.state === 'stopped')) }} onClose={onClose} />
}
