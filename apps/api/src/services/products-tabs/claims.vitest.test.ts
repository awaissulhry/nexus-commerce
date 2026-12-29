/** 🔴 WHAT THIS GUARDS. An AI text may say only what stands in the product: a claim without a fact is found, one with a fact in another language is not. */
import { describe, expect, it } from 'vitest'
import { claimsIn } from './claims.js'

const FACTS = 'Denim 14 oz. Protezioni removibili. EN 17092-4:2020 A. Taglie 48 50 52. Lavare a 30 gradi. Riflettente'
const ids = (text: string, facts = FACTS, avoid: string[] = []) => claimsIn(text, facts, avoid).map((c) => c.id)

describe('claims without a fact', () => {
  it('🔴 waterproof is not in the facts: it is found, with its English word and the fact it would add', () => {
    expect(claimsIn('WETTER: wasserdicht bei leichtem Regen', FACTS)).toEqual([{ id: 'waterproof', word: 'wasserdicht', english: 'waterproof', fact: 'Impermeabile', why: 'FACT' }])
  })
  it('a fact in Italian backs the German word', () => {
    expect(ids('Wasserdichte Jacke, reflektierende Streifen', 'Impermeabile. Riflettente')).toEqual([])
    expect(ids('Protektoren herausnehmbar')).toEqual([])
  })
  it('🔴 a number, a norm and a class that nobody wrote are found; the ones of the product are not', () => {
    expect(ids('Fester Denim 14 oz, bei 30 °C waschen, EN 17092-4, Klasse A')).toEqual([])
    expect(ids('Denim 16 oz, 98 % Baumwolle, EN 13634, Klasse AAA')).toEqual(['norm', 'number', 'number', 'class'])
    expect(ids('Zwei Taschen, 5 Farben')).toEqual([])
  })
  it('🔴 "the best", a country and a fabric brand need the same words', () => {
    expect(ids('Die beste Jacke, hergestellt in Italien, mit Gore-Tex', 'Impermeabile')).toEqual(['brand-fabric', 'made-in', 'best'])
    expect(ids('Prodotto in Italia', 'Prodotto in Italia')).toEqual([])
  })
  it('a word the brand never uses is named, and cannot become a fact', () => {
    expect(claimsIn('Eine günstige Hose', FACTS, ['günstige'])).toEqual([{ id: 'avoid', word: 'günstige', english: 'a word your brand never uses', fact: null, why: 'BRAND' }])
    expect(ids('Eine günstigere Hose', FACTS, ['günstige'])).toEqual([])
  })
  it('reads through HTML', () => { expect(ids('<p>Winddicht</p>')).toEqual(['windproof']) })
})
