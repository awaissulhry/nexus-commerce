/** Settings › AI in its new build (25 December 2026). */
import { describe, expect, it } from 'vitest'
import { keptWords, limitWords, promptOrder, racesOf, runState, spendRows, tokens, usd, useWords, voiceBody, voiceForm, voiceHeld, type PromptRow, type RollupRow } from './aiModel'

const roll = (name: string, costUSD: number): RollupRow => ({ name, calls: 1, inputTokens: 1, outputTokens: 1, costUSD })
const prompt = (id: string, more: Partial<PromptRow> = {}): PromptRow => ({ id, feature: 'title', name: id, description: null, body: 'x', status: 'ACTIVE', version: 1, language: null, marketplace: null, callCount: 0, lastUsedAt: null, acceptedCount: 0, editedCount: 0, totalEditChars: 0, ...more })

describe('money', () => {
  it('never rounds a cost to nothing', () => {
    expect([usd(0), usd(0.0004), usd(0.01), usd(1234.5)]).toEqual(['$0.00', 'under $0.01', '$0.01', '$1,234.50'])
    expect([tokens(900), tokens(12_400), tokens(3_400_000)]).toEqual(['900', '12 K', '3.4 M'])
  })
  it('7 and 30 days stand beside each other, the dearest first, and nothing is lost', () => {
    expect(spendRows([roll('b', 1), roll('new', 5)], [roll('a', 2), roll('b', 9)]).map((one) => [one.name, one.week?.costUSD, one.month?.costUSD])).toEqual([['b', 1, 9], ['a', undefined, 2], ['new', 5, undefined]])
  })
  it('the limits', () => {
    expect([limitWords(1, 0, false), limitWords(5, 10, false), limitWords(9.5, 10, true), limitWords(11, 10, true)].map((one) => [one.percent, one.tone])).toEqual([[null, undefined], [50, 'success'], [95, 'warning'], [100, 'danger']])
  })
  it('a use has the name of the server, else its code in words', () => {
    expect([useWords('alt-text', [{ key: 'alt-text', label: 'Words for photos' }]), useWords('some_new.use', []), useWords(null, [])]).toEqual(['Words for photos', 'Some new use', 'Not named'])
  })
})
describe('prompts in use at the same time', () => {
  it('only for the same thing, in the same language and market', () => {
    expect(racesOf([prompt('a'), prompt('b', { language: 'it' }), prompt('c', { status: 'DRAFT' })])).toEqual([])
    expect(racesOf([prompt('a', { callCount: 3 }), prompt('b', { callCount: 9 })])[0]).toMatchObject({ best: { id: 'b' }, others: [{ id: 'a' }] })
  })
  it('judges by what people kept, once each has five texts; before that by how often it was asked', () => {
    const good = prompt('good', { acceptedCount: 5, editedCount: 1, totalEditChars: 40, callCount: 6 }), busy = prompt('busy', { acceptedCount: 1, editedCount: 9, totalEditChars: 900, callCount: 50 })
    expect(racesOf([busy, good])[0].best.id).toBe('good')
    expect(racesOf([busy, { ...good, acceptedCount: 3 }])[0].best.id).toBe('busy')
    expect([keptWords(good), keptWords(prompt('x'))]).toEqual(['83 % kept as written, else about 40 letters changed', null])
  })
  it('what is in use stands first, then drafts, then what is put away', () => {
    expect([prompt('z', { status: 'ARCHIVED' }), prompt('d', { status: 'DRAFT' }), prompt('a')].sort(promptOrder).map((one) => one.id)).toEqual(['a', 'd', 'z'])
  })
})
describe('agents and voices', () => {
  it('a run', () => {
    expect([runState('running', true), runState('done', true), runState('done', false), runState('failed', false)].map((one) => one.label)).toEqual(['Works now', 'Done', 'Did not work', 'Did not work'])
  })
  it('an empty box of a voice means "all"', () => {
    expect(voiceBody({ brand: ' ', marketplace: '', language: 'it', body: ' Short. ', notes: '' })).toEqual({ brand: null, marketplace: null, language: 'it', body: 'Short.', notes: null })
    const row = { id: 'v', brand: null, marketplace: 'IT', language: null, body: 'b', notes: null, isActive: true, updatedAt: '' }
    expect(voiceForm(row)).toEqual({ brand: '', marketplace: 'IT', language: '', body: 'b', notes: '' })
    // A press without a change sends nothing.
    expect([voiceHeld(voiceForm(row), row), voiceHeld({ ...voiceForm(row), body: 'c' }, row), voiceHeld(voiceForm(row), null), voiceHeld({ ...voiceForm(row), body: ' ' }, row)]).toEqual(['Nothing is changed yet.', null, null, 'Write how it should sound.'])
  })
})
