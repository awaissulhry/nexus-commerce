'use client'

/**
 * FBA v3 FW-2 — the "Supply story" tab of the four product windows (boards X02 desktop, X03 states, X04 phone): one SKU,
 * every page, past and ahead. The same component and the same read everywhere (`useSupplyStory`); the window owns the
 * tab, its address (&tab=supply) and its header. Not wired into a page here: the page lanes add it (X06, X10, X13).
 *
 *   <SupplyStory productId={id} sku="GALE-JKT-BLK-M" here="stock" />                 desktop (X02)
 *   <SupplyStory productId={id} sku="GALE-JKT-BLK-M" here="stock" layout="phone" />  phone (X04): the M card on top
 *
 * Desktop: "Supply story · SKU" + Export CSV (the filtered events), the chart, the page chips with counts and the range
 * (30 / 90 / 365 d), the warning / forecast-off banners, the timeline (ahead, then each day), "Show older" (50 a page).
 * Phone: the M card first (it carries the next step and its ONE button), the chart at 96 px, the chips scroll sideways
 * in their row, links 44 px tall.
 * States (X03): loading, read failed (one empty state with Try again), no events yet, filtered empty, partly read (a
 * warning banner, the rest shown), forecast off, a live event waiting ("1 new event · show": the list does not jump),
 * no cost right ("€ hidden").
 * The chart: the pieces at the end of each day, own and Amazon, from the stock movements (GET …/days); a day that is not known has
 * no bar. Read only: nothing on this tab changes anything, and never an Amazon FBA quantity.
 */
import { useState, type ReactNode } from 'react'
import { Download, Filter, History, RefreshCw, AlertCircle } from 'lucide-react'
import type { SupplyPage } from '@nexus/shared/supply-status'
import { DayBars, type DayBarsKey } from '@/design-system/charts/day-bars'
import { Banner, EmptyState } from '@/design-system/components'
import { Button, FilterChip, Pill, Select, Skeleton } from '@/design-system/primitives'
import { SupplyCard, SupplyStoryTimeline, type SupplyLinkComponent, type SupplyStoryGroup } from '@/design-system/viz/supply'
import Link from '@/lib/workspaces/Link'
import { usePolledList } from '@/lib/sync/use-polled-list'
import {
  EMPTY_TITLE, EMPTY_WORDS, FORECAST_OFF_TITLE, FORECAST_OFF_WORDS, RANGE_OPTIONS, READ_FAILED_TITLE, RULES_HREF,
  STORY_CHIPS, aheadByChip, arrivedWords, chipCount, chipLabel, csvName, daysUrl, filterByChip, filteredEmptyTitle, filteredEmptyWords,
  hereHrefOf, isStoryRange, newEventWords, olderButtonWords, readFailedWords, shownWords, storyChart, storyGroups, storyState,
  warningBanner, type StoryChip, type StoryGroupView, type StoryRange, type SupplyDaysAnswer,
} from './supplyStoryModel'
import { useSupplyStatus, type SupplyStatusRead } from './useSupplyStatus'
import { useSupplyStory, type SupplyStoryRead } from './useSupplyStory'
import type { SupplyStream } from './useSupplyLive'
import s from './supplyStory.module.css'

const LINK = Link as unknown as SupplyLinkComponent

