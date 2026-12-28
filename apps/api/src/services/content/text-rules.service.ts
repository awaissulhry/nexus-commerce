/**
 * The text rules of the old page `/marketing/automation` (24 December 2026). "Run now" wrote new titles, texts and bullets over up to
 * 50 products: no look, no question, no way back. Now:
 *
 *   look  — what a run would change, text by text, with what stands there. Nothing is written, the AI is not asked, nothing is paid.
 *   run   — only with the look a person said yes to (`look`): when a product changed since then, nothing is written.
 *   undo  — what stood there before is kept with the run, before each write; one press puts it back. A text somebody changed since stays.
 *
 * Only EMPTY texts are written, unless the person ticks "also write over texts that exist". Same judge (`emptyContentTexts`) and same
 * writer (`applyProductBulkEdits`) as "AI fill". It stays until "AI texts for many products" has its own page.
 */
import { sharedContentAddress } from '@nexus/shared/content-language'
import prisma from '../../db.js'
import { factHash } from '../agents/tool-types.js'
import { ListingContentService, type ContentField } from '../ai/listing-content.service.js'
import { logUsage } from '../ai/usage-logger.service.js'
import { auditLogService } from '../audit-log.service.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { applyProductBulkEdits } from '../products/bulk-edit.service.js'
import { emptyContentTexts } from '../products/empty-content.js'
import { getPrimaryLanguage, isPrimaryLanguage, languageForMarketplace } from '../products/translation-resolver.service.js'
import { contentAiProblem } from './content-ai.js'

export const TEXT_ACTIONS: ReadonlySet<string> = new Set(['generate_content', 'fill_missing_content', 'ai_translate'])
export const MOST_PRODUCTS = 50
const PAGE = 200, AT_ONCE = 10, SCAN = 4000, RUNNING_MS = 30 * 60_000
const FIELDS: ContentField[] = ['title', 'bullets', 'description', 'keywords']
const COLUMN = { title: 'name', description: 'description', bullets: 'bulletPoints', keywords: 'keywords' } as const
const refuse = (message: string, status = 409): never => { throw new WorkspaceScopeError(message, status) }

export interface TextRule { id: string; name: string; dryRun: boolean | null; conditions: unknown; actions: unknown }
type Stored = string | string[] | null
export interface LookText { field: ContentField; /** What stands there in this language; null = nothing yet. */ old: string | null }
export interface Look {
  /** The key of what the person saw; the run needs it. */
  look: string
  market: string; language: string; overwrite: boolean
  /** "Fill missing" never writes over a text, so it has no tick. */
  mayOverwrite: boolean
  texts: number
  products: Array<{ id: string; sku: string; name: string; texts: LookText[] }>
  /** There are more products to do; the next run takes them. */
  more: boolean
  /** Why it cannot run now. */
  held: string | null
}
/** A list nobody ever wrote is NULL in the database, and `isEmpty` does not find that. */
const noLines = (column: string) => ({ OR: [{ [column]: { isEmpty: true } }, { [column]: { equals: null } }] })
const shown = (value: Stored): string | null => { const text = (Array.isArray(value) ? value.join('\n') : value ?? '').trim(); return text || null }
const same = (a: Stored, b: Stored) => JSON.stringify(shown(a)) === JSON.stringify(shown(b))

function planOf(rule: TextRule) {
  const action = ((rule.actions as Array<{ type?: string; config?: Record<string, unknown> }> | null) ?? [])[0], type = action?.type ?? '', config = action?.config ?? {}
  if (!TEXT_ACTIONS.has(type)) refuse('This rule writes no texts.', 422)
  const asked = Array.isArray(config.fields) ? FIELDS.filter(f => (config.fields as unknown[]).includes(f)) : (['title', 'bullets', 'description'] as ContentField[])
  if (!asked.length) refuse('This rule names no text to write. Change the rule first.', 422)
  // The filter of a rule is saved with its start (conditions[0].data); it was read from a place where nobody ever saved it.
  const filter = ((rule.conditions as Array<{ data?: Record<string, unknown> }> | null) ?? [])[0]?.data ?? {}, word = (key: string) => (typeof filter[key] === 'string' && (filter[key] as string).trim() ? (filter[key] as string).trim() : undefined)
  return { type, fields: asked, market: String((type === 'ai_translate' ? config.targetLocale ?? 'DE' : config.marketplace) ?? 'IT').toUpperCase(), most: Math.min(Math.max(1, Number(config.maxProducts ?? MOST_PRODUCTS) || MOST_PRODUCTS), MOST_PRODUCTS), brand: word('brand'), productType: word('productType') }
}

