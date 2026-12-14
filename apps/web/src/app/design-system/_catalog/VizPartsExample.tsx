'use client'
import { useState, type ReactNode } from 'react'
import { CountMeter } from '@/design-system/charts/count-meter'
import { RunwayChart, type RunwayBand } from '@/design-system/charts/runway'
import { StageBar, type StageSegment } from '@/design-system/charts/stage-bar'

/**
 * Outbound visual pass — the new viz parts (plan D2, D4, D5; board V00VizParts, kit viz.css Part B). One card per look
 * and state, with the board's sample numbers (FIXTURES, Wed 9 Dec 2026). Verify in light and dark (the catalog's
 * toggle), at 1440 and in the 358 px frames. Keyboard: Tab lands once per part; ← → / Home / End move; Enter / Space
 * press; Esc clears a share pick; a held chip says why on focus.
 */

const DUE: StageSegment[] = [
  { id: 'overdue', label: 'Overdue', value: 2, tone: 'bad' },
  { id: 'today', label: 'Today', value: 4, tone: 'warn' },
  { id: 'tomorrow', label: 'Tomorrow', value: 3, tone: 'seq-4' },
  { id: 'week', label: 'This week', value: 2, tone: 'seq-3' },
  { id: 'later', label: 'Later', value: 0, tone: 'seq-2', heldReason: 'No orders due later' },
  { id: 'none', label: 'No ship-by date', value: 1, tone: 'neutral' },
]
const TODAY: StageSegment[] = [
  { id: 'shipped', label: 'Shipped', value: 2, tone: 'good' },
  { id: 'labelled', label: 'Labelled', value: 3, tone: 'cat-1' },
  { id: 'progress', label: 'In progress', value: 3, tone: 'seq-2' },
  { id: 'notstarted', label: 'Not started', value: 4, tone: 'neutral' },
]
const PIPE: StageSegment[] = [
  { id: 'queue', label: 'Queue', value: 16, late: 2, href: '#viz-parts-example' },
  { id: 'pick', label: 'To pick', value: 4, late: 1, href: '#viz-parts-example' },
  { id: 'pack', label: 'To pack', value: 2, href: '#viz-parts-example' },
  { id: 'packed', label: 'Packed, no label', value: 1, href: '#viz-parts-example' },
  { id: 'printed', label: 'Label printed', value: 3, late: 1, href: '#viz-parts-example' },
  { id: 'way', label: 'On the way', value: 6, href: '#viz-parts-example' },
  { id: 'delivered', label: 'Delivered · 7 d', value: 23, href: '#viz-parts-example' },
  { id: 'exceptions', label: 'Exceptions', value: 1, tone: 'bad', branch: true, href: '#viz-parts-example' },
  { id: 'hold', label: 'On hold', value: 3, sub: '2 orders · 1 parcel', branch: true, href: '#viz-parts-example' },
  { id: 'tracking', label: 'Tracking', value: 3, sub: '2 failed · 1 waiting', tone: 'bad', branch: true, href: '#viz-parts-example' },
]
const ZERO_PIPE = PIPE.map((s) => (s.id === 'way' ? { ...s, value: 23 } : s.id === 'delivered' ? { ...s, value: 41 } : { ...s, value: 0, late: 0, sub: undefined, tone: undefined }))

const dueSum = <><b>12</b> ready · <b className="is-late">2 late</b></>
const card = { display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0, padding: '14px 16px', border: '1px solid var(--nds-border-subtle)', borderRadius: 'var(--nds-radius-xl)', background: 'var(--nds-surface)' } as const
const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 400px), 1fr))', gap: 16, minWidth: 0 } as const
const lbl = { margin: 0, fontSize: 'var(--nds-font-size-xs)', fontWeight: 700, color: 'var(--nds-text-2)' } as const
const h3 = { margin: '18px 0 10px', fontSize: 'var(--nds-font-size-md)', fontWeight: 700 } as const

