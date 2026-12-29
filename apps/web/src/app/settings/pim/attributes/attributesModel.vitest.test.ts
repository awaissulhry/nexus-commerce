/** Settings › Catalog set-up › Attributes in their new build (25 December 2026). */
import { describe, expect, it } from 'vitest'
import { attributesShown, changeBody, countOf, createBody, formOf, marksOf, newForm, NO_FILTER, usageWords, whyHeld, type AttributeRow, type UsageRow } from './attributesModel'

const row = (more: Partial<AttributeRow> = {}): AttributeRow => ({ id: 'a1', code: 'armor_level', label: 'Armour level', description: null, groupId: 'g1', type: 'select', localizable: false, scope: 'global', archivedAt: null, group: { id: 'g1', code: 'safety', label: 'Safety' }, _count: { options: 3, familyAttributes: 2 }, ...more })
const ROWS = [row(), row({ id: 'a2', code: 'old_note', label: 'Old note', groupId: 'g2', type: 'text', _count: { options: 0, familyAttributes: 0 } }), row({ id: 'a3', code: 'gone', label: 'Gone', archivedAt: '2026-12-01T00:00:00Z' })]
const USAGE = new Map<string, UsageRow>([['armor_level', { code: 'armor_level', usedBy: ['AMAZON', 'EBAY'], requiredBy: [], dormant: false }], ['old_note', { code: 'old_note', usedBy: [], requiredBy: [], dormant: true }]])

describe('the list', () => {
  it('hides archived ones until they are asked for, and finds by name, code and group', () => {
    expect(attributesShown(ROWS, NO_FILTER, USAGE).map((one) => one.id)).toEqual(['a1', 'a2'])
    expect(attributesShown(ROWS, { ...NO_FILTER, only: 'archived' }, USAGE).map((one) => one.id)).toEqual(['a3'])
    expect(attributesShown(ROWS, { ...NO_FILTER, search: 'safety armour' }, USAGE).map((one) => one.id)).toEqual(['a1'])
  })
  it('"Not used" needs the answer about the channels: without it nothing is called unused', () => {
    expect([countOf(ROWS, { only: 'unused' }, USAGE), countOf(ROWS, { only: 'unused' }, null)]).toEqual([1, 0])
    expect([usageWords(ROWS[0], USAGE), usageWords(ROWS[1], USAGE), usageWords(ROWS[0], null)].map((one) => one.words)).toEqual(['Amazon, eBay', 'Only in Nexus', '…'])
  })
  it('counts a group like the list shows it', () => {
    expect([countOf(ROWS, { group: 'g1' }, USAGE), countOf(ROWS, {}, USAGE)]).toEqual([1, 2])
  })
  it('says what each size and each language has of its own', () => {
    expect(marksOf(row({ scope: 'per_variant', localizable: true }))).toEqual(['each size its own', 'each language its own'])
  })
})
describe('the form', () => {
  it('makes the code from the name until a person types one', () => {
    expect(createBody({ ...newForm('g1'), label: 'CE Certification' })).toEqual({ label: 'CE Certification', description: null, groupId: 'g1', scope: 'global', localizable: false, code: 'ce_certification', type: 'text' })
    expect(createBody({ ...newForm('g1'), label: 'CE', code: 'ce_mark', ownCode: true }).code).toBe('ce_mark')
  })
  it('a choice is never "each language its own": the server refuses it', () => {
    expect(createBody({ ...newForm('g1'), label: 'Colour', type: 'select', perLanguage: true }).localizable).toBe(false)
  })
  it('a change never sends kind or code', () => {
    expect(Object.keys(changeBody(formOf(row()))).sort()).toEqual(['description', 'groupId', 'label', 'localizable', 'scope'])
  })
  it('says why it waits', () => {
    expect([whyHeld(newForm('g1')), whyHeld({ ...newForm(''), label: 'A' }), whyHeld({ ...newForm('g1'), label: 'A', code: 'A B', ownCode: true }), whyHeld({ ...newForm('g1'), label: 'A' })]).toEqual(['Give it a name first.', 'Choose a group.', 'Small letters, digits and _, and a letter first.', null])
  })
})
