import type { Prisma } from '../src/generated/prisma/client'
import { StyleArtworkMethod } from '../src/generated/prisma/enums'
import { seedDay } from '../src/seed-calendar' // the seeds' future follows the calendar (B-W2b-F53)
import { seedUuid, type SeedContext } from '../src/seeding'
import { seed as seedCore } from './_core'
import { seed as seedPortalAuth } from './portal-auth'
import { seed as seedProduct } from './product'
import { seed as seedSales } from './sales'
import { seed as seedThreads } from './threads'

/**
 * owr-b-1 (lane owr- "the order workflow, the rest", BASE schema wave 1, DB-A a.7): the demo rows of the chat, the floor rooms and
 * the rest, per tenant of seed/_core.ts. Made up and harmless:
 *
 *   ChatGroup           P1's two groups (P1 = SEED-C1, the demo brand): "Sizes and fit" (blue, layers), made by P1's portal
 *                       buyer, with two people in it (the buyer and the owner, both added by the buyer); "Logos 2027" (violet,
 *                       tag), made by the owner, with the owner in it. No group has a conversation yet (a thread is made with
 *                       its first message), so every count of threads and messages stays as it was.
 *   ChatMention         P1's reply on the threads seed's quote thread (INBOUND, from P1) names the owner (a shared message: the
 *                       mention carries P1; a portal session may name people in its own party's messages, so the generated
 *                       isolation copy of this plain row is one a portal session may write).
 *   CustomerFileAsk     P1's buyer asks the factory for "The size chart as a PDF" on SEED-SO-0001 (the sales seed's order of
 *                       P1, company A), due 4 December (the seeds' future): open.
 *   FloorRoom           "Floor · everybody" of each seeded plant: A1 and B1 (A1's first: its id starts with eight zeros, the
 *                       plain row a generated copy may repeat at another site of company A). The floor chat stays OFF at every
 *                       site (no legal gate FLOOR_CHAT is in force: D13).
 *   StyleArtwork        two logo rows on the product seed's demo style: A "Seed club logo" (left chest, 80 × 40 mm, print,
 *                       Pantone 186 C) and B "Seed sponsor patch" (back, top, 240 × 60 mm, patch, white on black); no file yet.
 *   ProductTypeProfile  the rough standard cost of a piece on two product types (Hoodie 18.50, Molded part 6.20, in cents) and
 *                       Molded part a type of small parts (one basket per size cell).
 *
 * Written in the tenant's office scope, as the API writes for any person of the tenant (the guards of …_owr_chat_rest_guards
 * accept a portal person of P1 there); the file ask in P1's portal scope as its buyer (the office has no insert on it). The CLI runs the seeds in name order and this file sorts before the seeds it builds on, so
 * it runs them first (each idempotent). A second run adds nothing (createMany … skipDuplicates; the types' values are written
 * again as they are).
 *
 * Who makes a row with these columns (owr-b-1 a.7, the brief's grep): OrderStructure, ProductTypeProfile and StyleImage are made in
 * seed/product.ts, seed/styles-depth.ts, src/testing/order-structures.ts and the API's PG tests without the new columns, which are
 * nullable or defaulted by the database (routeKind PRODUCT, smallParts false, view / roughStandardCost / routeTemplateId null):
 * nothing there changes.
 */

/** Fixed instants of the seeds' history (before SEED_DAY), so the seed never depends on the clock. */
const AT = new Date('2026-11-14T09:00:00.000Z')
const later = (minutes: number): Date => new Date(AT.getTime() + minutes * 60_000)

export interface OwrChatRestSeed {
  readonly tenantId: string
  readonly partyId: string
  readonly groupIds: { readonly sizes: string; readonly logos: string }
  readonly memberIds: readonly string[]
  readonly mentionId: string
  readonly fileAskId: string
  /** The floor rooms by site code (A1, B1). */
  readonly floorRoomIds: Readonly<Record<string, string>>
  readonly artworkIds: readonly string[]
}

