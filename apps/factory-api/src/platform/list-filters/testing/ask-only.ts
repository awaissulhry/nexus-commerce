import type { FactoryClient } from '@nexus/factory-db'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { FILTER_LIMITS } from '@nexus/factory-domain/views/filters/term'
import type { ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'
import type { CommandCaller } from '../../../core/command'
// The client class is no package export (every real query runs through a scope): a test reads it where it lives.
import { PrismaClient } from '../../../../../../packages/factory-db/src/generated/prisma/client'

/**
 * N33, for tests: a database client that ASKS and has no database. Every read is checked against the schema (a relation, a field or a
 * value that does not exist throws, as it would on the real one) and answers no row. So a list's where and the choices of its bar are
 * proved to be questions the database knows, without PostgreSQL; what they find is the *.pg tests' business.
 */
export function askOnlyClient(): { readonly client: FactoryClient; /** The SQL asked, in order. */ readonly asked: string[] } {
  const asked: string[] = []
  const queryable = {
    provider: 'postgres' as const,
    adapterName: 'ask-only',
    queryRaw: async (query: { sql: string }) => {
      asked.push(query.sql)
      // A count (alone, or beside a first or last value) answers one row: zero and nothing. Every other read answers none, a count by group too.
      if (!/^SELECT (COUNT|MAX|MIN)\(/i.test(query.sql) || / GROUP BY /i.test(query.sql)) return { columnNames: [], columnTypes: [], rows: [] }
      const columns = [...query.sql.split(' FROM ')[0]!.matchAll(/AS "([^"]+)"/g)].map((match) => match[1]!)
      return { columnNames: columns, columnTypes: columns.map(() => 1), rows: [columns.map((name) => (name.startsWith('_count') ? 0 : null))] }
    },
    executeRaw: async () => 0,
    executeScript: async () => undefined,
    startTransaction: async () => {
      throw new Error('ask-only: no transaction here')
    },
    getConnectionInfo: () => ({ schemaName: 'public', supportsRelationJoins: false }),
    dispose: async () => undefined,
  }
  const adapter = { provider: 'postgres' as const, adapterName: 'ask-only', connect: async () => queryable }
  return { client: new PrismaClient({ adapter: adapter as never }) as unknown as FactoryClient, asked }
}

const ID = '0190f0e2-6666-7000-8000-000000000001'

/** An office person with these rights over the whole factory, whose reads go to the ask-only client. */
export function askOnlyCaller(client: FactoryClient, permissions: readonly Permission[]): CommandCaller {
  const factoryContext = { audience: 'office', tenantId: ID, actorId: ID, grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] }
  return { factoryContext, withClient: (read: (db: FactoryClient) => unknown) => read(client) } as unknown as CommandCaller
}

/** One term per way a list's bar can ask (every field, every word of a day, a window, a range), for a list to answer each without an error. */
export const everyAsk = (spec: ListFilterSpec): string[] =>
  spec.fields.flatMap((field) => {
    if (field.kind === 'choice') return [`${field.key}:${(field.values ?? [field.codes ? 'X' : ID, ...(field.none ? ['NONE'] : [])]).slice(0, FILTER_LIMITS.values).join(',')}`]
    if (field.kind === 'day') return [`${field.key}:${field.words.join(',')}`, `${field.key}>=2026-12-01;${field.key}<=2026-12-09`]
    return [`${field.key}>=1;${field.key}<=9`]
  })
