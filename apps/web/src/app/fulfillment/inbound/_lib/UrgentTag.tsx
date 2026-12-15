/**
 * FBA v3 X07 — the urgent tag beside a shipment's type tag (Arrivals' grid and cards, the Receive desk): "Urgent · 3 SKUs
 * out" (danger) or "1 critical" (warning); its title names each SKU and its status. Nothing urgent (or the supply status
 * not read) → nothing drawn. The words are `urgentModel.ts`. Read only; no hook, so any cell may draw it.
 */
import { AlertTriangle } from 'lucide-react'
import { Tag } from '@/design-system/primitives'
import { urgentSkusOf, urgentTag } from './urgentModel'

export function UrgentTag({ urgent }: { urgent: unknown }) {
  const tag = urgentTag(urgentSkusOf(urgent))
  if (!tag) return null
  return (
    <Tag tone={tag.tone} title={tag.title}>
      <AlertTriangle size={11} aria-hidden /> {tag.words}<span className="nds-vh">. {tag.title}</span>
    </Tag>
  )
}
