'use client'

/** The Monday letter: one page, two minutes. What you earned, what changed and why, what comes, what Nexus did, and at most three decisions. */
import { useMemo, useState, type ReactNode } from 'react'
import { ArrowRight, Mail, Printer } from 'lucide-react'
import type { AdsOverviewProfit } from '@nexus/shared/ads-overview'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import type { AdsProductBoard } from '@nexus/shared/ads-products'
import type { AdsTodayHelp, AdsTodayWeek } from '@nexus/shared/ads-today'
import { BarList } from '@/design-system/charts/bar-list'
import { DayBars } from '@/design-system/charts/day-bars'
import { Banner, Listbox } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { AdsLink, AdsPage, ChannelMark, marketName, useWhere } from '../../_frame'
import { asked } from '../../_overview/parts'
import { Card } from '../../_parts/Card'
import { NotRead, ReadingLines } from '../../_parts/states'
import { Table } from '../../_parts/Table'
import { useAddress } from '../../_today/useAddress'
import { plural } from '../../_today/values'
import { count, dayWords, money, percent } from '../../campaigns/_manager/format'
import { seesSpend } from '../../campaigns/_manager/overview'
import { NEEDS_MARGINS, NEEDS_MONEY } from '../../_shared/whole'
import { weekWords } from '../../changelog/log'
import { LetterWindow, MondayWindow, SendWindow, type Gates } from '../../changelog/windows'
import { WhyWindow } from '../../products/_one/WhyWindow'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { sideBySide } from '../../_parts/words'
import { Decisions } from './Decisions'
import { changesOf, comes, costOf, headline, lead, plusDays, profitOf, type Move } from './says'
import './letter.css'

interface Week { monday: string; digest: { gates: Gates; totals: { acted: number; proposed: number }; effect: { bidMoves: number; budgetMoves: number; placementMoves: number } }; moves: { up: Move[]; down: Move[] }; judge: Record<AdsTodayHelp, number> }
const ADS = '/marketing/ads', Part = ({ n, title, right, children }: { n: number; title: string; right?: ReactNode; children: ReactNode }) => <section><h2><span aria-hidden>{n}</span>{title}{right}</h2>{children}</section>
const Pct = ({ v, good }: { v: number | null; good?: boolean }) => (v === null ? <span className="ads-muted">–</span> : <span className={good === undefined ? 'ads-l-pct' : good ? 'ads-l-pct good' : 'ads-l-pct bad'}>{Math.round(v) > 0 ? '+' : Math.round(v) < 0 ? '−' : ''}{Math.abs(Math.round(v))}%</span>)

