import { asSaid, said, type BothWords, inWords, type Issue } from '../../core/errors'
import { LOCALES } from '../../email/rules'
import { defineMachine } from '../../state/machine'
import type { LocalisedNames } from '../materials/rules'
import { inScaleOrder, normaliseSizeCode, NOT_A_SIZE_WORDS, SIZE_CODE, SIZE_CODE_RULE, type PlacedSize } from '../sizes/rules'
import { customsProblems, normaliseCustoms } from './customs'
import { TO_MEASURE_SIZE } from './to-measure'
import { asksAgain } from './protection'
import { sizeShown } from '../sizes/shown'

/**
 * The style rules (plan A1 §2.4 B; features PRD-001, PRD-002, PRD-022, PRD-025, PRD-048, PRD-270), pure. A style
 * (factory-db `Style`) is the model we make: the parent of its colourways (./colourways), its colour x size SKUs
 * (./matrix, ./sku), its revisions (BOM, routing, label: ./revisions) and the orders and certificates that name it.
 *
 *   code        1 to 24 capital letters or digits, with . _ - inside, unique in the tenant; SKUs start with it, so it
 *               never changes once the style has SKUs
 *   range       (PRD-048) codes of the style's scale, in the scale's order, each once; a size newly put in the range is
 *               an ACTIVE size of the scale; the base (sample) size grading works from is one of them. The scale does
 *               not change once the style has SKUs.
 *   PPE         (PRD-270; Reg. (EU) 2016/425 art. 18, Annex I; PPE Guidelines items 14.2-14.4) the category; the
 *               harmonised standard it is made to and its class: none when it is not PPE; EN 17092 (garments: part 2
 *               AAA, 3 AA, 4 A, 5 B, 6 C) never on gloves, EN 13594 (levels 1, 2, 1KP, 2KP) only on gloves, both
 *               Category II at least
 *   MTM         a measurement template only for a style that may be made to measure, of its product type (the API
 *               checks the type)
 *   tracking    (PRD-025; Reg. (EU) 2016/425 art. 8(5)) a PPE garment carries a type, batch or serial number: its
 *               garments are traced by lot (the work order's batch)
 *   customs     (PRD-018, W2a) the commodity code, the country of origin and the net mass of one garment (./customs),
 *               each optional; W2b (B-W2b-25) who it is cut for (`gender`: MEN, WOMEN, UNISEX), apart from the CN
 *               code (CN chapters 61/62 split men's or boys' from women's or girls'; a unisex garment is declared as
 *               women's), optional
 *
 * DRAFT → ACTIVE (it has a released revision: it can be sold) → ARCHIVED, and back (PRD-022: never deleted).
 */

export const STYLE_STATUSES = ['DRAFT', 'ACTIVE', 'ARCHIVED'] as const
export type StyleStatus = (typeof STYLE_STATUSES)[number]
export const PRODUCT_TYPES = ['JACKET', 'TROUSERS', 'SUIT', 'GLOVES', 'VEST', 'OTHER'] as const
export type ProductType = (typeof PRODUCT_TYPES)[number]
export const PPE_CATEGORIES = ['NOT_PPE', 'CATEGORY_I', 'CATEGORY_II', 'CATEGORY_III'] as const
export type PpeCategory = (typeof PPE_CATEGORIES)[number]
/** W2b (B-W2b-25): who the style is cut for (factory-db StyleGender): men's or boys', women's or girls', both. */
export const STYLE_GENDERS = ['MEN', 'WOMEN', 'UNISEX'] as const
export type StyleGender = (typeof STYLE_GENDERS)[number]

/** What the style machine's guard reads. */
export interface StyleFacts {
  /** The style has a RELEASED revision. */
  readonly releasedRevision: boolean
}

/** DRAFT → ACTIVE (a released revision) → ARCHIVED; ARCHIVED → DRAFT, or ACTIVE again with a released revision. */
export const styleMachine = defineMachine<StyleStatus, StyleFacts>({
  name: 'style',
  states: STYLE_STATUSES,
  transitions: { DRAFT: ['ACTIVE', 'ARCHIVED'], ACTIVE: ['ARCHIVED'], ARCHIVED: ['DRAFT', 'ACTIVE'] },
  guards: { ACTIVE: (facts) => (facts.releasedRevision ? [] : ['a released version (its BOM, routing and label frozen)']) },
})

