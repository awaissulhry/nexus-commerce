import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Actor, Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { IMPORTERS } from './registry'
import { importsWall, maySeeImport, startHeld } from './who'

/**
 * Every importer of the registry in one loop, so a new one is asked the same without a line here: who is kept to some customers sees a
 * colleague's plan only when they could have made it themselves.
 */
const ME = newId()
const [A, B, OTHER] = [newId(), newId(), newId()]
const grant = (permissions: readonly Permission[], over: Partial<Grant> = {}): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all', ...over })
const person = (...grants: Grant[]): Actor => ({ audience: 'office', tenantId: newId(), userId: ME, grants })
const SOME = { parties: [newId()] }

/**
 * Whose record a row names: each importer asks it in one of these ways, so a person kept to some customers reads and writes no other one's
 * records with a sheet of their own. A new importer stands in none of them, and the test below fails until somebody has thought of it.
 */
const ASKED_AT_THE_START: readonly string[] = ['compliance.substanceRules', 'inventory.locations', 'inventory.opening', 'parties.parties', 'product.commerceStyles', 'sales.portalOrderLines']
/** The importer asks each row whether its record is one of theirs; its own tests say how. */
const ASKED_AT_EACH_ROW: readonly string[] = [
  'fields.customers', 'fields.employees', 'fields.lots', 'fields.materials', 'fields.orders', 'fields.purchaseOrders', 'fields.quotes', 'fields.styles', 'fields.suppliers', 'fields.teams', 'fields.workOrders',
  'inventory.hideList', 'planning.itemParameters', 'product.bom', 'purchasing.supplierPrices', 'sales.orders', 'sales.priceLists',
]
/** A row names a record that has a site or a company and no customer of its own, on its page as in its sheet. */
const AS_ITS_PAGE: readonly string[] = ['purchasing.packingList']
/** The importers whose records name no customer: a person kept to some customers sees the plans they could have made. Every other one is closed to them. */
const NAME_NO_CUSTOMER: readonly string[] = ['compliance.substances', 'people.employees', 'plant.machines', 'product.gradeRules', 'product.materials', 'product.operations', 'product.pointsOfMeasure']

/** A Prisma filter of these walls, read for one row. */
function fits(where: unknown, row: Record<string, unknown>): boolean {
  return Object.entries(where as Record<string, unknown>).every(([key, value]) => {
    if (key === 'AND') return (Array.isArray(value) ? value : [value]).every((part) => fits(part, row))
    if (key === 'OR') return (value as unknown[]).some((part) => fits(part, row))
    if (key === 'NOT') return !fits(value, row)
    const is = row[key] ?? null
    if (value === null || typeof value !== 'object') return is === value
    const asked = value as { in?: unknown[]; notIn?: unknown[]; not?: unknown }
    // As SQL reads it: nothing is in a list, or out of it, when it is not there.
    return (asked.in === undefined || (is !== null && asked.in.includes(is))) && (asked.notIn === undefined || (is !== null && !asked.notIn.includes(is))) && (!('not' in asked) || is !== asked.not)
  })
}

