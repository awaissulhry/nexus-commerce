import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement, type ComponentType } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { askChanges, SEND_OPTION_FIELDS } from '@nexus/factory-domain/purchasing/po-approvals/approvals'
import { overrideChanges } from '@nexus/factory-domain/production-brand/override'
import { OVERRIDE_CHANGES } from '@nexus/factory-domain/sales/credit/credit'
import { salesOrderChangeChanges } from '@nexus/factory-domain/sales/order-changes/priced'
import { SALES_ORDER_CHANGES } from '@nexus/factory-domain/sales/orders-depth/rules'
import { LOCALES } from '../../../lib/i18n/locales'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import type { TaskDetail } from './api'
import { CHANGE_FIELDS, changeFieldWords, isNamedChangeField } from './change-words'
import { DEPTH_CASES } from './depth/fixtures'
import { designScreen } from './fixtures'
import { DEPTH_NS, type InboxViewModel } from './model'

// The DS DetailModal opens only in a browser (after hydration, in a portal): here it draws in place, so the window's content is
// checked (as review-window.vitest.test.ts draws it).
vi.mock('@nexus/ui/patterns', async (original) => {
  const actual = await original<typeof import('@nexus/ui/patterns')>()
  const DetailModal = ({ open, title, children }: { open: boolean; title?: unknown; children?: unknown }) => (open ? createElement('section', { role: 'dialog' }, createElement('h2', null, title as never), children as never) : null)
  return { ...actual, DetailModal }
})

/**
 * PR-28 (video dry run, Home › Approvals, a credit override's review): the What / Now / New table said the raw field name
 * "creditHold Yes → No". A change field the API sends without a label is said from approvals-depth `changeField.<field>`; one
 * nobody named reads as a sentence, never as its code.
 */

const t = (locale: (typeof LOCALES)[number]) => createTranslator(locale, CATALOGUE[locale][DEPTH_NS] ?? {})

// ---- every change field the approval kinds write -------------------------------------------------------------------------------

/** The kinds the engine knows (factory-api platform/approvals/kinds/index.ts) and the files they come from. */
const API_SRC = fileURLToPath(new URL('../../../../../factory-api/src/', import.meta.url))
const KINDS_DIR = join(API_SRC, 'platform/approvals/kinds')
const kindFiles = (): string[] => {
  const index = readFileSync(join(KINDS_DIR, 'index.ts'), 'utf8')
  const from = [...index.matchAll(/import \{[^}]*_KIND[^}]*\} from '(\.{1,2}\/[^']+)'/g)].map((match) => match[1]!)
  return from.map((path) => join(KINDS_DIR, `${path}.ts`))
}
/** The `field: '<key>'` of the change entries a kind's own file writes (its subject's changes, its ask's changes). */
const fieldsWritten = (file: string): string[] => [...readFileSync(file, 'utf8').matchAll(/\bfield: '([A-Za-z]+)'/g)].map((match) => match[1]!)
/** The ids of the rule facts a kind's file declares: the API labels a change of that field itself. */
const factIds = (file: string): string[] => [...readFileSync(file, 'utf8').matchAll(/\bid: '([A-Za-z]+)'/g)].map((match) => match[1]!)

/** The change entries the domain builds for the kinds (the credit hold, a sales order, its change, a purchase order's send, a decision for a customer). */
const DOMAIN_FIELDS: readonly string[] = [
  ...OVERRIDE_CHANGES,
  ...SALES_ORDER_CHANGES,
  ...salesOrderChangeChanges({ revision: 2, netBefore: 100000, netAfter: 120000, feeAmount: 5000 }),
  ...askChanges({
    revision: 2,
    previous: { revision: 1, value: '6000' },
    value: '7200',
    options: { confirmBy: '2026-12-24T10:00:00.000Z', subject: 'Order', message: 'Text', cc: ['a@example.com'], changeNote: 'Note', outside: true, override: { codes: ['LINE_NOT_PRICED'], reason: 'Price follows' } },
  }),
  ...overrideChanges({ act: 'DECIDE_FOR', decision: 'APPROVED', answer: 'Yes', typedName: 'Anna Esempio', reason: 'By mail', override: { codes: ['OWN_WORD'], reason: 'Said by mail' }, evidenceFileId: '0190f0e2-3070-7000-8000-000000000001' }),
  ...overrideChanges({ act: 'REVERSE', reason: 'Wrong answer' }),
].map((change) => change.field)

/** A change field the API labels from its kind's rule facts (no web words needed): the field, the file (under factory-api/src) that declares the fact. */
const LABELLED_BY_THE_KIND: Readonly<Record<string, string>> = { orderValue: 'platform/approvals/kinds/purchase-order.ts', quantity: 'modules/inventory/substitutions/facts.ts' }

