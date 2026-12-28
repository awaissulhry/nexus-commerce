/**
 * VP.0 — eBay Sell Marketing API dispatcher (the WRITE side).
 *
 * The read/sync side (Promoted Listings) lives in
 * services/marketing/ebay-marketing-api.service.ts. This is the POST side:
 * create item-price-markdown + item (volume) promotions.
 *
 * eBay grants are multi-marketplace under ONE token (ChannelConnection.marketplace
 * is null for eBay — see schema.prisma:5076), so we resolve the single active eBay
 * connection and target the market via the payload's `marketplaceId`. This is the
 * connection-aware client the E.3 markdown service + the VP.2 volume-pricing
 * publisher both route through.
 */
import { ebaySend } from './gateway/ebay.js'
import { GatewayRefusal } from './gateway/gateway.js'
import prisma from '../db.js'
import { assertPushAllowed } from '@nexus/shared/push-lock'
import { readPushControls } from './listing-push-controls.js'
import { logger } from '../utils/logger.js'
import { EbayAuthService } from './ebay-auth.service.js'
import { tryResolveConnection } from './connection-resolver.service.js'

const API_BASE = process.env.EBAY_API_BASE ?? 'https://api.ebay.com'

export interface EbayMarketingPostResult {
  ok: boolean
  status: number
  /** eBay promotion id (read from the 201 Location header). */
  promotionId?: string
  /** eBay errorId (e.g. 429 rate-limit, 90244 not-enabled) when ok=false. */
  errorId?: number
  errorMessage?: string
  /** The call left, and no clear answer came back (a broken line, a timeout, an error of eBay's own server): eBay may have done it. */
  unknown?: boolean
  raw?: unknown
}

/** Read promotion inventory controls without selecting a transport account.
 * INVENTORY_ANY cannot exclude held listings, so every stored eBay row is checked. */
export async function readEbayPromotionPushControls(payload: unknown) {
  const unavailable = () => Object.assign(new Error('PUSH_CONTROL_UNAVAILABLE: The promotion inventory could not be established.'), { code: 'PUSH_CONTROL_UNAVAILABLE' })
  if (!payload || typeof payload !== 'object') throw unavailable()
  const input = payload as Record<string, any>
  if (input.inventoryCriterion?.inventoryCriterionType === 'INVENTORY_ANY') {
    const rows = await prisma.channelListing.findMany({ where: { channel: 'EBAY' } }).catch(() => { throw unavailable() })
    if (!rows.length) throw unavailable()
    return rows
  }
  const externalIds: string[] = [], skus: string[] = []
  const add = (target: string[], values: unknown) => {
    if (!Array.isArray(values) || !values.length || values.some(v => typeof v !== 'string' || !v.trim())) throw unavailable()
    target.push(...values)
  }
  if (Array.isArray(input.selectedInventoryDiscounts)) {
    for (const discount of input.selectedInventoryDiscounts) add(externalIds, discount?.inventoryCriterion?.listingIds)
  } else if (input.inventoryCriterion?.inventoryCriterionType === 'INVENTORY_BY_VALUE') {
    const items = input.inventoryCriterion.inventoryItems
    if (!Array.isArray(items) || items.some(item => item?.inventoryReferenceType !== 'INVENTORY_ITEM')) throw unavailable()
    add(skus, items.map(item => item.inventoryReferenceId))
  } else throw unavailable()
  // Validate each target separately: one known item must not mask an unknown one.
  const controls = []
  for (const id of externalIds) controls.push(...await readPushControls({ channel: 'EBAY', externalIds: [id] }))
  for (const sku of skus) controls.push(...await readPushControls({ channel: 'EBAY', skus: [sku] }))
  if (!controls.length) throw unavailable()
  return controls
}

/**
 * POST a payload to an eBay Sell Marketing API resource — e.g.
 * '/sell/marketing/v1/item_price_markdown' (markdown) or
 * '/sell/marketing/v1/item_promotion' (volume pricing) — using the active eBay
 * ChannelConnection's OAuth token. On 201 the new promotion id is read from the
 * Location header. eBay error bodies ({ errors: [{ errorId, message }] }) are
 * surfaced instead of a bare HTTP code, so callers can branch on 90244 / 429.
 */
export async function postEbayMarketing(
  path: string,
  payload: unknown,
): Promise<EbayMarketingPostResult> {
  try {
    const controls = await readEbayPromotionPushControls(payload)
    for (const listing of controls) {
      const refusal = assertPushAllowed(listing)
      if (refusal) return { ok: false, status: 409, errorMessage: `${refusal.code}: ${refusal.sentence}` }
    }
  } catch (error) {
    return { ok: false, status: 409, errorMessage: (error as Error).message }
  }
  return sendEbayMarketing('POST', path, payload)
}

/**
 * Change (PUT), pause (POST …/pause) or take away (DELETE) an offer that stands on eBay already: the way every "End now"
 * goes. The push lock is not asked: a paused listing must be able to lose its discount.
 */
export function changeEbayMarketing(method: 'PUT' | 'DELETE' | 'POST', path: string, payload?: unknown): Promise<EbayMarketingPostResult> {
  return sendEbayMarketing(method, path, payload)
}