describe('who sees the plan of an import', () => {
  it('is asked of every importer: all of it for who reaches every customer; kept to some, what they made or could have made', () => {
    expect(IMPORTERS.length).toBeGreaterThan(15)
    const opened: string[] = []
    for (const adapter of IMPORTERS) {
      const name = adapter.importer.key
      const see: Permission[] = ['imports.view', adapter.viewPermission]
      const run: Permission[] = [...see, 'imports.run', adapter.permission]
      const colleagues = { companyId: A, createdById: newId(), columns: [] }
      const mine = { ...colleagues, createdById: ME }
      expect(maySeeImport(person(grant(see)), adapter, colleagues), name).toBe(true)
      expect([maySeeImport(person(grant(see, SOME)), adapter, colleagues), maySeeImport(person(grant(see, SOME)), adapter, mine)], name).toEqual([false, true])
      expect([maySeeImport(person(grant(['imports.view'])), adapter, mine), maySeeImport(person(grant([adapter.viewPermission])), adapter, mine)], name).toEqual([false, false])
      const keeper = person(grant(run, SOME))
      const held = startHeld(adapter, keeper, A, [])
      const sees = maySeeImport(keeper, adapter, colleagues)
      if (sees) opened.push(name)
      // Never more than its start lets in; and what they started themselves stays theirs.
      if (!held.right || held.refusals.length > 0) expect(sees, name).toBe(false)
      expect(maySeeImport(keeper, adapter, mine), name).toBe(true)
    }
    expect(opened.sort()).toEqual([...NAME_NO_CUSTOMER].sort())
  })

  it('every importer says whose record a row names: at its start, at each row, as its page, or that it names no customer', () => {
    const groups = [NAME_NO_CUSTOMER, ASKED_AT_THE_START, ASKED_AT_EACH_ROW, AS_ITS_PAGE]
    expect(IMPORTERS.map((adapter) => adapter.importer.key).filter((key) => groups.filter((group) => group.includes(key)).length !== 1)).toEqual([])
    for (const adapter of IMPORTERS) {
      const name = adapter.importer.key
      const run: Permission[] = ['imports.view', 'imports.run', adapter.permission, adapter.viewPermission]
      const refused = startHeld(adapter, person(grant(run, SOME)), A, []).refusals.length > 0
      expect(refused, name).toBe(ASKED_AT_THE_START.includes(name))
      if (ASKED_AT_EACH_ROW.includes(name)) expect(adapter.check!.length, `${name}: its check is asked for whom`).toBeGreaterThanOrEqual(4)
    }
  })

  it('an importer that says nothing is closed to who is kept to some customers, and one that says it names none is asked its start', () => {
    const see: Permission[] = ['imports.view', 'product.materials.view']
    const run: Permission[] = [...see, 'imports.run', 'product.materials.manage']
    const materials = IMPORTERS.find((adapter) => adapter.importer.key === 'product.materials')!
    const { namesNoCustomer: _said, ...silent } = materials
    const colleagues = { companyId: A, createdById: newId(), columns: [] }
    expect([materials, silent].map((adapter) => maySeeImport(person(grant(run, SOME)), adapter, colleagues))).toEqual([true, false])
    // The columns of the sheet are asked too: the cost of a material is not theirs to import.
    expect(maySeeImport(person(grant(run, SOME)), materials, { ...colleagues, columns: ['standardCost'] })).toBe(false)
    expect(maySeeImport(person(grant(see)), silent, colleagues)).toBe(true)
  })

  it('every other door that takes an import’s id asks for it as the import itself is asked (getImport)', () => {
    const src = fileURLToPath(new URL('../../', import.meta.url))
    /** Not a door: the write of an importer (who applies it was asked), and the opening stock, which is for who reaches every customer. */
    const INSIDE = ['modules/inventory/opening/post.ts', 'modules/inventory/opening/summary.ts', 'modules/sales/order-import/importer.ts']
    const readers = (readdirSync(src, { recursive: true }) as string[]).filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.startsWith('platform/imports/') && /\bimport(Job|Row)\.(find|count|groupBy|aggregate)/.test(readFileSync(`${src}${file}`, 'utf8')))
    expect(readers.length).toBeGreaterThan(4)
    expect(readers.filter((file) => !INSIDE.includes(file) && !/\b(getImport|importsWall)\(/.test(readFileSync(`${src}${file}`, 'utf8')))).toEqual([])
  })

  it('to look at a taking back, to take back and to bring back ask for the import first, as it is asked for by itself', () => {
    const src = readFileSync(fileURLToPath(new URL('./take-back.ts', import.meta.url)), 'utf8')
    const doors = src.split(/^(?=export async function )/m).slice(1)
    expect(doors.map((door) => /^export async function (\w+)/.exec(door)![1])).toEqual(['lookTakeBack', 'takeImportBack', 'bringImportBack'])
    // The first thing each does; nothing of the import is read before it.
    for (const door of doors) expect(door.slice(door.indexOf('{\n') + 2)).toMatch(/^ {2}const \{[^}]+\} = await opened\(caller, jobId\)\n/)
    expect(/async function opened\([^)]*\)[^{]*\{[^\n]*\n {2}const \{ row, adapter \} = await readVisible\(caller, jobId\)\n/.test(src)).toBe(true)
  })

  it('the places are of every customer: who is kept to some of them starts no import of places, at one site or at all', () => {
    const places = IMPORTERS.find((adapter) => adapter.importer.key === 'inventory.locations')!
    const run: Permission[] = ['imports.view', 'imports.run', places.permission, places.viewPermission]
    const refused = (actor: Actor, companyId: string | null) => startHeld(places, actor, companyId, []).refusals.length > 0
    expect([refused(person(grant(run)), A), refused(person(grant(run)), null), refused(person(grant(run, SOME)), A)]).toEqual([false, false, true])
    const oneSite = person(grant(run, { companies: [A], sites: [newId()] }), grant(run, { ...SOME, companies: [A], sites: [newId()] }))
    const oneCompany = person(grant(run, { companies: [A] }), grant(run, { ...SOME, companies: [B] }))
    expect([refused(oneSite, A), refused(oneCompany, A), refused(oneCompany, B), refused(oneCompany, null)]).toEqual([true, false, true, true])
  })

  it('is the same in the list as for one import, for every importer, company and maker', () => {
    for (const adapter of IMPORTERS) {
      const see: Permission[] = ['imports.view', adapter.viewPermission]
      const run: Permission[] = [...see, 'imports.run', adapter.permission]
      const people: Record<string, Actor> = {
        whole: person(grant(see)),
        kept: person(grant(see, SOME)),
        keeper: person(grant(run, SOME)),
        'whole at A, kept elsewhere': person(grant(see, SOME), grant(see, { companies: [A] })),
        'whole at A alone': person(grant(see, { companies: [A] })),
        'keeper at A, kept elsewhere': person(grant(see, SOME), grant(run, { companies: [A] })),
        nobody: person(grant(['imports.view'])),
      }
      for (const [who, actor] of Object.entries(people)) {
        const wall = importsWall(actor, [adapter])
        for (const companyId of [A, B, OTHER, null])
          for (const createdById of [ME, newId()]) {
            const row = { importerKey: adapter.importer.key, companyId, createdById }
            expect(fits(wall, row), `${adapter.importer.key}, ${who}, ${companyId === null ? 'every company' : companyId === A ? 'A' : 'another'}, ${createdById === ME ? 'mine' : 'a colleague’s'}`).toBe(maySeeImport(actor, adapter, { ...row, columns: [] }))
          }
      }
    }
  })
})
