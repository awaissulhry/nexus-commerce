import { describe, expect, it } from 'vitest'
import type { TemplateView } from '@nexus/shared/messages'
import { changesOf, draftOf, fillsItself, filterRows, firstWords, partsOf, problemOf, stateOf, topicChips, translateFrom, wordsAt } from './templatesModel'

const row = (over: Partial<TemplateView> = {}): TemplateView => ({ id: 't', name: 'Parcel leaves today', topic: 'DELIVERY', shortcut: 'today', texts: { it: { text: 'Buongiorno {first name}, parte oggi.' }, en: { text: 'Hello {first name}, it leaves today.' } }, channels: [], usedCount: 3, used30: 1, lastUsedAt: null, refusedBy: [], version: 1, old: [], ...over })

describe('saved answers', () => {
  it('the list: first words without the greeting, topics with their number, what needs a hand', () => {
    expect(firstWords(row().texts)).toBe('it leaves today.')
    expect(firstWords({ de: { text: 'Nur\nDeutsch' } })).toBe('Nur Deutsch')
    expect(topicChips([row(), row({ topic: 'SIZE' }), row()]).map((t) => [t.id, t.count])).toEqual([['DELIVERY', 2], ['SIZE', 1]])
    expect([stateOf(row(), 'it'), stateOf(row(), 'fr'), stateOf(row({ old: ['en'] }), 'en')]).toEqual(['ok', 'missing', 'old'])
    const full = row({ id: 'full', texts: Object.fromEntries(['it', 'de', 'fr', 'es', 'en'].map((l) => [l, { text: 'x' }])) })
    expect(filterRows([row(), full], { topic: null, todo: true, q: '' }).map((r) => r.id)).toEqual(['t'])
    expect([filterRows([row()], { topic: 'SIZE', todo: false, q: '' }), filterRows([row()], { topic: null, todo: false, q: '/tod' }), filterRows([row()], { topic: null, todo: false, q: 'PARTE' })].map((r) => r.length)).toEqual([0, 1, 1])
  })
  it('saves only what changed; empty words take a language away', () => {
    const now = row()
    expect([problemOf(now, draftOf(now)), problemOf(null, draftOf(null)), problemOf(null, { ...draftOf(null), name: 'New' })]).toEqual(['Nothing is changed.', 'Give the answer a name.', 'Write the answer in one language first.'])
    const draft = { ...draftOf(now), shortcut: '', texts: { de: { text: 'Heute', by: 'AI' as const, fromLanguage: 'it' as const }, en: { text: ' ', by: 'PERSON' as const, fromLanguage: null }, it: { text: now.texts.it!.text, by: 'PERSON' as const, fromLanguage: null } } }
    expect(changesOf(now, draft)).toEqual({ shortcut: null, texts: { de: { text: 'Heute', by: 'AI', fromLanguage: 'it' }, en: null } })
    expect([wordsAt(now, draft, 'de'), translateFrom(now, draft, 'fr'), translateFrom(now, draft, 'it'), translateFrom(null, draftOf(null), 'it')]).toEqual(['Heute', 'it', 'de', null])
  })
  it('the parts: which ones the chat fills by itself', () => {
    expect(partsOf('{First name} {size help} {delivery days} {size help}').map((p) => [p, fillsItself(p)])).toEqual([['first name', true], ['size help', true], ['delivery days', false]])
  })
})
