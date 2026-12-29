/**
 * Messages › Settings › WhatsApp — the door Meta must know. One press makes it: an address nobody can guess, for this business alone (it
 * stands in MessageSource.address, unique over all businesses, so it names the business before any other thing is known). A person puts
 * the address and the word beside it into Meta's app; Meta asks once ("verify"), and from then on tells Nexus of each message.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import prisma from '../../../../db.js'
import { isOwnConnection, listActiveConnections } from '../../../connection-resolver.service.js'
import { publicApiOrigin } from '../../../public-api-origin.js'
import { refuse } from '../../refusal.js'
import { sourceKeyOf } from '../source-store.js'
import { ownNumber } from './whatsapp-number.js'

export const WHATSAPP_KIND = 'WHATSAPP_API'
export const WHATSAPP_DOOR = /^wa-[a-f0-9]{32}$/
/** The word Meta sends back when it checks the address. It opens nothing: every message is proven by the signature of the app. */
export const verifyWordOf = (door: string): string => createHash('sha256').update(`nexus-whatsapp-verify:${door}`).digest('hex').slice(0, 32)
/** The whole address, or null when this server has no public one. */
export function doorUrl(door: string): string | null {
  const origin = publicApiOrigin()
  return 'origin' in origin ? `${origin.origin}/webhooks/whatsapp/${door}` : null
}
export const NO_PUBLIC_ADDRESS = 'The server has no public address yet, so Meta cannot reach it.'

/** Makes the door of this business for its number. Pressed twice, it is the same door. Answers the row's id. */
export async function setUpWhatsApp(input: Record<string, unknown>, actor: string): Promise<string> {
  const account = (await listActiveConnections('META')).filter(isOwnConnection).find((row) => row.id === input.connectionId)
  if (!account) return refuse('NOT_FOUND', 'Meta is not connected here. Connect it in Channels › Meta first.')
  if (doorUrl('wa-') === null) return refuse('SWITCH_OFF', NO_PUBLIC_ADDRESS)
  const sourceKey = sourceKeyOf(WHATSAPP_KIND, account.id), number = ownNumber(input.number)
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.messageSource.createMany({ skipDuplicates: true, data: [{ kind: WHATSAPP_KIND, connectionId: account.id, sourceKey, label: 'WhatsApp', sendingAddress: number, address: `wa-${randomBytes(16).toString('hex')}` }] })
    const row = await tx.messageSource.findFirstOrThrow({ where: { sourceKey }, select: { id: true, sendingAddress: true } })
    if (row.sendingAddress !== number) await tx.messageSource.update({ where: { id: row.id }, data: { sendingAddress: number } })
    if (count) await tx.auditLog.create({ data: { userId: actor, entityType: 'MessageSource', entityId: row.id, action: 'message-source.set-up', after: { kind: WHATSAPP_KIND, connectionId: account.id } as Prisma.InputJsonValue } })
    return row.id
  })
}
