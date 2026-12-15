'use client'

/**
 * "See an example" (board X16): what the daily digest e-mail looks like. Read only, made-up SKUs (never this business's
 * stock), so it can never be read as a real alert.
 */
import { Modal, SummaryTable } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { SupplyLevelPill } from '@/design-system/viz/supply'
import s from './supplyAlerts.module.css'

const GROUPS = [
  {
    title: 'Replenishment · 2 to order',
    rows: [
      { id: 'r1', level: 'CRITICAL' as const, sku: 'JACKET-BLK-L', where: 'own 5 d · Amazon 7 d', state: 'No PO open', step: 'Draft PO · 120' },
      { id: 'r2', level: 'OUT' as const, sku: 'GLOVES-BLK-M', where: 'own 0 · made in-house', state: 'No work order', step: 'Work order · 23' },
    ],
  },
  {
    title: 'Inbound · 1 arrival ends a stockout',
    rows: [{ id: 'i1', level: 'OUT' as const, sku: 'JACKET-BLK-M', where: 'own 0 · Amazon 4 d', state: '60 land Fri', step: 'Open in Inbound' }],
  },
  {
    title: 'Outbound › FBA · 1 send',
    rows: [{ id: 'o1', level: 'LOW' as const, sku: 'VEST-YEL-L', where: 'Amazon 12 d', state: '24 proposed', step: 'Approve' }],
  },
]

export function DigestExampleModal({ open, onClose, business, at }: { open: boolean; onClose: () => void; business: string; at: string }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Daily digest — an example"
      subtitle={`What ${business} gets at ${at}. Made-up SKUs: this is not your stock.`}
      size="lg"
      footer={<Button variant="primary" onClick={onClose}>Close</Button>}
    >
      <div className={s.example}>
        <p className={s.muted}>Subject: {business} · 2 out, 1 critical, 1 low</p>
        <p>Good morning. 4 SKUs need a step today.</p>
        <div className={s.exampleCounts}>
          <SupplyLevelPill level="OUT">2 Out</SupplyLevelPill>
          <SupplyLevelPill level="CRITICAL">1 Critical</SupplyLevelPill>
          <SupplyLevelPill level="LOW">1 Low</SupplyLevelPill>
        </div>
        {GROUPS.map((g) => (
          <div key={g.title} className={s.stack}>
            <h3 className={s.exampleGroup}>{g.title}</h3>
            <SummaryTable
              label={g.title}
              columns={['Level', 'SKU', 'Cover', 'Now', 'Next step']}
              stackOnPhone
              rows={g.rows.map((r) => ({
                id: r.id,
                cells: [<SupplyLevelPill key="l" level={r.level} />, <span key="s" className={s.mono}>{r.sku}</span>, r.where, r.state, r.step],
              }))}
            />
          </div>
        ))}
        <p className={s.muted}>
          Sent only when something is at risk. The e-mail links each row to the page that acts and ends with all SKUs in the
          Supply desk. Change who gets it in Settings › Notifications ({business}).
        </p>
      </div>
    </Modal>
  )
}
