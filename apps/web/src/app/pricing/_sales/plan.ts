/** New sale — the lines of the server put together for the eye: sizes of a product that get the same are one line. Pure: `plan.vitest.test.ts`. */
import type { PlanLine, SaleAsk } from '../_lib/answers'

export interface PlanGroup {
  id: string
  name: string
  colour: string | null
  /** Set when not all sizes of the product get the same. */
  sizes: string[] | null
  lines: PlanLine[]
  first: PlanLine
}
export function groupLines(lines: readonly PlanLine[]): PlanGroup[] {
  const products = new Map<string, PlanLine[]>()
  for (const l of lines) { const key = `${l.name}|${l.colour ?? ''}`; products.set(key, [...(products.get(key) ?? []), l]) }
  return [...products].flatMap(([key, all]) => {
    const same = new Map<string, PlanLine[]>()
    for (const l of all) { const k = [l.nowCents, l.saleCents, l.keepCents, l.oldCents, l.ok, l.words, l.ask].join('|'); same.set(k, [...(same.get(k) ?? []), l]) }
    return [...same.values()].map((group, i) => ({ id: `${key}|${i}`, name: group[0].name, colour: group[0].colour, sizes: same.size > 1 ? group.map((l) => l.size ?? l.sku) : null, lines: group, first: group[0] }))
  })
}
/** How many lines a person sees for these prices: each market has its own. */
export const seenLines = (lines: readonly PlanLine[]): number => [...new Set(lines.map((l) => l.column))].reduce((n, c) => n + groupLines(lines.filter((l) => l.column === c)).length, 0)
/** "Nero · 3XL" · "Nero · 5 sizes": two sizes by name, more as a number (all of them in the tip). */
export const groupWords = (g: Pick<PlanGroup, 'colour' | 'sizes'>) => [g.colour, g.sizes && (g.sizes.length > 2 ? `${g.sizes.length} sizes` : g.sizes.join(', '))].filter(Boolean).join(' · ')
/** "2 prices leave less than 15 %, 1 of them loses money": what is said of the lines that go although Nexus asks. */
export function lowWords(low: ReadonlyArray<Pick<PlanLine, 'keepCents' | 'noRate' | 'limitsAsk'>>): string {
  const one = low.length === 1, loss = low.filter((l) => l.keepCents !== null && l.keepCents < 0).length
  if (loss === low.length) return one ? 'loses money' : 'lose money'
  const rest = low.filter((l) => !(l.keepCents !== null && l.keepCents < 0))
  const what = rest.every((l) => l.noRate) ? (one ? 'has a floor nobody could look at' : 'have a floor nobody could look at') : rest.every((l) => l.limitsAsk) ? (one ? 'is under your floor with the rate of today' : 'are under your floor with the rate of today') : rest.some((l) => l.noRate || l.limitsAsk) ? 'are under a floor' : `${one ? 'leaves' : 'leave'} less than 15 %`
  return `${what}${loss ? `, ${loss} of them ${loss === 1 ? 'loses' : 'lose'} money,` : ''}`
}
/** The sale's words for "how much", as they stand in the list: "20 % off", "€10 off", "€89.90". */
export interface SaleForm { name: string; how: SaleAsk['how']; amount: string; endsIn90: boolean; firstDay: string; lastDay: string; where: string[]; own: Record<string, number> }
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x))
/** The form still says what the saved sale says. A Save then would take its prices off the channel and send the same ones again. */
export function sameAsSaved(form: SaleForm, amount: number | null, ask: SaleAsk): boolean {
  const own = Object.keys(form.own)
  return form.name.trim() === ask.name.trim() && form.how === ask.how && amount === ask.value && form.endsIn90 === ask.endsIn90 && form.firstDay === ask.firstDay && form.lastDay === ask.lastDay
    && sameSet(form.where, ask.where) && sameSet(own, Object.keys(ask.own ?? {})) && own.every((id) => form.own[id] === ask.own?.[id])
}
/** Why nothing can be asked yet; null = the form is whole. */
export function formProblem(form: SaleForm, products: number, amount: number | null, typed?: string | null): string | null {
  if (!products) return 'Add products first'
  if (amount === null || amount <= 0) return typed ?? 'Type how much'
  if (form.how === 'PERCENT' && amount >= 100) return 'A sale takes off less than 100 %'
  if (!form.firstDay || !form.lastDay) return 'Choose both days'
  if (form.lastDay < form.firstDay) return 'The last day must not be before the first day'
  if (!form.where.length) return 'Tick where'
  return null
}
