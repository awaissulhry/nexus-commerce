/** F4 — what the Confirm buttons of Reconciliation say. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bulkWords, reasonWords } from './reconWords'

describe('the answer in words', () => {
  it('a refusal says its reason, not its code and not "Error"', () => {
    expect(reasonWords('RECON_UNMATCHED: this row has no product. Link it to one first.')).toBe('This row has no product. Link it to one first.')
    expect(reasonWords(undefined)).toBe('Nexus did not answer. Try again.')
  })
  it('many rows: how many, how many not, and each reason once', () => {
    expect(bulkWords({ succeeded: 12, failed: 0 })).toBe('✓ Confirmed 12.')
    expect(bulkWords({ succeeded: 0, failed: 1, errors: [{ id: 'a', error: 'RECON_ACCOUNT_REQUIRED: connect it first.' }] })).toBe('Confirmed 0. 1 not: Connect it first.')
    const errors = [{ id: 'a', error: 'X_Y: one.' }, { id: 'b', error: 'Z_Z: two.' }, { id: 'c', error: 'Z_Z: two.' }]
    expect(bulkWords({ succeeded: 1, failed: 3, errors })).toBe('Confirmed 1. 3 not: Two. (2) · One. (1)')
  })
})

describe('the page', () => {
  const page = readFileSync(join(process.cwd(), 'src/app/reconciliation/Found.tsx'), 'utf8')
  it('names the number of ALL pages on "Confirm all", and asks before it confirms them', () => {
    expect(page).toContain('list?.highConfidence')
    // The page's button opens the question; only the question's own button confirms.
    expect(page.match(/bulk\/confirm-all-high/g)).toHaveLength(1)
    const question = page.slice(page.indexOf('<Modal open={asking}'), page.indexOf('</Modal>'))
    expect(question).toContain('bulk/confirm-all-high')
    expect(page).toMatch(/onClick=\{\(\) => setAsking\(true\)\}/)
  })
  it('every button of the page before is still there', () => {
    for (const words of ["'confirm'", "'link'", "'status'", '/reconciliation/run', '/reconciliation/bulk/confirm', '/reconciliation/bulk/status', 'Read all markets', 'onPageSize']) expect(page).toContain(words)
    const read = (name: string) => readFileSync(join(process.cwd(), 'src/app/reconciliation', name), 'utf8')
    for (const words of ['/start-all', '/status-all/', '/status/']) expect(read('PullFromAmazon.tsx')).toContain(words)
    for (const words of ['/reconciliation/propagate/start', '/reconciliation/propagate/status/', 'translateText', 'translateEnums']) expect(read('CopyToMarkets.tsx')).toContain(words)
  })
})
