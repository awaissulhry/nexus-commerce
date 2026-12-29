'use client'

/** The plan of the day: what needs a person now, each with its button. The alerts are those of the page Alerts & health, with its repairs. Beside it stands today. */
import dynamic from 'next/dynamic'
import { sideBySide } from '../_parts/words'
import { useMemo, useState, type ReactNode } from 'react'
import { ArrowRight, BellRing, Check, CircleAlert, HandCoins, Lightbulb, MailOpen, Moon, PackagePlus, Receipt, ShieldBan, Sunrise, Target, TrendingUp } from 'lucide-react'
import type { AdsManagerAnswer } from '@nexus/shared/ads-manager'
import type { AdsMonthAnswer } from '@nexus/shared/ads-month'
import type { AdsOverviewGaps } from '@nexus/shared/ads-overview'
import type { AdsTodayAlert } from '@nexus/shared/ads-today'
import type { AdsTopBar } from '@nexus/shared/ads-top-bar'
import { Button, Skeleton } from '@/design-system/primitives'
import { useRouter } from '@/lib/workspaces/navigation'
import { AdsLink } from '../_frame'
import { allInTest, isInTest, testModeOf } from '../_today/testMode'
import { euro0, many } from '../_parts/money/format'
import { useRead, type Read } from '../rules-automation/dayparting/_data/api'
import { nameOf } from '../rules-automation/negative-targeting/waste/rows'
import { needsOf, planHead, saysIt, type Need, type NeedIcon } from './_model/needs'
import { costWords, profitOf } from './_model/numbers'
import { asked, shopsOf, type PartProps } from './parts'
import { Helped, Today } from './Today'
import { inAll } from '../health/alert'
import { useAlerts } from '../health/useAlerts'
import { PlanAlert } from './PlanAlert'
import type { WasteNow } from './useWaste'
import { seesSpend } from '../campaigns/_manager/overview'

const AlertWindow = dynamic(() => import('../health/windows').then((m) => m.AlertWindow), { ssr: false }), RepairAll = dynamic(() => import('../health/windows').then((m) => m.RepairAll), { ssr: false })
const ICON: Record<NeedIcon, typeof Check> = { money: HandCoins, low: Moon, block: ShieldBan, rate: TrendingUp, cost: Receipt, ad: PackagePlus, empty: CircleAlert }, MOST = 5, ALERTS = 3
export interface PlanReads { month: Read<AdsMonthAnswer>; gaps: Read<AdsOverviewGaps>; bar: Read<AdsTopBar> }

