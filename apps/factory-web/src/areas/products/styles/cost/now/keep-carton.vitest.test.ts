import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { keepCostNowOf } from './model'
import { KeepRow } from './view/KeepRow'

/**
 * owb-pd-f4w (server owb-pd-f4: Keep's optional `piecesPerCarton`; the live cost reuses the newest kept number) — the inline Keep row
 * sends the garments per carton typed under More when there is one, with the cost now the table read with them, so a product with
 * nothing kept becomes known after one Keep; else the server's cost now, nothing sent. Made-up data only.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const words = (locale: (typeof LOCALES)[number]) => CATALOGUE[locale]['products-cost'] ?? {}

describe('the cost now Keep keeps, and the carton it sends', () => {
  const table = { total: '210.40', complete: true, size: '52' }
  it('garments per carton typed and the table complete in the base size: the table\'s total, the number sent', () => {
    expect(keepCostNowOf({ serverCostNow: null, table, baseSize: '52', carton: 10 })).toEqual({ costNow: '210.40', piecesPerCarton: 10 })
  })
  it('nothing typed: the server\'s cost now (with the newest kept number), nothing sent', () => {
    expect(keepCostNowOf({ serverCostNow: '210.40', table, baseSize: '52', carton: null })).toEqual({ costNow: '210.40' })
    expect(keepCostNowOf({ serverCostNow: null, table, baseSize: '52', carton: null })).toEqual({ costNow: null })
  })
  it('typed, but the table is not complete or shows another size than the base one Keep counts: the server\'s, nothing sent', () => {
    expect(keepCostNowOf({ serverCostNow: null, table: { ...table, complete: false, total: null }, baseSize: '52', carton: 10 })).toEqual({ costNow: null })
    expect(keepCostNowOf({ serverCostNow: '199.00', table: { ...table, size: '54' }, baseSize: '52', carton: 10 })).toEqual({ costNow: '199.00' })
    expect(keepCostNowOf({ serverCostNow: null, table: null, baseSize: '52', carton: 10 })).toEqual({ costNow: null })
  })
  it('the page sends it with Keep (read through its source: the page has no browser here)', () => {
    const page = readFileSync(join(HERE, '../page/CostPage.tsx'), 'utf8')
    expect(page).toContain('const carton = sheets.model.steps?.cartonPieces ?? null')
    expect(page).toContain("...(keepNow.piecesPerCarton !== undefined ? { piecesPerCarton: keepNow.piecesPerCarton } : {})")
  })
})

describe('the Keep row says the number goes with it', () => {
  const row = { counts: { key: 'keep.countsRough' }, costNow: '€210.40', same: false, reason: '', alone: true, held: { key: 'keep.held.reason' }, busy: false, problem: null }
  it('with a number typed: "It counts with 10 garments per carton …"; without: not a word of it', () => {
    expect(textOf(render(createElement(KeepRow, { model: { ...row, carton: 10 }, onReason: () => undefined, onKeep: () => undefined })))).toContain('It counts with 10 garments per carton (typed under More): Keep keeps the number with it.')
    expect(textOf(render(createElement(KeepRow, { model: { ...row, carton: null }, onReason: () => undefined, onKeep: () => undefined })))).not.toContain('per carton')
  })
  it('the words in en and it', () => {
    for (const locale of LOCALES) for (const key of ['keep.carton_one', 'keep.carton_other']) expect(key in words(locale), `${locale} ${key}`).toBe(true)
  })
})