export async function seed(context: SeedContext): Promise<OwrChatRestSeed> {
  const { db, namespace } = context
  const core = await seedCore(context)
  const portal = await seedPortalAuth(context)
  const product = await seedProduct(context)
  const sales = await seedSales(context)
  await seedThreads(context)
  const id = (key: string): string => seedUuid(namespace, key)
  /** An id that sorts first: the plain row a generated isolation copy repeats. */
  const zeros = (key: string): string => `00000000${id(key).slice(8)}`
  const tenantId = core.tenantId
  const ownerId = core.actorId
  const p1 = id('party:P1')
  const buyer = portal.userIds.p1Buyer
  const quoteThread = id('threads:quote:Q1')
  const replyOfP1 = id('threads:message:quote-in')
  /** The product seed's ids of its product types (product.ts: lastId(`product:type:<key>`)). */
  const typeId = (key: string): string => `ffffffff${id(`product:type:${key}`).slice(8)}`

  const made: OwrChatRestSeed = {
    tenantId,
    partyId: p1,
    groupIds: { sizes: zeros('owr:chat-group:P1:sizes'), logos: id('owr:chat-group:P1:logos') },
    memberIds: [zeros('owr:chat-member:sizes:buyer'), id('owr:chat-member:sizes:owner'), id('owr:chat-member:logos:owner')],
    mentionId: zeros('owr:chat-mention:quote-in:owner'),
    fileAskId: zeros('owr:customer-file-ask:SO1:size-chart'),
    floorRoomIds: Object.fromEntries(core.sites.map((site) => [site.code, site.code === 'A1' ? zeros(`owr:floor-room:${site.code}`) : id(`owr:floor-room:${site.code}`)])),
    artworkIds: [zeros('owr:style-artwork:A'), id('owr:style-artwork:B')],
  }

  const groups: Prisma.ChatGroupCreateManyInput[] = [
    { id: made.groupIds.sizes, partyId: p1, name: 'Sizes and fit', tone: 'blue', icon: 'layers', createdById: buyer, createdAt: AT, updatedAt: AT },
    { id: made.groupIds.logos, partyId: p1, name: 'Logos 2027', tone: 'violet', icon: 'tag', createdById: ownerId, createdAt: later(30), updatedAt: later(30) },
  ]
  const members: Prisma.ChatGroupMemberCreateManyInput[] = [
    { id: made.memberIds[0] as string, groupId: made.groupIds.sizes, partyId: p1, userId: buyer, addedById: buyer, addedAt: AT },
    { id: made.memberIds[1] as string, groupId: made.groupIds.sizes, partyId: p1, userId: ownerId, addedById: buyer, addedAt: later(1) },
    { id: made.memberIds[2] as string, groupId: made.groupIds.logos, partyId: p1, userId: ownerId, addedById: ownerId, addedAt: later(30) },
  ]
  const mentions: Prisma.ChatMentionCreateManyInput[] = [
    { id: made.mentionId, threadId: quoteThread, messageId: replyOfP1, partyId: p1, userId: ownerId, createdAt: AT },
  ]
  const fileAsks: Prisma.CustomerFileAskCreateManyInput[] = [
    {
      id: made.fileAskId,
      companyId: id('company:A'),
      partyId: p1,
      recordType: 'SalesOrder',
      recordId: sales.orderId,
      what: 'The size chart as a PDF',
      dueOn: new Date(`${seedDay('2026-12-04')}T00:00:00.000Z`),
      askedById: buyer,
      createdAt: later(60),
      updatedAt: later(60),
    },
  ]
  const floorRooms: Prisma.FloorRoomCreateManyInput[] = core.sites.map((site) => ({
    id: made.floorRoomIds[site.code] as string,
    companyId: site.companyId,
    siteId: site.id,
    createdAt: AT,
    createdById: ownerId,
  }))
  const artworks: Prisma.StyleArtworkCreateManyInput[] = [
    { id: made.artworkIds[0] as string, styleId: product.styleId, seq: 0, name: 'Seed club logo', place: 'chestL', widthMm: 80, heightMm: 40, method: StyleArtworkMethod.PRINT, colourReference: 'Pantone 186 C', createdAt: AT, updatedAt: AT, createdById: ownerId },
    { id: made.artworkIds[1] as string, styleId: product.styleId, seq: 1, name: 'Seed sponsor patch', place: 'backT', widthMm: 240, heightMm: 60, method: StyleArtworkMethod.PATCH, colourReference: 'White on black', createdAt: later(5), updatedAt: later(5), createdById: ownerId },
  ]

  await db.withScope({ audience: 'office', tenantId, actorId: ownerId }, async (client) => {
    await client.chatGroup.createMany({ data: groups, skipDuplicates: true })
    await client.chatGroupMember.createMany({ data: members, skipDuplicates: true })
    await client.chatMention.createMany({ data: mentions, skipDuplicates: true })
    await client.floorRoom.createMany({ data: floorRooms, skipDuplicates: true })
    await client.styleArtwork.createMany({ data: artworks, skipDuplicates: true })
    // The product types' new values: a second run writes the same values again.
    await client.productTypeProfile.updateMany({ where: { id: typeId('hoodie') }, data: { roughStandardCost: 1850 } })
    await client.productTypeProfile.updateMany({ where: { id: typeId('molded') }, data: { roughStandardCost: 620, smallParts: true } })
  })
  // The ask is the customer's: written in P1's portal scope as its buyer (the office answers asks, it makes none).
  await db.withScope({ audience: 'partner', tenantId, actorId: buyer, partyId: p1 }, (client) => client.customerFileAsk.createMany({ data: fileAsks, skipDuplicates: true }))
  return made
}
