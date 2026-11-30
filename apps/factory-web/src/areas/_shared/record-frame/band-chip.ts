import type { Tone } from '@nexus/ui/primitives'
import './band-chip.css'

// owr-b-16 (BASE): moved from areas/sales/customers/record/view/CustomerBandParts.tsx — the ONE way every design band (D12) draws its
// chips: a DS Pill / Tag gets `className={chipClassOf(tone)}`. Never a second part for the same look.
// ---- owr-b-12 (12.2; BASE look B-7 (1)(2); prototype rec.js:190 custBand `flag t-red` / `flag t-emerald`, rec.js:171 needChips, v2.css:78
// `.flag` = the tone's soft ground, its words and a 1 px rule in the tone; the tones v2.css:7 blue · :12 yellow · :13 emerald · :14 red,
// dark :18/:23/:24/:25) — each band chip in the design's group tone with its outline (band-chip.css `.fw-band-chip.is-<tone>`). The DS
// success pill is blue in this theme, so "Active" takes the grid's emerald tone, as the order sheet does (lib/order-cells/order-cells.css:201-210).
type ChipTone = 'emerald' | 'red' | 'blue' | 'yellow' | 'slate'
/** The design's tone of a DS tone (the customer's own states the design does not draw keep their DS meaning in a group tone). */
const CHIP_TONE: Readonly<Record<Tone, ChipTone>> = { success: 'emerald', danger: 'red', info: 'blue', warning: 'yellow', neutral: 'slate' }
/** The class a band chip adds to its DS Pill / Tag: the design's flag in that tone. */
export function chipClassOf(tone: Tone): string {
  return `fw-band-chip is-${CHIP_TONE[tone]}`
}
// ---- end owr-b-12
