/**
 * The real change of a Shopify order that has not left: the new size as a new line, the old line to 0, in one edit
 * (Admin GraphQL 2026-07: orderEditBegin → orderEditAddVariant → orderEditSetQuantity → orderEditCommit; right
 * `write_order_edits`).
 *
 *   - Nothing is true at Shopify before the commit: a fault before it means "surely not changed".
 *   - The total must stay the same to the cent. Another total is refused with the difference in words: Nexus asks no buyer for
 *     money and pays none back here.
 *   - An answer to the commit that nobody can read is NOT_SURE. The order itself is read then, and it is never sent twice.
 *
 * It sends nothing to the buyer (notifyCustomer: false): our own message does that. The caller holds the switch and the claim
 * (orders/change-size/).
 *
 * NEVER RUN AGAINST A REAL SHOP YET. Read in Shopify's own docs (shopify.dev, December 2026): the four calls and their order,
 * `allowDuplicates`, `restock`, `notifyCustomer`, `staffNote`, quantity 0 takes a line out, `totalPriceSet` and `lineItems` of a
 * CalculatedOrder, `LineItem.currentQuantity`, the right `write_order_edits`. NOT confirmed there, so look at these first in a
 * test shop:
 *   1. a CalculatedLineItem has the same number at the end of its id as the order's own line (BEGIN finds the line by it; no
 *      match = refused, nothing changed);
 *   2. the answer of `orderEditCommit` carries `order.lineItems` with the new line already in it (without it: NOT_SURE, and
 *      `lookAtSize` reads the order);
 *   3. a commit that answers with an error did not change the order. Sellers report that it sometimes did: so the order is
 *      read before anybody says "refused".
 */
import { GatewayRefusal } from '../gateway/gateway.js'
import { resolveConnection } from '../connection-resolver.service.js'
import { shopifyAdmin, type ShopifyGraphql } from './admin-client.js'
import { shopifyOrderGid } from './order-actions.service.js'
import { nobodyKnows } from './unclear-answer.js'

export interface SizeEdit {
  accountId: string
  channelOrderId: string
  /** The line's id at Shopify (a number or a gid). */
  lineRef: string
  variantId: string
  quantity: number
  /** "42" and "43", for the words. */
  from: string
  to: string
  note: string
  /** Lines of this order Nexus knows already: none of them is the new one. */
  knownRefs?: readonly string[]
}
export type SizeEditAnswer =
  | { state: 'DONE'; lineRef: string }
  | { state: 'REFUSED'; code: 'PRICE' | 'SHOP_REFUSED' | 'NO_RIGHT_AT_SHOP'; words: string }
  | { state: 'NOT_SURE'; words: string }

const RIGHT = 'write_order_edits'
export const NO_EDIT_RIGHT = 'Shopify has not given Nexus the right to change orders. Connect Shopify again in Settings, Channels.'
export const NOT_SURE_WORDS = 'Not sure: Shopify gave no clear answer. Look at the order in Shopify, then press “Look again”. Both sizes are kept for it until then.'
const refused = (words: string, code: 'PRICE' | 'SHOP_REFUSED' | 'NO_RIGHT_AT_SHOP' = 'SHOP_REFUSED'): SizeEditAnswer => ({ state: 'REFUSED', code, words })
const numeric = (id: unknown) => String(id ?? '').split('/').pop()!.split('?')[0]
const cents = (set: { shopMoney?: { amount?: string } } | null | undefined): number | null => { const n = Number(set?.shopMoney?.amount); return set?.shopMoney?.amount == null || !Number.isFinite(n) ? null : Math.round(n * 100) }
const said = (errors: Array<{ message?: string }> | null | undefined) => (errors ?? []).map((e) => String(e.message ?? '').trim()).filter(Boolean).join('; ')

/** The right to change orders, when the account wrote its rights down; an account without a list is asked anyway. */
export async function mayEditOrders(accountId: string): Promise<boolean> {
  const { grantedScopes } = await resolveConnection({ accountId })
  return !grantedScopes?.length || grantedScopes.includes(RIGHT)
}

