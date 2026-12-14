'use client'

/**
 * ISR v2 IN-8 — I45 carton mode: every scan goes into the open carton (any SKU of this shipment); one Save books every
 * line, one receipt and one key per line, in one request (`scanEdges.cartonBody`). Lines stay at their booked count until
 * the carton is saved. "+1 case" waits for Receive to read the product's case size (backend S) and is drawn held.
 */
import { Check, Minus, Package, Plus, ShieldAlert, Trash2 } from 'lucide-react'
import { CountMeter } from '@/design-system/charts/count-meter'
import { Card, DateField, Field, Thumbnail } from '@/design-system/components'
import { Button, Input, Tag } from '@/design-system/primitives'
import { clockWords } from '../../_lib/whenWords'
import { lineTitle, type LotBin, type ReceiveLine } from './receiveModel'
import { cartonUnits, type Carton } from './scanEdges'
import s from './receive.module.css'

export const CASE_LATER = 'Coming later: +1 case adds the product\'s own case size (several sizes → you choose "case of 12" or "of 6"; never a fixed number). Needs Receive to read ProductCaseSize · backend S.'

export interface CartonCardProps {
  carton: Carton
  lines: readonly ReceiveLine[]
  flash: 'good' | 'bad' | null
  lotBin: LotBin
  onLotBin: (patch: Partial<LotBin>) => void
  onStep: (lineId: string, by: number) => void
  onDamaged: () => void
  onEmpty: () => void
  onSave: () => void
  saveHeld: string | null
  phone?: boolean
}

export function CartonCard({ carton, lines, flash, lotBin, onLotBin, onStep, onDamaged, onEmpty, onSave, saveHeld, phone = false }: CartonCardProps) {
  const { units, lines: n } = cartonUnits(carton)
  const last = carton.lastLineId ? lines.find((l) => l.id === carton.lastLineId) ?? null : null
  const lastIn = last ? carton.lines[last.id] : null
  const leftOf = (l: ReceiveLine) => Math.max(0, l.quantityExpected - (carton.lines[l.id]?.base ?? l.quantityReceived))
  return (
    <Card>
      <div className={s.cardHead}>
        <h2 className={s.cardTitle}>Carton {carton.no}</h2>
        <Tag tone="info">{n} {n === 1 ? 'SKU' : 'SKUs'} · {units} {units === 1 ? 'unit' : 'units'}</Tag>
        <span className={s.grow} />
        <span className={s.muted}>Started {clockWords(carton.startedAt)} · not saved</span>
      </div>

      {last && lastIn ? (
        <div className={s.section}>
          <div className={s.hero}>
            <span className={s.ring} data-flash={flash ?? undefined}>
              <CountMeter shape="ring" size={phone ? 'md' : 'lg'} label="In the carton" value={lastIn.count} max={Math.max(leftOf(last), 1)} tone="good" wordsText={`${lastIn.count} of ${leftOf(last)} in the carton`} />
            </span>
            <span className={s.last}>
              <span className={s.lastText}>
                <span className={s.muted}>Last scan</span>
                <span className={s.lastSku}>{last.sku}</span>
                <span className={s.tileTitle}>{lineTitle(last)}</span>
                <span className={s.muted}>+1 into the carton · {lastIn.count} of {leftOf(last)} still to come</span>
              </span>
            </span>
          </div>
        </div>
      ) : null}

      <div className={s.section}>
        <h3 className={s.groupLabel}>In this carton</h3>
        {n === 0 ? <p className={s.muted}>Empty. Scan an item of this shipment: it goes into the carton.</p> : null}
        {Object.entries(carton.lines).map(([id, l]) => {
          const line = lines.find((x) => x.id === id)
          if (!line) return null
          return (
            <div key={id} className={s.cartonRow}>
              <Thumbnail src={line.product?.thumbnailUrl ?? null} alt={lineTitle(line)} hoverPreview={false} />
              <span className={s.tileMain}>
                <span className={s.tileTitle}>{lineTitle(line)} {l.hold ? <Tag tone="warning">{l.hold} on hold</Tag> : null}</span>
                <span className={s.tileSku}>{line.sku}</span>
                <span className={s.muted}><b>{l.count}</b> of {leftOf(line)} still to come</span>
              </span>
              <span className={s.row}>
                <Button touch aria-label={`${line.sku} minus 1`} onClick={() => onStep(id, -1)}><Minus size={16} aria-hidden /></Button>
                <span className={s.big} aria-label={`${l.count} of ${line.sku} in the carton`}>{l.count}</span>
                <Button touch aria-label={`${line.sku} plus 1`} onClick={() => onStep(id, 1)}><Plus size={16} aria-hidden /></Button>
                {!phone && <Button touch heldReason={CASE_LATER}><Package size={16} aria-hidden /> +1 case</Button>}
              </span>
            </div>
          )
        })}
        <p className={s.info}><Tag tone="neutral">Coming later</Tag> <b>+1 case</b> adds the product&apos;s own case size (several sizes → you choose &quot;case of 12&quot; or &quot;of 6&quot;; never a fixed number). Needs Receive to read ProductCaseSize · backend S.</p>
      </div>

      <div className={s.section}>
        <div className={s.spread}>
          <span className={s.muted}>Damaged = Hold 1 on the line you scanned last, and the camera opens. Good is the rest.</span>
          <Button touch onClick={onDamaged} heldReason={last ? null : 'Scan an item first'}><ShieldAlert size={16} aria-hidden /> Damaged</Button>
        </div>
      </div>

      <div className={s.section}>
        <h3 className={s.groupLabel}>Lot, expiry and bin · booked with the units</h3>
        <div className={s.lot}>
          <Field label="Lot number" htmlFor="ctn-lot"><Input id="ctn-lot" value={lotBin.lot} onChange={(e) => onLotBin({ lot: e.target.value })} autoComplete="off" /></Field>
          <Field label="Expiry" htmlFor="ctn-expiry"><DateField id="ctn-expiry" value={lotBin.expiry} onChange={(v) => onLotBin({ expiry: v })} /></Field>
          <Field label="Supplier lot ref" htmlFor="ctn-slot"><Input id="ctn-slot" value={lotBin.supplierLot} onChange={(e) => onLotBin({ supplierLot: e.target.value })} autoComplete="off" /></Field>
          <Field label="Bin" htmlFor="ctn-bin" hint="One bin for the carton; change it per line in the line">
            <Input id="ctn-bin" value={lotBin.bin} onChange={(e) => onLotBin({ bin: e.target.value })} autoComplete="off" />
          </Field>
        </div>
      </div>

      {!phone && (
        <div className={s.saveBar}>
          <span className={s.saveLine} role="status">{units} {units === 1 ? 'unit' : 'units'} · {n} {n === 1 ? 'line' : 'lines'} · one save</span>
          <Button touch size="lg" variant="quiet" onClick={onEmpty} heldReason={n ? null : 'The carton is empty'}><Trash2 size={16} aria-hidden /> Empty</Button>
          <Button touch size="lg" variant="primary" onClick={onSave} heldReason={saveHeld}><Check size={16} aria-hidden /> Save carton · {units}</Button>
        </div>
      )}
    </Card>
  )
}
