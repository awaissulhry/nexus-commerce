import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { unitNamedIn } from '../../areas/people/structure/model'
import { backPlaceOf } from './back'

/**
 * owr-b-56 (FINISH row 1; P nav.js:3-6 + ui.js:306-311; the Owner's round 15: "go back from anywhere") — Back goes to the page the
 * person came from on the product, the customer / supplier, the unit and the person too (until now only the order, the new-order
 * draft and the shipment did). A unit and a person are a QUERY on the structure page: `here` names them with that query.
 */
const A = '/w/A'
const STRUCTURE = `${A}/people/structure`

describe('owr-b-56: a record named by a query on a shared page', () => {
  it('a person: another tab of the same person is no step; the unit the person was opened from is', () => {
    const here = `${STRUCTURE}?person=p1`
    expect(backPlaceOf([`${STRUCTURE}?person=p1&tab=job`, `${STRUCTURE}?unit=u1&tab=people`, `${A}/home/today`], { prefix: A, here })).toEqual({ href: `${STRUCTURE}?unit=u1&tab=people`, kind: 'page' })
    expect(backPlaceOf([`${STRUCTURE}?person=p2`], { prefix: A, here })).toEqual({ href: `${STRUCTURE}?person=p2`, kind: 'page' })
    expect(backPlaceOf([`${STRUCTURE}?person=p1&tab=history`], { prefix: A, here })).toBeNull()
  })

  it('a unit: its own tabs are no step; Today before it is', () => {
    const here = `${STRUCTURE}?unit=u1`
    expect(backPlaceOf([`${STRUCTURE}?unit=u1&tab=people`, `${A}/home/today`], { prefix: A, here })).toEqual({ href: `${A}/home/today`, kind: 'today' })
  })

  it('a record with a path of its own is as before: a change of tab is no step', () => {
    const here = `${A}/products/styles/s1`
    expect(backPlaceOf([`${A}/products/styles/s1?tab=bom`, `${A}/sales/orders/o1?tab=lines`], { prefix: A, here })).toEqual({ href: `${A}/sales/orders/o1?tab=lines`, kind: 'order' })
    expect(backPlaceOf([`${A}/products/styles/s1?tab=bom`, '/p/party/orders'], { prefix: A, here })).toBeNull()
  })

  it('the person and the unit name a unit of their own line ("‹ Sewing line 1"); any other place keeps its word', () => {
    const line = [{ id: 'u1', name: 'Sewing line 1' }, { id: 'u0', name: 'Plant A1' }]
    expect(unitNamedIn(`${STRUCTURE}?unit=u0&tab=people`, line)).toBe('Plant A1')
    expect(unitNamedIn(`${STRUCTURE}?unit=u9`, line)).toBeNull()
    expect(unitNamedIn(`${A}/home/today`, line)).toBeNull()
  })
})

describe('owr-b-56: the four pages draw the shared Back (pins)', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  it('product, customer / supplier, unit and person', () => {
    expect(read('../../areas/products/styles/record/view/StyleRecordView.tsx')).toContain("back: <RecordBackLink prefix={model.prefix} here={recordHref} fallback={{ href: `${model.prefix}/products/styles`, word: t('record.back') }} />")
    expect(read('../../areas/parties/_shared/view/PartyRecordView.tsx')).toContain('const backLink = <RecordBackLink prefix={model.prefix} here={recordHref(model.prefix, config, party.id)}')
    const unit = read('../../areas/people/structure/view/UnitProfileView.tsx')
    expect(unit).toContain('here={structureHref(model.path, { unit: unit?.id ?? null })}')
    expect(unit).toContain('nameOf={(place) => unitNamedIn(place.href, model.chain)}')
    const person = read('../../areas/people/structure/view/PersonProfileView.tsx')
    expect(person).toContain('here={structureHref(model.path, { person: row?.employeeId ?? null })}')
    expect(person).toContain('nameOf={(place) => unitNamedIn(place.href, model.line)}')
  })

  it('ONE copy of Back\'s words: the order band re-exports the shared hook', () => {
    expect(read('../../areas/sales/orders/record/band/view/BandParts.tsx')).toContain("export { useBackWords } from '../../../../../../lib/record-frame/back-words'")
    expect(read('./back-words.ts')).toContain('words(`backTo.${place.kind}`)')
  })
})
