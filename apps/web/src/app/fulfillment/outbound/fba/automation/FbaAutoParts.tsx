/**
 * Outbound › FBA automation — the page's parts that hold no state (boards F01FbaAutoHome, F01FbaAutoHomePhone,
 * F08FbaStates): the header's held buttons, the Today banner, the tiles, the Status card, the states' banners, the Rules
 * tab's empty state and the phone's held buttons. Exported for the markup test (Node, no clicks).
 *
 * Every Planned control is a held DS Button (aria-disabled + aria-description = the board's reason), never plain
 * disabled. The Level select is shown locked: a held button that reads "Level: OFF".
 */
import { ListChecks, Lock, OctagonX, Play, Plus, Settings } from 'lucide-react'

import { Banner, Card, EmptyState, KeyValue, MetricStrip, type Metric } from '@/design-system/components'
import { Button, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import {
  BAND_ACCENT, HELD, LAST_RUN, LINKS, PAGE_COPY, RULES_EMPTY, TODAY_BANNER, bandHint, countText,
  type BandCounts, type BandFilter, type StateBanner, type StatusItem,
} from './fbaAutoModel'
import type { FbaSendSettings } from '@nexus/shared/fba-send-qty'
import { AutoTodayBanner } from './AutoTodayBanner'
import s from './fbaAuto.module.css'

/** The header (desktop): Run now (dry run) · Emergency stop held; New rule opens the rule editor (held there). */
export function AutoActions() {
  return (
    <>
      <Button size="sm" heldReason={HELD.runNow}><Play size={13} aria-hidden /> {PAGE_COPY.runNow}</Button>
      <Button size="sm" variant="danger-outline" heldReason={HELD.stop}><OctagonX size={13} aria-hidden /> {PAGE_COPY.stop}</Button>
      <Button size="sm" variant="primary" asChild><Link href={LINKS.newRule}><Plus size={13} aria-hidden /> {PAGE_COPY.newRule}</Link></Button>
    </>
  )
}

/** The phone's two buttons under the drafts (board F01p): Dry run · Stop all, held. */
export function PhoneActions() {
  return (
    <div className={s.phoneActions}>
      <Button heldReason={HELD.runNow}><Play size={14} aria-hidden /> {PAGE_COPY.dryRun}</Button>
      <Button variant="danger-outline" heldReason={HELD.stop}><OctagonX size={14} aria-hidden /> {PAGE_COPY.stopAll}</Button>
    </div>
  )
}

/** What Nexus does today and what comes later (the board's mode banner, Today words). */
export function TodayBanner() {
  return <AutoTodayBanner title={TODAY_BANNER.title}>{TODAY_BANNER.text}</AutoTodayBanner>
}

/** A state of the page (F08): the cause in words and its one next step. */
export function StateBanners({ banners, onRetry, actionFor }: {
  banners: readonly StateBanner[]
  onRetry?: () => void
  /** The banner's link (FBA shipments, FBA restock) by its title; none → Read again when `onRetry`. */
  actionFor?: (banner: StateBanner) => { label: string; href: string } | null
}) {
  return (
    <>
      {banners.map((b) => {
        const link = actionFor?.(b) ?? null
        const action = link
          ? <Button size="sm" asChild><Link href={link.href}>{link.label}</Link></Button>
          : onRetry ? <Button size="sm" onClick={onRetry}>Read again</Button> : undefined
        return <Banner key={b.title} tone={b.tone} title={b.title} action={action}>{b.text}</Banner>
      })}
    </>
  )
}

/**
 * The tiles (board F01): Critical · High · Reorder point filter the SKUs tab; Drafts waiting opens its tab; Last run
 * (desktop only) says no rule has run. A count not read yet is "—". On a phone the tiles only show (no tabs there).
 */
export function AutoTiles({ counts, capped, settings, drafts, draftUnitsHint, band, onBand, onDrafts, phone }: {
  counts: BandCounts | null
  /** The SKU read stopped at its cap: the band counts are "at least" ("12+"). */
  capped?: boolean
  settings: FbaSendSettings | null
  drafts: number | null
  draftUnitsHint: string
  band: BandFilter | null
  onBand?: (band: BandFilter | null) => void
  onDrafts?: () => void
  phone?: boolean
}) {
  const tile = (id: BandFilter, label: string): Metric => {
    const base = { label, value: counts ? countText(counts[id], !!capped) : '—', hint: bandHint(id, settings), accent: BAND_ACCENT[id] }
    return phone || !onBand ? base : { ...base, onClick: () => onBand(band === id ? null : id), active: band === id }
  }
  const draftsTile: Metric = phone || !onDrafts
    ? { label: 'Drafts waiting', value: drafts === null ? '—' : String(drafts), hint: draftUnitsHint }
    : { label: 'Drafts waiting', value: drafts === null ? '—' : String(drafts), hint: draftUnitsHint, onClick: onDrafts }
  const metrics: Metric[] = [tile('critical', 'Critical'), tile('high', 'High'), tile('reorder', 'Reorder point'), draftsTile]
  if (!phone) metrics.push({ label: LAST_RUN.label, value: LAST_RUN.value, hint: LAST_RUN.hint, href: LINKS.runs })
  return <MetricStrip metrics={metrics} minTileWidth={140} linkAs={Link} />
}


/** The Status card (board F01 "Status"): Automation OFF with the Level shown locked; FBA settings opens its page. */
export function StatusCard({ items, phone }: { items: readonly StatusItem[]; phone?: boolean }) {
  return (
    <Card
      header="Status"
      headerAction={<Button size="sm" asChild><Link href={LINKS.settings}><Settings size={13} aria-hidden /> {PAGE_COPY.settings}</Link></Button>}
    >
      <KeyValue
        columns={3}
        phoneColumns={phone ? 2 : undefined}
        items={items.map((item) => ({
          label: item.label,
          value: item.label === 'Automation'
            ? (
              <span className={s.inline}>
                <Tag tone={item.tone ?? 'neutral'}>{item.value}</Tag>
                <Button size="sm" heldReason={HELD.level} aria-label="Level: Off"><Lock size={12} aria-hidden /> Level: Off</Button>
              </span>
            )
            : item.tone ? <Tag tone={item.tone}>{item.value}</Tag> : item.value,
          hint: item.hint,
        }))}
      />
    </Card>
  )
}

/** The Rules tab with no rule (F08 "No rules yet"): New rule opens the rule editor. */
export function RulesEmpty() {
  return (
    <EmptyState
      icon={<ListChecks size={20} aria-hidden />}
      title={RULES_EMPTY.title}
      description={RULES_EMPTY.description}
      action={<Button variant="primary" asChild><Link href={LINKS.newRule}><Plus size={14} aria-hidden /> {PAGE_COPY.newRule}</Link></Button>}
    />
  )
}
