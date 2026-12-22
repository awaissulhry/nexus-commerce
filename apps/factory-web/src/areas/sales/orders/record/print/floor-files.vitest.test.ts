import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../../../../../lib/record-thread/parts/testing'
import { designScreen } from './fixtures'
import type { PrintPreview } from './api'
import { PrintStartReady } from './view/PrintStartView'

/** Before the press the office reads, piece by piece, which file the floor will be able to open. Made-up data (./fixtures.ts). */

const { model } = designScreen.cases.find((item) => item.model.pieces.length > 1 && item.model.preview !== null)!
const body = (floorFiles: PrintPreview['floorFiles'], locale: 'en' | 'it' = 'en') => render(createElement(PrintStartReady, { preview: { ...model.preview!, floorFiles }, model }), locale)

describe('the files the floor gets', () => {
  it('names the file each piece gives to the floor, and one that stays because it shows prices', () => {
    const html = body(model.preview!.floorFiles)
    expect(html).toContain('The floor gets race-suit.pdf.')
    expect(html).toContain('gloves with prices.png stays in the office: it shows prices.')
    expect(body(model.preview!.floorFiles, 'it')).toContain('Il reparto riceve race-suit.pdf.')
  })

  it('no design: says that the floor sees the product; a name this person may not read is not made up', () => {
    expect(body([])).toContain('The floor sees the picture of the product: this piece has no design.')
    expect(body([{ fileId: 'f', name: null, of: 'ORDER', lineIds: ['line-1'], stays: null }])).toContain('The floor gets the picture of the order: the design.')
  })
})
