import type { Prisma } from '@nexus/factory-db'
import { saidAlways, inWords, ConflictError, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { checkAddress, defaultProblems, type AddressFields } from '@nexus/factory-domain/parties/addresses'
import { checkContact, duplicateEmails, type ContactFields } from '@nexus/factory-domain/parties/contacts'
import type { CreatePartyBody, ListPartiesQuery, PartyRow, PartyView, UpdatePartyBody } from '@nexus/factory-domain/parties/contracts'
// B-CL-002 / B-CL-008 (customers list): the work terms, the order, the band — the facts through the sales module's registered reader.
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { grantsFor } from '@nexus/factory-domain/core/permissions'
import type { PartySort, PartyWorkBand } from '@nexus/factory-domain/parties/contracts'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { decodeKeyCursor, encodeKeyCursor, type CodeCursor, type KeyPart } from './cursor'
import { arrangeParties, compareRowKeys, PARTY_WORK_REFUSAL, partyWorkOf, type WorkAsk } from './work'
import { PARTIES_BLOCK, PARTIES_MANAGE, PARTIES_VIEW } from '@nexus/factory-domain/parties/permissions'
import { changeParty, newParty, partyMachine, reasonProblems, type PartyField, type PartyFields, type PartyPatch, type PartyStatus } from '@nexus/factory-domain/parties/rules'
import { checkTaxIdentity, compactTaxNumber, identityAt, type TaxIdentityFields } from '@nexus/factory-domain/parties/tax'
import { viesStanding } from '@nexus/factory-domain/parties/vies'
import { command, type CommandCaller, type CommandTools, type CommandTx } from '../../core/command'
import { endPartySessions } from '../../platform/auth/sessions/session-store'
import { assertRequiredDocuments } from '../../platform/files/required/check'
import { approveOnActivation, assertSupplierRoleKept } from '../purchasing/suppliers-depth/parties-hooks'
import { actorOf } from '../../core/context'
import { assertAdviserRoleMayGo } from './adviser-role'
import { serverClock } from '../../core/time'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { afterCodeCursor, decodeCodeCursor, encodeCodeCursor } from './cursor'
// N33: the filter bar of Customers.
import type { PartyWorkGroup } from '@nexus/factory-domain/parties/contracts'
import type { PartyKind } from '@nexus/factory-domain/parties/rules'
import type { PartyTaxMode } from '@nexus/factory-domain/parties/tax'
import { CUSTOMER_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales'
import type { Ask } from '@nexus/factory-domain/views/filters/spec'
import { asksOf, choiceOf, filterWhere } from '../../platform/list-filters/where'
import { SUPPLIER_FILTERS, type SupplierDocumentState } from '@nexus/factory-domain/views/filters/lists/purchasing'
import { hasSupplierRole, type SupplierKind } from '@nexus/factory-domain/purchasing/suppliers-depth/rules'
import { documentCountsOf } from '../purchasing/qualification/vault'
import { overduePartyIds } from '../receivables/ageing'
import { partyFor, partyRowFor } from '../brand-privacy/party' // N22 (session 6)
import {
  ADDRESS_COLUMNS,
  assertMayWrite,
  CONTACT_COLUMNS,
  assertWritable,
  contextOf,
  dateText,
  dateValue, // B-CL-008
  dayOf,
  insertParty,
  isUniqueViolation,
  PARTY_COLUMNS,
  PARTY_SCOPE,
  partyFieldsOf,
  partyRowOf,
  readParty,
  readRecord,
  TAX_COLUMNS,
  taxFieldsOf,
  today,
  VIES_COLUMNS,
  viesFactsOf,
  warningsOf,
  withDefaults,
  type PartyRowData,
} from './store'

/**
 * Customers and suppliers (plan A1 §2.4 A; A2 SCR-032, SCR-033, SCR-056, SCR-057; features SAL-001, SAL-003..006,
 * SCM-001): the list, one party, its creation with its first tax identity, addresses and contacts, its edits and its
 * status moves, each through command() with its audit rows and its event. The domain (factory-domain parties/*)
 * decides what a party may be; this file adds what only the database knows: the code is free, the company exists, no
 * other party holds its tax numbers.
 */

const prefixed = (issues: readonly Issue[], at = 'body'): Issue[] => issues.map((issue) => ({ path: `${at}/${issue.path}`, message: issue.message }))
const invalid = (issues: readonly Issue[]): ValidationError => new ValidationError('The party is not valid.', issues, 'Questa anagrafica non va bene.')
const codeConflict = (code: string) => new ConflictError(`The party code ${code} is taken.`, `Il codice ${code} è già preso.`)

// ---- reads -------------------------------------------------------------------------------------------------------------

/** GET /parties' answer (B-CL-002: + the order the rows are in and the band). */
export interface PartyListAnswer {
  readonly parties: PartyRow[]
  readonly nextCursor: string | null
  readonly count: number
  readonly sortedBy: PartySort
  readonly band: PartyWorkBand | null
}

/**
 * N33: the customers' filter bar as one where. The tax mode is a first cut here and its own rule (the identity in force today) in
 * memory; the work groups and who owes late are worked out, not stored: the memory path reads them (listInMemory).
 */
const partyBarWhere = (asks: ReadonlyMap<string, Ask>): Prisma.PartyWhereInput =>
  filterWhere<typeof CUSTOMER_FILTERS, Prisma.PartyWhereInput>(CUSTOMER_FILTERS, asks, {
    status: ({ values }) => ({ status: { in: values as PartyStatus[] } }),
    kind: ({ values }) => ({ kind: { in: values as PartyKind[] } }),
    country: ({ values }) => ({ country: { in: [...values] } }),
    taxMode: ({ values }) => ({ taxIdentities: { some: { taxMode: { in: values as PartyTaxMode[] } } } }),
    language: ({ values }) => ({ language: { in: [...values] } }),
    work: null,
    overdue: null,
  })

/** N33: the suppliers' bar, the same way. The documents are counted, not stored: the memory path reads them. */
const supplierBarWhere = (asks: ReadonlyMap<string, Ask>): Prisma.PartyWhereInput =>
  filterWhere<typeof SUPPLIER_FILTERS, Prisma.PartyWhereInput>(SUPPLIER_FILTERS, asks, {
    status: ({ values }) => ({ status: { in: values as PartyStatus[] } }),
    supplierKind: ({ values }) => ({ supplierKinds: { hasSome: values as SupplierKind[] } }),
    documents: null,
    country: ({ values }) => ({ country: { in: [...values] } }),
    taxMode: ({ values }) => ({ taxIdentities: { some: { taxMode: { in: values as PartyTaxMode[] } } } }),
    language: ({ values }) => ({ language: { in: [...values] } }),
    kind: ({ values }) => ({ kind: { in: values as PartyKind[] } }),
  })

/**
 * The parties the caller may see, by code, one page at a time (SCR-032 with role=CUSTOMER,BRAND; SCR-056 with the
 * supplier roles). Each row says what the record still lacks (`attention`, `invoiceBlocked`). With `attention` the
 * filter needs every candidate's facts (its warnings are worked out here, not stored): the candidates are read whole,
 * filtered, then paged by (code, id) in that order; `count` counts the filtered rows.
 *
 * B-CL-002 / B-CL-008 (customers list, 13-backend §2): `work=<GROUP>` (the band's door), `sort=needs|code|name` and `band=true`
 * (where the view's customers' work stands, counted over every row the other terms keep, `work` aside). The plain list (no
 * `attention`, `taxMode`, `work`, `band`, and the code order) keeps today's two statements; anything else goes ONE memory path
 * (listInMemory). `work`, `sort=needs` and `band=true` read orders: a reader without orders.view anywhere is refused in words.
 */
export async function listParties(caller: CommandCaller, query: ListPartiesQuery): Promise<PartyListAnswer> {
  const context = contextOf(caller)
  // ── B-CL-002 ──
  const sort: PartySort = query.sort ?? 'code'
  const band = query.band === 'true'
  if ((query.work !== undefined || sort === 'needs' || band) && grantsFor(actorOf(context), ORDERS_VIEW).length === 0) throw new ForbiddenError(PARTY_WORK_REFUSAL.en, PARTY_WORK_REFUSAL.it)
  // ── end B-CL-002 ──
  // N33: one read, two lists: the roles asked say whose filter bar it is.
  const ofSuppliers = query.role !== undefined && query.role.length > 0 && query.role.every((role) => hasSupplierRole([role]))
  const asks = asksOf(actorOf(context), ofSuppliers ? SUPPLIER_FILTERS : CUSTOMER_FILTERS, query.f)
  const search = query.q?.trim()
  const number = search ? compactTaxNumber(search) : ''
  // N33: a status picked in the bar looks in every row (Archived too), as the view does when it names one.
  const statuses = query.status?.includes('ALL') || (query.status === undefined && asks.has('status')) ? null : ((query.status as PartyStatus[] | undefined) ?? ['PROSPECT', 'ACTIVE', 'BLOCKED'])
  const filters: Prisma.PartyWhereInput[] = [
    scopeWhere(actorOf(context), PARTIES_VIEW, PARTY_SCOPE) as Prisma.PartyWhereInput,
    statuses ? { status: { in: statuses } } : {},
    search
      ? {
          OR: [
            { code: { contains: search, mode: 'insensitive' } },
            { legalName: { contains: search, mode: 'insensitive' } },
            { tradeName: { contains: search, mode: 'insensitive' } },
            ...(number.length >= 3 ? [{ taxIdentities: { some: { OR: [{ vatNumber: { contains: number } }, { fiscalCode: { contains: number } }] } } }] : []),
          ],
        }
      : {},
    query.role ? { roles: { hasSome: query.role } } : {},
    query.country ? { country: query.country } : {},
    query.kind ? { kind: query.kind } : {},
    query.taxMode ? { taxIdentities: { some: { taxMode: query.taxMode } } } : {},
    query.companyId ? { OR: [{ companyId: query.companyId }, { companyId: null }] } : {},
    ofSuppliers ? supplierBarWhere(asks) : partyBarWhere(asks), // N33
  ]
  const now = serverClock.now()

  // B-CL-002 / B-CL-008: attention, the tax mode in force, the work terms and another order are read in memory (one path).
  // N33: so are the bar's tax mode, work groups, who owes late and a supplier's documents.
  const groups = choiceOf(asks, 'work') as readonly PartyWorkGroup[] | undefined
  if (query.attention || query.taxMode || query.work !== undefined || band || sort !== 'code' || groups || asks.has('taxMode') || asks.has('overdue') || asks.has('documents'))
    return listInMemory(caller, query, filters, now, { work: query.work, groups, sort, band }, asks)

  const cursor = decodeCodeCursor(query.cursor)
  const [rows, count] = await caller.withClient((client) =>
    Promise.all([
      client.party.findMany({ where: { AND: [...filters, afterCodeCursor(cursor)] }, select: PARTY_COLUMNS, orderBy: [{ code: 'asc' }, { id: 'asc' }], take: query.limit + 1 }),
      client.party.count({ where: { AND: filters } }),
    ]),
  )
  const page = rows.slice(0, query.limit)
  const last = page.at(-1)
  return { parties: await rowsOf(caller, page, now), nextCursor: rows.length > query.limit && last ? encodeCodeCursor(last) : null, count, sortedBy: 'code', band: null }
}

// ── B-CL-002 / B-CL-008 (customers list, 13-backend §2): the ONE memory path ──
/** What the memory path reads of every candidate (the whole row only for the page, or for `attention`). */
const CANDIDATE_COLUMNS = { id: true, code: true, legalName: true, tradeName: true } as const satisfies Prisma.PartySelect
type Candidate = Prisma.PartyGetPayload<{ select: typeof CANDIDATE_COLUMNS }>

const codeKeyOf = (cursor: CodeCursor | null): readonly KeyPart[] | null => (cursor ? [cursor.code, cursor.id] : null)

/**
 * The list in memory, one statement after another: (1) the candidates by the filters (the tax mode kept as a pre-filter); (2)
 * `attention` by today's rule (every candidate's row); (3) `taxMode` by the identity IN FORCE today (C1-B2: the Tax mode column's
 * own rule — an old identity never matches); (4) the work facts, only for `work`, `band` or `sort=needs` (the sales module's reader);
 * (5) the band over the rows of (1)–(3), before (6) `work`; (7) the order (work.ts arrangeParties: needs, name or code; capped);
 * (8) the cursor (the order's key), the page, its rows. `count` counts the rows after (6). N33: the bar's tax mode and work groups with
 * (3) and (6), and who owes late (the Overdue column's own rule) before the band: a band number is the rows its press shows.
 */
async function listInMemory(caller: CommandCaller, query: ListPartiesQuery, filters: readonly Prisma.PartyWhereInput[], now: Date, ask: WorkAsk, asks: ReadonlyMap<string, Ask>): Promise<PartyListAnswer> {
  const day = dayOf(now)
  let candidates: Candidate[]
  let known: ReadonlyMap<string, PartyRow> | null = null
  if (query.attention) {
    const wanted = query.attention
    const whole = await caller.withClient((client) => client.party.findMany({ where: { AND: [...filters] }, select: PARTY_COLUMNS }))
    const rows = (await rowsOf(caller, whole, now)).filter((row) => (wanted === 'VIES' ? row.attention.includes('VIES_NOT_PROVEN') : row.invoiceBlocked))
    const needing = new Map(rows.map((row) => [row.id, row]))
    known = needing
    candidates = whole.filter((row) => needing.has(row.id))
  } else {
    candidates = await caller.withClient((client) => client.party.findMany({ where: { AND: [...filters] }, select: CANDIDATE_COLUMNS }))
  }
  const modes = [...(query.taxMode ? [[query.taxMode as string]] : []), ...(asks.has('taxMode') ? [choiceOf(asks, 'taxMode') ?? []] : [])] // N33: the bar's beside the older term
  if (modes.length > 0 && candidates.length > 0) {
    const ids = candidates.map((row) => row.id)
    const found = await caller.withClient((client) => client.partyTaxIdentity.findMany({ where: { partyId: { in: ids }, validFrom: { lte: dateValue(day) } }, select: { partyId: true, validFrom: true, taxMode: true } }))
    const inForce = currentIdentities(found, day)
    candidates = candidates.filter((row) => {
      const mode = inForce.get(row.id)?.taxMode
      return mode !== undefined && modes.every((asked) => asked.includes(mode))
    })
  }
  // N33: who owes late.
  if (asks.has('overdue') && candidates.length > 0) {
    const late = await overduePartyIds(caller)
    candidates = candidates.filter((row) => late.has(row.id))
  }
  // N33: a supplier's documents, by the Documents column's own counts.
  const documents = choiceOf(asks, 'documents') as readonly SupplierDocumentState[] | undefined
  if (documents && candidates.length > 0) {
    const ids = candidates.map((row) => row.id)
    const counts = await caller.withClient(async (client) => documentCountsOf(client, await client.party.findMany({ where: { id: { in: ids } }, select: { id: true, supplierKinds: true } }), day))
    const fieldOf = { EXPIRING: 'expiring', EXPIRED: 'expired', MISSING: 'missing' } as const
    candidates = candidates.filter((row) => documents.some((state) => (counts.get(row.id)?.[fieldOf[state]] ?? 0) > 0))
  }
  const facts = ask.work !== undefined || ask.groups || ask.band || ask.sort === 'needs' ? await caller.withClient((client) => partyWorkOf(caller, client)) : null
  const arranged = arrangeParties(candidates, facts, ask)
  const sortedBy = arranged.sortedBy
  const cursorKey = sortedBy === 'code' ? codeKeyOf(decodeCodeCursor(query.cursor)) : decodeKeyCursor(query.cursor, sortedBy)
  const after = cursorKey ? arranged.rows.filter((row) => compareRowKeys(sortedBy, arranged.keyOf(row), cursorKey) > 0) : arranged.rows
  const page = after.slice(0, query.limit)
  const last = page.at(-1)
  const nextCursor = after.length > query.limit && last ? (sortedBy === 'code' ? encodeCodeCursor(last) : encodeKeyCursor(sortedBy, arranged.keyOf(last))) : null
  return { parties: await pageRowsOf(caller, page, filters, known, now), nextCursor, count: arranged.rows.length, sortedBy, band: arranged.band }
}

/** The list rows of a page, in the page's order (already worked out for `attention`; else read whole, inside the same filters). */
async function pageRowsOf(caller: CommandCaller, page: readonly Candidate[], filters: readonly Prisma.PartyWhereInput[], known: ReadonlyMap<string, PartyRow> | null, now: Date): Promise<PartyRow[]> {
  if (known) {
    const rows = known
    return page.flatMap((row) => rows.get(row.id) ?? [])
  }
  if (page.length === 0) return []
  const whole = await caller.withClient((client) => client.party.findMany({ where: { AND: [...filters, { id: { in: page.map((row) => row.id) } }] }, select: PARTY_COLUMNS }))
  const byId = new Map(whole.map((row) => [row.id, row]))
  return rowsOf(
    caller,
    page.flatMap((row) => byId.get(row.id) ?? []),
    now,
  )
}
// ── end B-CL-002 / B-CL-008 ──

/** The list rows of these parties: the identity in force, its VIES standing, the city and what each still lacks. */
async function rowsOf(caller: CommandCaller, parties: readonly PartyRowData[], now: Date): Promise<PartyRow[]> {
  const ids = parties.map((row) => row.id)
  const { identities, addresses, contacts, checks } = await caller.withClient(async (client) => {
    // One query after the other on one connection (see readRecord).
    const identities = currentIdentities(await client.partyTaxIdentity.findMany({ where: { partyId: { in: ids } }, select: TAX_COLUMNS }), dayOf(now))
    const addresses = await client.partyAddress.findMany({ where: { partyId: { in: ids }, status: 'ACTIVE' }, select: ADDRESS_COLUMNS })
    const contacts = await client.partyContact.findMany({ where: { partyId: { in: ids }, status: 'ACTIVE' }, select: CONTACT_COLUMNS })
    const checks = await client.viesCheck.findMany({ where: { taxIdentityId: { in: [...identities.values()].map((row) => row.id) } }, select: VIES_COLUMNS })
    return { identities, addresses, contacts, checks }
  })
  const byParty = <Row extends { readonly partyId: string }>(rows: readonly Row[]) => {
    const map = new Map<string, Row[]>()
    for (const row of rows) map.set(row.partyId, [...(map.get(row.partyId) ?? []), row])
    return map
  }
  const addressesOf = byParty(addresses)
  const contactsOf = byParty(contacts)
  return parties.map((row) => {
    const current = identities.get(row.id) ?? null
    const standing = viesStanding(current ? taxFieldsOf(current) : null, checks.filter((check) => check.taxIdentityId === current?.id).map(viesFactsOf), now)
    const own = addressesOf.get(row.id) ?? []
    return partyRowFor(contextOf(caller), partyRowOf(row, current, standing, own, warningsOf(row, current, standing, own, contactsOf.get(row.id) ?? []))) // N22 (session 6)
  })
}

function currentIdentities<Row extends { readonly partyId: string; readonly validFrom: Date }>(rows: readonly Row[], day: string): Map<string, Row> {
  const byParty = new Map<string, { row: Row; validFrom: string }[]>()
  for (const row of rows) byParty.set(row.partyId, [...(byParty.get(row.partyId) ?? []), { row, validFrom: dateText(row.validFrom) }])
  const current = new Map<string, Row>()
  for (const [partyId, entries] of byParty) {
    const found = identityAt(entries, day)
    if (found) current.set(partyId, found.row)
  }
  return current
}

/** One party with its addresses, contacts, tax identities, VIES checks and warnings (SCR-033, SCR-057). */
export async function getParty(caller: CommandCaller, partyId: string): Promise<PartyView> {
  await readParty(caller, partyId)
  return caller.withClient(async (client) => partyFor(client, contextOf(caller), await readRecord(client, partyId, serverClock.now()))) // N22 (session 6)
}

/** The record as the command left it (its answer), read inside the command. */
export const viewInTx = (tx: CommandTx, partyId: string, now: Date): Promise<PartyView> => readRecord(tx, partyId, now)

// ---- create ------------------------------------------------------------------------------------------------------------

async function codeTaken(tx: CommandTx, code: string, except?: string): Promise<boolean> {
  return (await tx.party.findFirst({ where: { code, ...(except ? { id: { not: except } } : {}) }, select: { id: true } })) !== null
}

/** Checks a new party's children; answers them normalised, or the issues. */
export function childrenOf(body: Pick<CreatePartyBody, 'taxIdentity' | 'addresses' | 'contacts'>, day: string) {
  const issues: Issue[] = []
  let identity: TaxIdentityFields | null = null
  if (body.taxIdentity) {
    const outcome = checkTaxIdentity({ ...body.taxIdentity, validFrom: body.taxIdentity.validFrom ?? day })
    if (outcome.ok) identity = outcome.identity
    else issues.push(...prefixed(outcome.issues, 'body/taxIdentity'))
  }
  const addresses: (AddressFields & { isDefaultBillTo: boolean; isDefaultShipTo: boolean })[] = []
  const given = body.addresses ?? []
  if (given.filter((address) => address.isDefaultBillTo === true).length > 1) issues.push({ path: 'body/addresses', ...inWords('One default invoice address.', 'Un solo indirizzo di fatturazione predefinito.') })
  if (given.filter((address) => address.isDefaultShipTo === true).length > 1) issues.push({ path: 'body/addresses', ...inWords('One default delivery address.', 'Un solo indirizzo di consegna predefinito.') })
  for (const [index, address] of withDefaults(given).entries()) {
    const outcome = checkAddress(address)
    const defaults = { isDefaultBillTo: address.isDefaultBillTo, isDefaultShipTo: address.isDefaultShipTo }
    if (!outcome.ok) issues.push(...prefixed(outcome.issues, `body/addresses/${index}`))
    else {
      issues.push(...prefixed(defaultProblems(outcome.address.kinds, defaults), `body/addresses/${index}`))
      addresses.push({ ...outcome.address, ...defaults })
    }
  }
  const contacts: ContactFields[] = []
  for (const [index, contact] of (body.contacts ?? []).entries()) {
    const outcome = checkContact(contact)
    if (outcome.ok) contacts.push(outcome.contact)
    else issues.push(...prefixed(outcome.issues, `body/contacts/${index}`))
  }
  for (const email of duplicateEmails(contacts)) issues.push({ path: 'body/contacts', ...inWords(`Two contacts share ${email}.`, `Due contatti hanno la stessa e-mail ${email}.`) })
  return { issues, identity, addresses, contacts }
}

/** parties.create: a party with its first tax identity, addresses and contacts (SAL-001, SCM-001). */
export async function createParty(caller: CommandCaller, body: CreatePartyBody, idempotencyKey?: string): Promise<PartyView> {
  const context = contextOf(caller)
  const companyId = body.companyId ?? null
  const id = newId()
  assertMayWrite(context, PARTIES_MANAGE, { id, companyId })
  const { companyId: _company, status: _status, taxIdentity: _identity, addresses: _addresses, contacts: _contacts, ...fields } = body
  const outcome = newParty(fields)
  const children = childrenOf(body, today())
  const issues = [...(outcome.ok ? [] : prefixed(outcome.issues)), ...children.issues]
  if (issues.length > 0 || !outcome.ok) throw invalid(issues)
  const party = outcome.party

  const { result } = await command(caller, { name: 'parties.create', idempotencyKey, input: body }, async (tools) => {
    const { tx } = tools
    if (companyId !== null && !(await tx.company.findUnique({ where: { id: companyId }, select: { id: true } }))) throw invalid([{ path: 'body/companyId', ...inWords('No such company.', 'Questa azienda non c’è.') }])
    if (await codeTaken(tx, party.code)) throw codeConflict(party.code)
    await insertParty(tools, { id, companyId, status: body.status ?? 'ACTIVE', fields: party, identity: children.identity, addresses: children.addresses, contacts: children.contacts })
    return viewInTx(tx, id, tools.now)
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw codeConflict(party.code)
    throw error
  })
  return result
}

// ---- update ------------------------------------------------------------------------------------------------------------

/** parties.update: the fields sent (versioned, COL-078). The company, status and children have their own routes. */
export async function updateParty(caller: CommandCaller, partyId: string, body: UpdatePartyBody, idempotencyKey?: string): Promise<PartyView> {
  const context = contextOf(caller)
  const seen = await readParty(caller, partyId)
  assertMayWrite(context, PARTIES_MANAGE, seen)
  assertWritable(seen.status)
  const { version, ...patch } = body
  const preview = changeParty(partyFieldsOf(seen), patch as PartyPatch)
  if (!preview.ok) throw invalid(prefixed(preview.issues))
  if (preview.changed.length === 0) return getParty(caller, partyId)

  const { result } = await command(
    caller,
    { name: 'parties.update', idempotencyKey, input: { partyId, ...body }, record: { type: 'Party', id: partyId, expectedVersion: version } },
    async (tools) => {
      const { tx } = tools
      const row = await tx.party.findUniqueOrThrow({ where: { id: partyId }, select: PARTY_COLUMNS })
      assertWritable(row.status)
      const current = partyFieldsOf(row)
      const change = changeParty(current, patch as PartyPatch)
      if (!change.ok) throw invalid(prefixed(change.issues))
      const next = change.party
      if (change.changed.includes('code') && (await codeTaken(tx, next.code, partyId))) throw codeConflict(next.code)
      // B-W2b-311: a party with supplier kinds or a supplier status keeps a supplier role (B-W2b-287's gap), in words.
      if (change.changed.includes('roles')) await assertSupplierRoleKept(tx, partyId, next.tradeName ?? next.legalName, current.roles, next.roles)
      if (change.changed.includes('roles')) await assertAdviserRoleMayGo(tx, actorOf(context), { id: partyId, companyId: row.companyId }, current.roles, next.roles)
      const changes = Object.fromEntries(change.changed.map((field) => [field, next[field]])) as Partial<PartyFields>
      await tx.party.update({ where: { id: partyId }, data: { ...changes, roles: changes.roles ? [...changes.roles] : undefined }, select: { id: true } })
      const before = Object.fromEntries(change.changed.map((field: PartyField) => [field, current[field]]))
      tools.audit({ recordType: 'Party', recordId: partyId, companyId: row.companyId, before, after: changes })
      tools.emit({ type: 'party.updated', subject: partyId, companyId: row.companyId, payload: { partyId, code: next.code, fields: [...change.changed] } })
      return viewInTx(tx, partyId, tools.now)
    },
  ).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new ConflictError('The party code is taken.', 'Questo codice è già preso.')
    throw error
  })
  return result
}

