'use client'

import type { ReactNode } from 'react'
import { ChartColumn, Check, Hourglass, Lock, TriangleAlert } from 'lucide-react'
import { KpiTile, KpiTiles } from '../../kpi-tile/KpiTile'
import type { Translate } from '../../i18n/messages'
import type { Locale } from '../../i18n/locales'
import { formatNumber } from '../../i18n/format'
import { euroWords } from '../decimal-sum'
import { kpiTilesOf, type KpiTile as PriceKpi, type PriceTab, type PricesDoor } from '../model'
import type { PricesRead } from '../schema'

/** Each tile's icon (prototype js/sheet.js:234: alert · hourglass · check · chart · lock), a lucide icon. */
const ICON: Readonly<Record<PriceKpi['id'], ReactNode>> = Object.freeze({
  neq: <TriangleAlert />,
  open: <Hourglass />,
  eq: <Check />,
  own: <ChartColumn />,
  official: <Lock />,
})

/**
 * owr-s4-13 (look S4 K3) — the five KPI tiles above the Prices sheet as the design draws them (lib/kpi-tile; prototype js/sheet.js:233-234
 * `pricesPage` `k(…)`): the icon tile in the tile's tone, the big number, the words UNDER it, a coloured left border; the three counts
 * (Not equal red · Not priced yet yellow · Equal emerald) are buttons that filter (pressed = the open tab), the customer's own total
 * (emerald, chart) and the official total (violet, lock) only count. The words follow the count: "1 Line not equal" (ICU plural, en + it).
 * Money in Decimal words (`euroWords`), never a float sum.
 */
export function PriceKpis({ kpis, door, tab, onTab, t, locale }: { kpis: PricesRead['kpis']; door: PricesDoor; tab: PriceTab; onTab: (tab: PriceTab) => void; t: Translate; locale: Locale }) {
  return (
    <KpiTiles>
      {kpiTilesOf(kpis, door).map((tile) => {
        const value = tile.amount !== undefined ? euroWords(tile.amount, locale) : formatNumber(tile.count ?? 0, locale)
        const label = t(tile.key, tile.count === undefined ? undefined : { count: tile.count })
        const filters = tile.tab
        return filters ? (
          <KpiTile key={tile.id} tone={tile.tone} icon={ICON[tile.id]} value={value} label={label} pressed={tab === filters} onClick={() => onTab(filters)} />
        ) : (
          <KpiTile key={tile.id} tone={tile.tone} icon={ICON[tile.id]} value={value} label={label} />
        )
      })}
    </KpiTiles>
  )
}
