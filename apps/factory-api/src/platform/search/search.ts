import { ACCOUNTING_VIEW } from '@nexus/factory-domain/accounting/permissions'
import type { FactoryClient } from '@nexus/factory-db'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import type { Actor, Grant } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { ORDERS_VIEW, ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions'
import type { SearchAnswer, SearchMatch } from '@nexus/factory-domain/search/contracts'
import { queryWords, SEARCH_LIMITS, type SearchQuery } from '@nexus/factory-domain/search/text'
import { saidReturn } from '@nexus/factory-domain/sales/returns/find'
import { SEARCH_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin' // N33
import type { CommandCaller } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { ApiError } from '../../core/errors'
import { asksOf, choiceOf } from '../list-filters/where' // N33
// B-TH-097: each message hit is read again against its thread (the record type's gate, the thread's scope now).
import { designsSomewhere } from '@nexus/factory-domain/threads/designer/contact' // the designer's wall
import { readsMessage } from '../threads/designer-wall'
import { conversationFilter, ORDER_THREAD_TYPES } from '../threads/order-wall'
import { wallScopesOf } from '../threads/records' // B-PR-08a part 2: a work order's, hold's or NCR's message hit through its customer
// tw-s S.4: a message hit names its sender as its thread shows it — a floor worker only through the site's gate.
import type { AuthorKind } from '@nexus/factory-domain/threads/rules'
import { workerGatesFor } from '../../modules/people/privacy/worker-gate'

/**
 * GET /search (B-W2a-32; PLT-153; design shell.search: the palette's Exact number and Records groups, the All results
 * page). Finds the reader's records by number and name with typos forgiven:
 *
 *   - the query is folded as the entries' text is (factory-domain search/text: lower case, no accents) and cut into
 *     words; EVERY word must be in the entry's text — as typed (inside a word: `42` finds `ord-2026-00042`), or, for a
 *     word of 3 letters or more, as a similar word (pg_trgm `word_similarity` ≥ SEARCH_LIMITS.wordSimilarity: `pisra`
 *     finds `pista`). The query typed whole also matches an entry's number exactly, case aside (a scan, a paste).
 *     Why not `"searchText" % $1` (whole-text similarity): an entry's text is its number, name and more, so one name in
 *     it scores far under any threshold (`pista` against an order's text: 0.125); word similarity scores the best
 *     matching extent of the text instead (1.0);
 *   - only what the reader may open: an entry is seen through a grant that holds its view permission AND reaches its
 *     company, site and party (a null column is not limited), exactly as can()/scopeWhere() treat the record itself;
 *     B-PR-08a: an entry of several customers (`everyParty`) only through a grant that reaches every customer;
 *   - ordered: the number typed whole first, then every word found as typed, then by how alike, then by where the
 *     words sit (a record's own number and name come first in its text), the screen's company (and tenant-wide records)
 *     before other companies', the newest entry first;
 *   - `counts` per record type (the type filter aside) for the results page's chips; `asOf` = the tenant index's newest
 *     write. Results hold no money (entries have none);
 *   - B-TH-097: messages only when asked (type=Message, optionally of one record's thread), each read again against its thread.
 * The query runs as one raw statement of the reader's office scope (row-level security holds the tenant), values bound.
 */

interface Row {
  recordType: string
  recordId: string
  number: string | null
  title: string
  subtitle: string | null
  status: string | null
  area: string
  companyId: string | null
  siteId: string | null
  exact: boolean
  inside: boolean
  indexedAt: Date
  total: number
}

/** Bound values as `$n` placeholders. */
class Values {
  readonly list: unknown[] = []
  add(value: unknown): string {
    this.list.push(value)
    return `$${this.list.length}`
  }
  /** A list of plain ids or names (no comma in any) as a text array. */
  textArray(values: readonly string[]): string {
    return `string_to_array(${this.add(values.join(','))}::text, ',')`
  }
}

const SCOPE_COLUMNS = [
  ['companyId', 'companies'],
  ['siteId', 'sites'],
  ['partyId', 'parties'],
] as const satisfies readonly (readonly [string, keyof Grant])[]

/** An entry that is no message of an order's (or its request's) conversation. */
const NOT_ORDER_TALK = `(e."recordType" <> 'Message' OR NOT EXISTS (SELECT 1 FROM "Message" om JOIN "Thread" ot ON ot."tenantId" = om."tenantId" AND ot.id = om."threadId" WHERE om.id = e."recordId" AND ot."recordType" IN (${[...ORDER_THREAD_TYPES].map((type) => `'${type}'`).join(', ')})))`

/** An entry that is no message of an adviser's own conversation (the accountant's: threads/chat/account). */
const NOT_ADVISER_TALK = `(e."recordType" <> 'Message' OR NOT EXISTS (SELECT 1 FROM "Message" am JOIN "Thread" ah ON ah."tenantId" = am."tenantId" AND ah.id = am."threadId" JOIN "Party" ap ON ap."tenantId" = ah."tenantId" AND ap.id = ah."recordId" WHERE am.id = e."recordId" AND ah."recordType" = 'Party' AND 'CONSULTANT' = ANY (ap."roles"::text[])))`

/** The entries the reader may see: OR over their grants of (view permission held AND company, site, party reached). */
function visibleSql(actor: Actor, values: Values): string | null {
  if (actor.audience !== 'office') return null
  const seen = new Set<string>()
  const clauses: string[] = []
  for (const grant of actor.grants) {
    if (grant.permissions.length === 0) continue
    const key = JSON.stringify([[...grant.permissions].sort(), grant.companies, grant.sites, grant.parties])
    if (seen.has(key)) continue
    seen.add(key)
    const parts = [`e."viewPermission" = ANY(${values.textArray(grant.permissions)})`]
    for (const [column, scope] of SCOPE_COLUMNS) {
      const set = grant[scope]
      if (set === 'all') continue
      parts.push(`(e."${column}" IS NULL OR e."${column}"::text = ANY(${values.textArray(set as readonly string[])}))`)
    }
    // ---- B-PR-08a part 2 (the brand wall): an entry of several customers, or of customer work of none (SearchEntry.everyParty, the
    // ONE marker, B-PR-01), only through a grant that reaches every customer — a list never does, however long.
    if (grant.parties !== 'all') parts.push(`NOT e."everyParty"`)
    // ---- end B-PR-08a
    // The designer's wall: a factory designer's grant finds no word the customer and the office share (an entry of a message carries its
    // direction as its status); messageRecords reads each hit again against its conversation.
    if (designsSomewhere({ audience: 'office', grants: [grant] })) parts.push(`(e."recordType" <> '${MESSAGE_TYPE}' OR e."status" = 'INTERNAL_NOTE')`)
    clauses.push(`(${parts.join(' AND ')})`)
  }
  if (clauses.length === 0) return null
  // The order wall (threads/order-wall): who holds no right on any order finds no word of an order's conversation, nor how many there are.
  // Who sees some orders: messageRecords asks for each hit's own order.
  const noOrders = !actor.grants.some((grant) => grant.permissions.includes(ORDERS_VIEW) || grant.permissions.includes(ORDERS_VIEW_OWN))
  // So for the accountant's: who holds no right to the accounting finds none of it, nor how many there are.
  const noBooks = !actor.grants.some((grant) => grant.permissions.includes(ACCOUNTING_VIEW))
  return `(${clauses.join(' OR ')})${noOrders ? ` AND ${NOT_ORDER_TALK}` : ''}${noBooks ? ` AND ${NOT_ADVISER_TALK}` : ''}`
}

/** The match of the query's words and its number, and the expressions the order reads. */
function matchSql(query: SearchQuery, values: Values) {
  const text = 'e."searchText"'
  const words = query.words.map((word) => ({ word, at: values.add(word), fuzzy: word.length >= SEARCH_LIMITS.fuzzyWordLength }))
  // Bound only when a word is long enough to use it: the database refuses a value no part of the question names (a search for "12").
  const threshold = words.some(({ fuzzy }) => fuzzy) ? values.add(SEARCH_LIMITS.wordSimilarity) : null
  const inside = words.map(({ at }) => `strpos(${text}, ${at}) > 0`)
  const each = words.map(({ at, fuzzy }, index) => (fuzzy ? `(${inside[index]} OR word_similarity(${at}, ${text}) >= ${threshold}::real)` : inside[index]!))
  const score = words.map(({ at, fuzzy }, index) => (fuzzy ? `word_similarity(${at}, ${text})` : `CASE WHEN ${inside[index]} THEN 1 ELSE 0 END`))
  // Where in the text the words sit: the text starts with the number and the name, so a record found by its own name
  // comes before one that only names it among its other words (an order naming its customer).
  const position = words.map(({ at }) => `CASE WHEN strpos(${text}, ${at}) > 0 THEN strpos(${text}, ${at}) ELSE ${SEARCH_LIMITS.maxText} END`)
  // "Return #4", as a parcel says it, with or without the brand before it: the customer's own number, a word of its own in the return's text.
  const said = saidReturn(query.whole)
  const ofReturn = said
    ? ` OR (e."recordType" = 'ReturnAuthorisation' AND strpos(' ' || ${text} || ' ', ${values.add(` ${said.seq} `)}) > 0${queryWords(said.before).words.map((word) => ` AND strpos(${text}, ${values.add(word)}) > 0`).join('')})`
    : ''
  const exact = `((e."number" IS NOT NULL AND lower(e."number") = ${values.add(query.whole.toLowerCase())})${ofReturn})`
  return {
    exact,
    inside: inside.length > 0 ? `(${inside.join(' AND ')})` : 'false',
    match: each.length > 0 ? `(${exact} OR (${each.join(' AND ')}))` : exact,
    score: score.length > 0 ? `(${score.join(' + ')})` : '0',
    position: position.length > 0 ? `(${position.join(' + ')})` : '0',
  }
}

export function officeOf(caller: CommandCaller): OfficeContext {
  const context = caller.factoryContext
  if (!context) throw new ApiError('unauthenticated')
  if (context.audience !== 'office') throw new ApiError('forbidden')
  return context
}

export interface SearchParams {
  readonly q: string
  readonly type?: string | undefined
  /** N33: the results page's filter bar. */
  readonly f?: string | undefined
  readonly limit: number
  readonly offset: number
  /** B-TH-097: with type=Message, the messages of this record's thread only. */
  readonly recordType?: string | undefined
  readonly recordId?: string | undefined
  /** B-TH-231: only these record types (the files' "Use on" picker: the types a thread resolver knows). */
  readonly types?: readonly string[] | undefined
}

// ---- B-TH-097 (threads plan TH-9, G11: search inside messages, office only) -----------------------------------------------------
/**
 * Messages are found only when asked (type=Message: the results page's Messages chip, "Search in the thread" with its record):
 * never among the records of the palette or of every type. Their entries are seen as the thread is read (threads.read over the
 * thread's company, site and party; a gated record type's notes are never indexed: indexers/message.ts); each hit is then read
 * again here, against its thread as it is NOW (its gate and scope: a thread that took its customer since is that customer's), and
 * named with the record it opens. A hit that fails is left out, unannounced.
 */
export const MESSAGE_TYPE = 'Message'

/** A message hit read again: the record it opens and (tw-s S.4) when and by whom it was written, as its thread shows it. */
interface MessageHit {
  readonly record: { readonly type: string; readonly id: string }
  readonly message: { readonly at: string; readonly authorName: string | null; readonly authorKind: AuthorKind }
}

async function messageRecords(client: FactoryClient, context: OfficeContext, ids: readonly string[]): Promise<Map<string, MessageHit>> {
  const seen = new Map<string, MessageHit>()
  if (ids.length === 0) return seen
  const actor = actorOf(context)
  const rows = await client.message.findMany({ where: { id: { in: [...ids] } }, select: { id: true, /* tw-s S.4 */ at: true, authorKind: true, authorName: true, /* the designer's wall */ audience: true, eventKey: true, authorId: true, thread: { select: { recordType: true, recordId: true, companyId: true, siteId: true, partyId: true } } } })
  const scopeOf = await wallScopesOf(client, rows.map((row) => row.thread)) // B-PR-08a part 2: the thread's customer now
  const reads = await conversationFilter(client, context, THREADS_READ) // an order's conversation asks the right to see that order
  const readable = rows.filter((row) => {
    const scope = scopeOf(row.thread)
    return reads({ type: row.thread.recordType, id: row.thread.recordId }, scope) && readsMessage(actor, row.thread.recordType, scope, row)
  })
  // ---- tw-s S.4 (W-112, wall R10): a floor worker is named only while their thread's site's gate is open (each site read once).
  const gates = await workerGatesFor(client, readable.filter((row) => row.authorKind === 'WORKER').map((row) => row.thread.siteId))
  for (const row of readable) {
    const hidden = row.authorKind === 'WORKER' && !gates.at(row.thread.siteId).open
    seen.set(row.id, { record: { type: row.thread.recordType, id: row.thread.recordId }, message: { at: toUtcIso(row.at), authorName: hidden ? null : row.authorName, authorKind: row.authorKind } })
  }
  // ---- end tw-s S.4
  return seen
}
// ---- end B-TH-097

// ---- N33: the filter bar of All results ---------------------------------------------------------------------------------------
/** What the entries a person may see hold in one column (the choices of the bar): the search's own wall; never the messages'. */
export async function entryCodes(client: FactoryClient, actor: Actor, column: 'recordType' | 'status' | 'companyId'): Promise<string[]> {
  const values = new Values()
  const visible = visibleSql(actor, values)
  if (!visible) return []
  const rows = await client.$queryRawUnsafe<{ code: string }[]>(
    `SELECT DISTINCT e."${column}"::text AS "code" FROM "SearchEntry" e WHERE ${visible} AND e."recordType" <> '${MESSAGE_TYPE}' AND e."${column}" IS NOT NULL`,
    ...values.list,
  )
  return rows.map((row) => row.code)
}

const anyOf = (column: string, picked: readonly string[] | undefined, values: Values): string => (picked && picked.length > 0 ? ` AND ${column} IN (${picked.map((value) => values.add(value)).join(', ')})` : '')
// ---- end N33

const matchOf = (row: Pick<Row, 'exact' | 'inside'>): SearchMatch => (row.exact ? 'number' : row.inside ? 'words' : 'similar')

export async function searchRecords(caller: CommandCaller, params: SearchParams): Promise<SearchAnswer> {
  const context = officeOf(caller)
  const query = queryWords(params.q)
  const bar = asksOf(actorOf(context), SEARCH_FILTERS, params.f) // N33
  const empty: SearchAnswer = { query: query.text, words: [...query.words], tooShort: query.tooShort, results: [], counts: [], total: 0, nextOffset: null, asOf: null }
  return caller.withClient(async (client) => {
    const newest = await client.searchEntry.aggregate({ _max: { indexedAt: true } })
    const asOf = newest._max.indexedAt ? toUtcIso(newest._max.indexedAt) : null
    if (query.tooShort) return { ...empty, asOf }
    const values = new Values()
    const visible = visibleSql(actorOf(context), values)
    if (!visible) return { ...empty, asOf }
    const sql = matchSql(query, values)
    // B-TH-097: messages only when asked (and then, with a record, that record's thread alone).
    const types = [...new Set([...(params.type ? [params.type] : []), ...(choiceOf(bar, 'type') ?? [])])]
    const asked = types.includes(MESSAGE_TYPE)
    const thread =
      params.type === MESSAGE_TYPE && params.recordType && params.recordId
        ? ` AND EXISTS (SELECT 1 FROM "Message" m JOIN "Thread" t ON t."tenantId" = m."tenantId" AND t.id = m."threadId" WHERE m.id = e."recordId" AND t."recordType" = ${values.add(params.recordType)} AND t."recordId" = ${values.add(params.recordId)}::uuid)`
        : ''
    // B-TH-231: a caller may keep to some record types (the picker of a file's other record).
    const among = params.types && params.types.length > 0 ? ` AND e."recordType" = ANY(${values.textArray(params.types)})` : ''
    const where = `${visible} AND ${sql.match}${asked ? thread : ` AND e."recordType" <> '${MESSAGE_TYPE}'`}${among}${anyOf('e."status"', choiceOf(bar, 'status'), values)}${anyOf('e."companyId"::text', choiceOf(bar, 'company'), values)}`
    const countValues = values.list.length
    const typed = anyOf('e."recordType"', types, values)
    // B-W2b-36: with no company chosen this term is left out (a bare `true DESC` is a constant ORDER BY: PostgreSQL refuses it).
    const here = context.companyId ? `coalesce(e."companyId" = ${values.add(context.companyId)}::uuid, true) DESC, ` : ''
    const limit = values.add(params.limit)
    const offset = values.add(params.offset)
    const rows = await client.$queryRawUnsafe<Row[]>(
      `SELECT e."recordType", e."recordId"::text AS "recordId", e."number", e."title", e."subtitle", e."status", e."area",
              e."companyId"::text AS "companyId", e."siteId"::text AS "siteId", ${sql.exact} AS "exact", ${sql.inside} AS "inside",
              e."indexedAt", (count(*) OVER ())::int AS "total"
         FROM "SearchEntry" e
        WHERE ${where}${typed}
        ORDER BY ${sql.exact} DESC, ${sql.inside} DESC, ${sql.score} DESC, ${sql.position} ASC, ${here}e."indexedAt" DESC, e."id"
        LIMIT ${limit}::int OFFSET ${offset}::int`,
      ...values.list,
    )
    const counts = await client.$queryRawUnsafe<{ recordType: string; count: number }[]>(
      `SELECT e."recordType", (count(*))::int AS "count" FROM "SearchEntry" e WHERE ${where} GROUP BY e."recordType" ORDER BY 2 DESC, 1`,
      ...values.list.slice(0, countValues),
    )
    const total = rows[0]?.total ?? (params.offset > 0 ? counts.reduce((sum, entry) => sum + (types.length === 0 || types.includes(entry.recordType) ? entry.count : 0), 0) : 0)
    // B-TH-097: each message hit read again against its thread now, with the record it opens.
    const records = await messageRecords(client, context, rows.filter((row) => row.recordType === MESSAGE_TYPE).map((row) => row.recordId))
    const shown = rows.filter((row) => row.recordType !== MESSAGE_TYPE || records.has(row.recordId))
    return {
      query: query.text,
      words: [...query.words],
      tooShort: false,
      results: shown.map((row) => ({
        recordType: row.recordType,
        recordId: row.recordId,
        number: row.number,
        title: row.title,
        subtitle: row.subtitle,
        status: row.status,
        area: row.area,
        companyId: row.companyId,
        siteId: row.siteId,
        match: matchOf(row),
        indexedAt: toUtcIso(new Date(row.indexedAt)),
        ...(records.has(row.recordId) ? { record: records.get(row.recordId)!.record, /* tw-s S.4 */ message: records.get(row.recordId)!.message } : {}),
      })),
      counts,
      total,
      nextOffset: params.offset + rows.length < total ? params.offset + rows.length : null,
      asOf,
    }
  })
}
