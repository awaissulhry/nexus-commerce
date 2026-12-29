import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, holds, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import type { ReasonCodeList } from '@nexus/factory-domain/reasons/lists'
import type { FieldOf, KeyOf, ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import type { CommandCaller } from '../../core/command'
import type { OfficeContext } from '../../core/context'
import { sizeSought } from '@nexus/factory-domain/product/sizes/read'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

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
  /** The one customer whose page the list is on (a customer's Work tab): only their rows give choices. It can only narrow. */
  readonly party?: string | undefined
  /** The company of the screen (`/w/<company>`), for the lists that stand inside it. It can only narrow. */
  readonly companyId?: string | undefined
}

export interface Choices {
  readonly choices: FilterChoice[]
  /** More match than were read: the bar searches on the server. */
  readonly more: boolean
}

export type ChoicesRead = (caller: ChoicesCaller, ask: ChoicesAsk) => Promise<Choices>

/** The fields of a list whose choices are read (a choice field without fixed values). */
export type ReadKey<Spec extends ListFilterSpec> = { [Key in KeyOf<Spec>]: FieldOf<Spec, Key> extends { readonly kind: 'choice' } ? (FieldOf<Spec, Key> extends { readonly values: readonly string[] } ? never : Key) : never }[KeyOf<Spec>]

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
  (wall: (actor: Actor) => Prisma.PartyWhereInput, /** `code`: the list's column only ever says the code (a floor object); `shown`: it says the name to everybody who reads the list (a shipment's customer). */ say: 'name' | 'code' | 'shown' = 'name'): ChoicesRead =>
  ({ db, actor }, ask) => {
    const names = say === 'shown' || (say === 'name' && can(actor, PARTIES_VIEW))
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

/** The sales orders of the list's rows, newest first. `ref`: who reads the customer's own reference beside the number (everybody who reads the list, unless it keeps it back). */
export const orderChoices =
  (wall: (actor: Actor) => Prisma.SalesOrderWhereInput, ref: (actor: Actor) => boolean = () => true): ChoicesRead =>
  ({ db, actor }, ask) => {
    const refs = ref(actor)
    return choicesOf(
      ask,
      ({ search, ids }, take) =>
        db.salesOrder.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ number: has(search) }, ...(refs ? [{ customerRef: has(search) }] : [])] } : {}] }, orderBy: { id: 'desc' }, take, select: { id: true, number: true, customerRef: true } }),
      (row) => (refs && row.customerRef ? `${row.number} · ${row.customerRef}` : row.number),
    )
  }

/** The work orders of the list's rows, newest first. */
export const workOrderChoices =
  (wall: (actor: Actor) => Prisma.WorkOrderWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) => db.workOrder.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { number: has(search) } : {}] }, orderBy: { id: 'desc' }, take, select: { id: true, number: true } }),
      (row) => row.number,
    )

/** The sizes of the cells of the list's rows: a size is its code, said as the shop writes it, and found by both. */
export const sizeChoices =
  (wall: (actor: Actor) => Prisma.WorkOrderSizeWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      async ({ search, ids }, take) =>
        (await db.workOrderSize.findMany({ where: { AND: [wall(actor), ids ? { size: { in: [...ids] } } : {}, search ? { OR: sizeSought(search).map((word) => ({ size: has(word) })) } : {}] }, distinct: ['size'], orderBy: { size: 'asc' }, take, select: { size: true } })).map((row) => ({ id: row.size })),
      (row) => sizeShown(row.id),
    )

