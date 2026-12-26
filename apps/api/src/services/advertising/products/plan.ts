/**
 * GET /advertising/products/plan?id= — the plan of one product: its stage in each market, since when, when Nexus proposes the next one
 * and what it does in each stage (the playbook of the product; without one, the numbers a playbook starts with), the six lights before
 * its ads start, and how many of its campaigns Nexus may change. Reads only: a stage is changed by nobody here.
 */
import type { AdsProductLight, AdsProductPlan, AdsProductPlanAt } from '@nexus/shared/ads-products'
import { isAdsStage, type AdsStage } from '@nexus/shared/ads-products'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import type { PhaseRecipes } from '../ads-playbook/doc.js'
import type { PhaseCheck } from '../ads-playbook/phase-check.js'
import { readPlaybook } from '../ads-playbook/read.js'
import { productReadinessReader } from '../ads-retail-readiness.service.js'
import { families, goalsOf, productIds, sellable, type Family } from '../manager/products.js'
import { checkOf, doesOf, light, partLight, type Phases } from './one-pure.js'

async function planAt(product: string, market: string, stage: AdsStage | null, target: number | null): Promise<AdsProductPlanAt> {
  const a = await readPlaybook({ view: 'effective', market, productId: product }), d = 'data' in a ? a.data : null, check = d?.phaseCheck as (PhaseCheck & { error?: string }) | undefined
  if (check?.error) throw new Error(check.error)
  const phases = ((d?.sections as { phases?: Phases | null } | undefined)?.phases ?? null) as Phases | null, recipes = (d?.product as Array<{ field: string; phaseRecipes?: PhaseRecipes | null }> | undefined)?.find((f) => f.field === 'phaseRecipes')?.phaseRecipes ?? null
  return { market, stage, targetAcosPct: target, ...checkOf(check ?? null), playbook: !!phases && !!recipes, does: doesOf(phases, recipes) }
}

const PHOTOS = 5, PAGE = 70, STARS = 4
export async function lightsOf(f: Family): Promise<AdsProductLight[]> {
  const own = sellable(f), all = [...new Set([f.id, ...own])], [read, products, stars, pages, photos] = await Promise.all([
    productReadinessReader(own), prisma.product.findMany({ where: { id: { in: own } }, select: { id: true, costPrice: true, weightedAvgCostCents: true } }),
    prisma.amazonReviewInsight.findMany({ where: { productId: { in: all }, starRating: { not: null }, reviewCount: { gt: 0 } }, select: { starRating: true, reviewCount: true } }),
    prisma.listingQualitySnapshot.findMany({ where: { productId: { in: all }, channel: 'AMAZON' }, orderBy: { createdAt: 'desc' }, distinct: ['productId'], select: { overallScore: true } }), prisma.productImage.groupBy({ by: ['productId'], where: { productId: { in: all }, mediaType: 'IMAGE' }, _count: { _all: true } }),
  ])
  const ready = own.map((id) => read(id, null)), box = ready.filter((r) => r.inStock && r.hasBuyBox !== null), n = stars.reduce((x, s) => x + (s.reviewCount ?? 0), 0), avg = n ? Math.round((stars.reduce((x, s) => x + (s.starRating ?? 0) * (s.reviewCount ?? 0), 0) / n) * 10) / 10 : null
  const most = Math.max(0, ...photos.map((p) => p._count._all)), page = pages.length ? Math.round(pages.reduce((x, p) => x + p.overallScore, 0) / pages.length) : null
  return [
    partLight('stock', ready.filter((r) => r.inStock).length, own.length), partLight('buybox', box.filter((r) => r.hasBuyBox).length, box.length), partLight('cost', products.filter((p) => Number(p.costPrice ?? 0) > 0 || (p.weightedAvgCostCents ?? 0) > 0).length, own.length),
    light('stars', avg === null ? 'unknown' : avg >= STARS ? 'ok' : 'look', avg, n), light('photos', most >= PHOTOS ? 'ok' : most ? 'look' : 'no', most, PHOTOS), light('page', page === null ? 'unknown' : page >= PAGE ? 'ok' : 'look', page, 100),
  ]
}

/** The family a product or one of its sizes belongs to. */
export const familyOf = async (id: string): Promise<Family | null> => (await families()).find((f) => f.id === id || f.members.includes(id)) ?? null
/** Parts that fail alone: each is named, none becomes 0. */
export function parts(unread: string[]) { return <T>(part: string, work: Promise<T>): Promise<T | null> => work.catch((e: unknown) => { if (!unread.includes(part)) unread.push(part); logger.warn('[ads-products] a part of one product could not be read', { part, error: e instanceof Error ? e.message : String(e) }); return null }) }

async function allowedOf(f: Family): Promise<AdsProductPlan['allowed']> {
  const { campaigns } = await productIds([f.id]), rows = await prisma.campaign.findMany({ where: { id: { in: campaigns }, status: { not: 'ARCHIVED' } }, select: { liveBidWritesEnabled: true } })
  return { n: rows.filter((c) => c.liveBidWritesEnabled).length, of: rows.length }
}
export async function productPlan(id: string): Promise<AdsProductPlan | null> {
  const f = await familyOf(id); if (!f) return null
  const unread: string[] = [], or = parts(unread), goals = (await or('stage', goalsOf([f.id])))?.get(f.id) ?? []
  const [markets, lights, allowed] = await Promise.all([
    Promise.all(goals.map((g) => { const stage = isAdsStage(g.goal) ? g.goal : null; return or(`stage in ${g.market}`, planAt(f.id, g.market, stage, g.targetAcosPct)).then((p) => p ?? { market: g.market, stage, targetAcosPct: g.targetAcosPct, ...checkOf(null), playbook: false, does: doesOf(null, null) }) })), or('lights', lightsOf(f)), or('campaigns', allowedOf(f)),
  ])
  return { id: f.id, name: f.name, markets, lights: lights ?? [], allowed, unread }
}
