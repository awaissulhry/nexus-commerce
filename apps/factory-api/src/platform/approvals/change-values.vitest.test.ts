import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { APPROVAL_TASK_KINDS, type ApprovalField, type ApprovalTaskKind, type Words } from '@nexus/factory-domain/approvals/rules'
import { A_FILE, APPROVAL_VALUE_TABLES, changeForm, changeWords, currencyOfFacts, factForm, factWords, fallbackWords, fileIdsOf, NOT_SHOWN, NOTHING, type ValueContext } from '@nexus/factory-domain/approvals/value-words'
import type { Grain } from '@nexus/factory-domain/auth/grains/grains'
import { kindOf } from './kinds'

/**
 * FR-6 (fix round 21 Dec, R4 D): the review showed a request's VALUES as the database keeps them — "DRAFT → SENT",
 * "OPEN → DECIDED_FOR_CUSTOMER", "CREDIT_ONLY", a JSON object, a file's id, money in minor units ("120000"). Every kind's every
 * change field (and every rule fact) is now said in words from one table per kind (factory-domain approvals/value-words): never
 * a "{", an id, a bare code; money as money with its currency, and only with its grain; a file's name only for whom may open it.
 */

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
const ENUM_CODE = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/
const EVIDENCE = '0190f0e2-3070-7000-8000-000000000001'
const ALL: ReadonlySet<Grain> = new Set<Grain>(['cost', 'price', 'margin'])
const NONE: ReadonlySet<Grain> = new Set<Grain>()
const context = (grains: ReadonlySet<Grain> = ALL, extra: Partial<ValueContext> = {}): ValueContext => ({ currency: 'EUR', grains, ...extra })
const LOCALES = ['en', 'it'] as const

type Change = { readonly field: string; readonly from: unknown; readonly to: unknown; readonly grain?: Grain | null }

