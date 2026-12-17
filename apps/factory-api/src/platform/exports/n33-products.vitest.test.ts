import { describe, expect, it } from 'vitest'
import { projectsExport } from '../../modules/product/projects/export-source'
import { materials } from './sources/materials'
import { colours } from './sources/colours'
import { optionGroups } from './sources/option-groups'
import { operations } from './sources/operations'
import { productChanges } from './sources/product-changes'
import { sampleRounds } from './sources/sample-rounds'
import { gradeRules } from './sources/grade-rules'
import { measurementTemplates } from './sources/measurement-templates'
import { pointsOfMeasure } from './sources/points-of-measure'
import { sizes } from './sources/sizes'

/** N33 — the files of the product lists hold what their screens show: the older terms, the view and the bar's term (`?f=`). */

const of = (source: { query(address: URLSearchParams): unknown }) => (address: string) => source.query(new URLSearchParams(address))
const UNKNOWN = 'one of its filters is not known'

describe('N33 the materials file', () => {
  const query = of(materials)
  it('reads the view, the older kind and the bar; "Not used" is no longer every active material; a wrong term is refused', () => {
    expect(query('')).toMatchObject({ status: 'ACTIVE', f: undefined })
    expect(query('view=unused')).toMatchObject({ status: 'ACTIVE', used: false })
    expect(query('view=trims&kind=THREAD&f=colour:NERO')).toMatchObject({ status: 'ACTIVE', f: 'colour:NERO;kind:THREAD' })
    expect(query('view=trims&kind=LINING')).toMatchObject({ kind: ['TRIM', 'HARDWARE', 'THREAD', 'COMPONENT'], f: undefined })
    expect(query('view=leather&f=status:ARCHIVED')).toMatchObject({ status: 'ALL', kind: ['LEATHER'], f: 'status:ARCHIVED' })
    expect(query('view=archived')).toMatchObject({ status: 'ALL', f: 'status:ARCHIVED' })
    expect(() => query('f=cost:1')).toThrow(UNKNOWN)
  })
})

describe('N33 the samples file', () => {
  const query = of(sampleRounds)
  const [style, party, revision] = ['a1', 'b1', 'c1'].map((end) => `01980000-0000-7000-8000-0000000000${end}`)
  it('reads the tile, the older terms and the bar as one; a wrong term is refused', () => {
    expect(query(`tile=LATE&kind=FIT&party=${party}&style=${style}&revision=${revision}`)).toEqual({ tile: 'LATE', revisionId: revision, f: `kind:FIT;product:${style};customer:${party}` })
    expect(query(`internal=1&party=${party}&f=owner:me`)).toEqual({ f: 'owner:me;internal:yes' })
    expect(() => query('f=colour:NERO')).toThrow(UNKNOWN)
  })
})

describe('N33 the changes file', () => {
  const query = of(productChanges)
  const style = '01980000-0000-7000-8000-0000000000a1'
  it('reads the page’s tile (it read only the older `rows`), the older terms and the bar; a wrong term is refused', () => {
    expect(query(`tile=TO_TRIAGE&kind=order&style=${style}&q=collar`)).toEqual({ rows: 'TO_TRIAGE', q: 'collar', f: `kind:order;product:${style}` })
    expect(query('rows=REJECTED')).toEqual({ rows: 'REJECTED', f: undefined })
    expect(query('f=kind:request,smv;status:WAITING')).toEqual({ rows: 'ALL', f: 'kind:request,smv;status:WAITING' })
    expect(() => query('f=colour:NERO')).toThrow(UNKNOWN)
  })
})

describe('N33 the projects file', () => {
  const query = of(projectsExport)
  const [party, lead] = ['b1', 'd1'].map((end) => `01980000-0000-7000-8000-0000000000${end}`)
  it('My projects without a term is my projects, every view as the page writes it (it held every project), and the bar', () => {
    expect(query('')).toEqual({ view: 'MINE', f: undefined })
    expect(query('view=active')).toMatchObject({ view: 'ACTIVE' })
    expect(query('view=party')).toMatchObject({ view: 'ACTIVE', sort: 'PARTY' })
    expect(query('view=ON_HOLD')).toMatchObject({ view: 'ON_HOLD' })
    expect(query(`view=all&office=1&lead=${lead}&target=OVERDUE&q=line`)).toEqual({ view: 'ALL', q: 'line', f: `internal:yes;lead:${lead};due:late` })
    expect(query(`party=${party}&season=FW27&f=linked:Quote`)).toEqual({ view: 'MINE', f: `linked:Quote;customer:${party};season:FW27` })
    expect(() => query('f=colour:NERO')).toThrow(UNKNOWN)
  })
})