export function Letter() {
  const [q, put] = useAddress(), where = useWhere(), list = useRead<{ weeks: AdsTodayWeek[] }>('today/weeks'), weeks = list.data?.weeks ?? null, at = weeks?.find((w) => w.monday === q.get('week')) ?? weeks?.[0] ?? null, days = at ? { from: at.monday, to: at.sunday } : null, go = !!at && where.ready, newest = !!at && at.monday === weeks?.[0]?.monday
  const sums = useRead<AdsPlacesSummary>(go ? `places/summary?${asked(where, days, { split: where.split === 'market' ? 'market' : 'channel' })}` : null, { keep: false }), profitRead = useRead<AdsOverviewProfit>(go ? `overview/profit?${asked(where, { from: plusDays(at!.monday, -7), to: at!.sunday })}` : null, { keep: false }), week = useRead<Week>(at ? `today/week?monday=${at.monday}` : null, { keep: false }), board = useRead<AdsProductBoard>('products/board')
  const mayAds = usePermission('ads.campaigns.manage'), s = sums.data, facts = newest ? board.data?.products ?? null : null, profit = at ? profitOf(profitRead.data, at.monday) : null, cost = costOf(s), onAmazon = !where.ready || where.has('AMAZON'), /* The two weeks of a product are compared from the ads of Amazon. */ moves = onAmazon ? week.data?.moves ?? null : null, shop = s?.shop.compare?.sums[0] ?? null, gross = s?.shop.sums[0] ?? null, spend = s?.total.compare?.cost?.[0] ?? null, blind = !!s && !seesSpend(s), noProfit = (profitRead.data?.days ?? []).some((x) => x.sums.some((y) => y.profitCents === undefined)), noShop = !!gross && gross.grossRevenueCents === undefined, [said, setSaid] = useState<{ words: string; good: boolean } | null>(null)
  const names = useMemo(() => new Map([...(moves?.up ?? []), ...(moves?.down ?? [])].map((m) => [m.id, m.name])), [moves]), all = useRead<{ lines: Array<{ id: string; name: string }> }>(go && newest ? `manager/lines?${asked(where, null, { level: 'products', size: '200', sort: 'spend' })}` : null), known = useMemo(() => new Map([...(all.data?.lines ?? []).map((l) => [l.id, l.name] as const), ...names]), [all.data, names]), changes = changesOf(moves, facts), next = comes(facts, known, new Date().toISOString().slice(0, 10)), win = q.get('win'), d = week.data?.digest ?? null, j = week.data?.judge ?? null, judged = j ? j.better + j.same + j.worse : 0
  const close = () => put({ win: null }), split = where.split === 'market'
  return (
    <AdsPage where title="Monday letter" subtitle="Your week in two minutes. Nexus counts every number and writes every sentence from it." actions={<>{weeks && at && <Listbox size="sm" ariaLabel="Week" value={at.monday} onChange={(v) => put({ week: v === weeks[0]!.monday ? null : String(v) })} options={weeks.map((w) => ({ value: w.monday, label: weekWords(w.monday, w.sunday) }))} />}<Button size="sm" onClick={() => window.print()}><Printer size={13} aria-hidden /> Print</Button></>}>
      {said && <Banner tone={said.good ? 'success' : 'warning'} title={said.good ? said.words : 'It did not work'} onDismiss={() => setSaid(null)}>{said.good ? undefined : said.words}</Banner>}
      {list.error && !weeks ? <NotRead what="The weeks" onRetry={() => void list.again()}>{list.error}</NotRead> : !weeks || !at ? <ReadingLines rows={9} label="the letter" /> : <div className="ads-l-letter">
        <article className="ads-card paper">
          <header><p>The week of {weekWords(at.monday, at.sunday)}, for {where.words.replace(/^All\b/, 'all')}</p>{sums.error && !s ? <NotRead what="The numbers of this week" onRetry={() => void sums.again()}>{sums.error}</NotRead> : !s || (!profitRead.data && !profitRead.error) ? <ReadingLines rows={2} label="the numbers" /> : <><h1>{headline(profit, cost, blind)}</h1><p className="lead">{lead(profit, moves, facts, noProfit)}</p></>}</header>
          {s && <Part n={1} title="What you earned">
            <div className="nums">
              <div><em>Profit after ads</em><b>{profit ? money(profit.now, profit.currency, true) : noProfit ? '–' : 'Not known'}</b><span>{profit && profit.before !== null && profit.before > 0 ? <><Pct v={((profit.now - profit.before) / profit.before) * 100} good={profit.now >= profit.before} /> to the week before</> : noProfit ? NEEDS_MARGINS : 'Only of Amazon, when the costs are known'}</span></div>
              <div><em>All shop sales</em><b>{gross ? sideBySide(s.shop.sums.map((x) => money(x.grossRevenueCents, x.currency, true))) : 'Not known'}</b><span>{noShop ? 'You need the permission to see the sales of the shop' : shop?.revenueChangePct != null ? <><Pct v={shop.revenueChangePct} good={shop.revenueChangePct >= 0} /> to the week before</> : 'Nothing to compare with'}</span></div>
              <div><em>Ads cost</em><b>{blind ? '–' : cost ?? '0'}</b><span>{blind ? NEEDS_MONEY : spend?.spendChangePct != null ? <><Pct v={spend.spendChangePct} /> to the week before</> : 'Nothing to compare with'}</span></div>
            </div>
            {profit && profit.days.length === 7 && <DayBars label="Profit after ads, 7 days" height={92} signed={profit.days.some((x) => x.cents < 0)} start={dayWords(at.monday)} end={dayWords(at.sunday)} days={profit.days.map((x) => ({ id: x.date, value: x.cents / 100, label: `${dayWords(x.date)}: ${money(x.cents, profit.currency, true)} profit after ads` }))} />}
            {s.parts.length > 0 && <Table narrow label="Where" density="roomy" stackOnPhone columns={[split ? 'Market' : 'Channel', 'Ads cost', 'To the week before', 'Orders']} align={[undefined, 'right', 'right', 'right']} rows={s.parts.map((p) => ({ id: p.key, cells: [<span key="n" className="ads-lv">{!split && <ChannelMark channel={p.key} size={14} />}<b>{split ? (p.key && p.key !== 'none' ? marketName(p.key) : 'Without a market') : p.label}</b></span>, p.numbers.cost ? sideBySide(p.numbers.cost.map((c) => money(c.spendCents, c.currency, true))) || 'Not read' : '–', <Pct key="c" v={p.compare?.cost?.[0]?.spendChangePct ?? null} />, count(p.numbers.orders)] }))} />}
            {gross?.tacos != null && <p>The ads took <b>{percent(gross.tacos, 1)}</b> of all shop sales{s.shop.sums.length > 1 ? ` in ${gross.currency}` : ''}{shop?.previousTacos != null ? `, after ${percent(shop.previousTacos, 1)} the week before` : ''}. Each channel counts its sales from ads in its own way, so they have no sum.</p>}
          </Part>}
          <Part n={2} title="What changed, and why">{!onAmazon ? <p>Nexus compares two weeks of a product from the ads of Amazon only. What each campaign of eBay cost in this week, and what it sold: <AdsLink className="ads-link" href={`${ADS}/changelog?chs=ebay&view=weeks&week=${at.monday}`}>the week of eBay</AdsLink>.</p> : week.error && !week.data && blind ? <p>{NEEDS_MONEY}.</p> : week.error && !week.data ? <NotRead what="What changed" onRetry={() => void week.again()}>{week.error}</NotRead> : !week.data ? <ReadingLines rows={3} label="what changed" /> : !changes.length ? <p>Nothing big. The sales of each product stand on <AdsLink className="ads-link" href={`${ADS}/products`}>Products</AdsLink>.</p>
            : <><ul className="chg">{changes.map((c) => <li key={`${c.id}${c.down}`}><span className="pc">{c.pct === null ? <span className="ads-l-pct good">New</span> : <Pct v={c.pct} good={!c.down} />}</span><span className="t"><b>{c.title}</b><span>{c.says}</span></span>{c.down && newest ? <Button size="sm" aria-label={`Why did ${c.title.replace(/ sold (less|more)$/, '')} change?`} onClick={() => put({ win: `why-${c.id}` }, true)}>Why?</Button> : <AdsLink className="ads-link" href={`${ADS}/products/${encodeURIComponent(c.id)}`}>Look</AdsLink>}</li>)}</ul><p className="small">Sales from Amazon ads by product. They can still grow for some days.</p></>}</Part>
          {newest && <Part n={3} title="What comes"><>{board.error && !board.data ? <NotRead what="What comes" onRetry={() => void board.again()}>{board.error}</NotRead> : !board.data ? <ReadingLines rows={2} label="what comes" /> : next.length ? <ul className="nx">{next.map((n) => <li key={`${n.id}${n.day}${n.title}`}><b>{dayWords(n.day)}</b><span><AdsLink className="ads-link" href={`${ADS}/products/${encodeURIComponent(n.id)}?tab=stock`}>{n.title}</AdsLink><em>{n.says}</em></span></li>)}</ul> : <p>No goods land and no stock ends in the next two weeks.</p>}<p className="small"><b>Planned:</b> sale days and seasons, with the page Calendar.</p></></Part>}
        </article>
        <aside className="ads-col ads-gap">
          <div className="ask"><Decisions amazon={!where.ready || where.has('AMAZON')} ebay={!where.ready || where.has('EBAY')} held={mayAds ? null : 'Needs the permission to change campaigns'} /></div>
          {!onAmazon ? <Card title="What Nexus did" sub="On eBay every change of a rule is on one list, with its reason and the way back."><div><Button size="sm" asChild><AdsLink href={`${ADS}/changelog?chs=ebay&from=${at.monday}&to=${at.sunday}`}>Show the changes of this week</AdsLink></Button></div></Card> : <Card title="What Nexus did" sub={!d ? (week.error ? (blind ? `${NEEDS_MONEY}.` : 'Could not be read.') : 'Reading…') : `${plural(d.effect.bidMoves + d.effect.budgetMoves + d.effect.placementMoves, 'small change')} by rules on Amazon, inside your limits.`} right={<AdsLink className="ads-link" href={`${ADS}/changelog?view=weeks&week=${at.monday}`}>All of the week</AdsLink>}>
            {d && d.effect.bidMoves + d.effect.budgetMoves + d.effect.placementMoves > 0 && <BarList label="Changes by kind" format={(v) => count(v)} items={[{ id: 'b', label: 'Bids', value: d.effect.bidMoves }, { id: 'm', label: 'Budgets', value: d.effect.budgetMoves }, { id: 'p', label: 'Places', value: d.effect.placementMoves }]} />}
            {j && <p className="ads-sub">{judged ? <>Of the changes it could judge, <b>{j.better} helped</b>, {j.same} did nothing and {j.worse} made it worse.</> : 'None of them could be judged yet.'} <AdsLink className="ads-link" href={`${ADS}/what-works`}>What we learned</AdsLink></p>}</Card>}
          <section className="ads-card mail"><Mail size={18} aria-hidden /><div><b>Send it by mail</b><p>{!d ? 'Every Monday, to the addresses on the server.' : d.gates.state === 'live' ? `It goes out every Monday to ${plural(d.gates.recipientCount, 'address', 'addresses')}.` : 'It is not sent now.'}</p><span className="ads-row tight"><Button size="xs" onClick={() => put({ win: 'mail' }, true)}>Who gets it</Button>{newest && <><Button size="xs" onClick={() => put({ win: 'letter' }, true)}>Look at the mail</Button><Button size="xs" heldReason={mayAds ? undefined : 'Needs the permission to change campaigns'} onClick={() => put({ win: 'send' }, true)}>Send now…</Button></>}</span></div></section>
          <p className="ads-sub"><AdsLink className="ads-link" href={`${ADS}/products`}>Every product <ArrowRight size={13} aria-hidden /></AdsLink></p>
        </aside>
      </div>}
      {win?.startsWith('why-') && <WhyWindow id={win.slice(4)} name={known.get(win.slice(4)) ?? 'it'} onClose={close} />}
      {win === 'mail' && <MondayWindow gates={d?.gates ?? null} onClose={close} />}{win === 'letter' && <LetterWindow onClose={close} />}{win === 'send' && at && <SendWindow gates={d?.gates ?? null} week={weekWords(at.monday, at.sunday)} onClose={close} onSent={(words, good) => { close(); setSaid({ words, good }) }} />}
    </AdsPage>
  )
}
