import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CONFIRMED_ROW, readRow } from '../../../sales/orders/list/office-sheet/fixtures'
import { needsOf, needSubOf } from './model'

/**
 * owr-s2-38 step 4 — look round 6 C-name on Today › Needs you (prototype office.js:46 "SEED-SO-0001 · Seed Racing", `custOf(o).name`):
 * the line under a need names the customer by its SHORT name — the trade name (the sheet read's additive `party.tradeName`, owr-s2-37b),
 * else the legal name — through the ONE rule `lib/order-cells/customer-name.ts` (owr-s2-37a), never a copy. Written, not run (Owner rule).
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s2-38 step 4 — Today names the customer by its short name', () => {
  it('the trade name when the customer has one; else the legal name (null, or an older read without the field)', () => {
    const named = readRow({ ...CONFIRMED_ROW, number: 'SO-2026-0102', party: { id: 'party-1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.', tradeName: 'Alpha Racing' } })
    const plain = readRow({ ...CONFIRMED_ROW, number: 'SO-2026-0102', party: { id: 'party-1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.', tradeName: null } })
    const older = readRow({ ...CONFIRMED_ROW, number: 'SO-2026-0102', party: { id: 'party-1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.' } })
    expect(needSubOf(needsOf([named])[0]!, 'Draft')).toBe('SO-2026-0102 · Alpha Racing')
    expect(needSubOf(needsOf([plain])[0]!, 'Draft')).toBe('SO-2026-0102 · Alpha Racing S.r.l.')
    expect(needSubOf(needsOf([older])[0]!, 'Draft')).toBe('SO-2026-0102 · Alpha Racing S.r.l.')
  })

  it('a draft with no number says the page\'s word for it', () => {
    const draft = readRow({ ...CONFIRMED_ROW, number: null, party: { id: 'party-1', code: 'C-ALPHA', name: 'Alpha Racing S.r.l.', tradeName: 'Alpha Racing' } })
    expect(needSubOf({ kind: 'confirm', row: draft }, 'Draft')).toBe('Draft · Alpha Racing')
  })

  it('the ONE rule is imported, never a copy', () => {
    const model = read('./model.ts')
    expect(model).toContain("import { customerNameOf } from '../../../../lib/order-cells/customer-name'")
    expect(model).toContain('customerNameOf(need.row.party)')
    expect(model).not.toMatch(/tradeName \?\?/)
  })
})
