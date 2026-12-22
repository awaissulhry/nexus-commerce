import type { FactoryClient } from '@nexus/factory-db'
import type { OkWord } from '@nexus/factory-domain/threads/chat/oks'
import type { CommandTx } from '../../../core/command'

/** What people said under messages with one tap, as each reader reads it (the acts: ./oks.ts). Free of the write side's imports, so every read of messages takes it. */

type Reader = FactoryClient | CommandTx

export interface OksView {
  readonly ok: number
  readonly later: number
  readonly mine: OkWord | null
  /** Who of them the reader reads by name, the first five; absent: the floor, which reads counts alone. */
  readonly who?: string[]
}

/** Of these messages, what people said under each (none: not in the map). `names`: every name of the office and the customer; one customer's own; none. */
export async function oksOf(client: Reader, messageIds: readonly string[], reader: { readonly id: string; readonly names: 'ALL' | { readonly partyId: string } | null; /** The name that stands for the customer's people, for a reader who knows no person of theirs (../reader-words.ts). */ readonly customer?: string | null }): Promise<Map<string, OksView>> {
  const out = new Map<string, OksView>()
  if (messageIds.length === 0) return out
  const rows = await client.messageOk.findMany({ where: { messageId: { in: [...messageIds] } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], take: 2_000, select: { messageId: true, byKind: true, byId: true, partyId: true, word: true } })
  if (rows.length === 0) return out
  const { names } = reader
  const named = names === null ? [] : [...new Set(rows.filter((row) => row.byKind !== 'WORKER' && (names === 'ALL' || row.partyId === names.partyId)).map((row) => row.byId))]
  const people = new Map((named.length === 0 ? [] : await client.user.findMany({ where: { id: { in: named } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
  for (const row of rows) {
    const now = out.get(row.messageId) ?? { ok: 0, later: 0, mine: null, ...(names === null ? {} : { who: [] }) }
    const name = reader.customer && row.partyId !== null ? reader.customer : people.get(row.byId)
    out.set(row.messageId, {
      ok: now.ok + (row.word === 'OK' ? 1 : 0),
      later: now.later + (row.word === 'LATER' ? 1 : 0),
      mine: row.byId === reader.id ? row.word : now.mine,
      ...(now.who ? { who: name && now.who.length < 5 && !(name === reader.customer && now.who.includes(name)) ? [...now.who, name] : now.who } : {}),
    })
  }
  return out
}

/** The message with what people said under it (nothing said: as it was). */
export const withOks = <T extends { readonly id: string }>(view: T, oks: ReadonlyMap<string, OksView>): T & { oks?: OksView } => (oks.has(view.id) ? { ...view, oks: oks.get(view.id)! } : view)
