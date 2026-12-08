import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { signHoldsOf } from '../../quality/inspections/depth/model'
import { expected, typedDraft } from './demo/fixtures'
import { receiveChecks, receiveDraft, type ReceiveDraft } from './model'

/**
 * owr-gh-s2-walk2-receipt (glitch hunt 12-07, S5's walk 2 on the look copy, rows E21, E22, E23 and E35): Receive goods says what is
 * missing of the supplier's DDT, counts in words of one or more, warns of a second dye batch before the post; the final inspection
 * says where its units are counted and its batch label scanned. Every name and number is made up.
 */

const here = dirname(fileURLToPath(import.meta.url))
const ddtCheck = (draft: ReceiveDraft) => receiveChecks(draft).find((check) => check.id === 'ddt')!
const words = (locale: (typeof LOCALES)[number], namespace: string) => createTranslator(locale, messagesFor(locale, [namespace])[namespace]!)

describe('owr-gh-s2-walk2-receipt E21 — the supplier DDT: the part that is missing, in its words', () => {
  const draft = typedDraft('typed')
  it('number and date: ok · the number alone: "no date" · the date alone: "no number" · neither: both', () => {
    expect(ddtCheck({ ...draft, ddtNumber: 'DDT-DEMO-571', ddtDate: '2026-10-29' })).toMatchObject({ state: 'ok', words: { key: 'rc.check.ddt' } })
    expect(ddtCheck({ ...draft, ddtNumber: 'DDT-DEMO-571', ddtDate: '' })).toMatchObject({ state: 'warning', words: { key: 'rc.check.noDdtDate' } })
    expect(ddtCheck({ ...draft, ddtNumber: '  ', ddtDate: '2026-10-29' })).toMatchObject({ state: 'warning', words: { key: 'rc.check.noDdtNumber' } })
    expect(ddtCheck({ ...draft, ddtNumber: '', ddtDate: '' })).toMatchObject({ state: 'warning', words: { key: 'rc.check.noDdt' } })
  })
  it('the words in both languages: a missing date posts without one (no note); a missing number posts with its note', () => {
    for (const locale of LOCALES) {
      const t = words(locale, 'buying')
      for (const key of ['rc.check.noDdtDate', 'rc.check.noDdtNumber', 'rc.check.noDdt']) expect(t(key), `${locale} ${key}`).not.toBe(key)
      expect(t('rc.check.noDdtDate'), locale).not.toMatch(/number|numero/i)
    }
  })
})

describe('owr-gh-s2-walk2-receipt E22 — "1 line · 1 lot", never "1 lines · 1 lots"', () => {
  it('each count in its own words (one / other), in both languages; the view words each count', () => {
    const en = words('en', 'buying')
    const it = words('it', 'buying')
    const body = (t: typeof en, count: number) => t('rc.result.body', { lines: t('rc.result.linesCount', { count }), lots: t('rc.result.lotsCount', { count }), hides: t('rc.result.hidesCount', { count: count + 1 }), quantity: '111 ft²' })
    expect(body(en, 1)).toBe('1 line · 1 lot · 2 hides · 111 ft²')
    expect(body(en, 2)).toBe('2 lines · 2 lots · 3 hides · 111 ft²')
    expect(body(it, 1)).toBe('1 riga · 1 lotto · 2 pelli · 111 ft²')
    expect(en('rc.result.hidesCount', { count: 1 })).toBe('1 hide')
    const view = readFileSync(join(here, 'receive/view/ReceiveView.tsx'), 'utf8')
    expect(view).toContain("lines: t('rc.result.linesCount', { count: receipt.summary.lines }), lots: t('rc.result.lotsCount', { count: receipt.summary.lots }), hides: t('rc.result.hidesCount', { count: receipt.summary.hides })")
  })
})

