/**
 * Publish on a day — a small shop for its tests (services/publish-plan): a family of two sizes that is live on Amazon IT and eBay IT, the
 * people, and a stand-in for the studio's content review of one place. The stand-in saves its row as the real review does, so the real
 * publish door takes it. Nothing here talks to a channel. The test names the database first (`vi.mock('@nexus/database')`).
 */
import { randomUUID } from 'node:crypto'
import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID } from '../lib/workspace-context.js'

export const shopIds: Record<string, string> = {}
/** What the test says that Nexus and the channel hold now, and what happens while a review is being made. */
export const shopState = { titles: {} as Record<string, string>, live: {} as Record<string, string>, unread: false, fullPrice: null as null | number, issues: [] as unknown[], during: null as null | (() => Promise<unknown>), reviews: 0 }
export const shopAsBefore = () => { Object.assign(shopState, { titles: {}, live: {}, unread: false, fullPrice: null, issues: [], during: null, reviews: 0 }) }
let counter = 0

/** The studio's review of one place: a title and a description per variation, from what the test says Nexus and the channel hold. */
export async function shopPreview(productId: string, scope: any, userId: string | null, options: any = {}): Promise<any> {
  const value = (v: string) => ({ state: 'value' as const, value: v })
  shopState.reviews += 1
  const during = shopState.during; shopState.during = null
  await during?.()
  const seed = (await prisma.product.findFirst({ where: { id: productId, deletedAt: null }, select: { id: true, parentId: true } }))!
  const familyId = seed.parentId ?? seed.id
  const products = await prisma.product.findMany({ where: { deletedAt: null, OR: [{ id: familyId }, { parentId: familyId }] }, select: { id: true, sku: true, parentId: true }, orderBy: { sku: 'asc' } })
  const sold = products.some(p => p.parentId) ? products.filter(p => p.parentId) : products
  const changes = sold.flatMap(p => (['title', 'description'] as const).map(field => {
    const ours = field === 'title' ? shopState.titles[p.sku] ?? `New ${p.sku}` : 'Warm', theirs = field === 'title' ? shopState.live[`${p.sku}|${scope.marketplace}`] ?? `Old ${p.sku}` : 'Warm'
    const send = ours !== theirs && !shopState.unread
    return { id: JSON.stringify([p.id, field]), productId: p.id, sku: p.sku, field, label: field === 'title' ? 'Title' : 'Description', current: value(ours), lastAccepted: value(`Old ${p.sku}`),
      channel: shopState.unread ? { state: 'unknown' as const, reason: 'Amazon did not answer.' } : value(theirs), status: shopState.unread ? 'CANNOT_COMPARE' : send ? 'SEND' : 'SAME', localChanged: send, channelChanged: false,
      selectable: send, selectedByDefault: send, reason: shopState.unread ? 'The channel could not be compared: Amazon did not answer.' : 'Changed in Nexus', operation: 'replace' }
  }))
  const id = randomUUID(), expiresAt = new Date(Date.now() + 15 * 60_000)
  const review = { id, productId, scope, accountLabel: 'acc', aliasLabel: '', mode: 'live', action: 'update', excluded: 0, issues: [...shopState.issues], expiresAt: expiresAt.toISOString(), changes,
    rows: products.map(p => ({ productId: p.id, sku: p.sku, title: p.sku, existing: true, mode: 'partial', ...(options.startAs ? { startsAs: options.startAs } : {}) })) }
  await prisma.bulkOperation.create({ data: { id, userId, status: 'PREVIEW', productCount: products.length, changeCount: 0, kind: 'studio-publication', productId: familyId, channel: scope.channel, marketplace: scope.marketplace,
    channelConnectionId: scope.accountId, aliasKey: '', expiresAt, ...(options.batchId ? { batchId: options.batchId } : {}),
    changes: { kind: 'studio-publication', publicationKey: `key-${familyId}-${scope.channel}-${scope.marketplace}`, productId, scope, revision: id, changeVersion: 1, changePlan: { kind: 'amazon-changes', changes,
      // eBay's Full update: the price goes in the request, and no line shows it.
      ...(shopState.fullPrice === null ? {} : { publication: { full: { xml: `<Variation><SKU>${sold[0].sku}</SKU><StartPrice>${shopState.fullPrice}</StartPrice></Variation>` } } }) }, review } } as never })
  return review
}
/** The tick route: the ticks and their token on the saved review. */
export async function shopSelect(_productId: string, id: string, selectedIds: string[]): Promise<any> {
  const row = (await prisma.bulkOperation.findUnique({ where: { id } }))!, token = `token-${id}`
  const selection = { reviewId: id, selectedIds, fieldCount: selectedIds.length, products: [], token }
  await prisma.bulkOperation.update({ where: { id }, data: { changeCount: selectedIds.length, changes: { ...(row.changes as object), selection } as never } })
  return selection
}

