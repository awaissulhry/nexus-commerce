import { describe, expect, it } from 'vitest'
import { CATALOGUE, messagesFor, URDU } from '../../../lib/i18n/messages'
import { FLOOR_NAMESPACES } from '../routes'

/**
 * owr-a-ur10 (the floor in Urdu, PR 10 of 10; lead 43: safety words a worker must read): Safety data sheets is a floor catalogue now,
 * so it may hold Urdu (check-i18n allows `ur` for FLOOR_NAMESPACES alone) and the floor app loads it with the others. SdsView still
 * brings its own catalogues (WithMessages: owr-a-gh12 reads them in Urdu on the floor in Urdu). Still English under Urdu, from the
 * office's `plant-chemicals` (no Urdu file): the signal word (Danger / Warning), the pictograms' names, the units, the sheet's
 * language name; the H and P statements show as codes only, and the PPE is the office's own text.
 */

describe('owr-a-ur10 — Safety data sheets in Urdu', () => {
  it('is a floor catalogue', () => {
    expect(FLOOR_NAMESPACES).toContain('floor-sds')
  })

  it('has every English key in Urdu, and the safety lines read Urdu', () => {
    const urdu = URDU['floor-sds']!
    expect(Object.keys(urdu).sort()).toEqual(Object.keys(CATALOGUE.en['floor-sds']!).sort())
    const words = messagesFor('ur', FLOOR_NAMESPACES)['floor-sds']!
    for (const key of ['noSheet', 'nothingKeptText', 'noCabinetText', 'ppe', 'allTitle']) {
      expect(words[key], key).toBe(urdu[key])
      expect(words[key], key).not.toBe(CATALOGUE.en['floor-sds']![key])
      expect(words[key], key).toMatch(/[\u0600-\u06FF]/)
    }
  })
})
