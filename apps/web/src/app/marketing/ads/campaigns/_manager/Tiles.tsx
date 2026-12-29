'use client'

/** The numbers above a list: a value, its change against the days before, its small line; a press puts it in the graph. */
import { memo } from 'react'
import { MetricStrip } from '@/design-system/components'
import { Skeleton, Tooltip } from '@/design-system/primitives'
import { change as changeWords } from './format'
import { Figure } from './parts'
import type { MetricKey, Tile } from './overview'

export const NONE: MetricKey[] = []
export const Tiles = memo(function Tiles({ tiles, days, on, onPress, width = 170 }: { width?: number; tiles: readonly Tile[]; days: number | null; on: readonly MetricKey[]; onPress: (key: MetricKey) => void }) {
  return (
    <div className="am-tilebox" data-n={tiles.length}><MetricStrip minTileWidth={width} metrics={tiles.map((t) => ({
      label: t.label, value: <Figure>{t.value}</Figure>, accent: t.accent, hint: t.hint, active: on.includes(t.key), ...(t.values.length ? { trend: { values: t.values, label: `${t.label}, each day` } } : {}),
      ...(t.change ? { delta: { value: <Tooltip label={days ? `Against the ${days} days before` : 'Against the days before'} portal><span className={`am-chg${t.change.good == null ? '' : t.change.good ? ' good' : ' bad'}`}>{t.change.by >= 0 ? '↗' : '↘'}{changeWords(t.change.by, t.change.unit)}</span></Tooltip>, tone: 'neutral' as const } } : {}),
      ...(t.graph ? { title: 'Press to see it in the graph', onClick: () => onPress(t.key) } : {}),
    }))} /></div>
  )
})
/** The same room while they are read. */
export const TilesReading = ({ n = 5 }: { n?: number }) => <div className="am-tiles" role="status" aria-label="Reading the numbers">{Array.from({ length: n }, (_, i) => <span key={i}><Skeleton width="60%" /><Skeleton width="45%" height={22} /><Skeleton width="80%" /><Skeleton width="100%" height={30} /></span>)}</div>
