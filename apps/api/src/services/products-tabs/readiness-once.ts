/**
 * One action of a person writes many rows of one family (a text for twelve sizes). Its readiness is rebuilt once, after the last
 * row, and not after each. The rows are marked first and last: when the server stops in between, the readiness job finishes it.
 */
import prisma from '../../db.js'
import { inDatabaseTransaction } from '../../lib/database-context.js'
import { logger } from '../../utils/logger.js'
import { deferReadiness, markReadinessPending, rebuildImportedFamily } from '../pim/readiness-index.service.js'

export async function rebuildOnce<T>(productId: string, at: { channel: string; market: string; accountId: string | null }, work: () => Promise<T>): Promise<T> {
  const product = await prisma.product.findUnique({ where: { id: productId }, select: { id: true, parentId: true } }), families = new Set<string>(product ? [product.parentId ?? product.id] : [])
  const mark = () => inDatabaseTransaction(prisma, () => markReadinessPending([...families], { channel: at.channel, market: at.market, accountId: at.accountId }))
  await mark()
  try { return await deferReadiness(families, work) } finally {
    await mark()
    for (const root of families) await rebuildImportedFamily(root).catch((error) => logger.warn('products-tabs: the readiness of a family is rebuilt later', { root, error: error instanceof Error ? error.message : String(error) }))
  }
}
