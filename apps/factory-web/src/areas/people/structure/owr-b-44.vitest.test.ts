import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createApiClient, type ApiClient } from '../../../lib/api/client'
import { closeUnit, createUnit, moveUnit } from './api'
import { LIA_RECORD } from './fixtures'
import { newUnitDraftOf, personBodyOf, personDraftOf, structureRightsOf, unitBodyOf } from './model'

/**
 * owr-b-44 (S5's look16 on the look copy, given to BASE by the lead): People › Structure.
 *   (1) New unit › Save said "not saved" though the unit WAS made (the API answers `{ unit }`, the screen read `{ id }`), and a second
 *       press made a DUPLICATE (a new key each press).
 *   (2) Edit profile › Save answered "Unrecognized key: phone" (no phone on the server): no phone is sent, the field is hidden (pick A).
 *   (+) Move… and Close of a unit were refused (no version sent; both contracts require one).
 * Each is pressed here through the screen's own calls on a fake API that answers as factory-api's contracts do.
 */

interface Call {
  readonly method: string
  readonly path: string
  readonly body: unknown
  readonly key: string | null
}

/** A fake factory-api: POST /people/units answers `{ unit }` (201, a replay of the same key: 200, the SAME unit); the unit's record. */
function fakeApi() {
  const calls: Call[] = []
  const made = new Map<string, string>()
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '')
    const key = new Headers(init?.headers).get('idempotency-key')
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body, key })
    const json = (status: number, answer: unknown) => new Response(JSON.stringify(answer), { status, headers: { 'content-type': 'application/json' } })
    if (method === 'POST' && path === '/people/units') {
      const replay = key !== null && made.has(key)
      const id = replay ? made.get(key!)! : `u-new-${made.size + 1}`
      if (key !== null) made.set(key, id)
      return json(replay ? 200 : 201, { unit: { ...LIA_RECORD, id, name: (body as { name: string }).name } })
    }
    if (method === 'GET' && path === `/people/units/${LIA_RECORD.id}`) return json(200, LIA_RECORD)
    if (method === 'POST' && (path.endsWith('/move') || path.endsWith('/close'))) {
      if (typeof (body as { version?: unknown }).version !== 'number') return json(400, { error: { code: 'validation_failed', message: 'The request is not valid.', issues: [{ path: 'body/version', message: 'Required' }] } })
      return json(200, { unit: LIA_RECORD })
    }
    return json(404, { error: { code: 'not_found', message: 'Not found.' } })
  }) as typeof fetch
  const api: ApiClient = createApiClient({ baseUrl: '/api', fetch: fetchFn, csrfToken: () => 'csrf' })
  return { api, calls, units: () => new Set(made.values()).size }
}

const page = readFileSync(fileURLToPath(new URL('./StructurePage.tsx', import.meta.url)), 'utf8')
const draft = newUnitDraftOf({ siteId: 'site-a1', parentId: null, takesOrders: true, count: 3 })
const body = { ...unitBodyOf({ ...draft, name: 'Made-up Team Rossi' }), siteId: 'site-a1', parentId: null }

describe('owr-b-44 (1): New unit › Save', () => {
  it('the API\'s { unit } answer reads as MADE — the new unit\'s id comes back, no "not saved"', async () => {
    const { api } = fakeApi()
    const unit = await createUnit(api, body, 'key-window-1')
    expect(unit.id).toBe('u-new-1')
  })

  it('a SECOND press of the same window sends the same key: the API replays, ONE unit is made, the same id comes back', async () => {
    const { api, calls, units } = fakeApi()
    const first = await createUnit(api, body, 'key-window-1')
    const second = await createUnit(api, body, 'key-window-1')
    expect(second.id).toBe(first.id)
    expect(units()).toBe(1)
    expect(calls.filter((call) => call.method === 'POST').map((call) => call.key)).toEqual(['key-window-1', 'key-window-1'])
  })

  it('the page keeps ONE key per New unit window and every Save press sends it (a new window: a new key)', () => {
    expect(page).toContain('const newUnitKey = useRef(newIdempotencyKey())')
    expect(page.indexOf('newUnitKey.current = newIdempotencyKey()')).toBeGreaterThan(page.indexOf('const openNewUnit = useCallback('))
    expect(page).toContain('parentId: draft.parentId }, newUnitKey.current)')
  })
})

describe('owr-b-44 (2): Edit profile › Save (pick A)', () => {
  it('the personal right shows NO phone field and the body sends NO phone, so Save is not refused for an unknown key', () => {
    const rights = structureRightsOf(['people.structure.manage', 'people.employees.manage', 'fields.personal.view'], true)
    expect(rights.phone).toBe(false)
    const sent = personBodyOf(personDraftOf({ id: 'e-1', version: 3, jobRole: 'Cutter', phone: null, locale: 'it', startDate: '2025-01-07T00:00:00.000Z' }), rights.phone)
    expect(sent).toEqual({ version: 3, jobRole: 'Cutter', locale: 'it', startDate: '2025-01-07' })
    expect(Object.keys(sent)).not.toContain('phone')
    expect(page).toContain('personBodyOf(draft, rights.phone)')
  })
})

describe('owr-b-44 (+): Move… and Close of a unit send its version', () => {
  it('Move…: the unit\'s record is read, then the move carries its version (not refused)', async () => {
    const { api, calls } = fakeApi()
    await moveUnit(api, LIA_RECORD.id, 'u-parent')
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([`GET /people/units/${LIA_RECORD.id}`, `POST /people/units/${LIA_RECORD.id}/move`])
    expect(calls[1]!.body).toEqual({ version: LIA_RECORD.version, parentId: 'u-parent' })
  })

  it('Close: the unit\'s record is read, then the close carries its version (not refused)', async () => {
    const { api, calls } = fakeApi()
    await closeUnit(api, LIA_RECORD.id)
    expect(calls[1]).toMatchObject({ method: 'POST', path: `/people/units/${LIA_RECORD.id}/close`, body: { version: LIA_RECORD.version } })
  })
})