/** The colourways of the cells of the list's rows: one choice per code, which several styles may share. */
export const colourwayChoices =
  (wall: (actor: Actor) => Prisma.ColourwayWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      async ({ search, ids }, take) =>
        (await db.colourway.findMany({ where: { AND: [wall(actor), ids ? { code: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, distinct: ['code'], orderBy: { code: 'asc' }, take, select: { code: true } })).map((row) => ({ id: row.code })),
      (row) => row.id,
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

/** The stations of the list's rows. */
export const stationChoices =
  (wall: (actor: Actor) => Prisma.StationWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) =>
        db.station.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, orderBy: { code: 'asc' }, take, select: { id: true, code: true, name: true } }),
      (row) => `${row.code} · ${row.name}`,
    )

/**
 * The reasons the list's rows carry, in the words of the factory's own code list (Settings › Reasons), one choice per code and in the
 * reader's language. `codes`: the codes on the rows this person may see (a short list, read whole: typing searches its words).
 */
export const reasonChoices =
  (list: ReasonCodeList, codes: (caller: ChoicesCaller) => Promise<readonly string[]>): ChoicesRead =>
  async (caller, ask) => {
    const carried = [...new Set(await codes(caller))]
    const words = new Map((await caller.db.reasonCode.findMany({ where: { list, code: { in: carried } }, select: { code: true, labelIt: true, labelEn: true, labelI18n: true } })).map((row) => [row.code, row]))
    const needle = ask.q?.toLowerCase()
    const choices = carried
      .map((code): FilterChoice => {
        const row = words.get(code)
        return row ? { value: code, label: row.labelEn || row.labelIt || code, names: { ...((row.labelI18n ?? {}) as Record<string, string>), ...(row.labelIt ? { it: row.labelIt } : {}), ...(row.labelEn ? { en: row.labelEn } : {}) } } : { value: code, label: code }
      })
      .filter((choice) => !needle || ask.picked.includes(choice.value) || [choice.value, choice.label, ...Object.values(choice.names ?? {})].some((text) => text.toLowerCase().includes(needle)))
      .sort((a, b) => (a.label < b.label ? -1 : 1))
    return { choices, more: false }
  }

/** The operations of the list's rows: one choice per code (a routing step's code; its name beside it). */
export const operationChoices =
  (wall: (actor: Actor) => Prisma.WorkOrderOperationWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      async ({ search, ids }, take) =>
        (await db.workOrderOperation.findMany({ where: { AND: [wall(actor), ids ? { code: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, distinct: ['code'], orderBy: [{ code: 'asc' }, { id: 'asc' }], take, select: { code: true, name: true } })).map((row) => ({ id: row.code, name: row.name })),
      (row) => `${row.id} · ${row.name}`,
    )

/** The library operations of the list's rows (Products › Operations), by their ids. */
export const libraryOperationChoices =
  (wall: (actor: Actor) => Prisma.OperationWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) =>
        db.operation.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, orderBy: { code: 'asc' }, take, select: { id: true, code: true, name: true } }),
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

/** The purchase orders of the list's rows, newest first (the supplier beside the number, as the lists say it). */
export const purchaseOrderChoices =
  (wall: (actor: Actor) => Prisma.PurchaseOrderWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) =>
        db.purchaseOrder.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ number: has(search) }, { party: { is: { legalName: has(search) } } }] } : {}] }, orderBy: { id: 'desc' }, take, select: { id: true, number: true, party: { select: { legalName: true } } } }),
      (row) => `${row.number} · ${row.party.legalName}`,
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

/** The colours of the materials of the list's rows: one choice per code, which several materials may share (the codes are the values: `codes`); one material's colour by its id still says its name (an older link). */
export const materialColourChoices =
  (wall: (actor: Actor) => Prisma.ItemColourWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      async ({ search, ids }, take) => {
        const select = { id: true, code: true, name: true } as const
        const byId = (ids ?? []).filter(isUuid)
        const [named, coded] = await Promise.all([
          byId.length > 0 ? db.itemColour.findMany({ where: { AND: [wall(actor), { id: { in: byId } }] }, select }) : [],
          db.itemColour.findMany({ where: { AND: [wall(actor), ids ? { code: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, distinct: ['code'], orderBy: [{ code: 'asc' }, { id: 'asc' }], take, select }),
        ])
        return [...named, ...coded.map((row) => ({ ...row, id: row.code }))]
      },
      (row) => `${row.code} · ${row.name}`,
    )

/** The lots of the list's rows (a lot's dye batch beside its code, as the lists say it). */
export const lotChoices =
  (wall: (actor: Actor) => Prisma.LotWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) =>
        db.lot.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { dyeBatch: has(search) }] } : {}] }, orderBy: { code: 'asc' }, take, select: { id: true, code: true, dyeBatch: true } }),
      (row) => (row.dyeBatch ? `${row.code} (${row.dyeBatch})` : row.code),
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