// ---- status ------------------------------------------------------------------------------------------------------------

/** The status moves, each its own route and command: where it starts, where it ends, who may, whether a reason is needed. */
export const MOVES = {
  activate: { name: 'parties.activate', from: ['PROSPECT'], to: 'ACTIVE', permission: PARTIES_MANAGE, reason: false },
  block: { name: 'parties.block', from: ['ACTIVE'], to: 'BLOCKED', permission: PARTIES_BLOCK, reason: true },
  unblock: { name: 'parties.unblock', from: ['BLOCKED'], to: 'ACTIVE', permission: PARTIES_BLOCK, reason: false },
  archive: { name: 'parties.archive', from: ['PROSPECT', 'ACTIVE'], to: 'ARCHIVED', permission: PARTIES_MANAGE, reason: false },
  reactivate: { name: 'parties.reactivate', from: ['ARCHIVED'], to: 'ACTIVE', permission: PARTIES_MANAGE, reason: false },
} as const satisfies Record<string, { name: `parties.${string}`; from: readonly PartyStatus[]; to: PartyStatus; permission: string; reason: boolean }>
export type PartyMove = keyof typeof MOVES

const MOVE_REFUSAL: Readonly<Record<PartyMove, string>> = {
  activate: saidAlways('Only a prospect is activated.', 'Si approva solo chi è ancora potenziale: rileggi la pagina.'),
  block: saidAlways('Only an active party is blocked.', 'Si blocca solo chi è attivo.'),
  unblock: saidAlways('Only a blocked party is unblocked.', 'Si sblocca solo chi è bloccato.'),
  archive: saidAlways('A blocked party is unblocked before it is archived, so the block is never lost; an archived one is archived already.', 'Chi è bloccato si sblocca prima di archiviarlo, così il blocco non si perde; chi è archiviato lo è già.'),
  reactivate: saidAlways('Only an archived party is reactivated.', 'Si riattiva solo chi è archiviato.'),
}

