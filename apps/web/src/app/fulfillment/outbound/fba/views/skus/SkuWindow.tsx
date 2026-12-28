'use client'

/**
 * FBA home › SKUs view — the SKU window v3 (`?sku=<sku>`, board F40FbaSkuWindowV3; before: F04FbaCalculator, X13). A
 * DetailModal over the list: Esc and Close close it, ▲ / ▼ walk the SKUs.
 *
 *   header   <title> · <sku> / Amazon IT · from IT-MAIN · rule <name> · <level> · ▲ n of N ▼ · ✕
 *   tabs     Overview · Forecast · Case pack · Supply story (`&tab=supply`, FW-14) · Runs (n)   (`&tab=`)
 *   Overview left:  Why N units · forecast send line (Waterfall) · the forecast facts · Amazon restock advice vs ours
 *            right: Supply status (the M card, FW-14: `SupplyStatusBlock`) · Runway and its line · Case pack
 *   Forecast the waterfall, the numbers today's read used and the stored steps
 *   Case pack the case card ("Edit on the product") and what the send packs
 *   Runs     this SKU's rule (Edit the rule) and its last runs (stored numbers)
 *   footer   Updated · live · Close · one primary step: Open the exception (`?exception=`, FW-22) · Open the proposal ·
 *            Open the booked send (`?plan=`)
 *
 * The card says the SKU's ladder status (X13); the waterfall and runway say the FBA numbers. Nothing here writes: the
 * rule is edited in the Rules view's window, the case pack on the product; never an Amazon FBA quantity.
 */
import type { ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'

import { RunwayChart } from '@/design-system/charts/runway'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Banner, Card, Disclosure, KeyValue, SummaryTable } from '@/design-system/components'
import { DetailModal, LiveNote, type DetailModalProps, type DetailNav } from '@/design-system/patterns'
import { Button, Pill, Tag } from '@/design-system/primitives'
import { SupplyCard, type SupplyLinkComponent } from '@/design-system/viz/supply'
import Link from '@/lib/workspaces/Link'

import { crossLinkHref } from '../../../../_area/links'
import { SupplyStory } from '../../../../_area/supply/SupplyStory'
import { useSupplyStatus } from '../../../../_area/supply/useSupplyStatus'
import { NEED_WATERFALL_GOOD } from '../fbaWaterfall'
import { fbaBandTone, fbaBandWords } from '../fbaBand'
import { useGet } from '../useGet'
import { COPY, NEW_RULE_HREF, SUPPLY_TAB, casePackRoute, caseWords, readCaseFacts, ruleHref, type LastRunRow, type SkuWindowTab, type WindowView } from './skusModel'
import { windowTabs, type SkuWindowAction } from './skusV3'
import s from './skus.module.css'

export interface SkuWindowProps {
  open: boolean
  /** The SKU asked for (the address). */
  sku: string | null
  view: WindowView | null
  loading: boolean
  /** The read failed, or the SKU is not in it: one sentence. */
  error: string | null
  onRetry?: () => void
  nav?: DetailNav
  onClose: () => void
  /** The last runs; null while read, a sentence when the read failed. */
  runs: LastRunRow[] | null
  runsError: string | null
  /** The footer's one primary step (an exception, the open proposal, the booked send); null = Close alone. */
  action: SkuWindowAction | null
  /** "Send 25 units" for this SKU (the footer's class); null = nothing to send. */
  send: ((className: string) => ReactNode) | null
  /** Why the press opened no send. */
  sendFailed: string | null
  returnFocusTo?: DetailModalProps['returnFocusTo']
  /** The runway's day 0, and when the numbers were read ("Updated 08:31 · live"). */
  today: Date
  /** The tab: null = Overview (`&tab=` forecast · case · supply · runs). */
  tab: SkuWindowTab | null
  onTab: (tab: SkuWindowTab | null) => void
  /** The M card's "Supply story" link (this window on its Supply story tab). */
  storyHref: string
  phone: boolean
}

