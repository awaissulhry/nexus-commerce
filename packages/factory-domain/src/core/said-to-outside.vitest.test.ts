import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SAID_WITH_TU, saidToOutside } from './said-to-outside'

/** Verbs and words with which one person is called by name. */
const TU = /(?<![\p{L}])(riprova|ricarica|ricaricala|controlla|scegli|scegline|scrivi|manda|mandalo|finisci|ricomincia|aspetta|(?<!si )disegna|togline|salvalo|accedi|guarda|puoi|hai|rifai|tuo|tua|tuoi|tue|ti)(?![\p{L}])/iu

const API = join(import.meta.dirname, '../../../../apps/factory-api/src')
const HERE = join(import.meta.dirname, '..')
const WEB = join(import.meta.dirname, '../../../../apps/factory-web/src/lib/api')
const code = (root: string): string[] =>
  readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.endsWith('said-to-outside.ts') && !file.includes('generated'))
    .map((file) => readFileSync(join(root, file), 'utf8'))

describe('what an outsider hears where our own people hear "tu"', () => {
  it('every one of them says "tu", and its other form does not', () => {
    for (const tu of SAID_WITH_TU) {
      expect(tu, tu).toMatch(TU)
      expect(saidToOutside(tu), tu).not.toMatch(TU)
      expect(saidToOutside(tu), tu).not.toBe(tu)
    }
  })

  it('every one of them is still said somewhere: a sentence that changed takes its other form along', () => {
    const all = [...code(API), ...code(HERE), ...code(WEB)].join('\n')
    expect(SAID_WITH_TU.filter((tu) => !all.includes(tu))).toEqual([])
  })

  it('a sentence with something of the moment inside', () => {
    expect(saidToOutside('Questi dati sono cambiati dopo che li hai letti (versione 2); ora sono alla versione 3. Ricarica la pagina e rifai la modifica.')).toBe('Questi dati sono cambiati dopo che li avete letti (versione 2); ora sono alla versione 3. Ricaricate la pagina e rifate la modifica.')
    expect(saidToOutside('Il pezzo 2, 3 di 5 non è ancora arrivato: mandalo, poi finisci.')).toBe('Il pezzo 2, 3 di 5 non è ancora arrivato: mandatelo, poi finite.')
    expect(saidToOutside('status: scegli un valore dall’elenco.')).toBe('status: scegliete un valore dall’elenco.')
    expect(saidToOutside('Il file CSV non va bene vicino alla riga 4: controlla le virgolette ("…") e salvalo di nuovo.')).toBe('Il file CSV non va bene vicino alla riga 4: controllate le virgolette ("…") e salvatelo di nuovo.')
    expect(saidToOutside('Il foglio è più grande di 10 MiB: dividilo in fogli più piccoli.')).toBe('Il foglio è più grande di 10 MiB: dividetelo in fogli più piccoli.')
    expect(saidToOutside('Il foglio ha 900 righe di dati; questa importazione ne prende al massimo 500. Dividilo in fogli più piccoli.')).toBe('Il foglio ha 900 righe di dati; questa importazione ne prende al massimo 500. Dividetelo in fogli più piccoli.')
  })

  it('leaves every other sentence as it is', () => {
    expect(saidToOutside('Il file non si trova.')).toBe('Il file non si trova.')
    expect(saidToOutside('Scegliete almeno un pezzo.')).toBe('Scegliete almeno un pezzo.')
  })
})
