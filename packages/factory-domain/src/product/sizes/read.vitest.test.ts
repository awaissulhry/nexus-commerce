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
  expect(skusMeant('SOCK-BLK-39-42')).toEqual(['SOCK-BLK-39-42', 'SOCK-BLK-39_42'])
  expect(skusMeant('TEE-RED-S/M')).toEqual(['TEE-RED-S/M', 'TEE-RED-S_M'])
  expect(skusMeant('JKT-100-BLK-52')).toEqual(['JKT-100-BLK-52'])
  expect([sizeSought('39-42'), sizeSought('52'), sizeSought('6-8 anni').includes('6_8Y'), sizeSought('SOCK-BLK-39-42').includes('SOCK-BLK-39_42')]).toEqual([['39-42', '39_42'], ['52'], true, true])
})
