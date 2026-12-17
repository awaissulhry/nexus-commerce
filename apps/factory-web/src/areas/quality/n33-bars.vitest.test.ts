import { describe, expect, it } from 'vitest'
import * as capa from './capa/model'
import * as complaints from './complaints/model'
import { LIBRARY } from './defects/demo/fixtures'
import * as defects from './defects/model'
import * as holds from './holds/model'
import * as inspections from './inspections/bar'
import * as ncr from './ncr/model'
import * as plans from './plans/model'

/**
 * N33 — the filter bars of the quality lists, as their addresses: an older link shows in the bar, a tile and the bar stand side by side
 * (its number is its press), a change of the bar never leaves the older form beside the new one, and the address reads back.
 */

const params = (text: string) => new URLSearchParams(text)
/** The address after the bar changed to this term. */
const changed = <Address extends object>(bar: { change(address: Address, next: string): Partial<Address> }, address: Address, next: string): Address => ({ ...address, ...bar.change(address, next) })
const [one, two, three] = ['a1', 'a2', 'a3'].map((end) => `01980000-0000-7000-8000-0000000000${end}`) as [string, string, string]

describe('N33 Inspections', () => {
  const { INSPECTION_BAR: BAR, addressOf, addressText, heldLotsQuery, hiddenFields, kindsLeft, kindsOf, pressed, sitesOf, tileTerm } = inspections
  const read = (text: string) => addressOf(params(text))

  it('the older kind chip, a customer’s link and the open view show in the bar', () => {
    expect(BAR.term(read(`view=open&kind=incoming`))).toBe('kind:INCOMING;status:OPEN')
    expect(BAR.term(read(`party=${one}`))).toBe(`customer:${one}`)
    expect(read('kind=other').f).toBe('')
    expect(read(`waitingRelease=true&open=${two}`)).toEqual({ view: 'waiting', open: two, f: '' })
  })

  it('several values, the open release stays, and the address reads back', () => {
    const picked = changed(BAR, read(`view=open&kind=final&open=${three}`), `status:OPEN,FAILED;kind:FINAL,INLINE;customer:${one},${two};due:late`)
    expect(picked).toEqual({ view: 'all', open: three, f: `status:OPEN,FAILED;kind:FINAL,INLINE;customer:${one},${two};due:late` })
    expect(read(addressText(picked).slice(1))).toEqual(picked)
    expect(changed(BAR, picked, 'status:OPEN')).toMatchObject({ view: 'open', f: '' })
  })

  it('a view stands beside the bar, until the bar asks a state it never shows', () => {
    expect(changed(BAR, read('view=waiting'), 'status:PASSED')).toMatchObject({ view: 'waiting', f: 'status:PASSED' })
    expect(changed(BAR, read('view=waiting'), 'status:FAILED')).toMatchObject({ view: 'all', f: 'status:FAILED' })
    expect(changed(BAR, read('view=lots'), `supplier:${one}`)).toMatchObject({ view: 'lots' })
  })

  it('a tile counts exactly what its press shows: the state goes, and the fields its rows do not have', () => {
    const bar = read(`f=status:FAILED;customer:${one};inspector:me;site:${two}`)
    for (const view of ['open', 'overdue', 'waiting', 'failed', 'reversed', 'lots'] as const) expect(tileTerm(bar, view) ?? '').toBe(pressed(bar, view).f)
    expect(pressed(bar, 'overdue').f).toBe(`customer:${one};inspector:me;site:${two}`)
    expect(pressed(bar, 'reversed').f).toBe(`customer:${one};site:${two}`)
    expect(pressed(bar, 'lots').f).toBe(`site:${two}`)
  })

  it('each grid offers the fields its rows have; one already asked stays, so it can be taken out', () => {
    expect(hiddenFields('all', '', false)).toEqual([])
    expect(hiddenFields('all', '', true)).toEqual(['site'])
    expect(hiddenFields('waiting', '', false)).toEqual(['kind', 'supplier'])
    expect(hiddenFields('waiting', 'kind:INCOMING', false)).toEqual(['supplier'])
    expect(hiddenFields('reversed', '', false)).toEqual(['kind', 'status', 'supplier', 'inspector', 'due', 'decided'])
    expect(hiddenFields('lots', '', false)).not.toContain('supplier')
  })

  it('only the kinds of rows that have every asked field are read, and the page says which are left', () => {
    expect(kindsOf('')).toEqual(['INCOMING', 'INLINE', 'FINAL'])
    expect(kindsOf(`customer:${one}`)).toEqual(['INLINE', 'FINAL'])
    expect(kindsOf(`customer:${one};supplier:${two}`)).toEqual([])
    expect(kindsLeft('due:late', ['INCOMING', 'FINAL'])).toBeNull()
    expect(kindsLeft('kind:FINAL', ['INCOMING', 'FINAL'])).toBeNull()
    expect(kindsLeft('inspector:none', ['INCOMING', 'INLINE', 'FINAL'])).toEqual(['FINAL'])
    expect(kindsLeft(`kind:FINAL;supplier:${two}`, ['INCOMING', 'FINAL'])).toEqual([])
  })

  it('the in-line checks are read at the sites asked, the lots on hold by their own two terms', () => {
    expect(sitesOf('', [one, two])).toEqual([one, two])
    expect(sitesOf(`site:${two}`, [one, two])).toEqual([two])
    expect(heldLotsQuery(`supplier:${one},${two};site:${three}`)).toEqual({ supplierIds: [one, two], siteIds: [three] })
    expect(heldLotsQuery('')).toEqual({})
    expect(heldLotsQuery(`customer:${one}`)).toBeNull()
  })
})

