import type { Uom } from './units'

/**
 * A unit as a person reads it beside a number, short, in their language: "12 pcs", "3.5 ft²", "4 pelli". ONE table for every page and every paper: a
 * code of the app (PCS, FT2) or of the e-invoice (PZ, MQ) never reaches a reader. The pages' own catalogue (stock `uom.*`) says the same words.
 */
export const UNIT_SHORT: Readonly<Record<Uom, { readonly it: string; readonly en: string }>> = Object.freeze({
  PCS: { it: 'pz', en: 'pcs' },
  PAIR: { it: 'paia', en: 'pairs' },
  SET: { it: 'set', en: 'set' },
  M: { it: 'm', en: 'm' },
  CM: { it: 'cm', en: 'cm' },
  MM: { it: 'mm', en: 'mm' },
  M2: { it: 'm²', en: 'm²' },
  DM2: { it: 'dm²', en: 'dm²' },
  FT2: { it: 'ft²', en: 'ft²' },
  KG: { it: 'kg', en: 'kg' },
  G: { it: 'g', en: 'g' },
  L: { it: 'l', en: 'l' },
  HIDE: { it: 'pelli', en: 'hides' },
  SIDE: { it: 'mezze pelli', en: 'sides' },
  ROLL: { it: 'rotoli', en: 'rolls' },
  CONE: { it: 'coni', en: 'cones' },
  BOX: { it: 'scatole', en: 'boxes' },
})

/** The same units under the codes of an invoice line. */
const ALSO: Readonly<Record<string, Uom>> = Object.freeze({
  PC: 'PCS', PZ: 'PCS', 'N.': 'PCS', 'NO.': 'PCS', NR: 'PCS', N: 'PCS', PEZZI: 'PCS', PIECES: 'PCS',
  PA: 'PAIR', PR: 'PAIR', PAIA: 'PAIR', PAIRS: 'PAIR',
  MT: 'M', MTR: 'M', MQ: 'M2', MTK: 'M2', KGM: 'KG',
})

/** What is counted one by one has a word for one: "1 pelle", "1 roll". */
const ONE: Readonly<Partial<Record<Uom, { readonly it: string; readonly en: string }>>> = Object.freeze({
  PAIR: { it: 'paio', en: 'pair' },
  HIDE: { it: 'pelle', en: 'hide' },
  SIDE: { it: 'mezza pelle', en: 'side' },
  ROLL: { it: 'rotolo', en: 'roll' },
  CONE: { it: 'cono', en: 'cone' },
  BOX: { it: 'scatola', en: 'box' },
})
const isOne = (quantity: string | undefined): boolean => quantity !== undefined && /^1(?:\.0+)?$/.test(quantity.trim())

/**
 * A unit nobody knows is said as it was typed. None: nothing. A page in another language (Urdu, on the floor) reads the English ones. `quantity`: the
 * number beside it, where it is at hand (a paper): one of them is said as one.
 */
export function unitShort(uom: string | null | undefined, locale: string, quantity?: string): string {
  const typed = uom?.trim() ?? ''
  const code = typed.toUpperCase()
  const known = (ALSO[code] ?? code) as Uom
  const unit = UNIT_SHORT[known] as { readonly it: string; readonly en: string } | undefined
  if (!unit) return typed
  const language = locale === 'it' ? 'it' : 'en'
  return ((isOne(quantity) ? ONE[known] : undefined) ?? unit)[language]
}

/** A quantity with its unit, for a sentence: "28 pcs", "1 hide", "3.5 ft²". The number stays as it is given. */
export const withUnit = (quantity: { toString(): string } | string | number, uom: string | null | undefined, locale: string): string => {
  const number = String(quantity)
  return `${number} ${unitShort(uom, locale, number)}`.trimEnd()
}
/** The units a message lists: "pcs, ft², m²". */
export const unitList = (uoms: readonly string[], locale: string): string => uoms.map((uom) => unitShort(uom, locale)).join(', ')
