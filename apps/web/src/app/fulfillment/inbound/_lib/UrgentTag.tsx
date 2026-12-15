/**
 * FBA v3 X07 — the urgent tag of a shipment (Arrivals' grid and cards, the Receive desk): "Urgent · 3 SKUs out" (danger)
 * or "1 critical" (warning), with the warning glyph; its title names each SKU and its status. Nothing urgent (or the
 * supply status not read) → nothing drawn. The words are `urgentModel.ts`. A DS Pill with `icon` (the glyph sits inline;
 * a bare svg in a Tag stacks above its words). Read only; no hook, so any cell may draw it.
 */
import { AlertTriangle } from 'lucide-react'
import { Pill } from '@/design-system/primitives'
import { urgentSkusOf, urgentTag } from './urgentModel'

export function UrgentTag({ urgent }: { urgent: unknown }) {
  const tag = urgentTag(urgentSkusOf(urgent))
  if (!tag) return null
  return (
    <Pill tone={tag.tone} size="sm" icon={<AlertTriangle size={11} aria-hidden />} title={tag.title}>
      {tag.words}<span className="nds-vh">. {tag.title}</span>
    </Pill>
  )
}