describe('PR-28: a change of the review window says its field in words, never its code', () => {
  it('the credit override’s change (domain OVERRIDE_CHANGES, sent with no label) reads "Credit hold" / "Blocco fido"', () => {
    expect(OVERRIDE_CHANGES.map((change) => change.field)).toEqual(['creditHold'])
    expect(changeFieldWords('creditHold', null, 'en', t('en'))).toBe('Credit hold')
    expect(changeFieldWords('creditHold', null, 'it', t('it'))).toBe('Blocco fido')
  })

  it('the review window of a credit override draws "Credit hold Yes → No" (and in Italian), never "creditHold"', () => {
    const base = DEPTH_CASES.find((entry) => entry.id === 'w2b-382-review-alone')!.model
    const review = base.taskReview!
    if (review.detail.status !== 'ready') throw new Error('the credit case has no detail')
    const detail: TaskDetail = { ...review.detail.value, changes: OVERRIDE_CHANGES.map((change) => ({ field: change.field, label: null, from: change.from, to: change.to, grain: change.grain ?? null })) }
    const model: InboxViewModel = { ...base, taskReview: { ...review, tab: 'change', detail: { status: 'ready', value: detail } } }
    const View = designScreen.view as ComponentType<{ model: unknown }>
    const en = textOf(render(createElement(View, { model: { depth: model } }), 'en'))
    expect(en).toContain('Credit hold')
    expect(en).toMatch(/Credit hold\s+Yes\s+No/)
    expect(en).not.toContain('creditHold')
    const it_ = textOf(render(createElement(View, { model: { depth: model } }), 'it'))
    expect(it_).toContain('Blocco fido')
    expect(it_).toMatch(/Blocco fido\s+Sì\s+No/)
    expect(it_).not.toContain('creditHold')
  })

  it('no change field the kinds write falls back to its code: each has its words in both languages, or its kind labels it', () => {
    const files = kindFiles()
    expect(files.length).toBeGreaterThanOrEqual(14)
    const written = new Set([...DOMAIN_FIELDS, ...files.flatMap(fieldsWritten)])
    // The send's words of a purchase order are named by SEND_OPTION_FIELDS: every one is a change field.
    for (const field of Object.values(SEND_OPTION_FIELDS)) expect(written.has(field), field).toBe(true)
    for (const field of written) {
      const kindFile = LABELLED_BY_THE_KIND[field]
      if (kindFile) {
        expect(factIds(join(API_SRC, kindFile)), `${field} is a rule fact of ${kindFile}`).toContain(field)
        continue
      }
      expect(isNamedChangeField(field), `${field}: give it words in approvals-depth changeField`).toBe(true)
      for (const locale of LOCALES) {
        const said = changeFieldWords(field, null, locale, t(locale))
        expect(said, `${locale} ${field}`).not.toBe(field)
        expect(said, `${locale} ${field}`).not.toContain(`changeField.`)
        expect(said, `${locale} ${field}`).not.toBe(changeFieldWords('aFieldNobodyNamed', null, locale, t(locale)))
        expect(said.trim(), `${locale} ${field}`).not.toBe('')
      }
    }
  })

  it('every named field has its words in it and en, and nothing named stays unused', () => {
    for (const locale of LOCALES) {
      const dictionary = CATALOGUE[locale][DEPTH_NS] ?? {}
      for (const field of CHANGE_FIELDS) expect(dictionary[`changeField.${field}`]?.trim(), `${locale} changeField.${field}`).toBeTruthy()
      const keys = Object.keys(dictionary).filter((key) => key.startsWith('changeField.')).map((key) => key.slice('changeField.'.length))
      expect(keys.sort(), locale).toEqual([...CHANGE_FIELDS].sort())
    }
  })

  it('a field nobody named reads as a sentence, never its code; the API’s label wins and is said in sentence case', () => {
    expect(changeFieldWords('aFieldNobodyNamed', null, 'en', t('en'))).toBe('Another detail of the record')
    expect(changeFieldWords('aFieldNobodyNamed', null, 'it', t('it'))).toBe('Un altro dato del documento')
    expect(changeFieldWords('orderValue', { en: 'order value', it: "valore dell'ordine" }, 'en', t('en'))).toBe('Order value')
    expect(changeFieldWords('orderValue', { en: 'order value', it: "valore dell'ordine" }, 'it', t('it'))).toBe("Valore dell'ordine")
    expect(changeFieldWords('status', { en: '', it: '' }, 'en', t('en'))).toBe('Status')
  })

  it('the review window takes the words from here: no raw field fallback is left in TaskReview', () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'view/TaskReview.tsx'), 'utf8')
    expect(source).not.toMatch(/said\([^)]*\.label, locale, [a-z]+\.field\)/)
    expect(source.match(/changeFieldWords\(/g)?.length).toBe(3)
  })
})