/** The companies of the list's rows. */
export const companyChoices =
  (wall: (actor: Actor) => Prisma.CompanyWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) => db.company.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { legalName: has(search) }] } : {}] }, orderBy: { code: 'asc' }, take, select: { id: true, code: true, legalName: true } }),
      (row) => `${row.code} · ${row.legalName}`,
    )

/** The machines of the list's rows: the asset number on the tag, and the type in the reader's language. */
export const machineChoices =
  (wall: (actor: Actor) => Prisma.MachineWhereInput): ChoicesRead =>
  async ({ db, actor }, ask) => {
    const named = new Map<string, { readonly it: string; readonly en: string }>()
    const read = await choicesOf(
      ask,
      async ({ search, ids }, take) => {
        const typed = search ? { OR: [{ assetNumber: has(search) }, { make: has(search) }, { modelName: has(search) }, { machineClass: { is: { OR: [{ labelIt: has(search) }, { labelEn: has(search) }] } } }] } : {}
        const rows = await db.machine.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, typed] }, orderBy: [{ assetNumber: 'asc' }, { id: 'asc' }], take, select: { id: true, assetNumber: true, machineClass: { select: { labelIt: true, labelEn: true } } } })
        for (const row of rows) named.set(row.id, { it: `${row.assetNumber} · ${row.machineClass.labelIt}`, en: `${row.assetNumber} · ${row.machineClass.labelEn}` })
        return rows
      },
      (row) => `${row.assetNumber} · ${row.machineClass.labelEn}`,
    )
    return { ...read, choices: read.choices.map((choice) => ({ ...choice, names: named.get(choice.value)! })) }
  }

/** The types of machine of the list's rows, in the reader's language (a short list, read whole: typing searches its words). */
export const machineClassChoices = (wall: (actor: Actor) => Prisma.MachineClassWhereInput): ChoicesRead =>
  rowChoices(async ({ db, actor }) => (await db.machineClass.findMany({ where: wall(actor), select: { id: true, labelIt: true, labelEn: true } })).map((row) => ({ value: row.id, label: row.labelEn, names: { it: row.labelIt, en: row.labelEn } })))

/** The work centres of the list's rows. */
export const workCentreChoices =
  (wall: (actor: Actor) => Prisma.WorkCentreWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) => db.workCentre.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, orderBy: [{ code: 'asc' }, { id: 'asc' }], take, select: { id: true, code: true, name: true } }),
      (row) => `${row.code} · ${row.name}`,
    )

/** The teams of people (People › Employees, Teams) of the list's rows. */
export const teamChoices =
  (wall: (actor: Actor) => Prisma.TeamWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) => db.team.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, orderBy: [{ code: 'asc' }, { id: 'asc' }], take, select: { id: true, code: true, name: true } }),
      (row) => `${row.code} · ${row.name}`,
    )

/** The people the list's rows name as their owner (never the whole user list, which is the admins'). */
export const userChoices =
  (wall: (actor: Actor) => Prisma.UserWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) =>
        db.user.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { displayName: { contains: search, mode: 'insensitive' } } : {}] }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take, select: { id: true, displayName: true } }),
      (row) => row.displayName,
    )

/** The same for rows that hold only the person's id (no relation to read through): the ids of the rows first. */
export const peopleOf =
  (idsOf: (caller: ChoicesCaller) => Promise<readonly (string | null)[]>): ChoicesRead =>
  async (caller, ask) => {
    const ids = (await idsOf(caller)).filter((id): id is string => id !== null)
    return userChoices(() => ({ id: { in: ids } }))(caller, ask)
  }

/** A country's or a language's name in this language, as the column says it; the code when it has none. */
function nameOfCode(type: 'region' | 'language', code: string, lang: 'it' | 'en'): string {
  try {
    const name = new Intl.DisplayNames([lang], { type }).of(code) ?? code
    return name.charAt(0).toLocaleUpperCase(lang) + name.slice(1)
  } catch {
    return code
  }
}

