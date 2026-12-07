import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { readDepartments, resetDepartments, wantDepartments } from '../lib/department/use-departments'

// owr-s5-44 (look17, 2026-12-02): a worker who signs in on the floor page saw no department tiles until a reload — the departments read
// had answered 401 before the sign-in, and the hook read again only for a new client. Now the head passes WHO is signed in (`key:
// person`) and a change reads again; a failed read is never kept, so that read asks the server. The web tests run in node (no DOM), so
// the hook's effect is pinned as source and the read's rule is run for real.

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
type Api = Parameters<typeof readDepartments>[0]

const answer = { departments: [{ id: 'dept-2', number: 2, name: 'Cutting', shortName: 'Cutting', tone: 'orange', icon: 'scissors', nameI18n: { it: 'Taglio' }, seq: 2, floorReady: true, status: 'ACTIVE' }] }

afterEach(() => resetDepartments())

describe('owr-s5-44 — after a sign-in on the floor page the department tiles come without a reload', () => {
  it('signed out → the read fails (401) and is not kept; signed in → the SAME client reads again and gets the departments', async () => {
    let signedIn = false
    let calls = 0
    const api = {
      get: async (_: string, init: { schema: { parse: (value: unknown) => unknown } }) => {
        calls += 1
        if (!signedIn) throw Object.assign(new Error('Sign in first.'), { status: 401 })
        return init.schema.parse(answer)
      },
    } as unknown as Api
    await expect(wantDepartments(api)).rejects.toThrow('Sign in first.')
    signedIn = true
    const rows = await wantDepartments(api)
    expect(calls).toBe(2)
    expect(rows.map((row) => row.id)).toEqual(['dept-2'])
  })

  it('the hook reads again when WHO is signed in changes (`key` in its effect); absent: one read per client, as before', () => {
    const hook = src('../lib/department/use-departments.ts')
    expect(hook).toContain('opts?: { readonly locale?: string; readonly key?: string | null }')
    expect(hook).toContain('const key = opts?.key ?? null')
    expect(hook).toContain('  }, [api, key])')
  })

  it('the floor head passes its signed-in person as the key', () => {
    // gh-b-12 (pin moved): and its client only once someone is signed in (no read, no 401, before).
    expect(src('./frame/phone-head.ts')).toContain('useDepartments(person ? api : null, { locale, key: person })')
  })
})
