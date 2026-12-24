import { describe, expect, it } from 'vitest'
import { languageSummary, orderedLocales } from './languageControl'
import { sharedReadiness } from './sharedReadiness'

/** Step 4.3 #2 (T1) — the one language control's rules, and R-53's Shared chip. */
const available = ['it', 'de', 'fr', 'es']
const label = (c: string) => ({ it: 'Italian', de: 'German', fr: 'French', es: 'Spanish' } as Record<string, string>)[c]

describe('orderedLocales', () => {
  it('writes the AVAILABLE order, whatever order the multi-select appended in', () => {
    expect(orderedLocales(['de', 'it'], available)).toEqual(['it', 'de'])
    expect(orderedLocales(['it', 'es', 'de'], available)).toEqual(['it', 'de', 'es'])
  })
  it('refuses to write fewer than one language', () => {
    expect(orderedLocales([], available)).toBeNull()
  })
  it('drops a code the scope does not support', () => {
    expect(orderedLocales(['it', 'xx'], available)).toEqual(['it'])
  })
})

describe('languageSummary', () => {
  it('names the first chosen language and counts the rest', () => {
    expect(languageSummary(['de', 'it', 'fr'], available, label)).toBe('Italian +2')
    expect(languageSummary(['de'], available, label)).toBe('German')
  })
})

describe('sharedReadiness (R-53; 2026-12-24: one red channel made the Shared product red)', () => {
  const HOLLOW = 'Each channel has its own dot'
  it('its own facts are fine: a hollow dot that says each channel has its own, and no percentage', () => {
    expect(sharedReadiness({ pct: 100, state: 'ready' }, false)).toMatchObject({ pct: null, state: 'absent', summary: HOLLOW })
    expect(sharedReadiness({ pct: null, state: 'notComputed' }, false)).toMatchObject({ state: 'absent', summary: HOLLOW })
  })
  it('a warning on its own facts stays hollow, and its card names the warning', () => {
    const r = sharedReadiness({ pct: null, state: 'warn', detail: { headline: 'All 3 products can go out. Read this first.', items: [{ id: 'p', title: 'SKU-1', text: 'Title has no German text yet.' }] } }, false)
    expect(r).toMatchObject({ state: 'absent', summary: HOLLOW })
    expect(r !== 'loading' && r?.detail?.notes).toContain('Title has no German text yet.')
  })
  it('blocked shared facts speak for themselves, with their reason', () => {
    const own = { pct: null, state: 'blocked' as const, summary: '1 of 3 products blocked: Brand is required by the shared product' }
    expect(sharedReadiness(own, false)).toBe(own)
  })
  it('loading stays loading; a failed save and a failed check still show their own message', () => {
    expect(sharedReadiness('loading', false)).toBe('loading')
    const failedSave = { pct: null, state: 'blocked' as const, summary: 'Not saved' }
    expect(sharedReadiness(failedSave, true)).toBe(failedSave)
    const failedCheck = { pct: null, state: 'notComputed' as const, summary: 'Not checked since 14:05', detail: { headline: 'Nexus could not check this again.', action: { label: 'Try again', onSelect: () => {} } } }
    expect(sharedReadiness(failedCheck, false)).toBe(failedCheck)
  })
})
