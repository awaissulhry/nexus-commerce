import type { TableUse } from '@nexus/factory-domain/imports/duplicates/rules'
import type { CommandTx } from '../../../core/command'

/**
 * What points to a record (B-W2b-427): every foreign key of the database that references the table's `id`, read from
 * the catalogue (so a table a later step adds is counted too, with no list here to forget), and how many rows of each
 * point to the given ids. Read only.
 *
 * Only what the caller's role may read is counted (`has_column_privilege` on the referencing column), under the row
 * walls of the session: a table the office role cannot read is not counted. A merge never deletes nor re-points a
 * document, so a row not counted still points to a record that exists (archived) — the same as a plain archive.
 */

/** The tables whose references are counted, by their own names (the model names: the schema maps none). */
export type ReferencedTable = 'Party' | 'PartyContact' | 'PartyAddress' | 'PartyTaxIdentity' | 'Item' | 'ItemColour' | 'Style' | 'Colourway' | 'Variant' | 'StyleRevision' | 'SizeScale'

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/
const quote = (name: string): string => {
  if (!IDENTIFIER.test(name)) throw new Error(`Not an identifier: ${JSON.stringify(name)}.`)
  return `"${name}"`
}

interface ForeignKey {
  readonly table: string
  readonly column: string
}

/** The (table, column) pairs that reference `<table>.id`, readable by the current role. */
async function foreignKeysTo(tx: Pick<CommandTx, '$queryRaw'>, table: ReferencedTable): Promise<ForeignKey[]> {
  const rows = await tx.$queryRaw<ForeignKey[]>`
    SELECT rel.relname::text AS "table", a.attname::text AS "column"
      FROM pg_constraint c
      JOIN pg_class rel ON rel.oid = c.conrelid
      JOIN pg_class target ON target.oid = c.confrelid
      JOIN pg_namespace ns ON ns.oid = target.relnamespace
      CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS k(local, referenced)
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.local
      JOIN pg_attribute r ON r.attrelid = c.confrelid AND r.attnum = k.referenced
     WHERE c.contype = 'f'
       AND target.relname = ${table}
       AND ns.nspname = current_schema()
       AND r.attname = 'id'
       AND has_column_privilege(c.conrelid, a.attnum, 'SELECT')
     ORDER BY 1, 2`
  return rows.filter((row) => IDENTIFIER.test(row.table) && IDENTIFIER.test(row.column))
}

/**
 * For each id, the tables (other than `except`) whose rows point to it and how many: one query over every foreign key.
 * Ids nothing points to are absent from the answer.
 */
export async function referencesTo(tx: Pick<CommandTx, '$queryRaw' | '$queryRawUnsafe'>, table: ReferencedTable, ids: readonly string[], except: readonly ForeignKey[] = []): Promise<Map<string, TableUse[]>> {
  const found = new Map<string, TableUse[]>()
  if (ids.length === 0) return found
  const keys = (await foreignKeysTo(tx, table)).filter((key) => !except.some((left) => left.table === key.table && left.column === key.column))
  if (keys.length === 0) return found
  const parts = keys.map(
    (key) =>
      `SELECT '${key.table}'::text AS "table", ${quote(key.column)}::text AS "id", count(*)::int AS "count" FROM ${quote(key.table)} WHERE ${quote(key.column)} = ANY($1::uuid[]) GROUP BY ${quote(key.column)}`,
  )
  const rows = await tx.$queryRawUnsafe<{ table: string; id: string; count: number }[]>(parts.join('\nUNION ALL\n'), [...ids])
  for (const row of rows) {
    const list = found.get(row.id) ?? []
    const same = list.find((use) => use.table === row.table)
    if (same) found.set(row.id, list.map((use) => (use === same ? { table: use.table, count: use.count + Number(row.count) } : use)))
    else found.set(row.id, [...list, { table: row.table, count: Number(row.count) }])
  }
  return found
}

/** The uses of one id (an empty list: nothing points to it). */
export async function usesOf(tx: Pick<CommandTx, '$queryRaw' | '$queryRawUnsafe'>, table: ReferencedTable, id: string, except: readonly ForeignKey[] = []): Promise<TableUse[]> {
  return (await referencesTo(tx, table, [id], except)).get(id) ?? []
}

// ---- what names a record without a key ---------------------------------------------------------------------------------

/** Tables that only keep a record of what happened, or tell somebody: naming a record there is no use of it. */
const ONLY_TOLD = ['Alert', 'AttentionAction', 'AttentionActionLog', 'AuditLog', 'ComposerDraft', 'DueTimer', 'EmailOutbound', 'ErasureRecord', 'ExportedDocument', 'IntegrationErrorItem', 'MessageMention', 'Notification', 'ProtectedView', 'ReadLog', 'RecordFollower', 'SearchEntry', 'SecurityEvent']

const tablesWith = async (tx: Pick<CommandTx, '$queryRaw'>, columns: readonly string[], type: string): Promise<{ table: string; column: string }[]> =>
  (
    await tx.$queryRaw<ForeignKey[]>`
      SELECT rel.relname::text AS "table", a.attname::text AS "column"
        FROM pg_class rel
        JOIN pg_namespace ns ON ns.oid = rel.relnamespace
        JOIN pg_attribute a ON a.attrelid = rel.oid AND a.attnum > 0 AND NOT a.attisdropped
        JOIN pg_type t ON t.oid = a.atttypid
       WHERE ns.nspname = current_schema() AND rel.relkind IN ('r', 'p') AND a.attname = ANY(${[...columns]}::text[]) AND t.typname = ${type}
         AND has_column_privilege(rel.oid, a.attnum, 'SELECT')
       ORDER BY 1, 2`
  ).filter((row) => IDENTIFIER.test(row.table) && IDENTIFIER.test(row.column))