function Card({ title, width, children }: { title: string; width?: number; children: ReactNode }) {
  return (
    <div style={width ? { ...card, width, maxWidth: '100%' } : card}>
      <p style={lbl}>{title}</p>
      {children}
    </div>
  )
}

function StageBarSpecimens() {
  const [due, setDue] = useState<string | null>(null)
  const [due2, setDue2] = useState<string | null>('overdue')
  return (
    <>
      <h3 style={h3}>StageBar · share</h3>
      <div style={grid}>
        <Card title="Ship queue due bar · nothing pressed (Tab lands on the first non-zero chip)">
          <StageBar label="Due" title="Due" summary={dueSum} noun="orders" segments={DUE} selected={due} onSelect={setDue} />
        </Card>
        <Card title="Pressed “Overdue” (the other parts step back; press again or Esc = clear)">
          <StageBar label="Due" title="Due" summary={dueSum} noun="orders" segments={DUE} selected={due2} onSelect={setDue2} />
        </Card>
        <Card title="Link chips (each opens a page; no aria-pressed) · tracking per channel">
          <StageBar label="eBay IT uploads" title="eBay IT uploads" summary="last 7 days" noun="uploads" segments={[
            { id: 's', label: 'Sent', value: 3, tone: 'good', href: '#viz-parts-example' },
            { id: 'p', label: 'Waiting', value: 1, tone: 'neutral', href: '#viz-parts-example' },
            { id: 'f', label: 'Failed', value: 2, tone: 'bad', href: '#viz-parts-example' },
          ]} />
        </Card>
        <Card title="Loading (labels with “…”, no numbers guessed)">
          <StageBar label="Due" title="Due" segments={DUE} status="loading" />
        </Card>
        <Card title="Read failed (“—”, never 0; the page says why)">
          <StageBar label="Due" title="Due" segments={DUE} status="failed"
            summary={<><span className="is-late">Counts not read</span> · <button type="button" className="nds-btn link sm">Retry</button></>} />
        </Card>
        <Card title="All zero (one empty line, never a row of zeros)">
          <StageBar label="Due" title="Due" summary={<><b>0</b> ready</>} segments={DUE.map((s) => ({ ...s, value: 0 }))} labels={{ empty: 'No orders to ship in this tab' }} />
        </Card>
        <Card title="Read-only legend (no onSelect, no href): the Today bar, sm">
          <StageBar label="Today" title="Today" size="sm" segments={TODAY}
            summary={<><b>2</b> shipped · <b>3</b> labelled · <b>7</b> to go of 12 due · <span className="is-late">2 late from before</span></>} />
        </Card>
        <Card title="358 px (phone): chips two per row, 44 px tall on a touch phone" width={358}>
          <div className="nds-phone-touch">
            <StageBar label="Due" title="Due" summary={dueSum} noun="orders" segments={DUE} selected={due} onSelect={setDue} />
          </div>
        </Card>
      </div>

      <h3 style={h3}>StageBar · meter</h3>
      <div style={grid}>
        <Card title="Pick list PL-0912 (7 units)">
          <StageBar variant="meter" label="Pick list PL-0912" max={7} segments={[{ id: 'p', label: 'picked', value: 4, tone: 'good' }, { id: 's', label: 'short', value: 1, tone: 'bad' }]}
            words={<><b>4</b> picked · <b>1</b> short · <b>2</b> open of 7 units</>} wordsText="4 picked · 1 short · 2 open of 7 units" />
        </Card>
        <Card title="With a goal marker (packed per hour)">
          <StageBar variant="meter" label="Packed this hour" max={50} markers={[{ at: 40, label: 'Goal 40 / h' }]} segments={[{ id: 'p', label: 'packed', value: 31, tone: 'cat-1' }]}
            words={<><b>31</b> packed since 14:00 · goal 40</>} wordsText="31 packed since 14:00 · goal 40" />
        </Card>
        <Card title="FBA box 1 units (default words)">
          <StageBar variant="meter" label="Box 1 units" max={12} segments={[{ id: 'g', label: 'GALE-JKT-BLK-L', value: 3, tone: 'cat-1' }, { id: 'x', label: 'XAVIA-HLM-WHT-L', value: 4, tone: 'cat-3' }]} />
        </Card>
        <Card title="Cost per placement option, one shared max (€140) so the bars compare">
          <StageBar variant="meter" label="Amazon optimized" title="Amazon optimized · 1 shipment" max={140} format={(n) => `€${n.toFixed(2)}`}
            segments={[{ id: 'in', label: 'inbound', value: 61.2, tone: 'cat-1' }]}
            words={<><b>€61.20</b> inbound · €0.00 placement · <b>€0.44</b> per unit</>} wordsText="€61.20 inbound · €0.00 placement · €0.44 per unit" />
          <StageBar variant="meter" label="Minimal shipments" title="Minimal shipments · 1 shipment to LEJ1" max={140} format={(n) => `€${n.toFixed(2)}`}
            segments={[{ id: 'in', label: 'inbound', value: 38.4, tone: 'cat-1' }, { id: 'pf', label: 'placement fee', value: 46, tone: 'cat-2' }]}
            words={<><b>€38.40</b> inbound · <b>€46.00</b> placement fee · <b>€0.61</b> per unit</>} wordsText="€38.40 inbound · €46.00 placement fee · €0.61 per unit" />
        </Card>
        <Card title="Over max (words say it in danger; no rest)">
          <StageBar variant="meter" label="Box 2 weight" max={23} markers={[{ at: 23, label: 'Limit 23 kg' }]} segments={[{ id: 'w', label: 'kg', value: 26.4, tone: 'bad' }]}
            words={<span className="is-over">26.4 kg · 3.4 kg over the 23 kg box limit</span>} wordsText="26.4 kg · 3.4 kg over the 23 kg box limit" />
        </Card>
        <Card title="45-day hold timer (day 38 of 45)">
          <StageBar variant="meter" label="Hold" max={45} markers={[{ at: 45, label: 'Ends 16 Dec' }]} segments={[{ id: 'd', label: 'days used', value: 38, tone: 'warn' }]}
            words={<><b>38</b> of 45 days used · 7 days left to ship</>} wordsText="38 of 45 days used · 7 days left to ship" />
        </Card>
      </div>

      <h3 style={h3}>StageBar · flow</h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
        <Card title="The Outbound strip on the Ship queue (Queue is the page: outlined, aria-current)">
          <StageBar variant="flow" label="Outbound flow" current="queue" segments={PIPE} />
        </Card>
        <Card title="Label to buy: the bracket says why the tab = To pick + To pack + Packed">
          <StageBar variant="flow" label="Outbound flow" current="packed" segments={PIPE} bracket={{ from: 'pick', to: 'packed', words: <>Label to buy <b>7</b></> }} />
        </Card>
        <Card title="Loading (“…”)">
          <StageBar variant="flow" label="Outbound flow" current="queue" segments={PIPE} status="loading" />
        </Card>
        <Card title="Read failed (every count “—”, the end says so)">
          <StageBar variant="flow" label="Outbound flow" current="queue" segments={PIPE} status="failed"
            end={<span className="nds-stagebar-end is-failed">Counts not read · <button type="button" className="nds-btn link sm">Retry</button></span>} />
        </Card>
        <Card title="One part not read (its title says why) + stale (as of 14:52)">
          <StageBar variant="flow" label="Outbound flow" current="queue"
            segments={PIPE.map((s) => (s.id === 'tracking' ? { ...s, value: null, sub: undefined, why: 'Tracking counts not read: Nexus answered 503' } : s))}
            end={<span className="nds-stagebar-end"><span className="nds-stagebar-staledot" aria-hidden />as of 14:52</span>} />
        </Card>
        <Card title="Earned all-clear (nothing waiting, nothing in Exceptions)">
          <StageBar variant="flow" label="Outbound flow" current="queue" segments={ZERO_PIPE}
            end={<span className="nds-stagebar-end is-clear">All out today · 23 shipped</span>} />
        </Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
          <Card title="358 px, default: a 2-column grid, order kept, no chevrons" width={358}>
            <StageBar variant="flow" label="Outbound flow" current="queue" segments={PIPE} />
          </Card>
          <Card title="358 px, phone=&quot;scroll&quot; (the header strip): one row, red edge dot" width={358}>
            <StageBar variant="flow" label="Outbound flow" current="queue" segments={PIPE} phone="scroll" />
          </Card>
        </div>
      </div>
    </>
  )
}

