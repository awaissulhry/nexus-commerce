/**
 * MCP full control 07 O8 — the return label (O.75), moved out of routes/returns.routes.ts so the Returns page and
 * Claude's buy-shipping-label write one way. The code is the route's own: the route answers exactly as before
 * (routes/shipment-write-parity.vitest.test.ts). A Sendcloud return parcel (is_return): a dry run unless
 * NEXUS_ENABLE_SENDCLOUD_REAL=true. It runs in the caller's business.
 *
 * 24 December 2026: a dry run makes a label nobody can send. It is stored as what it is (`returnLabelIsTest`), so every
 * page can say "test label" and no mail carries it. And the parcel weighs what comes back, not the whole order.
 *
 * The same day: the label was asked for with the BUYER as recipient, no sender and no method for returns. Sendcloud's guide wants
 * the buyer as `from_…`, our address as recipient and a method for returns; so a real one was refused, or led to the buyer. Now:
 * our return address from Rules (its country first), else the default warehouse. A real return label has a switch of its own,
 * NEXUS_ENABLE_RETURN_LABELS (off): one label must be tried with the carrier before buyers get them. NOT confirmed: the split of
 * street and house number in `from_…` (the field names stand in Sendcloud's examples of its return portal).
 */

import prisma from '../../db.js'
import { AnswerReply, answered, type RouteAnswer, type RouteLog } from '../../lib/route-answer.js'
import { returnAddressFor } from './desk/address.js'
import { shipToOf } from '../orders/ship-to.js'
import type { ReturnWho } from './return-actions.service.js'
import { worthOfPieces } from '../orders/line-money.js'
import { labelIsTest } from './return-facts.js'

/** Why no real return label can be made here; null = it can (or it is a test label, which says so itself). */
export const returnLabelsHeld = (): string | null => (process.env.NEXUS_ENABLE_SENDCLOUD_REAL === 'true' && process.env.NEXUS_ENABLE_RETURN_LABELS !== 'true' ? 'Return labels from Nexus are switched off until one was tried with the carrier. Attach a label of the carrier.' : null)

/** "Via Roma 12/B" → "Via Roma", "12/B". A house number in front (France, UK) stays with the street: "12 Rue …" → "Rue …", "12". */
export function splitStreet(line: string): [street: string, houseNumber: string] {
  const text = line.trim()
  const behind = /^(.*?\D)[,\s]+(\d+\s?[A-Za-z]?(?:\s?[/-]\s?\w+)?)$/.exec(text)
  if (behind) return [behind[1].replace(/[,\s]+$/, ''), behind[2]]
  const before = /^(\d+\s?(?:[A-Za-z]|bis|ter)?)[,\s]+(\D.*)$/.exec(text)
  return before ? [before[2], before[1]] : [text, '']
}

/** Takes a label away. One we bought is cancelled at the carrier first; its no is said, and the label stays. */
export async function removeReturnLabel(id: string, options: { onlyHere?: boolean }, who: ReturnWho): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  const ret = await prisma.return.findUnique({ where: { id }, select: { sendcloudParcelId: true, returnLabelIsTest: true, returnTrackingNumber: true, returnLabelUrl: true, inTransitAt: true } })
  if (!ret) return reply.code(404).send({ error: 'Return not found' })
  let cancelled = false
  if (ret.sendcloudParcelId && !labelIsTest(ret) && !options.onlyHere) {
    const kept = (error: string, code: string) => reply.code(409).send({ error, code })
    try {
      const sendcloud = await import('../sendcloud/index.js')
      const answer = await sendcloud.voidParcel(await sendcloud.resolveCredentials(), Number(ret.sendcloudParcelId))
      if (answer.ok === false) return kept(`The carrier did not cancel this label: ${answer.reason}. The label stays.`, 'CARRIER_REFUSED')
      cancelled = true
    } catch (error) { return kept(`Nobody knows if the carrier cancelled this label (${error instanceof Error ? error.message : String(error)}). Look at Sendcloud. The label stays.`, 'NOT_SURE') }
  }
  const updated = await prisma.return.update({ where: { id }, data: { returnLabelUrl: null, returnLabelCarrier: null, returnTrackingNumber: null, returnLabelGeneratedAt: null, returnLabelEmailedAt: null, returnLabelIsTest: false, sendcloudParcelId: null, labelCostCents: null } })
  await prisma.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: id, action: 'remove-label', metadata: { cancelledAtCarrier: cancelled, tracking: ret.returnTrackingNumber } } })
  return reply.send({ success: true, return: updated, cancelled })
}

