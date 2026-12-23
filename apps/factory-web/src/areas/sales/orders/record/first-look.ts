import { z } from 'zod'
import { bringAnswers } from '../../../../lib/api/asked-once'
import { apiUrl, requestHeaders, type ApiClient } from '../../../../lib/api/client'

/**
 * The order's first look (apps/factory-api modules/sales/order-first-look): the small questions that the parts of this page ask when it opens, in one,
 * asked beside the order itself. Each part still asks its own question, and gets the answer that came (lib/api/asked-once.ts); when that fact moves
 * later it asks its own route again. A fact left out here is simply asked for.
 */
const enc = encodeURIComponent
const PARTS: Readonly<Record<string, (orderId: string) => readonly [path: string, query?: Readonly<Record<string, string>>]>> = {
  deliverTo: (id) => [`/sales/orders/${enc(id)}/deliver-to`],
  links: (id) => [`/sales/orders/${enc(id)}/links`],
  depth: (id) => [`/sales/orders/${enc(id)}/depth`],
  source: (id) => ['/sales/inquiries/source', { salesOrderId: id }],
  floorAsks: (id) => [`/sales/orders/${enc(id)}/floor-asks`],
  paymentNotices: (id) => [`/sales/orders/${enc(id)}/payment-notices`],
  told: (id) => [`/sales/orders/${enc(id)}/told/changes`],
  paperMail: (id) => [`/email/paper-mail/SalesOrder/${enc(id)}`],
  labelsOwed: (id) => ['/production/serials/owed', { orderId: id }],
}
// The refusal first: any object has "an unknown value".
const fact = z.union([z.object({ refused: z.object({ status: z.number().int(), code: z.string() }) }), z.object({ value: z.unknown() })])
const firstLookSchema = z.record(z.string(), fact)

const answerOf = (one: z.infer<typeof fact>): Response =>
  'refused' in one ? new Response(JSON.stringify({ error: { code: one.refused.code } }), { status: one.refused.status }) : new Response(JSON.stringify(one.value), { status: 200 })

export function bringFirstLook(api: ApiClient, company: string | null, orderId: string): void {
  const address = (name: string) => {
    const [path, query] = PARTS[name]!(orderId)
    return apiUrl('/api', path, query)
  }
  bringAnswers(
    requestHeaders({ baseUrl: '/api', company }, 'GET', {}),
    Object.keys(PARTS).map(address),
    api.get(`/sales/orders/${enc(orderId)}/first-look`, { schema: firstLookSchema }).then((answer) => new Map(Object.entries(answer).filter(([name]) => name in PARTS).map(([name, one]) => [address(name), answerOf(one)]))),
  )
}