/** Where an archived style goes back to: ACTIVE when it has a released revision, else DRAFT. */
export const reactivatedStatus = (facts: StyleFacts): StyleStatus => (facts.releasedRevision ? 'ACTIVE' : 'DRAFT')

/** The style code: 1 to 24 capital letters or digits, with . _ - inside ("GT-JKT-01"). */
export const STYLE_CODE = /^[A-Z0-9](?:[A-Z0-9._-]{0,22}[A-Z0-9])?$/
export const STYLE_CODE_RULE = '1 to 24 capital letters or digits, with . _ - inside'
export const MAX_RANGE_SIZES = 60

export interface StyleFields {
  readonly code: string
  readonly name: string
  readonly nameI18n: LocalisedNames | null
  readonly description: string | null
  readonly productType: ProductType
  /** The season or collection ("FW27"). */
  readonly season: string | null
  /** The brand it is made for (private label); null: our own collection. */
  readonly brandPartyId: string | null
  readonly sizeScaleId: string
  /** The range: size codes of the scale, in its order. */
  readonly sizes: readonly string[]
  readonly baseSize: string | null
  readonly ppeCategory: PpeCategory
  /** Somebody said if it protects its rider; false: nobody did yet (`protects`). */
  readonly protectionSaid: boolean
  readonly ppeStandard: string | null
  readonly ppeClass: string | null
  readonly mtmAllowed: boolean
  readonly measurementTemplateId: string | null
  /** W2a customs and origin data (PRD-018, ./customs): HS 6 / CN 8 / TARIC 10 digits, ISO 3166-1 alpha-2, kg per garment. */
  readonly hsCode: string | null
  readonly originCountry: string | null
  readonly netMassKg: string | null
  /** W2b (B-W2b-25): who it is cut for, apart from the CN code; null: not on record. */
  readonly gender: StyleGender | null
}
export type StyleField = keyof StyleFields
export const STYLE_FIELDS: readonly StyleField[] = Object.freeze([
  'code', 'name', 'nameI18n', 'description', 'productType', 'season', 'brandPartyId', 'sizeScaleId', 'sizes', 'baseSize',
  'ppeCategory', 'protectionSaid', 'ppeStandard', 'ppeClass', 'mtmAllowed', 'measurementTemplateId', 'hsCode', 'originCountry', 'netMassKg', 'gender',
] as const)

/** A new style as typed: what is left out is empty (no range yet, not made to measure). Its protection left out is "not said yet", never "none". */
export type StyleInput = Pick<StyleFields, 'code' | 'name' | 'productType' | 'sizeScaleId'> & {
  readonly [Field in Exclude<StyleField, 'code' | 'name' | 'productType' | 'sizeScaleId'>]?: StyleFields[Field] | null | undefined
}
/** A change as typed: only the fields it names (null clears an optional one). */
export type StylePatch = { readonly [Field in StyleField]?: StyleFields[Field] | null | undefined }

/** The scale's sizes a range is checked against. */
export type ScaleSizes = readonly PlacedSize[]

/**
 * Does it protect its rider? What every safety wall asks (a return, a hold, a repair, an accident, the good garments): a product about which
 * nobody said anything counts as one that does.
 */
/** The category as a page reads it: NOT_SAID while nobody said if it protects its rider, whatever it is kept as. */
export const categorySaid = (style: { readonly ppeCategory: string; readonly protectionSaid: boolean }): string => (style.protectionSaid ? style.ppeCategory : 'NOT_SAID')
export const protects = (style: { readonly ppeCategory: string; readonly protectionSaid: boolean }): boolean => !style.protectionSaid || style.ppeCategory !== 'NOT_PPE'

/** The protection of a new style: as typed; nothing typed: not said yet, kept as Category II so that everything asks for it. A standard says it. */
function newProtection(input: StyleInput): Pick<StyleFields, 'ppeCategory' | 'protectionSaid' | 'ppeStandard' | 'ppeClass'> {
  const standard = { ppeStandard: input.ppeStandard ?? null, ppeClass: input.ppeClass ?? null }
  // Left open by who makes it: no category and no standard, wherever they come from, is an answer.
  if (input.protectionSaid === false) return { ppeCategory: 'CATEGORY_II', protectionSaid: false, ppeStandard: null, ppeClass: null }
  if (input.ppeCategory) return { ppeCategory: input.ppeCategory, protectionSaid: true, ...standard }
  return { ppeCategory: 'CATEGORY_II', protectionSaid: standard.ppeStandard !== null, ...standard }
}