type Named = ReadonlyMap<string, ReadonlySet<string>>
const byId = (rows: readonly { readonly id: string; readonly says: string }[]): Named => {
  const found = new Map<string, Set<string>>()
  for (const row of rows) found.set(row.id, (found.get(row.id) ?? new Set<string>()).add(row.says))
  return found
}

/** For each id, the tables that name it by a record type and an id (a note, a file, a claim, a task); a table that a later step adds counts too. */
export async function namedByType(tx: Pick<CommandTx, '$queryRaw' | '$queryRawUnsafe'>, recordTypes: readonly string[], ids: readonly string[]): Promise<Named> {
  if (ids.length === 0) return new Map()
  const typed = new Set((await tablesWith(tx, ['recordType'], 'text')).map((row) => row.table))
  const tables = (await tablesWith(tx, ['recordId'], 'uuid')).filter((row) => typed.has(row.table) && !ONLY_TOLD.includes(row.table))
  if (tables.length === 0) return new Map()
  const parts = tables.map(({ table }) => `SELECT DISTINCT "recordId"::text AS "id", '${table}'::text AS "says" FROM ${quote(table)} WHERE "recordType" = ANY($2::text[]) AND "recordId" = ANY($1::uuid[])`)
  return byId(await tx.$queryRawUnsafe<{ id: string; says: string }[]>(parts.join('\nUNION ALL\n'), [...ids], [...recordTypes]))
}

/** For each id, the tables that name it in a list of ids (`columns`: the names such lists have). */
export async function namedInLists(tx: Pick<CommandTx, '$queryRaw' | '$queryRawUnsafe'>, columns: readonly string[], ids: readonly string[]): Promise<Named> {
  if (ids.length === 0) return new Map()
  const lists = await tablesWith(tx, columns, '_uuid')
  if (lists.length === 0) return new Map()
  const parts = lists.map(({ table, column }) => `SELECT DISTINCT named::text AS "id", '${table}'::text AS "says" FROM ${quote(table)} CROSS JOIN LATERAL unnest(${quote(column)}) AS named WHERE ${quote(column)} && $1::uuid[] AND named = ANY($1::uuid[])`)
  return byId(await tx.$queryRawUnsafe<{ id: string; says: string }[]>(parts.join('\nUNION ALL\n'), [...ids]))
}

const OWNER_COLUMNS = ['styleId', 'revisionId', 'styleRevisionId']

/**
 * A size is named by its code, never by a key. For each of these ids (products and their versions), the sizes that a table names, as "size|Table": a table
 * that has the product or the version itself, or whose parent row has it (the sizes of a line of its materials, of its measures, of a set).
 */
export async function sizesNamed(tx: Pick<CommandTx, '$queryRaw' | '$queryRawUnsafe'>, ids: readonly string[], except: readonly string[]): Promise<Named> {
  if (ids.length === 0) return new Map()
  const one = await tablesWith(tx, ['size', 'baseSize', 'fromSize', 'toSize'], 'text')
  const many = await tablesWith(tx, ['sizes', 'appliesToSizes'], '_text')
  const owners = await tablesWith(tx, OWNER_COLUMNS, 'uuid')
  const parents = await tx.$queryRaw<{ table: string; column: string; parent: string }[]>`
    SELECT rel.relname::text AS "table", a.attname::text AS "column", target.relname::text AS "parent"
      FROM pg_constraint c
      JOIN pg_class rel ON rel.oid = c.conrelid
      JOIN pg_class target ON target.oid = c.confrelid
      JOIN pg_namespace ns ON ns.oid = target.relnamespace
      CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS k(local, referenced)
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.local
      JOIN pg_attribute r ON r.attrelid = c.confrelid AND r.attnum = k.referenced
     WHERE c.contype = 'f' AND ns.nspname = current_schema() AND r.attname = 'id' AND has_column_privilege(c.confrelid, r.attnum, 'SELECT') AND has_column_privilege(c.conrelid, a.attnum, 'SELECT')`
  const parts = [...one.map((row) => ({ ...row, list: false })), ...many.map((row) => ({ ...row, list: true }))]
    .filter((row) => !except.includes(row.table))
    .flatMap(({ table, column, list }) => {
      const size = list ? `unnest(t.${quote(column)})` : `t.${quote(column)}`
      const own = owners.filter((owner) => owner.table === table)
      if (own.length > 0) return own.map((owner) => `SELECT DISTINCT t.${quote(owner.column)}::text AS "id", ${size} || '|${table}' AS "says" FROM ${quote(table)} t WHERE t.${quote(owner.column)} = ANY($1::uuid[])`)
      return parents
        .filter((key) => key.table === table && IDENTIFIER.test(key.column) && !except.includes(key.parent))
        .flatMap((key) => owners.filter((owner) => owner.table === key.parent).map((owner) => `SELECT DISTINCT p.${quote(owner.column)}::text AS "id", ${size} || '|${table}' AS "says" FROM ${quote(table)} t JOIN ${quote(key.parent)} p ON p."id" = t.${quote(key.column)} WHERE p.${quote(owner.column)} = ANY($1::uuid[])`))
    })
  if (parts.length === 0) return new Map()
  return byId((await tx.$queryRawUnsafe<{ id: string; says: string | null }[]>(parts.join('\nUNION ALL\n'), [...ids])).flatMap((row) => (row.says === null ? [] : [{ id: row.id, says: row.says }])))
}