function CountMeterSpecimens() {
  return (
    <>
      <h3 style={h3}>CountMeter · cells · dots · ring</h3>
      <div style={grid}>
        <Card title="cells · pack scan “3 of 5” (md)">
          <CountMeter label="Units scanned" value={3} max={5} words={<><b>3</b> of 5 scanned</>} wordsText="3 of 5 scanned" />
        </Card>
        <Card title="cells · a wrong unit (red cell with ×, and words)">
          <CountMeter label="Units scanned" value={2} max={5}
            items={[{ state: 'done' }, { state: 'done' }, { state: 'wrong', label: 'MOSS-BOOT-BRN-43' }, { state: 'todo' }, { state: 'todo' }]}
            words={<><b>2</b> of 5 scanned · <span className="nds-countmeter-wrong">1 wrong SKU</span></>} wordsText="2 of 5 scanned · 1 wrong SKU" />
        </Card>
        <Card title="cells · over max (6 of 5)">
          <CountMeter label="Units scanned" value={6} max={5} />
        </Card>
        <Card title="cells · have / need on a short line (0 of 2) · neutral, sm">
          <CountMeter label="MOSS-BOOT-BRN-43 stock" value={0} max={2} tone="neutral" size="sm"
            words={<><b>0</b> of 2 · MOSS-BOOT-BRN-43</>} wordsText="0 of 2 · MOSS-BOOT-BRN-43" />
        </Card>
        <Card title="dots · tracking tries + the time to the next try">
          <CountMeter shape="dots" tone="neutral" label="Tries" value={3} max={8} words={<><b>3</b> of 8 tries</>} wordsText="3 of 8 tries"
            after={<span className="nds-countmeter-words">· next try in 42 min</span>} />
          <CountMeter shape="dots" tone="bad" label="Tries" value={8} max={8}
            words={<span className="nds-countmeter-wrong">8 of 8 tries · gave up</span>} wordsText="8 of 8 tries · gave up" />
        </Card>
        <Card title="ring · sm 28 · md 40 · zero · full">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 24px', alignItems: 'center' }}>
            <CountMeter shape="ring" size="sm" label="Scanned" value={3} max={5} />
            <CountMeter shape="ring" label="Pick list PL-0912" value={3} max={5} words={<><b>3</b> of 5 orders picked</>} wordsText="3 of 5 orders picked" />
            <CountMeter shape="ring" tone="neutral" label="Scanned" value={0} max={5} />
            <CountMeter shape="ring" label="Scanned" value={5} max={5} words={<><b>5</b> of 5 · done</>} wordsText="5 of 5 · done" />
          </div>
        </Card>
        <Card title="ring · lg 160 (pack station, floor)">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px 24px', alignItems: 'center' }}>
            <CountMeter shape="ring" size="lg" label="Units scanned" value={3} max={5} wordsText="3 of 5 scanned" />
            <CountMeter shape="ring" size="lg" label="Units scanned" value={6} max={5} />
          </div>
        </Card>
      </div>
    </>
  )
}

