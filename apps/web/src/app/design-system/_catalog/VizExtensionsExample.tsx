'use client'
import { useState } from 'react'
import { MetricStrip } from '@/design-system/components'
import { DayBars } from '@/design-system/charts/day-bars'
import { MilestoneTracker } from '@/design-system/components/MilestoneTracker'
import { LimitMeter } from '@/design-system/components/LimitMeter'
import { DueCell } from '@/design-system/components/DueCell'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'

/**
 * Outbound visual pass D3 + the FilterBar chips (2026-12-14; boards V00VizParts and V02FilterChips): the additive
 * extensions of existing parts — MetricStrip `trend`, DayBars `keys` + `parts` + `onPick`, MilestoneTracker `since` /
 * `late` / `yourTurn`, LimitMeter `size="lg"`, DueCell `variant="bar"`, FilterBar `layout="chips"` with a Sort chip.
 * Verify in light and dark, at 1440 and 390 px (the chips turn into "Filters (n)"). Keyboard: Tab to the day bars (one
 * stop; ← → move, Enter / Space pick, press again clears); each chip is one stop (Enter / ↓ opens, Esc closes,
 * Backspace clears a pressed chip); Clear is held while nothing is set.
 */
const SHIPPED = [15, 12, 19, 9, 0, 12, 16, 21, 16, 13, 6, 18, 17, 21]
const LATE = [1, 0, 2, 0, 0, 1, 0, 3, 1, 0, 0, 1, 0, 1]
const DAYS = SHIPPED.map((n, i) => {
  const day = `${26 + i > 30 ? 26 + i - 30 : 26 + i} ${26 + i > 30 ? 'Dec' : 'Nov'}`
  return { id: `d${i}`, value: n, label: `${day}: ${n} shipped, ${LATE[i]} late`, parts: { onTime: n - LATE[i], late: LATE[i] } }
})
const KEYS = [{ id: 'onTime', label: 'On time', tone: 'cat-1' }, { id: 'late', label: 'Late', tone: 'bad' }]
const NOW = '2026-12-14T12:00:00Z'
const TODAY = '2026-12-14'

const box = { border: '1px solid var(--nds-border)', borderRadius: 'var(--nds-radius-lg)', padding: 'var(--nds-space-12)', minWidth: 0 } as const