export async function shopPerson(name: string, role: string | null) {
  const user = await prisma.userProfile.create({ data: { displayName: name, email: `${name.toLowerCase()}@planned.test` } })
  const membership = await prisma.workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: user.id, status: 'active' } })
  if (role) { await prisma.workspaceMemberRole.create({ data: { membershipId: membership.id, roleId: shopIds[role] } }); await prisma.userRole.create({ data: { userId: user.id, roleId: shopIds[role] } }) }
  return user.id
}

export async function shopFamily(prefix = `PP-${++counter}`) {
  const root = (await prisma.product.create({ data: { sku: prefix, name: `${prefix} coat`, basePrice: 10, isParent: true, fulfillmentMethod: 'FBM' } as never })).id
  const kids: Record<string, string> = {}, listings: Record<string, string> = {}
  for (const size of ['S', 'M']) kids[size] = (await prisma.product.create({ data: { sku: `${prefix}-${size}`, name: `${prefix} ${size}`, basePrice: 10, parentId: root, fulfillmentMethod: 'FBM' } as never })).id
  for (const [name, productId] of [['root', root], ['S', kids.S], ['M', kids.M]] as const) for (const [channel, marketplace, account] of [['AMAZON', 'IT', shopIds.amazon], ['EBAY', 'IT', shopIds.ebay]] as const)
    listings[`${channel}-${name}`] = (await prisma.channelListing.create({ data: { productId, channel, marketplace, region: marketplace, channelMarket: `${channel}_${marketplace}`, channelConnectionId: account, aliasKey: '', fulfillmentMethod: 'FBM',
      listingStatus: 'ACTIVE', isPublished: true, externalListingId: `EXT-${prefix}`, quantity: 5, price: 10 } as never })).id
  return { root, kids, listings, sku: prefix }
}

/** Two accounts, three markets, and the roles Owner, Publisher and Viewer. */
export async function openShop() {
  const market = { region: 'EU', currency: 'EUR', language: 'it', languages: ['it'] }
  await prisma.marketplace.createMany({ data: [{ channel: 'AMAZON', code: 'IT', name: 'Amazon Italy', ...market }, { channel: 'AMAZON', code: 'DE', name: 'Amazon Germany', ...market }, { channel: 'EBAY', code: 'IT', name: 'eBay Italy', ...market }] as never })
  shopIds.amazon = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'a', displayName: 'Shop A', isActive: true, isPrimary: true } as never })).id
  shopIds.ebay = (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'b', displayName: 'Shop B', externalAccountId: 'b1', isActive: true, isPrimary: true } as never })).id
  shopIds.OWNER = (await prisma.role.create({ data: { key: 'OWNER', name: 'Owner', permissions: [] } })).id
  shopIds.PUBLISHER = (await prisma.role.create({ data: { key: 'PLANNED_PUBLISHER', name: 'Publisher', permissions: ['products.view', 'products.publish'] } })).id
  shopIds.VIEWER = (await prisma.role.create({ data: { key: 'PLANNED_VIEWER', name: 'Viewer', permissions: ['products.view'] } })).id
  shopIds.owner = await shopPerson('Olga', 'OWNER'); shopIds.anna = await shopPerson('Anna', 'PUBLISHER'); shopIds.bruno = await shopPerson('Bruno', 'PUBLISHER')
}