// ---- PPE ----------------------------------------------------------------------------------------------------------------

/** EN 17092 (protective garments for motorcycle riders): the part says the class. */
const EN_17092 = /^EN 17092(?:-([1-6]))?(?::(\d{4}))?$/
export const EN_17092_CLASSES = ['AAA', 'AA', 'A', 'B', 'C'] as const
const EN_17092_PART_CLASS: Readonly<Record<string, (typeof EN_17092_CLASSES)[number]>> = { '2': 'AAA', '3': 'AA', '4': 'A', '5': 'B', '6': 'C' }
/** EN 13594 (protective gloves for motorcycle riders): level 1 or 2, with knuckle protection KP. */
const EN_13594 = /^EN 13594(?::(\d{4}))?$/
export const EN_13594_CLASSES = ['1', '2', '1KP', '2KP'] as const
const STANDARD = /^[A-Z][A-Z0-9 ./:+-]{1,39}$/

/** A standard as typed: trimmed, single spaces, upper case ("en 17092-4:2020" → "EN 17092-4:2020"). */
export const normaliseStandard = (value: string): string => value.trim().replace(/\s+/g, ' ').toUpperCase()

type PpeFields = Pick<StyleFields, 'productType' | 'ppeCategory' | 'ppeStandard' | 'ppeClass'>

/** The class an EN 17092 part sets ("EN 17092-4:2020" → A), or null. */
export function classOfStandard(standard: string | null): string | null {
  const part = standard === null ? undefined : EN_17092.exec(standard)?.[1]
  return part === undefined ? null : (EN_17092_PART_CLASS[part] ?? null)
}

export function ppeProblems(style: PpeFields): Issue[] {
  const { productType, ppeCategory, ppeStandard, ppeClass } = style
  if (ppeCategory === 'NOT_PPE') {
    const issues: Issue[] = []
    if (ppeStandard !== null) issues.push({ path: 'ppeStandard', ...inWords('A garment that is not PPE is made to no PPE standard.', 'Un capo che non è un DPI non segue una norma per DPI.') })
    if (ppeClass !== null) issues.push({ path: 'ppeClass', ...inWords('A garment that is not PPE has no protection class.', 'Un capo che non è un DPI non ha una classe di protezione.') })
    return issues
  }
  if (ppeStandard === null) return ppeClass === null ? [] : [{ path: 'ppeClass', ...inWords('Name the standard the class is of.', 'Scrivi la norma a cui appartiene la classe.') }]
  if (!STANDARD.test(ppeStandard)) return [{ path: 'ppeStandard', ...inWords('Write the standard with its edition, as "EN 17092-4:2020" (at most 40 characters).', 'Scrivi la norma con il suo anno, come «EN 17092-4:2020» (al massimo 40 caratteri).') }]
  const garment = EN_17092.exec(ppeStandard)
  if (garment) {
    if (garment[1] === '1') return [{ path: 'ppeStandard', ...inWords('EN 17092-1 holds the test methods: name the part of the class (EN 17092-2 to -6).', 'La EN 17092-1 contiene i metodi di prova: scrivi la parte della classe (da EN 17092-2 a -6).') }]
    if (productType === 'GLOVES') return [{ path: 'ppeStandard', ...inWords('Rider gloves are made to EN 13594, not EN 17092.', 'I guanti da moto seguono la EN 13594, non la EN 17092.') }]
    if (ppeCategory === 'CATEGORY_I') return [{ path: 'ppeCategory', ...inWords('A garment made to EN 17092 is Category II PPE (PPE Guidelines, items 14.2-14.4).', 'Un capo secondo la EN 17092 è un DPI di categoria II.') }]
    if (ppeClass !== null && !(EN_17092_CLASSES as readonly string[]).includes(ppeClass)) return [{ path: 'ppeClass', ...inWords(`EN 17092 classes are ${EN_17092_CLASSES.join(', ')}.`, `Le classi della EN 17092 sono ${EN_17092_CLASSES.join(', ')}.`) }]
    const partClass = classOfStandard(ppeStandard)
    if (partClass !== null && ppeClass !== null && ppeClass !== partClass) return [{ path: 'ppeClass', ...inWords(`${ppeStandard} is class ${partClass}.`, `${ppeStandard} è la classe ${partClass}.`) }]
    return []
  }
  if (EN_13594.test(ppeStandard)) {
    if (productType !== 'GLOVES') return [{ path: 'ppeStandard', ...inWords('EN 13594 is the standard of rider gloves.', 'La EN 13594 è la norma dei guanti da moto.') }]
    if (ppeCategory === 'CATEGORY_I') return [{ path: 'ppeCategory', ...inWords('Rider gloves made to EN 13594 are Category II PPE (PPE Guidelines, item 14.4).', 'I guanti da moto secondo la EN 13594 sono un DPI di categoria II.') }]
    if (ppeClass !== null && !(EN_13594_CLASSES as readonly string[]).includes(ppeClass)) return [{ path: 'ppeClass', ...inWords(`EN 13594 levels are ${EN_13594_CLASSES.join(', ')}.`, `I livelli della EN 13594 sono ${EN_13594_CLASSES.join(', ')}.`) }]
    return []
  }
  if (ppeClass !== null && (ppeClass.length > 20 || !/^[A-Z0-9][A-Z0-9 .+/-]*$/.test(ppeClass))) return [{ path: 'ppeClass', ...inWords('A class is at most 20 capital letters, digits, spaces or . + / -.', 'Una classe ha al massimo 20 lettere maiuscole, cifre, spazi o . + / -.') }]
  return []
}