export function VizExtensionsExample() {
  const [day, setDay] = useState<string | null>('d7')
  const [channel, setChannel] = useState<string[]>(['amazon', 'ebay'])
  const [market, setMarket] = useState<string[]>([])
  const [due, setDue] = useState('')
  const [created, setCreated] = useState<[string, string]>(['', ''])
  const [sort, setSort] = useState('shipBy')
  const dimensions: FilterDimension[] = [
    { key: 'channel', label: 'Channel', kind: 'multiselect', value: channel, onChange: setChannel,
      options: [{ value: 'amazon', label: 'Amazon', count: 5 }, { value: 'ebay', label: 'eBay', count: 3 }, { value: 'shopify', label: 'Shopify', count: 3 }, { value: 'etsy', label: 'Etsy', count: 1 }] },
    { key: 'market', label: 'Market', kind: 'multiselect', value: market, onChange: setMarket,
      options: [{ value: 'IT', label: 'IT' }, { value: 'DE', label: 'DE' }, { value: 'FR', label: 'FR' }, { value: 'ES', label: 'ES' }] },
    { key: 'due', label: 'Due', kind: 'listbox', value: due, onChange: setDue, placeholder: 'Any',
      options: [{ value: 'overdue', label: 'Overdue', count: 2 }, { value: 'today', label: 'Today', count: 4 }, { value: 'tomorrow', label: 'Tomorrow', count: 3 }] },
    { key: 'created', label: 'Created', kind: 'dateRange', from: created[0], to: created[1], onChange: (a, b) => setCreated([a, b]) },
  ]
  const active = dimensions.filter((d) => (d.kind === 'multiselect' ? d.value.length : d.kind === 'dateRange' ? d.from || d.to : d.kind === 'listbox' ? d.value : false)).length
  const clear = () => { setChannel([]); setMarket([]); setDue(''); setCreated(['', '']) }

  return (
    <div id="viz-extensions-example" style={{ display: 'grid', gap: 'var(--nds-space-14)', maxWidth: 1100, marginBottom: 'var(--nds-space-18)' }}>
      <h3 style={{ margin: 0, fontSize: 15 }}>Data-viz extensions (D3) and filter chips</h3>

      <MetricStrip minTileWidth={200} metrics={[
        { label: 'Shipped · 14 days', value: '212', delta: { value: '+8%', positive: true }, trend: { values: SHIPPED, label: 'Shipped per day, 14 days' } },
        { label: 'Late rate', value: '4.2%', delta: { value: '−1.1 pt', positive: true }, trend: { values: LATE, label: 'Late per day, 14 days' } },
        { label: 'Median time to ship', value: '19 h', hint: 'No trend: the tile is unchanged' },
        { label: 'Cost per parcel', value: '—', hint: 'Not read: no trend' },
      ]} />

      <div style={box}>
        <DayBars label="Shipped per day, on time and late" days={DAYS} keys={KEYS} onPick={setDay} active={day}
          start="26 Nov" end="Today" height={140} />
        <p style={{ margin: 0, fontSize: 12, color: 'var(--nds-text-2)' }}>Picked: {day ? DAYS.find((d) => d.id === day)?.label : 'none'}</p>
      </div>

      <div style={{ display: 'grid', gap: 'var(--nds-space-12)', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        <div style={box}>
          <MilestoneTracker layout="horizontal" label="Where it is" steps={[
            { id: 'p', label: 'Packed', state: 'done', date: '7 Dec' },
            { id: 'l', label: 'Label', state: 'done', date: '7 Dec' },
            { id: 's', label: 'Shipped', state: 'done', date: '7 Dec' },
            { id: 'f', label: 'First scan', state: 'current', since: '51 h in this step', late: 'Late: 27 h over 24 h' },
            { id: 'd', label: 'Delivered', state: 'todo', expected: '10 Dec' },
          ]} />
        </div>
        <div style={box}>
          <MilestoneTracker layout="horizontal" label="FBA shipment FBA19X7K2M" steps={[
            { id: 'dr', label: 'Draft', state: 'done', date: '4 Dec' },
            { id: 'pl', label: 'Placement', state: 'done', date: '5 Dec' },
            { id: 'lb', label: 'Labels + boxes', state: 'current', yourTurn: true, since: '2 d 4 h in this step' },
            { id: 'sh', label: 'Shipped', state: 'todo', yourTurn: true },
            { id: 'rc', label: 'Receiving', state: 'todo' },
          ]} />
        </div>
        <div style={{ ...box, display: 'grid', gap: 'var(--nds-space-12)' }}>
          <MilestoneTracker layout="compact" label="Where it is" steps={[
            { id: 'p', label: 'Packed', state: 'done', date: '9 Dec' }, { id: 'l', label: 'Label', state: 'done', date: '9 Dec' },
            { id: 's', label: 'Shipped', state: 'current', since: '6 h' }, { id: 'f', label: 'First scan', state: 'todo' },
            { id: 'd', label: 'Delivered', state: 'todo', expected: '11 Dec' },
          ]} />
          <MilestoneTracker layout="compact" label="Where it is" steps={[
            { id: 'p', label: 'Packed', state: 'done', date: '7 Dec' }, { id: 'l', label: 'Label', state: 'done', date: '7 Dec' },
            { id: 's', label: 'Shipped', state: 'done', date: '7 Dec' }, { id: 'f', label: 'First scan', state: 'current', late: 'Late: 51 h' },
            { id: 'd', label: 'Delivered', state: 'todo', expected: '10 Dec' },
          ]} />
        </div>
        <div style={box}>
          <MilestoneTracker layout="vertical" label="Where it is" steps={[
            { id: 'p', label: 'Packed', state: 'done', date: '7 Dec' }, { id: 's', label: 'Shipped', state: 'done', date: '7 Dec' },
            { id: 'f', label: 'First scan', state: 'current', since: '51 h in this step', late: 'Late: 27 h over 24 h' },
            { id: 'd', label: 'Delivered', state: 'todo', expected: '10 Dec' },
          ]} />
        </div>
      </div>

      <div style={{ display: 'grid', gap: 'var(--nds-space-12)', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        <div style={box}>
          <LimitMeter size="lg" label="Parcel weight · 402-8812345-1102231" value={2.31} nominal={2.2} minus={0.55} plus={0.55} unit="kg"
            scale={['0.82 kg', '×0.75 · 1.65', '2.20', '×1.25 · 2.75', '3.58 kg']} labels={{ nominal: () => '2.20 kg expected · ±25 %' }} />
        </div>
        <div style={box}>
          <LimitMeter size="lg" label="Parcel weight · 402-8812345-1102231" value={3.12} nominal={2.2} minus={0.55} plus={0.55} unit="kg"
            scale={['0.82 kg', '×0.75 · 1.65', '2.20', '×1.25 · 2.75', '3.58 kg']} labels={{ nominal: () => '2.20 kg expected · ±25 %', overBy: () => 'Too heavy: check the parcel' }} />
        </div>
      </div>

      <div style={{ ...box, display: 'grid', gap: 'var(--nds-space-8)', justifyItems: 'start' }}>
        <DueCell variant="bar" now={NOW} today={TODAY} value={{ due: '2026-12-10T08:00:00Z' }} />
        <DueCell variant="bar" now={NOW} today={TODAY} value={{ due: '2026-12-13T15:00:00Z' }} />
        <DueCell variant="bar" now={NOW} today={TODAY} value={{ due: '2026-12-14T15:00:00Z' }} />
        <DueCell variant="bar" now={NOW} today={TODAY} value={{ due: '2026-12-15T09:00:00Z' }} />
        <DueCell variant="bar" now={NOW} today={TODAY} value={null} labels={{ none: 'No ship-by date' }} />
      </div>

      <div style={{ border: '1px solid var(--nds-border)', borderRadius: 'var(--nds-radius-lg)', overflow: 'hidden' }}>
        <GridToolbar count={<><b>{active ? 2 : 12}</b> of 12 orders</>} wrap>
          <FilterBar layout="chips" dimensions={dimensions} onClear={clear} activeCount={active}
            sort={{ value: sort, onChange: setSort, options: [
              { value: 'shipBy', label: 'Ship by, soonest first', short: 'Ship by ↑' },
              { value: 'value', label: 'Value, highest first', short: 'Value ↓' },
            ] }} />
        </GridToolbar>
      </div>
    </div>
  )
}
