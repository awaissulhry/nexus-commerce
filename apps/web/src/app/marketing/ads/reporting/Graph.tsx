'use client'

/** The picture of Reporting: two numbers over the days, the choice of the two, and the change at the foot of a tile. */
import dynamic from 'next/dynamic'
import type { ComponentProps } from 'react'
import { Listbox } from '@/design-system/components'
import type { PerformanceGraph } from '@/design-system/components/PerformanceGraph'
import { Skeleton } from '@/design-system/primitives'
import type { AddressChange } from '../_today/useAddress'
import { change } from '../campaigns/_manager/format'
import type { By } from './businessSums'

type Props = Omit<ComponentProps<typeof PerformanceGraph>, 'data'>
const Drawn = dynamic(() => import('@/design-system/components/PerformanceGraph').then((m) => m.PerformanceGraph), { ssr: false, loading: () => <Skeleton height={236} /> })
/** A day without a number has none in the data, so it is a gap and never a 0. */
export const Graph = ({ data, ...rest }: Props & { data: ReadonlyArray<Record<string, unknown>> }) => <Drawn {...rest} data={data.map((r) => Object.fromEntries(Object.entries(r).filter((x): x is [string, string | number] => typeof x[1] === 'number' || typeof x[1] === 'string')))} />
export const TwoLines = ({ l, r, options, put }: { l: string; r: string; options: Array<{ value: string; label: string }>; put: (change: AddressChange) => void }) => <div className="ads-row tight"><Listbox size="sm" width={166} ariaLabel="Left number" value={l} onChange={(v) => put({ line: v })} options={options} /><span className="ads-muted">and</span><Listbox size="sm" width={166} ariaLabel="Right number" value={r} onChange={(v) => put({ line2: v })} options={options} /></div>
/** A change as the foot of a tile. `up`: more is good, less is bad; null: neither. */
export const delta = (c: By | null, up: boolean | null) => (c ? { value: change(c.by, c.unit), tone: up === null || Math.abs(c.by) < 0.05 ? ('neutral' as const) : (c.by > 0) === up ? ('positive' as const) : ('negative' as const) } : undefined)