/** The texts as they are stored in one language (not what a size shows of its main product): that is what an Undo puts back. */
async function storedTexts(ids: readonly string[], language: string): Promise<Map<string, Record<ContentField, Stored>>> {
  const select = { name: true, description: true, bulletPoints: true, keywords: true } as const
  const rows = isPrimaryLanguage(language) ? (await prisma.product.findMany({ where: { id: { in: [...ids] } }, select: { id: true, ...select } }))
    : (await prisma.productTranslation.findMany({ where: { productId: { in: [...ids] }, language }, select: { productId: true, ...select } })).map(({ productId, ...row }) => ({ id: productId, ...row }))
  return new Map(rows.map(r => [r.id, { title: r.name, description: r.description, bullets: r.bulletPoints, keywords: r.keywords }]))
}

export async function lookAtTextRule(rule: TextRule, wish: { overwrite?: boolean } = {}): Promise<Look> {
  const plan = planOf(rule), mayOverwrite = plan.type !== 'fill_missing_content', overwrite = mayOverwrite && wish.overwrite === true, language = await languageForMarketplace(plan.market, 'AMAZON'), primary = isPrimaryLanguage(language)
  // The database leaves out what is surely full; `emptyContentTexts` decides each text as the product shows it.
  const gaps = primary ? plan.fields.map(f => (f === 'title' ? { OR: [{ name: '' }, { name: { equals: prisma.product.fields.sku } }, { name: 'Untitled product' }] } : f === 'description' ? { OR: [{ description: null }, { description: '' }] } : noLines(COLUMN[f])))
    : [{ translations: { none: { language } } }, { translations: { some: { language, OR: plan.fields.map(f => (f === 'title' ? { OR: [{ name: null }, { name: '' }] } : f === 'description' ? { OR: [{ description: null }, { description: '' }] } : noLines(COLUMN[f]))) } } }]
  const where = { deletedAt: null, ...(plan.brand ? { brand: plan.brand } : {}), ...(plan.productType ? { productType: plan.productType } : {}), ...(overwrite ? {} : { OR: gaps }) }
  const found: Array<{ id: string; sku: string; name: string; fields: ContentField[] }> = []
  let more = false
  for (let skip = 0; skip < SCAN && !more; skip += PAGE) {
    const page = await prisma.product.findMany({ where: where as never, select: { id: true, sku: true, name: true }, orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }], skip, take: PAGE })
    for (let i = 0; i < page.length && !more; i += AT_ONCE) {
      const part = page.slice(i, i + AT_ONCE), empty = overwrite ? part.map(() => plan.fields) : await Promise.all(part.map(p => emptyContentTexts(p, language, plan.fields)))
      part.forEach((p, n) => { if (!empty[n].length) return; if (found.length < plan.most) found.push({ ...p, fields: empty[n] }); else more = true })
    }
    if (page.length < PAGE) break
  }
  const stored = await storedTexts(found.map(f => f.id), language), products = found.map(({ fields, ...p }) => ({ ...p, texts: fields.map(field => ({ field, old: shown(stored.get(p.id)?.[field] ?? null) })) }))
  return { look: factHash({ rule: rule.id, language, market: plan.market, overwrite, products: products.map(p => [p.id, p.texts]) }), market: plan.market, language, overwrite, mayOverwrite, texts: products.reduce((n, p) => n + p.texts.length, 0), products, more, held: await contentAiProblem('listing-content') }
}

export interface RunLine { productId: string; sku: string; ok: boolean; written: ContentField[]; /** What stood there, and what the run wrote: the way back. */ before: Partial<Record<ContentField, Stored>>; after: Partial<Record<ContentField, Stored>>; error?: string; back?: ContentField[]; changed?: ContentField[] }
interface RunFacts { source: 'manual'; market: string; language: string; overwrite: boolean; products: number; undoneAt?: string }

