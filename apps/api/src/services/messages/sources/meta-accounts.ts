/**
 * Messages › Instagram, Messenger — which Facebook Page and which Instagram account this business chose (Settings › Channels › Meta), and
 * the row of each in Messages › Settings (MessageSource). Only these are ever read or answered: the choice is one business's own
 * (MetaAccountLink, one business per Page), and the gateway refuses every other Page. Reads our own database only, never Meta.
 *
 * A row belongs to one Page or one Instagram account: "<kind>:<connection>:<its number at Meta>". When a person chooses another Page, that
 * one gets a row and a first read of its own; the old row stays for its chats and is shown no more.
 */
import prisma from '../../../db.js'
import type { SourceKind } from '@nexus/shared/messages'
import { isOwnConnection } from '../../connection-resolver.service.js'
import { sourceKeyOf } from './source-store.js'
import type { MetaPlatform } from '../meta-window.js'

export const META_KIND = { INSTAGRAM: 'INSTAGRAM_API', MESSENGER: 'MESSENGER_API' } as const satisfies Record<MetaPlatform, SourceKind>
const PRODUCT = { INSTAGRAM: 'INSTAGRAM', MESSENGER: 'PAGE' } as const satisfies Record<MetaPlatform, string>
export const isMetaKind = (kind: string): kind is 'INSTAGRAM_API' | 'MESSENGER_API' => kind === META_KIND.INSTAGRAM || kind === META_KIND.MESSENGER
export const platformOf = (kind: 'INSTAGRAM_API' | 'MESSENGER_API'): MetaPlatform => (kind === META_KIND.INSTAGRAM ? 'INSTAGRAM' : 'MESSENGER')

export interface MetaChatAccount {
  platform: MetaPlatform
  connectionId: string
  /** The Page through which Meta answers; null = nobody chose one. Instagram needs it too. */
  pageId: string | null
  /** Our side of every chat: the Page, or the Instagram account. */
  ownId: string
  /** The name of the Instagram account at Meta ("my_shop"); null for a Page. */
  ownUserName: string | null
  label: string
  /** The rights Meta said the key has; empty = Meta never said. */
  granted: string[]
  authStatus: string
  sourceKey: string
}

const nameIn = (metadata: unknown, field: string): string | null => {
  const value = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>)[field] : null
  return typeof value === 'string' && value.trim() ? value.trim() : null
}
const isId = (value: string) => /^\d{1,25}$/.test(value)

/** The Page and the Instagram account this business chose, Instagram first. None connected or chosen = an empty list. */
export async function metaChatAccounts(): Promise<MetaChatAccount[]> {
  const links = await prisma.metaAccountLink.findMany({
    where: { product: { in: Object.values(PRODUCT) }, connection: { channelType: 'META', isActive: true } }, orderBy: [{ product: 'asc' }, { id: 'asc' }],
    select: { product: true, externalId: true, label: true, metadata: true, connectionId: true, connection: { select: { workspaceId: true, authStatus: true, grantedScopes: true } } },
  })
  const own = links.filter((link) => isId(link.externalId) && isOwnConnection(link.connection) && link.connection.authStatus !== 'disconnected')
  return own.map((link): MetaChatAccount => {
    const platform: MetaPlatform = link.product === PRODUCT.INSTAGRAM ? 'INSTAGRAM' : 'MESSENGER'
    const userName = platform === 'INSTAGRAM' ? nameIn(link.metadata, 'username')?.replace(/^@/, '') ?? null : null
    return {
      platform, connectionId: link.connectionId, pageId: own.find((l) => l.product === PRODUCT.MESSENGER && l.connectionId === link.connectionId)?.externalId ?? null, ownId: link.externalId, ownUserName: userName,
      label: (userName ? `@${userName}` : nameIn(link.metadata, 'name') ?? link.label.trim()) || (platform === 'INSTAGRAM' ? 'Instagram' : 'Facebook Page'),
      granted: link.connection.grantedScopes, authStatus: link.connection.authStatus, sourceKey: sourceKeyOf(META_KIND[platform], link.connectionId, [link.externalId]),
    }
  })
}

export interface MetaSource { id: string; isOn: boolean; cursorAt: Date | null; account: MetaChatAccount }
/** Every chosen account gets its row by itself: there is nothing to set up here but the choice in Settings › Channels › Meta. */
export async function ensureMetaSources(): Promise<MetaSource[]> {
  const accounts = await metaChatAccounts()
  if (!accounts.length) return []
  const where = { sourceKey: { in: accounts.map((a) => a.sourceKey) } }
  const known = new Set((await prisma.messageSource.findMany({ where, select: { sourceKey: true } })).map((row) => row.sourceKey))
  const missing = accounts.filter((account) => !known.has(account.sourceKey))
  if (missing.length) await prisma.messageSource.createMany({ skipDuplicates: true, data: missing.map((a) => ({ kind: META_KIND[a.platform], connectionId: a.connectionId, sourceKey: a.sourceKey, label: a.label.slice(0, 60) })) })
  const rows = await prisma.messageSource.findMany({ where, select: { id: true, sourceKey: true, isOn: true, cursorAt: true } })
  return accounts.flatMap((account) => rows.filter((row) => row.sourceKey === account.sourceKey).map((row) => ({ id: row.id, isOn: row.isOn, cursorAt: row.cursorAt, account })))
}