/** parties.activate | block | unblock | archive | reactivate (versioned); a block keeps its reason in the audit row. */
export async function moveParty(caller: CommandCaller, partyId: string, move: PartyMove, body: { version: number; reason?: string | undefined }, idempotencyKey?: string): Promise<PartyView> {
  const context = contextOf(caller)
  const spec = MOVES[move]
  const seen = await readParty(caller, partyId)
  assertMayWrite(context, spec.permission, seen)
  const problems = reasonProblems(body.reason, spec.reason)
  if (problems.length > 0) throw invalid(prefixed(problems))
  if (!(spec.from as readonly PartyStatus[]).includes(seen.status)) throw new InvalidStateError(MOVE_REFUSAL[move])
  const reason = body.reason?.trim() || undefined

  const { result } = await command(
    caller,
    { name: spec.name, idempotencyKey, input: { partyId, ...body }, record: { type: 'Party', id: partyId, expectedVersion: body.version, transition: { machine: partyMachine, to: spec.to } } },
    async (tools) => {
      const { tx, record } = tools
      const from = record!.from as PartyStatus
      if (!(spec.from as readonly PartyStatus[]).includes(from)) throw new InvalidStateError(MOVE_REFUSAL[move])
      // B-W2b-189 (COL-048, B-W2b-177's seam): the documents the company's rules need before a party is active — a BLOCK rule
      // not met refuses the move in words; the WARN ones not met are kept in the audit row.
      const documents = spec.to === 'ACTIVE' ? await assertRequiredDocuments(tools, { recordType: 'Party', recordId: partyId, toStatus: 'ACTIVE' }) : null
      // B-W2b-311 (SCM-008): activating a prospect approves it as a supplier too (its supplier status was PROSPECT).
      if (move === 'activate') await approveOnActivation(tools, partyId)
      // Its people's portal sessions end with it (30 days on their own device too): active again, they sign in again.
      const sessionsEnded = spec.to === 'BLOCKED' || spec.to === 'ARCHIVED' ? await endPartySessions(tx, { partyId, now: tools.now }) : 0
      tools.audit({ recordType: 'Party', recordId: partyId, companyId: seen.companyId, before: { status: from }, after: { status: spec.to, ...(sessionsEnded > 0 ? { sessionsEnded } : {}), ...(documents && documents.sentences.length > 0 ? { documentWarnings: documents.sentences } : {}) }, ...(reason ? { reason } : {}) })
      tools.emit({ type: 'party.status_changed', subject: partyId, companyId: seen.companyId, payload: { partyId, code: seen.code, from, status: spec.to } })
      const view = await viewInTx(tx, partyId, tools.now)
      // The block's own audit row is written after this work: the answer names it from here.
      return spec.to === 'BLOCKED' ? { ...view, blocked: { reason: reason ?? null, at: toUtcIso(tools.now) } } : view
    },
  )
  return result
}

