'use client'

/** The plan of the day: what needs a person now, each with its button. Beside it stands today. */
import { useMemo, type ReactNode } from 'react'
import { ArrowRight, BellRing, Check, CircleAlert, HandCoins, Lightbulb, MailOpen, Moon, PackagePlus, Receipt, ShieldBan, Sunrise, Target, TrendingUp } from 'lucide-react'
import type { AdsManagerAnswer } from '@nexus/shared/ads-manager'
import type { AdsMonthAnswer } from '@nexus/shared/ads-month'
import type { AdsOverviewGaps } from '@nexus/shared/ads-overview'
import type { AdsTopBar } from '@nexus/shared/ads-top-bar'
import { Button, Skeleton } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink } from '../_frame'
import { euro0, many } from '../_parts/money/format'
import { useRead, type Read } from '../rules-automation/dayparting/_data/api'
import type { RowsAnswer } from '../rules-automation/negative-targeting/waste/wasteTypes'
import { needsOf, planHead, type Need, type NeedIcon } from './_model/needs'
import { costWords, profitOf } from './_model/numbers'
import { asked, shopsOf, type PartProps } from './parts'
import { Helped, Today } from './Today'

const ICON: Record<NeedIcon, typeof Check> = { money: HandCoins, low: Moon, block: ShieldBan, rate: TrendingUp, cost: Receipt, ad: PackagePlus, alert: BellRing, empty: CircleAlert }, MOST = 5
export interface PlanReads { month: Read<AdsMonthAnswer>; gaps: Read<AdsOverviewGaps>; waste: Read<RowsAnswer>; bar: Read<AdsTopBar> }

