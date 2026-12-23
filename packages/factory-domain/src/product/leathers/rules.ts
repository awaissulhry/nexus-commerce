import { six } from '../../costing/sheet-components/rules'
import { Dec } from '../../tax/decimal'
import type { Words } from '../options/rules'
import type { RevisionStatus } from '../styles/revisions'

/**
 * owr-s4-5a (lane owr-, S4 step 1 = C9; design order-workflow-2026-11-25 mat.js "Main material: the leathers this product can be
 * made in. The customer picks one on the order line." and cost.js "the cost in <leather>"): the leathers of a product, pure.
 *
 *   the group     ONE option group per product (S4 lead answer 1), no schema: code LEATHER-<product code> (a suffix -2, -3 … when
 *                 the code is taken), name "<code> leathers", kind SINGLE, takes MATERIAL, the product's company; the product offers
 *                 it (StyleOptionGroup) with at least 1 and at most 1 pick and the main leather as its default. It is the product's
 *                 OWN group while no other product offers it; a group of the library other products offer too (BASE's seeded
 *                 SEED-OG-LEATHER) is read, never changed here (SHARED_GROUP).
 *   a leather     one value of the group per leather (a material of kind LEATHER), its code the material's code when it is made.
 *                 Every leather but the main one carries ONE library effect BOM_REPLACE: the main line's material → that leather
 *                 (the replaced line's quantity). The main leather carries none (an effect never puts in the material it
 *                 replaces: the database refuses it). Which material a value stands for: its BOM_REPLACE effect's material; for
 *                 the offer's default (the main leather) the material the other leathers' effects replace; else the material
 *                 with the value's code (`itemsOfValues`).
 *   taken out     a leather taken out is ARCHIVED, never deleted (orders and agreed prices name its value); put back, the SAME
 *                 value is restored, so they keep naming it.
 *   refusals      in words (409, `refusal/<CODE>`): NOT_DRAFT, NO_MAIN_LINE, NOT_LEATHER, MAIN_TAKEN_OUT, TWICE, SHARED_GROUP.
 *   costs         the cost now of a leather = the product's cost now (the cost sheet's own garment, with the main leather) + that
 *                 leather's own cost (the option-cost difference, costing/option-cost optionCosts); Keep keeps ONE total, the
 *                 main leather's (S4 lead answer 2): another leather's standard is the kept total + its own cost today, worked
 *                 out on read and marked `workedOut` (`leatherCostOf`). Decimal sums, six places.
 */

export const LEATHERS_MAX = 20
export const LEATHER_GROUP_PREFIX = 'LEATHER-'
export const LEATHER_GROUP_DESCRIPTION = 'The leathers this product can be made in. The customer picks one on the order line.'

const w = (it: string, en: string): Words => Object.freeze({ it, en })

export const LEATHER_REFUSALS = ['NOT_DRAFT', 'NO_MAIN_LINE', 'NOT_LEATHER', 'MAIN_TAKEN_OUT', 'TWICE', 'SHARED_GROUP'] as const
export type LeatherRefusal = (typeof LEATHER_REFUSALS)[number]

export const LEATHER_REFUSAL_WORDS: Readonly<Record<LeatherRefusal, Words>> = Object.freeze({
  NOT_DRAFT: w(
    "Le pelli si cambiano solo su una bozza: l'ultima revisione di questo prodotto è rilasciata. Avvia prima una nuova revisione.",
    'The leathers change on a draft only: the newest revision of this product is released. Start a new revision first.',
  ),
  NO_MAIN_LINE: w(
    'Prima segna il materiale principale nella distinta: la pelle che sceglie il cliente va in quella riga.',
    'Mark the main material in the material list first: the leather the customer picks goes into that line.',
  ),
  NOT_LEATHER: w("Solo una pelle attiva dell'azienda di questo prodotto può essere una delle sue pelli.", "Only an active leather of this product's company can be one of its leathers."),
  MAIN_TAKEN_OUT: w(
    "La pelle del materiale principale resta: segna prima un'altra riga come materiale principale, oppure tieni questa pelle.",
    "The main material's leather stays: mark another line as the main material first, or keep this leather.",
  ),
  TWICE: w('Una pelle è due volte nella lista: indica ogni pelle una volta sola.', 'A leather is in the list twice: name each leather once.'),
  SHARED_GROUP: w(
    'Le pelli di questo prodotto vengono da un gruppo di opzioni che offrono anche altri prodotti: cambiale nella libreria delle opzioni.',
    "This product's leathers come from an option group other products offer too: change them in the option library.",
  ),
})

