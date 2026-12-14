'use client'
import { NextStepHero } from '@/design-system/components/NextStepHero'
import { DueCell } from '@/design-system/components/DueCell'
import { Button } from '@/design-system/primitives'

/**
 * NextStepHero (Outbound order window, visual pass §9, boards O07–O10; 2026-12-14): a record's ONE next step at the top
 * of its detail — one sentence, why, the due line, ONE action. A tinted surface with a hairline all round (never a left
 * accent bar). Tones: danger · warning · info · success · neutral; `loading` keeps the height. Verify light and dark,
 * 1440 and 390 px (the action takes the full width, 44 px). Keyboard: the action is the one stop.
 */
const NOW = '2026-12-14T12:00:00Z'

export function NextStepHeroExample() {
  return (
    <div style={{ display: 'grid', gap: 'var(--nds-space-8)' }}>
      <NextStepHero tone="danger" title="Late 21 h · Ready to ship" description="Stock covers both lines. The carrier rates show once the shipment exists."
        due={<DueCell variant="bar" now={NOW} value={{ due: '2026-12-13T15:00:00Z' }} lateInHours />}
        action={<Button variant="primary">Create shipment</Button>} />
      <NextStepHero tone="warning" icon="pause" title="On hold: buyer asked to wait" description="Release sends the parcel back to Not packed; then pick, pack and buy the label."
        action={<Button variant="primary">Release</Button>} />
      <NextStepHero tone="info" title="Parcel 2 needs a label" description="Parcel 1 has its label. Parcel 2: Sendcloud · GLS Business."
        action={<Button variant="primary">Buy label · €6.20 (parcel 2)</Button>} />
      <NextStepHero tone="success" title="Delivered" description="Nothing left to do." />
      <NextStepHero loading />
    </div>
  )
}
