import type { Prisma } from '@nexus/factory-db'
import { scopeWhere, type Permission } from '@nexus/factory-domain/core/permissions'
import { rowChoices, type ChoicesRead } from './source'

/**
 * N33 — the departments of a filter: the open ones of the companies the reader reaches with the list's own right (a department of
 * no company is the whole factory's), in the factory's order, with their names per language. The same departments as the pages read
 * (modules/production/departments/read).
 */
export const departmentChoices =
  (permission: Permission): ChoicesRead =>
  async ({ db, actor }, ask) => {
    const rows = await db.department.findMany({
      where: { AND: [scopeWhere(actor, permission, { company: { field: 'companyId', nullable: true } }) as Prisma.DepartmentWhereInput, { OR: [{ status: 'ACTIVE' }, { id: { in: [...ask.picked] } }] }] },
      orderBy: [{ seq: 'asc' }, { number: 'asc' }],
      select: { id: true, name: true, nameI18n: true },
    })
    const names = (value: Prisma.JsonValue | null): Record<string, string> | undefined =>
      value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : undefined
    return { choices: rows.map((row) => ({ value: row.id, label: row.name, ...(names(row.nameI18n) ? { names: names(row.nameI18n)! } : {}) })), more: false }
  }

/** The same departments by their NUMBER, for a list whose rows say only the number (the dots of an order's route); the page says the name it draws there. */
export const departmentNumbers =
  (permission: Permission): ChoicesRead =>
  rowChoices(async ({ db, actor }) =>
    (await db.department.findMany({ where: { AND: [scopeWhere(actor, permission, { company: { field: 'companyId', nullable: true } }) as Prisma.DepartmentWhereInput, { status: 'ACTIVE' }] }, distinct: ['number'], orderBy: { number: 'asc' }, select: { number: true, name: true } })).map((row) => ({ value: String(row.number), label: row.name })),
  )
