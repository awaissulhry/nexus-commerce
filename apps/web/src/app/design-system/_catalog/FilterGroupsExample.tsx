'use client'

import { useId, useState } from 'react'
import { MultiSelect } from '@/design-system/components'
import { FilterBar, FilterField } from '@/design-system/patterns'
import { SegmentedControl } from '@/design-system/primitives'

/*
 * 2026-12-24 — a long list in groups (`MultiSelect` option `group`), a control that stays in the filter panel's head
 * (`FilterBar headEnd`) and an option's amount (`FilterBarOption count` as words).
 * Verify, light and dark at 1440 and 390: the heading "Europe" ticks and unticks all of its markets and draws the dash when
 * only some are ticked; typing in the search shows one flat list; Space on a heading works; the switch "Together / By
 * market" stays in the head when the panel is hidden; "€1,240" stands at the right end of its row.
 */
const MARKETS = [
  ['IT', 'Italy', 'Europe'], ['DE', 'Germany', 'Europe'], ['FR', 'France', 'Europe'], ['ES', 'Spain', 'Europe'],
  ['PL', 'Poland', 'Europe'], ['US', 'United States', 'America'], ['CA', 'Canada', 'America'], ['JP', 'Japan', 'Asia'],
].map(([value, label, group]) => ({ value: value!, label: label!, group: group! }))
const SHOPS = [{ value: 'a', label: 'First shop', count: '€1,240' }, { value: 'b', label: 'Second shop', count: '€86' }, { value: 'c', label: 'Third shop', count: 'No ads' }]

export function FilterGroupsExample() {
  const [markets, setMarkets] = useState<string[]>(['IT', 'US'])
  const [shops, setShops] = useState<string[]>(['a'])
  const [split, setSplit] = useState('together')
  const labelId = useId()
  return (
    <div id="filter-groups-example" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--nds-space-16)' }}>
      <div style={{ maxWidth: 320 }}>
        <FilterField label="Markets, in groups" labelId={labelId}>
          <MultiSelect options={MARKETS} value={markets} onChange={setMarkets} placeholder="All markets" labelledBy={labelId}
            formatLabel={(v) => MARKETS.filter((m) => v.includes(m.value)).map((m) => m.label).join(', ')} />
        </FilterField>
      </div>
      <FilterBar
        title="Where"
        dimensions={[{ key: 'shop', label: 'Shops', kind: 'multiselect', options: SHOPS, value: shops, onChange: setShops, placeholder: 'All shops' }]}
        activeCount={shops.length ? 1 : 0}
        onClear={() => setShops([])}
        headEnd={<SegmentedControl size="sm" ariaLabel="Show" value={split} onChange={setSplit}
          options={[{ value: 'together', label: 'Together' }, { value: 'market', label: 'By market' }]} />}
      />
    </div>
  )
}