describe('N33 Holds', () => {
  const { HOLD_BAR: BAR, addressOf, countsQuery, holdsAddress, queryOf } = holds
  const read = (text: string) => addressOf(params(text))

  it('the open view and an older link by kind show in the bar; one record stays a chip of its own', () => {
    expect(BAR.term(read(''))).toBe('') // the page opens with the holds still on: Rows ▾ says so, Clear comes back to it
    expect(BAR.term(read('subjectType=WorkOrder'))).toBe('subject:WorkOrder')
    expect(BAR.term(read('status=RELEASED'))).toBe('status:RELEASED')
    expect(queryOf(read(`view=overdue&subjectId=${one}`))).toEqual({ status: 'ACTIVE', overdue: true, subjectId: one, q: null, f: undefined })
  })

  it('several values, the open hold stays, and the address reads back', () => {
    const picked = changed(BAR, read(`subjectType=Lot&open=${three}&mode=board`), `status:ACTIVE,CLOSED;subject:Lot,Hide;customer:${one};expected:late`)
    expect(picked).toMatchObject({ view: 'all', subjectType: null, open: three, mode: 'board', f: `status:ACTIVE,CLOSED;subject:Lot,Hide;customer:${one};expected:late` })
    expect(read(holdsAddress(picked).slice(1))).toEqual(picked)
    expect(changed(BAR, read('subjectType=Lot'), '')).toMatchObject({ view: 'open', subjectType: null, f: '' })
  })

  it('a tile stands beside the bar and counts what its press shows; an ended hold is never overdue', () => {
    const bar = read(`view=all&f=status:RELEASED;owner:${two}`)
    const press = { ...bar, ...BAR.view(bar, 'overdue') }
    expect(press).toMatchObject({ view: 'overdue', f: `owner:${two}` })
    expect(countsQuery(bar, '0093')).toEqual({ subjectId: null, q: '0093', f: `owner:${two}` })
    expect(queryOf(press).f).toBe(countsQuery(bar).f)
    expect(changed(BAR, press, `owner:${two};status:CLOSED`)).toMatchObject({ view: 'closed', f: `owner:${two}` })
  })
})