/** Why the person may not change the leathers now (the read's `held`), beside the refusals. */
export const LEATHER_HELD_WORDS = Object.freeze({
  NO_RIGHT: w('Le leggi: cambiarle spetta a chi modifica la bozza del prodotto.', "You may read them: changing them is for people who edit the product's draft."),
  ARCHIVED: w('Il prodotto è archiviato: riattivalo prima di cambiarne le pelli.', 'The product is archived: reactivate it before changing its leathers.'),
  GROUP_ARCHIVED: w('Il gruppo delle pelli è archiviato: ripristinalo nella libreria delle opzioni.', 'The leathers group is archived: restore it in the option library.'),
})

// ---- the group's code and names -------------------------------------------------------------------------------------------

/** The product's own group code: LEATHER-<code>, else the first free LEATHER-<code>-2 … -99. */
export function leatherGroupCode(styleCode: string, taken: ReadonlySet<string>): string {
  const base = `${LEATHER_GROUP_PREFIX}${styleCode}`
  if (!taken.has(base)) return base
  for (let n = 2; n < 100; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`
  return `${base}-${taken.size + 1}`
}

/** A group code that may be a product's own (the prefix; ownership also needs no other product offering it). */
export const isLeatherGroupCode = (code: string): boolean => code.startsWith(LEATHER_GROUP_PREFIX)

export const leatherGroupNames = (styleCode: string): { readonly name: string; readonly nameI18n: { readonly it: string; readonly en: string } } => ({
  name: `${styleCode} leathers`,
  nameI18n: { it: `Pelli ${styleCode}`, en: `${styleCode} leathers` },
})

/** A value code free in the group: the material's code, else <code>-2 … (an option code has no spaces, at most 60 characters). */
export function freeValueCode(base: string, taken: ReadonlySet<string>): string {
  const code = base.slice(0, 56)
  if (!taken.has(code)) return code
  for (let n = 2; n < 1000; n++) if (!taken.has(`${code}-${n}`)) return `${code}-${n}`
  return `${code}-${taken.size + 1}`
}

// ---- which material a value stands for -------------------------------------------------------------------------------------

export interface LeatherValueFacts {
  readonly id: string
  readonly code: string
  readonly status: 'ACTIVE' | 'ARCHIVED'
}

export interface ReplaceEffectFacts {
  readonly id: string
  readonly valueId: string
  readonly itemId: string | null
  readonly targetItemId: string | null
}

/**
 * The material of each value (see the header): its BOM_REPLACE effect's material; for the offer's default, the material the
 * group's effects replace (the main leather when they were written); else the material whose code is the value's; else null.
 */
export function itemsOfValues(
  values: readonly LeatherValueFacts[],
  effects: readonly ReplaceEffectFacts[],
  defaultValueId: string | null,
  itemIdByCode: ReadonlyMap<string, string>,
): Map<string, string | null> {
  // The active leathers' effects first: an archived leather keeps the effect it had (an older main material, maybe).
  const active = new Set(values.filter((value) => value.status === 'ACTIVE').map((value) => value.id))
  const target = (effects.find((effect) => effect.targetItemId !== null && active.has(effect.valueId)) ?? effects.find((effect) => effect.targetItemId !== null))?.targetItemId ?? null
  return new Map(
    values.map((value) => {
      const own = effects.find((effect) => effect.valueId === value.id && effect.itemId !== null)
      if (own) return [value.id, own.itemId]
      if (value.id === defaultValueId && target !== null) return [value.id, target]
      return [value.id, itemIdByCode.get(value.code) ?? null]
    }),
  )
}

// ---- a leather that changes nothing ----------------------------------------------------------------------------------------

/** A line of the list of materials, as far as a picked leather can touch it. */
export interface ListLineFacts {
  readonly itemId: string
  readonly name: string
  readonly leather: boolean
  /** The line is taken only when this value is picked. */
  readonly optionValueId: string | null
}

const said = (name: string): string => name.trim().toLocaleLowerCase('en')

/**
 * What is cut when a customer picks this leather and the list of materials does not follow the pick: the leathers the list does have (none:
 * an empty array). null: all is well (the leather is in the list, takes the place of a material of it, or has its own line), it is the
 * leather the product is made in anyway, or the product has no list yet (its page says that by itself).
 */
export function cutInstead(
  leather: { readonly valueId: string; readonly itemId: string | null; readonly name: string; readonly isDefault: boolean },
  list: readonly ListLineFacts[],
  /** What the value does to the list: a material put in the place of another, or a leather added (a thread that matches is no leather). */
  effects: readonly { readonly valueId: string; readonly targetItemId: string | null; readonly adds: boolean }[],
): readonly string[] | null {
  if (list.length === 0) return null
  if (list.some((line) => line.optionValueId === leather.valueId || line.itemId === leather.itemId)) return null
  if (effects.some((effect) => effect.valueId === leather.valueId && (effect.adds || list.some((line) => line.itemId === effect.targetItemId)))) return null
  const leathers = [...new Set(list.filter((line) => line.leather && line.optionValueId === null).map((line) => line.name))]
  // Known by its name too: "Kangaroo" of the library stands for "Kangaroo 1.0 mm" of the list. The leather it is made in anyway names no material.
  if (list.some((line) => said(line.name).includes(said(leather.name)))) return null
  if (leather.itemId === null && leather.isDefault) return null
  return leathers
}

// ---- the refusals ----------------------------------------------------------------------------------------------------------

export interface LeatherItemFacts {
  readonly id: string
  readonly code: string
  readonly kind: string
  readonly status: 'ACTIVE' | 'ARCHIVED'
  readonly approval: string
  readonly companyId: string | null
}

export interface LeathersCheck {
  readonly itemIds: readonly string[]
  /** The product's newest revision's status; null: none yet. */
  readonly revisionStatus: RevisionStatus | null
  /** The material of the newest revision's main line; null: none. */
  readonly mainItemId: string | null
  readonly items: ReadonlyMap<string, LeatherItemFacts>
  /** The product's company (null: every company). */
  readonly companyId: string | null
  /** The product's leathers come from a group other products offer too. */
  readonly shared: boolean
}

export interface LeatherRefused {
  readonly code: LeatherRefusal
  readonly words: Words
  /** The leather the refusal is about (NOT_LEATHER, TWICE). */
  readonly itemId: string | null
}

const refused = (code: LeatherRefusal, itemId: string | null = null, words: Words = LEATHER_REFUSAL_WORDS[code]): LeatherRefused => ({ code, words, itemId })

/** Why one material cannot be a leather of the product (null: it can). */
export function notLeatherWords(item: LeatherItemFacts | undefined, companyId: string | null): Words | null {
  if (!item) return LEATHER_REFUSAL_WORDS.NOT_LEATHER
  if (item.kind !== 'LEATHER') return w(`${item.code} non è una pelle: scegli un materiale di tipo pelle.`, `${item.code} is not a leather: pick a material of kind leather.`)
  if (item.status !== 'ACTIVE') return w(`${item.code} è archiviato: riattivalo prima.`, `${item.code} is archived: reactivate it first.`)
  if (item.approval === 'BLOCKED') return w(`${item.code} è bloccato: nessuna opzione lo usa.`, `${item.code} is blocked: no option puts it in.`)
  if (item.companyId !== null && item.companyId !== companyId) return w(`${item.code} è di un'altra azienda.`, `${item.code} belongs to another company.`)
  return null
}

/** TWICE: a leather named twice (the body alone decides it, before anything is read). */
export function leathersTwice(itemIds: readonly string[]): LeatherRefused | null {
  const seen = new Set<string>()
  for (const itemId of itemIds) {
    if (seen.has(itemId)) return refused('TWICE', itemId)
    seen.add(itemId)
  }
  return null
}

/** The first refusal of a leathers change, in the order the person can act on it; null: it may be done. */
export function leathersRefusal(check: LeathersCheck): LeatherRefused | null {
  const twice = leathersTwice(check.itemIds)
  if (twice) return twice
  if (check.shared) return refused('SHARED_GROUP')
  if (check.revisionStatus === null || check.mainItemId === null) {
    if (check.revisionStatus !== null && check.revisionStatus !== 'DRAFT') return refused('NOT_DRAFT')
    return refused('NO_MAIN_LINE')
  }
  if (check.revisionStatus !== 'DRAFT') return refused('NOT_DRAFT')
  for (const itemId of check.itemIds) {
    const why = notLeatherWords(check.items.get(itemId), check.companyId)
    if (why) return refused('NOT_LEATHER', itemId, why)
  }
  if (!check.itemIds.includes(check.mainItemId)) return refused('MAIN_TAKEN_OUT', check.mainItemId)
  return null
}

// ---- the plan of a change --------------------------------------------------------------------------------------------------

export interface PlannedLeather {
  readonly itemId: string
  /** The value it keeps or restores; null: a new value (CREATE). */
  readonly valueId: string | null
  readonly action: 'KEEP' | 'RESTORE' | 'CREATE'
  /** CREATE: the new value's code. */
  readonly code: string | null
  readonly main: boolean
}

export interface LeathersPlan {
  readonly leathers: readonly PlannedLeather[]
  /** ACTIVE values whose leather is not wanted any more (or that stand for no material): archived, never deleted. */
  readonly archive: readonly string[]
}

/**
 * What a change does to the group's values: each wanted leather keeps its ACTIVE value, else restores its archived one (the
 * first), else gets a new value; every other ACTIVE value is archived.
 */
export function leathersPlan(input: {
  readonly values: readonly (LeatherValueFacts & { readonly itemId: string | null })[]
  readonly wanted: readonly { readonly id: string; readonly code: string }[]
  readonly mainItemId: string
}): LeathersPlan {
  const taken = new Set(input.values.map((value) => value.code))
  const used = new Set<string>()
  const leathers = input.wanted.map((item): PlannedLeather => {
    const mine = input.values.filter((value) => value.itemId === item.id && !used.has(value.id))
    const active = mine.find((value) => value.status === 'ACTIVE')
    const archived = mine.find((value) => value.status === 'ARCHIVED')
    const main = item.id === input.mainItemId
    if (active) {
      used.add(active.id)
      return { itemId: item.id, valueId: active.id, action: 'KEEP', code: null, main }
    }
    if (archived) {
      used.add(archived.id)
      return { itemId: item.id, valueId: archived.id, action: 'RESTORE', code: null, main }
    }
    const code = freeValueCode(item.code, taken)
    taken.add(code)
    return { itemId: item.id, valueId: null, action: 'CREATE', code, main }
  })
  const archive = input.values.filter((value) => value.status === 'ACTIVE' && !used.has(value.id)).map((value) => value.id)
  return { leathers, archive }
}

export interface ReplacePlan {
  readonly create: readonly { readonly valueId: string; readonly itemId: string }[]
  readonly retarget: readonly { readonly effectId: string; readonly valueId: string; readonly itemId: string }[]
  readonly remove: readonly { readonly effectId: string; readonly valueId: string }[]
}

/**
 * The BOM_REPLACE effects after a change: every leather but the main one has exactly one (the main line's material → that
 * leather); the main leather none. An effect already right stays; one that names another material or target is set again.
 */
export function replacePlan(input: {
  readonly leathers: readonly { readonly valueId: string; readonly itemId: string; readonly main: boolean }[]
  readonly effects: readonly ReplaceEffectFacts[]
  readonly mainItemId: string
}): ReplacePlan {
  const create: { valueId: string; itemId: string }[] = []
  const retarget: { effectId: string; valueId: string; itemId: string }[] = []
  const remove: { effectId: string; valueId: string }[] = []
  for (const leather of input.leathers) {
    const own = input.effects.filter((effect) => effect.valueId === leather.valueId)
    if (leather.main) {
      for (const effect of own) remove.push({ effectId: effect.id, valueId: leather.valueId })
      continue
    }
    const [first, ...extra] = own
    if (!first) create.push({ valueId: leather.valueId, itemId: leather.itemId })
    else if (first.itemId !== leather.itemId || first.targetItemId !== input.mainItemId) retarget.push({ effectId: first.id, valueId: leather.valueId, itemId: leather.itemId })
    for (const effect of extra) remove.push({ effectId: effect.id, valueId: leather.valueId })
  }
  return { create, retarget, remove }
}

/** The leathers in the read's order: the main one first, then the group's order. */
export function leatherOrder<L extends { readonly main: boolean; readonly seq: number; readonly code: string }>(leathers: readonly L[]): L[] {
  return [...leathers].sort((a, b) => (b.main ? 1 : 0) - (a.main ? 1 : 0) || a.seq - b.seq || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
}

// ---- the costs -------------------------------------------------------------------------------------------------------------

export const LEATHER_COST_FROM = ['KEPT', 'ROUGH'] as const
export type LeatherCostFrom = (typeof LEATHER_COST_FROM)[number]

export interface LeatherCost {
  /** The cost of one piece now in this leather (six places); null while a part is not known. */
  readonly costNow: string | null
  /** The standard the orders count with in this leather; null: none kept yet (or not known for this leather). */
  readonly standard: string | null
  /** KEPT: the kept standard cost; ROUGH: the rough standard of its kind (owr-s4-5 step 2); null: none. */
  readonly from: LeatherCostFrom | null
  /** Worked out on read: the kept (main leather's) total + this leather's own cost today, not kept itself. */
  readonly workedOut: boolean
}

/**
 * One leather's cost now and standard (see the header). `costNow`: the product's cost now (with the main leather); `own`: the
 * leather's own cost in the same size (null: not known); `kept`: the product's standard (the main leather's; null: none) and
 * `from` where it comes from — owr-s4-5 step 2: the kept standard (KEPT, the default), else the rough standard of its kind (ROUGH,
 * costing/keep/standard standardFrom); another leather's = that standard + its own cost, worked out either way.
 */
export function leatherCostOf(input: { readonly main: boolean; readonly costNow: string | null; readonly own: string | null; readonly kept: string | null; readonly from?: LeatherCostFrom | null }): LeatherCost {
  const from = input.kept === null ? null : (input.from ?? 'KEPT')
  if (input.main) return { costNow: input.costNow, standard: input.kept, from, workedOut: false }
  const costNow = input.costNow === null || input.own === null ? null : six(new Dec(input.costNow).plus(input.own))
  if (input.kept === null || input.own === null) return { costNow, standard: null, from: null, workedOut: false }
  return { costNow, standard: six(new Dec(input.kept).plus(input.own)), from, workedOut: true }
}