/** One realistic request per kind: the change entries its kind file (or the domain's builder) writes. */
const CHANGES: Readonly<Record<ApprovalTaskKind, readonly Change[]>> = {
  PURCHASE_ORDER: [
    { field: 'status', from: 'DRAFT', to: 'SENT' },
    { field: 'revision', from: 1, to: 2 },
    { field: 'orderValue', from: '6000', to: '7200', grain: 'cost' },
    { field: 'confirmBy', from: null, to: '2026-12-24T10:00:00.000Z' },
    { field: 'mailSubject', from: null, to: 'Order PO-DEMO-0042' },
    { field: 'mailMessage', from: null, to: 'Please confirm by Friday.' },
    { field: 'mailCopies', from: null, to: ['buyer@example.test', 'boss@example.test'] },
    { field: 'changeNote', from: null, to: 'Quantities raised' },
    { field: 'sentOutside', from: null, to: true },
    { field: 'overridden', from: null, to: { codes: ['LINE_NOT_PRICED', 'SUPPLIER_ON_HOLD'], reason: 'The price follows by mail' } },
  ],
  PURCHASE_ORDER_COMPLIANCE: [{ field: 'status', from: 'PENDING_APPROVAL', to: 'SENT' }],
  PURCHASE_ORDER_CHANGE: [{ field: 'status', from: 'CONFIRMED', to: 'SENT' }],
  PURCHASE_REQUEST: [{ field: 'status', from: 'OPEN', to: 'APPROVED' }],
  RECEIPT_OVER_TOLERANCE: [{ field: 'status', from: 'OPEN', to: 'POSTED' }],
  SUPPLIER_BANK_CHANGE: [{ field: 'status', from: 'VERIFIED', to: 'ACTIVE' }],
  SALES_ORDER: [{ field: 'status', from: 'PENDING_APPROVAL', to: 'CONFIRMED' }],
  SALES_ORDER_CHANGE: [
    { field: 'revision', from: 1, to: 2 },
    { field: 'netAmount', from: 100000, to: 120000, grain: 'price' },
    { field: 'feeAmount', from: null, to: 5000, grain: 'price' },
  ],
  PRICE_CHANGE: [],
  STOCK_ADJUSTMENT: [
    { field: 'onHand', from: '12', to: '15' },
    {
      field: 'adjustment',
      from: null,
      to: { siteId: EVIDENCE, itemId: EVIDENCE, itemColourId: null, lotId: null, hideId: null, locationId: EVIDENCE, direction: 'IN', quantity: '3', uom: 'PCS', baseQuantity: '3', note: 'Found in the wrong bin', reasonCode: 'FOUND', reference: null, postingDate: null, periodLockReason: null },
    },
    { field: 'unitCost', from: null, to: '12.4', grain: 'cost' },
  ],
  COUNT_VARIANCE: [
    { field: 'status', from: 'SUBMITTED', to: 'APPROVED' },
    { field: 'differences', from: null, to: [{ seq: 3, expected: '10', final: '8', difference: '-2', reasonCode: null }, { seq: 7, expected: '4', final: '5.5', difference: '1.5', reasonCode: 'MISCOUNT' }] },
    { field: 'differenceAmount', from: null, to: -2480, grain: 'cost' },
  ],
  MATERIAL_SUBSTITUTION: [
    { field: 'material', from: 'LTH-001 (line 3)', to: 'LTH-002 BLK lot L-77' },
    { field: 'quantity', from: null, to: '12.5 M2' },
    { field: 'status', from: 'WAITING', to: 'APPROVED' },
  ],
  CREDIT_OVERRIDE: [{ field: 'creditHold', from: true, to: false }],
  CREDIT_WITHOUT_RETURN: [
    { field: 'disposition', from: null, to: 'CREDIT_ONLY' },
    { field: 'creditWithoutReturn', from: false, to: true },
    { field: 'creditAmount', from: null, to: 120000, grain: 'price' },
  ],
  COST_SHEET: [{ field: 'state', from: 'DRAFT', to: 'APPROVED' }],
  BRAND_OVERRIDE: [
    { field: 'reversed', from: false, to: true },
    { field: 'status', from: 'OPEN', to: 'DECIDED_FOR_CUSTOMER' },
    { field: 'act', from: null, to: 'DECIDE_FOR' },
    { field: 'status', from: 'OPEN', to: 'APPROVED_WITH_CHANGES' },
    { field: 'answer', from: null, to: 'Yes, with the darker thread' },
    { field: 'typedName', from: null, to: 'Anna Esempio' },
    { field: 'reason', from: null, to: 'The customer said yes on the phone' },
    { field: 'overrideCodes', from: null, to: ['OWN_WORD'] },
    { field: 'overrideReason', from: null, to: 'Said by mail' },
    { field: 'evidenceFileId', from: null, to: EVIDENCE },
  ],
}

const MONEY_FIELDS = new Set(['orderValue', 'netAmount', 'feeAmount', 'unitCost', 'differenceAmount', 'creditAmount'])

/** The words are words: no JSON, no id, no bare code (a currency's code, "EUR", is how people write it), no minor units. */
function expectWords(said: Words, raw: unknown, where: string, codeAllowed = false): void {
  for (const locale of LOCALES) {
    const text = said[locale]
    expect(text.trim(), `${where} ${locale}`).not.toBe('')
    expect(text, `${where} ${locale}`).not.toContain('{')
    expect(text, `${where} ${locale}`).not.toMatch(UUID)
    if (!codeAllowed) expect(ENUM_CODE.test(text.trim()) && text.trim().length > 1, `${where} ${locale}: "${text}" is a bare code`).toBe(false)
    if (typeof raw === 'string' && ENUM_CODE.test(raw) && !codeAllowed) expect(text, `${where} ${locale}`).not.toBe(raw)
    if (typeof raw === 'number' && Math.abs(raw) >= 1000) expect(text, `${where} ${locale}`).not.toBe(String(raw))
  }
}

