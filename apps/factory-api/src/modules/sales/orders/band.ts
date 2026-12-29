import type { Prisma } from '@nexus/factory-db'
import { FILES_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { can, scopeWhere } from '@nexus/factory-domain/core/permissions'
import { orderLifeOf } from '@nexus/factory-domain/sales/order-life'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import type { StillOpenKind } from '@nexus/factory-domain/sales/portal-ordering/still-open'
import type { RequestStatus } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { hasSmallPreview } from '../../../platform/files/thumbs/small'
import { mainPictureThumbnails } from '../../product/images/main-picture'
import { draftStillOpen, sheetLinesOf, shipToInUseOf } from '../portal-ordering/people'
import { readDraftFiles, readLines, readPeople, readRequest } from '../portal-ordering/store'
import { assertSeesPage, mayOn, officeContextOf } from './access' // owr-s2-1 O16: the page's "not on this order"
import { personHidden, typedFor } from '../../brand-privacy/mask'
import { REQUEST_RECORD } from './on-the-order' // owr-s2-1 O14: the request's follow rows
import { designerFollowed } from './designer-helps' // owr-s2-fl2 (full list row 7): "With the designer", the sheet's ONE rule
import { currentPictures } from './floor-picture'
import { holdsInForce } from '../../parties/holds/holds' // owr-s2-f1 (finish row 1): the band's "Customer on hold", the sheet's rule
import { officeStartedIds } from '../portal-ordering/requests'
import { companyDay } from '../../../core/zones'

/**
 * owb-of1 step 2 (order workflow, plan.md § 5i "the band", settle L3: Draft and Sent orders keep today's office page
 * /sales/orders/new?draft=<id>; web B of5 frames it with the order band): GET /sales/orders/requests/:requestId/band — the band of a
 * Draft or Sent order (a PortalOrderRequest): its number (RQ-…, null while never sent), subject, customer, life word, picture,
 * what is still open, and what the reader may do. Confirm stays today's POST /sales/order-requests/:id/confirm (its body has
 * `promiseDate`): no new command. It reads S1's portal-ordering store and Still-open helpers, never changes them.
 *
 *   who      orders.view over the request's company and customer, or orders.view.own while the person is on it (on-the-order.ts);
 *            else 404 — the same words as an unknown id
 *   open     factory-domain portal-ordering stillOpenOf (PRODUCT · SIZING · COLOUR · PIECES · CHOICE on the lines, DATE · SHIP_TO
 *            on the draft): `count` = what is not decided; `lines` = the lines' open items as the band says them (a colour or a
 *            choice is MATERIAL, a sizing SIZES; a line without a product is always PRODUCT, even when its own words decide it for the
 *            customer); `confirmHeld` = the one stop that stays (settle L1, A-5): a line without a product,
 *            or no line at all — Confirm then needs the product picked first
 *   may      confirm: the request is a Draft or Sent and the reader holds orders.manage over it (the confirm route's own right);
 *            picture: the same right (the picture route's, POST /sales/order-requests/:id/picture) while Draft or Sent
 * No price field.
 *
 * owr-s2-1 (owr- "orders, both doors", step 4):
 *   O16      a caller who reads this customer's orders only while on them (orders.view.own, no orders.view) and is not on this
 *            request gets the distinct "not on this order" (access.ts assertSeesPage: 403, issue order/notOnIt) — no field of it
 *   people   O14 (prototype rec.js:81 "Chat · faces · Confirm the order…"): the request's followers (RecordFollower on it, muted
 *            too — the rows on-the-order.ts reads), oldest follow first, each once: an office person, or a person of THIS
 *            customer (`customer` true); a person of another customer, or one no longer active, is left out. A floor worker
 *            follows nothing (no User), so the band never names one.
 */

const WHAT_OF: Readonly<Partial<Record<StillOpenKind, 'PRODUCT' | 'MATERIAL' | 'SIZES' | 'PIECES'>>> = Object.freeze({ PRODUCT: 'PRODUCT', COLOUR: 'MATERIAL', CHOICE: 'MATERIAL', SIZING: 'SIZES', PIECES: 'PIECES' })

/** GET /sales/orders/requests/:requestId/band (see the file's head). */
export async function requestBand(caller: CommandCaller, requestId: string) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  return caller.withClient(async (client) => {
    const row = await readRequest(client, requestId)
    await assertSeesPage(client, context, row, { requestId }, 'Order request') // owr-s2-1 O16 (orders.view, or on it)
    const request = row!
    const today = await companyDay(client, request.companyId, serverClock.now())
    const scope = { companyId: request.companyId, partyId: request.partyId }
    const own = await client.portalOrderRequest.findUnique({ where: { id: request.id }, select: { pictureFileId: true, party: { select: { code: true, legalName: true, tradeName: true, language: true /* owr-s1-r5-3 */ } } } })
    const lines = await readLines(client, [request.id]) // the live lines (a line taken out is left out by S1's readLines)
    const people = await readPeople(client, [request.id])
    const files = await readDraftFiles(client, [request.id], lines.map((line) => line.id))
    const addresses = await client.partyAddress.findMany({ where: { partyId: request.partyId }, select: { id: true, status: true, isDefaultShipTo: true } })
    const open = draftStillOpen(lines, people, request, shipToInUseOf(request, addresses), today, undefined, sheetLinesOf(files))
    // A line without a product is named PRODUCT even when its own words decide it for the customer (od-fx7): it is the one stop that
    // holds Confirm (A-5), so the band always says it.
    const openLines = open.items.flatMap((item) => {
      const what = WHAT_OF[item.kind]
      const productStop = item.kind === 'PRODUCT' && !item.confirmReady
      return (item.state !== 'DECIDED' || productStop) && item.lineId !== null && item.seq !== null && what ? [{ lineId: item.lineId, seq: item.seq, what }] : []
    })
    // The picture: the request's own (one the reader may open), else its first line's design picture.
    let picture: { fileId: string; contentType: string; small: boolean } | null = null
    if (can(actor, FILES_READ, { companyId: request.companyId })) {
      const chosen = own?.pictureFileId
        ? await client.storedFile.findFirst({ where: { AND: [scopeWhere(actor, FILES_READ, { company: { field: 'companyId', nullable: true } }) as Prisma.StoredFileWhereInput, { id: own.pictureFileId, status: 'AVAILABLE' }] }, select: { id: true, contentType: true, thumbnailKey: true } })
        : null
      const styleId = [...lines].sort((a, b) => a.seq - b.seq).find((line) => line.styleId !== null)?.styleId ?? null
      const thumbnail = !chosen && styleId ? (await mainPictureThumbnails(client, actor, [styleId])).get(styleId) : undefined
      const file = chosen ?? (thumbnail ? await client.storedFile.findUnique({ where: { id: thumbnail.fileId }, select: { id: true, contentType: true, thumbnailKey: true } }) : null)
      if (file) picture = { fileId: file.id, contentType: file.contentType, small: hasSmallPreview(file) }
    }
    const live = request.status === 'DRAFT' || request.status === 'SENT'
    const mayManage = mayOn(context, ORDERS_MANAGE, scope)
    // owr-s2-1 O14: the people on it (its followers), by name; letters on the web.
    const follows = await client.recordFollower.findMany({ where: { recordType: REQUEST_RECORD, recordId: request.id }, select: { userId: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    const followerIds = [...new Set(follows.map((follow) => follow.userId))]
    const users = followerIds.length > 0 ? await client.user.findMany({ where: { id: { in: followerIds }, status: 'ACTIVE' }, select: { id: true, displayName: true, audience: true, partyId: true } }) : []
    const userOf = new Map(users.map((user) => [user.id, user]))
    const nameless = personHidden(actor, scope, request.id)
    const faces = followerIds.flatMap((userId) => {
      const user = userOf.get(userId)
      if (!user) return []
      if (user.audience === 'OFFICE') return [{ id: user.id, name: user.displayName, customer: false }]
      if (user.audience === 'PARTNER' && user.partyId === request.partyId) return [{ id: user.id, name: nameless ? (own ? partyNameOf(own.party) : '') : user.displayName, customer: true }]
      return []
    })
    return {
      id: request.id,
      version: request.version,
      number: request.number,
      subject: typedFor(actor, scope, request.subject),
      party: { id: request.partyId, code: own?.party.code ?? '', name: own ? partyNameOf(own.party) : '' }, // the short name, as every office page says it
      life: orderLifeOf({ request: { status: request.status as RequestStatus } }).life,
      picture,
      open: { count: open.openCount, confirmHeld: lines.length === 0 || lines.some((line) => line.styleId === null), lines: openLines },
      may: { confirm: live && mayManage, picture: live && mayManage },
      people: faces, // owr-s2-1 O14
      // owr-s2-fl2 (full list row 7, the Owner's yes 2026-12-02; prototype rec.js:104 `!o.design`): the customer's Factory designer (or
      // backup) follows it — the sheet's "With the designer" (designer-helps.ts designerFollowed, ONE rule); the People card hides
      // "Give the graphics to the designer" then.
      // Whose draft it is: ours (a person of the office started it) or the customer's.
      ours: (await officeStartedIds(client, [request.createdById])).size > 0,
      withDesigner: (await designerFollowed(client, [{ id: request.id, partyId: request.partyId, orderId: null, requestIds: [request.id] }])).has(request.id),
      // owr-s2-f1 (finish audit OFFICE-ORDERS row 1; prototype rec.js:81 the band's flags): "Customer on hold" — a hold in force on the
      // customer for the request's company (the orders sheet's rule, sheet.ts holdsInForce). (Restricted: the office read's own flag.)
      customerOnHold: (await holdsInForce(client, request.partyId, request.companyId)).length > 0,
      // owr-s1-r5-3 (no-stops row 5; P core.js:749 designAsk): what "Send the design for approval" sends from this page — the request's own
      // chosen picture (a file of the request: the mockup the customer approves; never the first line's design picture, which is the
      // style's) and its customer's language, as the design desk's card; null: no picture chosen yet (the door says so).
      send: own?.pictureFileId ? { pictureFileId: (await currentPictures(client, [own.pictureFileId])).get(own.pictureFileId) ?? own.pictureFileId, language: own.party.language === 'en' ? ('en' as const) : ('it' as const) } : null,
    }
  })
}
