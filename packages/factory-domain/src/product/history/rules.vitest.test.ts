import { describe, expect, it } from 'vitest'
import { askLinesOf, costLinesOf, HISTORY_SHOWN, isCostRow, isPriceRow, newestFirst, oneRowPerChange, productLinesOf, releaseLinesOf, sourceOf, type HistoryRow } from './rules'
import { CE_CHECKED_ACTION } from '../bom/contracts' // owr-s5-f5 (row 8)

/**
 * owr-s4-14b item 14 (SP-22 / SP-23; design prototype prod.js:114-131): the product's "What changed", pure — one line per change,
 * newest first; who through ONE allow-list; never a price; a cost only as the owner's own line. Every name is made up. Written, not
 * run (Owner rule: checks at the end).
 */

const row = (over: Partial<HistoryRow> & Pick<HistoryRow, 'action'>): HistoryRow => ({ recordType: 'Style', recordId: 'style-1', at: '2026-10-17T08:00:00.000Z', by: 'Olivia Owner', audience: 'OFFICE', actorId: 'u-1', after: null, ...over })
const noRevision = () => null

describe('productLinesOf — the design\'s lines (prod.js:117 PH_F, :171-182 plog)', () => {
  it('a style update names the fields the design names: name, CE class, how it is sized, sizes; the rest is "Product changed"', () => {
    const lines = productLinesOf(
      row({ action: 'product.styles.update', before: { name: 'Rain jacket', ppeClass: 'A', mtmAllowed: false, sizes: ['50', '52'], season: 'FW26' }, after: { name: 'Rain over-jacket', ppeClass: 'AA', mtmAllowed: true, sizes: ['50', '52', '54'], season: 'FW27' } }),
      noRevision,
    )
    expect(lines.map((line) => [line.code, line.from, line.to])).toEqual([
      ['NAME', 'Rain jacket', 'Rain over-jacket'],
      ['CE_CLASS', 'A', 'AA'],
      ['SIZED', 'IN_SIZES', 'MADE_TO_MEASURE'],
      ['SIZES', '50 · 52', '50 · 52 · 54'],
      ['PRODUCT_CHANGED', null, null],
    ])
  })

  it('revisions say their number; a material line, the route, protectors, leathers, pins and logos have their own code', () => {
    const revisionOf = (id: string) => (id === 'rev-2' ? 2 : null)
    expect(productLinesOf(row({ action: 'product.styles.createRevision', recordType: 'StyleRevision', recordId: 'rev-2' }), revisionOf)[0]).toMatchObject({ code: 'REVISION_STARTED', subject: '2' })
    expect(productLinesOf(row({ action: 'product.bom.release', recordType: 'StyleRevision', recordId: 'rev-2' }), revisionOf)[0]).toMatchObject({ code: 'REVISION_RELEASED', subject: '2' })
    expect(productLinesOf(row({ action: 'product.bom.updateLine', recordType: 'BomLine' }), noRevision)[0]!.code).toBe('MATERIALS')
    expect(productLinesOf(row({ action: 'product.leathers.set' }), noRevision)[0]!.code).toBe('LEATHERS')
    expect(productLinesOf(row({ action: 'product.routing.setStepMinutes', recordType: 'RoutingOperation' }), noRevision)[0]!.code).toBe('ROUTE')
    expect(productLinesOf(row({ action: 'product.protectors.update', recordType: 'ProtectorPlacement' }), noRevision)[0]!.code).toBe('PROTECTORS')
    expect(productLinesOf(row({ action: 'product.pictures.update', recordType: 'StyleImage', after: { pins: { added: [3], moved: [2] } } }), noRevision)[0]).toMatchObject({ code: 'PINS', subject: '2, 3' })
    expect(productLinesOf(row({ action: 'product.artwork.change', recordType: 'StyleArtwork', after: { letter: 'B' } }), noRevision)[0]).toMatchObject({ code: 'LOGO_CHANGED', subject: 'B' })
  })

  it('owr-s5-f5 (row 8; mat.js:75): "It is checked" is ONE line "CE certificate · Check again → Checked", never "Material list changed"', () => {
    const lines = productLinesOf(row({ action: CE_CHECKED_ACTION, recordType: 'StyleRevision', recordId: 'rev-2', before: { ce: 'CHECK_AGAIN' }, after: { ce: 'CHECKED', marks: ['out:00000000-0000-4000-8000-000000000001'] } }), () => 2)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ code: 'CE_CHECKED', from: 'CHECK_AGAIN', to: 'CHECKED', subject: null, source: 'OFFICE', by: 'Olivia Owner' })
    // the material list's own writes keep their code
    expect(productLinesOf(row({ action: 'product.bom.removeLine', recordType: 'BomLine' }), noRevision)[0]!.code).toBe('MATERIALS')
  })

  it('never a price line, for anybody (the size surcharges, sales, a price list); a cost is not a product line', () => {
    const surcharges = row({ action: 'styles.setSizeSurcharges', before: { surcharges: { $money: 'price', value: [] } }, after: { surcharges: { $money: 'price', value: [] } } })
    expect(isPriceRow(surcharges)).toBe(true)
    expect(productLinesOf(surcharges, noRevision)).toEqual([])
    expect(productLinesOf(row({ action: 'product.options.setPrice' }), noRevision)).toEqual([])
    expect(productLinesOf(row({ action: 'costing.keepCost', after: { mode: 'KEPT', sheetVersion: 2 } }), noRevision)).toEqual([])
  })
})

