'use client'

/**
 * ISR v2 ST-2 — above the sheet (board S01): the own-warehouse tiles and, apart with a lock, Amazon FBA · Shopify mirror ·
 * shared pool (never added together); lane F's "Supply status" ladder (X05: a part = the Status filter) and the "Needs a
 * look" chips with the "Supply desk" chip. On a phone (S01P) the own tiles sit in one sideways row, the kept-apart group folds into one
 * line with links, and the chips scroll sideways. The own tiles and the status chips are each ONE row that scrolls
 * sideways inside itself (ST-3 fix: the first card starts within 600 px at 390 px).
 */
import { Fragment, type ReactNode } from 'react'
import { AlertOctagon, ArrowLeftRight, ClipboardCheck, History, Lock, PackageOpen, PackageX, TrendingDown, XCircle, type LucideIcon } from 'lucide-react'
import { MetricStrip, Menu, type MenuItemDef, type Metric } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { withLock } from '../../../_shared/hidden/Hidden'
import { stockLink } from './overviewLinks'
import { tilesOf, type LookChip, type StockKpis, type Tile } from './overviewModel'
import s from './overview.module.css'

const TILE_LINKS: Record<string, () => string | null> = {
  reserved: () => stockLink('reserved'),
  inTransit: () => stockLink('transfers', { view: 'in-transit' }),
  value: () => stockLink('valuation'),
  fba: () => stockLink('amazonFba'),
}

const LOOK_ICON: Record<string, LucideIcon> = {
  recallsOpen: AlertOctagon, pushFailures: XCircle, stockoutRisk: TrendingDown, allocationGaps: ArrowLeftRight,
  unitsOnParents: PackageOpen, unitsOnDeleted: PackageX, countsOpen: ClipboardCheck, fbaChanges24h: History,
}

const ACCENT: Record<string, string> = { reserved: 'var(--nds-warning)', inTransit: 'var(--nds-primary)' }

function metric(t: Tile): Metric {
  const href = TILE_LINKS[t.id]?.() ?? null
  // The lock stands in the head of the group ("Kept apart"): in the tile it broke the name into two lines and pushed the number down.
  const base = { label: t.label, value: withLock(t.value), hint: t.hint, accent: ACCENT[t.id], title: t.locked ? `${t.label}: shown apart, never added to own stock` : undefined }
  return href ? { ...base, href } : base
}

export interface OverviewTilesProps {
  kpis: StockKpis | null
  warehouses: readonly string[]
  chips: readonly LookChip[]
  readFailed: boolean
  phone: boolean
  /** FBA v3 X05 (lane F): the supply ladder (the Status filter) and the "Supply desk" chip. */
  supply: { ladder: ReactNode; desk: ReactNode; deskItem: MenuItemDef | null }
}

export function OverviewTiles({ kpis, warehouses, chips, readFailed, phone, supply }: OverviewTilesProps) {
  const tiles = tilesOf(readFailed ? null : kpis, warehouses)
  const stage = supply.ladder
  const shown = phone ? [] : chips.slice(0, 4)
  const rest = phone ? [] : chips.slice(4)
  const look = !phone && (chips.length > 0 || supply.desk) && (
    <div className={s.look} aria-label="Needs a look">
      <span className={s.lookTitle}>Needs a look</span>
      {shown.map((c, i) => {
        const Icon = LOOK_ICON[c.id]
        return (
          <Fragment key={c.id}>
            {i === 3 && supply.desk}
            <Button size="sm" variant={c.tone === 'danger' ? 'danger-outline' : 'secondary'} asChild>
              <Link href={c.href}>{Icon && <Icon size={13} aria-hidden />} {c.label} <b>{c.count}</b></Link>
            </Button>
          </Fragment>
        )
      })}
      {shown.length < 4 && supply.desk}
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
    const lookItems = [...chips.map((c) => ({ id: c.id, label: `${c.label} · ${c.count}`, href: c.href })), ...(supply.deskItem ? [supply.deskItem] : [])]
    return (
      <>
        <div className={s.phoneTiles} role="group" aria-label="Own warehouses (scrolls sideways)">
          <MetricStrip size="sm" metrics={tiles.own.map((t) => ({ label: t.label, value: withLock(t.value) }))} />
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