/** The variant of a SKU at this shop; null = none, or several. */
export async function variantOfSku(accountId: string, sku: string): Promise<string | null> {
  const { graphql } = await shopifyAdmin(accountId)
  const found = await graphql('query NexusVariantOfSku($q: String!) { productVariants(first: 5, query: $q) { nodes { id sku } } }', { q: `sku:${JSON.stringify(sku)}` })
  const same = ((found.productVariants?.nodes ?? []) as Array<{ id: string; sku: string | null }>).filter((v) => v.sku?.trim() === sku.trim())
  return same.length === 1 ? same[0].id : null
}

const MONEY = 'totalPriceSet { shopMoney { amount currencyCode } }'
const BEGIN = `mutation NexusOrderEditBegin($id: ID!) { orderEditBegin(id: $id) { calculatedOrder { id ${MONEY} lineItems(first: 100) { nodes { id quantity } } } userErrors { field message } } }`
const ADD = `mutation NexusOrderEditAdd($id: ID!, $variantId: ID!, $quantity: Int!) { orderEditAddVariant(id: $id, variantId: $variantId, quantity: $quantity, allowDuplicates: true) { calculatedOrder { id ${MONEY} } userErrors { field message } } }`
const SET = `mutation NexusOrderEditSet($id: ID!, $lineItemId: ID!) { orderEditSetQuantity(id: $id, lineItemId: $lineItemId, quantity: 0, restock: true) { calculatedOrder { id ${MONEY} } userErrors { field message } } }`
const LINES = 'lineItems(first: 100) { nodes { id currentQuantity variant { id } } }'
const COMMIT = `mutation NexusOrderEditCommit($id: ID!, $note: String) { orderEditCommit(id: $id, notifyCustomer: false, staffNote: $note) { order { id ${LINES} } userErrors { field message } } }`
const READ = `query NexusOrderLines($id: ID!) { order(id: $id) { id cancelledAt ${LINES} } }`

interface ShopLine { id: string; currentQuantity: number; variant: { id: string } | null }
/** The line of the new size: this variant, enough pieces, and not one Nexus or Shopify had before; the newest one. */
function newLine(lines: ShopLine[], edit: SizeEdit, before: ReadonlySet<string>): string | null {
  const hits = lines.filter((l) => numeric(l.variant?.id) === numeric(edit.variantId) && l.currentQuantity >= edit.quantity && !before.has(numeric(l.id))).map((l) => numeric(l.id))
  return hits.sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).at(-1) ?? null
}

