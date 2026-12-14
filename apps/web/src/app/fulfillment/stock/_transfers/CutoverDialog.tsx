'use client'

/**
 * ISR v2 ST-7 — "N transfers still sit in Inbound as TRANSFER arrivals" (board S06, W2-4 cutover). From 12-10 transfers
 * live in Stock. Each old open Inbound TRANSFER row is moved over by a person, who picks the source warehouse (the
 * inbound row never had one): Nexus closes the Inbound row and makes a DRAFT here of what is left to receive. Units
 * already received are not on it, so nothing is booked twice.
 *
 *   POST /api/stock/transfer-orders/inbound-cutover/:inboundId { sourceLocationId, version } — one keyed press per row.
 */
import { useState } from 'react'
import { Modal, SummaryTable, useNarrow } from '@/design-system/components'
import { Button, Select } from '@/design-system/primitives'
import type { ApiCutover, WriteResult } from './transferModel'
import { cutover } from './transfersApi'
import type { Warehouse } from './NewTransferDialog'
import s from './transfers.module.css'

export function CutoverDialog({ items, warehouses, heldReason, onClose, onDone }: {
  items: readonly ApiCutover[]
  warehouses: readonly Warehouse[]
  heldReason: string | null
  onClose: () => void
  onDone: (item: ApiCutover, result: WriteResult) => void
}) {
  const narrow = useNarrow()
  const [source, setSource] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const sourcesFor = (item: ApiCutover) => warehouses.filter((w) => w.id !== item.destination?.id)
  const move = async (item: ApiCutover) => {
    const from = source[item.id] ?? sourcesFor(item)[0]?.id
    if (!from || busy) return
    setBusy(item.id)
    const result = await cutover(item.id, from, item.version)
    setBusy(null)
    onDone(item, result)
  }
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`Move ${items.length} Inbound ${items.length === 1 ? 'transfer' : 'transfers'} here`}
      subtitle="Nexus closes the Inbound row and makes a draft here of what is left to receive. Nothing is booked twice."
      footer={<Button touch={narrow} onClick={onClose}>Done</Button>}
    >
      <SummaryTable
        label="Open Inbound transfers"
        density="roomy"
        stackOnPhone
        columns={['Inbound', 'To', 'Left to receive', 'From (pick)', 'Move']}
        align={['left', 'left', 'right', 'left', 'right']}
        widths={['26%', '16%', '14%', '26%', '18%']}
        rows={items.map((item) => {
          const choices = sourcesFor(item)
          return {
            id: item.id,
            cells: [
              <span key="r" className={s.lineText}><span>{item.reference ?? item.id}</span><span className={s.sub}>{item.status.toLowerCase().replace(/_/g, ' ')}</span></span>,
              item.destination?.code ?? '—',
              `${item.left} ${item.left === 1 ? 'unit' : 'units'}`,
              <Select key="s" size="sm" touch={narrow} aria-label={`Source of ${item.reference ?? item.id}`} value={source[item.id] ?? choices[0]?.id ?? ''} onChange={(e) => setSource((x) => ({ ...x, [item.id]: e.target.value }))}>
                {choices.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
              </Select>,
              <Button key="m" size="sm" variant="primary" touch={narrow} heldReason={heldReason ?? (busy === item.id ? 'Moving…' : !item.destination ? 'This row has no destination warehouse.' : choices.length ? null : 'No other own warehouse to send from.')} onClick={() => void move(item)}>Move here</Button>,
            ],
          }
        })}
      />
    </Modal>
  )
}
