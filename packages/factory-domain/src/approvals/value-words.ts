import type { Grain } from '../auth/grains/grains'
import { isCurrencyCode, isMinorUnits } from '../core/money'
import { BUSINESS_TIME_ZONE, isBusinessDate } from '../core/time'
import { isUuid } from '../core/ids'
import { currencySign, formatDate, formatDateTime, formatMajorAmount, formatMoney, formatPercent, formatQuantity, formatUnitPrice } from '../documents/format'
import { UNITS, UOMS, type Uom } from '../product/units/units'
import { parseDecimal } from '../tax/decimal'
import { RECORD_TYPE_WORDS, STATE_WORDS } from '../threads/summary'
import type { ApprovalField, ApprovalTaskKind, Locale, Words } from './rules'

/**
 * FR-6 (fix round 21 Dec, R4 D): what a request's VALUES say in its review — a word next to each value, never the value as the
 * database keeps it. The review showed "DRAFT → SENT", "OPEN → DECIDED_FOR_CUSTOMER", "CREDIT_ONLY", a JSON object, a file's id
 * and money in minor units ("120000"). PR-28 (change-words) worded the FIELD names; this words what is in them. Pure.
 *
 *   one table per kind   every change field the kind writes (and a fact that needs more than its definition) has a FORM:
 *                        a code → its EN/IT word; money (minor or major units) → money with its currency, only with its grain;
 *                        an object → one short line ("−3 pieces · damaged in transit"); a file's id → its name (the API gives it
 *                        only to a person with files.read; else "a file"); typed words as typed; an instant on the business clock.
 *   a fact               worded from its definition (ApprovalField): a choice by its options, yes/no, money by its grain, a
 *                        percent, pieces, days; the table only where the definition is not enough.
 *   never                JSON, an id, a bare code, money without its currency or without the reader's grain: those read
 *                        "A detail not shown here" (NOT_SHOWN), honest that something is there.
 *
 * The API (platform/approvals/views.ts) sends `fromWords` / `toWords` / `words` / `wasWords` / `nowWords` next to each value;
 * the web review shows them (TaskReview), its own `valueText` only for an older answer without them.
 */

export const NOT_SHOWN: Words = Object.freeze({ en: 'A detail not shown here', it: 'Un dato non mostrato qui' })
export const NOTHING: Words = Object.freeze({ en: '—', it: '—' })
export const A_FILE: Words = Object.freeze({ en: 'a file', it: 'un file' })
const YES: Words = Object.freeze({ en: 'Yes', it: 'Sì' })
const NO: Words = Object.freeze({ en: 'No', it: 'No' })

/** How one value is said. */
export type ValueForm =
  | { readonly as: 'code'; readonly words: Readonly<Record<string, Words>> }
  | { readonly as: 'codes'; readonly words: Readonly<Record<string, Words>> }
  /** Money: `minor` an integer of the currency's minor unit (120000 = €1,200.00), `major` a decimal text ("1200.00"). */
  | { readonly as: 'money'; readonly units: 'minor' | 'major'; readonly grain: Grain }
  /** A cost per base unit (2 to 6 places: "€0.8125"). */
  | { readonly as: 'unitMoney'; readonly grain: Grain }
  | { readonly as: 'percent' }
  | { readonly as: 'number'; readonly unit?: 'pieces' | 'days' | null }
  /** A quantity with its unit code ("12.5 M2" → "12.5 m²"). */
  | { readonly as: 'quantity' }
  | { readonly as: 'yesNo' }
  /** Words a person typed (a subject, a reason, a name): as typed. */
  | { readonly as: 'text' }
  | { readonly as: 'texts' }
  /** A day ("2026-12-24") or an instant, on the business clock. */
  | { readonly as: 'when' }
  /** STOCK_ADJUSTMENT's adjustment: "+3 pieces · found in the wrong bin". */
  | { readonly as: 'adjustment' }
  /** COUNT_VARIANCE's lines that differ: "Line 3: −2 · line 7: +1,5". */
  | { readonly as: 'countLines' }
  /** A purchase order's override: "2 warnings passed: the supplier sends it next week". */
  | { readonly as: 'override' }
  /** A file's id: its name for a reader with files.read, else "a file". */
  | { readonly as: 'file' }
  /** MATERIAL_SUBSTITUTION's material: "LTH-001 (line 3)", "LTH-002 BLK lot L-77". */
  | { readonly as: 'material' }
  /** A model name ("SampleRound") in words. */
  | { readonly as: 'record' }

