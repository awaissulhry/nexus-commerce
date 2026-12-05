import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { pickedLeatherWord } from './choice-leather'

/**
 * owr-b-78 (the lead, 12-05): the picked word of a line's material choice (names only) — the resolver's input; the walls and the match
 * are proven against PostgreSQL (choice-leather.pg). Made-up words only.
 */
describe('owr-b-78: the picked leather word', () => {
  it('the first material topic with a pick, trimmed; another topic, no pick or no choices: none', () => {
    expect(pickedLeatherWord([{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: '  Kangaroo ' }])).toBe('Kangaroo')
    expect(pickedLeatherWord([{ topic: 'Pelle', options: ['Vacchetta', 'Canguro'], picked: 'Canguro' }])).toBe('Canguro')
    expect(pickedLeatherWord([{ topic: 'Lining', options: ['Mesh', 'Silk'], picked: 'Mesh' }, { topic: 'material', options: ['Cowhide', 'Kangaroo'], picked: 'Cowhide' }])).toBe('Cowhide')
    expect(pickedLeatherWord([{ topic: 'Leather', options: ['Cowhide', 'Kangaroo'], picked: null }])).toBeNull()
    expect(pickedLeatherWord([{ topic: 'Zip', options: ['Brass', 'Steel'], picked: 'Brass' }])).toBeNull()
    expect(pickedLeatherWord(null)).toBeNull()
    expect(pickedLeatherWord('not a list')).toBeNull()
  })

  it('the writers: changeLine writes the leather in the same update as the product; Confirm falls back for older lines only', () => {
    const requests = readFileSync(new URL('./requests.ts', import.meta.url), 'utf8')
    expect(requests).toContain('...(leather !== undefined ? { materialValueId: leather } : {}) /* owr-b-78 */')
    expect(requests).toContain("factsOf(catalogue, next.styleId, next.colourwayId)?.sold === true ? await writer.inTenant((db) => choiceLeatherOf(db, { styleId: next.styleId")
    const office = readFileSync(new URL('./office.ts', import.meta.url), 'utf8')
    expect(office).toContain('if (!own || own.materialValueId !== null) continue')
    expect(office).toContain('(byId.get(line.requestLineId)?.materialValueId ?? choiceLeathers.get(line.requestLineId) ?? null)')
  })
})