export function Plan(p: PartProps & { reads: PlanReads; waste: WasteNow; held: string | null }) {
  const { where, summary, go, put, reads, held } = p, router = useRouter(), s = shopsOf(where), sum = summary.data
  const empty = useRead<AdsManagerAnswer>(go && (s.amazon || s.ebay) ? `manager/lines?${asked(where, null, { level: 'campaigns', shop: 'budget_used_up', status: 'on', size: '25' })}` : null), /* Alerts and questions are counted for all places together. */ all = where.choice.channels === null && where.choice.markets === null && where.choice.places === null
  const alerts = useAlerts(where, '7', go && (s.amazon || s.ebay)), w = p.waste, val = <T, V>(r: Read<T>, f: (d: T) => V): V | null | undefined => (r.data ? f(r.data) : r.error ? null : undefined)
  const needs = useMemo(() => needsOf({
    month: s.amazon || s.ebay ? reads.month.data : undefined, gaps: s.ebay || s.amazon ? reads.gaps.data : undefined, empty: empty.data?.page.lines,
    waste: w.rows ? { n: w.rows.length, money: w.money, days: w.days, ready: w.ready.length, first: w.rows[0] ? { text: nameOf(w.rows[0].w), clicks: w.rows[0].w.d?.clicks ?? 0 } : null } : undefined,
    alerts: !!alerts.read.data,
  }, where.has), [reads.month.data, reads.gaps.data, empty.data, w, alerts.read.data, where, s.amazon, s.ebay])
  const parts: Array<[string, unknown]> = s.amazon || s.ebay ? [['the month budgets', val(reads.month, () => 1)], ['what is not set up', val(reads.gaps, () => 1)], ['the campaigns without money', val(empty, () => 1)], ...(w.asked ? [['the searches without a sale', w.rows ? 1 : w.read.error ? null : undefined] as [string, unknown]] : []), ...(alerts.read.data ? alerts.read.data.unread.map((x): [string, unknown] => [`alerts of ${x}`, null]) : [['the alerts', alerts.read.error ? null : undefined] as [string, unknown]])] : []
  const unread = parts.filter(([, v]) => v === null).map(([n]) => n), reading = parts.some(([, v]) => v === undefined), profit = sum ? profitOf(sum) : null, earns = profit ? profit.every((x) => x.cents > 0) : null
  // First what stops the money, then the most serious alerts, then what could be better. A row that was pressed keeps its place.
  const first = needs.filter((n) => n.tone === 'danger'), rest = needs.filter((n) => n.tone !== 'danger'), top = alerts.listed.filter((a) => !saysIt(first, a)).slice(0, Math.max(ALERTS, MOST - needs.length)), shown: Array<{ need: Need } | { a: AdsTodayAlert }> = [...first.map((need) => ({ need })), ...top.map((a) => ({ a })), ...rest.map((need) => ({ need }))].slice(0, MOST)
  const here = shown.flatMap((x) => ('a' in x ? [x.a] : [])), behind = needs.filter((n) => !shown.some((x) => 'need' in x && x.need.id === n.id)), others = alerts.fresh.filter((a) => !here.some((x) => x.id === a.id) && !saysIt(first, a)).length, isDone = (a: AdsTodayAlert) => a.mark?.state === 'fixed', repairs = here.filter((a) => !isDone(a) && inAll(a)), allDone = shown.length > 0 && here.length === shown.length && here.every(isDone)
  const [open, setOpen] = useState<{ id: string; pick: string | null } | null>(null), [doAll, setDoAll] = useState<AdsTodayAlert[] | null>(null), one = open ? alerts.all.find((a) => a.id === open.id) ?? null : null, testing = testModeOf(reads.bar.data), test = (x: { channel: string }) => isInTest(testing, x.channel), off = reads.bar.data?.channels.ebay?.nexus === 'stopped' ? 'Nexus is stopped for eBay: nothing can change there' : null, heldFor = (a: AdsTodayAlert) => held ?? (a.channel === 'ebay' ? off : null)
  const busy = needs.length > 0 || top.length > 0
  const waiting = all ? reads.bar.data?.questions : undefined, questions = waiting?.pending, press = (n: Need) => (n.yes.win ? put({ win: n.yes.win }) : router.push(n.yes.href!)), writes = (n: Need) => !!n.yes.win
  const words: ReactNode = !sum ? summary.error ? 'The numbers could not be read.' : 'Reading the numbers.' : !sum.total.numbers.cost?.length ? <>{where.words}: no ads cost was read in these days.</> : <>{all ? 'They' : `${where.words}: the ads`} cost {seesSpend(sum) ? <b>{costWords(sum.total.numbers.cost)}</b> : 'money (you need the permission to see how much)'} in {many(sum.window.days, 'day')}.{profit && <> After all costs <b>{sideBySide(profit.map((x) => euro0(x.cents, x.currency)))}</b> stay with you{s.google || s.meta || (s.ebay && sum.shop.profit?.leftOut.length) ? ' on Amazon' : ''}.</>}</>
  return (
    <section className="ads-o-plan" aria-label="Plan of the day">
      <div className="do">
        <div className="ads-o-plan-head">
          <span className="ads-t-tone" data-tone={(busy && !allDone) || reading || unread.length ? 'sun' : 'done'}>{(busy && !allDone) || reading || unread.length ? <Sunrise size={16} aria-hidden /> : <Check size={16} aria-hidden />}</span>
          <div className="t"><h2 aria-live="polite">{planHead(shown.length, earns, { unread, reading, more: behind.length + others > 0, done: allDone })}</h2><p>{words}{allDone && ' Each change can be taken back below or in the change log.'}</p></div>
          {repairs.length > 1 && <Button variant="primary" heldReason={held} onClick={() => setDoAll(repairs)}><Check size={14} aria-hidden /> {repairs.length === shown.length ? `Do all ${shown.length}…` : `Do ${repairs.length} of them…`}</Button>}
        </div>
        {!busy && (reading ? <div className="ads-o-pad"><Skeleton width="100%" height={120} /></div> : <p className="ads-check ok ads-o-pad"><Check size={15} aria-hidden /><span>{s.amazon || s.ebay ? unread.length ? 'What could be read is fine.' : 'No market over its budget, no alert, nothing to set up.' : 'Nexus only reads Google and Meta: it changes nothing there and asks nothing.'}</span></p>)}
        {shown.length > 0 && <ol className="ads-o-sentences">{shown.map((x) => { if ('a' in x) return <PlanAlert key={x.a.id} a={x.a} held={heldFor(x.a)} test={test(x.a)} onOpen={(pick) => setOpen({ id: x.a.id, pick })} onMark={alerts.mark} />; const n = x.need, Icon = ICON[n.icon]; return (
          <li key={n.id} className="ads-o-sentence"><span className="ads-t-tone" data-tone={n.tone}><Icon size={16} aria-hidden /></span><span className="say"><b>{n.title}</b><span>{n.text}</span></span>{n.money ? <span className="ads-t-money"><b>{n.money}</b><em>{n.under}</em></span> : <span />}
            <span className="acts"><Button size="sm" variant="tonal" heldReason={writes(n) ? held : null} onClick={() => press(n)}>{n.yes.label}</Button>{n.look && <Button size="sm" asChild><AdsLink href={n.look}>Look</AdsLink></Button>}</span></li>) })}</ol>}
        {unread.length > 0 && <p className="ads-check warn ads-o-pad"><CircleAlert size={15} aria-hidden /><span>Not read: {unread.join(', ')}. This does not mean that all is good there. Nexus tries again by itself.</span></p>}
        <div className="ads-o-plan-foot">
          {others > 0 && <AdsLink className="ads-link" href="/marketing/ads/health"><BellRing size={13} aria-hidden /> {many(others, 'more alert')} <ArrowRight size={12} aria-hidden /></AdsLink>}
          {behind.length > 0 && <span className="ads-sub">{many(behind.length, 'more thing')}: {behind.map((n) => n.title).join('. ')}.</span>}
          <AdsLink className="ads-link" href="/marketing/ads/suggestions"><Lightbulb size={13} aria-hidden /> {questions == null ? 'Questions of Nexus' : questions ? `${many(questions, 'question waits', 'questions wait')} for a yes` : waiting?.ideas === null ? 'Questions of Nexus' : 'No question waits'}{questions != null && waiting?.ideas === null && '. Nexus still counts its ideas'} <ArrowRight size={12} aria-hidden /></AdsLink>
          {s.amazon && <Button size="sm" variant="link" onClick={() => put({ win: 'plan' })}><Target size={13} aria-hidden /> One goal for all my ads…</Button>}
          <AdsLink className="ads-link" href="/marketing/ads/changelog?view=weeks"><MailOpen size={13} aria-hidden /> The Monday letter</AdsLink>
        </div>
      </div>
      <div className="day"><Today {...p} /><Helped {...p} /></div>
      {one && <AlertWindow a={one} days={7} ids={here.map((a) => a.id)} pick={open!.pick} held={heldFor(one)} test={test(one)} onGo={(id) => setOpen({ id, pick: null })} onClose={() => setOpen(null)} onMark={alerts.mark} onLimits={() => router.push('/marketing/ads/health?win=settings')} />}
      {doAll && <RepairAll alerts={doAll} held={held} test={allInTest(testing, doAll)} onClose={() => setDoAll(null)} onMark={alerts.mark} />}
    </section>
  )
}