/** The standard and class as stored: normalised, and an EN 17092 part's class filled in when left out. */
export function normalisePpe(style: Pick<StyleFields, 'ppeStandard' | 'ppeClass'>): Pick<StyleFields, 'ppeStandard' | 'ppeClass'> {
  const standard = style.ppeStandard === null ? null : normaliseStandard(style.ppeStandard)
  const typed = style.ppeClass === null ? null : style.ppeClass.trim().toUpperCase()
  return { ppeStandard: standard === '' ? null : standard, ppeClass: typed === '' || typed === null ? classOfStandard(standard) : typed }
}

/**
 * How the garments of a style are traced (PRD-025; Reg. (EU) 2016/425 art. 8(5): a type, batch or serial number on
 * each PPE garment): LOT for PPE (the work order's batch is on the label), NONE otherwise.
 */
export const garmentTracking = (style: Pick<StyleFields, 'ppeCategory'>): 'LOT' | 'NONE' => (style.ppeCategory === 'NOT_PPE' ? 'NONE' : 'LOT')

/** What a style's work orders already did with its garment numbering (Q31). */
export interface GarmentTrackingUses {
  readonly labels: number
  readonly serials: number
  readonly releases: number
}

/**
 * Why a style's batch / serial choice (Q31) can no longer change, in words, or null: once its work orders printed a
 * garment label, gave a serial or released a garment, the numbering on the garments that exist is fixed (Reg. (EU)
 * 2016/425 art. 8(5): the type, batch or serial number that identifies each PPE garment). The database's
 * factory_style_garment_tracking_guard holds the same rule.
 */
export function garmentTrackingRefusal(style: { readonly code: string; readonly tracking: 'BATCH' | 'SERIAL' }, uses: GarmentTrackingUses): string | null {
  const done = [uses.labels > 0 ? 'garment labels printed' : null, uses.serials > 0 ? 'serials given' : null, uses.releases > 0 ? 'garments released' : null].filter((entry): entry is string => entry !== null)
  if (done.length === 0) return null
  const list = done.length === 1 ? done[0] : `${done.slice(0, -1).join(', ')} and ${done.at(-1)}`
  return said(`Style ${style.code} has work orders with ${list}: its garments stay numbered by ${style.tracking === 'SERIAL' ? 'serial' : 'batch'} (Q31). Another numbering is a new style.`, `Il modello ${style.code} ha già ordini di lavoro: i suoi capi restano numerati per ${style.tracking === 'SERIAL' ? 'numero di serie' : 'lotto'}. Per un’altra numerazione fai un modello nuovo.`)
}