const n0 = (n: number) => Math.round(n).toLocaleString('en-GB')
const LINK = Link as unknown as SupplyLinkComponent

/** The v3 tabs (F40), Supply story fourth; Runs counts the stored runs once read. */
export const WINDOW_TABS = windowTabs(null)

/** X13: "Supply status" first in the Overview — the M card; words instead when the SKU is not judged or not read. */
export function SupplyStatusBlock({ read, lanes, storyHref }: {
  read: Pick<ReturnType<typeof useSupplyStatus>, 'status' | 'loading' | 'notJudged' | 'fbaUnread' | 'error'>
  lanes: WindowView['supplyLanes']
  storyHref: string
}) {
  let body: ReactNode
  // The M card names itself ("Supply status" region); the block is named only when it holds words instead (one region).
  let named = true
  if (read.notJudged) body = <p className={s.muted}>Supply status: not judged yet (no sales or supplier yet).</p>
  else if (read.error && !read.status) body = <p className={s.muted}>Supply status could not be read ({read.error}). The rest of this window is today’s FBA numbers.</p>
  else {
    named = false
    // The status judges ONE Amazon pool; the lane carries that pool's name, never this window's market.
    const pool = read.status?.where.fba?.pool
    const judged = pool ? `Amazon · ${pool.market ?? pool.code}` : lanes.fba
    body = (
      <SupplyCard
        status={read.status}
        loading={read.loading || !read.status}
        lanes={{ OWN: { name: lanes.own }, FBA: { name: judged } }}
        fbaMissing={read.fbaUnread ? 'not-read' : 'not-sold'}
        storyHref={storyHref}
        linkAs={LINK}
      />
    )
  }
  return <section className={s.block} aria-label={named ? 'Supply status' : undefined}>{body}</section>
}

export function SkuWindow({ open, sku, view, loading, error, onRetry, nav, onClose, runs, runsError, action, send, sendFailed, returnFocusTo, today, tab, onTab, storyHref, phone }: SkuWindowProps) {
  const story = tab === SUPPLY_TAB
  const supply = useSupplyStatus(view?.productId ?? null, { enabled: open && !story, stream: 'outbound' })
  return (
    <DetailModal
      open={open}
      onClose={onClose}
      fixedHeight
      title={<span className={s.titleWrap}>{view ? <>{view.title.slice(0, -view.sku.length)}<span className={s.whole}>{view.sku}</span></> : sku ?? ''}</span>}
      subtitle={view?.subtitle}
      nav={nav}
      tabs={view ? windowTabs(runs ? runs.length : null) : undefined}
      activeTab={tab ?? 'overview'}
      onTabChange={(id) => onTab(id === 'overview' ? null : id as SkuWindowTab)}
      loading={loading}
      error={error ?? undefined}
      onRetry={onRetry}
      returnFocusTo={returnFocusTo}
      footer={(
        <>
          <LiveNote updatedAt={view ? today : null} live />
          <Button className={s.footBtn} onClick={onClose}>{COPY.close}</Button>
          <span className="grow" />
          {action && <Button className={s.footBtn} variant={action.card || !send ? 'primary' : 'secondary'} asChild><Link href={action.href}>{action.label}</Link></Button>}
          {!action?.card && send?.(s.footBtn)}
        </>
      )}
    >
      {sendFailed && <Banner tone="warning" title="No send was opened">{sendFailed}</Banner>}
      {view && (story
        ? <SupplyStory productId={view.productId} sku={view.sku} here="outbound" stream="outbound" layout={phone ? 'phone' : 'auto'} />
        : tab === 'forecast' ? <ForecastTab view={view} />
          : tab === 'case' ? <CasePackTab view={view} />
            : tab === 'runs' ? <RunsTab view={view} runs={runs} runsError={runsError} />
              : (
                <div className={s.cols}>
                  <div className={s.col}>
                    <WhyBlock view={view} />
                    <AdviceBlock view={view} />
                  </div>
                  <div className={s.col}>
                    <SupplyStatusBlock read={supply} lanes={view.supplyLanes} storyHref={storyHref} />
                    <RunwayBlock view={view} today={today} />
                    <CasePackCard view={view} />
                  </div>
                </div>
              ))}
    </DetailModal>
  )
}

