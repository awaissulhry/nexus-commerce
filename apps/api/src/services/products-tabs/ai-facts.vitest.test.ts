/** What of an AI's answer a person ever sees. Pure. */
import { expect, it, vi } from 'vitest'
vi.mock('../../db.js', () => ({ default: {} }))
import { lineOf, mayAsk, standsIn } from './ai-facts.js'

const said = 'name: Giacca Verona\ndescription: Giacca da moto in vera pelle bovina con fodera staccabile. Peso 1,8 kg.\nfacts: Material: 100% Cotone\nPaese: Italia'
const column = (more: object = {}) => ({ key: 'material', label: 'Material', group: 'Product Details', storage: 'listing', scope: 'global', kind: 'text', shape: 'scalar', requiredBy: [], ...more }) as never
const ask = (more: object, answer: unknown, was = '') => lineOf({ column: column(more), cell: {} as never, must: false, was, rank: 3 }, answer, said)
const list = { options: ['Pelle', 'Cotone', 'Lana'], mode: 'strict' }

it('🔴 words that do not stand in the product are no proof', () => {
  expect([standsIn(said, 'Vera PELLE bovina'), standsIn(said, 'pelle di canguro'), standsIn(said, 'elle'), standsIn(said, '…')]).toEqual([true, false, false, false])
  expect(ask(list, { value: 'pelle', read: 'in vera pelle bovina', english: 'Leather' })).toMatchObject({ value: 'Pelle', read: 'in vera pelle bovina', english: 'Leather', note: null })
  expect(ask(list, { value: 'Lana', read: 'pura lana vergine' })).toMatchObject({ value: 'Lana', read: null })
})
it('🔴 a number the product does not say, and a claim without its words, never reach a person', () => {
  expect(ask({}, { value: '80% Cotone', read: '100% Cotone' })).toBeNull()
  expect(ask({}, { value: '100% cotone', read: '100% Cotone' })).toMatchObject({ value: '100% cotone' })
  expect([ask({}, { value: 'Wasserdicht', read: 'wasserdicht bis 10.000 mm' }), ask({}, { value: 'CE' }), ask({}, { value: 'Abnehmbar', read: 'fodera staccabile' })]).toEqual([null, null, expect.objectContaining({ value: 'Abnehmbar', read: 'fodera staccabile' })])
})
it('🔴 yes or no, an origin and a protection are taken only with the words that say it', () => {
  const yes = { kind: 'boolean', key: 'has_lining', label: 'Lining' }
  expect([ask(yes, { value: 'Yes' }), ask(yes, { value: true, read: 'fodera staccabile' }), ask(yes, { value: 'perhaps', read: 'fodera staccabile' })]).toEqual([null, expect.objectContaining({ value: 'Yes', options: [{ value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }] }), null])
  expect([ask({ key: 'country_of_origin' }, { value: 'Italia' }), ask({ key: 'country_of_origin' }, { value: 'Italia', read: 'Paese: Italia' }), ask({ key: 'x', label: 'Protection class' }, { value: 'AA' })]).toEqual([null, expect.objectContaining({ value: 'Italia' }), null])
})
it('🔴 a list takes only its own words: another one waits for a person, a weight needs its number and unit', () => {
  expect(ask(list, { value: 'Seta', read: 'Giacca Verona' })).toMatchObject({ value: '', note: 'The AI says “Seta”. That is not in the list: pick one', open: false })
  const abc = 'abcdefghij', many = Array.from({ length: 900 }, (_, i) => `lane ${abc[Math.floor(i / 100)]}${abc[Math.floor(i / 10) % 10]}${abc[i % 10]}`), long = ask({ ...list, options: many }, { value: 'lane iaa' }) as { value: string; options: Array<{ value: string }> }
  expect([long.value, long.options[0].value, long.options.length]).toEqual(['lane iaa', 'lane iaa', 501])
  expect(ask({ ...list, mode: 'open' }, { value: 'Seta' })).toMatchObject({ value: 'Seta', note: null, open: true, options: null })
  const weight = { shape: 'measure', kind: 'number', unitOptions: ['kilograms', 'grams', 'kg'] }
  expect([ask(weight, { value: '1,8 kg', read: 'Peso 1,8 kg' }), ask(weight, { value: '1.8 stones', read: 'Peso 1,8 kg' }), ask(weight, { value: 'heavy' }), ask({ kind: 'number' }, { value: 'eight' })]).toEqual([expect.objectContaining({ value: '1.8 kg' }), null, null, null])
  expect(ask({ maxLength: 10 }, { value: 'Giacca da moto in pelle', read: 'Giacca da moto' })).toMatchObject({ note: 'Too long: 23 of 10 letters' })
})
it('🔴 no answer is no line, and what stands there already is said once', () => {
  expect([null, {}, { value: '' }, { value: 'N/A' }, { value: 'null' }, 'Pelle', { value: ['Pelle'] }].map((a) => ask(list, a))).toEqual(Array(7).fill(null))
  expect([ask(list, { value: 'PELLE' }, 'Pelle'), ask(list, { value: 'Cotone', read: '100% Cotone' }, 'Pelle')]).toEqual(['SAME', expect.objectContaining({ was: 'Pelle', value: 'Cotone' })])
})
it('🔴 the AI is asked for no text, no price, no size, no legal word, no date and no field the shop hides', () => {
  const no = [{ key: 'supplier_declared_dg_hz_regulation' }, { key: 'batteries_included' }, { key: 'num_batteries__type' }, { key: 'gpsr_safety_attestation' }, { key: 'list_price' }, { key: 'colour' }, { key: 'garanzia_produttore' }, { key: 'name', storage: 'localizedContent' }, { key: 'x', scope: 'per_variant' }, { key: 'x', hidden: true }, { key: 'x', kind: 'date' }, { key: 'material_9', slot: { of: 'material', index: 9 } }]
  expect(no.filter((c) => mayAsk(column(c)))).toEqual([])
  expect([{}, { key: 'closure_1', slot: { of: 'closure', index: 1 } }, { key: 'season' }, { key: 'adatto_a' }].every((c) => mayAsk(column(c)))).toBe(true)
})