type Change = { id: string; field: string; value: unknown }
async function write(changes: Change[], language: string, market: string, userId: string | null) {
  const address = sharedContentAddress(language, getPrimaryLanguage())
  const saved = await applyProductBulkEdits({ changes: changes.map(c => ({ ...c, contentAddress: address, contentState: 'draft' as const })), marketplaceContexts: [{ marketplace: market, locale: language } as never] } as never, { formulaCascade: false, userId: userId ?? undefined } as never)
  if (saved.errors?.length) throw new Error(saved.errors[0].error)
}

/** The real run. `yes` is the look a person agreed to; without it nothing is written. */
export async function runTextRule(rule: TextRule, yes: { look?: string; overwrite?: boolean }, userId: string | null): Promise<{ executionId: string; texts: number; products: number; failed: number }> {
  if (rule.dryRun !== false) refuse('This rule is in test mode: it only shows what it would change. Switch the test mode off first.')
  if (!yes.look) refuse('Look at what changes first, then say yes. Nothing was written.')
  const seen = await lookAtTextRule(rule, { overwrite: yes.overwrite })
  if (seen.held) refuse(`${seen.held} Nothing was written.`, 503)
  if (seen.look !== yes.look) refuse('The products changed since you looked. Look again. Nothing was written.')
  if (!seen.texts) refuse('There is nothing to write.')
  if (await prisma.automationRuleExecution.count({ where: { status: 'RUNNING', startedAt: { gt: new Date(Date.now() - RUNNING_MS) }, rule: { domain: 'marketing_content' } } })) refuse('Another run is on its way. Wait until it ends.')
  const service = new ListingContentService(), startedAt = new Date(), facts: RunFacts = { source: 'manual', market: seen.market, language: seen.language, overwrite: seen.overwrite, products: seen.products.length }, lines: RunLine[] = []
  const execution = await prisma.automationRuleExecution.create({ data: { ruleId: rule.id, startedAt, status: 'RUNNING', dryRun: false, triggerData: facts as never, actionResults: [] as never } })
  const keep = () => prisma.automationRuleExecution.update({ where: { id: execution.id }, data: { actionResults: lines as never } })
  const details = new Map((await prisma.product.findMany({ where: { id: { in: seen.products.map(p => p.id) } }, select: { id: true, sku: true, name: true, brand: true, description: true, bulletPoints: true, keywords: true, weightValue: true, weightUnit: true, dimLength: true, dimWidth: true, dimHeight: true, dimUnit: true, productType: true, variantAttributes: true, categoryAttributes: true } })).map(p => [p.id, p]))
  const words = await prisma.terminologyPreference.findMany({ where: { marketplace: seen.market, kind: 'USE' }, select: { brand: true, preferred: true, avoid: true, context: true } }), number = (v: unknown) => (v == null ? null : Number(v))
  for (const target of seen.products) {
    const line: RunLine = { productId: target.id, sku: target.sku, ok: true, written: [], before: {}, after: {} }; lines.push(line)
    try {
      const p = details.get(target.id); if (!p) throw new Error('This product is not here any more.')
      const asked = target.texts.map(t => t.field)
      const made = await service.generate({ product: { ...p, weightValue: number(p.weightValue), dimLength: number(p.dimLength), dimWidth: number(p.dimWidth), dimHeight: number(p.dimHeight) } as never, marketplace: seen.market, fields: asked, terminology: words.filter(w => !w.brand || w.brand === p.brand).map(w => ({ preferred: w.preferred, avoid: w.avoid, context: w.context })) } as never)
      for (const u of made.usage) logUsage({ provider: u.provider, model: u.model, feature: 'products-ai-bulk', entityType: 'Product', entityId: p.id, inputTokens: u.inputTokens, outputTokens: u.outputTokens, costUSD: u.costUSD, latencyMs: made.metadata.elapsedMs, ok: true, metadata: { marketplace: seen.market, fields: asked, rule: rule.id } })
      const next: Partial<Record<ContentField, Stored>> = { title: made.title?.content, description: made.description?.content, bullets: made.bullets?.content, keywords: made.keywords?.content.split(',').map((k: string) => k.trim()).filter(Boolean) }
      // The AI took its time: a text that is not what the person saw any more stays as it is.
      const now = (await storedTexts([p.id], seen.language)).get(p.id), still = asked.filter(f => next[f] !== undefined && shown(now?.[f] ?? null) === (target.texts.find(t => t.field === f)?.old ?? null))
      if (!still.length) continue
      line.before = Object.fromEntries(still.map(f => [f, now?.[f] ?? null])); await keep() // before the write, so the way back is there whatever happens
      await write(still.map(f => ({ id: p.id, field: COLUMN[f], value: next[f] })), seen.language, seen.market, userId)
      const after = (await storedTexts([p.id], seen.language)).get(p.id); line.written = still; line.after = Object.fromEntries(still.map(f => [f, after?.[f] ?? null]))
      auditLogService.write({ userId: 'ai', entityType: 'Product', entityId: p.id, action: 'update', before: line.before, after: line.after, metadata: { source: 'text-rule', ruleId: rule.id, executionId: execution.id, startedBy: userId, marketplace: seen.market, language: seen.language, fields: still, model: made.metadata.model, provider: made.metadata.provider } })
    } catch (error) { line.ok = false; line.error = error instanceof Error ? error.message : String(error) }
    await keep()
  }
  const failed = lines.filter(l => !l.ok).length, texts = lines.reduce((n, l) => n + l.written.length, 0), finishedAt = new Date()
  await prisma.automationRuleExecution.update({ where: { id: execution.id }, data: { status: failed === lines.length ? 'FAILED' : failed ? 'PARTIAL' : 'SUCCESS', finishedAt, durationMs: finishedAt.getTime() - startedAt.getTime(), errorMessage: failed ? `${failed} of ${lines.length} products failed. ${lines.find(l => !l.ok)?.error ?? ''}`.trim() : null, actionResults: lines as never } })
  await prisma.automationRule.update({ where: { id: rule.id }, data: { executionCount: { increment: 1 }, lastExecutedAt: finishedAt } })
  return { executionId: execution.id, texts, products: lines.filter(l => l.written.length).length, failed }
}