export function Plan(p: PartProps & { reads: PlanReads; /** Only their markets: searches of Amazon in one market, or in all. */ wasteAsked: boolean; held: string | null }) {
  const { where, summary, go, put, reads, held } = p, router = useRouter(), s = shopsOf(where), sum = summary.data
  const empty = useRead<AdsManagerAnswer>(go && (s.amazon || s.ebay) ? `manager/lines?${asked(where, null, { level: 'campaigns', shop: 'budget_used_up', status: 'on', size: '25' })}` : null), /* Alerts and questions are counted for all places together. */ all = where.choice.channels === null && where.choice.markets === null && where.choice.places === null
  const w = reads.waste.data, val = <T, V>(r: Read<T>, f: (d: T) => V): V | null | undefined => (r.data ? f(r.data) : r.error ? null : undefined)
  const needs = useMemo(() => needsOf({
    month: s.amazon || s.ebay ? reads.month.data : undefined, gaps: s.ebay || s.amazon ? reads.gaps.data : undefined, empty: empty.data?.page.lines,
    waste: w && p.wasteAsked ? { n: w.totals.wasting, spendCents: w.totals.wastingSpendCents ?? null, currency: w.totals.currency ?? null, days: w.totals.wastingWindows?.at(-1) ?? w.criteria.windowDays, first: w.rows[0] ? { text: w.rows[0].text, clicks: w.rows[0].d?.clicks ?? 0 } : null } : undefined,
    alerts: all ? reads.bar.data?.alertsOpen : undefined,
  }, where.has), [reads.month.data, reads.gaps.data, empty.data, w, reads.bar.data, where, p.wasteAsked, all, s.amazon, s.ebay])
  const parts: Array<[string, unknown]> = s.amazon || s.ebay ? [['the month budgets', val(reads.month, () => 1)], ['what is not set up', val(reads.gaps, () => 1)], ['the campaigns without money', val(empty, () => 1)], ...(p.wasteAsked ? [['the searches without a sale', val(reads.waste, () => 1)] as [string, unknown]] : []), ...(all ? [['the alerts', val(reads.bar, (b) => b.alertsOpen ?? null)] as [string, unknown]] : [])] : []
  const unread = parts.filter(([, v]) => v === null).map(([n]) => n), reading = parts.some(([, v]) => v === undefined), shown = needs.slice(0, MOST), profit = sum ? profitOf(sum) : null, earns = profit ? profit.every((x) => x.cents > 0) : null
  const questions = all ? reads.bar.data?.questions?.pending : undefined, press = (n: Need) => (n.yes.win ? put({ win: n.yes.win }) : router.push(n.yes.href!)), writes = (n: Need) => !!n.yes.win
  const words: ReactNode = !sum ? summary.error ? 'The numbers could not be read.' : 'Reading the numbers.' : !sum.total.numbers.cost.length ? <>{where.words}: no ads cost was read in these days.</> : <>{all ? 'They' : `${where.words}: the ads`} cost <b>{costWords(sum.total.numbers.cost)}</b> in {many(sum.window.days, 'day')}.{profit && <> After all costs <b>{profit.map((x) => euro0(x.cents, x.currency)).join(' · ')}</b> stay with you{s.google || s.meta || (s.ebay && sum.shop.profit.leftOut.length) ? ' on Amazon' : ''}.</>}</>
  return (
    <section className="ads-o-plan" aria-label="Plan of the day">
      <div className="do">
        <div className="ads-o-plan-head">
          <span className="ads-o-tone" data-tone={needs.length || reading || unread.length ? 'sun' : 'done'}>{needs.length || reading || unread.length ? <Sunrise size={16} aria-hidden /> : <Check size={16} aria-hidden />}</span>
          <div className="t"><h2 aria-live="polite">{planHead(needs.length, earns, { unread, reading })}</h2><p>{words}</p></div>
        </div>
        {!needs.length && (reading ? <div className="ads-o-pad"><Skeleton width="100%" height={120} /></div> : <p className="ads-check ok ads-o-pad"><Check size={15} aria-hidden /><span>{s.amazon || s.ebay ? unread.length ? 'What could be read is fine.' : 'No market over its budget, no alert, nothing to set up.' : 'Nexus only reads Google and Meta: it changes nothing there and asks nothing.'}</span></p>)}
        {shown.length > 0 && <ol className="ads-o-sentences">{shown.map((n) => { const Icon = ICON[n.icon]; return (
          <li key={n.id} className="ads-o-sentence"><span className="ads-o-tone" data-tone={n.tone}><Icon size={16} aria-hidden /></span><span className="say"><b>{n.title}</b><span>{n.text}</span></span>{n.money ? <span className="ads-o-money"><b>{n.money}</b><em>{n.under}</em></span> : <span />}
            <span className="acts"><Button size="sm" variant="tonal" heldReason={writes(n) ? held : null} onClick={() => press(n)}>{n.yes.label}</Button>{n.look && <Button size="sm" asChild><AdsLink href={n.look}>Look</AdsLink></Button>}</span></li>) })}</ol>}
        {unread.length > 0 && <p className="ads-check warn ads-o-pad"><CircleAlert size={15} aria-hidden /><span>Not read: {unread.join(', ')}. This does not mean that all is good there. Nexus tries again by itself.</span></p>}
        <div className="ads-o-plan-foot">
          {needs.length > MOST && <span className="ads-sub">{many(needs.length - MOST, 'more thing')}: {needs.slice(MOST).map((n) => n.title).join('. ')}.</span>}
          <AdsLink className="ads-link" href="/marketing/ads/suggestions"><Lightbulb size={13} aria-hidden /> {questions == null ? 'Questions of Nexus' : questions ? `${many(questions, 'question waits', 'questions wait')} for a yes` : 'No question waits'} <ArrowRight size={12} aria-hidden /></AdsLink>
          {s.amazon && <Button size="sm" variant="link" onClick={() => put({ win: 'plan' })}><Target size={13} aria-hidden /> One goal for all my ads…</Button>}
          <AdsLink className="ads-link" href="/marketing/ads/letter"><MailOpen size={13} aria-hidden /> The Monday letter</AdsLink>
        </div>
      </div>
      <div className="day"><Today {...p} /><Helped {...p} /></div>
    </section>
  )
}
