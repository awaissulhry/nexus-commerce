import { describe, expect, it } from 'vitest'
import { recutsOfMaterial } from './reconcile'

/**
 * owr-s5-gh-server-rest (glitch hunt S5-14, P2): a recut counted on EVERY cut order of its cell, so a lining recut showed as recut
 * on the shell's reconciliation too (and was frozen there). Now it counts only on its material's cut order. Made-up ids.
 */

const SHELL = 'item-shell'
const LINING = 'item-lining'
const parts = new Map([['cell-50', new Map([['Front', [SHELL]], ['Front lining', [LINING]], ['Pocket', [SHELL, LINING]]])]])

describe('owr-s5-gh-server-rest (S5-14) — a recut counts on its own material only', () => {
  it('a lot names the material; end bits use the part; whole garments and an unknown part count everywhere', () => {
    const recuts = [
      { workOrderSizeId: 'cell-50', quantity: 2, part: 'Front lining', lotItemId: LINING },
      { workOrderSizeId: 'cell-50', quantity: 3, part: 'Front lining', lotItemId: null },
      { workOrderSizeId: 'cell-50', quantity: 5, part: 'Front', lotItemId: null },
      { workOrderSizeId: 'cell-50', quantity: 7, part: 'Pocket', lotItemId: null },
      { workOrderSizeId: 'cell-50', quantity: 11, part: null, lotItemId: null },
      { workOrderSizeId: 'cell-50', quantity: 13, part: 'Collar (gone from the pattern)', lotItemId: null },
      { workOrderSizeId: null, quantity: 17, part: null, lotItemId: null },
    ]
    expect(recutsOfMaterial(SHELL, recuts, parts)).toEqual(new Map([['cell-50', 5 + 7 + 11 + 13]]))
    expect(recutsOfMaterial(LINING, recuts, parts)).toEqual(new Map([['cell-50', 2 + 3 + 7 + 11 + 13]]))
    expect(recutsOfMaterial('item-other', [{ workOrderSizeId: 'cell-52', quantity: 1, part: 'Front', lotItemId: SHELL }], parts)).toEqual(new Map())
  })
})
