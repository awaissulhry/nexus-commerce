import { describe, expect, it } from 'vitest'
import { beyondReleased, SHIP_UNRELEASED, unreleasedCheck } from './shipments'

/* owr-ov-d (BLOCKS D22, D45): the release cap as a check of the override kit. Every name here is made up. */

const cell = { released: 5, reversed: 1, onShipments: 2, label: 'WO-0003 BLK 52' } as const

describe('the release cap of a cell (owr-ov-d D22, D45)', () => {
  it('within the releases: no check, nothing beyond', () => {
    expect(unreleasedCheck({ ...cell, tracking: 'BATCH' }, 2, true)).toBeNull()
    expect(beyondReleased(cell, 2)).toBe(0)
  })

  it("a batch style's garments beyond their releases: a warning for who may ship them unreleased, in today's words", () => {
    expect(unreleasedCheck({ ...cell, tracking: 'BATCH' }, 5, true)).toEqual({
      code: SHIP_UNRELEASED,
      words: 'Only released garments ship: WO-0003 BLK 52 has 4 released (less reversals) and 2 on shipments, so 2 can still ship; 5 asked.', said: { en: 'Only released garments ship: WO-0003 BLK 52 has 4 released (less reversals) and 2 on shipments, so 2 can still ship; 5 asked.', it: 'Partono solo i capi rilasciati dalla Qualità: WO-0003 BLK 52 ne ha 4 rilasciati (meno gli storni) e 2 già in spedizione. Ne possono ancora partire 2, ne chiedi 5.' },
      overridable: true,
    })
    expect(beyondReleased(cell, 5)).toBe(3)
    expect(beyondReleased({ released: 0, reversed: 0, onShipments: 4 }, 3)).toBe(3)
  })

  it('a stop without the right, and always for a serial-tracked style (only RELEASED serials ship)', () => {
    expect(unreleasedCheck({ ...cell, tracking: 'BATCH' }, 5, false)?.overridable).toBe(false)
    expect(unreleasedCheck({ ...cell, tracking: 'SERIAL' }, 5, true)?.overridable).toBe(false)
  })
})