describe('who — ONE allow-list (owr-common § 5)', () => {
  it('an office person by name; the floor, the customer and a job without a person', () => {
    expect(sourceOf('OFFICE')).toBe('OFFICE')
    expect(sourceOf('FLOOR')).toBe('FLOOR')
    expect(sourceOf('PARTNER')).toBe('CUSTOMER')
    expect(sourceOf('LINK')).toBe('CUSTOMER')
    expect(sourceOf('SYSTEM')).toBe('SYSTEM')
    const floor = productLinesOf(row({ action: 'product.styles.update', audience: 'FLOOR', by: 'Somebody', after: { name: 'X' }, before: { name: 'Y' } }), noRevision)[0]!
    expect(floor).toMatchObject({ source: 'FLOOR', by: null })
    const portal = productLinesOf(row({ action: 'product.styles.create', audience: 'PARTNER', by: 'Bea Buyer' }), noRevision)[0]!
    expect(portal).toMatchObject({ source: 'CUSTOMER', by: null })
  })
})

describe('one line per change, newest first', () => {
  it('a new revision writes the revision\'s row and the style\'s: ONE line, the revision\'s', () => {
    const at = '2026-11-24T09:00:00.000Z'
    const rows = oneRowPerChange([row({ action: 'product.styles.createRevision', at, recordType: 'Style', after: { revision: { revision: 2 } } }), row({ action: 'product.styles.createRevision', at, recordType: 'StyleRevision', recordId: 'rev-2' })])
    expect(rows).toHaveLength(1)
    expect(rows[0]!.recordType).toBe('StyleRevision')
  })

  it('newest first (prod.js:124), the same moment in the order read; the design shows 12 (prod.js:130)', () => {
    const lines = newestFirst([{ at: '2026-10-01T00:00:00.000Z', n: 1 }, { at: '2026-11-26T08:00:00.000Z', n: 2 }, { at: '2026-11-26T08:00:00.000Z', n: 3 }])
    expect(lines.map((line) => line.n)).toEqual([2, 3, 1])
    expect(HISTORY_SHOWN).toBe(12)
  })
})

describe('asks and costs', () => {
  it('an ask: asked with its words, done (ACCEPTED or DONE) "→ Done", rejected', () => {
    const titleOf = () => 'A wider collar'
    expect(askLinesOf(row({ action: 'product.changes.raiseRequest', recordType: 'ChangeRequest', recordId: 'cr-1' }), titleOf)[0]).toMatchObject({ code: 'CHANGE_ASKED', to: 'A wider collar' })
    expect(askLinesOf(row({ action: 'product.changes.moveRequest', recordType: 'ChangeRequest', recordId: 'cr-1', after: { status: 'ACCEPTED' } }), titleOf)[0]).toMatchObject({ code: 'CHANGE_DONE', from: 'A wider collar' })
    expect(askLinesOf(row({ action: 'product.changes.moveRequest', recordType: 'ChangeRequest', recordId: 'cr-1', after: { status: 'IN_REVIEW' } }), titleOf)).toEqual([])
  })

  it('the owner\'s cost lines: a kept standard cost, a cost sheet version, an other cost with its amounts', () => {
    expect(isCostRow(row({ action: 'costing.keepCost' }))).toBe(true)
    expect(costLinesOf(row({ action: 'costing.keepCost', after: { mode: 'KEPT', sheetVersion: 2 } }), () => null)[0]).toMatchObject({ code: 'STANDARD_COST_KEPT', subject: '2' })
    expect(costLinesOf(row({ action: 'costing.approveCostSheetVersion', recordType: 'CostSheet', recordId: 'cs-1' }), () => 3)[0]).toMatchObject({ code: 'COST_SHEET_APPROVED', subject: '3' })
    expect(
      costLinesOf(row({ action: 'costing.changeOtherCost', recordType: 'StyleOtherCost', before: { name: "Agent's commission", amount: { $money: 'cost', value: '6.5' } }, after: { name: "Agent's commission", amount: { $money: 'cost', value: '7' } } }), () => null)[0],
    ).toMatchObject({ code: 'OTHER_COST', subject: "Agent's commission", from: '6.5', to: '7' })
    expect(costLinesOf(row({ action: 'product.bom.updateLine' }), () => null)).toEqual([])
  })
})

// owr-s4-15b (look round 3 TP-5 a; design prod.js:173 `plog(p, 'Revision', …, 'Rev n released')`, techpack.js:128 part 11 = the same
// history): a revision released is a change — ONE line, from its own row when no audit row of the release names it.
describe('releaseLinesOf (owr-s4-15b)', () => {
  const rev = (revision: number, releasedById: string | null, by: string | null) => ({ revision, releasedAt: `2026-11-1${revision}T10:00:00.000Z`, releasedById, by })
  it('a released revision with no audit line is ONE line REVISION_RELEASED, the office person by name; no person: the system', () => {
    expect(releaseLinesOf([rev(1, 'u1', 'Olivia Owner'), rev(2, null, null)], [])).toEqual([
      { code: 'REVISION_RELEASED', subject: '1', from: null, to: null, at: '2026-11-11T10:00:00.000Z', source: 'OFFICE', by: 'Olivia Owner' },
      { code: 'REVISION_RELEASED', subject: '2', from: null, to: null, at: '2026-11-12T10:00:00.000Z', source: 'SYSTEM', by: null },
    ])
  })
  it('an audit line of the same release: no second line; an unknown office name stays null ("A colleague" on the screen)', () => {
    expect(releaseLinesOf([rev(1, 'u1', 'Olivia Owner')], [{ code: 'REVISION_RELEASED', subject: '1' }])).toEqual([])
    expect(releaseLinesOf([rev(3, 'u9', null)], [{ code: 'REVISION_STARTED', subject: '3' }])[0]).toMatchObject({ subject: '3', source: 'OFFICE', by: null })
  })
})
