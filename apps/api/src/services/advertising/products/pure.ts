/** The rules of the page Products, without a database: which sizes are there, how many buyers find theirs, and what comes next. */
import type { AdsProductColour, AdsProductStageAt, AdsProductStep, AdsProductStepKind } from '@nexus/shared/ads-products'
import { ADS_PRODUCT_STEPS } from '@nexus/shared/ads-products'
import { sizeKey } from '../../reviews/review-fit.js'

/** One size of one colour. `sold`: pieces in 12 months. */
export interface Child { id: string; size: string | null; colour: string | null; units: number; sold: number; perDay: number | null; costKnown: boolean }

const ORDER = ['XXXS', 'XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', '4XL', '5XL', '6XL']
/** XS before L before 3XL; numbers by their number; words by the alphabet, last. */
export function bySize(a: string, b: string): number {
  const rank = (s: string): [number, number] => { const k = sizeKey(s), i = ORDER.indexOf(k), n = Number(k.replace(',', '.').match(/^\d+(\.\d+)?/)?.[0]); return i >= 0 ? [0, i] : Number.isFinite(n) ? [1, n] : [2, 0] }, [x, y] = [rank(a), rank(b)]
  return x[0] - y[0] || x[1] - y[1] || a.localeCompare(b)
}
/** Of 100 buyers so many find their size and colour in stock, counted by what was sold in 12 months; null: nothing was sold. */
export function servedOf(children: readonly Child[]): number | null {
  const all = children.reduce((n, c) => n + c.sold, 0)
  return all > 0 ? Math.round((children.filter((c) => c.units > 0).reduce((n, c) => n + c.sold, 0) / all) * 100) : null
}
/** Each colour with its sizes in order, the colour that sells most first. A product without sizes has none. */
export function coloursOf(children: readonly Child[]): AdsProductColour[] {
  const by = new Map<string, Child[]>()
  for (const c of children) if (c.size || c.colour) by.set(c.colour ?? '', [...(by.get(c.colour ?? '') ?? []), c])
  const total = children.reduce((n, c) => n + c.sold, 0), sold = (cs: readonly Child[]) => cs.reduce((n, c) => n + c.sold, 0)
  return [...by].sort((a, b) => sold(b[1]) - sold(a[1]) || a[0].localeCompare(b[0])).map(([name, cs]) => {
    const sizes = new Map<string, { name: string; units: number; sold: number }>()
    for (const c of cs) { const key = sizeKey(c.size ?? ''), at = sizes.get(key); if (at) { at.units += c.units; at.sold += c.sold } else sizes.set(key, { name: c.size ?? 'One size', units: c.units, sold: c.sold }) }
    return { name, sizes: [...sizes.values()].sort((a, b) => bySize(a.name, b.name)).map((s) => ({ name: s.name, units: s.units, sharePct: total > 0 ? Math.round((s.sold / total) * 100) : null })) }
  })
}
/** A colour in which the sizes most people buy are gone: under this part of its own buyers finds a piece. */
const COLOUR_GONE = 50
/** It has to matter: this part of all buyers wants this colour. */
const COLOUR_COUNTS = 10
export function colourGone(children: readonly Child[]): { name: string; served: number } | null {
  const by = new Map<string, Child[]>(), all = children.reduce((n, c) => n + c.sold, 0)
  for (const c of children) if (c.colour) by.set(c.colour, [...(by.get(c.colour) ?? []), c])
  const gone = [...by].flatMap(([name, cs]) => { const served = servedOf(cs), part = all > 0 ? (cs.reduce((n, c) => n + c.sold, 0) / all) * 100 : 0; return served !== null && served < COLOUR_GONE && part >= COLOUR_COUNTS ? [{ name, served, part }] : [] }).sort((a, b) => b.part - a.part)[0]
  return gone ? { name: gone.name, served: gone.served } : null
}
/** Days until all of it is sold; null: nobody knows how fast it sells. */
export function daysOf(children: ReadonlyArray<Pick<Child, 'units' | 'perDay'>>): number | null {
  const pace = children.reduce((n, c) => n + (c.perDay ?? 0), 0), units = children.reduce((n, c) => n + Math.max(0, c.units), 0)
  return units <= 0 ? 0 : pace > 0 ? Math.floor(units / pace) : null
}

export interface StepFacts {
  children: readonly Child[]; units: number | null; days: number | null; next: { day: string; units: number } | null
  /** Campaigns that are on or paused, over all shops. */
  campaigns: number; old: number | null; /** A stage the check of the playbook proposes now. */ ready: string | null
}
/** Fewer days than this and no delivery before: it ends soon. */
export const SOON_DAYS = 14
export function stepsOf(f: StepFacts, today: string): AdsProductStep[] {
  const out: AdsProductStep[] = [], put = (kind: AdsProductStepKind, n: number | null, what: string | null = null) => out.push({ kind, n, what }), missing = f.children.filter((c) => !c.costKnown).length, gone = f.units !== null && f.units > 0 ? colourGone(f.children) : null
  if (f.units !== null && f.units <= 0 && f.campaigns > 0) put('sold_out', f.campaigns, f.next?.day ?? null)
  if (missing > 0) put('cost', missing)
  const until = f.days === null ? null : new Date(Date.parse(`${today}T00:00:00Z`) + f.days * 86_400_000).toISOString().slice(0, 10)
  if (f.units !== null && f.units > 0 && f.days !== null && f.days < SOON_DAYS && !(f.next && until && f.next.day <= until)) put('ends_soon', f.days, f.next?.day ?? null)
  if (gone) put('sizes', gone.served, gone.name)
  if (f.ready) put('stage', null, f.ready)
  if (f.old) put('old_stock', f.old)
  if (f.campaigns === 0 && (f.units ?? 0) > 0) put('no_ads', f.units)
  return out.sort((a, b) => ADS_PRODUCT_STEPS.indexOf(a.kind) - ADS_PRODUCT_STEPS.indexOf(b.kind))
}
/** One stage when all its markets have the same one; null: none, or not the same. */
export const oneStage = (stages: readonly AdsProductStageAt[]): AdsProductStageAt['stage'] => { const own = [...new Set(stages.map((s) => s.stage))]; return own.length === 1 ? own[0]! : null }

// ── the tax of a market ──
export interface Taxed { vatRate: unknown; taxInclusive: boolean; region: string | null }
/** The tax of a market in percent; null: nobody filled it in, or it is no rate. */
export const taxPctOf = (v: unknown): number | null => { const x = v === null || v === undefined ? NaN : Number(v); return x > 0 && x < 100 ? x : null }
/**
 * What `adsPiece` needs to know of the tax. A market row that nobody filled in says "no tax inside" too. That is believed only in North
 * America, where the shop adds the tax at the till; anywhere else it is not known, or the higher number would stand as the one without tax.
 */
export const taxOf = (m: Taxed | undefined): { taxPct: number | null; taxInside: boolean } => (m && !m.taxInclusive ? { taxPct: null, taxInside: m.region !== 'NA' } : { taxPct: taxPctOf(m?.vatRate), taxInside: true })
