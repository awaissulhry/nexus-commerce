/**
 * The page "Nexus Brain": every product with the Brain in one list, with what each of its parts may do and what it does now. Read only.
 * It asks the same resolvers the Brain itself asks (`enrollment.ts brainView`, `kill-switch.ts`), so the page can never show another step
 * than the one that holds. The other reads of the page are the Brain's own views (`read-view.ts`).
 */
import { ADS_BRAIN_MORE, ADS_BRAIN_PARTS, ADS_BRAIN_STEP, type AdsBrainMore, type AdsBrainPageAnswer, type AdsBrainPart, type AdsBrainPartNow, type AdsBrainProduct, type AdsBrainStep, type AdsBrainStop } from '@nexus/shared/ads-brain'
import prisma from '../../../db.js'
import { brainLiveCeiling } from '../bid-brain/live.js'
import { bidBrainMode } from '../bid-brain/shadow.js'
import { peopleOf } from '../today/people.js'
import { FACE_IMAGE_ORDER_BY, FACE_IMAGE_SELECT, pickFaceImage } from '../../product-read-cache.service.js'
import { brainRequestsWaiting } from './control.js'
import { bidBrainRowsByProduct, brainView, type BrainView } from './enrollment.js'
import { killsOfProduct, openKills, type BrainKill } from './kill-switch.js'
import { LEVER_LEVELS_NOW, type BrainLever } from './levers.js'

const PARTS = [...ADS_BRAIN_PARTS, ...ADS_BRAIN_MORE] as const
type Who = (actor: string | null | undefined) => string | null
const stopOf = (k: BrainKill, who: Who): AdsBrainStop => ({ by: who(k.by) ?? 'A person', at: k.at, why: k.reason, market: k.market, everywhere: k.productId === null })

/**
 * What a part is set to and what it does. `on`: the server lets the Brain act; `live`: the campaigns whose bids it sets, which decides for
 * the bids whatever stands at the product, because a campaign can be with the Brain alone. Pure.
 */
export function partNow(view: Pick<BrainView, 'enrolled' | 'settings'>, part: BrainLever, kill: BrainKill | undefined, now: { on: boolean; live: number }, who: Who): AdsBrainPartNow {
  const l = view.settings.levers[part], set = ADS_BRAIN_STEP[l.level.value]!, bids = part === 'bids', step: AdsBrainStep = bids && now.live > 0 ? 'AUTO' : view.enrolled ? set : bids ? 'WATCH' : 'OFF'
  const held: AdsBrainPartNow['held'] = kill ? 'stopped' : !bids && l.effective === 'EXCLUDED' ? 'left_out' : !bids && l.effective === 'LOCKED' ? 'locked' : (step === 'AUTO' || step === 'ASK') && !now.on ? 'server' : null
  // Whatever holds a part, the Brain still looks and writes it down. "Off" and "Watch" have nothing that could be held.
  const acts = step === 'AUTO' || step === 'ASK', does: AdsBrainStep = acts && (held || (bids && now.live === 0)) ? 'WATCH' : step, own = l.level.source !== 'default'
  return { step, does, held: acts || held === 'stopped' ? held : null, stop: kill ? stopOf(kill, who) : null, by: own ? who(l.level.by) ?? 'A person' : null, at: own ? l.level.at : null, may: LEVER_LEVELS_NOW[part].levels.map((x) => ADS_BRAIN_STEP[x]!) }
}

export async function readBrainPage(markets: readonly string[] | null): Promise<AdsBrainPageAnswer> {
  const mode = bidBrainMode(), inside = (m: string | null) => !markets || (!!m && markets.includes(m)), unread: string[] = []
  const [rows, enrolled, kills] = await Promise.all([bidBrainRowsByProduct(), prisma.adsBrainEnrollment.findMany({ select: { productId: true, marketplace: true } }), openKills()]), keys = new Map<string, { productId: string; market: string }>()
  for (const p of [...rows.products, ...enrolled.map((e) => ({ productId: e.productId, market: e.marketplace }))]) if (inside(p.market)) keys.set(`${p.productId}|${p.market}`, { productId: p.productId, market: p.market })
  const names = new Map((await prisma.product.findMany({ where: { id: { in: [...new Set([...keys.values()].map((k) => k.productId))] }, deletedAt: null }, select: { id: true, name: true, sku: true, images: { select: FACE_IMAGE_SELECT, orderBy: FACE_IMAGE_ORDER_BY } } })).map((p) => [p.id, p])), known = [...keys].filter(([, k]) => names.has(k.productId))
  const views = await Promise.all(known.map(async ([id, k]) => { try { const [view, waiting] = await Promise.all([brainView(k.productId, k.market), brainRequestsWaiting(k.productId, k.market)]); return { id, k, view, waiting: waiting.length } } catch { unread.push(`${names.get(k.productId)!.name}, ${k.market}`); return { id, k, view: null, waiting: 0 } } }))
  const who = await peopleOf([...kills.map((k) => k.by), ...views.flatMap((v) => (v.view ? PARTS.map((p) => v.view!.settings.levers[p].level.by) : []))])
  const products = views.flatMap(({ id, k, view, waiting }): AdsBrainProduct[] => {
    if (!view) return []
    const own = view.campaigns.filter((c) => c.owner === 'product'), live = own.filter((c) => c.mode === 'LIVE').length, mine = killsOfProduct(kills, k.productId, k.market), p = names.get(k.productId)!
    return [{
      id, productId: k.productId, market: k.market, name: p.name, sku: p.sku, imageUrl: pickFaceImage(p.images), enrolled: view.enrolled, campaigns: own.length, live, shared: view.campaigns.length - own.length,
      parts: Object.fromEntries(PARTS.map((part) => [part, partNow(view, part, mine[part], { on: brainLiveCeiling(), live }, who)])) as Record<AdsBrainPart | AdsBrainMore, AdsBrainPartNow>, waiting,
    }]
  })
  const alone = (p: AdsBrainProduct) => PARTS.filter((x) => p.parts[x].does === 'AUTO').length
  return {
    server: mode === 'live' ? 'on' : mode === 'off' ? 'off' : 'watch', products: products.sort((a, b) => alone(b) - alone(a) || b.live - a.live || a.name.localeCompare(b.name)), sharedLive: rows.shared.filter((s) => inside(s.market)).length,
    stops: kills.filter((x) => x.productId === null && (!x.market || inside(x.market))).map((x) => ({ part: x.lever as AdsBrainPart | AdsBrainMore, ...stopOf(x, who) })), unread,
  }
}
