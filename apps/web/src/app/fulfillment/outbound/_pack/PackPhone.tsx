'use client'

/**
 * Outbound › Pack station on a phone (board O17PackPhone): the floor frame with the parcel's order no. as its title;
 * channel · buyer and the tags; the scan sound's switch; ONE scan target (what is left under it); the scan ring (120 px)
 * beside the last scan; a wrong scan's notice; the lines with their scan cells; the weight, pre-filled, and its gauge; one line with the label's service, carrier and price; at the bottom, at thumb reach,
 * the ONE main button "Pack + print label · €" that says why it waits. Problem stands beside the sound: with both at the bottom, two
 * rows took 200 of 844 px and the pieces to pack were below them (06-25). Split, the box size and customs stay on the
 * desktop station (not on the board).
 */
import type { ReactNode } from 'react'
import { Field, Thumbnail } from '@/design-system/components'
import { FloorActionBar, FloorFrame, FloorHeader, FloorList, FloorListRow, ScanInput } from '@/design-system/floor'
import { Button, Input } from '@/design-system/primitives'
import { measureError, productWords, ringView, type PackItem, type ScanCounts, type ScanExtras } from './packModel'
import { LineCells, ScanHero, SoundSwitch, WeightGauge, type LastScan } from './PackStationParts'
import s from './pack.module.css'

export interface PackPhoneProps {
  parcelRef: string
  who: string
  tags: ReactNode
  /** Above everything: the end after a buy, a status banner, a result. */
  top: ReactNode
  /** The end after a buy replaces the scan, the weight and the buttons. */
  ended: boolean
  items: readonly PackItem[]
  counts: ScanCounts
  /** Units scanned once too often, per line (red cells). */
  extras: ScanExtras
  /** The last counted line (the card beside the ring), the ring's flash and what a screen reader hears. */
  last: LastScan | null
  flash: 'good' | 'bad' | null
  said: string
  sound: boolean
  onSound: (on: boolean) => void
  onScan: (code: string) => void
  notice: ReactNode
  leftText: string
  weight: string
  onWeight: (value: string) => void
  /** The products' weight (the gauge's band), grams; none → words only. */
  expectedGrams: number | null | undefined
  /** "Label: Poste Italiane Crono · Amazon Buy Shipping · €5.92." */
  labelLine: ReactNode
  printWord: string
  printHeld: string | null
  onPrint: () => void
  problemHeld: string | null
  onProblem: () => void
}

export function PackPhone(p: PackPhoneProps) {
  const ring = ringView(p.items, p.counts)
  const lines = (
    <FloorList label="Lines">
      {p.items.map((item) => {
        const scanned = p.counts[item.id] ?? 0
        return (
          <FloorListRow
            key={item.id}
            icon={<Thumbnail src={item.thumbnailUrl ?? null} alt={productWords(item) || item.sku} size="lg" hoverPreview={false} />}
            title={<span className={s.mono}>{item.sku}</span>}
            meta={(
              <span className={s.phoneLine}>
                {productWords(item) && <span>{productWords(item)}</span>}
                <LineCells item={item} scanned={scanned} extra={p.extras[item.id] ?? 0} size="lg" />
              </span>
            )}
          />
        )
      })}
    </FloorList>
  )
  return (
    <div className={s.phone}>
      <FloorFrame
        fill={false}
        label="Pack"
        header={<FloorHeader title={p.parcelRef} />}
        actions={p.ended ? undefined : (
          <FloorActionBar
            label="Pack"
            actions={[
              { label: p.printWord, onPress: p.onPrint, heldReason: p.printHeld },
            ]}
          />
        )}
      >
        <div className={s.floorMain}>
          {p.top}
          <p className={s.phoneWho}><span>{p.who}</span>{p.tags && <span className={s.tags}>{p.tags}</span>}</p>
          {!p.ended && (
            <div className={s.row}>
              <SoundSwitch on={p.sound} onChange={p.onSound} />
              <span className={s.grow} />
              <Button touch heldReason={p.problemHeld} onClick={p.onProblem}>Problem</Button>
            </div>
          )}
          {!p.ended && (
            <ScanInput
              id="pack-station-scan"
              label="Scan items"
              hint={p.leftText}
              scannedLabel={(code) => `Read ${code}`}
              keepFocus={false}
              onScan={(code) => p.onScan(code)}
            />
          )}
          {!p.ended && <ScanHero {...ring} last={p.last} flash={p.flash} said={p.said} phone />}
          {!p.ended && p.notice}
          {lines}
          {!p.ended && (
            <>
              <Field label="Weight" htmlFor="pack-phone-weight" error={measureError(p.weight)}>
                <Input id="pack-phone-weight" touch inputMode="decimal" value={p.weight} onChange={(e) => p.onWeight(e.target.value)} suffix="g" />
              </Field>
              <WeightGauge expectedGrams={p.expectedGrams} typed={p.weight} parcelRef={p.parcelRef} />
              <p className={s.mutedLine}>{p.labelLine}</p>
              {p.printHeld && <p className={s.mutedLine}>{p.printWord} waits: {p.printHeld}.</p>}
            </>
          )}
        </div>
      </FloorFrame>
    </div>
  )
}