/** Why N units · forecast send line: the waterfall, then the forecast facts under it. */
export function WhyBlock({ view }: { view: WindowView }) {
  return (
    <section className={s.block} aria-label={view.whyTitle}>
      <h3 className={s.head}>{view.whyTitle} <Tag tone="neutral">Waterfall</Tag></h3>
      {view.waterfall
        ? <Waterfall label={view.whyTitle.replace(/ · forecast send line$/, ` of ${view.sku}`)} steps={view.waterfall} format={n0} good={NEED_WATERFALL_GOOD} />
        : <p className={s.muted}>{view.whyEmpty}</p>}
      <KeyValue items={view.forecast} columns={2} dense />
    </section>
  )
}

/** Amazon restock advice vs ours: the meter (ours, Amazon's tick) and its note. */
export function AdviceBlock({ view }: { view: WindowView }) {
  const max = Math.max(view.versus.ours ?? 0, view.versus.amazon ?? 0, 1) / 0.85
  return (
    <section className={s.block} aria-label={COPY.versus}>
      <h3 className={s.head}>{COPY.versus}</h3>
      <StageBar
        variant="meter"
        label={COPY.versus}
        max={max}
        segments={[{ id: 'ours', label: 'Ours', value: view.versus.ours ?? 0, tone: 'cat-1' }]}
        markers={view.versus.amazon !== null ? [{ at: view.versus.amazon, label: 'Amazon says' }] : []}
        words={view.versus.words}
        wordsText={view.versus.words}
      />
      <p className={s.muted}>{view.adviceNote}</p>
      {/* Not on F40: the two page links the window had before v3 (F04). Nothing the window had may be lost. */}
      <div className={s.links}>
        <Button size="sm" variant="link" asChild><Link href={crossLinkHref('stockFba')}><ExternalLink size={13} aria-hidden /> FBA stock</Link></Button>
        <Button size="sm" variant="link" asChild><Link href={crossLinkHref('replenishFba')}><ExternalLink size={13} aria-hidden /> Replenishment</Link></Button>
      </div>
    </section>
  )
}

/** Runway · days of stock at Amazon, and its line. */
export function RunwayBlock({ view, today }: { view: WindowView; today: Date }) {
  const r = view.runway
  const line = view.runwayLine(today)
  return (
    <section className={s.block} aria-label={view.runwayTitle}>
      <h3 className={s.head}>{view.runwayTitle}</h3>
      {r ? (
        <RunwayChart
          className={s.runway}
          label={r.label}
          speed={r.speed}
          onHand={r.onHand}
          inbound={r.inbound}
          send={r.send}
          cap={r.cap}
          targetDays={r.targetDays}
          bands={r.bands}
          horizon={Math.max(65, r.targetDays + 14)}
          startDate={today}
        />
      ) : <p className={s.muted}>{view.runwayEmpty}</p>}
      {line && <p className={s.line}>{line}</p>}
    </section>
  )
}

/** The Case pack card: units a case, the case, the sealed cases at the From warehouse, the source; edited on the product. */
export function CasePackCard({ view }: { view: WindowView }) {
  const c = view.casePack
  const saved = useGet(casePackRoute(view.productId), readCaseFacts)
  return (
    <Card
      padded
      header="Case pack"
      headingLevel={3}
      headerAction={<Button size="sm" variant="link" asChild><Link href={c.productHref}><ExternalLink size={13} aria-hidden /> Edit on the product</Link></Button>}
    >
      <KeyValue
        columns={2}
        dense
        items={[
          { label: 'Units a case', value: c.units },
          { label: 'Case', value: caseWords(saved) },
          { label: `Sealed cases at ${c.fromCode}`, value: c.sealed },
          { label: 'Source', value: c.source },
        ]}
      />
    </Card>
  )
}

