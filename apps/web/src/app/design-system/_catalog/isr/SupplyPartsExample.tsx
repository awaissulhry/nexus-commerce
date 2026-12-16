'use client'

import { useState, type CSSProperties, type ReactNode } from 'react'
import type { SupplyLevel } from '@nexus/shared/supply-status'

import {
  SupplyCard, SupplyCell, SupplyLadderBar, SupplyLevelPill, SupplyStoryTimeline, SUPPLY_STAGES, type SupplyStoryGroup,
} from '@/design-system/viz/supply'
import { SUPPLY_SAMPLES as S } from '@/design-system/viz/supply/supplySamples'

/*
 * 2026-12-14 — FBA v3 FW-1: the supply status parts (`packages/ui/src/viz/supply`, board X01 "SupplyStrip parts"; used
 * on X05, X09, X11, X13). Verify against design/fba-v3/X01SupplyStripParts.dc.html: the ladder words and tones (Out solid
 * red, Critical red tint, Low amber, OK green, Over blue); the S cell's two lines, one Tab stop (the next step link,
 * amber when late; no link when nothing to do); the M card's lanes, Tab through the node links then the ONE button; the
 * ladder bar's chips toggle the filter (← → Home End, Esc). Light and dark, 1440 and 390 (the card stacks under 560 px).
 */
const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 'var(--nds-space-8)', alignItems: 'center' }
const grid: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 260px), 1fr))', gap: 'var(--nds-space-10)' }
/** Two M cards side by side, as X01 §5 draws them (each wide enough not to stack); one under the other on a phone. */
const pair: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 560px), 1fr))', gap: 'var(--nds-space-10)' }
const panel: CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 'var(--nds-space-8)', padding: 'var(--nds-space-10) var(--nds-space-12)',
  border: '1px solid var(--nds-border-subtle)', borderRadius: 'var(--nds-radius-xl)', background: 'var(--nds-surface)', minWidth: 0,
}
const cap: CSSProperties = { margin: 0, fontSize: 'var(--nds-font-size-xs-plus)', fontWeight: 700, color: 'var(--nds-text-2)' }
const col: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--nds-space-12)' }

/** FW-2: the Supply story timeline (board X02) — ahead hollow on a dashed line, today on its tint, page tags, New. */
const STORY: SupplyStoryGroup[] = [
  { key: 'ahead', heading: 'Ahead · forecast and dates, not yet happened', steps: [
    { key: 'a1', label: 'PO-2662 lands: 108 units (PO date)', tone: 'info', at: null, when: '18 Jan', page: 'Replenishment', detail: 'PO date (the supplier has not confirmed it)' },
    { key: 'a2', label: 'Out of stock from about 18 Dec (forecast): 11 sellable now', tone: 'warning', at: null, when: '~18 Dec', page: 'Forecast' },
    { key: 'a3', label: 'IB-2662-A lands: 60 units', tone: 'info', at: null, when: 'Fri 18 Dec', page: 'Inbound', detail: 'Supplier ETA (confirmed)' },
  ] },
  { key: 'today', heading: 'Today · Mon 14 Dec', today: true, steps: [
    { key: 'e1', label: 'Alert sent: Out · Both', tone: 'neutral', at: '2026-12-14T16:05:00Z', when: '16:05', page: 'Alerts', detail: 'Nexus', isNew: true },
    { key: 'e2', label: 'Draft PO-2662 made · 168 units', tone: 'info', at: '2026-12-14T10:44:00Z', when: '10:44', page: 'Replenishment', detail: 'Marta · €5,796' },
    { key: 'e3', label: 'Out of stock at IT-MAIN', tone: 'danger', at: '2026-12-14T09:02:00Z', when: '09:02', page: 'Stock' },
  ] },
  { key: 'nov', heading: 'Sat 28 Nov · Fri 27 Nov', steps: [
    { key: 'e4', label: 'FBA plan booked: 48 units', tone: 'success', at: '2026-11-28T15:30:00Z', when: '28 Nov 15:30', page: 'Outbound › FBA', detail: 'Luca' },
    { key: 'e5', label: 'FBA plan made: 48 units', tone: 'info', at: '2026-11-27T11:05:00Z', when: '27 Nov 11:05', page: 'Outbound › FBA', detail: 'Rule' },
  ] },
]

function Cell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div style={panel}>
      <p style={cap}>{title}</p>
      {children}
    </div>
  )
}

