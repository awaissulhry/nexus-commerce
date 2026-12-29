import { describe, expect, it } from 'vitest'
import { sizeCodeOf } from '../commerce-import/size-lists'
import { sizeRead } from './read'
import { sizeInCsv, sizeListWord, sizeLocaleOf, sizeShown } from './shown'

describe('a size as the shop writes it', () => {
  it('what the import keeps by a safe code is read again as the shop wrote it', () => {
    for (const word of ['39-42', '43-46', 'S/M', 'XL/XXL', '2XL/3XL', 'W32 L34', 'US 44', 'UK 8', 'UK 8-9', '55-56 cm', '38.5-40', '6-8 years', '52', 'XL', '48R', '7.5']) expect(sizeShown(sizeCodeOf(word)!, 'en'), word).toBe(word)
    expect(sizeShown(sizeCodeOf('6-8 anni')!, 'it')).toBe('6-8 anni')
  })
  it('in a sentence, in a list, and only once', () => {
    expect(sizeShown('Socks 39_42 × 3, 43_46 × 2.')).toBe('Socks 39-42 × 3, 43-46 × 2.')
    expect(sizeShown('39_42 43_46 S_M (L_XL)')).toBe('39-42 43-46 S/M (L/XL)')
    expect(sizeShown(sizeShown('39_42 · S_M'))).toBe('39-42 · S/M')
  })
  it('never in a SKU, in the name of a file, in an address, or in a code that is no size', () => {
    for (const text of ['SOCK-BLK-39_42', 'SOCK-39_42-BLK', 'sizes_39_42.pdf', '39_42.pdf', 'files/39_42', 'IN_PROGRESS', 'ONE_SIZE', 'TYPE_1', '2XL_T', 'L_REG', 'A_1', '52_LONG', 'XS_XXL_TALL', 'SIZE_1_2', 'W_38', '2026_12_24', 'EXTRA_7K2P', 'S_MALL', 'a_39_42', 'MTM', '']) expect(sizeShown(text), text).toBe(text)
  })
  it('one word for one size: the list keeps the same word that the pages say', () => {
    const kept = (words: string) => sizeListWord(sizeCodeOf(words)!, words)
    expect(['39-42', '39/42', '39 – 42', 'S/M', 'W32, L34'].map(kept)).toEqual(['39-42', '39-42', '39-42', 'S/M', 'W32 L34'])
    // Its own code needs no word; years are said in the reader's language; no rule knows a long word, so the list keeps it.
    expect(['52', 'XL', '6-8 anni', 'Extra large tall'].map(kept)).toEqual([null, null, null, 'Extra large tall'])
    expect([sizeShown('6_8Y', 'it'), sizeShown('6_8Y', 'en'), sizeShown('6_8Y', 'any')]).toEqual(['6-8 anni', '6-8 years', '6-8 anni/years'])
  })
})

/** Every size an import can make a code of by a rule: there and back, thousands of them. */
describe('there and back', () => {
  const numbers = Array.from({ length: 70 }, (_, index) => String(index + 1))
  const letters = ['3XS', 'XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', '10XL']
  const pairs = (list: readonly string[], sign: string) => list.flatMap((from, at) => list.slice(at + 1).map((to) => `${from}${sign}${to}`))
  const sizes = [
    ...numbers, ...letters, ...pairs(numbers, '-'), ...pairs(letters, '/'),
    ...numbers.slice(25, 50).flatMap((waist) => ['28', '30', '32', '34', '36'].map((leg) => `W${waist} L${leg}`)),
    ...['UK', 'US', 'IT', 'FR', 'DE', 'ES', 'JP', 'AU'].flatMap((country) => numbers.slice(0, 60).map((size) => `${country} ${size}`)),
    ...pairs(numbers.slice(49, 65), '-').map((size) => `${size} cm`), ...pairs(numbers.slice(0, 18), '-').map((size) => `${size} years`),
    ...['36.5-37.5', '38.5', '7.5', '6.5-7'],
  ]
  it('each size is read again as it was written, and typed as it is read it is found', () => {
    const codes = sizes.map((size) => sizeCodeOf(size)!)
    const wrong = sizes.filter((size, index) => sizeShown(codes[index]!, 'en') !== size || sizeRead(size, codes) !== codes[index])
    expect([sizes.length > 3000, new Set(codes).size === sizes.length, wrong]).toEqual([true, true, []])
  }, 60_000)
})

it('a paper in another language of the union says the years in it; one that nobody knows says both', () => {
  expect(['de', 'fr', 'es', 'it', 'pl', 'toString'].map((language) => sizeShown('6_8Y', sizeLocaleOf(language)))).toEqual(['6-8 Jahre', '6-8 ans', '6-8 años', '6-8 anni', '6-8 anni/years', '6-8 anni/years'])
  expect(['6-8 Jahre', '6-8 ans', '6-8 años'].map((words) => sizeCodeOf(words))).toEqual(['6_8Y', '6_8Y', '6_8Y'])
})

it('alone in a cell of a CSV no spreadsheet makes a date of it, and it is read again as the same size', () => {
  const kept = ['6_8', '10_12', '39_42', '36', 'S_M', '6_8Y', '38.5_40', 'W32_L34']
  const written = kept.map((code) => sizeInCsv(sizeShown(code, 'en')))
  expect(written).toEqual(['6–8', '10–12', '39–42', '36', 'S/M', '6-8 years', '38.5-40', 'W32 L34'])
  expect(written.map((words) => [sizeRead(words, kept), sizeCodeOf(words)])).toEqual(kept.map((code) => [code, code]))
})