describe('owr-gh-s2-walk2-receipt E23 — a second dye batch is said before the post, with the earlier receipt\'s batch', () => {
  const withLot = (line: ReturnType<typeof expected>, batches: readonly string[]): ReceiveDraft => {
    const draft = receiveDraft(line.purchaseOrderId, [line])
    return { ...draft, lines: draft.lines.map((entry) => ({ ...entry, lots: batches.map((batch, index) => ({ ...entry.lots[0]!, key: `l-${index}`, dyeBatch: batch })) })) }
  }
  const dye = (draft: ReceiveDraft) => receiveChecks(draft).find((check) => check.id.startsWith('dye-')) ?? null

  it('an earlier receipt brought DB-1, this lot brings DB-2: a warning naming DB-1 (it posts, with a note)', () => {
    expect(dye(withLot(expected({ receivedDyeBatches: ['DB-1'] }), ['DB-2']))).toEqual({ id: 'dye-10', state: 'warning', words: { key: 'rc.check.dyeBatchEarlier', params: { seq: 10, batches: 'DB-1' } } })
    expect(words('en', 'buying')('rc.check.dyeBatchEarlier', { seq: 10, batches: 'DB-1' })).toBe('Line 10: one dye batch was asked; an earlier receipt brought DB-1 (it posts, with a note).')
  })
  it('the same batch again, none typed yet, or a line that asks no single batch: nothing said; two batches in this receipt: as before', () => {
    expect(dye(withLot(expected({ receivedDyeBatches: ['DB-1'] }), ['DB-1']))).toBeNull()
    expect(dye(withLot(expected({ receivedDyeBatches: ['DB-1'] }), ['']))).toBeNull()
    expect(dye(withLot(expected({ receivedDyeBatches: ['DB-1'], oneDyeBatch: false }), ['DB-2']))).toBeNull()
    expect(dye(withLot(expected(), ['DB-1']))).toBeNull()
    expect(dye(withLot(expected({ receivedDyeBatches: ['DB-1'] }), ['DB-2', 'DB-3']))!.words).toEqual({ key: 'rc.check.dyeBatches', params: { seq: 10 } })
  })
  it('an older answer without the field reads none (the schema\'s default)', () => {
    const api = readFileSync(join(here, 'api.ts'), 'utf8')
    expect(api).toContain('receivedDyeBatches: z.array(z.string()).default([]),')
  })
})

describe('owr-gh-s2-walk2-receipt E35 — the final inspection says where its units are counted and its batch label scanned', () => {
  const sheet = (remaining: number, sampleSize: number) => ({
    checksNow: { mandatoryMissing: [] as string[] },
    identity: { done: false, mode: 'BATCH' as const, ok: null },
    photos: { mandatoryMissing: [] as string[] },
    counter: { remaining, sampleSize },
    checks: [],
  })
  it('the sample hold carries the count (one / other); the words name the bench, in both languages', () => {
    const holds = signHoldsOf(sheet(1, 1) as unknown as Parameters<typeof signHoldsOf>[0], 'en')
    expect(holds.map((hold) => hold.key)).toEqual(['hold.batch', 'hold.sample'])
    expect(holds[1]!.params).toEqual({ remaining: 1, sample: 1, count: 1 })
    const en = words('en', 'inspections-depth')
    expect(en('hold.sample', { remaining: 1, sample: 1, count: 1 })).toBe('1 of 1 unit not counted at the bench yet (Final inspection)')
    expect(en('hold.sample', { remaining: 3, sample: 5, count: 5 })).toBe('3 of 5 units not counted at the bench yet (Final inspection)')
    expect(en('hold.batch')).toBe('the batch label is not scanned at the bench yet (Final inspection)')
    const it = words('it', 'inspections-depth')
    expect(it('hold.sample', { remaining: 1, sample: 1, count: 1 })).toBe('1 unità su 1 non ancora contata al banco (Ispezione finale)')
    expect(it('hold.batch')).toContain('al banco')
  })
})
