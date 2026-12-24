import type { Prisma } from '@nexus/factory-db'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { holds, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { newDesignsOf } from '../../sales/orders/floor-designs'
import { currentPictures, isOnFloor, mayReachFloor, PICTURE_FILE, type PictureFile } from '../../sales/orders/floor-picture'
import { lineDesigns } from '../../sales/configurator/line-designs'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { filePictures } from '../../product/images/small-pictures'
import { FLOOR_MESSAGES } from '../dispatch/mywork-messages'
import { productLooksOf } from '../print-start/store'
import type { Reader } from '../scans/store'
import type { BasketPictureView } from './pictures-contract'

/**
 * The picture of a basket — ONE rule for the phone, the board, the team leader's lists, the office's page of the basket, the final check, the package
 * and the design page: the design of its OWN order line; a line without one, the order's picture when the whole order is this ONE product (of
 * several, it can show another one: gloves are never sewn from the picture of a jacket); without that, the product's (the front of its colour
 * version, else its picture with no side marked). `of` says which. The PRINTED card the same, but never the order's picture (cardPicturesOf).
 *
 *   the floor   only a file shared with the floor of its site (sales/orders/floor-designs.ts). A line whose design the floor may not see shows no
 *               other order file in its place: a red suit is never made from the picture of a blue one
 *   the office  the same picture, whether the floor has it or not
 *   since       when the floor got another design than the one the basket was printed with (a fortnight long); null: none
 * Asked by the basket's cell (one colour and size of one line in a work order), for a whole list in a few reads. Read through the tenant's system
 * view for the floor (it reads no order), after the caller's own checks of who may see the basket.
 */

export interface BasketPicture {
  readonly fileId: string
  readonly contentType: string
  readonly of: 'LINE' | 'ORDER' | 'PRODUCT'
  readonly since: Date | null
}

const DAY_MS = 86_400_000

/** Of baskets, by their cell. */
export async function basketPicturesOf(db: Reader, cellIds: readonly string[], audience: 'floor' | 'office'): Promise<Map<string, BasketPicture>> {
  const cells = await cellsOf(db, cellIds)
  const lines = await linePicturesOf(db, cells.flatMap((cell) => (cell.salesOrderLineId ? [cell.salesOrderLineId] : [])))
  const out = new Map(
    cells.flatMap((cell) => {
      const line = cell.salesOrderLineId ? lines.get(cell.salesOrderLineId) : undefined
      return line && (audience === 'office' || isOnFloor(line.file, cell.workOrder.siteId)) ? [[cell.id, line.picture] as const] : []
    }),
  )
  for (const [id, look] of await productLooksOf(db, asksOf(cells.filter((cell) => !out.has(cell.id))))) out.set(id, ofProduct(look))
  return out
}

/**
 * Of the PRINTED cards of baskets, by their cell (../prints/sheet.ts): the design of its OWN line first, as on the phone, so two suits of one product
 * with two designs have two cards (its page is printed beside the card, so the card asks no sharing with the floor; never a priced file or body
 * data); a line without one, the product's: its front in the colour of the basket, else its picture with no side marked; else none: never the order's picture,
 * which can be another suit's.
 */
export async function cardPicturesOf(db: Reader, cellIds: readonly string[]): Promise<Map<string, BasketPicture>> {
  const cells = await cellsOf(db, cellIds)
  const lines = await linePicturesOf(db, cells.flatMap((cell) => (cell.salesOrderLineId ? [cell.salesOrderLineId] : [])))
  const out = new Map<string, BasketPicture>()
  for (const cell of cells) {
    const line = cell.salesOrderLineId ? lines.get(cell.salesOrderLineId) : undefined
    if (line?.picture.of === 'LINE') out.set(cell.id, line.picture)
  }
  for (const [id, look] of await productLooksOf(db, asksOf(cells.filter((cell) => !out.has(cell.id))))) out.set(id, ofProduct(look))
  return out
}

const CELL = { id: true, salesOrderLineId: true, colourwayId: true, workOrder: { select: { tenantId: true, companyId: true, siteId: true, styleId: true, styleRevisionId: true } } } as const
const cellsOf = async (db: Reader, cellIds: readonly string[]) => (cellIds.length === 0 ? [] : db.workOrderSize.findMany({ where: { id: { in: [...new Set(cellIds)] } }, select: CELL }))

type Cells = Awaited<ReturnType<typeof cellsOf>>
const asksOf = (cells: Cells) => cells.map((cell) => ({ key: cell.id, colourwayId: cell.colourwayId, ...cell.workOrder }))
const ofProduct = (look: { readonly fileId: string; readonly contentType: string }): BasketPicture => ({ ...look, of: 'PRODUCT', since: null })

/**
 * Of pieces of an order that are in no basket (a piece in a package), by their order line, for the office: the design or the order's picture. A line
 * with neither is left out: the caller shows its product's picture, by its own walls. It asks no file right: only after the caller's own check of who
 * may see the piece. A page that shows files by the reader's file right (the order, a question on it) asks `openPiecePicturesOf`.
 */
export async function piecePicturesOf(db: Reader, lineIds: readonly string[]): Promise<Map<string, BasketPicture>> {
  return new Map([...(await linePicturesOf(db, lineIds))].map(([id, line]) => [id, line.picture]))
}

/** The same, only those whose file this person may open: files.read over the FILE's company (a right in another company opens nothing here). */
export const openPiecePicturesOf = async (db: Reader, reader: Actor, lineIds: readonly string[]): Promise<Map<string, BasketPicture>> =>
  lineIds.length === 0 || !holds(reader, FILES_READ) ? new Map() : onlyOpen(db, reader, await piecePicturesOf(db, lineIds))

/** Of baskets, by their cell, for a page of the office that shows files by the reader's file right (the Design desk). */
export const openBasketPicturesOf = async (db: Reader, reader: Actor, cellIds: readonly string[]): Promise<Map<string, BasketPicture>> =>
  cellIds.length === 0 || !holds(reader, FILES_READ) ? new Map() : onlyOpen(db, reader, await basketPicturesOf(db, cellIds, 'office'))

async function onlyOpen(db: Reader, reader: Actor, pictures: Map<string, BasketPicture>): Promise<Map<string, BasketPicture>> {
  const ids = [...new Set([...pictures.values()].map((picture) => picture.fileId))]
  if (ids.length === 0) return pictures
  const open = await db.storedFile.findMany({
    where: { AND: [scopeWhere(reader, FILES_READ, { company: { field: 'companyId', nullable: true } }) as Prisma.StoredFileWhereInput, { id: { in: ids } }] },
    select: { id: true },
  })
  const mayOpen = new Set(open.map((file) => file.id))
  return new Map([...pictures].filter(([, picture]) => mayOpen.has(picture.fileId)))
}

/** The rule itself: each line's own design, else the picture of its order of one product, with its file (whether the floor has it is the caller's question). */
async function linePicturesOf(db: Reader, lineIds: readonly string[]): Promise<Map<string, { readonly picture: BasketPicture; readonly file: PictureFile }>> {
  const ids = [...new Set(lineIds)]
  const lines = ids.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { id: { in: ids } }, select: { id: true, orderId: true, quoteLineId: true, order: { select: { pictureFileId: true } } } })
  const designs = await lineDesigns(db, lines)
  const ofOne = await ordersOfOneProduct(db, lines.flatMap((line) => (line.order.pictureFileId && !designs.has(line.id) ? [line.orderId] : [])))
  const orderPicture = (line: (typeof lines)[number]) => (ofOne.has(line.orderId) ? line.order.pictureFileId : null)
  const current = await currentPictures(db, lines.flatMap((line) => orderPicture(line) ?? []))
  const named = new Map(lines.map((line) => [line.id, designs.get(line.id)?.fileId ?? current.get(orderPicture(line) ?? '')]))
  const fileIds = [...new Set([...named.values()].flatMap((fileId) => (fileId ? [fileId] : [])))]
  const files = new Map((fileIds.length === 0 ? [] : await db.storedFile.findMany({ where: { id: { in: fileIds } }, select: PICTURE_FILE })).map((file) => [file.id, file]))
  const news = await newDesignsOf(db, ids, new Date(serverClock.now().getTime() - FLOOR_MESSAGES.days * DAY_MS))
  return new Map(
    [...named].flatMap(([lineId, fileId]) => {
      const file = fileId ? files.get(fileId) : undefined
      if (!file || !mayReachFloor(file)) return []
      const told = news.get(lineId)
      return [[lineId, { file, picture: { fileId: file.id, contentType: file.contentType, of: designs.has(lineId) ? 'LINE' : 'ORDER', since: told?.fileId === file.id ? told.at : null } }] as const]
    }),
  )
}