export function SupplyPartsExample() {
  const [filter, setFilter] = useState<SupplyLevel | null>(null)
  return (
    <div style={col}>
      <div style={row}>
        {(['OUT', 'CRITICAL', 'LOW', 'OK', 'OVER'] as const).map((level) => <SupplyLevelPill key={level} level={level} />)}
      </div>

      <SupplyLadderBar
        counts={{ OUT: 14, CRITICAL: 9, LOW: 21, OK: 130, OVER: 12 }}
        selected={filter}
        onSelect={setFilter}
      />
      <p style={{ ...cap, fontWeight: 400 }}>Filter: {filter ?? 'all'}</p>

      <div style={grid}>
        <Cell title="Out · Own · inbound late"><SupplyCell status={S.outOwnLate} /></Cell>
        <Cell title="Out · FBA"><SupplyCell status={S.outFba} /></Cell>
        <Cell title="Out · Both"><SupplyCell status={S.outBoth} /></Cell>
        <Cell title="Critical · Own"><SupplyCell status={S.criticalOwn} /></Cell>
        <Cell title="Low · FBA"><SupplyCell status={S.lowFba} /></Cell>
        <Cell title="OK · Both"><SupplyCell status={S.okBoth} /></Cell>
        <Cell title="Over · Own"><SupplyCell status={S.overOwn} /></Cell>
        <Cell title="No sales · unit fallback"><SupplyCell status={S.lowNoSales} note={{ words: 'Low line 5 u' }} /></Cell>
        <Cell title="Amazon stock not read"><SupplyCell status={S.okOwn} fbaUnread note={{ words: 'Amazon read 7 h old', tone: 'warning' }} /></Cell>
        <Cell title="Loading"><SupplyCell loading /></Cell>
        <Cell title="New SKU · no history">
          <SupplyCell
            neutral={{ word: 'New', cover: 'no sales yet', note: 'judged after 14 d of sales' }}
            dots={SUPPLY_STAGES.map((stage) => ({ stage, state: stage === 'po' ? 'has' : 'none' }))}
          />
        </Cell>
        <Cell title="Shared pool (another business)">
          <SupplyCell neutral={{ word: 'Shared', cover: '27 from Riccione Moto srl', note: 'not ours to reorder' }} />
        </Cell>
        <Cell title="Compact (list column, X05 / X09 / X11)"><SupplyCell status={S.outBoth} compact cover="worst M" nextWords="M: PO-2662 · 18 Dec" /></Cell>
      </div>

      <SupplyCard
        status={S.outBoth}
        storyHref="#supply-story"
        rule="own 0 sellable · Amazon cover 4 d ≤ 4.5 d (half the 9 d send lead)"
        lanes={{
          OWN: { name: 'Own · IT-MAIN', sub: '1 on hand · 1 reserved · 1.2 a day' },
          FBA: { name: 'Amazon · IT + DE', sub: '2.6 a day · Amazon says send 80' },
        }}
        nextWords="Wait · 60 land Fri 18 Dec."
        nextDetail="Receive and pass QC in Inbound; then Outbound proposes 40 to Amazon IT (already prepared, capped by own stock today)."
      />
      <SupplyCard
        status={S.lowFba}
        storyHref="#supply-story"
        rule="Amazon cover 7 d ≤ 9 d send lead · own fine"
        lanes={{ OWN: { name: 'Own · IT-MAIN' }, FBA: { name: 'Amazon · IT' } }}
        nextWords="Approve the proposal: send 40 to Amazon IT."
        nextDetail="Own stock covers it (19 free after the 14 d floor)."
        action={{ label: 'Approve in Outbound', primary: true }}
      />
      <div style={pair}>
        <SupplyCard status={S.okOwn} storyHref="#supply-story" lanes={{ OWN: { name: 'Own · IT-MAIN' } }} />
        <SupplyCard
          status={S.overOwn}
          storyHref="#supply-story"
          lanes={{ OWN: { name: 'Own · IT-MAIN' } }}
          nextWords="Slow mover:"
          nextDetail="review the price or a write-down in Stock › Insights. Buying is paused for this SKU."
          action={{ label: 'Open Stock › Insights' }}
        />
      </div>

      <p style={cap}>Phone width (390): the card stacks by its own width</p>
      <div style={{ maxWidth: 358 }}>
        <SupplyCard status={S.outBoth} lanes={{ OWN: { name: 'Own · IT-MAIN' }, FBA: { name: 'Amazon · IT + DE' } }} />
      </div>
      <SupplyCard status={S.criticalOwn} loading />

      <p style={cap}>Supply story timeline (FW-2, X02): ahead, then each day; the page tag after the time</p>
      <div style={panel}><SupplyStoryTimeline label="Supply story GALE-JKT-BLK-M" groups={STORY} /></div>
    </div>
  )
}
