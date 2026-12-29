import { ValidationError } from '@nexus/factory-domain/core/errors'
import type { Actor, Permission } from '@nexus/factory-domain/core/permissions'
import { describe, expect, it } from 'vitest'
import { capaBar } from './capa/bar'
import { complaintBar } from './complaints/bar'
import { holdBar } from './holds/bar'
import { ncrBar } from './ncr/bar'
import { planBar } from './plans/bar'
import { oneDay } from '../../core/today'

/** N33 — what the filter bars of the quality lists ask the database (the walls are the PG tests': brand-wall.pg.vitest.test.ts). */

const ID = '01980000-0000-7000-8000-0000000000a1'
const office = (permissions: readonly Permission[] = []): Actor => ({ audience: 'office', tenantId: ID, grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] })

describe('N33 Holds', () => {
  it('customers go to the wall, every other field is a where; "late" is only a hold still on', () => {
    const bar = holdBar(office(), `customer:${ID};status:ACTIVE,CLOSED;reason:CR_VI;expected:late`, oneDay('2026-12-29'))
    expect(bar.customers).toEqual([ID])
    expect(JSON.stringify(bar.where)).toMatch(/"status":\{"in":\["ACTIVE","CLOSED"\]\}.*"reasonCode":\{"in":\["CR_VI"\]\}.*"expectedReleaseOn":.*"status":"ACTIVE"/)
    expect(holdBar(office(), undefined, oneDay('2026-12-29'))).toEqual({ customers: undefined, where: { AND: [] } })
  })

  it('a wrong filter is refused, never dropped', () => {
    for (const term of ['colour:NERO', 'subject:Person', 'customer:me', 'expected:last-week']) expect(() => holdBar(office(), term, oneDay('2026-12-29')), term).toThrow(ValidationError)
  })
})

describe('N33 Nonconformances', () => {
  it('customers go to the wall; a late containment is only of an NCR still open', () => {
    const bar = ncrBar(office(), `customer:${ID};stage:OPEN,DECIDED;defect:${ID};due:late,none`, oneDay('2026-12-29'))
    expect(bar.customers).toEqual([ID])
    const asked = JSON.stringify(bar.where)
    expect(asked).toContain('{"stage":{"in":["OPEN","DECIDED"]}}')
    expect(asked).toContain(`{"defectCodeId":{"in":["${ID}"]}}`)
    expect(asked).toMatch(/"OR":\[\{"AND":\[\{"containmentDueAt":\{"lt":"[^"]+"\}\},\{"stage":"OPEN"\}\]\},\{"containmentDueAt":null\}\]/)
    for (const term of ['stage:SHUT', 'severity:HUGE', 'found:late', 'owner:me']) expect(() => ncrBar(office(), term, oneDay('2026-12-29')), term).toThrow(ValidationError)
  })
})

describe('N33 Corrective actions', () => {
  it('late is only a CAPA not closed yet, and none is without a day', () => {
    const asked = JSON.stringify(capaBar(office(), `customer:${ID};source:Complaint;due:late,none`, oneDay('2026-12-29')))
    expect(asked).toContain(`{"customerId":{"in":["${ID}"]}}`)
    expect(asked).toContain('{"sources":{"some":{"recordType":{"in":["Complaint"]}}}}')
    expect(asked).toMatch(/"OR":\[\{"AND":\[\{"dueOn":\{"lte":"[^"]+"\}\},\{"status":\{"notIn":\["CLOSED","CANCELLED"\]\}\}\]\},\{"id":\{"in":\[\]\}\}\]/)
    for (const term of ['status:OPEN', 'source:Lot', 'owner:me']) expect(() => capaBar(office(), term, oneDay('2026-12-29')), term).toThrow(ValidationError)
  })
})

describe('N33 Complaints', () => {
  it('late is only a complaint that waits for its answer; received follows the factory’s day', () => {
    const asked = JSON.stringify(complaintBar(office(), `order:${ID};answerDue:late;received>=2026-12-01`, oneDay('2026-12-29')))
    expect(asked).toContain(`{"salesOrderId":{"in":["${ID}"]}}`)
    expect(asked).toMatch(/\{"answerDueOn":\{"lte":"[^"]+"\}\},\{"status":\{"in":\["TRIAGED","INVESTIGATING"\]\}\}/)
    for (const term of ['status:OPEN', 'owner:me', `channel:PHONE`]) expect(() => complaintBar(office(), term, oneDay('2026-12-29')), term).toThrow(ValidationError)
  })
})

describe('N33 Inspection plans', () => {
  it('a plan’s status is its versions’, as the row says it; nobody yet is an owner to pick', () => {
    expect(planBar(office(), `status:DRAFT;owner:none,${ID}`)).toEqual({
      AND: [{ OR: [{ AND: [{ versions: { none: { status: 'APPROVED' } } }, { versions: { some: { status: 'DRAFT' } } }] }] }, { OR: [{ ownerId: { in: [ID] } }, { ownerId: null }] }],
    })
    expect(() => planBar(office(), 'status:OPEN')).toThrow(ValidationError)
  })
})
