import type { ComponentProps, CSSProperties } from 'react'
import { MetricStrip } from '@/design-system/components'
import { widthIn } from './room'
import './tiles.css'

/** A number as wide as its place: a long one takes a smaller letter, and never leaves its tile. */
export const Fig = ({ children }: { children: string }) => <span className="ads-m-fig" style={{ '--n': widthIn(children).toFixed(1) } as CSSProperties}>{children}</span>
export function Tiles({ metrics, ...rest }: ComponentProps<typeof MetricStrip>) {
  return <div className="ads-m-tiles"><MetricStrip {...rest} metrics={metrics.map((m) => (typeof m.value === 'number' || (typeof m.value === 'string' && !/[a-z]{4}/.test(m.value)) ? { ...m, value: <Fig>{typeof m.value === 'number' ? m.value.toLocaleString('en-GB') : m.value}</Fig> } : m))} /></div>
}
