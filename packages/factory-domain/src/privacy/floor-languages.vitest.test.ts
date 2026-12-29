import { describe, expect, it } from 'vitest'
import { languageOfWorker, mainFloorLanguage, planFloorLanguages } from './floor-languages'

const facts = { current: ['it', 'en'], noticeLanguages: ['it', 'en', 'ro'], workersByLanguage: { it: 4, en: 1 } }

describe('floor languages (PLT-128)', () => {
  it('adds a language the worker notice in force has', () => {
    const plan = planFloorLanguages(['it', 'en', 'RO '], facts)
    expect(plan).toMatchObject({ locales: ['it', 'en', 'ro'], added: ['ro'], removed: [], problems: [] })
  })

  it('refuses a language the notice lacks, or any language while no notice is in force', () => {
    expect(planFloorLanguages(['it', 'en', 'ur'], facts).problems).toEqual([{ path: 'body/locales/2', message: expect.stringMatching(/worker notice in force has no ur text or PDF/), words: { en: 'The worker notice in force has no ur text or PDF: add it to the notice (Admin › Privacy), then add the language.', it: 'L’informativa ai lavoratori in vigore non ha un testo o un PDF in ur: aggiungilo (Sistema › Privacy e informative), poi aggiungi la lingua.' } }])
    expect(planFloorLanguages(['it', 'en', 'ro'], { ...facts, noticeLanguages: null }).problems).toEqual([{ path: 'body/locales/2', message: expect.stringMatching(/No worker notice is in force/), words: { en: 'No worker notice is in force for this company: publish it in ro first (Admin › Privacy), then add the language.', it: 'Questa società non ha un’informativa ai lavoratori in vigore: prima pubblicala in ro (Sistema › Privacy e informative), poi aggiungi la lingua.' } }])
  })

  it('refuses to remove a language active workers read, and keeps at least one, each once, as ISO codes', () => {
    expect(planFloorLanguages(['it'], facts).problems).toEqual([{ path: 'remove/en', message: expect.stringMatching(/^1 active worker of the site reads en/), words: { en: '1 active worker of the site reads en: give them another language first (Admin › Users › Floor workers).', it: 'Un lavoratore attivo dello stabilimento legge en: prima dagli un’altra lingua (Sistema › Utenti › Operatori di reparto).' } }])
    expect(planFloorLanguages(['it'], { ...facts, workersByLanguage: { it: 4 } }).problems).toEqual([])
    expect(planFloorLanguages([], facts).problems.map((issue) => issue.path)).toContain('body/locales')
    expect(planFloorLanguages(['it', 'it', 'english'], facts).problems.map((issue) => issue.path)).toEqual(['body/locales/1', 'body/locales/2', 'remove/en'])
  })
})

describe('a language that comes on by itself', () => {
  it('comes on with the worker when the letter in force has it, else waits for a letter that does', () => {
    const letter = { current: ['it', 'en'], noticeLanguages: ['it', 'en', 'ur', 'ro'] }
    expect(languageOfWorker('ur', letter)).toBe('ON')
    expect(languageOfWorker('en', letter)).toBe('THERE')
    expect(languageOfWorker('ur', { ...letter, noticeLanguages: ['it', 'en'] })).toBe('WAITS')
    expect(languageOfWorker('ur', { ...letter, noticeLanguages: null })).toBe('WAITS')
    // The floor screens have no words of it: nothing is switched on that would show another language.
    expect(languageOfWorker('ro', letter)).toBe('NO_WORDS')
  })

  it('a shared screen speaks what most people of the site read; with nobody yet, the business’s language', () => {
    expect(mainFloorLanguage({ current: ['it', 'en', 'ur'], workersByLanguage: { ur: 6, it: 1 } }, 'en')).toBe('ur')
    // Most read a language the tablets do not offer (no letter in it yet): the most read of those they do.
    expect(mainFloorLanguage({ current: ['it', 'en'], workersByLanguage: { ur: 6, en: 1 } }, 'it')).toBe('en')
    expect(mainFloorLanguage({ current: ['it', 'en'], workersByLanguage: { ur: 6 } }, 'en')).toBe('en')
    expect(mainFloorLanguage({ current: ['it', 'en'], workersByLanguage: {} }, 'en-GB')).toBe('en')
    expect(mainFloorLanguage({ current: ['ur', 'en'], workersByLanguage: {} }, 'it')).toBe('ur')
    expect(mainFloorLanguage({ current: ['it', 'en'], workersByLanguage: { it: 2, en: 2 } }, 'en')).toBe('it')
  })
})
