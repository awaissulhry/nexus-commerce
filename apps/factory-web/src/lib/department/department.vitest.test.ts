import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readyDepartment } from '@nexus/factory-domain/production/departments/ready'
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { LOCALES } from '../i18n/locales'
import { CATALOGUE } from '../i18n/messages'
import { everyCase, render, textOf } from '../record-thread/parts/testing'
import { designScreen } from './fixtures'
import { DEPARTMENT_ICONS, departmentIconOf } from './icons'
import { DEPARTMENT_TONES, departmentByName, departmentByNo, departmentOfAnswer, departmentToneClass, departmentToneOf, FIXED_DEPARTMENTS, fixedDepartments, fixedShortOf, routeStepsOf, SEED_NAMES, stripColumnsOf, unknownDepartment, type Department } from './model'
import { readDepartments, resetDepartments, wantDepartments } from './use-departments'
import { DeptBar } from './view/DeptBar'
import { DeptChip } from './view/DeptChip'
import { DeptFlag } from './view/DeptFlag'
import { DeptStrip } from './view/DeptStrip'
import { departmentWordsFor } from './words'

/**
 * owb-b4 w4.2 (design § 5x, § 5zl, § 9; PL-schema § 2; the seed of owb-b1 a.6) — the department parts: the fixed table of the nine is
 * the seed's, every seeded icon id maps to a lucide icon and an unknown one draws a plain dot (never a crash), a tone the parts do not
 * know is slate, the server's answer becomes a department in the page's language, the route's step states, the strip's columns, and
 * the words in both languages. Made-up data only.
 * owr-s4-6b (6.5; pins moved to the new truth, never loosened): the chip as the design's stageChip — tinted, a SOLID number dot, the
 * short name, NO icon; the icons of the server's turn (boxes, pin, hand, flag); thirteen tones (indigo · brown · lime, D3) and the
 * fixed table's 7 · 8 · 9 in them; the solid step from the DS token (lib/dept-solid). Written, not run (Owner rule).
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const en = departmentWordsFor('en')
const nine = fixedDepartments(en)

afterEach(() => resetDepartments())

describe('the model', () => {
  it('the fixed table is the seed\'s nine in the design\'s tones: 1 Pattern ruler blue … 7 Design indigo, 8 Molding brown, 9 Assembly lime', () => {
    // owr-b-32 (32.6, pin moved; prototype js/prod.js:240 DEPTS): 7 Design pencil, 8 Molding droplet, 9 Assembly boxes (were pen-tool, cylinder, puzzle)
    expect(FIXED_DEPARTMENTS.map(({ no, icon, tone }) => `${no} ${icon} ${tone}`)).toEqual(['1 ruler blue', '2 scissors orange', '3 layers pink', '4 shirt cyan', '5 shield-check purple', '6 package yellow', '7 pencil indigo', '8 droplet brown', '9 boxes lime'])
    expect(nine.map((dept) => dept.shortName)).toEqual(['Pattern', 'Cutting', 'Patch & print', 'Stitching', 'Quality', 'Packing', 'Design', 'Molding', 'Assembly'])
    expect(nine[2]).toMatchObject({ no: 3, name: 'Patchwork & printing', shortName: 'Patch & print', id: null })
    expect(fixedDepartments(departmentWordsFor('it'))[1]!.shortName).toBe('Taglio')
  })

  it('every seeded icon id is a lucide icon; an unknown id (or an object key) is none — the part draws a plain dot', () => {
    for (const { icon } of FIXED_DEPARTMENTS) expect(departmentIconOf(icon), icon).toBe(DEPARTMENT_ICONS[icon])
    for (const id of ['hand-stitch', 'needle', '', null, undefined, 'toString', '__proto__']) expect(departmentIconOf(id), String(id)).toBeNull()
  })

  // owr-b-32 (32.6, look S5 W-4 (3); prototype js/prod.js:240 DEPTS `icon:'pencil'` · `'drop'` · `'boxes'`): the seed and the fixed table give the
  // design's icons to 7 Design, 8 Molding, 9 Assembly; the map draws them (pencil → Pencil, droplet → Droplet, boxes → Boxes); the ids a
  // database seeded earlier holds (pen-tool, cylinder, puzzle) still draw. Stitching keeps the shirt (the design's needle: no lucide icon).
  it('owr-b-32: the design\'s icons for 7 Design (pencil), 8 Molding (droplet), 9 Assembly (boxes) — in the seed, the fixed table and the map', () => {
    // The seed's departments are the one ready list's, icon and all (it writes no list of its own).
    const seed = readFileSync(join(HERE, '../../../../../packages/factory-db/seed/product.ts'), 'utf8')
    expect(seed).toMatch(/SEED_DEPARTMENTS[^=]*= READY_DEPARTMENTS\b/)
    const seedIcon = (no: number): string | undefined => readyDepartment(no)?.icon
    expect([7, 8, 9].map(seedIcon)).toEqual(['pencil', 'droplet', 'boxes'])
    expect(seedIcon(4)).toBe('shirt')
    // the fixed table is the seed's nine, icon for icon
    for (const fixed of FIXED_DEPARTMENTS) expect(seedIcon(fixed.no), String(fixed.no)).toBe(fixed.icon)
    expect(DEPARTMENT_ICONS.pencil).toBeDefined()
    expect(DEPARTMENT_ICONS.droplet).toBeDefined()
    expect(DEPARTMENT_ICONS.pencil).toBe(departmentIconOf('pencil'))
    expect(DEPARTMENT_ICONS.droplet).toBe(departmentIconOf('droplet'))
    expect(departmentIconOf('boxes')).not.toBeNull()
    const icons = readFileSync(join(HERE, 'icons.ts'), 'utf8')
    expect(icons).toContain('  pencil: Pencil,\n  droplet: Droplet,')
    for (const old of ['pen-tool', 'cylinder', 'puzzle']) expect(departmentIconOf(old), old).not.toBeNull()
    expect(departmentIconOf('needle')).toBeNull()
  })

  it('owr-s4-6b: the server\'s turn of seven (layers, boxes, pin, scissors, hand, ruler, flag) is drawn whole — none is a plain dot', () => {
    for (const id of ['layers', 'boxes', 'pin', 'scissors', 'hand', 'ruler', 'flag']) expect(departmentIconOf(id), id).not.toBeNull()
    expect(departmentIconOf('circle-dot'), 'an older new department keeps its icon').not.toBeNull()
  })

  it('a tone is one of the thirteen DS tones (the ten + indigo, brown, lime); any other is slate (never a raw colour)', () => {
    expect(DEPARTMENT_TONES).toHaveLength(13)
    for (const tone of DEPARTMENT_TONES) expect(departmentToneOf(tone)).toBe(tone)
    for (const tone of ['indigo', 'brown', 'lime']) expect(departmentToneOf(tone), tone).toBe(tone)
    for (const tone of ['teal', 'Indigo', '#ff0000', '', null, undefined]) expect(departmentToneOf(tone), String(tone)).toBe('slate')
    expect(departmentToneClass('cyan')).toBe('fw-dept-tone-cyan')
    expect(departmentToneClass('brown')).toBe('fw-dept-tone-brown')
  })

  it('the server\'s row in a language: the long name of the language, ONE short name, the Urdu name, closed; never a kind', () => {
    const row = { id: 'd-3', number: 3, name: 'Patchwork & printing', shortName: 'Patch & print', nameI18n: { en: 'Patchwork & printing', it: 'Patchwork e stampa', ur: 'پیچ ورک' }, tone: 'pink', icon: 'layers', status: 'ACTIVE' as const }
    expect(departmentOfAnswer(row, 'en')).toEqual({ no: 3, tone: 'pink', icon: 'layers', name: 'Patchwork & printing', shortName: 'Patch & print', nameUr: 'پیچ ورک', id: 'd-3' })
    // owb-pd-lm17 (S5's G5): one of the fixed nine, named as the seed named it → the catalogue's short name in the page's language.
    expect(departmentOfAnswer(row, 'it')).toMatchObject({ name: 'Patchwork e stampa', shortName: 'Patch e stampa' })
    expect(departmentOfAnswer({ ...row, nameI18n: null, shortName: null, tone: 'teal', status: 'CLOSED' }, 'it')).toEqual({ no: 3, tone: 'slate', icon: 'layers', name: 'Patchwork & printing', shortName: 'Patch e stampa', id: 'd-3', closed: true })
    // owr-b-8 (D9): the database holds brown; the chip draws it
    expect(departmentOfAnswer({ ...row, tone: 'brown' }, 'en').tone).toBe('brown')
    expect(Object.keys(departmentOfAnswer(row, 'en'))).not.toContain('workCentreKind')
  })

  it('owb-pd-lm17: the short name of the fixed nine comes from the catalogue (it and en); a department a person named keeps the server\'s', () => {
    const quality = { id: 'd-5', number: 5, name: 'Quality check', shortName: 'Quality', nameI18n: { it: 'Controllo qualità' }, tone: 'purple', icon: 'shield-check' }
    expect(fixedShortOf(quality, 'it')).toBe('Qualità')
    expect(fixedShortOf(quality, 'en')).toBe('Quality')
    expect(departmentOfAnswer(quality, 'it').shortName).toBe('Qualità')
    expect(departmentOfAnswer(quality, 'en').shortName).toBe('Quality')
    // renamed by a person (its English name is no longer the seed's): the server's names, as before
    const renamed = { ...quality, name: 'Final check', shortName: 'Final', nameI18n: { it: 'Controllo finale' } }
    expect(fixedShortOf(renamed, 'it')).toBeNull()
    expect(departmentOfAnswer(renamed, 'it').shortName).toBe('Controllo finale')
    expect(departmentOfAnswer(renamed, 'en').shortName).toBe('Final')
    // a department of the factory's own (number 10 and up): never the catalogue's
    const own = { id: 'd-10', number: 10, name: 'Embroidery', shortName: 'Embroidery', tone: 'red', icon: 'circle-dot' }
    expect(fixedShortOf(own, 'it')).toBeNull()
    expect(departmentOfAnswer(own, 'it').shortName).toBe('Embroidery')
    // a language the catalogue has no word in (the floor's Urdu): the server's, as before
    expect(fixedShortOf(quality, 'ur')).toBeNull()
  })

  it('a department by its number, and one no list names', () => {
    expect(departmentByNo(nine, 5)?.shortName).toBe('Quality')
    expect(departmentByNo(nine, 40)).toBeNull()
    expect(departmentByNo(nine, null)).toBeNull()
    expect(unknownDepartment(40, en('unknown', { no: 40 }))).toEqual({ no: 40, tone: 'slate', icon: '', name: 'Department 40', shortName: 'Department 40', id: null })
  })

  it('the route\'s steps: not started, at a step, every step done', () => {
    const route = nine.slice(0, 4)
    expect(routeStepsOf(route, null).map((step) => step.state)).toEqual(['next', 'next', 'next', 'next'])
    expect(routeStepsOf(route, 2).map((step) => step.state)).toEqual(['done', 'done', 'now', 'next'])
    expect(routeStepsOf(route, 4).map((step) => step.state)).toEqual(['done', 'done', 'done', 'done'])
  })

  it('the strip\'s middle-room columns: rows of two, three (3 + 3), four, a third', () => {
    expect([1, 4, 5, 6, 7, 8, 9, 12].map(stripColumnsOf)).toEqual([2, 2, 3, 3, 4, 4, 3, 4])
  })
})

describe('the parts', () => {
  // owr-s4-6b (6.5; prototype ui.js:24-27 stageChip): was "number dot, icon, ONE short name" — the design's chip has no icon.
  it('the chip: a SOLID number dot, ONE short name, NO icon; the long name is the hint and is read after the short one', () => {
    const html = render(createElement(DeptChip, { dept: nine[2]! }))
    for (const part of ['fw-dept-chip fw-dept-tone-pink', 'title="Patchwork &amp; printing"', 'data-dept="3"', '<span class="fw-dept-dot" aria-hidden="true">3</span>', '<bdi class="fw-dept-name">Patch &amp; print</bdi>']) expect(html, part).toContain(part)
    expect(html).not.toContain('<svg')
    expect(html).not.toContain('fw-dept-icon')
    expect(html).not.toContain('fw-dept-plain')
    expect(textOf(html)).toBe('3 Department 3: Patch & print (Patchwork & printing)')
    // Short and long the same: no hint, nothing read twice.
    const cutting = render(createElement(DeptChip, { dept: nine[1]! }))
    expect(cutting).not.toContain('title=')
    expect(textOf(cutting)).toBe('2 Department 2: Cutting')
    // The design's departments 7 · 8 · 9 in their own tones.
    expect(render(createElement(DeptChip, { dept: nine[7]! }))).toContain('fw-dept-chip fw-dept-tone-brown')
  })

  it('any icon id — known, unknown, none — draws the same chip: no icon, no plain dot, never a crash', () => {
    const odd: Department = { no: 12, tone: 'red', icon: 'hand-stitch', name: 'Hand embroidery', shortName: 'Embroidery', id: null }
    for (const dept of [odd, { ...odd, icon: 'boxes' }, { ...odd, icon: '' }]) {
      const html = render(createElement(DeptChip, { dept }))
      expect(html, dept.icon).not.toContain('<svg')
      expect(html, dept.icon).not.toContain('fw-dept-plain')
      expect(textOf(html), dept.icon).toBe('12 Department 12: Embroidery (Hand embroidery)')
    }
  })

  it('the chip loads the ONE solid table (lib/dept-solid): its dot draws the solid step with a white number', () => {
    const chip = readFileSync(join(HERE, 'view/DeptChip.tsx'), 'utf8')
    expect(chip).toContain("import '../../dept-solid/dept-solid.css'")
    expect(chip).not.toContain('departmentIconOf')
  })

  it('the bar: an ordered list; done has a check, the current step is aria-current, every step says its state', () => {
    const html = render(createElement(DeptBar, { route: nine.slice(0, 4), current: 2 }))
    expect(html).toContain('<ol class="fw-dept-bar" aria-label="The route: 4 steps"')
    expect(html.match(/lucide-check/g)?.length).toBe(2)
    expect(html.match(/aria-current="step"/g)?.length).toBe(1)
    expect(html).toMatch(/data-state="now" aria-current="step"><span class="fw-dept-chip fw-dept-tone-pink"/)
    expect(textOf(html)).toContain('Patch & print (Patchwork & printing) here now')
    expect(textOf(html)).toContain('Stitching to come')
  })

  it('the strip: a tile per department, its count in the kind\'s words, an empty one says so; the columns ride as CSS variables', () => {
    const tiles = [
      { dept: nine[0]!, count: 1 },
      { dept: nine[1]!, count: 3 },
      { dept: nine[2]!, count: 0 },
    ]
    const baskets = render(createElement(DeptStrip, { tiles, kind: 'baskets' }))
    expect(baskets).toContain('--fw-dept-n:3;--fw-dept-cols:2')
    expect(textOf(baskets)).toContain('1 basket')
    expect(textOf(baskets)).toContain('3 baskets')
    expect(textOf(baskets)).toContain('None here')
    expect(baskets.match(/data-has="true"/g)?.length).toBe(2)
    expect(textOf(render(createElement(DeptStrip, { tiles, kind: 'pieces' })))).toContain('3 pieces')
    expect(textOf(render(createElement(DeptStrip, { tiles, kind: 'pieces' }), 'it'))).toContain('3 pezzi')
  })

  it('every design case draws in both languages with no key left on screen', () => {
    for (const [locale, id, html] of everyCase(designScreen)) {
      expect(html.length, `${locale} ${id}`).toBeGreaterThan(0)
      for (const key of ['fixed.', 'chip.number', 'chip.long', 'bar.label', 'bar.done', 'bar.now', 'bar.next', 'strip.label', 'strip.baskets', 'strip.pieces', 'strip.none']) expect(html, `${locale} ${id} ${key}`).not.toContain(key)
    }
  })
})

describe('the read', () => {
  const answer = { departments: [{ id: 'd-2', number: 2, name: 'Cutting', tone: 'orange', icon: 'scissors', seq: 2, extra: 'a field this web does not know' }, { id: 'd-1', number: 1, name: 'Pattern', shortName: 'Pattern', nameI18n: { it: 'Cartamodello' }, tone: 'blue', icon: 'ruler', seq: 1, workCentreKind: 'CUTTING', floorReady: true, status: 'ACTIVE' }] }

  it('GET /production/departments with this web\'s own zod: the four drawn fields required, the rest optional; in the server\'s order', async () => {
    const asked: string[] = []
    const api = { get: async (path: string, init: { schema: { parse: (value: unknown) => unknown } }) => (asked.push(path), init.schema.parse(answer)) } as unknown as Parameters<typeof readDepartments>[0]
    const rows = await readDepartments(api)
    expect(asked).toEqual(['/production/departments'])
    expect(rows.map((row) => row.number)).toEqual([1, 2])
    await expect(readDepartments({ get: async (_: string, init: { schema: { parse: (value: unknown) => unknown } }) => init.schema.parse({ departments: [{ id: 'x', number: 1, name: 'No tone' }] }) } as unknown as Parameters<typeof readDepartments>[0])).rejects.toThrow()
  })

  it('one read for every mount of the tab; a failed read is not kept', async () => {
    let calls = 0
    const api = { get: async (_: string, init: { schema: { parse: (value: unknown) => unknown } }) => (calls++, init.schema.parse(answer)) } as unknown as Parameters<typeof readDepartments>[0]
    const [one, two] = await Promise.all([wantDepartments(api), wantDepartments(api)])
    expect(calls).toBe(1)
    expect(one).toBe(two)
    resetDepartments()
    const failing = { get: async () => { throw new Error('offline') } } as unknown as Parameters<typeof readDepartments>[0]
    await expect(wantDepartments(failing)).rejects.toThrow('offline')
    await wantDepartments(api)
    expect(calls).toBe(2)
  })
})

describe('words and looks', () => {
  it('department.json has the same keys in it and en, and the nine names in both', () => {
    const keys = (locale: (typeof LOCALES)[number]) => Object.keys(CATALOGUE[locale]['department'] ?? {}).sort()
    expect(keys('it')).toEqual(keys('en'))
    for (const locale of LOCALES) for (let no = 1; no <= 9; no += 1) for (const leaf of ['name', 'short']) expect(CATALOGUE[locale]['department']?.[`fixed.${no}.${leaf}`], `${locale} ${no} ${leaf}`).toBeTruthy()
  })

  it('layout only, DS tokens only: every tone class, no raw colour, the room decides (container queries, no media query)', () => {
    const css = readFileSync(join(HERE, 'department.css'), 'utf8')
    for (const tone of DEPARTMENT_TONES) expect(css, tone).toContain(`.fw-dept-tone-${tone} {\n  --fw-dept-bg: var(--nds-grid-tone-${tone}-bg);`)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
    expect(css).toContain('@container fw-dept-strip (min-width: 480px)')
    expect(css).not.toContain('@media')
  })

  it('owr-s4-6b: the chip is the design\'s .chip (tinted, no ring, logical padding) and its dot the design\'s .dotn (solid, white number)', () => {
    const css = readFileSync(join(HERE, 'department.css'), 'utf8')
    const rule = (selector: string) => css.slice(css.indexOf(`${selector} {`), css.indexOf('}', css.indexOf(`${selector} {`)))
    const chip = rule('.fw-dept-chip')
    for (const part of ['gap: 0.5em;', 'min-height: 2em;', 'padding-block: 0.1667em;', 'padding-inline: 0.25em 0.8333em;', 'border: 1px solid transparent;', 'background: var(--fw-dept-bg);']) expect(chip, part).toContain(part)
    expect(chip).not.toContain('box-shadow')
    expect(chip).not.toMatch(/padding: /)
    const dot = rule('.fw-dept-dot')
    for (const part of ['background: var(--fw-dept-solid, var(--fw-dept-fg));', 'color: var(--fw-dept-on, var(--nds-surface));', 'font-weight: var(--nds-font-weight-extrabold);']) expect(dot, part).toContain(part)
  })

  it('owr-s4-6b: the solid table holds all thirteen tones from the DS token; dark keeps the design\'s solid (slate too)', () => {
    const solid = readFileSync(join(HERE, '../dept-solid/dept-solid.css'), 'utf8')
    for (const tone of DEPARTMENT_TONES) expect(solid, tone).toContain(`.fw-dept-tone-${tone} {\n  --fw-dept-solid: var(--nds-grid-tone-${tone}-solid);\n}`)
    expect(solid).toContain(':root.dark .fw-dept-tone-slate {\n  --fw-dept-solid: var(--nds-grid-tone-slate-solid);\n}')
    expect(solid.indexOf(':root.dark .fw-dept-tone-slate')).toBeGreaterThan(solid.indexOf(":root.dark [class*='fw-dept-tone-']"))
    expect(solid).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
  })
})

// owr-s4-14c (look round 2 SP-13, SP-15, TP-1 a; prototype css/v2.css:78-79 `.flag`, js/cost.js:61, :106, js/techpack.js:136): the FLAG.
describe('owr-s4-14c — the department flag: the tone, the icon, the ONE short name, no number', () => {
  const quality: Department = { no: 5, tone: 'purple', icon: 'shield-check', name: 'Quality check', shortName: 'Quality', id: 'dept-5' }
  it('a pill in the tone with its icon and its short name; the long name is the hint; no number dot', () => {
    const html = render(createElement(DeptFlag, { dept: quality }))
    expect(html).toContain('class="fw-dept-flag fw-dept-tone-purple"')
    expect(html).toContain('lucide-shield-check')
    expect(html).toContain('title="Quality check"')
    expect(textOf(html).trim()).toBe('Quality')
    expect(html).not.toContain('fw-dept-dot')
    // an icon the map does not know: the name alone, never a crash
    expect(textOf(render(createElement(DeptFlag, { dept: { ...quality, icon: 'no-such-icon' } }))).trim()).toBe('Quality')
  })
  it('the design\'s .flag values: gap 4, padding 1 · 8, 11.5 px bold, the tone\'s ground, words and rule, the icon 12 px, never broken', () => {
    const css = readFileSync(join(HERE, 'department.css'), 'utf8')
    const flag = css.slice(css.indexOf('.fw-dept-flag {'))
    for (const rule of ['gap: 4px;', 'padding: 1px 8px;', 'border: 1px solid var(--fw-dept-rule);', 'background: var(--fw-dept-bg);', 'color: var(--fw-dept-fg);', 'font-size: var(--nds-font-size-xs-plus);', 'font-weight: var(--nds-font-weight-bold);', 'white-space: nowrap;']) expect(flag, rule).toContain(rule)
    expect(flag).toContain('.fw-dept-flag-i {\n  flex: none;\n  width: 12px;\n  height: 12px;')
  })
  it('a department named by its NAME (the Tech pack copy): its long name, else its short name, whatever the case; none → null', () => {
    const list: Department[] = [quality, { no: 2, tone: 'orange', icon: 'scissors', name: 'Cutting', shortName: 'Cutting', id: 'dept-2' }]
    expect(departmentByName(list, 'Quality check')?.shortName).toBe('Quality')
    expect(departmentByName(list, '  quality ')?.no).toBe(5)
    expect(departmentByName(list, 'Outside')).toBeNull()
    expect(departmentByName(list, null)).toBeNull()
  })
})

it('the nine are known by the names the seed gave them, the same as the English words of the catalogue, and no English word list is read for it', () => {
  expect(Object.fromEntries(FIXED_DEPARTMENTS.map((one) => [one.no, SEED_NAMES[one.no]]))).toEqual(Object.fromEntries(FIXED_DEPARTMENTS.map((one) => [one.no, CATALOGUE.en.department![`fixed.${one.no}.name`]])))
  expect(fixedShortOf({ number: 5, name: 'Quality check' }, 'it')).toBe(CATALOGUE.it.department!['fixed.5.short'])
  expect(fixedShortOf({ number: 5, name: 'Our own check' }, 'it')).toBeNull()
})