// ---- the range ----------------------------------------------------------------------------------------------------------

/**
 * The range against the scale: each code a size of it, each once; a size new to the range (not in `kept`) an ACTIVE
 * one; at most 60. Paths are `sizes/<index>`.
 */
export function rangeProblems(sizes: readonly string[], scale: ScaleSizes, kept: readonly string[] = []): Issue[] {
  if (sizes.length > MAX_RANGE_SIZES) return [{ path: 'sizes', ...inWords(`A range has at most ${MAX_RANGE_SIZES} sizes.`, `Un modello ha al massimo ${MAX_RANGE_SIZES} taglie.`) }]
  const byCode = new Map(scale.map((size) => [size.code, size]))
  const seen = new Set<string>()
  const issues: Issue[] = []
  sizes.forEach((code, index) => {
    const path = `sizes/${index}`
    const size = byCode.get(code)
    if (!SIZE_CODE.test(code)) issues.push({ path, ...inWords(`Expected ${SIZE_CODE_RULE}.`, `Il codice della taglia: ${SIZE_CODE_RULE}.`) })
    else if (code === TO_MEASURE_SIZE && !kept.includes(code)) issues.push({ path, message: NOT_A_SIZE_WORDS })
    else if (seen.has(code)) issues.push({ path, ...inWords(`Size ${code} is listed twice.`, `La taglia ${code} c’è due volte.`) })
    else if (!size) issues.push({ path, ...inWords(`The style's size scale has no size ${code}.`, `La scala taglie del modello non ha la taglia ${code}.`) })
    else if (size.status !== 'ACTIVE' && !kept.includes(code)) issues.push({ path, ...inWords(`Size ${code} is archived in the scale: it is no longer added to a range.`, `La taglia ${code} è archiviata nella scala: non si aggiunge più.`) })
    seen.add(code)
  })
  return issues
}

// ---- the rules ----------------------------------------------------------------------------------------------------------

function textProblem(value: string | null, max: number): string | null {
  if (value === null) return null
  if (value.trim() !== value || value === '') return said('Expected text without leading or trailing spaces.', 'Qui va un testo senza spazi all’inizio e alla fine.')
  return value.length > max ? said(`At most ${max} characters.`, `Al massimo ${max} caratteri.`) : null
}

/** Every rule a style breaks against its scale's sizes; `kept` are range sizes it had before (an archived one stays). */
export function styleProblems(style: StyleFields, scale: ScaleSizes, kept: readonly string[] = []): Issue[] {
  const issues: Issue[] = []
  const add = (path: string, message: string | null) => {
    if (message) issues.push({ path, message })
  }
  if (!STYLE_CODE.test(style.code)) add('code', `Expected ${STYLE_CODE_RULE}.`)
  add('name', style.name.trim() === '' ? said('Name the style.', 'Dai un nome al modello.') : textProblem(style.name, 200))
  for (const [locale, name] of Object.entries(style.nameI18n ?? {})) {
    if (!(LOCALES as readonly string[]).includes(locale)) add(`nameI18n/${locale}`, said(`Names are kept in ${LOCALES.join(' and ')}.`, 'I nomi si scrivono in italiano e in inglese.'))
    else add(`nameI18n/${locale}`, name === undefined ? null : textProblem(name, 200))
  }
  add('description', textProblem(style.description, 4000))
  add('season', textProblem(style.season, 20))

  issues.push(...rangeProblems(style.sizes, scale, kept))
  if (style.baseSize !== null && !style.sizes.includes(style.baseSize)) {
    add('baseSize', style.sizes.length === 0 ? said('Choose the range before its base size.', 'Prima scegli le taglie, poi la taglia base.') : said(`The base size is one of the range: ${sizeShown(style.sizes.join(', '))}.`, `La taglia base è una di queste: ${sizeShown(style.sizes.join(', '))}.`))
  }

  issues.push(...ppeProblems(style))
  issues.push(...customsProblems(style))
  if (style.gender !== null && !(STYLE_GENDERS as readonly string[]).includes(style.gender)) add('gender', said(`Expected one of ${STYLE_GENDERS.join(', ')}.`, `Scegli uno di questi: ${STYLE_GENDERS.join(', ')}.`))
  if (style.measurementTemplateId !== null && !style.mtmAllowed) {
    add('measurementTemplateId', said('A measurement template is for a style that may be made to measure (mtmAllowed).', 'Un modello di misure è solo per un modello che si può fare su misura.'))
  }
  return issues
}