/** Changes the size, or says exactly what is known. Never throws. */
export async function editSize(edit: SizeEdit): Promise<SizeEditAnswer> {
  let graphql: ShopifyGraphql
  let session: string
  let before: ReadonlySet<string>
  try {
    if (!(await mayEditOrders(edit.accountId))) return refused(NO_EDIT_RIGHT, 'NO_RIGHT_AT_SHOP')
    ;({ graphql } = await shopifyAdmin(edit.accountId))
    const begin = (await graphql(BEGIN, { id: shopifyOrderGid(edit.channelOrderId) })).orderEditBegin
    if (!begin?.calculatedOrder) return refused(`Shopify does not let this order change: ${said(begin?.userErrors) || 'no reason given'}`)
    const order = begin.calculatedOrder as { id: string; totalPriceSet: unknown; lineItems: { nodes: Array<{ id: string; quantity: number }> } }
    session = order.id
    before = new Set([...order.lineItems.nodes.map((l) => numeric(l.id)), ...(edit.knownRefs ?? []).map(numeric)])
    const line = order.lineItems.nodes.find((l) => numeric(l.id) === numeric(edit.lineRef))
    if (!line || line.quantity !== edit.quantity) return refused(`In Shopify this line has ${line ? line.quantity : 'no'} ${line?.quantity === 1 ? 'piece' : 'pieces'} of size ${edit.from}, in Nexus ${edit.quantity}. Look at the order in Shopify first`)
    const added = (await graphql(ADD, { id: session, variantId: edit.variantId, quantity: edit.quantity })).orderEditAddVariant
    if (!added?.calculatedOrder || added.userErrors?.length) return refused(`Shopify did not take size ${edit.to}: ${said(added?.userErrors) || 'no reason given'}`)
    const set = (await graphql(SET, { id: session, lineItemId: line.id })).orderEditSetQuantity
    if (!set?.calculatedOrder || set.userErrors?.length) return refused(`Shopify did not take size ${edit.from} out: ${said(set?.userErrors) || 'no reason given'}`)
    const [old, next] = [cents(order.totalPriceSet as never), cents(set.calculatedOrder.totalPriceSet)]
    if (old === null || next === null) return refused('Shopify did not say what the order costs afterwards')
    if (old !== next) {
      const currency = set.calculatedOrder.totalPriceSet.shopMoney.currencyCode
      const sum = new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(Math.abs(next - old) / 100)
      return refused(`With size ${edit.to} this order costs ${sum} ${next > old ? 'more' : 'less'}. Nexus changes only a size with the same price. Do it in Shopify`, 'PRICE')
    }
  } catch (error) {
    // Nothing is committed yet: an edit that was only begun changes nothing in the order.
    const words = error instanceof Error ? error.message : String(error)
    return /access denied|write_order_edits/i.test(words) ? refused(NO_EDIT_RIGHT, 'NO_RIGHT_AT_SHOP') : refused(`Shopify could not be asked: ${words.replace(/[.\s]+$/, '')}`)
  }
  try {
    const done = (await graphql(COMMIT, { id: session, note: edit.note.slice(0, 250) })).orderEditCommit
    if (!done?.order || done.userErrors?.length) {
      if (!done?.userErrors?.length) return { state: 'NOT_SURE', words: NOT_SURE_WORDS }
      // An error here does not prove that nothing changed: the order itself says it.
      const now = await lookAtSize({ ...edit, knownRefs: [...before] })
      return now.state === 'REFUSED' ? refused(`Shopify refused the change: ${said(done.userErrors)}`) : now
    }
    const lineRef = newLine(done.order.lineItems.nodes, edit, before)
    return lineRef ? { state: 'DONE', lineRef } : { state: 'NOT_SURE', words: NOT_SURE_WORDS }
  } catch (error) {
    // A refusal of our own gateway never left the house.
    if (error instanceof GatewayRefusal || !nobodyKnows(error)) return refused(`Shopify refused the change: ${(error instanceof Error ? error.message : String(error)).replace(/[.\s]+$/, '')}`)
    return { state: 'NOT_SURE', words: NOT_SURE_WORDS }
  }
}

/** What the order says at Shopify now. Reads only. A commit works at once, so an order without the new line was not changed. */
export async function lookAtSize(edit: SizeEdit): Promise<SizeEditAnswer> {
  try {
    const { graphql } = await shopifyAdmin(edit.accountId)
    const order = (await graphql(READ, { id: shopifyOrderGid(edit.channelOrderId) })).order as { lineItems: { nodes: ShopLine[] } } | null
    if (!order) return { state: 'NOT_SURE', words: NOT_SURE_WORDS }
    const old = order.lineItems.nodes.find((l) => numeric(l.id) === numeric(edit.lineRef))
    const lineRef = newLine(order.lineItems.nodes, edit, new Set((edit.knownRefs ?? []).map(numeric)))
    if (lineRef && (!old || old.currentQuantity === 0)) return { state: 'DONE', lineRef }
    if (!lineRef && old && old.currentQuantity === edit.quantity) return refused(`Shopify did not change the size: the order still says ${edit.from}`)
    return { state: 'NOT_SURE', words: `In Shopify the order says neither size ${edit.from} nor ${edit.to} clearly. Put it right there, then press “Look again”.` }
  } catch { return { state: 'NOT_SURE', words: 'Shopify could not be read just now. Try “Look again” in a moment.' } }
}
