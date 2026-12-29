import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import type { Department } from '../../../lib/department/model'
import { CATALOGUE, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { getEmployeeDepartments, type EmployeeFacts } from './api'
import { LIA_RECORD, PEOPLE, UNITS } from './fixtures'
import { RoleMeaning } from '../../../lib/role-name/RoleMeaning'
import { chainOf, roleOf, structureHref, termsOf, treeOf } from './model'
import { PersonProfileView } from './view/PersonProfileView'
import { NewRoleWindow } from './view/NewRoleWindow'
import { UnitProfileView } from './view/UnitProfileView'

/**
 * owr-s3-fin3 — the finish audit 2026-12-03 row 6, "Way B" (the lead's pick): the departments a person can work in are their own fact
 * (EmployeeDepartment), and the person who may change them (people.employees.manage) presses them on and off on the profile as the
 * prototype draws it (org.js:177: a button for every open department, in its tone, pressed for the ones the person can work in; org.js:328
 * one press turns one on or off). A reader without the right sees the chips. Made-up data (./fixtures.ts).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
// The DS Modal opens only in a browser (null until hydrated, then a portal), so a static render is ''. Here it draws in place (as
// areas/warehouse/shipments/window/window-frame.vitest.test.ts does): its name block, body and foot.
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const { createElement: e } = await import('react')
  const Modal = (props: Record<string, unknown>) => {
    const { open, title, subtitle, footer, children } = props as { open: boolean; title?: unknown; subtitle?: unknown; footer?: unknown; children?: unknown }
    if (!open) return null
    return e('div', { role: 'dialog' }, e('div', null, title as never, subtitle as never), e('div', null, children as never), footer != null ? e('div', null, footer as never) : null)
  }
  return { ...actual, Modal }
})

const tree = treeOf(UNITS, PEOPLE)
const CUTTING: Department = { no: 2, tone: 'orange', icon: 'scissors', name: 'Cutting', shortName: 'Cutting', id: 'd-cut' }
const STITCHING: Department = { no: 4, tone: 'cyan', icon: 'shirt', name: 'Stitching', shortName: 'Stitching', id: 'd-stitch' }
const PACKING: Department = { no: 6, tone: 'yellow', icon: 'package', name: 'Packing', shortName: 'Packing', id: 'd-pack' }
const FACTS = (onFloor: boolean): EmployeeFacts => ({ id: 'e-omar', name: 'Omar Ortis', site: { id: 'site-a1' }, jobRole: 'Worker', locale: 'en', startDate: '2024-03-01', phone: null, status: 'ACTIVE', version: 1, onLoan: false, onFloor })
const omar = PEOPLE.find((each) => each.employeeId === 'e-omar')!
const section = (over: Record<string, unknown>, onFloor = true) => {
  const html = render(
    createElement(PersonProfileView, {
      model: { path: '/w/demo/people/structure', tab: 'overview', state: 'ready', problem: null, row: omar, line: [tree.byId.get('t-noor')!.unit], boss: null, facts: FACTS(onFloor), factsProblem: null, phone: false, history: { rows: null, problem: null }, edit: true, move: false, notice: null, ...over },
    }),
  )
  const at = html.indexOf('id="can-work-in"')
  return html.slice(html.lastIndexOf('<section', at), html.indexOf('</section>', at) + 10)
}
const buttonsOf = (html: string) =>
  [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)]
    .filter((m) => /class="[^"]*\bfw-fs-dept\b/.test(m[1]!))
    .map((m) => {
      const classes = /class="([^"]*)"/.exec(m[1]!)?.[1] ?? ''
      return { words: textOf(m[2]!), pressed: /aria-pressed="true"/.test(m[1]!), on: /\bis-on\b/.test(classes), tone: /fw-dept-tone-(\w+)/.exec(classes)?.[1] }
    })

describe('owr-s3-fin3 (Way B; org.js:177): the departments as buttons for the person who may press them', () => {
  it('every open department a button in its tone; the ones the person can work in pressed (the solid step); no count, no chips', () => {
    const html = section({ canWorkIn: [CUTTING], departmentsOffered: [CUTTING, STITCHING, PACKING] })
    expect(buttonsOf(html)).toEqual([
      { words: 'Cutting', pressed: true, on: true, tone: 'orange' },
      { words: 'Stitching', pressed: false, on: false, tone: 'cyan' },
      { words: 'Packing', pressed: false, on: false, tone: 'yellow' },
    ])
    expect(html).not.toContain('fw-dept-chip')
  })

  it('a person of the floor with none: the buttons under "No department is chosen yet."; while a press saves they wait', () => {
    const html = section({ canWorkIn: [], departmentsOffered: [CUTTING, STITCHING], departmentsBusy: true })
    expect(textOf(html)).toContain('No department is chosen yet.')
    expect(buttonsOf(html).map((button) => button.pressed)).toEqual([false, false])
    expect([...html.matchAll(/<button([^>]*)>/g)].filter((m) => /\bfw-fs-dept\b/.test(m[1]!) && /disabled=""/.test(m[1]!))).toHaveLength(2)
  })

  it('an office person with none: "This person does not work on the floor." and no button (P draws no row); a reader without the right: the chips', () => {
    const office = section({ canWorkIn: [], departmentsOffered: [CUTTING, STITCHING] }, false)
    expect(textOf(office)).toContain('This person does not work on the floor.')
    expect(buttonsOf(office)).toEqual([])
    const reader = section({ canWorkIn: [CUTTING], departmentsOffered: null })
    expect(buttonsOf(reader)).toEqual([])
    expect(reader).toContain('fw-dept-chip fw-dept-tone-orange')
  })

  it('the read: the departments in force, what is offered, whether the reader may change them; the page presses one at a time', async () => {
    const row = { id: 'd-cut', number: 2, name: 'Cutting', shortName: 'Cutting', nameI18n: {}, tone: 'orange', icon: 'scissors' }
    let asked = ''
    const api = { get: async (path: string, options: { schema: { parse: (value: unknown) => unknown } }) => ((asked = path), options.schema.parse({ departments: [row], offered: [row], may: { change: true } })) } as unknown as ApiClient
    expect(await getEmployeeDepartments(api, 'e-omar')).toEqual({ departments: [row], offered: [row], may: { change: true } })
    expect(asked).toBe('/people/employees/e-omar/departments')
    const page = source('./StructurePage.tsx')
    expect(page).toContain('const next = now.includes(departmentId) ? now.filter((id) => id !== departmentId) : [...now, departmentId]')
    expect(page).toContain('setDepartments(await putEmployeeDepartments(api, employeeId, next))')
    expect(source('./structure.css')).toMatch(/\.nds-btn\.fw-fs-dept\.is-on \{\s*background: var\(--fw-dept-solid, var\(--fw-dept-fg\)\);/)
  })
})

describe('owr-s3-fin3 row 12 (org.js:150): a row of the unit\'s Work tab', () => {
  const work = (rows: typeof LIA_RECORD.work) =>
    render(
      createElement(UnitProfileView, {
        model: { path: '/w/demo/people/structure', prefix: '/w/demo', tab: 'work', state: 'ready', problem: null, node: tree.byId.get('t-lia')!, record: { ...LIA_RECORD, work: rows }, chain: chainOf(tree, 't-lia'), history: { rows: [], problem: null }, manage: false, people: false, addPerson: false, notice: null },
      }),
    )
  const row = { orderId: 'order-105', number: 'SO-2026-0105', customerCode: 'C-BETA', state: 'IN_PRODUCTION' }

  it('the picture, "number · subject", "customer · life (· the department now) · teams", the Late flag', () => {
    const html = work([{ ...row, subject: 'Race suits 2027', customerName: 'Brand Beta', late: true, now: 'Cutting', teams: [{ name: 'Team Lia', inCharge: false, share: null }, { name: 'Team Noor', inCharge: true, share: null }] }])
    const text = textOf(html)
    expect(text).toContain('SO-2026-0105 · Race suits 2027')
    expect(text).toContain('Brand Beta · In production · Cutting · Team Lia + Team Noor together · Team Noor is in charge')
    expect(text).toContain('Late')
    expect(html).toContain('fw-rpic')
    expect(html).not.toContain('C-BETA')
  })

  it('one team: its name; teams that split the baskets: each with its share; not late: no flag', () => {
    expect(textOf(work([{ ...row, subject: null, customerName: 'Brand Beta', late: false, now: null, teams: [{ name: 'Team Lia', inCharge: true, share: null }] }]))).toContain('Brand Beta · In production · Team Lia')
    expect(textOf(work([{ ...row, subject: null, customerName: 'Brand Beta', late: false, now: null, teams: [{ name: 'Team Lia', inCharge: true, share: 4 }, { name: 'Team Noor', inCharge: false, share: 1 }] }]))).toContain('Team Lia: 4 baskets · Team Noor: 1 basket')
    expect(textOf(work([{ ...row, subject: null, customerName: 'Brand Beta', late: false, now: null, teams: [] }]))).not.toContain('Late')
  })

  it('an older read (no name): the code and the state chip, as before', () => {
    const html = work([row])
    expect(textOf(html)).toContain('C-BETA')
    expect(html).toContain('data-life="IN_PRODUCTION"')
  })
})

describe('owr-s3-fin3 row 8 (org.js:174-175, :259, :325-326): the Role section and "A new role"', () => {
  const roleSection = (over: Record<string, unknown>) => {
    const html = render(
      createElement(PersonProfileView, {
        model: { path: '/w/demo/people/structure', tab: 'overview', state: 'ready', problem: null, row: omar, line: [tree.byId.get('t-noor')!.unit], boss: null, facts: FACTS(true), factsProblem: null, phone: false, history: { rows: null, problem: null }, edit: true, move: false, notice: null, ...over },
        actions: { onRetry: () => {}, onEdit: () => {}, onMove: () => {}, onDismissNotice: () => {}, onRole: () => {}, onNewRole: () => {} },
      }),
    )
    const at = html.indexOf('id="role"')
    return html.slice(html.lastIndexOf('<section', at), html.indexOf('</section>', at) + 10)
  }
  const ROLES = [
    { key: 'production', name: 'Worker', description: 'Works on baskets.', system: true, basedOn: null },
    { key: 'maintenance', name: 'Maintenance', description: 'Keeps the machines running.', system: true, basedOn: null },
    { key: 'custom.machine-technician', name: 'Machine technician', description: 'Fixes the sewing machines.', system: false, basedOn: 'maintenance' },
  ]

  it('the meaning after the name: a ready-made role its description; the office\'s own adds what it is like; an unknown word none', () => {
    const own = (like: string) => `Your own role. Its rights are like: ${like}.`
    const said = (locale: 'en' | 'it', name: string, roles: typeof ROLES | null = ROLES) =>
      textOf(renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(RoleMeaning, { role: roleOf(roles, name), own })))).trim()
    expect(said('en', 'worker')).toBe('Works on baskets.')
    expect(said('en', 'Machine technician')).toBe('Fixes the sewing machines. Your own role. Its rights are like: Maintenance.')
    expect(said('en', 'Cutter')).toBe('')
    expect(said('en', 'Worker', null)).toBe('')
    // A ready-made role is said in the reader's language, whatever the server keeps.
    const kept = [{ key: 'team_leader', name: 'Team leader', description: 'Kept in English.', system: true, basedOn: null }]
    expect(said('it', 'Team leader', kept)).toBe(CATALOGUE.it.admin!['roles.system.team_leader.description'])
    expect(textOf(roleSection({ roleMeaning: 'Works on baskets.' }))).toContain('Worker. Works on baskets.')
  })

  it('the reader who may change the person and read the roles: "Change the role" in place and "A new role…"; no button to Edit the profile', () => {
    const html = roleSection({ roles: ['Maintenance', 'Worker'], newRole: true })
    expect(textOf(html)).toContain('Change the role')
    expect(html).toMatch(/<select[^>]*aria-label="The role of Omar Ortis"/)
    expect([...html.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1])).toEqual(['Maintenance', 'Worker'])
    expect(textOf(html)).toContain('A new role…')
    expect(textOf(html)).not.toContain('Change the role…')
  })

  it('without the roles list: today\'s "Change the role…" (Edit the profile); without roles.manage: no "A new role…"; a reader who may not edit: neither', () => {
    expect(textOf(roleSection({ roles: null, newRole: true }))).toContain('Change the role…')
    expect(textOf(roleSection({ roles: ['Worker'], newRole: false }))).not.toContain('A new role…')
    const read = textOf(roleSection({ edit: false, roles: ['Worker'], newRole: true }))
    expect(read).not.toContain('A new role…')
    expect(read).not.toContain('Change the role')
  })

  it('the window: the design\'s words, the roles it may be like, Cancel · Make the role; a refusal in words', () => {
    const actions = { onName: () => {}, onLike: () => {}, onDoes: () => {}, onMake: () => {}, onClose: () => {} }
    const model = { templates: [{ key: 'production', name: 'Worker' }, { key: 'maintenance', name: 'Maintenance' }], readProblem: null, name: '', like: 'production', does: '', said: { key: 'role.new.taken' }, busy: false }
    const text = textOf(render(createElement(NewRoleWindow, { model, actions })))
    for (const words of ['A new role', 'Your own word for a job.', 'The name of the role', 'Its rights in the software are like', 'What this role does (not needed)', 'A role is a word. What a person may open and change comes from the role it is like.', 'Make the role', 'This role is there already. Type another name.'])
      expect(text).toContain(words)
    expect(render(createElement(NewRoleWindow, { model: null, actions }))).toBe('')
  })

  it('on Admin\'s own command (no new rights path): the copyable ready-made roles, the fresh code first, POST /auth/roles with what it does; then the person takes it', () => {
    const hook = source('./use-new-role.ts')
    expect(hook).toContain("from '../../admin/roles/new-role/api'")
    expect(hook).toContain('template.copyable')
    expect(hook.indexOf('fresh.ensureFresh(')).toBeLessThan(hook.indexOf('createRole(api,'))
    expect(hook).toContain('description: does')
    expect(hook).toContain('args.onMade(name)')
    expect(source('../../admin/roles/new-role/api.ts')).toContain('description?: string')
    // Edit the profile keeps "The role" (org.js:249) without the link to Admin › Roles
    expect(source('./view/StructureWindows.tsx')).not.toContain('newRoleHref')
  })
})

describe('owr-s3-fin3 row 19 (org.js:295): a team made on the Teams page lands on its People tab with "X is made. Add its people now."', () => {
  it('the address carries made=1 once; the page says it when the unit is read and drops the term', () => {
    const href = structureHref('/w/demo/people/structure', { unit: 'u-new', tab: 'people', made: true })
    expect(href).toBe('/w/demo/people/structure?unit=u-new&tab=people&made=1')
    expect(termsOf(new URL(`https://x${href}`).searchParams)).toMatchObject({ unit: 'u-new', tab: 'people', made: true })
    expect(termsOf(new URLSearchParams('made=1')).made).toBe(false)
    const page = source('./StructurePage.tsx')
    expect(page).toContain("setNotice({ key: 'notice.made', params: { name: unit.value.name } })")
    expect(source('../../production/teams/TeamsPage.tsx')).toContain("{ unit: id, tab: 'people', made: true }")
  })
})