/** The chart's key (X02): own blue, Amazon purple, out of stock red. */
export const STORY_CHART_KEYS: readonly DayBarsKey[] = [
  { id: 'own', label: 'Our warehouses', tone: 'cat-1' },
  { id: 'amazon', label: 'At Amazon', tone: 'cat-6' },
  { id: 'out', label: 'Out of stock', tone: 'bad', hatch: false },
]

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** The data of the view (the hooks' answers); a test draws the view with these alone. */
export type SupplyStoryViewRead = Pick<SupplyStoryRead,
  'answer' | 'shown' | 'incoming' | 'newIds' | 'incomingAt' | 'hasOlder' | 'range' | 'setRange' | 'loading' | 'error' |
  'errorAt' | 'reading' | 'updatedAt' | 'refresh' | 'showIncoming' | 'loadOlder' | 'olderLoading' | 'olderError'>

export interface SupplyStoryViewProps {
  productId: string
  sku: string
  layout?: 'auto' | 'phone'
  /** The window's own page: links back to it are left out. */
  here?: SupplyPage | null
  story: SupplyStoryViewRead
  /** The phone's M card (X04). */
  status?: Pick<SupplyStatusRead, 'status' | 'loading' | 'notJudged' | 'fbaUnread' | 'error'> | null
  /** The pieces of each day; null = being read. */
  days?: SupplyDaysAnswer | null
  /** Why they could not be read. */
  daysError?: string | null
  chip: StoryChip
  onChip: (chip: StoryChip) => void
  onExport?: () => void
  /** An export is running, or its words when it failed. */
  exporting?: boolean
  exportError?: string | null
  /** The clock and zone of the words (tests); absent: now, the browser's zone. */
  now?: number
  timeZone?: string
}

function StoryLinkButton({ href, label, phone }: { href: string; label: string; phone: boolean }) {
  return <Button asChild variant="link" size="sm" touch={phone}><Link href={href}>{label}</Link></Button>
}

function toGroups(groups: StoryGroupView[], phone: boolean): SupplyStoryGroup[] {
  return groups.map((g) => ({
    key: g.key,
    heading: g.heading,
    today: g.today,
    steps: g.steps.map((st) => ({
      key: st.key,
      label: st.label,
      tone: st.tone,
      at: st.at,
      when: st.when,
      page: st.page,
      detail: st.detail ?? undefined,
      isNew: st.isNew,
      action: st.link ? <StoryLinkButton href={st.link.href} label={st.link.label} phone={phone} /> : undefined,
    })),
  }))
}

function Chips({ phone, chip, onChip, story }: { phone: boolean; chip: StoryChip; onChip: (c: StoryChip) => void; story: SupplyStoryViewRead }) {
  const chips = STORY_CHIPS.map((c) => {
    const n = chipCount(story.answer, c.key)
    return <FilterChip key={c.key} pressed={chip === c.key} count={n ?? undefined} onClick={() => onChip(c.key)}>{c.label}</FilterChip>
  })
  return (
    <div className={s.bar} role="group" aria-label="Show events from">
      <div className={phone ? `${s.chipsPhone} nds-supply-story-chips` : s.chips}>{chips}</div>
      {!phone && <span className={s.grow} />}
      {!phone && (
        <Select size="sm" aria-label="Range" value={String(story.range)} onChange={(e) => {
          const r = Number(e.target.value)
          if (isStoryRange(r)) story.setRange(r)
        }}>
          {RANGE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      )}
    </div>
  )
}

/** The chart: the pieces at the end of each day, own + Amazon. It keeps its height while it is read, so the events under it stay. */
function StoryChart({ phone, days, error }: { phone: boolean; days: SupplyDaysAnswer | null; error: string | null }) {
  const height = phone ? 96 : 120
  if (!days) return <div className={`${s.panel} ${s.chart}`} aria-busy={!error}>{error ? <p className={s.muted}>The pieces of each day could not be read: {error}</p> : <Skeleton width="100%" height={height} radius={6} />}</div>
  const view = storyChart(days)
  const known = view.bars.some((b) => b.value > 0)
  return (
    <div className={`${s.panel} ${s.chart}`}>
      {known && (
        <DayBars label={`Pieces in stock at the end of each ${days.rangeDays > 90 ? 'week' : 'day'}, last ${days.rangeDays} days`} days={view.bars} start={view.start} end="Today"
          keys={view.amazon ? STORY_CHART_KEYS : STORY_CHART_KEYS.filter((k) => k.id !== 'amazon')} height={height} />
      )}
      {view.note && <p className={s.muted}>{view.note}</p>}
    </div>
  )
}

function Loading() {
  return (
    <div className={s.panel}>
      <div className={s.skeleton} aria-busy="true" aria-label="Reading the supply story…">
        <Skeleton width="60%" height={18} radius={6} />
        <Skeleton width="100%" height={96} radius={6} />
        <Skeleton width="80%" height={12} radius={6} />
        <Skeleton width="70%" height={12} radius={6} />
        <Skeleton width="75%" height={12} radius={6} />
      </div>
    </div>
  )
}

export function SupplyStoryView(props: SupplyStoryViewProps) {
  const { productId, sku, story, chip, onChip, now, timeZone } = props
  const phone = props.layout === 'phone'
  const opts = { now, timeZone }
  const answer = story.answer
  const hereHref = hereHrefOf(props.here, { productId, sku })
  const ahead = answer?.ahead ?? []
  const state = storyState({
    answer, error: story.error, shown: story.shown.length, ahead: ahead.length, chip,
    chipShown: filterByChip(story.shown, chip).length, chipAhead: aheadByChip(ahead, chip).length,
  })

  const header = !phone && (
    <div className={s.bar}>
      <h3 className={s.h3}>Supply story · {sku}</h3>
      <span className={s.muted}>every event that moved this SKU&apos;s supply, from all pages</span>
      <span className={s.grow} />
      <Button size="sm" onClick={props.onExport} heldReason={props.exporting ? 'Exporting…' : !answer ? 'The story is not read yet.' : null}>
        <Download size={14} aria-hidden /> Export CSV
      </Button>
    </div>
  )
  const card = phone && props.status && !props.status.notJudged && !props.status.error && (
    <SupplyCard layout="phone" status={props.status.status} loading={props.status.loading} linkAs={LINK} fbaMissing={props.status.fbaUnread ? 'not-read' : 'not-sold'} />
  )

  let body: ReactNode
  if (state === 'loading') body = <Loading />
  else if (state === 'failed') {
    body = (
      <div className={s.panel}>
        <div role="alert">
          <EmptyState icon={<AlertCircle size={20} aria-hidden />} title={READ_FAILED_TITLE} description={readFailedWords(story.error, story.errorAt, opts)}
            action={<Button size="sm" variant="primary" touch={phone} onClick={story.refresh} heldReason={story.reading ? 'Reading…' : null}><RefreshCw size={14} aria-hidden /> Try again</Button>} />
        </div>
      </div>
    )
  } else if (state === 'empty') {
    body = <div className={s.panel}><EmptyState icon={<History size={20} aria-hidden />} title={EMPTY_TITLE} description={EMPTY_WORDS} /></div>
  } else {
    const warn = warningBanner(answer!.warnings ?? [], answer!.total, story.updatedAt, opts)
    const groups = storyGroups(story.shown, ahead, chip, { ...opts, hereHref, newIds: story.newIds })
    const count = chipCount(answer, chip) ?? 0
    const loaded = chip === 'all' ? story.shown.length : filterByChip(story.shown, chip).length
    const remaining = Math.max(0, answer!.total - story.shown.length - story.incoming.length)
    const arrived = arrivedWords(story.incomingAt, opts)
    body = (
      <>
        <StoryChart phone={phone} days={props.days ?? null} error={props.daysError ?? null} />
        <Chips phone={phone} chip={chip} onChip={onChip} story={story} />
        {warn && (
          <Banner tone="warning" title={warn.title}
            action={<Button size="sm" touch={phone} onClick={story.refresh} heldReason={story.reading ? 'Reading…' : null}><RefreshCw size={14} aria-hidden /> Try again</Button>}>
            {warn.words}
          </Banner>
        )}
        {answer!.forecast === 'off' && (
          <Banner tone="info" title={FORECAST_OFF_TITLE} action={<Button asChild size="sm" touch={phone}><Link href={RULES_HREF}>Open Rules</Link></Button>}>
            {FORECAST_OFF_WORDS}
          </Banner>
        )}
        {story.incoming.length > 0 && (
          <div className={s.bar}>
            <span aria-live="polite"><Pill tone="info" dot onClick={story.showIncoming}>{newEventWords(story.incoming.length)}</Pill></span>
            {arrived && <span className={s.muted}>{arrived}</span>}
          </div>
        )}
        {state === 'filtered' ? (
          <div className={s.panel}>
            <EmptyState icon={<Filter size={20} aria-hidden />} title={filteredEmptyTitle(chip, story.range)} description={filteredEmptyWords(chip)}
              action={<>
                <Button size="sm" touch={phone} onClick={() => onChip('all')}>Show all events</Button>
                {story.range !== 365 && <Button size="sm" variant="link" touch={phone} onClick={() => story.setRange(365 as StoryRange)}>Last 365 days</Button>}
              </>} />
          </div>
        ) : (
          <SupplyStoryTimeline label={`Supply story ${sku}${chip === 'all' ? '' : ` · ${chipLabel(chip)}`}`} groups={toGroups(groups, phone)} />
        )}
        {(story.hasOlder || (!phone && loaded > 0)) && (
          <div className={s.foot}>
            {story.hasOlder && (
              <Button size="sm" touch={phone} onClick={story.loadOlder} heldReason={story.olderLoading ? 'Reading…' : null}>
                {olderButtonWords(chip, remaining)}
              </Button>
            )}
            {!phone && <span className={s.muted}>{shownWords(loaded, count, story.range)}</span>}
            {story.olderError && <span className={s.muted} role="status">{readFailedWords(story.olderError, null, opts)}</span>}
          </div>
        )}
      </>
    )
  }

  return (
    <div className={s.story}>
      {header}
      {props.exportError && <Banner tone="warning" title="The CSV could not be made">{props.exportError}</Banner>}
      {card}
      {body}
    </div>
  )
}

export interface SupplyStoryProps {
  productId: string
  sku: string
  layout?: 'auto' | 'phone'
  /** The window's own page (links back to it are left out). */
  here?: SupplyPage | null
  /** The area's event stream the window lives on: Outbound › FBA uses its own. Default inbound. */
  stream?: SupplyStream
}

/** The tab: the reads + the view. */
export function SupplyStory({ productId, sku, layout = 'auto', here = null, stream = 'inbound' }: SupplyStoryProps) {
  const phone = layout === 'phone'
  const story = useSupplyStory(productId, { stream })
  const status = useSupplyStatus(productId, { stream, enabled: phone })
  const read = usePolledList<SupplyDaysAnswer>({ url: daysUrl(productId, story.range), intervalMs: 300_000, invalidationTypes: ['stock.adjusted', 'inventory.stock_changed'] })
  // The days of another SKU or range are never drawn as this one's.
  const days = read.data && read.data.productId === productId && read.data.rangeDays === story.range && Array.isArray(read.data.days) ? read.data : null
  const [chip, setChip] = useState<StoryChip>('all')
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const onExport = () => {
    setExporting(true)
    setExportError(null)
    story.exportCsv(chip)
      .then((csv) => download(csvName(sku, chip, story.range), csv))
      .catch((e: unknown) => setExportError(readFailedWords(e instanceof Error ? e.message : String(e), Date.now())))
      .finally(() => setExporting(false))
  }
  return (
    <SupplyStoryView productId={productId} sku={sku} layout={layout} here={here} story={story} status={phone ? status : null}
      days={days} daysError={days ? null : read.error} chip={chip} onChip={setChip} onExport={onExport} exporting={exporting} exportError={exportError} />
  )
}