describe('N33 the operations file', () => {
  const query = of(operations)
  it('reads the view, the older department and the bar; a wrong term is refused', () => {
    expect(query('view=unused&kind=SEWING')).toEqual({ status: 'ACTIVE', usage: 'UNUSED', kind: undefined, q: undefined, f: 'department:SEWING' })
    expect(query('f=status:ARCHIVED;minutes>=2')).toMatchObject({ status: 'ALL', f: 'status:ARCHIVED;minutes>=2' })
    expect(() => query('f=department:WELDING')).toThrow(UNKNOWN)
  })
})

describe('N33 the colours file', () => {
  const query = of(colours)
  it('reads the view and the bar; a wrong term is refused', () => {
    expect(query('view=unused&q=90&f=system:RAL')).toEqual({ view: 'unused', q: '90', system: undefined, family: undefined, f: 'system:RAL' })
    expect(query('f=status:ARCHIVED')).toMatchObject({ view: 'all', f: 'status:ARCHIVED' })
    expect(() => query('f=system:HKS')).toThrow(UNKNOWN)
  })
})

describe('N33 the option groups file', () => {
  const query = of(optionGroups)
  it('reads the older tile, kind and product with the bar; a wrong term is refused', () => {
    const jacket = '01980000-0000-7000-8000-0000000000a1'
    expect(query(`outside=1&kind=MULTI&style=${jacket}&q=perf`)).toEqual({ status: 'ACTIVE', q: 'perf', f: `kind:MULTI;product:${jacket};outside:yes` })
    expect(query('kind=HUMP&style=S1&f=status:ARCHIVED')).toEqual({ status: 'ALL', q: undefined, f: 'status:ARCHIVED' })
    expect(() => query('f=kind:HUMP')).toThrow(UNKNOWN)
  })
})

describe('N33 the files of Sizes & measurements', () => {
  const scale = '01980000-0000-7000-8000-0000000000a1'
  it('size scales, points and grade rules read the older address and the bar; a wrong term is refused', () => {
    expect(of(sizes)('view=archived')).toMatchObject({ status: 'ARCHIVED', f: undefined })
    expect(of(sizes)('f=status:ARCHIVED;used:no&q=EU')).toEqual({ status: 'ALL', q: 'EU', f: 'status:ARCHIVED;used:no' })
    expect(of(pointsOfMeasure)('view=poms&kind=BODY&status=all')).toMatchObject({ status: 'ALL', f: 'kind:BODY' })
    expect(of(pointsOfMeasure)('f=zone:LEGS;status:ACTIVE')).toMatchObject({ status: 'ALL', f: 'zone:LEGS;status:ACTIVE' })
    expect(of(gradeRules)(`view=rules&scale=${scale}`)).toMatchObject({ status: 'ACTIVE', f: `sizeScale:${scale}` })
    for (const source of [sizes, pointsOfMeasure, gradeRules, measurementTemplates]) expect(() => of(source)('f=season:FW27')).toThrow(UNKNOWN)
  })

  it('the templates have their own file (the Export button there wrote the size scales)', () => {
    expect([measurementTemplates.listKey, measurementTemplates.page]).toEqual(['products.sizes.4', '/products/sizes'])
    expect(of(measurementTemplates)('view=templates&status=archived&q=gua')).toEqual({ status: 'ARCHIVED', q: 'gua', f: undefined })
    expect(of(measurementTemplates)('view=templates&f=type:GLOVES;status:ARCHIVED')).toEqual({ status: 'ALL', q: undefined, f: 'type:GLOVES;status:ARCHIVED' })
    expect(Object.keys(measurementTemplates.columns)).toEqual(['code', 'type', 'points', 'mtm', 'status'])
  })
})