/** The board's sample bands — the page owns these numbers (the part has no default thresholds). */
const RUN_BANDS: RunwayBand[] = [
  { until: 14, tone: 'bad', label: 'Restock alert' },
  { until: 28, tone: 'warn', label: 'Low-stock fee' },
  { until: 51, tone: 'neutral', label: '' },
  { until: 999, tone: 'good', label: 'Covered' },
]
const START = new Date(2026, 11, 9)
const ROWS: [string, number, number, number][] = [
  ['GALE-JKT-BLK-L', 1.6, 38, 48], ['XAVIA-HLM-WHT-M', 1.0, 12, 44], ['AIREON-VEST-YEL-L', 1.4, 22, 52], ['MOSS-BAG-GRN-12', 0.8, 4, 38], ['MOSS-BOOT-BRN-43', 0.5, 30, 0],
]

function RunwaySpecimens() {
  return (
    <>
      <h3 style={h3}>RunwayChart</h3>
      <p style={{ ...lbl, fontWeight: 500, marginBottom: 10 }}>
        Blue = now; teal dashed = after the send (labelled at its end). The light-blue area between them is the send. Bands are
        the page&apos;s props. Focus a plot: ← → one day, Shift + ← → seven, Home / End; the line under it says the day.
      </p>
      <div style={{ ...grid, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 600px), 1fr))' }}>
        <Card title="GALE-JKT-BLK-L · Amazon IT · healthy: send 48, lands in Covered">
          <RunwayChart label="Runway GALE-JKT-BLK-L" speed={1.6} onHand={38} inbound={[{ day: 6, units: 10 }]} send={{ units: 48, arriveDay: 9 }} targetDays={51} bands={RUN_BANDS} horizon={65} startDate={START} />
        </Card>
        <Card title="XAVIA-HLM-WHT-M · short: empty on day 12 without the send">
          <RunwayChart label="Runway XAVIA-HLM-WHT-M" speed={1.0} onHand={12} send={{ units: 44, arriveDay: 9 }} targetDays={51} bands={RUN_BANDS} horizon={65} startDate={START} />
        </Card>
        <Card title="AIREON-VEST-YEL-L · capped at 30 (IT-MAIN free after the 14-day keep-back)">
          <RunwayChart label="Runway AIREON-VEST-YEL-L" speed={1.4} onHand={22} send={{ units: 52, arriveDay: 9 }} cap={{ units: 30, reason: 'IT-MAIN free stock' }} targetDays={51} bands={RUN_BANDS} horizon={65} startDate={START} />
        </Card>
        <Card title="MOSS-BAG-GRN-12 · out of stock before the send arrives">
          <RunwayChart label="Runway MOSS-BAG-GRN-12" speed={0.8} onHand={4} send={{ units: 38, arriveDay: 9 }} targetDays={51} bands={RUN_BANDS} horizon={65} startDate={START} />
        </Card>
        <Card title="row size (40 px) · the proposal list of 5">
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--nds-font-size-sm)' }}>
            <thead>
              <tr><th scope="col" style={{ textAlign: 'left' }}>SKU</th><th scope="col" style={{ textAlign: 'left', width: '55%' }}>Runway</th><th scope="col" style={{ textAlign: 'left' }}>Send</th></tr>
            </thead>
            <tbody>
              {ROWS.map(([sku, speed, onHand, units]) => (
                <tr key={sku}>
                  <td>{sku}</td>
                  <td><RunwayChart size="row" label={`Runway ${sku}`} speed={speed} onHand={onHand} send={units ? { units, arriveDay: 9 } : null} targetDays={51} bands={RUN_BANDS} horizon={65} /></td>
                  <td>{units}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card title="empty · no Amazon sales in 30 days (no line is drawn, the reason is)">
          <RunwayChart label="Runway MOSS-KEY-BLK" speed={0} onHand={9} targetDays={51}
            emptyText="No Amazon IT sales in the last 30 days, so there is no speed to draw. Nothing is proposed for MOSS-KEY-BLK." />
        </Card>
        <Card title="358 px: 140 px plot, band words move to a legend row, ticks only Today / target / horizon" width={358}>
          <RunwayChart label="Runway GALE-JKT-BLK-L" speed={1.6} onHand={38} inbound={[{ day: 6, units: 10 }]} send={{ units: 48, arriveDay: 9 }} targetDays={51} bands={RUN_BANDS} horizon={65} startDate={START} />
        </Card>
      </div>
    </>
  )
}

export function VizPartsExample() {
  return (
    <div id="viz-parts-example" style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <StageBarSpecimens />
      <CountMeterSpecimens />
      <RunwaySpecimens />
    </div>
  )
}
