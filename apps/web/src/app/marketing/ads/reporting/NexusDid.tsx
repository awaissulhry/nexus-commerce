'use client'

/** Reporting › Business › What Nexus did for you: the last week that is counted, as in the Monday letter. */
import type { AdsTodayHelp, AdsTodayWeek } from '@nexus/shared/ads-today'
import { Tiles } from '../_parts/money/Tiles'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { AdsLink } from '../_frame'
import { SetRow } from '../_insight/parts'
import { Card } from '../_parts/Card'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { listOf, plural } from '../_today/values'
import { weekWords } from '../changelog/log'
import { count, money, percent, whenCap } from '../campaigns/_manager/format'
import { useRead } from '../campaigns/_manager/read'
import { plainWords } from '../_shared/serverWords'

interface Rule { ruleId: string; name: string; level: string; acted: number; proposed: number }
interface Week {
  judge: Record<AdsTodayHelp, number>
  digest: { totals: { acted: number; denied: number; applied: number; failed: number }; rules: Rule[]; effect: { budgetDeltaCents: number; budgetMoves: number }; proposals: { pending: number }; graduation: { readyNames: string[]; unseenNames: string[] } | null; breaker: { tripsThisWeek: Array<{ at: string; reason: string }> }; coverage: { share: number | null; deltaPct: number | null; measured: boolean } | null; delivery: { failedWrites: number | null } }
}
const names = (xs: readonly string[], most = 3) => `${listOf(xs.slice(0, most).map((x) => `“${x}”`))}${xs.length > most ? ` and ${xs.length - most} more` : ''}`
const AUTOMATION = '/marketing/ads/rules-automation'

export function NexusDid({ amazon }: { amazon: boolean }) {
  const list = useRead<{ weeks: AdsTodayWeek[] }>('/advertising/today/weeks'), at = list.data?.weeks[0] ?? null, read = useRead<Week>(at ? `/advertising/today/week?monday=${at.monday}` : null, { strict: true }), d = read.data?.digest ?? null, judge = read.data?.judge, error = list.error ?? read.error
  const head = { title: 'What Nexus did for you', sub: at ? `The week of ${weekWords(at.monday, at.sunday)}, all channels together.` : 'The last week that is counted.', right: <div className="ads-row tight"><Button size="sm" asChild><AdsLink href="/marketing/ads/changelog?view=weeks">Monday letter</AdsLink></Button><Button size="sm" asChild><AdsLink href="/marketing/ads/changelog">All changes</AdsLink></Button></div> }
  if (error && !d) return <Card {...head}><NotRead what="What Nexus did" onRetry={() => { list.again(); read.again() }}>{error}</NotRead></Card>
  if (list.data && !at) return <Card {...head}><p className="ads-sub">No week is counted yet.</p></Card>
  if (!d || !judge) return <Card {...head}><Skeleton height={240} /></Card>
  const share = d.coverage?.measured && d.coverage.share != null ? (d.coverage.share <= 1 ? d.coverage.share * 100 : d.coverage.share) : null, busy = [...d.rules].sort((a, b) => b.acted + b.proposed - (a.acted + a.proposed)).filter((r) => r.acted + r.proposed > 0).slice(0, 5), trips = d.breaker.tripsThisWeek, ready = d.graduation?.readyNames ?? [], never = d.graduation?.unseenNames ?? [], judged = judge.better + judge.same + judge.worse
  return (
    <Card {...head}>
      <Tiles size="sm" linkAs={AdsLink} metrics={[
        { label: 'Done alone', value: count(d.totals.acted), hint: 'looks that changed something' }, { label: 'You decided', value: count(d.totals.applied + d.totals.denied), hint: `${count(d.totals.applied)} yes, ${count(d.totals.denied)} no` },
        { label: 'Budget moved', value: `${d.effect.budgetDeltaCents > 0 ? '+' : d.effect.budgetDeltaCents < 0 ? '−' : ''}${money(Math.abs(d.effect.budgetDeltaCents), 'EUR', true)}`, hint: `a day, in ${plural(d.effect.budgetMoves, 'change')}` }, { label: 'Waits for you', value: count(d.proposals.pending), hint: 'now', href: '/marketing/ads/suggestions' },
        ...(amazon ? [{ label: 'Your part of searches', value: percent(share, 1), hint: d.coverage?.deltaPct != null && share !== null ? `${d.coverage.deltaPct > 0 ? '+' : d.coverage.deltaPct < 0 ? '−' : ''}${Math.abs(d.coverage.deltaPct).toFixed(1)}% to the week before` : 'Amazon did not send it' }] : []),
        { label: 'Did not arrive', value: d.delivery.failedWrites === null ? '–' : count(d.delivery.failedWrites), hint: d.delivery.failedWrites === null ? 'could not be read' : d.delivery.failedWrites ? 'see Alerts & health' : 'all arrived', ...(d.delivery.failedWrites ? { href: '/marketing/ads/health' } : {}) },
      ]} />
      <div className="ads-i-split">
        {busy.length ? <Table narrow label="Busiest this week" columns={['Busiest this week', 'Did alone', 'Asked you', '']} widths={['50%', '16%', '18%', '16%']} align={[undefined, 'right', 'right', 'right']} rows={busy.map((r) => ({ id: r.ruleId, cells: [<b key="n" className="ads-i-long">{r.name}</b>, r.acted ? count(r.acted) : '–', r.proposed ? count(r.proposed) : '–', <Button key="o" size="sm" asChild><AdsLink href={`${AUTOMATION}/automations?rule=${encodeURIComponent(r.ruleId)}`}>Open</AdsLink></Button>] }))} /> : <p className="ads-sub">No rule changed or asked anything in this week.</p>}
        <div>
          <SetRow title="Ready for Auto" sub={ready.length ? `${names(ready)}: the test is passed. It changes nothing alone before you say so.` : 'No rule has passed its test now.'}>{ready.length > 0 && <Button size="sm" asChild><AdsLink href={AUTOMATION}>Look at it</AdsLink></Button>}</SetRow>
          <SetRow title="Emergency brakes" sub={trips.length ? `${whenCap(trips[0]!.at)}: ${plainWords(trips[0]!.reason)}. Nexus stopped itself. Your ads went on.` : 'Nothing went so fast that Nexus stopped itself.'}><Tag tone={trips.length ? 'warning' : 'neutral'}>{trips.length ? `${trips.length} ${trips.length === 1 ? 'time' : 'times'}` : 'Never'}</Tag></SetRow>
          {never.length > 0 && <SetRow title="Never found anything" sub={names(never)}><Button size="sm" asChild><AdsLink href={AUTOMATION}>Look</AdsLink></Button></SetRow>}
          <SetRow title="Did it help?" sub={judged || judge.few ? `Known after a week. In this week: ${judge.better} better, ${judge.same} the same, ${judge.worse} worse${judge.few ? `, ${judge.few} with too few clicks to say` : ''}` : 'No answer in this week: Nexus judges a change after its days are over.'}><Button size="sm" asChild><AdsLink href="/marketing/ads/changelog">See the changes</AdsLink></Button></SetRow>
        </div>
      </div>
    </Card>
  )
}