/** Of these orders, those whose lines are all of one product: only there the order's picture is a picture of each of its pieces. */
async function ordersOfOneProduct(db: Reader, orderIds: readonly string[]): Promise<ReadonlySet<string>> {
  const ids = [...new Set(orderIds)]
  const products = ids.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { orderId: { in: ids } }, select: { orderId: true, styleId: true }, distinct: ['orderId', 'styleId'] })
  const count = new Map<string, number>()
  for (const { orderId } of products) count.set(orderId, (count.get(orderId) ?? 0) + 1)
  return new Set(ids.filter((id) => count.get(id) === 1))
}

/**
 * Of orders as a whole, for the office: the newest version of the picture chosen for each. An order without one is left out, and so is a file that shows
 * prices or a person's measures: who sees the work of an order may have no right to those. It asks no file right: only after the caller's own check of
 * who may see the order.
 */
export async function orderPicturesOf(db: Reader, orderIds: readonly string[]): Promise<Map<string, BasketPicture>> {
  const orders = orderIds.length === 0 ? [] : await db.salesOrder.findMany({ where: { id: { in: [...new Set(orderIds)] }, pictureFileId: { not: null } }, select: { id: true, pictureFileId: true } })
  const current = await currentPictures(db, orders.map((order) => order.pictureFileId!))
  const files = new Map((current.size === 0 ? [] : await db.storedFile.findMany({ where: { id: { in: [...current.values()] } }, select: PICTURE_FILE })).filter(mayReachFloor).map((file) => [file.id, file.contentType]))
  return new Map(
    orders.flatMap((order) => {
      const fileId = current.get(order.pictureFileId!)
      const contentType = fileId ? files.get(fileId) : undefined
      return fileId && contentType ? [[order.id, { fileId, contentType, of: 'ORDER', since: null }] as const] : []
    }),
  )
}