/** The account and its token, or why nothing can be asked. */
async function ebayAccess(): Promise<{ id: string; token: string } | string> {
  // MAP.3 — DECLARED. A generic POST helper takes a path and a payload; there is
  // no row here to derive an account from. 🔴 MAP.7: callers that DO know their
  // account should pass it through rather than letting this pick.
  const conn = await tryResolveConnection({ channel: 'EBAY', primary: true })
  if (!conn) return 'no active eBay connection'
  try { return { id: conn.id, token: await new EbayAuthService().getValidToken(conn.id) } } catch (e) { return `token: ${(e as Error).message}` }
}

async function sendEbayMarketing(method: 'POST' | 'PUT' | 'DELETE', path: string, payload: unknown): Promise<EbayMarketingPostResult> {
  const conn = await ebayAccess()
  if (typeof conn === 'string') return { ok: false, status: 0, errorMessage: conn }

  let res: Response
  try {
    res = await ebaySend(conn.id, `${API_BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${conn.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    })
  } catch (e) {
    // A refusal of the gateway: nothing left this server.
    return { ok: false, status: 0, errorMessage: `fetch: ${(e as Error).message}`, unknown: !(e instanceof GatewayRefusal) }
  }

  if (res.status === 201 || res.ok) {
    const location = res.headers.get('location')
    const fromLocation = location ? location.split('/').filter(Boolean).pop() : undefined
    let body: { promotionId?: string } | null = null
    try {
      body = (await res.json()) as { promotionId?: string }
    } catch {
      /* 201 Created commonly has no body — the id is in Location */
    }
    return { ok: true, status: res.status, promotionId: fromLocation ?? body?.promotionId, raw: body }
  }

  let errBody: { errors?: Array<{ errorId?: number; message?: string }> } | null = null
  try {
    errBody = (await res.json()) as typeof errBody
  } catch {
    /* non-JSON error response */
  }
  const first = errBody?.errors?.[0]
  logger.warn('[VP.0][ebay-marketing] call failed', {
    method,
    path,
    status: res.status,
    errorId: first?.errorId,
    message: first?.message,
  })
  return {
    ok: false,
    status: res.status,
    errorId: first?.errorId,
    errorMessage: first?.message ?? `HTTP ${res.status}`,
    unknown: res.status >= 500,
    raw: errBody,
  }
}

export interface EbayOfferSeen { promotionId: string; name: string; startsAt: Date | null }
const PAGE = 200
/** Every offer of one market as eBay lists them now; null = the list could not be read to its end, so it says nothing. */
export async function readEbayOffers(marketplaceId: string): Promise<EbayOfferSeen[] | null> {
  const conn = await ebayAccess()
  if (typeof conn === 'string') return null
  const seen: EbayOfferSeen[] = []
  try {
    for (let offset = 0; offset < 25 * PAGE; offset += PAGE) {
      const res = await ebaySend(conn.id, `${API_BASE}/sell/marketing/v1/promotion?marketplace_id=${encodeURIComponent(marketplaceId)}&limit=${PAGE}&offset=${offset}`, { method: 'GET', headers: { Authorization: `Bearer ${conn.token}`, Accept: 'application/json' } })
      if (res.status === 204) return seen
      if (!res.ok) return null
      const page = (await res.json()) as { total?: unknown; promotions?: Array<{ promotionId?: unknown; name?: unknown; startDate?: unknown }> }
      if (typeof page.total !== 'number' || (page.total > offset && !page.promotions?.length)) return null
      for (const o of page.promotions ?? []) if (typeof o.promotionId === 'string') seen.push({ promotionId: o.promotionId, name: String(o.name ?? ''), startsAt: typeof o.startDate === 'string' ? new Date(o.startDate) : null })
      if (offset + PAGE >= page.total) return seen
    }
  } catch (error) {
    logger.warn('[ebay-marketing] the list of offers could not be read', { marketplaceId, error: error instanceof Error ? error.message : String(error) })
  }
  return null
}

/**
 * End an offer on eBay: one that has not begun is deleted; a running one gets "now" as its last moment, and when eBay does
 * not take that, it is paused: then buyers do not get the discount either.
 */
export async function endOnEbay(path: string, id: string, offer: { startsAt: Date | null; endsAt: Date | null }, now: Date, withEnd: () => unknown): Promise<EbayMarketingPostResult> {
  const own = `${path}/${encodeURIComponent(id)}`
  if (offer.endsAt !== null && offer.endsAt <= now) return { ok: true, status: 200 }
  if (offer.startsAt !== null && offer.startsAt > now) return changeEbayMarketing('DELETE', own)
  const ended = await changeEbayMarketing('PUT', own, withEnd())
  if (ended.ok || ended.status === 0) return ended
  const paused = await changeEbayMarketing('POST', `/sell/marketing/v1/promotion/${encodeURIComponent(id)}/pause`)
  return paused.ok ? paused : ended
}
/** eBay takes no moment that is over when the call arrives. */
export const endsNow = (now: Date) => new Date(now.getTime() + 60_000)
