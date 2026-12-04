import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { fetchCheck } from './api'
import { overrideTiles } from '../shared/override-reasons'

/** owr-b-65: the tablet's override window (scans/view/OverrideDialog.tsx) takes its tiles from the check answer — now with their Urdu words. */
const answerWith = (label: Record<string, string>) => ({
  modes: { quantityGuard: 'STRICT', skippedOperationRule: 'WARN' },
  expected: 20,
  beyondBundle: false,
  findings: [],
  components: { asked: [], traceable: [] },
  overrideReasons: [{ code: 'COVERING_LINE', label, needsNote: false }],
})
/** A client that answers the check read through the page's own schema (as the real client does). */
const clientAnswering = (answer: unknown): ApiClient =>
  ({ get: async (_path: string, options: { readonly schema: { parse(value: unknown): unknown } }) => options.schema.parse(answer) }) as unknown as ApiClient

describe('owr-b-65: the tablet override tiles say their Urdu words', () => {
  it('the check answer keeps `label.ur`; the Urdu tablet shows it', async () => {
    const outcome = await fetchCheck(clientAnswering(answerWith({ it: "Aiuto un'altra linea", en: 'Helping another line', ur: 'دوسری لائن کی مدد' })), 'B-1', 'op-1')
    expect(outcome.ok).toBe(true)
    const reasons = outcome.ok ? outcome.value.overrideReasons : []
    expect(reasons[0]?.label.ur).toBe('دوسری لائن کی مدد')
    expect(overrideTiles(reasons, 'ur')[0]?.label).toBe('دوسری لائن کی مدد')
    expect(overrideTiles(reasons, 'it')[0]?.label).toBe("Aiuto un'altra linea")
  })

  it('an older API without `ur` still reads; the Urdu tablet shows English', async () => {
    const outcome = await fetchCheck(clientAnswering(answerWith({ it: "Aiuto un'altra linea", en: 'Helping another line' })), 'B-1', 'op-1')
    expect(outcome.ok).toBe(true)
    const reasons = outcome.ok ? outcome.value.overrideReasons : []
    expect(overrideTiles(reasons, 'ur')[0]?.label).toBe('Helping another line')
  })

  it('the API sends `ur` (its answer keeps only the keys it names) (pin)', () => {
    const contract = readFileSync(new URL('../../../../../factory-api/src/modules/production/guards/contract.ts', import.meta.url), 'utf8')
    expect(contract).toContain('label: output({ it: z.string(), en: z.string(), ur: z.string() })')
  })
})
