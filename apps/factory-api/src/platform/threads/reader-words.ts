import type { FactoryClient } from '@nexus/factory-db'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { hasTwoLanguages, inLanguage } from '@nexus/factory-domain/threads/two-languages'
import type { CommandTx } from '../../core/command'
import { readsCustomerWords, type WallScope } from './records'

/**
 * What ONE office reader reads of messages already found for them (every wall asked before):
 *
 *   the app's own lines   in the reader's language, one short line (factory-domain threads/two-languages: the message holds both);
 *   a factory designer    whom of the customer's people the office passed on is the customer, never the person: its name stands for theirs, as the
 *                         writer and where the text itself signs with it ("signed by …"). With a contact to write they talk to a person, by name.
 */
type Client = FactoryClient | CommandTx

/** The customer's name that stands for its people; null: this reader reads the names as they are (everybody but such a designer). */
export async function customerNameFor(client: Client, actor: Actor, recordType: string, scope: WallScope): Promise<string | null> {
  if (actor.audience !== 'office' || !scope.partyId || readsCustomerWords(actor, recordType, scope)) return null
  const party = await client.party.findUnique({ where: { id: scope.partyId }, select: { legalName: true, tradeName: true } })
  return party ? (party.tradeName ?? party.legalName) : null
}

interface Written {
  readonly authorKind: string
  readonly authorName: string | null
}

/** A message as this reader reads its writer (and the writer's name in its text). */
export function writtenFor<T extends Written>(row: T, customer: string | null): T {
  if (customer === null || row.authorKind !== 'PARTY') return row
  const name = row.authorName?.trim() ?? ''
  const { bodyText } = row as { readonly bodyText?: unknown }
  return { ...row, authorName: customer, ...(typeof bodyText === 'string' && name.length > 2 ? { bodyText: bodyText.replaceAll(name, customer) } : {}) }
}

/** The channel a face is asked with: a writer the reader knows only as the customer has no person's face. */
export const faceChannel = (row: Written & { readonly channel: string }, customer: string | null): string => (customer !== null && row.authorKind === 'PARTY' ? 'APP' : row.channel)

/** The app's lines among these messages in the reader's own language (one read of it, and none when there is no such line). */
export async function inOwnLanguage<T extends { readonly bodyText: string; readonly audience?: string }>(client: Client, userId: string, rows: readonly T[]): Promise<T[]> {
  const isLine = (row: T): boolean => row.audience !== 'PARTNER' && hasTwoLanguages(row.bodyText)
  if (!rows.some(isLine)) return [...rows]
  const locale = (await client.user.findUnique({ where: { id: userId }, select: { locale: true } }))?.locale === 'it' ? 'it' : 'en'
  return rows.map((row) => (isLine(row) ? { ...row, bodyText: inLanguage(row.bodyText, locale) } : row))
}
