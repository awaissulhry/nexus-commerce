'use client'

/**
 * FBA home › SKUs view — the SKU window (`?sku=<sku>`, board F04FbaCalculator, spec P2 §B3). Replaces the old calculator
 * popup and the 11-column settings grid. A DetailModal over the list: Esc and Close close it, ▲ / ▼ walk the SKUs.
 *
 *   header   <title> · <sku> / Amazon IT pool · from IT-MAIN · rule IT · every brand / band · cover
 *            FBA stock · Product · Replenishment · ▲ n of N ▼ · ✕
 *   body     Runway (90 days, bands, target, the send, the cap) and its live line
 *            left:  Why N units (Waterfall) · Show the maths (the stored steps of today's read) · Amazon says vs ours
 *            right: the numbers · This SKU's rule (Edit the rule) · Last runs (stored numbers)
 *   footer   Close · Open the proposal (when an open proposal holds the SKU)
 *
 * FW-14 (board X13): two tabs. Overview starts with the M card "Supply status" (`SupplyCard`: the own lane and the Amazon
 * lane, one next step, its one button to the page that acts, its "Supply story" link), then the body above. The last tab,
 * "Supply story" (`&tab=supply`), mounts the shared `<SupplyStory here="outbound" stream="outbound" />`. The header's band
 * pill stays the FBA band; the card says the SKU's ladder status — two different questions, each said once.
 *
 * Nothing here writes: the rule is edited in the Rules view's window, the proposal is decided in Proposals; never an
 * Amazon FBA quantity.
 */
import type { ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'

import { RunwayChart } from '@/design-system/charts/runway'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Waterfall } from '@/design-system/charts/waterfall'
import { Disclosure, KeyValue, SummaryTable } from '@/design-system/components'
import { DetailModal, type DetailModalProps, type DetailNav } from '@/design-system/patterns'
import { Button, Pill, Tag } from '@/design-system/primitives'
import { SupplyCard, type SupplyLinkComponent } from '@/design-system/viz/supply'
import Link from '@/lib/workspaces/Link'

import { SupplyStory } from '../../../../_area/supply/SupplyStory'
import { useSupplyStatus } from '../../../../_area/supply/useSupplyStatus'
import { NEED_WATERFALL_GOOD } from '../fbaWaterfall'
import { fbaBandTone, fbaBandWords } from '../fbaBand'
import { COPY, NEW_RULE_HREF, SUPPLY_TAB, ruleHref, type LastRunRow, type WindowView } from './skusModel'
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
  /** The open proposal that holds the SKU: "Open the proposal". */
  proposalHref: string | null
  returnFocusTo?: DetailModalProps['returnFocusTo']
  /** The runway's day 0. */
  today: Date
  /** The tab: null = Overview, 'supply' = the Supply story (`&tab=supply`). */
  tab: typeof SUPPLY_TAB | null
  onTab: (tab: typeof SUPPLY_TAB | null) => void
  /** The M card's "Supply story" link (this window on its last tab). */
  storyHref: string
  phone: boolean
}

const n0 = (n: number) => Math.round(n).toLocaleString('en-GB')
const LINK = Link as unknown as SupplyLinkComponent

export const WINDOW_TABS = [{ id: 'overview', label: 'Overview' }, { id: SUPPLY_TAB, label: 'Supply story' }] as const

/** X13: "Supply status" first in the Overview — the M card; words instead when the SKU is not judged or not read. */
export function SupplyStatusBlock({ read, lanes, storyHref }: {
  read: Pick<ReturnType<typeof useSupplyStatus>, 'status' | 'loading' | 'notJudged' | 'error'>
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
    body = (
      <SupplyCard
        status={read.status}
        loading={read.loading || !read.status}
        lanes={{ OWN: { name: lanes.own }, FBA: { name: lanes.fba } }}
        storyHref={storyHref}
        linkAs={LINK}
      />
    )
  }
  return <section className={s.block} aria-label={named ? 'Supply status' : undefined}>{body}</section>
}

