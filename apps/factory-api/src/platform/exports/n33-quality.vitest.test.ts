import { describe, expect, it } from 'vitest'
import { capas } from './sources/capas'
import { complaints } from './sources/complaints'
import { inspectionPlans } from './sources/inspection-plans'
import { inspections } from './sources/inspections'
import { ncrs } from './sources/ncrs'

/** N33 — the files of the quality lists hold what their screens show: the older terms, the view and the bar's term (`?f=`). */

const of = (source: { query(address: URLSearchParams): unknown }) => (address: string) => source.query(new URLSearchParams(address))
const UNKNOWN = 'one of its filters is not known'
const [one, two] = ['a1', 'a2'].map((end) => `01980000-0000-7000-8000-0000000000${end}`) as [string, string]

describe('N33 the inspections file', () => {
  const query = of(inspections)
  it('the incoming and in-line rows are in it as on the screen, "Amended results" is no longer every inspection, and the older terms join the bar', () => {
    expect(query('')).toEqual({ kind: 'inspections', joined: true, f: undefined })
    expect(query('view=open&kind=inline')).toEqual({ kind: 'inspections', joined: true, status: 'OPEN', f: 'kind:INLINE' })
    expect(query('view=amended')).toEqual({ kind: 'inspections', amended: true, f: undefined })
    expect(query(`view=waiting&party=${one}&f=product:${two};decided:this-week`)).toEqual({ kind: 'inspections', waitingRelease: true, f: `product:${two};decided:this-week;customer:${one}` })
    expect(query(`view=reversed&f=site:${one}`)).toEqual({ kind: 'releases', f: `site:${one}` })
    expect(query(`view=lots&f=supplier:${one}`)).toEqual({ kind: 'lots', f: `supplier:${one}` })
    expect(() => query('f=colour:NERO')).toThrow(UNKNOWN)
  })

  it('an incoming lot and an in-line check say their own cells, and a selected row is found by its key', () => {
    const words = (code: string) => inspections.words!.en[code] ?? `? ${code}`
    const cell = (row: unknown, key: string) => inspections.columns[key]!.value(row, words)
    const lot = { kind: 'incoming', row: { id: one, number: 'INC-1', status: 'DECIDED', computedResult: 'FAIL', amended: true, decision: { accepted: '11.0000', rejected: '1.0000', toSort: '0.0000' }, lot: { code: 'L-1' }, item: { name: 'Hide' }, lotSize: '12.0000', uom: 'HIDE', sampleSize: 5, done: 5, supplier: { name: 'Tannery' }, plan: { code: 'INC', number: 2 }, inspectorKind: 'FLOOR', dueAt: null, decidedAt: '2026-12-01T09:00:00.000Z' } }
    expect(['inspection', 'kind', 'workOrder', 'supplier', 'lot', 'sample', 'plan', 'assigned', 'inspector'].map((key) => cell(lot, key))).toEqual(['INC-1', 'Incoming', 'Lot L-1 · Hide', 'Tannery', '12 hides', '5 of 5', 'INC v2', 'At the bench', 'At the bench'])
    expect(cell(lot, 'status')).toBe('Decided · failed · Amended · Accepted 11 · rejected 1 · to sort 0')
    const check = { kind: 'inline', row: { id: two, kind: 'ROVING', status: 'DECIDED', outcome: 'AMBER', dhu: '4.0', workOrder: null, bundle: null, line: { code: 'A' }, pieces: 1, sampleSize: null, inspected: null, hasPlan: false, dueAt: null, decidedAt: null } }
    expect(['inspection', 'kind', 'workOrder', 'supplier', 'lot', 'sample', 'plan', 'assigned', 'status'].map((key) => cell(check, key))).toEqual(['Roving check · A', 'In-line', 'Line A', null, '1 piece looked at', null, 'No plan', null, 'Amber · DHU 4.0'])
    expect([inspections.idOf!(lot), inspections.idOf!(check), inspections.idOf!({ kind: 'lots', row: { id: two } })]).toEqual([`INCOMING:${one}`, `INLINE:${two}`, two])
  })
})

describe('N33 the nonconformances file', () => {
  const query = of(ncrs)
  it('reads the bar beside the saved row, the search and the older site and customer terms', () => {
    expect(query('')).toEqual({})
    expect(query(`view=closed&site=${one}&q=seam`)).toEqual({ stage: 'CLOSED', q: 'seam', f: `site:${one}` })
    expect(query(`view=all&party=${one}&f=severity:CRITICAL;due:late`)).toEqual({ open: false, f: `severity:CRITICAL;due:late;customer:${one}` })
    expect(() => query('f=severity:HUGE')).toThrow(UNKNOWN)
    expect(() => query('party=me')).toThrow('Not a customer')
  })
})

describe('N33 the corrective actions file', () => {
  const query = of(capas)
  it('reads the bar (customer, owner, source, deadline), the older type and priority and the whole search', () => {
    expect(query('')).toEqual({ view: 'open' })
    expect(query(`view=closed&type=EIGHT_D&priority=HIGH&q=zip&f=customer:${one};owner:${two}`)).toEqual({ view: 'closed', q: 'zip', f: `customer:${one};owner:${two};type:EIGHT_D;priority:HIGH` })
    expect(query('type=NOPE')).toEqual({ view: 'open' })
    expect(() => query('f=source:Lot')).toThrow(UNKNOWN)
  })
})

describe('N33 the complaints file', () => {
  const query = of(complaints)
  it('reads the bar, and an older link’s customer, order, category and severity into it', () => {
    expect(query('')).toEqual({ view: 'open' })
    expect(query(`view=all&q=zip&owner=me&partyId=${one}&salesOrderId=${two}&category=FIT&severity=MINOR&f=received:this-month`)).toEqual({ view: 'all', q: 'zip', owner: 'me', f: `received:this-month;customer:${one};order:${two};category:FIT;severity:MINOR` })
    expect(query('category=NOPE&partyId=p1')).toEqual({ view: 'open' })
    expect(() => query('f=status:OPEN')).toThrow(UNKNOWN)
  })
})

describe('N33 the inspection plans file', () => {
  const query = of(inspectionPlans)
  it('reads the bar (the owner too) and an older link’s stage and status into it', () => {
    expect(query('')).toEqual({})
    expect(query('stage=FINAL&status=DRAFT&q=vest&f=owner:none')).toEqual({ q: 'vest', f: 'owner:none;stage:FINAL;status:DRAFT' })
    expect(query('stage=MOON')).toEqual({})
    expect(() => query('f=stage:MOON')).toThrow(UNKNOWN)
  })
})
