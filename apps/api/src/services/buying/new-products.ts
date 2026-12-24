/**
 * Buying — products that do not exist yet (the view "New products"): where each stands, its ONE next step, and the rules the
 * old pages did not keep: one chosen factory, "launched" only with a product, a sample at its quoted price, a pack in the
 * name of this business and of no other.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { storedFxRate } from '../fx-rate.service.js'
import { BuyingError } from './buying-error.js'

export const PROJECT_STATUSES = ['CONCEPT', 'SOURCING', 'SAMPLING', 'QUOTING', 'PRE_PRODUCTION', 'APPROVED', 'LAUNCHED', 'DROPPED', 'ON_HOLD'] as const
export type NextStep = 'add_factory' | 'type_quote' | 'choose_factory' | 'order_sample' | 'check_sample' | 'papers' | 'launch' | 'open_product' | 'go_on'

export interface StepInput {
  status: string
  linkedProductId: string | null
  candidates: ReadonlyArray<{ isSelected: boolean; quotedCostCents: number | null; sampleStatus: string | null }>
  certifications: ReadonlyArray<{ required: boolean; status: string }>
  samples: number
}
/** Pure. Stage 1 Idea · 2 Quotes · 3 Sample · 4 Tests · 5 First order; what is so now, and what comes next. */
export function stepOf(p: StepInput): { stage: 1 | 2 | 3 | 4 | 5; now: string; tone: 'neutral' | 'info' | 'warning' | 'success' | 'danger'; next: NextStep } {
  if (p.linkedProductId) return { stage: 5, now: 'Launched', tone: 'success', next: 'open_product' }
  if (p.status === 'DROPPED') return { stage: 1, now: 'Dropped', tone: 'neutral', next: 'go_on' }
  if (p.status === 'ON_HOLD') return { stage: 1, now: 'On hold', tone: 'neutral', next: 'go_on' }
  if (!p.candidates.length) return { stage: 1, now: 'No factory yet', tone: 'warning', next: 'add_factory' }
  const quotes = p.candidates.filter((c) => c.quotedCostCents != null).length
  const chosen = p.candidates.find((c) => c.isSelected)
  if (!chosen) return quotes ? { stage: 2, now: `${quotes} of ${p.candidates.length} prices are here`, tone: 'info', next: 'choose_factory' } : { stage: 2, now: 'Waits for prices', tone: 'warning', next: 'type_quote' }
  if (chosen.sampleStatus === 'REJECTED') return { stage: 3, now: 'The sample is not good', tone: 'danger', next: 'order_sample' }
  if (!chosen.sampleStatus && !p.samples) return { stage: 3, now: 'No sample yet', tone: 'info', next: 'order_sample' }
  if (chosen.sampleStatus !== 'APPROVED') return { stage: 3, now: chosen.sampleStatus === 'RECEIVED' ? 'The sample is here' : 'The sample is on the way', tone: 'info', next: 'check_sample' }
  const missing = p.certifications.filter((c) => c.required && c.status !== 'APPROVED').length
  if (missing) return { stage: 4, now: missing === 1 ? '1 paper is missing' : `${missing} papers are missing`, tone: 'warning', next: 'papers' }
  return { stage: 5, now: 'Ready to launch', tone: 'success', next: 'launch' }
}

export async function listProjects(status?: string) {
  const rows = await prisma.developmentProject.findMany({
    where: status && (PROJECT_STATUSES as readonly string[]).includes(status) ? { status } : {}, orderBy: { updatedAt: 'desc' },
    include: { candidates: { include: { supplier: { select: { id: true, name: true, defaultCurrency: true } } } }, certifications: { select: { required: true, status: true } }, _count: { select: { candidates: true, purchaseOrders: true } } },
  })
  return { items: rows.map(({ candidates, certifications, ...p }) => { const chosen = candidates.find((c) => c.isSelected); return { ...p, supplier: chosen ? { id: chosen.supplier.id, name: chosen.supplier.name } : null, step: stepOf({ ...p, candidates, certifications, samples: p._count.purchaseOrders }) } }) }
}

/** "Launched" is no word to type: only the launch makes a product. A row that says it without one is a lie. */
export async function statusChange(projectId: string, status: unknown): Promise<string | undefined> {
  if (status === undefined) return undefined
  if (!(PROJECT_STATUSES as readonly unknown[]).includes(status)) throw new BuyingError('BAD_INPUT', 'This step is not known.', 400)
  const project = await prisma.developmentProject.findUnique({ where: { id: projectId }, select: { status: true, linkedProductId: true } })
  if (status === 'LAUNCHED' && project && !project.linkedProductId) throw new BuyingError('NO_PRODUCT', 'Press "Make the product": only that launches it. A step alone makes no product.')
  return status as string
}

/** One factory is chosen, never two: choosing one takes the star from the other. */
export async function changeCandidate(projectId: string, candidateId: string, data: Prisma.DevelopmentProjectSupplierUncheckedUpdateInput) {
  return prisma.$transaction(async (tx) => {
    if (data.isSelected === true) await tx.developmentProjectSupplier.updateMany({ where: { projectId, id: { not: candidateId }, isSelected: true }, data: { isSelected: false } })
    const row = await tx.developmentProjectSupplier.findFirst({ where: { id: candidateId, projectId }, select: { id: true } })
    if (!row) throw new BuyingError('NOT_FOUND', 'This factory is not on the project any more.', 404)
    return tx.developmentProjectSupplier.update({ where: { id: candidateId }, data })
  })
}

/**
 * What a sample costs, in the currency of the supplier: what was typed, else the price the factory gave. Both are in euro. (A quote
 * of €42.50 stood as $42.50 on the order of a supplier we pay in dollars.) null: no price, or no rate: the order says so.
 */
export async function sampleCost(projectId: string, supplierId: string, typedEuroCents: number | null): Promise<number | null> {
  const [quote, supplier] = await Promise.all([
    prisma.developmentProjectSupplier.findFirst({ where: { projectId, supplierId }, select: { quotedCostCents: true } }), prisma.supplier.findUnique({ where: { id: supplierId }, select: { defaultCurrency: true } }),
  ])
  const euro = typedEuroCents ?? quote?.quotedCostCents ?? null
  const currency = (supplier?.defaultCurrency ?? 'EUR').toUpperCase()
  if (euro === null || euro === 0 || currency === 'EUR') return euro
  const rate = await storedFxRate(prisma, 'EUR', currency)
  return rate && rate > 0 ? Math.round(euro * rate) : null
}
export async function sampleIsAsked(projectId: string, supplierId: string): Promise<void> {
  await prisma.developmentProjectSupplier.updateMany({ where: { projectId, supplierId, OR: [{ sampleStatus: null }, { sampleStatus: 'REJECTED' }] }, data: { sampleStatus: 'REQUESTED' } })
}

/** Who the pack for the factory comes from. Without a company name nothing is made: never in the name of another business. */
export async function packCompany() {
  const b = await prisma.brandSettings.findFirst()
  if (!b?.companyName?.trim()) throw new BuyingError('NO_COMPANY', 'Settings › Company needs the name of your company first: the factory must see who asks.')
  return { name: b.companyName.trim(), addressLines: [b.addressLine1, [b.postalCode, b.city].filter(Boolean).join(' '), b.country].filter((x): x is string => !!x && !!String(x).trim()), taxId: b.piva ?? null, email: b.factoryEmailFrom ?? null }
}