describe('FR-6: every kind’s values in words (one table per kind)', () => {
  it('every kind has its table, and every change field a kind writes is in it', () => {
    expect(Object.keys(APPROVAL_VALUE_TABLES).sort()).toEqual([...APPROVAL_TASK_KINDS].sort())
    for (const kind of APPROVAL_TASK_KINDS) {
      for (const change of CHANGES[kind]) expect(changeForm(kind, change.field), `${kind}.${change.field}`).not.toBeNull()
    }
  })

  it('a change reads in words in both languages: no "{", no id, no bare code, money as money — for every kind', () => {
    for (const kind of APPROVAL_TASK_KINDS) {
      for (const change of CHANGES[kind]) {
        const { fromWords, toWords } = changeWords(kind, change.field, change.from, change.to, context())
        const where = `${kind}.${change.field}`
        if (change.from === null) expect(fromWords, where).toEqual(NOTHING)
        else expectWords(fromWords, change.from, `${where} from`)
        expectWords(toWords, change.to, `${where} to`)
        expect(toWords, `${where}: a value the table says is never "not shown"`).not.toEqual(NOT_SHOWN)
        if (MONEY_FIELDS.has(change.field)) for (const locale of LOCALES) expect(toWords[locale], `${where} ${locale}`).toContain('€')
      }
    }
  })

  it('money only with its grain: without it every money change reads "A detail not shown here", never the amount', () => {
    for (const kind of APPROVAL_TASK_KINDS) {
      for (const change of CHANGES[kind].filter((entry) => MONEY_FIELDS.has(entry.field))) {
        expect(changeWords(kind, change.field, change.from, change.to, context(NONE)).toWords, `${kind}.${change.field}`).toEqual(NOT_SHOWN)
        // …and never without its currency.
        expect(changeWords(kind, change.field, change.from, change.to, { currency: null, grains: ALL }).toWords, `${kind}.${change.field}`).toEqual(NOT_SHOWN)
      }
    }
  })

  it('the words say it: codes in EN/IT, minor units as money, an object in one line, a file by its name only when given', () => {
    const said = (kind: ApprovalTaskKind, field: string, to: unknown, extra: Partial<ValueContext> = {}) => changeWords(kind, field, null, to, context(ALL, extra)).toWords
    expect(changeWords('PURCHASE_ORDER', 'status', 'DRAFT', 'SENT', context())).toEqual({ fromWords: { en: 'Draft', it: 'Bozza' }, toWords: { en: 'Sent', it: 'Inviato' } })
    expect(said('BRAND_OVERRIDE', 'status', 'DECIDED_FOR_CUSTOMER')).toEqual({ en: 'Decided for the customer', it: 'Deciso per conto del cliente' })
    expect(said('CREDIT_WITHOUT_RETURN', 'disposition', 'CREDIT_ONLY')).toEqual({ en: 'Credit only, no return', it: 'Solo accredito, senza reso' })
    expect(said('CREDIT_WITHOUT_RETURN', 'creditAmount', 120000)).toEqual({ en: '€1,200.00', it: '€ 1.200,00' })
    expect(said('PURCHASE_ORDER', 'orderValue', '7200')).toEqual({ en: '€7,200.00', it: '€ 7.200,00' })
    expect(said('STOCK_ADJUSTMENT', 'adjustment', CHANGES.STOCK_ADJUSTMENT[1]!.to)).toEqual({ en: '+3 pieces · Found in the wrong bin', it: '+3 pezzi · Found in the wrong bin' })
    expect(said('STOCK_ADJUSTMENT', 'adjustment', { direction: 'OUT', quantity: '1.5', uom: 'M2', note: '' })).toEqual({ en: '−1.5 m²', it: '−1,5 m²' })
    expect(said('PURCHASE_ORDER', 'overridden', CHANGES.PURCHASE_ORDER[9]!.to)).toEqual({ en: '2 warnings passed: The price follows by mail', it: '2 avvisi superati: The price follows by mail' })
    expect(said('COUNT_VARIANCE', 'differences', CHANGES.COUNT_VARIANCE[1]!.to)).toEqual({ en: 'Line 3: −2 · line 7: +1.5', it: 'Riga 3: −2 · riga 7: +1,5' })
    expect(said('MATERIAL_SUBSTITUTION', 'quantity', '12.5 M2')).toEqual({ en: '12.5 m²', it: '12,5 m²' })
    expect(changeWords('MATERIAL_SUBSTITUTION', 'material', 'LTH-001 (line 3)', 'LTH-002 BLK lot L-77', context())).toEqual({ fromWords: { en: 'LTH-001 (line 3)', it: 'LTH-001 (riga 3)' }, toWords: { en: 'LTH-002 BLK lot L-77', it: 'LTH-002 BLK lotto L-77' } })
    expect(said('BRAND_OVERRIDE', 'overrideCodes', ['OWN_WORD'])).toEqual({ en: '1 warning passed', it: '1 avviso superato' })
    // A file's id: its name only when the API read it for a reader with files.read; else "a file" — never the id.
    expect(said('BRAND_OVERRIDE', 'evidenceFileId', EVIDENCE)).toEqual(A_FILE)
    expect(said('BRAND_OVERRIDE', 'evidenceFileId', EVIDENCE, { fileName: 'answer-by-mail.pdf' })).toEqual({ en: 'answer-by-mail.pdf', it: 'answer-by-mail.pdf' })
    expect(fileIdsOf('BRAND_OVERRIDE', CHANGES.BRAND_OVERRIDE)).toEqual([EVIDENCE])
    expect(fileIdsOf('PURCHASE_ORDER', CHANGES.PURCHASE_ORDER)).toEqual([])
  })

  it('a code the table does not know, an object where a line was expected: "A detail not shown here", never the raw value', () => {
    expect(changeWords('PURCHASE_ORDER', 'status', 'DRAFT', 'SOMETHING_NEW', context()).toWords).toEqual(NOT_SHOWN)
    expect(changeWords('STOCK_ADJUSTMENT', 'adjustment', null, { direction: 'SIDEWAYS' }, context()).toWords).toEqual(NOT_SHOWN)
    expect(changeWords('BRAND_OVERRIDE', 'answer', null, EVIDENCE, context()).toWords).toEqual(NOT_SHOWN)
    expect(NOT_SHOWN).toEqual({ en: 'A detail not shown here', it: 'Un dato non mostrato qui' })
  })

  it('a field no table names (a kind not registered yet, a field added later) goes by the safe fallback', () => {
    const fallback = (value: unknown) => fallbackWords(value, context())
    expect(fallback({ any: 'object' })).toEqual(NOT_SHOWN)
    expect(fallback('[1,2]')).toEqual(NOT_SHOWN)
    expect(fallback(EVIDENCE)).toEqual(NOT_SHOWN)
    expect(fallback('SOME_CODE')).toEqual(NOT_SHOWN)
    expect(fallback('DRAFT')).toEqual({ en: 'Draft', it: 'Bozza' })
    expect(fallback([EVIDENCE, 'a'])).toEqual(NOT_SHOWN)
    expect(fallback(true)).toEqual({ en: 'Yes', it: 'Sì' })
    expect(fallback(null)).toEqual(NOTHING)
    expect(fallback('2026-12-24')).toEqual({ en: '24 Dec 2026', it: '24/12/2026' })
    expect(fallback('1234.5')).toEqual({ en: '1,234.5', it: '1.234,5' })
    expect(fallback('Typed words')).toEqual({ en: 'Typed words', it: 'Typed words' })
    expect(changeWords('PRICE_CHANGE', 'listPrice', 'LIST_A', { a: 1 }, context())).toEqual({ fromWords: NOT_SHOWN, toWords: NOT_SHOWN })
  })

  it('the currency is the request’s own (its `currency` fact), else the company’s; none: no money', () => {
    expect(currencyOfFacts([{ field: 'currency', value: 'USD' }], 'EUR')).toBe('USD')
    expect(currencyOfFacts([{ field: 'lineCount', value: 3 }], 'EUR')).toBe('EUR')
    expect(currencyOfFacts([{ field: 'currency', value: 'nope' }], null)).toBeNull()
  })
})

