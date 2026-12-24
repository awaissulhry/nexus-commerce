/**
 * MCP full control 07 O8 — the return label (O.75), moved out of routes/returns.routes.ts so the Returns page and
 * Claude's buy-shipping-label write one way. The code is the route's own: the route answers exactly as before
 * (routes/shipment-write-parity.vitest.test.ts). A Sendcloud return parcel (is_return): a dry run unless
 * NEXUS_ENABLE_SENDCLOUD_REAL=true. It runs in the caller's business.
 *
 * 24 December 2026: a dry run makes a label nobody can send. It is stored as what it is (`returnLabelIsTest`), so every
 * page can say "test label" and no mail carries it. And the parcel weighs what comes back, not the whole order.
 */

import prisma from '../../db.js'
import { AnswerReply, answered, type RouteAnswer, type RouteLog } from '../../lib/route-answer.js'
import { shipToOf } from '../orders/ship-to.js'
import type { ReturnWho } from './return-actions.service.js'
import { worthOfPieces } from '../orders/line-money.js'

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
    const addr = {
      name: shipTo.name || 'Customer',
      address: shipTo.line1 ?? '',
      address_2: shipTo.line2 ?? undefined,
      city: shipTo.city ?? '',
      postal_code: shipTo.postalCode ?? '',
      country: shipTo.countryCode ?? 'IT',
      country_state: shipTo.state ?? undefined,
      telephone: shipTo.phone ?? undefined,
      email: order.customerEmail || undefined,
    }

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
    try {
      const parcel = await sendcloud.createParcel(creds, {
        ...addr,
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
          returnLabelCarrier: 'SENDCLOUD',
          returnTrackingNumber: parcel.tracking_number ?? null,
          returnLabelGeneratedAt: new Date(),
          returnLabelIsTest: isTest,
          // R0.3 (B3) — persist parcel id so the Sendcloud webhook
          // can resolve incoming carrier-scan events back to this
          // Return when the customer ships the box.
          sendcloudParcelId: parcel.id != null ? String(parcel.id) : null,
        },
      })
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
    }
  })())
}