export function SkuWindow({ open, sku, view, loading, error, onRetry, nav, onClose, runs, runsError, proposalHref, returnFocusTo, today, tab, onTab, storyHref, phone }: SkuWindowProps) {
  const story = tab === SUPPLY_TAB
  const supply = useSupplyStatus(view?.productId ?? null, { enabled: open && !story, stream: 'outbound' })
  return (
    <DetailModal
      open={open}
      onClose={onClose}
      title={<span className={s.titleWrap}>{view?.title ?? sku ?? ''}</span>}
      subtitle={view?.subtitle}
      meta={view ? (
        <span className={s.meta}>
          {view.band ? <Pill tone={view.bandTone} dot size="sm">{view.bandText}</Pill> : <Pill tone="neutral" size="sm">{view.bandText}</Pill>}
          <Tag tone="neutral">{view.cover}</Tag>
        </span>
      ) : undefined}
      actions={view ? (
        <>
          <Button size="sm" asChild><Link href={view.links.fbaStock}><ExternalLink size={13} aria-hidden /> {COPY.fbaStock}</Link></Button>
          <Button size="sm" asChild><Link href={view.links.product}><ExternalLink size={13} aria-hidden /> {COPY.product}</Link></Button>
          <Button size="sm" asChild><Link href={view.links.replenishment}><ExternalLink size={13} aria-hidden /> {COPY.replenishment}</Link></Button>
        </>
      ) : undefined}
      nav={nav}
      tabs={view ? [...WINDOW_TABS] : undefined}
      activeTab={story ? SUPPLY_TAB : 'overview'}
      onTabChange={(id) => onTab(id === SUPPLY_TAB ? SUPPLY_TAB : null)}
      loading={loading}
      error={error ?? undefined}
      onRetry={onRetry}
      returnFocusTo={returnFocusTo}
      footer={(
        <>
          <Button className={s.footBtn} onClick={onClose}>{COPY.close}</Button>
          {proposalHref && <Button className={s.footBtn} variant="primary" asChild><Link href={proposalHref}>{COPY.openProposal}</Link></Button>}
        </>
      )}
    >
      {view && (story
        ? <SupplyStory productId={view.productId} sku={view.sku} here="outbound" stream="outbound" layout={phone ? 'phone' : 'auto'} />
        : (
          <div className={s.window}>
            <SupplyStatusBlock read={supply} lanes={view.supplyLanes} storyHref={storyHref} />
            <WindowBody view={view} runs={runs} runsError={runsError} today={today} />
          </div>
        ))}
    </DetailModal>
  )
}

/** The body: the runway across, then the why (left) and the numbers, rule and last runs (right); one column on a phone. */
export function WindowBody({ view, runs, runsError, today }: { view: WindowView; runs: LastRunRow[] | null; runsError: string | null; today: Date }) {
  const r = view.runway
  const versusMax = Math.max(view.versus.ours ?? 0, view.versus.amazon ?? 0, 1) / 0.85
  return (
    <div className={s.window}>
      <section className={s.block} aria-label={view.runwayTitle}>
        <h3 className={s.head}>{view.runwayTitle} <Tag tone="neutral">90 days</Tag></h3>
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
            horizon={90}
            startDate={today}
          />
        ) : <p className={s.muted}>{view.runwayEmpty}</p>}
      </section>

      <div className={s.cols}>
        <div className={s.col}>
          <section className={s.block} aria-label={view.whyTitle}>
            <h3 className={s.head}>{view.whyTitle} <Tag tone="neutral">Waterfall</Tag></h3>
            {view.waterfall
              ? <Waterfall label={view.whyTitle} steps={view.waterfall} format={n0} good={NEED_WATERFALL_GOOD} />
              : <p className={s.muted}>{view.whyEmpty}</p>}
            <Disclosure summary={COPY.showMaths}>
              <ol className={s.maths}>
                {view.maths.map((line, i) => <li key={i}>{line}</li>)}
              </ol>
              <p className={s.muted}>{view.mathsNote}</p>
            </Disclosure>
          </section>
          <section className={s.block} aria-label={COPY.versus}>
            <h3 className={s.head}>{COPY.versus}</h3>
            <StageBar
              variant="meter"
              label={COPY.versus}
              max={versusMax}
              segments={[{ id: 'ours', label: 'Ours', value: view.versus.ours ?? 0, tone: 'cat-1' }]}
              markers={view.versus.amazon !== null ? [{ at: view.versus.amazon, label: 'Amazon says' }] : []}
              words={view.versus.words}
              wordsText={view.versus.words}
            />
            <p className={s.muted}>{COPY.versusNote}</p>
          </section>
        </div>

        <div className={s.col}>
          <KeyValue items={view.facts.map((f) => ({ label: f.label, value: f.value }))} columns={2} dense />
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
      </div>
    </div>
  )
}
