'use client'

/** Insights › Overview: how the business does, why, and what to do about it. */
import { useMemo, type CSSProperties } from 'react'
import { CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react'
import { EmptyState, MetricStrip, Sparkline, SummaryTable, type Metric } from '@/design-system/components'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import type { BestRow, DayPoint, LookLine, MarketRow, OverviewAnswer, Tile } from '../_lib/answers'
import { tabPath } from '../_lib/api'
import { askedFor, versusWords } from '../_lib/choice'
import { changeTone, lookTarget } from '../_lib/model'
import { useAnswer } from '../_lib/useAnswer'
import { count, euros, euros0, NO_RATE, noRateWhy, NOT_KNOWN, ownMoney, pct, plural, px, rangeWords, roomFor, signed, tileEuros } from '../_lib/words'
import { About } from '../_parts/About'
import { InsightsPage } from '../_parts/InsightsPage'
import { Box, Change, Euros, ProductLine, productHref, Unknown } from '../_parts/parts'
import { Hidden } from '../../_shared/hidden/Hidden'
import { HIDDEN_WHY } from '../../_shared/hidden/hiddenMoney'
import { useAddress, useInsights } from '../_shell/InsightsShell'
import { DayChart } from './DayChart'
import { DayInShort } from './DayInShort'
import f from '../_parts/insights.module.css'
import s from './overview.module.css'

// ── the numbers on top ──────────────────────────────────────────────────────────────────────────────────────────

/** The line under a number: a value for each day; for each week when the period is long. */
function lineOf(days: readonly DayPoint[], get: (d: DayPoint) => number | null): (number | null)[] {
  if (days.length <= 45) return days.map(get)
  return Array.from({ length: Math.ceil(days.length / 7) }, (_, i) => days.slice(i * 7, i * 7 + 7).reduce<number | null>((sum, d) => { const v = get(d); return v === null ? sum : (sum ?? 0) + v }, null))
}

function tilesOf(o: OverviewAnswer, phone: boolean): Metric[] {
  const now = o.days.filter((d) => d.part === 'NOW')
  const before = o.period.compare ? rangeWords(o.period.compare.firstDay, o.period.compare.lastDay) : null
  const line = (label: string, get: (d: DayPoint) => number | null, format: (n: number) => string) => (phone || now.length < 2 ? undefined : { values: lineOf(now, get), label: `${label} per ${now.length > 45 ? 'week' : 'day'}`, shape: 'line' as const, format })
  const tile = (label: string, t: Tile, write: (n: number) => string, good: 'up' | 'down', get: (d: DayPoint) => number | null, hint?: string): Metric => ({
    label, value: t.now === null ? NOT_KNOWN : write(t.now), hint,
    delta: t.change === null || t.now === null ? undefined : { value: signed(t.change), tone: changeTone(t.change, good) },
    title: [write === tileEuros && t.now !== null && tileEuros(t.now) !== euros(t.now) ? euros(t.now) : null, before && t.before !== null ? `${write(t.before)} in the days ${before}` : null].filter(Boolean).join(', ') || undefined, trend: line(label, get, write),
  })
  const { tiles: t } = o
  const sales = tile('Sales, without VAT', t.sales, tileEuros, 'up', (d) => d.sales)
  const orders = tile('Orders', t.orders, count, 'up', (d) => d.orders, phone ? `${plural(t.pieces.now ?? 0, 'piece')}` : undefined)
  const pieces = tile('Pieces', t.pieces, count, 'up', (d) => d.pieces)
  const refunds = tile('Refunds', t.refunds, tileEuros, 'down', (d) => d.refunds)
  if (!t.profit || !t.ads || !t.margin) {
    // The server keeps the profit back from this person: it stands where it would stand, and says so.
    const hidden: Metric = { label: 'Profit', value: <Hidden />, hint: 'ask an owner', title: HIDDEN_WHY }
    return phone ? [sales, orders, refunds, hidden] : [sales, orders, pieces, refunds, hidden]
  }
  const ads = tile('Ads', t.ads, tileEuros, 'down', (d) => d.ads ?? 0)
  const profit = tile('Profit', t.profit, tileEuros, 'up', (d) => d.profit ?? null)
  const { now: margin, before: marginBefore, points } = t.margin
  const marginTile: Metric = {
    label: 'Margin', value: margin === null ? NOT_KNOWN : pct(margin), title: before && marginBefore !== null ? `${pct(marginBefore)} in the days ${before}` : undefined,
    delta: points === null ? undefined : { value: `${points > 0 ? '+' : points < 0 ? '−' : ''}${Math.abs(points).toFixed(1)} points`, tone: changeTone(points, 'up') },
    trend: line('Margin', (d) => (d.sales > 0 && d.profit != null ? Math.round((d.profit / d.sales) * 1000) / 10 : null), pct),
  }
  return phone ? [sales, profit, orders, marginTile, refunds, ads] : [sales, orders, pieces, refunds, ads, profit, marginTile]
}

// ── what to look at ─────────────────────────────────────────────────────────────────────────────────────────────

const LOOK = { bad: { Icon: CircleAlert, word: 'Bad' }, warn: { Icon: TriangleAlert, word: 'Watch' }, good: { Icon: CircleCheck, word: 'Good' } }

function LookRow({ line }: { line: LookLine }) {
  const { narrow, choice } = useInsights()
  const { Icon, word } = LOOK[line.tone]
  return (
    <li className={s.look}>
      <Icon size={16} className={s.lookIcon} data-tone={line.tone} role="img" aria-label={word} />
      <span className={s.lookWords}><span className={s.lookTitle}>{line.title}</span><span className={f.small}>{line.detail}</span></span>
      <Button size="sm" touch={narrow} asChild><Link href={lookTarget(line.to, choice)} aria-label={`${line.button}: ${line.title}`}>{line.button}</Link></Button>
    </li>
  )
}

// ── markets and best products ───────────────────────────────────────────────────────────────────────────────────

const num = (v: React.ReactNode) => <span className={f.num}>{v}</span>
const known = (v: number | null | undefined, write: (n: number) => string) => (v === null || v === undefined ? <Unknown why="Some sizes have no cost" /> : num(write(v)))

/** The room that each column of Markets needs, by its longest number; and all of them together. */
function marketRoom(o: OverviewAnswer) {
  const own = o.markets.map((m) => (m.own ? ownMoney(m.own.cents, m.own.currency) : euros(m.sales))), all = euros(o.tiles.sales.now ?? 0)
  const room = { market: 96, sales: roomFor([...own, all], 82, 12), change: roomFor([versusWords(o.period.compare), ...[...o.markets.map((m) => m.change), o.tiles.sales.change].map((v) => signed(v ?? 0))], 62, 12), orders: roomFor([...o.markets.map((m) => count(m.orders)), count(o.tiles.orders.now ?? 0)], 56, 12), profit: roomFor([...o.markets.map((m) => euros(m.profit ?? 0)), euros(o.tiles.profit?.now ?? 0)], 78, 12), margin: 56 }
  // 30 = the edges of the box. On a wide window foreign money also says its euros ("= €447.82").
  const box0 = 30 + room.market + room.sales + (o.period.compare ? room.change : 0) + room.orders + (o.money ? room.profit + room.margin : 0)
  const back = o.markets.some((m) => m.own) ? roomFor(o.markets.filter((m) => m.own).map((m) => (m.noRate ? NO_RATE : `= ${euros(m.sales)}`)), 0, 12) : 0
  return { ...room, back, box: box0 + back }
}

function Markets({ o, narrow }: { o: OverviewAnswer; narrow: boolean }) {
  const { money, tiles } = o
  const room = marketRoom(o)
  // On a phone, beside two very big sums, a name would break in two: then two letters for all. 274 = the room in the box.
  const letters = narrow && Math.max(0, ...o.markets.map((m) => (m.market === 'UK' ? 2 : m.name.length))) * 7.2 + 10 > 274 - room.sales - (money ? room.profit : room.orders)
  const compare = !!o.period.compare
  const own = o.markets.some((m) => m.own), noRate = o.markets.some((m) => m.noRate)
  type Col = { head: string; width?: string; align: 'left' | 'right'; cell: (m: MarketRow) => React.ReactNode; all: React.ReactNode }
  const cols: Col[] = [
    { head: 'Market', width: narrow ? undefined : px(room.market), align: 'left', cell: (m) => (m.market === 'UK' || letters ? m.market : m.name), all: noRate ? <span title="Money without an exchange rate is not in this sum">All with a rate, in euro</span> : 'All, in euro' },
    { head: 'Sales', width: px(room.sales), align: 'right', cell: (m) => num(m.own ? <span title={m.noRate ? noRateWhy(m.noRate) : `= ${euros(m.sales)}`}>{ownMoney(m.own.cents, m.own.currency)}</span> : <Euros cents={m.sales} noRate={m.noRate} />), all: tiles.sales.now === null ? <Unknown why="Nexus has no exchange rate for this money" /> : num(euros(tiles.sales.now)) },
    ...(narrow ? [] : [{ head: '', width: px(room.back), align: 'left' as const, cell: (m: MarketRow) => (m.own ? <span className={f.small}>{m.noRate ? '' : '= '}<Euros cents={m.sales} noRate={m.noRate} /></span> : ''), all: '' }]),
    ...(narrow || !compare ? [] : [{ head: versusWords(o.period.compare), width: px(room.change), align: 'right' as const, cell: (m: MarketRow) => (m.noRate ? '' : <Change value={m.change} />), all: <Change value={tiles.sales.change} /> }]),
    ...(narrow && money ? [] : [{ head: 'Orders', width: px(room.orders), align: 'right' as const, cell: (m: MarketRow) => num(count(m.orders)), all: num(count(tiles.orders.now ?? 0)) }]),
    ...(money ? [{ head: 'Profit', width: px(room.profit), align: 'right' as const, cell: (m: MarketRow) => (m.noRate ? <Euros cents={0} noRate={m.noRate} /> : known(m.profit, euros)), all: known(tiles.profit?.now, euros) }] : []),
    ...(money && !narrow ? [{ head: 'Margin', width: px(room.margin), align: 'right' as const, cell: (m: MarketRow) => (m.noRate ? '' : known(m.margin, pct)), all: known(tiles.margin?.now, pct) }] : []),
  ]
  // Without foreign money the empty column only takes room.
  const shown = own || narrow ? cols : cols.filter((c) => c.head !== '')
  return (
    <SummaryTable label="Sales by market" columns={shown.map((c) => c.head)} widths={shown.map((c) => (c.head === 'Market' ? undefined : c.width))} align={shown.map((c) => c.align)}
      rows={[...o.markets.map((m) => ({ id: m.market, cells: shown.map((c, i) => <span key={i}>{c.cell(m)}</span>) })), { id: 'all', tone: 'total' as const, cells: shown.map((c, i) => <span key={i}>{c.all}</span>) }]} />
  )
}

function Best({ rows, money, narrow }: { rows: readonly BestRow[]; money: boolean; narrow: boolean }) {
  return (
    <ol className={s.best}>
      {rows.map((r) => (
        <li key={r.key} className={s.bestRow}>
          <ProductLine photo={r.photo} name={r.name} sub={[plural(r.pieces, 'piece'), r.sub].filter(Boolean).join(' · ')} href={productHref(r.productId)} />
          {!narrow && r.line.length > 1 && <span className={s.spark}><Sparkline values={r.line} label={`${r.name}, sales`} shape="line" width={64} height={20} domain={[0, null]} format={euros0} /></span>}
          <span className={s.bestMoney}><b><Euros cents={r.sales} noRate={r.noRate} /></b>{money && !r.noRate && <span className={f.small}>{r.profit == null ? 'no cost' : `${euros(r.profit)} profit`}</span>}</span>
        </li>
      ))}
    </ol>
  )
}

// ── the page ────────────────────────────────────────────────────────────────────────────────────────────────────

export function OverviewClient() {
  const { choice, ready, narrow, tick } = useInsights()
  const { has } = useAuth()
  const query = useMemo(() => askedFor(choice), [choice])
  const read = useAnswer<OverviewAnswer>(ready ? tabPath('/overview', query) : null, tick)
  useAddress({})
  return (
    <InsightsPage read={read} name="Overview" file={{ path: tabPath('/export', { tab: 'overview', ...query }), name: 'insights-overview.csv' }}>
      {(o) => {
        const room = marketRoom(o)
        const nothing = !o.tiles.orders.now && !o.tiles.refunds.now
        const never = nothing && !o.days.some((d) => d.orders) && !choice.channel && !choice.market
        return (
          <>
            <MetricStrip size="sm" minTileWidth={150} metrics={tilesOf(o, narrow)} />
            {narrow && <About about={o.about} period={o.period} />}
            <div className={s.grid} style={{ '--n-markets': px(room.box) } as CSSProperties}>
              <DayChart o={o} query={query} canWrite={has('reports.run')} />
              <Box className={s.lookBox} title="What to look at" sub="the most money first" pad={false}>
                {o.lookAt.length
                  ? <ul className={s.looks}>{o.lookAt.map((line) => <LookRow key={`${line.kind}${line.title}`} line={line} />)}</ul>
                  : <div className={s.nothing}><EmptyState title={never ? 'No orders yet' : 'Nothing to look at'} description={never ? 'The first one shows here.' : o.money ? 'Good. No market falls, no size runs out, no product loses money.' : 'Good. No market falls and no size runs out.'} /></div>}
              </Box>
              <Box className={`${s.markets} ${choice.market ? '' : s.fillRows} ${f.tight}`} title="Markets" sub="each in its own money">
                {o.markets.length ? <Markets o={o} narrow={narrow} /> : <p className={f.quiet}>No sale in these days.</p>}
              </Box>
              <Box className={s.bestBox} title="Best products" action={<Button size="sm" variant="link" asChild><Link href="/insights/sales">All products</Link></Button>}>
                {o.best.length ? <Best rows={o.best} money={o.money} narrow={narrow} /> : <p className={f.quiet}>No sale in these days.</p>}
              </Box>
              <div className={s.side}>
                <DayInShort touch={narrow} canWrite={o.money && has('reports.run')} timeZone={o.period.timeZone} />
                <div className={s.share}>
                  <StageBar label="Sales by channel" title="Channels" size="sm" format={euros0} segments={o.channels.map((c, i) => ({ id: c.channel, label: c.name, value: c.sales, tone: TONE[c.channel] ?? (`cat-${Math.min(8, i + 5)}` as 'cat-5') }))} />
                </div>
              </div>
            </div>
          </>
        )
      }}
    </InsightsPage>
  )
}
/** The same colour for a channel on every page. */
const TONE: Record<string, 'cat-1' | 'cat-2' | 'cat-3' | 'cat-4'> = { AMAZON: 'cat-1', EBAY: 'cat-2', SHOPIFY: 'cat-3', ETSY: 'cat-4' }