/**
 * Of orders as a whole, for a list of the office: the order's own picture; without one the design of its first line, else that line's product. The
 * same caller's check as `orderPicturesOf`.
 */
export async function orderLooksOf(db: Reader, orders: readonly { readonly id: string; readonly lineId: string | null }[]): Promise<Map<string, BasketPicture>> {
  const out = await orderPicturesOf(db, orders.map((order) => order.id))
  const bare = orders.filter((order) => !out.has(order.id) && order.lineId !== null)
  const designs = await piecePicturesOf(db, bare.map((order) => order.lineId!))
  for (const order of bare) if (designs.has(order.lineId!)) out.set(order.id, designs.get(order.lineId!)!)
  const rest = bare.filter((order) => !out.has(order.id))
  const lines = rest.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { id: { in: rest.map((order) => order.lineId!) } }, select: { orderId: true, tenantId: true, companyId: true, styleId: true, styleRevisionId: true, colourwayId: true } })
  for (const [id, look] of await productLooksOf(db, lines.map(({ orderId, ...line }) => ({ key: orderId, ...line })))) out.set(id, ofProduct(look))
  return out
}

/**
 * These pictures with an address of this moment each (a photo's small one, a PDF's own; `whole`: a photo's full size), at most `limit` files; one that no browser draws is left out. `caller`:
 * the tenant's system view for the floor. Never a file's name: it can hold a customer's.
 */
export async function pictureViews(caller: CommandCaller, pictures: ReadonlyMap<string, BasketPicture>, { limit = 200, whole = false }: { readonly limit?: number; readonly whole?: boolean } = {}): Promise<Map<string, BasketPictureView>> {
  const ids = [...new Set([...pictures.values()].map((picture) => picture.fileId))].slice(0, limit)
  const files = ids.length === 0 ? [] : await caller.withClient((client) => client.storedFile.findMany({ where: { id: { in: ids }, status: 'AVAILABLE' }, select: { id: true, contentType: true, storeAccountId: true, thumbnailKey: true, storageKey: true, status: true } }))
  const addresses = await filePictures(caller, files.map((file) => ({ ...file, originalName: file.contentType.startsWith('image/') ? 'design' : 'design.pdf' })), whole)
  return new Map(
    [...pictures].flatMap(([key, { since, ...picture }]) => {
      const address = addresses.get(picture.fileId)
      return address ? [[key, { ...picture, src: address.url, expiresAt: address.expiresAt, since: since ? toUtcIso(since) : null }] as const] : []
    }),
  )
}

/** The pictures of a whole list, by cell (the board, a team's list, the list of the check, the chain). */
export const shownPictures = async (caller: CommandCaller, db: Reader, cellIds: readonly string[], audience: 'floor' | 'office'): Promise<Map<string, BasketPictureView>> => pictureViews(caller, await basketPicturesOf(db, cellIds, audience))
