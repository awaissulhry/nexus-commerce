/**
 * Messages › Settings › Test — does this account work now? eBay, Instagram, Messenger: one small read, nothing is written there. Mail: nobody can
 * make Amazon or Etsy write a mail, so Nexus waits for the next one and says so (`testAskedAt`, then `testOkAt`).
 */
import prisma from '../../../db.js'
import { EbayMessageReadError, ebayMessageAccount, listConversations } from '../../cx/connectors/ebay/message-client.js'
import { refuse } from '../refusal.js'
import { ebayReadOn } from './ebay-read.js'
import { readsMails } from './mail/own-box.js'
import { ensureMetaSources, isMetaKind } from './meta-accounts.js'
import { chatError, listMetaConversations } from './meta-client.js'
import { metaReadOn } from './meta-read.js'
import { mayRead, META_CHAT_RIGHTS, META_SETTINGS, signInEnded } from '../meta-window.js'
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
  // So does a Page or an Instagram account that was chosen a moment ago.
  if (!row && (id.startsWith('new:INSTAGRAM_API:') || id.startsWith('new:MESSENGER_API:'))) {
    const made = (await ensureMetaSources()).find((source) => `new:${source.account.sourceKey}` === id)
    row = made ? await find({ id: made.id }) : null
  }
  if (!row) return refuse('NOT_FOUND', 'This account is not here.')
  if (!row.isOn) refuse('HELD', 'This account is switched off.')
  if (row.kind === 'WHATSAPP_API') refuse('HELD', 'Write a WhatsApp to your number from another phone. Nexus sees it by itself.')
  if (isMetaKind(row.kind)) return testMeta(row.id)
  if (row.kind !== 'EBAY_API') {
    if (!(await readsMails())) refuse('SWITCH_OFF', OFF)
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

/** One page of the list of chats at Meta. It says no more than that Meta answers: whose chats Meta holds back, it never tells. */
async function testMeta(id: string): Promise<string> {
  if (!metaReadOn()) refuse('SWITCH_OFF', OFF)
  const account = (await ensureMetaSources()).find((source) => source.id === id)?.account
  if (!account) return refuse('HELD', `This account is not chosen any more. Choose it in ${META_SETTINGS}.`)
  if (signInEnded(account.authStatus)) refuse('HELD', `The sign-in at Meta ended. Put a new key in ${META_SETTINGS} first.`)
  if (!mayRead(account.platform, account.granted)) refuse('HELD', `The key at Meta still has no right “${META_CHAT_RIGHTS[account.platform][0]}”. Make a new key with it, and put it in ${META_SETTINGS}.`)
  const now = new Date()
  try {
    await listMetaConversations(account)
  } catch (error) {
    const words = chatError(error, account.platform).message
    await prisma.messageSource.update({ where: { id }, data: { testAskedAt: now, testOkAt: null, lastReadError: words } })
    return refuse('HELD', words)
  }
  await prisma.messageSource.update({ where: { id }, data: { testAskedAt: now, testOkAt: now, lastReadError: null } })
  return id
}
