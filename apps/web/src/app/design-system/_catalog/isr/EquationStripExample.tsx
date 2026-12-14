import { EquationStrip } from '@/design-system/components/EquationStrip'

/*
 * 2026-12-14 — ISR v2 W0-DS2: the "why this number" line (`packages/ui/src/components/EquationStrip`, boards S03, S03b,
 * S03P). Verify: terms read label then value, the result is emphasised, the note follows after "·"; a screen reader hears
 * one sentence; an unknown value shows "—"; on a phone it wraps between whole terms. Light and dark, 1440 and 390.
 */
export function EquationStripExample() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--nds-space-12)' }}>
      <EquationStrip
        terms={[{ value: 13, label: 'On hand' }, { value: 3, label: 'reserved', op: '−' }, { value: 1, label: 'buffer', op: '−' }]}
        result={{ value: 9, label: 'to sell' }}
      />
      <EquationStrip
        terms={[{ value: 12, label: 'own' }, { value: 4, label: 'shared' }, { value: null, label: 'buffer', op: '−' }]}
        result={{ value: 14, label: 'on the channel' }}
        note="drift Shopify −1"
        noteTone="warning"
      />
    </div>
  )
}
