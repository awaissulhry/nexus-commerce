import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { WORK_ROLE } from '@nexus/factory-domain/people/by-customer/rules'
import { designerPeopleContract, designersOf } from './designer'
import { manifest } from './manifest'

/**
 * owr-s2-24 (look W-14c; prototype sheet.js:152 "Give the graphics to the designer", core.js OFFICE_STAFF's designers): the window
 * "Give n orders to the designer" lists only the designers — the active office people with a live assignment of the role template
 * "designer" — not every office person a task may be given to. The pure filter, the answer's shape, the route and its manifest entry
 * (orders.manage, names only). Unit: no database (the route's read is the user list + liveAssignmentsOf, as People by customer's).
 */
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

const USERS = [
  { id: 'u-ada', displayName: 'Ada Example' },
  { id: 'u-bea', displayName: 'Bea Example' },
  { id: 'u-cam', displayName: 'Cam Example' },
  { id: 'u-dan', displayName: 'Dan Example' },
] as const

describe('owr-s2-24 W-14c — the designers only', () => {
  it('the role template of the designer work is "designer"', () => {
    expect(WORK_ROLE.DESIGNER).toBe('designer')
  })

  it('keeps the people with a live designer role, in the order read (by name); another role or none is left out; `me` for the reader', () => {
    const roles = new Map<string, { roleKey: string }[]>([
      ['u-ada', [{ roleKey: 'sales' }]],
      ['u-bea', [{ roleKey: 'designer' }]],
      ['u-cam', [{ roleKey: 'extra_allow_production' }, { roleKey: 'designer' }]],
      // u-dan: no live role at all
    ])
    expect(designersOf(USERS, roles, 'u-cam')).toEqual([
      { id: 'u-bea', name: 'Bea Example', me: false },
      { id: 'u-cam', name: 'Cam Example', me: true },
    ])
  })

  it('an extra right alone (Allow production) is not the designer; nobody with the role → an empty list', () => {
    const roles = new Map([['u-ada', [{ roleKey: 'extra_allow_production' }, { roleKey: 'owner' }]]])
    expect(designersOf(USERS, roles, 'u-ada')).toEqual([])
    expect(designersOf([], new Map(), 'u-ada')).toEqual([])
  })

  it('the answer holds names only: id, name, me (no role words, no customer, no price)', () => {
    const schema = designerPeopleContract.response[200]
    expect(schema.parse({ people: [{ id: '00000000-0000-4000-8000-000000000001', name: 'Bea Example', me: false }] })).toEqual({ people: [{ id: '00000000-0000-4000-8000-000000000001', name: 'Bea Example', me: false }] })
    const keys = Object.keys((schema as unknown as { shape: { people: { element: { shape: Record<string, unknown> } } } }).shape.people.element.shape).sort()
    expect(keys).toEqual(['id', 'me', 'name'])
  })

  it('GET /sales/orders/designer/people: office only, orders.manage held in any grant (no record to scope); registered beside the act', () => {
    expect(manifest['GET /sales/orders/designer/people']).toEqual({ audiences: ['office'], permission: 'orders.manage', scope: 'tenant' })
    const routes = source('./routes.ts')
    expect(routes).toContain("app.get('/sales/orders/designer/people', { schema: designerPeopleContract }, async (request) => designerPeople(request, officeAuthOf(app).clock.now()))")
    // the read goes through the office context (a floor, portal or link session is refused) and the live role assignments
    const designer = source('./designer.ts')
    expect(designer).toContain('const context = officeContextOf(caller)')
    expect(designer).toContain("where: { audience: 'OFFICE', status: 'ACTIVE' }")
    expect(designer).toContain('await liveAssignmentsOf(client, users.map((user) => user.id), now)')
  })
})
