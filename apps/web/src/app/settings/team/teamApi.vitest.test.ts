/** Settings › Team: the shops of a person go to the server with what the window showed, and a refusal of an old window says so. */
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspaces/paths', () => ({ WORKSPACES_ENABLED: true, browserWorkspaceId: () => 'ws-1' }))
vi.mock('@/lib/backend-url', () => ({ getBackendUrl: () => 'http://api.example.test' }))
import { saveShops } from './teamApi'
import type { Person } from './teamModel'

const person = { id: 'member-1' } as Person
const answers = (status: number, body: object) => { const call = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })); vi.stubGlobal('fetch', call); return call }
afterEach(() => vi.unstubAllGlobals())

it('sends what stood in the window beside what was chosen', async () => {
  const call = answers(200, { member: {} })
  expect(await saveShops(person, true, ['shop-2'], { membershipId: 'member-1', restricted: true, connectionIds: ['shop-1'] })).toBeNull()
  expect(call.mock.calls[0][0]).toBe('http://api.example.test/api/workspaces/ws-1/members/member-1/account-access')
  expect(JSON.parse(String(call.mock.calls[0][1].body))).toEqual({ restricted: true, connectionIds: ['shop-2'], seen: { restricted: true, connectionIds: ['shop-1'] } })
})
it('a 409 is an old window; another refusal is not', async () => {
  answers(409, { code: 'account_access_changed', error: 'Somebody changed the shops of this person.' })
  expect(await saveShops(person, false, [], undefined)).toEqual({ words: 'Somebody changed the shops of this person.', old: true })
  answers(400, { error: 'Choose accounts from this business profile.' })
  expect(await saveShops(person, false, [], undefined)).toMatchObject({ old: false })
})