export type StyleOutcome = { readonly ok: true; readonly style: StyleFields } | { readonly ok: false; readonly issues: readonly Issue[] }

const textOrNull = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

/** The fields as stored: codes upper-cased, texts trimmed, the range in the scale's order, the PPE class filled in. */
function normalised(style: StyleFields, scale: ScaleSizes): StyleFields {
  const sizes = style.sizes.map(normaliseSizeCode)
  const unique = [...new Set(sizes)]
  return {
    ...style,
    code: style.code.trim().toUpperCase(),
    name: style.name.trim(),
    description: textOrNull(style.description),
    season: textOrNull(style.season),
    // A repeated code stays repeated, so the rule reports it; a valid range is put in the scale's order.
    sizes: unique.length === sizes.length ? inScaleOrder(sizes, scale) : sizes,
    baseSize: style.baseSize === null ? null : normaliseSizeCode(style.baseSize),
    ...normalisePpe(style),
    ...normaliseCustoms(style),
  }
}

function checked(style: StyleFields, scale: ScaleSizes, kept: readonly string[] = []): StyleOutcome {
  const next = normalised(style, scale)
  const issues = styleProblems(next, scale, kept)
  return issues.length > 0 ? { ok: false, issues } : { ok: true, style: next }
}

/** A new style: the defaults for what is left out, then every rule against the scale's sizes. */
export function newStyle(input: StyleInput, scale: ScaleSizes): StyleOutcome {
  return checked(
    {
      code: input.code,
      name: input.name,
      nameI18n: input.nameI18n ?? null,
      description: input.description ?? null,
      productType: input.productType,
      season: input.season ?? null,
      brandPartyId: input.brandPartyId ?? null,
      sizeScaleId: input.sizeScaleId,
      sizes: input.sizes ?? [],
      baseSize: input.baseSize ?? null,
      ...newProtection(input),
      mtmAllowed: input.mtmAllowed ?? false,
      measurementTemplateId: input.measurementTemplateId ?? null,
      hsCode: input.hsCode ?? null,
      originCountry: input.originCountry ?? null,
      netMassKg: input.netMassKg ?? null,
      gender: input.gender ?? null,
    },
    scale,
  )
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

export type StyleChange =
  | { readonly ok: true; readonly style: StyleFields; readonly changed: readonly StyleField[] }
  | { readonly ok: false; readonly issues: readonly Issue[] }

/**
 * A change to a style: the patch over the current fields, then every rule against the scale's sizes (the new scale's
 * when the patch moves it). A new standard without a class takes its part's class again. What the database knows
 * (SKUs, the brand, the template) is the API's to check: `styleChangeRefusals`.
 * Other goods that become riding clothing, or get a name that may protect, without a word about protection are "not said yet" again (./protection `asksAgain`): kept as category II,
 * or as "not protective" when pieces are `out` there, so that running work goes on as it began. `kind`: the name of the factory's own kind it is.
 */
export function changeStyle(current: StyleFields, patch: StylePatch, scale: ScaleSizes, options: { readonly out?: boolean; readonly kind?: string | null } = {}): StyleChange {
  const given = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as StylePatch
  const merged = { ...current, ...given } as StyleFields
  const standardMoved = given.ppeStandard !== undefined && given.ppeStandard !== current.ppeStandard
  // Whoever names its category (the one it is kept as, too) or a standard says it; nothing else does, and nobody unsays it.
  const says = Boolean(given.ppeCategory) || (given.ppeStandard ?? null) !== null
  const again = !says && asksAgain(current, merged, options.kind)
  const outcome = checked(
    {
      ...merged,
      ...(again && !options.out ? { ppeCategory: 'CATEGORY_II' as const } : {}),
      protectionSaid: (current.protectionSaid && !again) || says,
      // Clearing the standard or the category clears the class it set, unless the patch types one.
      ppeClass: given.ppeClass !== undefined ? merged.ppeClass : standardMoved || merged.ppeCategory === 'NOT_PPE' ? null : merged.ppeClass,
      ppeStandard: merged.ppeCategory === 'NOT_PPE' && given.ppeStandard === undefined ? null : merged.ppeStandard,
      measurementTemplateId: given.mtmAllowed === false && given.measurementTemplateId === undefined ? null : merged.measurementTemplateId,
    },
    scale,
    merged.sizeScaleId === current.sizeScaleId ? current.sizes : [],
  )
  if (!outcome.ok) return outcome
  const changed = STYLE_FIELDS.filter((field) => !same(outcome.style[field], current[field]))
  return { ok: true, style: outcome.style, changed }
}

/** What the database says about a style, for the changes that SKUs freeze. */
export interface StyleUsage {
  /** Its SKUs, any status. */
  readonly variants: number
}

/** The refusals of a valid change that the style's SKUs decide (a 409 each): its code and its scale stay. */
export function styleChangeRefusals(current: StyleFields, next: StyleFields, usage: StyleUsage): string[] {
  const refusals: string[] = []
  if (usage.variants > 0 && next.code !== current.code) refusals.push(said(`The style has SKUs, which start with its code: its code stays ${current.code}.`, `Il modello ha degli SKU, che cominciano con il suo codice: il codice resta ${current.code}.`))
  if (usage.variants > 0 && next.sizeScaleId !== current.sizeScaleId) refusals.push(said('The style has SKUs in sizes of its scale: its size scale stays.', 'Il modello ha degli SKU nelle taglie della sua scala: la scala taglie resta.'))
  return refusals
}

// ---- hints for the style page -------------------------------------------------------------------------------------------

export const STYLE_WARNINGS = ['NO_SIZE_RANGE', 'NO_BASE_SIZE', 'NO_COLOURWAY', 'SKUS_MISSING', 'NO_PPE_STANDARD', 'NO_PPE_CLASS', 'NO_MEASUREMENT_TEMPLATE'] as const
export type StyleWarningCode = (typeof STYLE_WARNINGS)[number]

export interface StyleWarning {
  readonly code: StyleWarningCode
  readonly message: string
  readonly words?: BothWords | undefined
}

/** What the style page points out without refusing it (A2 SCR-041). */
export function styleWarnings(style: StyleFields, facts: { readonly activeColourways: number; readonly missingCells: number }): StyleWarning[] {
  const warnings: StyleWarning[] = []
  const warn = (code: StyleWarningCode, message: string) => warnings.push({ code, ...asSaid(message) })
  if (style.sizes.length === 0) warn('NO_SIZE_RANGE', said('Choose the sizes it is made in: the SKUs are built from them.', 'Scegli le taglie in cui si fa: da lì nascono gli SKU.'))
  else if (style.baseSize === null) warn('NO_BASE_SIZE', said('Choose the base (sample) size grading works from.', 'Scegli la taglia base: da lì si sviluppano le altre.'))
  if (facts.activeColourways === 0) warn('NO_COLOURWAY', said('Add a colourway: orders, BOM colours and stock are per colourway.', 'Aggiungi un colore: ordini, colori della distinta e scorte sono per colore.'))
  if (facts.missingCells > 0) warn('SKUS_MISSING', said(`${facts.missingCells} colour and size combination(s) have no SKU yet: generate the SKUs.`, `${facts.missingCells} combinazioni di colore e taglia non hanno ancora uno SKU: fai gli SKU.`))
  if (style.ppeCategory !== 'NOT_PPE' && style.ppeStandard === null) warn('NO_PPE_STANDARD', said('Name the harmonised standard it is made to: the label, the certificate and the declaration of conformity need it.', 'Scrivi la norma che segue: serve all’etichetta, al certificato e alla dichiarazione di conformità.'))
  else if (style.ppeCategory !== 'NOT_PPE' && style.ppeClass === null) warn('NO_PPE_CLASS', said('Name the class it is made for: the label shows it.', 'Scrivi la classe: l’etichetta la mostra.'))
  if (style.mtmAllowed && style.measurementTemplateId === null) warn('NO_MEASUREMENT_TEMPLATE', said('Choose the measurement template a made-to-measure unit is measured with.', 'Scegli il modello di misure con cui si misura un capo su misura.'))
  return warnings
}
