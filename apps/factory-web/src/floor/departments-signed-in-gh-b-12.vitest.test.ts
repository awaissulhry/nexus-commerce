import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { workingPersonOf } from './frame/phone-head'

/**
 * gh-b-12 (glitch hunt 2026-12-07, BASE B34): on a tablet with nobody signed in (`/floor/sign-in`, `/floor/enrol`, and any floor page
 * before a sign-in) the console showed "401 (Unauthorized) @ /api/production/departments": the phone head's host (FloorApp mounts it on
 * every floor page) read the departments for the department window with no session. Now the window's two reads take the client only
 * for the person the floor works for (`workingPersonOf`: none signed in, or a PIN still to change → null → no client: the fixed table,
 * no read); a sign-in changes the person, and that change reads them (`key`, owr-s5-44). The web tests run in node (no DOM): the hook's
 * effect is pinned as source, its rule is run for real.
 */

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('gh-b-12 (B34) — the floor reads the departments only once someone is signed in', () => {
  it('nobody signed in (or a PIN to change) is no person; a signed-in worker is', () => {
    expect(workingPersonOf(null)).toBeNull()
    expect(workingPersonOf({ worker: { id: 'w-petra' }, pinMustChange: true })).toBeNull()
    expect(workingPersonOf({ worker: { id: 'w-petra' }, pinMustChange: false })).toBe('w-petra')
  })

  it('the department window gives both its reads the client only with a person', () => {
    const head = src('./frame/phone-head.ts')
    expect(head).toContain('const { departments } = useDepartments(person ? api : null, { locale, key: person })')
    expect(head).toContain('const { departments: inBase } = useDepartments(person ? api : null, { locale: floor ? baseLocaleOf(floor) : locale, key: person })')
    expect(head).not.toMatch(/useDepartments\(api,/)
  })

  it('no client is no read (the fixed table), and a new person reads again', () => {
    const hook = src('../lib/department/use-departments.ts')
    expect(hook).toContain('  useEffect(() => {\n    if (!api) return\n')
    expect(hook).toContain('  }, [api, key])')
  })

  it('the host stands on every floor page, sign-in and enrol too, with the working person', () => {
    expect(src('./FloorApp.tsx')).toContain('<PhoneHeadHost api={api} person={workingPersonOf(me)} on={phoneOn}')
    expect(src('./frame/PhoneHeadHost.tsx')).toContain('useDepartmentPickWith({ api, online, sessionEnded, locale, person, leader, warehouse }')
  })
})
