import { createHash } from 'node:crypto'
import { PrivacyNoticeKind } from '../src/generated/prisma/enums'
import type { ProtoContext } from './_proto'

/**
 * 25-volta-portal (the data pack's ROUND 2, lane S1; S2's ask through the lead, 2026-12-03; GAPS-1 row 11) — Volta's portal buyer
 * acknowledges the portal terms, so that 30-orders can honestly show request 0108 as sent from the portal by the customer (P
 * core.js:293 "who: customer:C3, door: portal"). It runs after 20-products and before 30-orders.
 *
 * The person is S4's (20-products: person:volta-buyer, Vera de Vries, made 40 days ago, the role customer-buyer over Volta only); P names
 * no Volta person (core.js:278 S.cteam C3 is empty), so no new person is made. One row: her PORTAL_TERMS acknowledgement of the notice
 * in force (read at run time, as 10-people does for Dario, Fiona and Rico), 30 days ago — after she was made, before 0108 was drafted.
 */

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
const ID = { id: true } as const

export async function run(ctx: ProtoContext): Promise<void> {
  const at = ctx.ago({ days: 30 })
  await ctx.inTenant(async (client) => {
    const volta = await client.party.findUnique({ where: { id: ctx.key('party:volta') }, select: ID })
    const buyer = await client.user.findUnique({ where: { id: ctx.key('person:volta-buyer') }, select: { id: true, partyId: true } })
    if (!volta || !buyer || buyer.partyId !== volta.id) throw new Error("25-volta-portal: Volta's buyer (20-products person:volta-buyer of party:volta) is not in this database")
    const notice = await client.privacyNotice.findFirst({ where: { companyId: ctx.companyA, kind: PrivacyNoticeKind.PORTAL_TERMS, status: 'PUBLISHED' }, select: { id: true, label: true, texts: { select: { locale: true, body: true } } } })
    const text = notice?.texts.find((one) => one.locale === 'en' && one.body) ?? notice?.texts.find((one) => one.body)
    if (!notice || !text?.body) throw new Error('25-volta-portal: no PORTAL_TERMS notice in force for company A')
    await ctx.put(client, 'PartnerNoticeAck', 'ack:terms:volta-buyer', (id) =>
      client.partnerNoticeAck.create({ data: { id, companyId: ctx.companyA, noticeId: notice.id, userId: buyer.id, partyId: volta.id, noticeVersion: notice.label, locale: text.locale, noticeSha256: sha256(text.body!), serverTime: at, createdById: buyer.id }, select: ID }),
    )
  })
}
