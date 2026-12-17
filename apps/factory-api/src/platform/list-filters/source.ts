import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { can, holds, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import type { FieldOf, KeyOf, ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import type { CommandCaller } from '../../core/command'
import type { OfficeContext } from '../../core/context'

/**
 * N33 — where the choices of a filter come from (the customers, the products, the orders …): ONE source per list, beside its
 * description. A choice is read through the rows THIS person may see in THIS list — `party.findMany({ where: { workOrders: { some:
 * <the list's own wall> } } })` — so a person limited to one customer never reads another's name (the brand wall), and no choice
 * leads to an empty list for a reason the person cannot know. Never a longer master list, never a count.
 */

export interface FilterChoice {
  readonly value: string
  readonly label: string
  /** Its name per language, when the factory keeps them (a department). */
  readonly names?: Readonly<Record<string, string>>
}

export interface ChoicesAsk {
  /** What the person types (undefined: the first ones). */
  readonly q: string | undefined
  /** The picked values: always answered when the person may see them, so the bar can say their names. */
  readonly picked: readonly string[]
  readonly take: number
}

export interface ChoicesCaller {
  readonly db: FactoryClient
  readonly actor: Actor
}

export interface Choices {
  readonly choices: readonly FilterChoice[]
  /** More match than were read: the bar searches on the server. */
  readonly more: boolean
}

export type ChoicesRead = (caller: ChoicesCaller, ask: ChoicesAsk) => Promise<Choices>

/** The fields of a list whose choices are read (a choice field without fixed values). */
type ReadKey<Spec extends ListFilterSpec> = { [Key in KeyOf<Spec>]: FieldOf<Spec, Key> extends { readonly kind: 'choice' } ? (FieldOf<Spec, Key> extends { readonly values: readonly string[] } ? never : Key) : never }[KeyOf<Spec>]

/**
 * The list's own door: the context check its read calls first (`officeContextOf`, `wholeWarehouseContextOf` …). A list that refuses a
 * person limited to some customers refuses them its choices with the same words.
 */
export type FilterDoor = (caller: CommandCaller) => OfficeContext

export interface FilterSource {
  readonly spec: ListFilterSpec
  readonly door: FilterDoor
  /** The list's own view right (any one of them). */
  readonly permissions: readonly Permission[]
  readonly choices: Readonly<Record<string, ChoicesRead>>
}

export const filterSource = <const Spec extends ListFilterSpec>(spec: Spec, door: FilterDoor, permission: Permission | readonly Permission[], choices: { readonly [Key in ReadKey<Spec>]: ChoicesRead }): FilterSource => ({
  spec,
  door,
  permissions: typeof permission === 'string' ? [permission] : permission,
  choices: choices as Readonly<Record<string, ChoicesRead>>,
})

export const mayRead = (source: Pick<FilterSource, 'permissions'>, actor: Actor): boolean => source.permissions.some((permission) => holds(actor, permission))

/**
 * The choices of a read: the first `take` that match, and the picked ones beside them. `find` asks with the list's wall in its
 * where; `match` says what typing searches.
 */
export async function choicesOf<Row extends { readonly id: string }>(ask: ChoicesAsk, find: (where: { search: string | null; ids: readonly string[] | null }, take: number) => Promise<readonly Row[]>, label: (row: Row) => string): Promise<Choices> {
  const found = await find({ search: ask.q ?? null, ids: null }, ask.take + 1)
  const rows = found.slice(0, ask.take)
  const missing = ask.picked.filter((id) => !rows.some((row) => row.id === id))
  const picked = missing.length > 0 ? await find({ search: null, ids: missing }, missing.length) : []
  return { choices: [...rows, ...picked].map((row) => ({ value: row.id, label: label(row) })), more: found.length > ask.take }
}

const has = (search: string) => ({ contains: search, mode: 'insensitive' as const })

/** The customers (or suppliers) of the list's rows: by name with parties.view, else by code. */
export const partyChoices =
  (wall: (actor: Actor) => Prisma.PartyWhereInput): ChoicesRead =>
  ({ db, actor }, ask) => {
    const names = can(actor, PARTIES_VIEW)
    return choicesOf(
      ask,
      ({ search, ids }, take) =>
        db.party.findMany({
          where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, ...(names ? [{ tradeName: has(search) }, { legalName: has(search) }] : [])] } : {}] },
          orderBy: names ? [{ legalName: 'asc' }, { code: 'asc' }] : { code: 'asc' },
          take,
          select: { id: true, code: true, legalName: true, tradeName: true },
        }),
      (row) => (names ? (row.tradeName ?? row.legalName) : row.code),
    )
  }

/** The products (styles) of the list's rows. */
export const styleChoices =
  (wall: (actor: Actor) => Prisma.StyleWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) =>
        db.style.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, orderBy: { code: 'asc' }, take, select: { id: true, code: true, name: true } }),
      (row) => `${row.code} · ${row.name}`,
    )

/** The sales orders of the list's rows, newest first. */
export const orderChoices =
  (wall: (actor: Actor) => Prisma.SalesOrderWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) =>
        db.salesOrder.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ number: has(search) }, { customerRef: has(search) }] } : {}] }, orderBy: { id: 'desc' }, take, select: { id: true, number: true, customerRef: true } }),
      (row) => (row.customerRef ? `${row.number} · ${row.customerRef}` : row.number),
    )

/** The lines (the teams' places) of the list's rows. */
export const lineChoices =
  (wall: (actor: Actor) => Prisma.LineWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) => db.line.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, orderBy: { code: 'asc' }, take, select: { id: true, code: true, name: true } }),
      (row) => `${row.code} · ${row.name}`,
    )

/** The places (warehouse, zone, bin) of the list's rows. */
export const placeChoices =
  (wall: (actor: Actor) => Prisma.LocationWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) =>
        db.location.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, orderBy: { code: 'asc' }, take, select: { id: true, code: true, name: true } }),
      (row) => `${row.code} · ${row.name}`,
    )

/** The materials (items) of the list's rows. */
export const materialChoices =
  (wall: (actor: Actor) => Prisma.ItemWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) =>
        db.item.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, orderBy: { code: 'asc' }, take, select: { id: true, code: true, name: true } }),
      (row) => `${row.code} · ${row.name}`,
    )

/** The sites of the list's rows. */
export const siteChoices =
  (wall: (actor: Actor) => Prisma.SiteWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) => db.site.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, orderBy: { code: 'asc' }, take, select: { id: true, code: true, name: true } }),
      (row) => `${row.code} · ${row.name}`,
    )
