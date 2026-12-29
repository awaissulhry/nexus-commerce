/**
 * Messages › Settings › Test — does this account work now? eBay: one small read, nothing is written there. Mail: nobody can
 * make Amazon or Etsy write a mail, so Nexus waits for the next one and says so (`testAskedAt`, then `testOkAt`).
 */
import prisma from '../../../db.js'
import { envEnabled } from '../../../utils/env-flag.js'
import { EbayMessageReadError, ebayMessageAccount, listConversations } from '../../cx/connectors/ebay/message-client.js'
import { refuse } from '../refusal.js'
import { ebayReadOn } from './ebay-read.js'
import { INBOUND_MAIL_SWITCH } from './mail/mail-event.js'
import { ensureEbaySources, newSourceId, waitForMail } from './source-store.js'

const OFF = 'The server switch for reading is off.'

/** Answers the id of the row that was tested. */
export async function testSource(id: string, actor: string): Promise<string> {
  const find = (where: { id: string }) => prisma.messageSource.findFirst({ where, select: { id: true, kind: true, connectionId: true, isOn: true } })
  let row = await find({ id })
  // An eBay account shows before its first read; its row is made now.
  if (!row && id.startsWith('new:EBAY_API:')) {
    const made = (await ensureEbaySources()).find((source) => newSourceId('EBAY_API', source.connectionId, []) === id)
    row = made ? await find({ id: made.id }) : null
  }
  if (!row) return refuse('NOT_FOUND', 'This account is not here.')
  if (!row.isOn) refuse('HELD', 'This account is switched off.')
  if (row.kind === 'META_API') refuse('NOT_READY')
  if (row.kind !== 'EBAY_API') {
    if (!envEnabled(INBOUND_MAIL_SWITCH)) refuse('SWITCH_OFF', OFF)
    await waitForMail(row.id, actor)
    return row.id
  }
  if (!ebayReadOn()) refuse('SWITCH_OFF', OFF)
  const now = new Date()
  const account = row.connectionId ? await ebayMessageAccount(row.connectionId) : null
  if (!account?.signedIn || !account.hasRight) return refuse('HELD', 'Connect this eBay account again first.')
  try {
    await listConversations(account, { type: 'FROM_MEMBERS', since: new Date(now.getTime() - 3_600_000) })
  } catch (error) {
    const words = error instanceof EbayMessageReadError ? error.message : 'Nexus could not read eBay.'
    await prisma.messageSource.update({ where: { id: row.id }, data: { testAskedAt: now, testOkAt: null, lastReadError: words } })
    return refuse('HELD', words)
  }
  await prisma.messageSource.update({ where: { id: row.id }, data: { testAskedAt: now, testOkAt: now, lastReadError: null } })
  return row.id
}