/** What a value is worded with: the money's currency, the reader's grains, a file's name (only with files.read), the clock. */
export interface ValueContext {
  readonly currency: string | null
  readonly grains: ReadonlySet<Grain>
  /** The file's name when the reader holds files.read and the file is theirs to see; null: "a file". */
  readonly fileName?: string | null
  readonly timeZone?: string
}

export interface KindValueTable {
  /** Each change field the kind writes. */
  readonly changes: Readonly<Record<string, ValueForm>>
  /** A fact whose definition is not enough (a percent kept as a money fact, a code kept as text). */
  readonly facts?: Readonly<Record<string, ValueForm>>
}

// ---- the codes, in words ----------------------------------------------------------------------------------------------------

const pick = <Code extends string>(codes: readonly Code[], own: Partial<Record<Code, Words>> = {}): Readonly<Record<Code, Words>> =>
  Object.freeze(Object.fromEntries(codes.map((code) => [code, own[code] ?? STATE_WORDS[code] ?? NOT_SHOWN])) as Record<Code, Words>)

export const PURCHASE_ORDER_STATUS_WORDS = pick(['DRAFT', 'PENDING_APPROVAL', 'SENT', 'CONFIRMED', 'DECLINED', 'CHANGES_PROPOSED', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'] as const)
export const SALES_ORDER_STATUS_WORDS = pick(['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED'] as const)
export const COUNT_STATUS_WORDS = pick(['DRAFT', 'COUNTING', 'SUBMITTED', 'APPROVED', 'APPLIED', 'SIGNED_OFF', 'CANCELLED'] as const)
export const PURCHASE_REQUEST_STATUS_WORDS = pick(['OPEN', 'PENDING_APPROVAL', 'APPROVED', 'CONVERTED', 'REJECTED', 'CANCELLED'] as const, {
  OPEN: { en: 'Open', it: 'Aperta' },
  APPROVED: { en: 'Approved', it: 'Approvata' },
  CONVERTED: { en: 'Ordered', it: 'Ordinata' },
  REJECTED: { en: 'Rejected', it: 'Respinta' },
  CANCELLED: { en: 'Cancelled', it: 'Annullata' },
})
export const RECEIPT_LINE_STATUS_WORDS = pick(['OPEN', 'POSTED'] as const, { OPEN: { en: 'Waiting to be posted', it: 'In attesa di registrazione' }, POSTED: { en: 'Posted to stock', it: 'Registrata a magazzino' } })
export const BANK_STATUS_WORDS = pick(['PROPOSED', 'VERIFIED', 'ACTIVE', 'REFUSED', 'RETIRED'] as const, {
  PROPOSED: { en: 'Proposed', it: 'Proposto' },
  VERIFIED: { en: 'Verified', it: 'Verificato' },
  ACTIVE: { en: 'In use for payments', it: 'In uso per i pagamenti' },
  REFUSED: { en: 'Refused', it: 'Rifiutato' },
  RETIRED: { en: 'No longer used', it: 'Non più in uso' },
})
export const SUBSTITUTION_STATUS_WORDS = pick(['WAITING', 'APPROVED', 'ISSUED', 'REFUSED', 'WITHDRAWN'] as const, {
  WAITING: { en: 'Waiting for a yes', it: "In attesa di un'approvazione" },
  APPROVED: { en: 'Approved', it: 'Approvata' },
  ISSUED: { en: 'Issued to the floor', it: 'Consegnata in reparto' },
  REFUSED: { en: 'Refused', it: 'Rifiutata' },
  WITHDRAWN: { en: 'Withdrawn', it: 'Ritirata' },
})
export const COST_SHEET_STATE_WORDS = pick(['DRAFT', 'APPROVED', 'FROZEN'] as const, { APPROVED: { en: 'Approved and locked', it: 'Approvata e bloccata' }, FROZEN: { en: 'Replaced by a newer version', it: 'Sostituita da una versione più recente' } })
export const DISPOSITION_WORDS = pick(['REPAIR', 'REMAKE', 'REPLACE', 'CREDIT_ONLY', 'RETURN_UNCHANGED', 'SCRAP', 'SIZE_EXCHANGE', 'OURS'] as const, {
  REPAIR: { en: 'Repair', it: 'Riparazione' },
  REMAKE: { en: 'Make it again', it: 'Rifacimento' },
  REPLACE: { en: 'Replace', it: 'Sostituzione' },
  CREDIT_ONLY: { en: 'Credit only, no return', it: 'Solo accredito, senza reso' },
  RETURN_UNCHANGED: { en: 'Send back unchanged', it: 'Restituzione senza modifiche' },
  SCRAP: { en: 'Scrap', it: 'Scarto' },
  SIZE_EXCHANGE: { en: 'Exchange for another size', it: 'Cambio taglia' },
  OURS: { en: 'It is ours', it: 'È nostro' },
})
export const CUSTOMER_DECISION_STATUS_WORDS = pick(['OPEN', 'DECIDED_FOR_CUSTOMER', 'APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED'] as const, {
  OPEN: { en: 'Waiting for the customer', it: 'In attesa del cliente' },
  DECIDED_FOR_CUSTOMER: { en: 'Decided for the customer', it: 'Deciso per conto del cliente' },
  APPROVED: { en: 'Approved', it: 'Approvato' },
  APPROVED_WITH_CHANGES: { en: 'Approved with changes', it: 'Approvato con modifiche' },
  REFUSED: { en: 'Refused', it: 'Rifiutato' },
})
export const OVERRIDE_ACT_WORDS = pick(['DECIDE_FOR', 'REVERSE', 'URGENCY'] as const, {
  DECIDE_FOR: { en: 'Decide for the customer', it: 'Decidere per conto del cliente' },
  REVERSE: { en: "Put the customer's answer back", it: 'Revocare la risposta del cliente' },
  URGENCY: { en: 'Mark it urgent for the customer', it: 'Segnare urgente per conto del cliente' },
})
export const ITEM_KIND_WORDS: Readonly<Record<string, Words>> = Object.freeze({
  LEATHER: { en: 'Leather', it: 'Pelle' },
  TEXTILE: { en: 'Textile', it: 'Tessuto' },
  LINING: { en: 'Lining', it: 'Fodera' },
  MEMBRANE: { en: 'Membrane', it: 'Membrana' },
  PADDING: { en: 'Padding', it: 'Imbottitura' },
  THREAD: { en: 'Thread', it: 'Filo' },
  TRIM: { en: 'Trim', it: 'Accessorio' },
  HARDWARE: { en: 'Hardware', it: 'Minuteria' },
  PROTECTOR: { en: 'Protector', it: 'Protezione' },
  LABEL: { en: 'Label', it: 'Etichetta' },
  PACKAGING: { en: 'Packaging', it: 'Imballaggio' },
  COMPONENT: { en: 'Component', it: 'Componente' },
})

// ---- one table per kind -----------------------------------------------------------------------------------------------------

const code = (words: Readonly<Record<string, Words>>): ValueForm => ({ as: 'code', words })
const TEXT: ValueForm = { as: 'text' }
const YES_NO: ValueForm = { as: 'yesNo' }
const COUNT: ValueForm = { as: 'number' }

/**
 * Every kind's table (a kind no step registered yet has an empty one: its values go by the safe fallback). The test
 * (apps/factory-api platform/approvals/change-values.vitest.test.ts) words every change field each kind writes.
 */
export const APPROVAL_VALUE_TABLES: Readonly<Record<ApprovalTaskKind, KindValueTable>> = Object.freeze<Record<ApprovalTaskKind, KindValueTable>>({
  PURCHASE_ORDER: {
    changes: {
      status: code(PURCHASE_ORDER_STATUS_WORDS),
      revision: COUNT,
      orderValue: { as: 'money', units: 'major', grain: 'cost' },
      confirmBy: { as: 'when' },
      mailSubject: TEXT,
      mailMessage: TEXT,
      mailCopies: { as: 'texts' },
      changeNote: TEXT,
      sentOutside: YES_NO,
      overridden: { as: 'override' },
    },
  },
  PURCHASE_ORDER_COMPLIANCE: { changes: { status: code(PURCHASE_ORDER_STATUS_WORDS) } },
  PURCHASE_ORDER_CHANGE: { changes: { status: code(PURCHASE_ORDER_STATUS_WORDS), revision: COUNT } },
  PURCHASE_REQUEST: { changes: { status: code(PURCHASE_REQUEST_STATUS_WORDS) } },
  RECEIPT_OVER_TOLERANCE: { changes: { status: code(RECEIPT_LINE_STATUS_WORDS) }, facts: { itemKind: code(ITEM_KIND_WORDS) } },
  SUPPLIER_BANK_CHANGE: { changes: { status: code(BANK_STATUS_WORDS) } },
  SALES_ORDER: { changes: { status: code(SALES_ORDER_STATUS_WORDS) }, facts: { discountPct: { as: 'percent' } } },
  SALES_ORDER_CHANGE: {
    changes: { revision: COUNT, netAmount: { as: 'money', units: 'minor', grain: 'price' }, feeAmount: { as: 'money', units: 'minor', grain: 'price' } },
  },
  PRICE_CHANGE: { changes: {} },
  STOCK_ADJUSTMENT: { changes: { onHand: COUNT, adjustment: { as: 'adjustment' }, unitCost: { as: 'unitMoney', grain: 'cost' } } },
  COUNT_VARIANCE: {
    changes: { status: code(COUNT_STATUS_WORDS), differences: { as: 'countLines' }, differenceAmount: { as: 'money', units: 'minor', grain: 'cost' } },
  },
  MATERIAL_SUBSTITUTION: { changes: { material: { as: 'material' }, quantity: { as: 'quantity' }, status: code(SUBSTITUTION_STATUS_WORDS) } },
  CREDIT_OVERRIDE: { changes: { creditHold: YES_NO } },
  CREDIT_WITHOUT_RETURN: {
    changes: { disposition: code(DISPOSITION_WORDS), creditWithoutReturn: YES_NO, creditAmount: { as: 'money', units: 'minor', grain: 'price' } },
  },
  COST_SHEET: { changes: { state: code(COST_SHEET_STATE_WORDS) } },
  BRAND_OVERRIDE: {
    changes: {
      reversed: YES_NO,
      status: code(CUSTOMER_DECISION_STATUS_WORDS),
      act: code(OVERRIDE_ACT_WORDS),
      answer: TEXT,
      typedName: TEXT,
      reason: TEXT,
      overrideCodes: { as: 'codes', words: {} },
      overrideReason: TEXT,
      evidenceFileId: { as: 'file' },
    },
    facts: { recordType: { as: 'record' } },
  },
})

const tableOf = (kind: string): KindValueTable | null => (Object.hasOwn(APPROVAL_VALUE_TABLES, kind) ? APPROVAL_VALUE_TABLES[kind as ApprovalTaskKind] : null)

/** How a change field of a kind is said (null: the safe fallback). */
export const changeForm = (kind: string, field: string): ValueForm | null => {
  const changes = tableOf(kind)?.changes
  return changes && Object.hasOwn(changes, field) ? changes[field]! : null
}

/**
 * How a fact is said: the kind's table first, else its definition — a choice by its options, yes/no, a percent ('%', or the
 * margin grain: margins are percents), pieces, days, money by its grain (a decimal text in major units), a plain number, text.
 */
export function factForm(kind: string, field: string, definition: ApprovalField | undefined): ValueForm | null {
  const facts = tableOf(kind)?.facts
  if (facts && Object.hasOwn(facts, field)) return facts[field]!
  if (!definition) return null
  switch (definition.kind) {
    case 'choice':
      return { as: 'code', words: Object.fromEntries((definition.options ?? []).map((option) => [option.value, option.label])) }
    case 'yesNo':
      return YES_NO
    case 'text':
      return TEXT
    case 'number':
      if (definition.unit === '%' || definition.grain === 'margin') return { as: 'percent' }
      if (definition.grain) return { as: 'money', units: 'major', grain: definition.grain }
      if (definition.unit === 'pcs') return { as: 'number', unit: 'pieces' }
      if (definition.unit === 'd') return { as: 'number', unit: 'days' }
      return COUNT
  }
}

// ---- the words ----------------------------------------------------------------------------------------------------------------

const both = (say: (locale: Locale) => string): Words => ({ en: say('en'), it: say('it') })
const plainDecimal = (value: unknown): string | null => {
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value.trim() : null
  return text !== null && parseDecimal(text) !== null ? text : null
}
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/
/** An enum's code ("DRAFT", "CREDIT_ONLY"): never shown as it is. */
const BARE_CODE = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/

const unitWords = (uom: Uom, quantity: string): Words => {
  const unit = UNITS[uom]
  if (uom === 'PCS') return both((locale) => (locale === 'en' ? (quantity === '1' ? 'piece' : 'pieces') : quantity === '1' ? 'pezzo' : 'pezzi'))
  if (uom === 'PAIR') return both((locale) => (locale === 'en' ? (quantity === '1' ? 'pair' : 'pairs') : 'paia'))
  if (unit.dimension === 'ITEM') return both((locale) => (locale === 'en' ? (quantity === '1' ? unit.name.en : `${unit.name.en}s`) : unit.name.it))
  return { en: unit.symbol, it: unit.symbol }
}
const isUom = (value: string): value is Uom => (UOMS as readonly string[]).includes(value)

/** "3 pieces", "12,5 m²" — a quantity and its unit code; null when either is not one. */
function quantityWords(quantity: unknown, uom: unknown, signed: '' | '+' | '−' = ''): Words | null {
  const amount = plainDecimal(quantity)
  if (amount === null || typeof uom !== 'string' || !isUom(uom)) return null
  const unit = unitWords(uom, amount)
  return both((locale) => `${signed}${formatQuantity(amount, locale)} ${unit[locale]}`)
}

function moneyWords(value: unknown, form: { readonly units: 'minor' | 'major' | 'unit'; readonly grain: Grain }, context: ValueContext): Words {
  if (value === null || value === undefined) return NOTHING
  // Never money without the reader's grain, and never a sum without its currency.
  if (!context.grains.has(form.grain) || !isCurrencyCode(context.currency)) return NOT_SHOWN
  const currency = context.currency
  if (form.units === 'minor') {
    if (!isMinorUnits(value)) return NOT_SHOWN
    const minor = value
    return both((locale) => formatMoney(minor, currency, locale))
  }
  const amount = plainDecimal(value)
  if (amount === null) return NOT_SHOWN
  if (form.units === 'major') return both((locale) => formatMajorAmount(amount, currency, locale))
  const sign = currencySign(currency)
  return both((locale) => (locale === 'en' && sign.length === 1 ? `${sign}${formatUnitPrice(amount, locale)}` : `${sign} ${formatUnitPrice(amount, locale)}`))
}

function whenWords(value: unknown, context: ValueContext): Words {
  if (typeof value !== 'string') return NOT_SHOWN
  const text = value.trim()
  if (isBusinessDate(text)) return both((locale) => formatDate(text, locale))
  if (ISO_INSTANT.test(text) && Number.isFinite(Date.parse(text))) return both((locale) => formatDateTime(new Date(text), context.timeZone ?? BUSINESS_TIME_ZONE, locale))
  return NOT_SHOWN
}

const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const typed = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' && !isUuid(value.trim()) ? value.trim() : null)

/** STOCK_ADJUSTMENT: "+3 pieces · found in the wrong bin" (the cost per unit is its own line, with its grain). */
function adjustmentWords(value: unknown): Words {
  const adjustment = record(value)
  if (!adjustment) return NOT_SHOWN
  const sign = adjustment.direction === 'IN' ? '+' : adjustment.direction === 'OUT' ? '−' : null
  const amount = sign ? quantityWords(adjustment.quantity, adjustment.uom, sign) : null
  if (!amount) return NOT_SHOWN
  const note = typed(adjustment.note)
  return note ? both((locale) => `${amount[locale]} · ${note}`) : amount
}

/** COUNT_VARIANCE: "Line 3: −2 · line 7: +1,5" (the first five; "and 4 more"). */
function countLinesWords(value: unknown): Words {
  if (!Array.isArray(value)) return NOT_SHOWN
  if (value.length === 0) return both((locale) => (locale === 'en' ? 'No line differs' : 'Nessuna riga diversa'))
  const lines = value.map(record)
  if (lines.some((line) => line === null)) return NOT_SHOWN
  const said = (locale: Locale) => {
    const parts = (lines as Record<string, unknown>[]).slice(0, 5).map((line, index) => {
      const seq = typeof line.seq === 'number' ? line.seq : null
      const difference = plainDecimal(line.difference)
      const amount = difference === null ? '—' : `${difference.startsWith('-') ? '−' : '+'}${formatQuantity(difference.replace(/^-/, ''), locale)}`
      const name = seq === null ? '' : locale === 'en' ? `${index === 0 ? 'Line' : 'line'} ${seq}: ` : `${index === 0 ? 'Riga' : 'riga'} ${seq}: `
      return `${name}${amount}`
    })
    const more = lines.length - 5
    return `${parts.join(' · ')}${more > 0 ? (locale === 'en' ? ` · and ${more} more` : ` · e altre ${more}`) : ''}`
  }
  return both(said)
}

const warningsPassed = (count: number): Words => ({ en: count === 1 ? '1 warning passed' : `${count} warnings passed`, it: count === 1 ? '1 avviso superato' : `${count} avvisi superati` })

/** A purchase order's override: "2 warnings passed: the supplier sends it next week". */
function overrideWords(value: unknown): Words {
  const override = record(value)
  if (!override || !Array.isArray(override.codes)) return NOT_SHOWN
  const passed = warningsPassed(override.codes.length)
  const reason = typed(override.reason)
  return reason ? both((locale) => `${passed[locale]}: ${reason}`) : passed
}

/** MATERIAL_SUBSTITUTION: "LTH-001 (line 3)" → "(riga 3)"; "LTH-002 BLK lot L-77" → "lotto L-77" — the codes a person reads. */
function materialWords(value: unknown): Words {
  const text = typed(value)
  if (text === null) return NOT_SHOWN
  return { en: text, it: text.replace(/\(line (\d+)\)$/, '(riga $1)').replace(/ lot /, ' lotto ') }
}

/** Codes said one by one, joined; a list of warning codes said as how many were passed. */
function codesWords(value: unknown, words: Readonly<Record<string, Words>>): Words {
  if (!Array.isArray(value)) return NOT_SHOWN
  if (value.length === 0) return NOTHING
  const known = value.map((entry) => (typeof entry === 'string' && Object.hasOwn(words, entry) ? words[entry]! : null))
  if (known.some((entry) => entry === null)) return warningsPassed(value.length)
  return both((locale) => (known as Words[]).map((entry) => entry[locale]).join(', '))
}

/**
 * A value said by its form. Nothing ("—") for no value; NOT_SHOWN for what the form cannot say honestly (an unknown code, an
 * object where a line was expected, money without the grain or the currency).
 */
export function valueWords(form: ValueForm | null, value: unknown, context: ValueContext): Words {
  if (form === null) return fallbackWords(value, context)
  if (value === null || value === undefined || value === '') return NOTHING
  switch (form.as) {
    case 'code':
      return typeof value === 'string' && Object.hasOwn(form.words, value) ? form.words[value]! : NOT_SHOWN
    case 'codes':
      return codesWords(value, form.words)
    case 'money':
      return moneyWords(value, form, context)
    case 'unitMoney':
      return moneyWords(value, { units: 'unit', grain: form.grain }, context)
    case 'percent': {
      const amount = plainDecimal(value)
      return amount === null ? NOT_SHOWN : both((locale) => formatPercent(amount, locale))
    }
    case 'number': {
      const amount = plainDecimal(value)
      if (amount === null) return NOT_SHOWN
      if (form.unit === 'pieces') return both((locale) => `${formatQuantity(amount, locale)} ${locale === 'en' ? (amount === '1' ? 'piece' : 'pieces') : amount === '1' ? 'pezzo' : 'pezzi'}`)
      if (form.unit === 'days') return both((locale) => `${formatQuantity(amount, locale)} ${locale === 'en' ? (amount === '1' ? 'day' : 'days') : amount === '1' ? 'giorno' : 'giorni'}`)
      return both((locale) => formatQuantity(amount, locale))
    }
    case 'quantity': {
      if (typeof value !== 'string') return NOT_SHOWN
      const [amount, uom, ...rest] = value.trim().split(/\s+/)
      return (rest.length === 0 ? quantityWords(amount, uom) : null) ?? NOT_SHOWN
    }
    case 'yesNo':
      return typeof value === 'boolean' ? (value ? YES : NO) : NOT_SHOWN
    case 'text': {
      const text = typed(value)
      return text === null ? NOT_SHOWN : { en: text, it: text }
    }
    case 'texts': {
      if (!Array.isArray(value)) return NOT_SHOWN
      const texts = value.map(typed)
      if (texts.some((text) => text === null)) return NOT_SHOWN
      const joined = (texts as string[]).join(', ')
      return { en: joined, it: joined }
    }
    case 'when':
      return whenWords(value, context)
    case 'adjustment':
      return adjustmentWords(value)
    case 'countLines':
      return countLinesWords(value)
    case 'override':
      return overrideWords(value)
    case 'file':
      return typeof value === 'string' && context.fileName ? { en: context.fileName, it: context.fileName } : A_FILE
    case 'material':
      return materialWords(value)
    case 'record':
      return typeof value === 'string' && Object.hasOwn(RECORD_TYPE_WORDS, value) ? RECORD_TYPE_WORDS[value]! : NOT_SHOWN
  }
}

/**
 * A value no table names (a kind not registered yet, a field added later): yes/no, a number, a day or an instant, a state code
 * the threads know, typed words — and NOT_SHOWN for an id, an object, a list of them, or a code with no word.
 */
export function fallbackWords(value: unknown, context: ValueContext): Words {
  if (value === null || value === undefined || value === '') return NOTHING
  if (typeof value === 'boolean') return value ? YES : NO
  if (typeof value === 'number') return plainDecimal(value) === null ? NOT_SHOWN : both((locale) => formatQuantity(String(value), locale))
  if (Array.isArray(value)) {
    const parts = value.map((entry) => fallbackWords(entry, context))
    if (parts.some((part) => part === NOT_SHOWN)) return NOT_SHOWN
    return both((locale) => parts.map((part) => part[locale]).join(', '))
  }
  if (typeof value !== 'string') return NOT_SHOWN
  const text = value.trim()
  if (isUuid(text)) return NOT_SHOWN
  if (BARE_CODE.test(text)) return Object.hasOwn(STATE_WORDS, text) ? STATE_WORDS[text]! : NOT_SHOWN
  if (isBusinessDate(text) || ISO_INSTANT.test(text)) return whenWords(text, context)
  if (plainDecimal(text) !== null) return both((locale) => formatQuantity(text, locale))
  if (/^[[{]/.test(text)) return NOT_SHOWN
  return { en: text, it: text }
}

/** A change's two values in words. */
export const changeWords = (kind: string, field: string, from: unknown, to: unknown, context: ValueContext): { readonly fromWords: Words; readonly toWords: Words } => {
  const form = changeForm(kind, field)
  return { fromWords: valueWords(form, from, context), toWords: valueWords(form, to, context) }
}

/** A fact's value in words (its definition from the kind's fields). */
export const factWords = (kind: string, field: string, definition: ApprovalField | undefined, value: unknown, context: ValueContext): Words => valueWords(factForm(kind, field, definition), value, context)

/** The currency a request's money is in: its `currency` fact when it has one (an order's), else the company's. */
export function currencyOfFacts(facts: ReadonlyArray<{ readonly field: string; readonly value: unknown }>, companyCurrency: string | null): string | null {
  const own = facts.find((fact) => fact.field === 'currency')?.value
  return isCurrencyCode(own) ? own : isCurrencyCode(companyCurrency) ? companyCurrency : null
}

/** The file ids a request names (its `file` changes), for the reader's file names read once. */
export function fileIdsOf(kind: string, changes: ReadonlyArray<{ readonly field: string; readonly from: unknown; readonly to: unknown }>): string[] {
  return changes.flatMap((change) => (changeForm(kind, change.field)?.as === 'file' ? [change.from, change.to].filter((id): id is string => isUuid(id)) : []))
}