const ASKING_MS = 3 * 60_000
/** POST /fulfillment/returns/:id/generate-label — a prepaid Sendcloud label for the buyer to send the return back. */
export async function generateReturnLabel(id: string, log: RouteLog, who: ReturnWho = { userId: null, ip: null }): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  return answered(await (async () => {
    const ret = await prisma.return.findUnique({
      where: { id },
      include: {
        items: { select: { sku: true, quantity: true, orderItemId: true } },
        order: {
          include: {
            items: {
              include: {
                product: {
                  select: {
                    sku: true,
                    hsCode: true,
                    countryOfOrigin: true,
                    weightValue: true,
                    weightUnit: true,
                  },
                },
              },
            },
          },
        },
      },
    })
    if (!ret) return reply.code(404).send({ error: 'Return not found' })
    if (!ret.order) {
      return reply.code(400).send({ error: 'Return has no order — cannot generate label' })
    }
    if (ret.returnLabelUrl) {
      return reply.code(409).send({
        error: 'Label already exists — remove the existing label first',
        code: 'LABEL_EXISTS',
      })
    }

    const off = returnLabelsHeld()
    if (off) return reply.code(409).send({ error: off, code: 'RETURN_LABELS_OFF' })
    const sendcloud = await import('../sendcloud/index.js')
    let creds
    try {
      creds = await sendcloud.resolveCredentials()
    } catch (e: any) {
      if (e instanceof sendcloud.SendcloudError) {
        return reply.code(e.status).send({ error: e.message, code: e.code })
      }
      throw e
    }

    const order = ret.order
    // The buyer's address (the Nexus override, else the channel address in any channel's spelling — ship-to.ts).
    const shipTo = shipToOf(order)
    const buyerCountry = shipTo.countryCode ?? 'IT'
    const [street, houseNumber] = splitStreet(shipTo.line1 ?? '')
    const from = {
      from_name: shipTo.name || 'Customer',
      from_address_1: street,
      from_house_number: houseNumber,
      from_address_2: shipTo.line2 ?? undefined,
      from_city: shipTo.city ?? '',
      from_postal_code: shipTo.postalCode ?? '',
      from_state: shipTo.state ?? undefined,
      from_country: buyerCountry,
      from_telephone: shipTo.phone ?? undefined,
      from_email: order.customerEmail || undefined,
    }
    const ours = await returnAddressFor(buyerCountry)
    if (!ours) return reply.code(409).send({ error: 'Nexus does not know where a return goes to. Write your return address in Returns › Rules. No label was made.', code: 'NO_RETURN_ADDRESS' })

    // The pieces that come back: the return's own items on their order lines. A return without items, or with one no
    // line holds, falls back to the whole order.
    const back = ret.items.map((item) => {
      const line = order.items.find((l) => l.id === item.orderItemId) ?? order.items.find((l) => l.sku === item.sku)
      return line ? { ...line, quantity: item.quantity } : null
    })
    const pieces = back.length && back.every((line) => line !== null) ? back.filter((line) => line !== null) : order.items

    // Weight: aggregate from product master if available, else 1.5kg
    // baseline (same fallback as outbound print-label).
    const summedKg = pieces.reduce((acc, it) => {
      const w = it.product?.weightValue ? Number(it.product.weightValue) : 0
      const factor = it.product?.weightUnit === 'g' ? 0.001 : 1
      return acc + w * factor * it.quantity
    }, 0)
    const weightKg = summedKg > 0 ? summedKg : 1.5

    // What the buyer paid for the pieces that come back.
    const worth = worthOfPieces(order, pieces)
    const totalValue = worth.reduce((sum, w) => sum + w.all, 0)

    const isTest = process.env.NEXUS_ENABLE_SENDCLOUD_REAL !== 'true'
    // Two presses at one moment buy one label: the first one marks the return before it asks the carrier, the other one hears it. A
    // mark without a label that is older than this belongs to a process that stopped.
    const asked = new Date()
    const { count: mine } = await prisma.return.updateMany({
      where: { id, returnLabelUrl: null, OR: [{ returnLabelGeneratedAt: null }, { returnLabelGeneratedAt: { lt: new Date(asked.getTime() - ASKING_MS) } }] }, data: { returnLabelGeneratedAt: asked },
    })
    if (!mine) return reply.code(409).send({ error: 'Somebody asked for this label a moment ago. Look at the return again.', code: 'LABEL_IN_PROGRESS' })
    let made = false
    try {
      // The cheapest way back that carries this weight. Without one Sendcloud would take a method for the way there.
      const ways = isTest ? [] : (await sendcloud.listShippingMethods(creds, { weightKg, toCountry: ours.country, fromCountry: buyerCountry, isReturn: true })).sort((a, b) => a.price - b.price)
      if (!isTest && !ways.length) return reply.code(409).send({ error: `Sendcloud has no way back from ${buyerCountry} for ${weightKg.toFixed(1)} kg. Attach a label of the carrier. No label was made.`, code: 'NO_RETURN_METHOD' })
      const parcel = await sendcloud.createParcel(creds, {
        name: ours.name, address: ours.address, ...(ours.address2 ? { address_2: ours.address2 } : {}), city: ours.city, postal_code: ours.postalCode, country: ours.country,
        ...from, ...(ways.length ? { shipment: { id: ways[0].id } } : {}),
        weight: weightKg.toFixed(3),
        order_number: ret.rmaNumber ?? ret.id,
        total_order_value: totalValue.toFixed(2),
        total_order_value_currency: ret.currencyCode ?? 'EUR',
        external_reference: `return-${ret.id}`,
        is_return: true,
        // Customs items only matter for international returns;
        // Sendcloud silently ignores them domestically.
        parcel_items: pieces.map((it, i) => ({
          description: it.product?.sku ?? it.sku,
          quantity: it.quantity,
          weight: '0.100',
          value: worth[i].each.toFixed(2),
          hs_code: it.product?.hsCode ?? undefined,
          origin_country: it.product?.countryOfOrigin ?? undefined,
          sku: it.sku,
        })),
      })

      const labelUrl = parcel.label?.normal_printer?.[0] ?? null
      if (!labelUrl) {
        return reply.code(502).send({
          error: 'Sendcloud accepted parcel but returned no label URL',
          parcelId: parcel.id,
        })
      }

      const updated = await prisma.return.update({
        where: { id },
        data: {
          returnLabelUrl: labelUrl,
          returnLabelCarrier: ways[0]?.carrier ? ways[0].carrier.toUpperCase() : 'SENDCLOUD',
          labelCostCents: ways[0] && ways[0].price > 0 ? Math.round(ways[0].price * 100) : null,
          returnTrackingNumber: parcel.tracking_number ?? null,
          returnLabelGeneratedAt: new Date(),
          returnLabelIsTest: isTest,
          // R0.3 (B3) — persist parcel id so the Sendcloud webhook
          // can resolve incoming carrier-scan events back to this
          // Return when the customer ships the box.
          sendcloudParcelId: parcel.id != null ? String(parcel.id) : null,
        },
      })
      made = true
      // Audit trail — fail-open writer so a logging failure never
      // wedges the operator workflow.
      try {
        await prisma.auditLog.create({
          data: {
            entityType: 'Return',
            entityId: id,
            action: 'generate-return-label',
            userId: who.userId,
            ip: who.ip,
            metadata: {
              carrier: 'SENDCLOUD',
              tracking: parcel.tracking_number,
              parcelId: parcel.id,
              dryRun: isTest,
            } as any,
          },
        })
      } catch (e) {
        log.warn({ err: e }, '[returns/generate-label] audit write failed')
      }
      return reply.send({
        success: true,
        return: updated,
        dryRun: isTest,
      })
    } catch (e: any) {
      if (e instanceof sendcloud.SendcloudError) {
        return reply.code(e.status).send({ error: e.message, code: e.code })
      }
      throw e
    } finally {
      if (!made) await prisma.return.updateMany({ where: { id, returnLabelUrl: null, returnLabelGeneratedAt: asked }, data: { returnLabelGeneratedAt: null } }).catch(() => undefined)
    }
  })())
}