/** Forecast: the waterfall, the numbers today's read used and the stored steps. */
export function ForecastTab({ view }: { view: WindowView }) {
  return (
    <div className={s.cols}>
      <div className={s.col}>
        <WhyBlock view={view} />
      </div>
      <div className={s.col}>
        <KeyValue items={view.facts.map((f) => ({ label: f.label, value: f.value }))} columns={2} dense />
        <Disclosure summary={COPY.showMaths}>
          <ol className={s.maths}>
            {view.maths.map((line, i) => <li key={i}>{line}</li>)}
          </ol>
          <p className={s.muted}>{view.mathsNote}</p>
        </Disclosure>
      </div>
    </div>
  )
}

/** Case pack: the card, and what the send packs. */
export function CasePackTab({ view }: { view: WindowView }) {
  const free = view.facts.find((f) => f.label === `${view.casePack.fromCode} free`)
  const packs = view.waterfall?.find((w) => w.id === 'ours')?.label.replace(/^= Ours( · )?/, '') || 'nothing to send'
  return (
    <div className={s.cols}>
      <div className={s.col}><CasePackCard view={view} /></div>
      <div className={s.col}>
        <KeyValue dense items={[{ label: 'The send packs', value: packs }, ...(free ? [{ label: free.label, value: free.value }] : [])]} />
      </div>
    </div>
  )
}

/** Runs: this SKU's rule and its last runs (stored numbers). */
export function RunsTab({ view, runs, runsError }: { view: WindowView; runs: LastRunRow[] | null; runsError: string | null }) {
  return (
    <div className={s.window}>
      <section className={s.block} aria-label="This SKU’s rule">
        {view.rule ? (
          <>
            <div className={s.headRow}>
              <h3 className={s.head}>{view.rule.heading}</h3>
              <Button size="sm" variant="link" asChild><Link href={ruleHref(view.rule.id)}>{COPY.editRule}</Link></Button>
            </div>
            <p className={s.line}>{view.rule.line}</p>
          </>
        ) : (
          <div className={s.headRow}>
            <p className={s.line}>{view.noRule}</p>
            <Button size="sm" variant="link" asChild><Link href={NEW_RULE_HREF}>{COPY.makeRule}</Link></Button>
          </div>
        )}
      </section>
      <section className={s.block} aria-label={COPY.lastRuns}>
        <h3 className={s.head}>{COPY.lastRuns}</h3>
        {runsError ? <p className={s.muted}>{runsError}</p>
          : !runs ? <p className={s.muted}>Reading…</p>
            : runs.length === 0 ? <p className={s.muted}>No run has looked at this SKU in the last 60 days.</p>
              : (
                <SummaryTable
                  label={COPY.lastRuns}
                  columns={['Run', 'Band', 'Cover', 'Need', 'Ours', 'Decision']}
                  align={['left', 'left', 'right', 'right', 'right', 'left']}
                  widths={['14%', '18%', '12%', '11%', '11%', undefined]}
                  density="roomy"
                  stackOnPhone
                  rows={runs.map((l) => ({
                    id: l.id,
                    cells: [
                      l.run,
                      l.band ? <Pill tone={fbaBandTone(l.band)} dot size="sm">{fbaBandWords(l.band)}</Pill> : '—',
                      l.cover,
                      l.need,
                      l.ours,
                      <Pill key="d" tone={l.tone} size="sm" truncate title={l.decision}>{l.decision}</Pill>,
                    ],
                  }))}
                />
              )}
      </section>
    </div>
  )
}

/** Every part of the window's tabs but the Supply story, one under the other (the markup tests read it). */
export function WindowBody({ view, runs, runsError, today }: { view: WindowView; runs: LastRunRow[] | null; runsError: string | null; today: Date }) {
  return (
    <div className={s.window}>
      <AdviceBlock view={view} />
      <RunwayBlock view={view} today={today} />
      <CasePackCard view={view} />
      <ForecastTab view={view} />
      <RunsTab view={view} runs={runs} runsError={runsError} />
    </div>
  )
}
