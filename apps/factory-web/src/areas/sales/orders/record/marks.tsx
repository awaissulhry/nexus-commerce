import type { ReactNode } from 'react'
import { ArrowLeftRight, Banknote, Box, CalendarDays, Camera, ChartColumn, Check, Clock, Factory, FileText, Hourglass, Image as ImageIcon, Layers, Lock, TriangleAlert } from 'lucide-react'
import type { SectionTone } from '../../../../lib/record-sections/Kit'

/**
 * owb-of-lm2 (LOOK MATCH; the Owner 2026-11-28: "the exact replicate" of the prototype) — the mark of each section of the order page's
 * tabs, as the prototype draws it (rec.js productionTab, changesTab, moneyTab, files.js: `sec({ icon, tone })`): its icon tile and
 * tone. A section draws its mark only on the real page (the flow's reads are there: `flow` non-null); a design case keeps today's head.
 * Decorative: the title says it in words.
 */
export const SECTION_MARKS = {
  // Production
  now: { icon: Factory, tone: 'red' },
  'work-orders': { icon: Box, tone: 'cyan' },
  floor: { icon: Camera, tone: 'slate' },
  holds: { icon: TriangleAlert, tone: 'yellow' },
  dates: { icon: CalendarDays, tone: 'red' },
  specs: { icon: ImageIcon, tone: 'pink' },
  materials: { icon: Layers, tone: 'emerald' },
  // Changes
  waiting: { icon: Hourglass, tone: 'yellow' },
  freeze: { icon: Lock, tone: 'blue' },
  confirmation: { icon: Check, tone: 'pink' },
  history: { icon: Clock, tone: 'blue' },
  // Money
  totals: { icon: ChartColumn, tone: 'blue' },
  payments: { icon: Banknote, tone: 'yellow' },
  'payment-notices': { icon: Banknote, tone: 'yellow' },
  invoices: { icon: FileText, tone: 'slate' },
  // owr-s2-30 (look round 5 S2-15; prototype rec.js:680 `sec({ title:'Price check', icon:'swap', tone:un.length ? 'yellow' : 'emerald' })`,
  // :685 `sec({ title:'Margin', icon:'chart', tone:low ? 'yellow' : 'emerald' })`): the tone here is the calm one; the section says yellow
  // itself while a line differs / the margin is under the target.
  'price-check': { icon: ArrowLeftRight, tone: 'emerald' },
  margin: { icon: ChartColumn, tone: 'emerald' },
  // Files
  asks: { icon: Hourglass, tone: 'yellow' },
  files: { icon: FileText, tone: 'blue' },
} as const satisfies Record<string, { readonly icon: typeof Factory; readonly tone: SectionTone }>

export type MarkedSection = keyof typeof SECTION_MARKS

/** The Section props of a section's mark on the real page (`flow` non-null), nothing in a design case. */
export function sectionMarkOf(flow: unknown, id: MarkedSection, count?: number | null): { icon?: ReactNode; tone?: SectionTone; count?: number | null } {
  if (flow === null || flow === undefined || flow === false) return {}
  const { icon: Icon, tone } = SECTION_MARKS[id]
  return { icon: <Icon aria-hidden />, tone, ...(count === undefined ? {} : { count }) }
}

/** owb-of-lm8: a DS tone (a Banner's) in the design's tints (prototype answerLine: yellow for a wait, red for a stop …). */
export const ANSWER_TONE: Readonly<Record<string, SectionTone>> = Object.freeze({ warning: 'yellow', danger: 'red', info: 'blue', success: 'emerald', neutral: 'slate' })
