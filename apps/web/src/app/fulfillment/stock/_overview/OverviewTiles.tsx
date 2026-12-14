'use client'

/**
 * ISR v2 ST-2 — above the sheet (board S01): the own-warehouse tiles and, apart with a lock, Amazon FBA · Shopify mirror ·
 * shared pool (never added together); the "Stock status" bar (a part = the Status filter; severe said in words, S14) and
 * the "Needs a look" chips. On a phone (S01P) the own tiles sit in one sideways row, the kept-apart group folds into one
 * line with links, and the chips scroll sideways. The own tiles and the status chips are each ONE row that scrolls
 * sideways inside itself (ST-3 fix: the first card starts within 600 px at 390 px).
 */
import { Fragment, type ReactNode } from 'react'
import { AlertOctagon, ArrowLeftRight, ClipboardCheck, History, Lock, TrendingDown, XCircle, type LucideIcon } from 'lucide-react'
import { MetricStrip, Menu, type MenuItemDef, type Metric } from '@/design-system/components'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import type { StockStatus } from '../_lib/stockParams'
import { stockLink } from './overviewLinks'
import { statusBar, tilesOf, type LookChip, type StockKpis, type Tile } from './overviewModel'
import s from './overview.module.css'

const TILE_LINKS: Record<string, () => string | null> = {
  reserved: () => stockLink('reserved'),
  inTransit: () => stockLink('transfers', { view: 'in-transit' }),
  value: () => stockLink('valuation'),
  fba: () => stockLink('amazonFba'),
}

const LOOK_ICON: Record<string, LucideIcon> = {
  recallsOpen: AlertOctagon, pushFailures: XCircle, stockoutRisk: TrendingDown, allocationGaps: ArrowLeftRight,
  countsOpen: ClipboardCheck, fbaChanges24h: History,
}

const ACCENT: Record<string, string> = { reserved: 'var(--nds-warning)', inTransit: 'var(--nds-primary)' }

function metric(t: Tile): Metric {
  const href = TILE_LINKS[t.id]?.() ?? null
  const label = t.locked ? <span className={s.lockLabel}><Lock size={12} aria-hidden />{t.label}</span> : t.label
  const base = { label, value: t.value, hint: t.hint, accent: ACCENT[t.id], title: t.locked ? `${t.label}: shown apart, never added to own stock` : undefined }
  return href ? { ...base, href } : base
}

export interface OverviewTilesProps {
  kpis: StockKpis | null
  warehouses: readonly string[]
  /** The Status filter (one pick). */
  status: StockStatus | null
  onStatus: (status: StockStatus | null) => void
  chips: readonly LookChip[]
  readFailed: boolean
  phone: boolean
  /** FBA v3 X05 (lane F): the supply ladder in place of the stock status bar, and the "Supply desk" chip. */
  supply?: { ladder: ReactNode; desk: ReactNode; deskItem: MenuItemDef | null }
}

export function OverviewTiles({ kpis, warehouses, status, onStatus, chips, readFailed, phone, supply }: OverviewTilesProps) {
  const tiles = tilesOf(readFailed ? null : kpis, warehouses)
  const bar = kpis && !readFailed ? statusBar(kpis) : null
  const barSummary = bar ? (
    <>
      <b>{bar.total.toLocaleString('en-GB')}</b> SKUs on own shelves · <span className={s.severe}>{bar.out.toLocaleString('en-GB')} out ({bar.outPct} %)</span>
      {bar.severe && <span className={s.severe}> · severe: a quarter or more is out</span>}
    </>
  ) : readFailed ? 'Not read' : 'Reading…'
  const stage = supply ? supply.ladder : (
    <StageBar
      label="Stock status"
      title="Stock status"
      summary={barSummary}
      summaryTitle={bar?.summary}
      noun="SKUs"
      status={bar ? 'ready' : readFailed ? 'failed' : 'loading'}
      segments={(bar?.parts ?? []).map((p) => ({ id: p.id, label: p.label, value: p.value, tone: p.tone, heldReason: `No ${p.label.toLowerCase()} SKUs` }))}
      selected={status}
      onSelect={(id) => onStatus((id as StockStatus | null) ?? null)}
      // S01P: on a phone the chips sit in ONE row that scrolls sideways (never cut, never wrapped), with their shares.
      phone="scroll"
      size={phone ? 'sm' : undefined}
    />
  )
  const shown = phone ? [] : chips.slice(0, 4)
  const rest = phone ? [] : chips.slice(4)
  const look = !phone && (chips.length > 0 || supply?.desk) && (
    <div className={s.look} aria-label="Needs a look">
      <span className={s.lookTitle}>Needs a look</span>
      {shown.map((c, i) => {
        const Icon = LOOK_ICON[c.id]
        return (
          <Fragment key={c.id}>
            {i === 3 && supply?.desk}
            <Button size="sm" variant={c.tone === 'danger' ? 'danger-outline' : 'secondary'} asChild>
              <Link href={c.href}>{Icon && <Icon size={13} aria-hidden />} {c.label} <b>{c.count}</b></Link>
            </Button>
          </Fragment>
        )
      })}
      {shown.length < 4 && supply?.desk}
      {rest.length > 0 && (
        <Menu
          label={`+${rest.length} more`}
          align="right"
          triggerProps={{ className: 'nds-btn sm' }}
          items={rest.map((c) => ({ id: c.id, label: `${c.label} · ${c.count}`, href: c.href }))}
        />
      )}
    </div>
  )

  if (phone) {
    const apart = tiles.apart
    const looks = chips.reduce((sum, c) => sum + c.count, 0)
    const lookItems = [...chips.map((c) => ({ id: c.id, label: `${c.label} · ${c.count}`, href: c.href })), ...(supply?.deskItem ? [supply.deskItem] : [])]
    return (
      <>
        <div className={s.phoneTiles} role="group" aria-label="Own warehouses (scrolls sideways)">
          <MetricStrip size="sm" metrics={tiles.own.map((t) => ({ label: t.label, value: t.value }))} />
        </div>
        <div className={s.apartLine}>
          <Lock size={12} aria-hidden /> <b>Kept apart:</b>
          {apart.map((t) => {
            const href = TILE_LINKS[t.id]?.() ?? null
            const words = `${t.id === 'fba' ? 'FBA' : t.id === 'mirror' ? 'Shopify' : 'Pool'} ${t.value}`
            return href ? <Link key={t.id} href={href} className={s.apartLink}>{words}</Link> : <span key={t.id}>{words}</span>
          })}
        </div>
        {lookItems.length > 0 && (
          <div className={s.phoneChips}>
            <Menu
              touch
              label={<><AlertOctagon size={13} aria-hidden /> Needs a look <b>{looks}</b></>}
              triggerProps={{ className: 'nds-btn danger-outline sm touch', 'aria-label': `Needs a look: ${looks}` }}
              items={lookItems}
            />
          </div>
        )}
        {stage}
      </>
    )
  }

  return (
    <>
      <div className={s.tiles}>
        <section className={s.group} aria-label="Own warehouses">
          <span className={s.groupHead}>Own warehouses</span>
          <MetricStrip metrics={tiles.own.map(metric)} linkAs={Link} minTileWidth={120} />
        </section>
        <section className={`${s.group} ${s.apart}`} aria-label="Kept apart, never added to own stock">
          <span className={s.groupHead}><Lock size={12} aria-hidden /> Kept apart · never added to own stock</span>
          <MetricStrip metrics={tiles.apart.map(metric)} linkAs={Link} minTileWidth={120} />
        </section>
      </div>
      <div className={s.statusRow}>
        {stage}
        {look}
      </div>
    </>
  )
}
