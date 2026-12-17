import { CUTTING, MOLDING } from '../baskets/fixtures'
import { officeHandsSchema, type OfficeHands } from './api'

/**
 * S5 N25 — made-up data for the hand acts' tests: the read of Production › Teams' person window (GET /production/baskets/hands) with two
 * orders and four people of Team Blue. Omar works on one basket and was given another by Tilde; Anna works on a basket of another team;
 * Petra is free; Ivo has not signed in. Codes, names and times invented.
 */

const give = (name: string, assignmentId: string, extra: Record<string, unknown> = {}) => ({ name, mine: false, assignmentId, version: 2, wholeStep: false, at: '2026-12-17T09:02:00.000Z', by: 'Tilde Team-leader', ...extra })
const basket = (tag: string, extra: Record<string, unknown> = {}) => ({
  bundleId: `bundle-${tag}`,
  code: `BN-DEMO-${tag}-K`,
  picture: null,
  label: 'Race suit No. 19',
  pieces: 1,
  step: { operationId: `op-${tag}`, department: CUTTING },
  state: 'WAITING',
  givenTo: null,
  ...extra,
})
const person = (key: string, name: string, extra: Record<string, unknown> = {}) => ({ key, employeeId: `emp-${key}`, name, holds: null, elsewhere: false, working: [], given: [], otherGiven: false, signedIn: true, signedInAt: '2026-12-17T06:58:00.000Z', ...extra })

export const ORDER = {
  salesOrderId: 'order-100',
  customerCode: 'SEED',
  picture: null,
  subject: 'Race suits',
  number: 'DEMO-SO-0104',
  due: null,
  baskets: [basket('0000CH', { state: 'WORKING', givenTo: give('Omar Ortis', 'asg-1') }), basket('0000CJ', { givenTo: give('Omar Ortis', 'asg-2') }), basket('0000CK')],
}

export const hands = (extra: Record<string, unknown> = {}): OfficeHands =>
  officeHandsSchema.parse({
    team: { id: 'team-blue', name: 'Team Blue' },
    named: true,
    orders: [ORDER, { salesOrderId: 'order-101', customerCode: 'SEED', picture: null, subject: null, number: 'DEMO-SO-0105', due: null, baskets: [basket('0000CM', { step: { operationId: 'op-mold', department: MOLDING }, pieces: 20 })] }],
    people: [
      person('wrk-anna', 'Anna Alba', { elsewhere: true }),
      person('wrk-omar', 'Omar Ortis', { working: ['BN-DEMO-0000CH-K'], given: ['BN-DEMO-0000CJ-K'] }),
      person('wrk-petra', 'Petra Pane'),
      person('wrk-ivo', 'Ivo Ido', { signedIn: false, signedInAt: null }),
    ],
    more: false,
    ...extra,
  })