/** Puts back what a run wrote over. A text that somebody changed after the run stays, and the answer names it. */
export async function undoTextRun(executionId: string, userId: string | null): Promise<{ back: number; kept: Array<{ sku: string; field: ContentField }> }> {
  const run = await prisma.automationRuleExecution.findFirst({ where: { id: executionId, dryRun: false, rule: { domain: 'marketing_content' } } }) ?? refuse('This run is not here any more.', 404)
  const facts = run.triggerData as unknown as RunFacts, lines = (run.actionResults as unknown as RunLine[]).filter(l => l && typeof l === 'object' && l.before)
  if (run.status === 'RUNNING' && run.startedAt.getTime() > Date.now() - RUNNING_MS) refuse('This run is still on its way. Wait until it ends.')
  if (facts.undoneAt) refuse('This run is put back already.')
  if (!lines.length) refuse('Nexus kept no old texts for this run.')
  const now = await storedTexts(lines.map(l => l.productId), facts.language), kept: Array<{ sku: string; field: ContentField }> = []
  let back = 0
  for (const line of lines) {
    const fields = (Object.keys(line.before) as ContentField[]).filter(f => !same(now.get(line.productId)?.[f] ?? null, line.before[f] ?? null))
    // A run that stopped in the middle has no `after`: what stands there then is its own write or the old text.
    const mine = fields.filter(f => line.after[f] === undefined || same(now.get(line.productId)?.[f] ?? null, line.after[f] ?? null))
    kept.push(...fields.filter(f => !mine.includes(f)).map(field => ({ sku: line.sku, field })))
    if (mine.length) { await write(mine.map(f => ({ id: line.productId, field: COLUMN[f], value: line.before[f] ?? (f === 'bullets' || f === 'keywords' ? [] : null) })), facts.language, facts.market, userId); back += mine.length }
    line.back = mine; line.changed = fields.filter(f => !mine.includes(f))
  }
  await prisma.automationRuleExecution.update({ where: { id: run.id }, data: { triggerData: { ...facts, undoneAt: new Date().toISOString() } as never, actionResults: lines as never } })
  return { back, kept }
}