/**
 * owr-s2-ov3 (design/finish-audit-2026-12-03 BLOCKS A15; the override kit): an ARCHIVED customer made ACTIVE again inside another
 * command — the office's order for it, its PARTY_ARCHIVED passed with a reason by one who may reactivate it (parties.manage: the
 * order's plan asked it, sales/orders/order-stops). As `reactivate` above: the documents its company's rules need before a party is
 * active (a BLOCK rule not met refuses in words; the WARN ones in the audit row), the audit row (`parties.reactivate`) and
 * party.status_changed. Not archived (any more): nothing.
 */
export async function reactivateInCommand(tools: CommandTools, partyId: string): Promise<void> {
  const { tx } = tools
  const row = await tx.party.findUnique({ where: { id: partyId }, select: { id: true, code: true, companyId: true, status: true, version: true } })
  if (!row || row.status !== 'ARCHIVED') return
  const documents = await assertRequiredDocuments(tools, { recordType: 'Party', recordId: partyId, toStatus: 'ACTIVE' })
  const { count } = await tx.party.updateMany({ where: { id: partyId, version: row.version, status: 'ARCHIVED' }, data: { status: MOVES.reactivate.to, version: row.version + 1 } })
  if (count !== 1) throw new ConflictError('The customer changed meanwhile: read it again.', 'Il cliente è cambiato nel frattempo: ricarica la pagina.')
  tools.audit({ action: MOVES.reactivate.name, recordType: 'Party', recordId: partyId, companyId: row.companyId, before: { status: 'ARCHIVED' }, after: { status: MOVES.reactivate.to, ...(documents && documents.sentences.length > 0 ? { documentWarnings: documents.sentences } : {}) } })
  tools.emit({ type: 'party.status_changed', subject: partyId, companyId: row.companyId, payload: { partyId, code: row.code, from: 'ARCHIVED', status: MOVES.reactivate.to } })
}

export type { PartyRowData }
