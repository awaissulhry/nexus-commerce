/** Settings › Team: the shops of a person go to the server with what the window showed, and a refusal of an old window says so. */
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspaces/paths', () => ({ WORKSPACES_ENABLED: true, browserWorkspaceId: () => 'ws-1' }))
vi.mock('@/lib/backend-url', () => ({ getBackendUrl: () => 'http://api.example.test' }))
import { saveRole, saveShops } from './teamApi'
import type { Person, Role } from './teamModel'

const person = { id: 'member-1' } as Person
const answers = (status: number, body: object) => { const call = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })); vi.stubGlobal('fetch', call); return call }
afterEach(() => vi.unstubAllGlobals())

it('sends what stood in the window beside what was chosen', async () => {
  const call = answers(200, { member: {} })
  expect(await saveShops(person, true, ['shop-2'], { membershipId: 'member-1', restricted: true, connectionIds: ['shop-1'] })).toBeNull()
  expect(call.mock.calls[0][0]).toBe('http://api.example.test/api/workspaces/ws-1/members/member-1/account-access')
  expect(JSON.parse(String(call.mock.calls[0][1].body))).toEqual({ restricted: true, connectionIds: ['shop-2'], seen: { restricted: true, connectionIds: ['shop-1'] } })
})
it('a role that somebody changed meanwhile: the version of the window goes along, and the refusal says that the window is old', async () => {
  const role = { id: 'r1', name: 'Staff', description: '', permissions: ['orders.view'], version: 3 } as unknown as Role, body = { name: 'Staff', description: 'Packs', permissions: ['orders.view'] }
  const call = answers(409, { code: 'role_changed', error: 'This role changed or cannot be edited. Refresh before saving.' })
  expect(await saveRole(role, body)).toMatchObject({ old: true })
  expect(JSON.parse(String(call.mock.calls[0][1].body))).toEqual({ ...body, version: 3 })
  answers(400, { error: 'Choose valid permissions.' })
  expect(await saveRole(role, body)).toEqual({ words: 'Choose valid permissions.', old: false })
})
it('a 409 is an old window; another refusal is not', async () => {
  answers(409, { code: 'account_access_changed', error: 'Somebody changed the shops of this person.' })
  expect(await saveShops(person, false, [], undefined)).toEqual({ words: 'Somebody changed the shops of this person.', old: true })
  answers(400, { error: 'Choose accounts from this business profile.' })
  expect(await saveShops(person, false, [], undefined)).toMatchObject({ old: false })
})