/** A country or language code as a choice: its name in English and in Italian. */
export const codeChoice = (type: 'region' | 'language', code: string): FilterChoice => ({ value: code, label: nameOfCode(type, code, 'en'), names: { en: nameOfCode(type, code, 'en'), it: nameOfCode(type, code, 'it') } })

/** The countries or languages the list's rows have, by their names in the reader's language (a short list: typing searches the names). */
export const namedCodes =
  (type: 'region' | 'language', codesOf: (caller: ChoicesCaller) => Promise<readonly string[]>): ChoicesRead =>
  async (caller, ask) => {
    const needle = ask.q?.toLowerCase()
    const choices = (await codesOf(caller))
      .map((code) => codeChoice(type, code))
      .filter((choice) => !needle || ask.picked.includes(choice.value) || [choice.value, ...Object.values(choice.names ?? {})].some((text) => text.toLowerCase().includes(needle)))
      .sort((a, b) => a.label.localeCompare(b.label))
    return { choices, more: false }
  }

/** The plain words the list's rows carry (a season, a family of colours): the word is the value. A short list, read whole: typing searches it. */
export const plainChoices =
  (wordsOf: (caller: ChoicesCaller) => Promise<readonly (string | null)[]>): ChoicesRead =>
  async (caller, ask) => {
    const needle = ask.q?.toLowerCase()
    const words = [...new Set((await wordsOf(caller)).filter((word): word is string => !!word))].sort((a, b) => a.localeCompare(b))
    return { choices: words.filter((word) => !needle || ask.picked.includes(word) || word.toLowerCase().includes(needle) || sizeShown(word).toLowerCase().includes(needle)).map((value) => ({ value, label: sizeShown(value) })), more: false }
  }

/** The size scales of the list's rows. */
export const sizeScaleChoices =
  (wall: (actor: Actor) => Prisma.SizeScaleWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) => db.sizeScale.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, orderBy: { code: 'asc' }, take, select: { id: true, code: true, name: true } }),
      (row) => `${row.code} · ${row.name}`,
    )

/** The factory's own product types of the list's rows, by their names. */
export const productTypeChoices =
  (wall: (actor: Actor) => Prisma.ProductTypeProfileWhereInput): ChoicesRead =>
  ({ db, actor }, ask) =>
    choicesOf(
      ask,
      ({ search, ids }, take) => db.productTypeProfile.findMany({ where: { AND: [wall(actor), ids ? { id: { in: [...ids] } } : {}, search ? { OR: [{ code: has(search) }, { name: has(search) }] } : {}] }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take, select: { id: true, name: true } }),
      (row) => row.name,
    )

/** The choices of a list whose rows are worked out in code (a plan, a queue): what its rows say, each once, by name. Typing searches the names. */
export const rowChoices =
  (rowsOf: (caller: ChoicesCaller) => Promise<readonly (FilterChoice | null | undefined)[]>): ChoicesRead =>
  async (caller, ask) => {
    const all = [...new Map((await rowsOf(caller)).flatMap((choice) => (choice ? [[choice.value, choice] as const] : []))).values()].sort((a, b) => a.label.localeCompare(b.label))
    const needle = ask.q?.toLowerCase()
    const found = needle ? all.filter((choice) => [choice.label, ...Object.values(choice.names ?? {})].some((text) => text.toLowerCase().includes(needle))) : all
    const shown = found.slice(0, ask.take)
    return { choices: [...shown, ...all.filter((choice) => ask.picked.includes(choice.value) && !shown.includes(choice))], more: found.length > ask.take }
  }

/** Choices with fixed words before them ("Not assigned", "A bench inspector"), in the reader's language. Typing searches the words too. */
export const withWords =
  (words: readonly FilterChoice[], rest: ChoicesRead): ChoicesRead =>
  async (caller, ask) => {
    const needle = ask.q?.toLowerCase()
    const own = words.filter((word) => !needle || ask.picked.includes(word.value) || Object.values(word.names ?? {}).some((text) => text.toLowerCase().includes(needle)))
    const read = await rest(caller, { ...ask, picked: ask.picked.filter((value) => !words.some((word) => word.value === value)) })
    return { choices: [...own, ...read.choices], more: read.more }
  }
