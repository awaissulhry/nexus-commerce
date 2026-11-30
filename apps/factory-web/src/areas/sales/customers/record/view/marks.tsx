import type { ReactNode } from 'react'
import { ArrowLeftRight, Banknote, BarChart3, Check, FileText, Hourglass, Lock, Mail, Pause, type LucideIcon } from 'lucide-react'
import type { SectionTone } from '../../../../../lib/record-sections/Kit'

/**
 * owr-s2-10b step 3 (O10; prototype rec.js custBody: each `sec({ icon, tone })` of the Money and Terms tabs) — the customer tabs'
 * section marks: the tinted icon tile and its tone, so a section draws the design's head (the tile, the title, the count, ⓘ at its right,
 * the answer as its first line: the record kit's marked head). One mark per section id; the view passes `{ ...markOf(id) }` to its head.
 */
export const CUSTOMER_MARKS: Readonly<Record<string, { readonly icon: LucideIcon; readonly tone: SectionTone }>> = Object.freeze({
  // Money (rec.js money: Balance chart emerald · To collect hourglass yellow · Invoices file slate · Payments bank slate · Credit lock blue
  // · Statement mail slate · Price check swap yellow · Margin chart slate)
  balance: { icon: BarChart3, tone: 'emerald' },
  collect: { icon: Hourglass, tone: 'yellow' },
  invoices: { icon: FileText, tone: 'slate' },
  received: { icon: Banknote, tone: 'slate' },
  credit: { icon: Lock, tone: 'blue' },
  statement: { icon: Mail, tone: 'slate' },
  'price-check': { icon: ArrowLeftRight, tone: 'yellow' },
  margin: { icon: BarChart3, tone: 'slate' },
  // Terms (rec.js terms: Hold pause emerald / red when held · Commercial terms bank blue · Requirements check orange · Tax identity file slate)
  'party-hold': { icon: Pause, tone: 'emerald' },
  'party-commercial': { icon: Banknote, tone: 'blue' },
  'party-requirements': { icon: Check, tone: 'orange' },
  'party-identity': { icon: FileText, tone: 'slate' },
})

/** A section's mark for its head (none for an id the design gives no mark: the head as before). `tone` overrides (Hold: red when held). */
export function markOf(id: string, tone?: SectionTone): { icon?: ReactNode; tone?: SectionTone } {
  const mark = CUSTOMER_MARKS[id]
  if (!mark) return {}
  const Icon = mark.icon
  return { icon: <Icon aria-hidden />, tone: tone ?? mark.tone }
}
