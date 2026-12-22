import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { DEPARTMENT_WORKS } from '@nexus/factory-domain/production/departments/ready'
import { describe, expect, it } from 'vitest'
import { departmentIconOf } from '../../../../../lib/department/icons'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { DEPT_ROWS } from '../route/fixtures'
import { deptLooksOf } from '../route/model'
import { orderDepartments } from './departments-api'
import { goesOnFloor, MANAGE_RIGHT, manageRowsOf, mayManage, nameProblemOf, orderAfterMove, renameOf, withDepartment } from './manage'
import { refusalOf } from './model'
import { ManageDepartments, ManageSwitch, type ManageViewModel } from './view/ManageDepartments'

/**
 * owb-pd6 step 6.3 (S4; design plan § 5x) — Manage inside the route builder: the switch only for production.departments.manage, a floor
 * department (`floorReady`) has no rename and no lock ("on the floor"), a closed one opens again, the name rules (a name is needed,
 * the same name twice is refused, case not counted), and the server's refusals said in words. Written, not run (Owner rule).
 * owr-s4-6b (6.5, D4): ↑ ↓ on every row (Alt + ↑ / Alt + ↓), one `PUT /production/departments/order` per move with every department
 * once at its version, the answer taken as the list, a refusal said in words and the list read again; the icons of the server's turn.
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const looks = deptLooksOf(DEPT_ROWS, 'en')
const words = (locale: (typeof LOCALES)[number]) => CATALOGUE[locale]['products-route'] ?? {}
const has = (locale: (typeof LOCALES)[number], key: string) => key in words(locale) || (`${key}_one` in words(locale) && `${key}_other` in words(locale))
const read = (file: string) => readFileSync(join(HERE, file), 'utf8')

const view = (over: Partial<ManageViewModel> = {}): ManageViewModel => ({ rows: manageRowsOf(looks, new Set()), drafts: {}, works: {}, newName: '', newWork: '', addHeld: null, busy: false, problem: null, done: null, ...over })
const actions = { onDraft: () => undefined, onRename: () => undefined, onLock: () => undefined, onMove: () => undefined, onWork: () => undefined, onSaveWork: () => undefined, onNewName: () => undefined, onNewWork: () => undefined, onAddDepartment: () => undefined }

describe('who sees Manage', () => {
  it('only production.departments.manage: the designer and sales have no switch', () => {
    expect(mayManage((permission) => permission === MANAGE_RIGHT)).toBe(true)
    expect(mayManage((permission) => permission === 'product.routing.manage')).toBe(false)
    expect(mayManage(() => false)).toBe(false)
  })

  it('the window draws the switch only with the right and a host that keeps the departments; the tab passes the right', () => {
    const window = read('RouteBuilderWindow.tsx')
    expect(window).toContain('const manageable = mayManage && onDepartments !== undefined')
    expect(window).toContain('manageSwitch={manageable ? <ManageSwitch on={manage} onChange={setManage} /> : undefined}')
    expect(window).toContain('manageable && manage ? (')
    expect(read('../route/RouteContainer.tsx')).toContain('mayManage={mayManage(can)}')
  })

  // owb-pd-lm10 (LOOK MATCH, prototype `rbManage`): a button that stays pressed, not a switch.
  it('Manage is a button that says whether it is pressed, with its word', () => {
    const off = render(createElement(ManageSwitch, { on: false, onChange: () => undefined }))
    expect(off).toContain('aria-pressed="false"')
    expect(off).not.toContain('role="switch"')
    expect(textOf(off)).toContain('Manage')
    expect(render(createElement(ManageSwitch, { on: true, onChange: () => undefined }))).toContain('aria-pressed="true"')
  })

  // owr-s4-11 (look SP-11, prototype v2.css:802): pressed, Manage stays outlined with the primary's soft tint — never the DS's filled button.
  it('Manage pressed is outlined with the primary\'s tint (builder.css), not the DS engaged fill', () => {
    const on = render(createElement(ManageSwitch, { on: true, onChange: () => undefined }))
    const button = on.match(/<button[^>]*>/)?.[0] ?? ''
    expect(button).toContain('fw-rb-manage')
    expect(button).not.toMatch(/class="[^"]*\bon\b/)
    expect(read('view/ManageDepartments.tsx')).not.toContain('active={on}')
    const css = read('builder.css')
    expect(css).toMatch(/\.nds-btn\.fw-rb-manage\[aria-pressed='true'\] \{\s*background: var\(--nds-primary-soft\);\s*border-color: var\(--nds-primary\);\s*color: var\(--nds-primary\);/)
  })

  // owr-s4-11 (look SP-11, prototype deptAdd): Add is solid; a press without a name says the design's words under the list.
  it('Add is held only while a write runs; a press without a name, or with a taken one, says why', () => {
    const window = read('RouteBuilderWindow.tsx')
    expect(window).toContain("addHeld: manageBusy ? { key: 'held.busy' } : null,")
    expect(window).toContain("const refused = newName.trim() ? nameProblemOf(newName, looks, null) : { key: 'manage.nameFirst' }")
    const html = render(createElement(ManageDepartments, { model: view({ addHeld: null }), actions }))
    const add = html.match(/<button[^>]*>(?:(?!<\/button>).)*Add<\/button>/s)?.[0] ?? ''
    expect(add).not.toBe('')
    expect(add).not.toContain('aria-disabled')
    expect(textOf(render(createElement(ManageDepartments, { model: view({ addHeld: null, problem: { key: 'manage.nameFirst' } }), actions })))).toContain('Type the name of the new department first.')
  })
})

describe('what each row allows', () => {
  const rows = manageRowsOf(looks, new Set(['dept-9']))

  it('a floor department keeps its name and has no lock; the others are renamed and close; a closed one opens again, is not renamed', () => {
    const cutting = rows.find((row) => row.id === 'dept-2')!
    expect(cutting).toMatchObject({ floorReady: true, rename: false, lock: false })
    expect(rows.find((row) => row.id === 'dept-7')).toMatchObject({ floorReady: false, rename: true, lock: true })
    expect(rows.find((row) => row.id === 'dept-9')!.fresh).toBe(true)
    const closed = manageRowsOf(deptLooksOf(DEPT_ROWS.map((row) => (row.id === 'dept-8' ? { ...row, status: 'CLOSED' as const } : row)), 'en'), new Set())
    expect(closed.find((row) => row.id === 'dept-8')).toMatchObject({ closed: true, rename: false, lock: true })
  })

  // owb-pd-lm14 (LOOK MATCH, the S4 lead's yes): the prototype draws no "+" on a department row while Manage is pressed.
  it('drawn while managing: no "+ Add … to the route" on any department row (only "+ Add" of a new department)', () => {
    const html = render(createElement(ManageDepartments, { model: view(), actions }))
    expect(html).not.toMatch(/to the route/)
    expect(textOf(html)).toContain('Add')
  })

  it('drawn: "on the floor" on the six, no name field and no lock on them; a lock and a name field on the three others', () => {
    const html = render(createElement(ManageDepartments, { model: view(), actions }))
    // The tag on each floor department (the hint above the list says the words once more).
    expect(html.match(/>on the floor</g)?.length).toBe(6)
    expect(html.match(/aria-label="Close the department /g)?.length).toBe(3)
    expect(html.match(/aria-label="The name of the department /g)?.length).toBe(3)
    expect(html).not.toContain('aria-label="Close the department Cutting"')
    expect(html).not.toContain('aria-label="The name of the department Cutting"')
    // owb-pd-lm14: while managing no department row goes into the route (the prototype: Manage off for that).
    expect(html.match(/aria-label="Add [^"]+ to the route"/g)).toBeNull()
  })

  // owr-s4-17 (moved pin): since owr-s4-11 Add is the design's SOLID button (prototype prod.js:317 `btn({ act:'deptAdd', label:'Add' })`) and a
  // press without a name says why (prod.js:338 `sayBad('Type the name of the new department first.')`, the test above) — only a running
  // write holds it, with its words.
  it('Add is held with words only while a write runs', () => {
    const html = render(createElement(ManageDepartments, { model: view({ addHeld: { key: 'held.busy' } }), actions }))
    const add = html.match(/<button[^>]*>(?:(?!<\/button>).)*Add<\/button>/s)?.[0] ?? ''
    expect(add).toContain('aria-disabled="true"')
    expect(add).toContain('aria-description="Working on it…"')
  })
})

describe('the name rules and the refusals in words', () => {
  it('a name is needed; the same name twice is refused (long or short name, case not counted); a department may keep its own', () => {
    expect(nameProblemOf('   ', looks, null)).toEqual({ key: 'refusal.NAME_EMPTY' })
    expect(nameProblemOf('cutting', looks, null)).toEqual({ key: 'refusal.NAME_TAKEN' })
    expect(nameProblemOf('PRODUCT DESIGN', looks, null)).toEqual({ key: 'refusal.NAME_TAKEN' })
    expect(nameProblemOf('Design', looks, 'dept-7')).toBeNull()
    expect(nameProblemOf('Embroidery', looks, null)).toBeNull()
  })

  it('the server\'s refusals (NAME_EMPTY, NAME_TAKEN, FLOOR_FIXED, a stale version) are said in this web\'s words, in both languages', () => {
    expect(refusalOf({ kind: 'invalid', code: 'validation_failed', issues: [{ code: 'NAME_EMPTY' }] })).toEqual({ key: 'refusal.NAME_EMPTY' })
    expect(refusalOf({ kind: 'conflict', code: 'conflict', issues: [{ path: 'name/NAME_TAKEN' }] })).toEqual({ key: 'refusal.NAME_TAKEN' })
    expect(refusalOf({ kind: 'conflict', code: 'FLOOR_FIXED' })).toEqual({ key: 'refusal.FLOOR_FIXED' })
    expect(refusalOf({ kind: 'conflict', code: 'conflict' })).toEqual({ key: 'problem.conflict' })
    // pd1 (PR #2054) puts the code at `refusal/<code>`; a closed department is opened before a rename; the DEPT-n code may be taken.
    expect(refusalOf({ kind: 'conflict', code: 'conflict', issues: [{ path: 'refusal/CLOSED' }] })).toEqual({ key: 'refusal.CLOSED' })
    expect(refusalOf({ kind: 'conflict', code: 'conflict', issues: [{ path: 'refusal/CODE_TAKEN' }] })).toEqual({ key: 'refusal.CODE_TAKEN' })
    for (const locale of LOCALES) for (const key of ['refusal.NAME_EMPTY', 'refusal.NAME_TAKEN', 'refusal.FLOOR_FIXED', 'refusal.CLOSED', 'refusal.CODE_TAKEN', 'problem.conflict']) expect(has(locale, key), `${locale} ${key}`).toBe(true)
  })

  it('a refusal is shown under the list in words', () => {
    const html = render(createElement(ManageDepartments, { model: view({ problem: { key: 'refusal.NAME_TAKEN' } }), actions }))
    expect(textOf(html)).toContain('This name is used by another department.')
    const italian = render(createElement(ManageDepartments, { model: view({ problem: { key: 'refusal.FLOOR_FIXED' } }), actions }), 'it')
    expect(textOf(italian)).toContain('il nome resta e non si può chiudere')
  })
})

describe('what happens here', () => {
  const embroidery = { id: 'dept-10', number: 10, name: 'Embroidery', shortName: 'Embroidery', tone: 'red', icon: 'pin', status: 'ACTIVE' as const, workCentreKind: 'ASSEMBLY', floorReady: false, seq: 100, version: 1 }
  const withOne = deptLooksOf([...DEPT_ROWS, embroidery], 'en')

  it('is known for the ready departments and may be said of one made by hand; a closed one says nothing', () => {
    expect(manageRowsOf(looks, new Set()).every((row) => row.work === null)).toBe(true)
    expect(manageRowsOf(withOne, new Set()).find((row) => row.id === 'dept-10')!.work).toBe('OTHER')
    // typed by hand under a ready number of another kind: it may still be put right
    const wrong = deptLooksOf([{ ...embroidery, id: 'dept-6b', number: 6, name: 'Packing', shortName: 'Packing' }], 'en')
    expect(manageRowsOf(wrong, new Set())[0]!.work).toBe('OTHER')
    expect(manageRowsOf(deptLooksOf([{ ...embroidery, status: 'CLOSED' as const }], 'en'), new Set())[0]!.work).toBeNull()
  })

  it('asks it of a new department, and says before Add that one the floor works with keeps its name and stays open', () => {
    const html = render(createElement(ManageDepartments, { model: view(), actions }))
    expect(textOf(html)).toContain('What happens here?')
    expect(textOf(html)).not.toContain('it cannot be closed')
    expect(textOf(render(createElement(ManageDepartments, { model: view({ newWork: 'CHECK' }), actions })))).toContain('its name stays and it cannot be closed')
    expect(textOf(render(createElement(ManageDepartments, { model: view({ newWork: 'OTHER' }), actions })))).toContain('You can still change its name or close it')
    expect([goesOnFloor('CHECK'), goesOnFloor('PACKING'), goesOnFloor('OTHER')]).toEqual([true, true, false])
    expect(read('RouteBuilderWindow.tsx')).toContain("setManageProblem({ key: 'manage.work.first' })")
  })

  it('another answer in a row waits for Save, with what it means', () => {
    const rows = manageRowsOf(withOne, new Set())
    const save = /<button[^>]*>(?:(?!<\/button>).)*Save<\/button>/s
    expect(render(createElement(ManageDepartments, { model: view({ rows }), actions }))).not.toMatch(save)
    const chosen = render(createElement(ManageDepartments, { model: view({ rows, works: { 'dept-10': 'SEWING' } }), actions }))
    expect(chosen).toMatch(save)
    expect(textOf(chosen)).toContain('its name stays and it cannot be closed')
  })

  it('a refusal names what stands in the way, in both languages', () => {
    const refusal = refusalOf({ kind: 'conflict', code: 'conflict', issues: [{ path: 'refusal/WORK_BASKETS', message: 'Baskets stand …' }, { path: 'refusal/names', message: 'BK-0007, BK-0008' }] })
    expect(refusal).toEqual({ key: 'refusal.WORK_BASKETS', params: { names: 'BK-0007, BK-0008' } })
    for (const locale of LOCALES) for (const code of ['WORK_CLOSED', 'WORK_READY', 'WORK_BASKETS', 'WORK_ORDERS', 'WORK_ROUTES', 'WORK_RATES', 'WORK_LAST']) expect(has(locale, `refusal.${code}`), `${locale} ${code}`).toBe(true)
    expect(textOf(render(createElement(ManageDepartments, { model: view({ problem: refusal }), actions }), 'it'))).toContain('BK-0007, BK-0008')
  })
})

describe('what is sent and kept', () => {
  it('a rename: in English the base name and its short name; in Italian the Italian name, the others kept', () => {
    const row = { ...DEPT_ROWS[0]!, nameI18n: { ur: 'ڈیزائن' } }
    expect(renameOf(row, '  Product development  ', 'en')).toEqual({ name: 'Product development', shortName: 'Product development' })
    expect(renameOf(row, 'Sviluppo prodotto', 'it')).toEqual({ nameI18n: { ur: 'ڈیزائن', it: 'Sviluppo prodotto' } })
  })

  it('the server\'s answer replaces the department where it was, or adds a new one, in the factory\'s order', () => {
    const renamed = withDepartment(DEPT_ROWS, { ...DEPT_ROWS[0]!, name: 'Product development', shortName: 'Development', version: 2 })
    expect(renamed).toHaveLength(9)
    expect(renamed[0]).toMatchObject({ id: 'dept-7', shortName: 'Development', version: 2 })
    const added = withDepartment(DEPT_ROWS, { id: 'dept-10', number: 10, name: 'Embroidery', shortName: 'Embroidery', tone: 'red', icon: 'circle-dot', status: 'ACTIVE', workCentreKind: 'ASSEMBLY', floorReady: false, seq: 10, version: 1 })
    expect(added.at(-1)!.id).toBe('dept-10')
  })

  // owr-s4-6b (owr-s4-5 step 4, C2): was "the server's icon circle-dot" — a new department takes its icon by turn of seven now.
  it('a department made here gets the server\'s icon of the turn (layers, boxes, pin, scissors, hand, ruler, flag): each is drawn', () => {
    for (const icon of ['layers', 'boxes', 'pin', 'scissors', 'hand', 'ruler', 'flag', 'circle-dot']) expect(departmentIconOf(icon), icon).not.toBeNull()
  })
})

describe('owr-s4-6b (D4): the factory\'s order — ↑ ↓ on every row, one PUT per move', () => {
  it('↑ on every row but the first, ↓ on every row but the last (closed ones too: they keep a place)', () => {
    const rows = manageRowsOf(looks, new Set())
    expect(rows[0]).toMatchObject({ id: 'dept-7', up: false, down: true })
    expect(rows.at(-1)).toMatchObject({ id: 'dept-6', up: true, down: false })
    expect(rows.slice(1, -1).every((row) => row.up && row.down)).toBe(true)
    const closed = manageRowsOf(deptLooksOf(DEPT_ROWS.map((row) => (row.id === 'dept-6' ? { ...row, status: 'CLOSED' as const } : row)), 'en'), new Set())
    expect(closed.at(-1)).toMatchObject({ id: 'dept-6', closed: true, up: true, down: false })
  })

  it('a move sends the whole order: every department once (closed ones too), each at its version; the moved one a place up or down', () => {
    const up = orderAfterMove(looks, 'dept-2', -1)!
    expect(up.map((entry) => entry.id)).toEqual(['dept-7', 'dept-2', 'dept-1', 'dept-8', 'dept-3', 'dept-4', 'dept-9', 'dept-5', 'dept-6'])
    expect(up.every((entry) => entry.version === 1)).toBe(true)
    expect(new Set(up.map((entry) => entry.id)).size).toBe(DEPT_ROWS.length)
    const down = orderAfterMove(looks, 'dept-7', 1)!
    expect(down.slice(0, 2).map((entry) => entry.id)).toEqual(['dept-1', 'dept-7'])
    // a row read without a version is sent at 1, as a rename is
    const unversioned = deptLooksOf(DEPT_ROWS.map((row) => (row.id === 'dept-5' ? { ...row, version: undefined } : row)), 'en')
    expect(orderAfterMove(unversioned, 'dept-5', 1)!.find((entry) => entry.id === 'dept-5')!.version).toBe(1)
    const stale = deptLooksOf(DEPT_ROWS.map((row) => (row.id === 'dept-4' ? { ...row, version: 7 } : row)), 'en')
    expect(orderAfterMove(stale, 'dept-3', 1)!.find((entry) => entry.id === 'dept-4')!.version).toBe(7)
  })

  it('nothing to send: the first up, the last down, an id no department has', () => {
    expect(orderAfterMove(looks, 'dept-7', -1)).toBeNull()
    expect(orderAfterMove(looks, 'dept-6', 1)).toBeNull()
    expect(orderAfterMove(looks, 'dept-40', 1)).toBeNull()
  })

  it('PUT /production/departments/order { order } with its own key; the answer is the list again, by seq', async () => {
    const calls: { method: string; path: string; init: { body?: unknown; idempotencyKey?: string } }[] = []
    const answer = { departments: [{ ...DEPT_ROWS[0]!, seq: 20 }, { ...DEPT_ROWS[1]!, seq: 10 }] }
    const api = {
      request: async (method: string, path: string, init: { body?: unknown; idempotencyKey?: string; schema: { parse: (value: unknown) => unknown } }) => (calls.push({ method, path, init }), init.schema.parse(answer)),
    } as unknown as Parameters<typeof orderDepartments>[0]
    const order = orderAfterMove(looks, 'dept-1', -1)!
    const rows = await orderDepartments(api, order)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ method: 'PUT', path: '/production/departments/order', init: { body: { order } } })
    expect(calls[0]!.init.idempotencyKey).toBeTruthy()
    expect(rows.map((row) => `${row.id} ${row.seq}`)).toEqual(['dept-1 10', 'dept-7 20'])
  })

  it('the window: ONE PUT per move with the answer as the list; a refusal in words, then the list read again', () => {
    const window = read('RouteBuilderWindow.tsx')
    expect(window).toContain('const order = orderAfterMove(looks, departmentId, delta)')
    expect(window).toContain('const rows = await orderDepartments(api, order)')
    expect(window).toContain('onDepartments(rows)')
    expect(window).toContain('setManageProblem(refusalOf(error))')
    expect(window).toContain('readDepartments(api).then(')
    expect(window).toContain('onMove: (departmentId, delta) => void move(departmentId, delta),')
  })

  it('drawn: ↑ ↓ end every row, named for it; the first\'s ↑ and the last\'s ↓ are held; a write running holds them all', () => {
    const html = render(createElement(ManageDepartments, { model: view(), actions }))
    const tag = (markup: string, label: string) => markup.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? ''
    expect(html.match(/aria-label="Move the department [^"]+ up"/g)?.length).toBe(DEPT_ROWS.length)
    expect(html.match(/aria-label="Move the department [^"]+ down"/g)?.length).toBe(DEPT_ROWS.length)
    expect(tag(html, 'Move the department Design up')).toContain('disabled')
    expect(tag(html, 'Move the department Packing down')).toContain('disabled')
    expect(tag(html, 'Move the department Design down')).not.toContain('disabled')
    expect(tag(html, 'Move the department Cutting up')).toContain('data-fw-move="dept-2:-1"')
    // in each row the arrows come after the lock, so they stand in one column (a floor department has no lock)
    const designRow = html.split('<li ').find((chunk) => chunk.includes('data-fw-move="dept-7:-1"'))!
    expect(designRow.indexOf('aria-label="Close the department Design"')).toBeGreaterThan(-1)
    expect(designRow.indexOf('aria-label="Close the department Design"')).toBeLessThan(designRow.indexOf('aria-label="Move the department Design up"'))
    const busy = render(createElement(ManageDepartments, { model: view({ busy: true }), actions }))
    for (const name of ['Design', 'Cutting', 'Packing']) for (const way of ['up', 'down']) expect(tag(busy, `Move the department ${name} ${way}`), `${name} ${way}`).toContain('disabled')
    expect(read('view/ManageDepartments.tsx')).toContain("if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return")
    // owr-s4-11 (look SP-11): the design's chevrons (its route rows' arrows), not the stemmed arrows
    expect(designRow).toContain('lucide-chevron-up')
    expect(designRow).toContain('lucide-chevron-down')
    expect(designRow).not.toContain('lucide-arrow-up')
  })

  // owr-s4-14c (look round 2 SP-10): the builder draws no ⓘ any more (the design has none); Alt + ↑ / Alt + ↓ still move a row.
  it('the server\'s order refusals in this web\'s words, in both languages; Alt + ↑ / Alt + ↓ still move a department (no ⓘ)', () => {
    for (const code of ['ORDER_TWICE', 'ORDER_UNKNOWN', 'ORDER_MISSING']) {
      expect(refusalOf({ kind: 'invalid', code: 'validation_failed', issues: [{ path: `refusal/${code}` }, { path: 'body/order/0194f0e2-1940-7000-8000-000000000d01' }] })).toEqual({ key: `refusal.${code}` })
      for (const locale of LOCALES) expect(has(locale, `refusal.${code}`), `${locale} ${code}`).toBe(true)
    }
    for (const locale of LOCALES) for (const key of ['manage.upOf', 'manage.downOf', 'manage.done.moved']) expect(has(locale, key), `${locale} ${key}`).toBe(true)
    expect(read('view/RouteBuilder.tsx')).not.toContain('builder.keys')
    expect(read('view/ManageDepartments.tsx')).toContain("if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return")
  })
})

describe('words', () => {
  it('every key Manage names exists in both languages', () => {
    const sources = ['manage.ts', 'view/ManageDepartments.tsx', 'RouteBuilderWindow.tsx'].map(read).join('\n')
    const keys = [...sources.matchAll(/['"`]((?:manage|refusal|builder|held)\.[A-Za-z_.]+[A-Za-z_])['"`]/g)].map((match) => match[1]!)
    const named = [...new Set([...keys, 'manage.done.added', 'manage.done.renamed', 'manage.done.closed', 'manage.done.opened', ...DEPARTMENT_WORKS.map((work) => `manage.work.${work}`)])]
    expect(named.length).toBeGreaterThan(15)
    for (const locale of LOCALES) expect(named.filter((key) => !has(locale, key)), locale).toEqual([])
  })
})
