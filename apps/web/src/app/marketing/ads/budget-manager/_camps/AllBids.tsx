'use client'

/** All bids of some campaigns, plus or minus: their ad groups and keywords are read when the window opens, and one press changes all of them. */
import { useEffect, useState } from 'react'
import type { AdsManagerGroupLine, AdsManagerKeywordLine } from '@nexus/shared/ads-manager'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { PercentStepper } from '../../_parts/PercentStepper'
import '../../campaigns/_manager/manager.css'
import { isTest, type Step } from '../../campaigns/_manager/changes'
import { Go } from '../../campaigns/_manager/parts'
import { getJson } from '../../campaigns/_manager/read'
import type { Outcome } from '../../campaigns/_manager/send'
import { bidOf, bidPlan, nextBid } from '../../campaigns/_manager/small'
import { NEEDS_MONEY } from '../../_shared/whole'
import { DoneFoot, Leave, LeftOut, OnTheWay, outcomeWords, PastLimits, Results, useFlow } from '../../campaigns/_manager/windows/flow'
import { Table } from '../../_parts/money/Fit'
import { euro, many } from '../../_parts/money/format'
import { NotRead, ReadingLines } from '../../_parts/states'
import { waitWords } from '../../_parts/stopTime'
import { tellSteps } from './steps'
import { BoxesOf, useBoxes } from '../../_parts/boxes'

