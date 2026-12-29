import { describe, expect, it } from 'vitest'
import { sizeOnLine } from '../../sales/other-products/rules'
import { sizeKept, sizeRead, sizeSought, skusMeant } from './read'
import { sizeShown } from './shown'

const CODES = ['39_42', '43_46', 'S', 'S_M', 'XL', 'W32_L34', '6_8Y', '52', '7.5']

describe('the size somebody means', () => {
  it('what a page shows can be typed again', () => {
    for (const code of CODES) expect(sizeRead(sizeShown(code), CODES), code).toBe(code)
    for (const language of ['it', 'en', 'any'] as const) expect(sizeRead(sizeShown('6_8Y', language), CODES)).toBe('6_8Y')
  })
  it('any sign between the two ends, small letters, blanks', () => {
    for (const typed of ['39-42', '39 - 42', '39–42', '39/42', '39_42', ' 39-42 ']) expect(sizeRead(typed, CODES), typed).toBe('39_42')
    expect([sizeRead('s/m', CODES), sizeRead('xl', CODES), sizeRead('w32 l34', CODES), sizeRead('7,5', CODES)]).toEqual(['S_M', 'XL', 'W32_L34', '7.5'])
  })
  it('no size of the list: none, never the nearest', () => {
    for (const typed of ['', '39', '42', '39-43', 'M', 'L', 'XXL', '39-42-45', 'some words']) expect(sizeRead(typed, CODES), typed).toBeNull()
  })
})

describe('a size typed in an order row', () => {
  const facts = { range: ['39_42', '43_46'], scale: ['39_42', '43_46', '47_50'], baseSize: '43_46' }
  const letters = { range: ['S', 'M', 'S_M', 'L_XL'], scale: ['S', 'M', 'S_M', 'L_XL'], baseSize: 'M' }
  it('is made in the size the shop means, never in the base size and never in half of a pair', () => {
    expect(sizeOnLine('39-42', facts)).toEqual({ size: '39_42', words: null })
    expect(sizeOnLine('39-42 long', facts)).toEqual({ size: '39_42', words: '39-42 long' })
    expect(sizeOnLine('47–50', facts)).toEqual({ size: '47_50', words: null })
    expect(sizeOnLine('S/M', letters)).toEqual({ size: 'S_M', words: null })
    expect(sizeOnLine('S/M slim', letters)).toEqual({ size: 'S_M', words: 'S/M slim' })
  })
  it('what is no size of the product stays a guess that is said', () => {
    expect(sizeOnLine('51-54', facts)).toMatchObject({ size: '43_46', words: '51-54', guessed: 'BASE' })
  })
})

it('without the list at hand: the code the list would keep; what is no pair stays as typed', () => {
  expect(['39-42', 'S/M', 'W32 L34', '85 cm', ' 52 ', '39_42', '5 2', 'MTM'].map(sizeKept)).toEqual(['39_42', 'S_M', 'W32_L34', '85CM', '52', '39_42', '5 2', 'MTM'])
})

it('a scan and a search find a size by both words', () => {
  expect(skusMeant('SOCK-BLK-39-42')).toEqual(['SOCK-BLK-39_42'])
  expect(skusMeant('TEE-RED-S/M')).toEqual(['TEE-RED-S_M'])
  expect(skusMeant('PNT-BLK-W32 L34')).toEqual(['PNT-BLK-W32_L34'])
  expect(skusMeant('CAP-BLK-55-56 cm')).toEqual(['CAP-BLK-55_56CM'])
  expect(skusMeant('JKT-100-BLK-52')).toEqual([])
  expect([sizeSought('39-42'), sizeSought('52'), sizeSought('6-8 anni').includes('6_8Y'), sizeSought('SOCK-BLK-39-42').includes('SOCK-BLK-39_42')]).toEqual([['39-42', '39_42'], ['52'], true, true])
})

describe('words that are not plainly one size are nobody\'s guess', () => {
  const RANGE = ['S', 'M', 'L', 'XL', '39', '42', '44', '48', '39_42', 'S_M', '5_2', '48L', '52_54', 'W32_L34']
  it.each(['XL+', 'M?', '44 *', '> 44', '39, 42', '39 + 42', '39; 42', 'S, M', 'S + M', '48, L', 'XL +', '39 42', 'S M', '39-42-44', 'M (L)', '5, 2', '~44', 'XL!'])('%s', (words) => {
    expect([sizeRead(words, RANGE), sizeKept(words)]).toEqual([null, words])
  })
  it('a blank is a pair only where neither end is a size of the list', () => {
    expect([sizeRead('39 42', ['39_42', '43_46']), sizeRead('39 42', ['39_42', '39']), sizeKept('39 42'), sizeKept('5 2')]).toEqual(['39_42', null, '39 42', '5 2'])
  })
  it('one size stays one, however it is written', () => {
    expect(['39-42', '39 – 42', '39/42', '39_42', 's/m', 'w32 l34', 'W32/L34'].map((words) => sizeRead(words, RANGE))).toEqual(['39_42', '39_42', '39_42', '39_42', 'S_M', 'W32_L34', 'W32_L34'])
    expect(['39-42', 'S/M', 'W32 L34', '6-8 anni', '55-56 cm', 'US 8', '38,5-40'].map(sizeKept)).toEqual(['39_42', 'S_M', 'W32_L34', '6_8Y', '55_56CM', 'US_8', '38.5_40'])
    expect([sizeRead('38,5', ['38', '38.5', '38_5']), sizeRead('xl', RANGE)]).toEqual(['38.5', 'XL'])
  })
})