describe('N33 Nonconformances', () => {
  const { NCR_BAR: BAR, ncrAddressOf: read, ncrAddressText, ncrCountsQuery, ncrQueryOf } = ncr
  const of = (text: string) => read(params(text))

  it('older links show in the bar: one site, one customer, the closed ones', () => {
    expect(BAR.term(of(`site=${one}&view=closed`))).toBe(`site:${one};stage:CLOSED`)
    expect(BAR.term(of(`party=${two}`))).toBe(`customer:${two}`)
    expect(BAR.term(of(''))).toBe('')
    expect(ncrQueryOf(of('view=overdue&q=seam'))).toEqual({ q: 'seam', f: null, overdue: true })
  })

  it('several values, the board stays, and the address reads back', () => {
    const start = of(`site=${one}&mode=board&q=seam`)
    const picked = { ...start, ...BAR.change(start, `stage:OPEN,CONTAINED;site:${one},${two};defect:${three};found:last-week`) }
    expect(picked).toMatchObject({ view: 'all', siteId: null, mode: 'board', q: 'seam', f: `stage:OPEN,CONTAINED;site:${one},${two};defect:${three};found:last-week` })
    expect(of(ncrAddressText(picked).slice(1))).toEqual(picked)
    expect(changed(BAR, picked, `site:${two}`)).toMatchObject({ view: 'open', siteId: two, f: '' })
  })

  it('a tile counts what its press shows; Critical takes the place of the severity, a severity the place of Critical', () => {
    const bar = of(`view=all&f=stage:CLOSED,DECIDED;supplier:${one}`)
    expect(ncrCountsQuery(bar)).toEqual({ q: null, f: `supplier:${one}` })
    expect(ncrQueryOf({ ...bar, ...BAR.view(bar, 'waiting') })).toEqual({ q: null, f: `supplier:${one}`, waiting: true })
    const major = of(`f=severity:MAJOR;supplier:${one}`)
    expect({ ...major, ...BAR.view(major, 'critical') }).toMatchObject({ view: 'critical', f: `supplier:${one}` })
    expect(changed(BAR, of('view=critical'), 'severity:MINOR')).toMatchObject({ view: 'open', f: 'severity:MINOR' })
    expect(changed(BAR, of('view=waiting'), 'stage:DECIDED')).toMatchObject({ view: 'all', f: 'stage:DECIDED' })
  })
})

describe('N33 Corrective actions', () => {
  const { CAPA_BAR: BAR, addressOf, addressText, countsQuery, queryOf } = capa
  const read = (text: string) => addressOf(params(text))

  it('the older type and priority show in the bar and stay address terms while they are one each', () => {
    expect(BAR.term(read('type=EIGHT_D&priority=HIGH&view=closed'))).toBe('type:EIGHT_D;priority:HIGH;status:CLOSED')
    expect(changed(BAR, read('type=EIGHT_D'), `type:EIGHT_D;customer:${one}`)).toMatchObject({ type: 'EIGHT_D', f: `customer:${one}` })
  })

  it('several values, and the address reads back', () => {
    const picked = changed(BAR, read('type=CAPA&q=zip'), `type:CAPA,EIGHT_D;status:ACT,D4;owner:${two};source:Complaint;due:late`)
    expect(picked).toMatchObject({ view: 'all', type: null, f: `type:CAPA,EIGHT_D;status:ACT,D4;owner:${two};source:Complaint;due:late` })
    expect(read(addressText(picked).slice(1))).toEqual(picked)
  })

  it('a tile counts what its press shows; on the board the type is the board’s own, whatever the bar changes', () => {
    const bar = read(`view=all&f=status:CLOSED,ACT;customer:${one}`)
    expect(queryOf({ ...bar, ...BAR.view(bar, 'overdue') })).toEqual({ view: 'overdue', type: null, q: '', f: countsQuery(bar).f })
    const board = read('mode=board&type=EIGHT_D&priority=HIGH')
    expect(BAR.term(board)).toBe('priority:HIGH')
    expect(changed(BAR, board, `owner:${two}`)).toMatchObject({ mode: 'board', type: 'EIGHT_D', priority: null, f: `owner:${two}` })
    expect(queryOf(read('mode=board'))).toEqual({ view: 'open', type: 'CAPA', q: '', f: '' })
    expect(countsQuery(read('mode=board'))).toEqual({ q: '', f: 'type:CAPA' })
    // Both types picked on the list, then the board: it shows one, and the tiles count that one.
    const both = read(`mode=board&f=type:CAPA,EIGHT_D;owner:${two}`)
    expect(BAR.term(both)).toBe(`owner:${two}`)
    expect(queryOf(both)).toMatchObject({ type: 'CAPA', f: `owner:${two}` })
    expect(countsQuery(both).f.split(';').sort()).toEqual([`owner:${two}`, 'type:CAPA'])
  })
})