type BidLine = AdsManagerGroupLine | AdsManagerKeywordLine
/** Every ad group and keyword of these campaigns that is not archived. */
export async function belowOf(ids: readonly string[], signal?: AbortSignal): Promise<{ groups: AdsManagerGroupLine[]; keywords: AdsManagerKeywordLine[] }> {
  const read = async <L,>(level: 'groups' | 'keywords') => {
    const out: L[] = []
    for (let page = 1, pages = 1; page <= pages && page <= 10; page++) { const a = await getJson<{ lines: L[]; page: { pages: number } }>(`/advertising/manager/lines?${new URLSearchParams({ level, campaign: ids.join(','), size: '200', page: String(page), sort: 'spend', status: 'on,sleeping,paused' })}`, signal); out.push(...a.lines); pages = a.page.pages }
    return out
  }
  const [groups, keywords] = await Promise.all([read<AdsManagerGroupLine>('groups'), read<AdsManagerKeywordLine>('keywords')])
  return { groups, keywords }
}
const middle = (xs: readonly number[]): number | null => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)]! : null }
export function AllBids({ ids, groups, name, onChanged, onKeep, onClose }: { ids: readonly string[]; /** Only these ad groups of them, with their keywords. */ groups?: readonly string[]; /** "3 campaigns", or the name of the one. */ name: string; onChanged: (o: readonly Outcome[]) => void; /** The page keeps them, and nothing is sent. */ onKeep?: (steps: readonly Step[]) => void; onClose: () => void }) {
  const boxes = useBoxes(), [lines, setLines] = useState<BidLine[] | null>(null), [error, setError] = useState<string | null>(null), [round, setRound] = useState(0), [v, setV] = useState(-10), key = ids.join(','), only = groups?.join(',') ?? ''
  const flow = useFlow((o) => { tellSteps(o.map((x) => x.step)); onChanged(o) }), done = flow.phase === 'done'
  useEffect(() => {
    const stop = new AbortController(); setError(null)
    // A keyword without a bid of its own has the start bid of its ad group: both are changed, each one once.
    const some = only ? new Set(only.split(',')) : null
    belowOf(key.split(','), stop.signal).then((b) => setLines([...b.groups.filter((g) => !some || some.has(g.id)), ...b.keywords.filter((k) => !some || some.has(k.group.id))].filter((l) => !!bidOf(l)))).catch((e: unknown) => { if (!stop.signal.aborted) setError(e instanceof Error ? e.message : String(e)) })
    return () => stop.abort()
  }, [key, only, round])
  const plans = (lines ?? []).map((l) => ({ l, p: bidPlan(l, nextBid(bidOf(l)!.bidCents ?? 0, v < 0 ? 'down' : 'up', Math.abs(v), l.currency)) })), steps = v === 0 ? [] : plans.flatMap(({ p }): Step[] => (p.state === 'change' ? [p.step] : [])), out = plans.flatMap(({ l, p }) => (p.state === 'out' ? [{ name: l.name, why: p.why }] : []))
  const camps = [...new Map((lines ?? []).map((l) => [l.campaign.id, l.campaign.name])).entries()], of = (id: string) => (lines ?? []).filter((l) => l.campaign.id === id), test = (lines ?? []).some(isTest), low = (lines ?? []).filter((l) => bidOf(l)?.lowNowCents != null).length
  const held = !lines ? 'Reading the bids' : boxes.why ? boxes.why : v === 0 ? 'Pick how much first' : steps.length ? null : out.length && out.every((x) => x.why === NEEDS_MONEY) ? NEEDS_MONEY : 'Nothing here can change'
  return <BoxesOf boxes={boxes}>
    <Modal className="am-win" open onClose={onClose} size="lg" title={done ? outcomeWords(flow.outcomes) : `All bids of ${name}, plus or minus`} subtitle={done ? undefined : 'Ad groups and keywords. The budgets stay as they are.'}
      footer={done ? <DoneFoot flow={flow} onClose={onClose} test={test} /> : <><span className="ads-sub">They wait {waitWords()} first. Take back works for 24 hours.</span><OnTheWay flow={flow} all={steps.length} /><span className="ads-grow" /><Leave flow={flow} onClose={onClose} />{onKeep && <Button heldReason={held} onClick={() => onKeep(steps)}>Keep, send later</Button>}<Go variant="primary" room={`Change ${lines?.length ?? 9999} bids`} busy={flow.phase === 'sending'} heldReason={held} onClick={() => flow.start(steps)}>Change {many(steps.length, 'bid')}</Go></>}>
      {done ? <Results outcomes={flow.outcomes} noun="Bid of" /> : error ? <NotRead what="The bids" onRetry={() => setRound((n) => n + 1)}>They are as before.</NotRead> : !lines ? <ReadingLines rows={5} label="the bids" /> : !lines.length ? <p className="ads-sub">Nothing here has a bid of its own.</p> : <div className="ads-col ads-gap">
        <div className="ads-row"><span>Change every bid by</span><PercentStepper size="sm" value={v} min={-95} max={300} step={5} suffix="%" aria-label="Percent" onChange={setV} /><span className="ads-sub">Never under the lowest bid of the shop</span></div>
        {low > 0 && <p className="ads-sub">{many(low, 'bid')} {low === 1 ? 'is' : 'are'} held very low now. You change the normal bid: it comes when the stop ends.</p>}
        {out.length > 0 && <LeftOut out={out} all={out.length === lines.length} />}
        <Table label="After" density="roomy" stackOnPhone columns={['Campaign', 'Bids', 'Middle bid now', 'After']} widths={['49%', '13%', '19%', '19%']} align={[undefined, 'right', 'right', 'right']} rows={camps.slice(0, 60).map(([id, campaign]) => { const ls = of(id), own = ls.flatMap((l) => bidOf(l)!.bidCents ?? []), now = own.length === ls.length ? middle(own) : null, cur = ls[0]!.currency; return { id, cells: [campaign, ls.length, euro(now, cur), <b key="b">{now == null || v === 0 ? euro(now, cur) : euro(nextBid(now, v < 0 ? 'down' : 'up', Math.abs(v), cur), cur)}</b>] } })} />
      </div>}
    </Modal>
    <PastLimits flow={flow} />
  </BoxesOf>
}
/** What the windows of the Ad Manager also take, and this page does not use. */
export const WINDOW_REST = { query: {}, days: null, testMode: false, view: {} as never, answer: null, compare: null, onOpen: () => {}, onView: () => {} }