describe('FR-6: every rule fact of every registered kind reads in words', () => {
  /** A value of the fact's own kind, as its kind writes it. */
  const sample = (field: ApprovalField): unknown => {
    if (field.kind === 'choice') return field.options?.[0]?.value ?? null
    if (field.kind === 'yesNo') return true
    if (field.kind === 'number') return field.grain && field.grain !== 'margin' ? '1234.5' : field.unit === '%' || field.grain === 'margin' ? '12.5' : 3
    return field.id === 'recordType' ? 'SampleRound' : field.id === 'itemKind' ? 'LEATHER' : field.id === 'currency' ? 'EUR' : 'C-001'
  }

  it('a choice by its option’s words, yes/no, money with its currency, a percent, pieces, days, a code kept as text', () => {
    for (const kind of APPROVAL_TASK_KINDS) {
      const definition = kindOf(kind)
      if (!definition) continue // not registered yet: no facts to say
      for (const field of definition.fields) {
        const value = sample(field)
        const words = factWords(kind, field.id, field, value, context())
        const where = `${kind}.${field.id}`
        expect(factForm(kind, field.id, field), where).not.toBeNull()
        if (value === null) continue
        expectWords(words, value, where, field.id === 'currency')
        expect(words, where).not.toEqual(NOT_SHOWN)
        if (field.kind === 'choice') expect(words, where).toEqual(field.options![0]!.label)
        const money = field.kind === 'number' && !!field.grain && field.grain !== 'margin' && field.id !== 'discountPct'
        if (money) expect(words.en, where).toBe('€1,234.50')
        // Without its grain a money fact never shows (the API also leaves the fact out: heldGrain).
        if (money) expect(factWords(kind, field.id, field, value, context(NONE)), where).toEqual(NOT_SHOWN)
      }
    }
  })

  it('the facts the definitions cannot say: a discount is a percent, a material kind and a record in words', () => {
    expect(factWords('SALES_ORDER', 'discountPct', { id: 'discountPct', label: { en: 'd', it: 'd' }, kind: 'number', grain: 'price' }, '12.5', context())).toEqual({ en: '12.5%', it: '12,5%' })
    expect(factWords('RECEIPT_OVER_TOLERANCE', 'itemKind', { id: 'itemKind', label: { en: 'k', it: 'k' }, kind: 'text' }, 'LEATHER', context())).toEqual({ en: 'Leather', it: 'Pelle' })
    expect(factWords('BRAND_OVERRIDE', 'recordType', { id: 'recordType', label: { en: 'r', it: 'r' }, kind: 'text' }, 'SampleRound', context()).en).not.toBe('SampleRound')
    expect(factWords('BRAND_OVERRIDE', 'recordType', { id: 'recordType', label: { en: 'r', it: 'r' }, kind: 'text' }, 'NoSuchModel', context())).toEqual(NOT_SHOWN)
  })
})

describe('FR-6: the API sends the words next to each value', () => {
  const source = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

  it('the contract carries them; the views word facts, changes and the re-check line; a file name needs files.read', () => {
    const contract = source('./contract.ts')
    expect(contract).toContain('value: z.unknown(), words, grain')
    expect(contract).toContain('fromWords: words, toWords: words')
    expect(contract).toContain('wasWords: words, nowWords: words')
    const views = source('./views.ts')
    expect(views).toContain('words: factWords(task.kind, fact.field')
    expect(views).toContain('...changeWords(task.kind, change.field, change.from, change.to, values)')
    expect(views).toContain('wasWords: factSaid(entry.field, entry.was), nowWords: factSaid(entry.field, entry.now)')
    expect(views).toContain('can(actor, FILES_READ, { companyId: file.companyId ?? task.companyId, partyId: file.partyId })')
    expect(views).toContain('mayOpenPriced(file, seesPrices(actor))')
  })
})