describe('N33 Complaints', () => {
  const { COMPLAINT_BAR: BAR, addressOf, addressText, countsQuery, queryOf } = complaints
  const read = (text: string) => addressOf(params(text))

  it('an older link shows in the bar: the customer, the order, the category, the severity and the closed rows', () => {
    const old = read(`partyId=${one}&salesOrderId=${two}&category=SAFETY&severity=MAJOR&view=closed`)
    expect(BAR.term(old)).toBe(`customer:${one};order:${two};category:SAFETY;severity:MAJOR;status:CLOSED`)
    expect(addressText(old)).toBe(`?view=closed&f=${encodeURIComponent(`customer:${one};order:${two};category:SAFETY;severity:MAJOR`)}`)
    expect(read('category=NOPE').f).toBe('')
  })

  it('several values, and the address reads back; a status the tile can never hold looks in every row', () => {
    const picked = changed(BAR, read('view=dueSoon&owner=me&shipmentId=s1'), `category:SAFETY,FIT;owner:${two};received:last-week;answerDue:late`)
    expect(picked).toMatchObject({ view: 'dueSoon', mine: true, shipmentId: 's1' })
    expect(read(addressText(picked).slice(1))).toEqual(picked)
    expect(changed(BAR, picked, 'status:ANSWERED,CLOSED').view).toBe('all')
    expect(changed(BAR, picked, 'status:NEW')).toMatchObject({ view: 'new', f: '' })
  })

  it('a tile counts what its press shows: the bar but the status, the search, Mine and the link', () => {
    const asked = read(`view=all&q=zip&owner=me&returnId=r1&f=status:NEW,CLOSED;severity:MAJOR`)
    const pressed = queryOf({ ...asked, ...BAR.view(asked, 'dueSoon') }, 50)
    expect(pressed).toMatchObject({ view: 'dueSoon', ...countsQuery(asked) })
    expect(countsQuery(asked)).toEqual({ q: 'zip', f: 'severity:MAJOR', owner: 'me', shipmentId: null, returnId: 'r1' })
  })
})

describe('N33 Inspection plans', () => {
  it('an older link’s stage and status show in the bar, and the address reads back; the other tabs read every plan', () => {
    const { addressOf, queryOf } = plans
    const old = addressOf(params('stage=FINAL&status=DRAFT&q=jacket'))
    expect(old).toMatchObject({ f: 'stage:FINAL;status:DRAFT', q: 'jacket' })
    const picked = { ...old, f: `stage:FINAL,IN_LINE;owner:none,${one}` }
    expect(addressOf(new URLSearchParams(queryOf(picked)))).toEqual(picked)
    expect(addressOf(params('stage=MOON')).f).toBe('')
    expect(addressOf(params('tab=triggers&f=stage:FINAL')).f).toBe('')
  })
})

describe('N33 the defect library (read whole: the bar runs in the browser)', () => {
  const { addressOf, libraryRows, queryOf } = defects
  const rows = (term: string, q = '') => libraryRows(LIBRARY, term, q)

  it('an older ?view= is the bar’s Status, and the address reads back', () => {
    expect(addressOf(params('view=retired')).f).toBe('status:retired')
    expect(addressOf(params('view=all')).f).toBe('')
    const picked = { ...addressOf(null), f: 'severity:MAJOR,MINOR;stage:FINAL;status:active', q: 'seam' }
    expect(addressOf(new URLSearchParams(queryOf(picked)))).toEqual(picked)
  })

  it('several values of every field; a category only heads the defects found; a defect of no stage is found at each', () => {
    const found = rows('severity:CRITICAL,MAJOR;stage:FINAL').filter((row) => row.kind === 'defect')
    expect(found.length).toBeGreaterThan(0)
    expect(found.every((row) => ['CRITICAL', 'MAJOR'].includes(row.code.severity!) && (row.code.stages.length === 0 || row.code.stages.includes('FINAL')))).toBe(true)
    const heads = rows('severity:CRITICAL,MAJOR;stage:FINAL').filter((row) => row.kind === 'category')
    expect(heads.map((row) => row.id)).toEqual([...new Set(found.map((row) => row.category.id))])
    expect(rows('status:active,retired')).toEqual(rows(''))
  })
})
