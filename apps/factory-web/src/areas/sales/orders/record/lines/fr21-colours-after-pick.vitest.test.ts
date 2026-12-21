import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createRowProducts } from '../../../../../lib/lines-grid/draft/row-product'
import type { RowCells } from '../../../../../lib/lines-grid/model'
import { productLineOf } from '../../../../../lib/lines-grid/order/OrderLinesGrid'
import type { ModelStyle } from '../../../../../lib/order-lines/model'
import type { StyleDetail } from '../../../inquiries/api'
import { STYLE, STYLE_ID } from '../../_demo/fixtures'
import { coloursOf, stylesWithColours } from './office-model'

/**
 * FR-7 (fix round 2026-12-21, R2 #21; read from the code, not reproduced): the office's Colour list after a product is picked in a new row
 * of a confirmed order's Lines tab. The tab passed the page's product list (`reads.products`, use-lines-reads.ts: no colours in it) as the
 * grid's `styles`. While the row's product waits in the grid (its write not answered, or refused), the Colour list reads the product from
 * the row's cells and looks in that list only (row-product.ts `colours`): the container had read the product's colours into `tab.styles`
 * (use-office-lines.ts), but the list never looked there, so it offered nothing. Now the tab passes the list with each product's colours
 * filled from `tab.styles` once read, as the draft page does (OfficeDraftPage: a read colour is written into its `styles`). Every name
 * and number is made up.
 */

const OTHER: ModelStyle = { id: 'style-other', code: 'DEMO-PNT-02', name: 'Pantalone pelle demo', ownLabel: false, sizes: ['46', '48'] }
/** The page's list as use-lines-reads.ts reads it: no colours. */
const LISTED: readonly ModelStyle[] = [{ id: STYLE_ID, code: STYLE.code, name: STYLE.name, ownLabel: false, sizes: STYLE.sizes }, OTHER]
/** A new row whose product was just picked: the grid still holds the pick in the row's cells. */
const NEW_ROW = { product: { id: STYLE_ID, name: STYLE.name, code: STYLE.code, own: null } }
const PICKED: RowCells = { product: { kind: 'pick', value: STYLE_ID, label: STYLE.name } }
const READ_ALL = coloursOf(STYLE).map((colour) => colour.name)

/** The grid's Colour list of that row, with `styles` as the tab hands them and the container's reads so far (`offerOf` not read yet: null). */
function colourList(styles: () => readonly ModelStyle[]) {
  const products = createRowProducts({ styles, read: () => undefined })
  return products.colours(productLineOf(NEW_ROW, null, styles()), PICKED).map((colour) => colour.name)
}

describe('the office’s Colour list after a product is picked (FR-7, R2 #21)', () => {
  it('the fault: the page’s list alone has no colours, so a picked product offered none — even after the container read them', () => {
    expect(colourList(() => LISTED)).toEqual([])
  })

  it('the list as the tab passes it now: the picked product’s colours once its style is read (only its ACTIVE ones, as the Colour list says)', () => {
    const read: Record<string, StyleDetail | null | undefined> = { [STYLE_ID]: STYLE }
    expect(READ_ALL.length).toBeGreaterThan(0)
    expect(colourList(() => stylesWithColours(LISTED, read))).toEqual(READ_ALL)
  })

  it('the list follows the read: nothing before it lands, the colours after (the grid asks the newest list each time)', () => {
    const read: Record<string, StyleDetail | null | undefined> = {}
    const styles = () => stylesWithColours(LISTED, read)
    expect(colourList(styles)).toEqual([])
    read[STYLE_ID] = STYLE
    expect(colourList(styles)).toEqual(READ_ALL)
  })

  it('a product not read yet, or whose read failed, keeps no colours: the grid may still read it, and a colour may be typed in words', () => {
    const none = stylesWithColours(LISTED, {})
    expect(none).toBe(LISTED) // nothing read: the same list (no new columns for nothing)
    const failed = stylesWithColours(LISTED, { [STYLE_ID]: null })
    expect(failed[0]).not.toHaveProperty('colours')
    const products = createRowProducts({ styles: () => failed, read: () => async () => [] })
    expect(products.ready(productLineOf(NEW_ROW, null, failed), PICKED)).not.toBeNull()
  })

  it('only the products read get colours; the others are kept as they are', () => {
    const filled = stylesWithColours(LISTED, { [STYLE_ID]: STYLE })
    expect(filled.find((style) => style.id === STYLE_ID)?.colours?.map((colour) => colour.name)).toEqual(READ_ALL)
    expect(filled.find((style) => style.id === OTHER.id)).toBe(OTHER)
  })

  it('the Lines tab hands the grid that list (one rule: stylesWithColours)', () => {
    const tab = readFileSync(new URL('../view/LinesTab.tsx', import.meta.url), 'utf8')
    expect(tab).toMatch(/stylesWithColours\(reads\.products, tab\?\.styles/)
    expect(tab).toContain('styles={styles}')
    expect(tab).not.toContain('styles={reads.products}')
  })
})
