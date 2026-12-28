import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { contentAiState, englishLines, proposeAltTexts } from '../services/content/content-ai.js'
import { aplusModuleTable, APLUS_MAX_MODULES } from '../services/aplus/aplus-modules.js'
import { KIND_NAMES } from '../services/aplus/aplus-words.js'
import { askAplusRead, aplusMarkets } from '../services/aplus/aplus-read.service.js'
import { docView, listAplus, pictureMap, productChoices, sendPreview, shownOnOf } from '../services/aplus/aplus-list.service.js'
import { keepCopy, makeDoc, patterns, proposeTranslation, textsOf } from '../services/aplus/aplus-copy.service.js'
import { startAplusSend, stopAplusSend } from '../services/aplus/aplus-send.service.js'
import { draftOf, dropDraft, findDoc, keepPattern, listVersions, readVersion, removeDraft, removePattern, restoreVersion, saveDraft, saveEnglish, saveVersion, undoRemove, type DocKind } from '../services/aplus/aplus-store.service.js'
import { languageOf } from '../services/aplus/aplus-facts.js'
import { hasPermission, resolvePermissions } from '../lib/auth/rbac.js'
import { WorkspaceScopeError } from '../services/pim/workspace-destination.js'

/**
 * Content › A+ content (`/content/aplus…`) and Content › Brand Story (`/content/story…`): one editor and one way, two
 * addresses, so each keeps its own right (aplus.manage, brand.manage). Sending needs marketing.publish as well. Nothing here
 * writes at Amazon: "Send" writes one row, the worker sends (workers/aplus-send.worker.ts).
 */
const id = z.string().min(1).max(64), market = z.string().regex(/^[A-Za-z]{2,3}$/).transform(v => v.toUpperCase())
const asins = z.array(z.string().trim().toUpperCase().regex(/^[A-Z0-9]{10}$/)).max(2000)
const modules = z.array(z.object({ type: z.string().max(80), payload: z.record(z.string(), z.unknown()) }).strict()).max(20)
const draft = z.object({ revision: z.number().int().min(0), name: z.string().max(100).optional(), brand: z.string().max(200).nullish(), modules: modules.optional(), asins: asins.optional() }).strict()
const make = z.object({ name: z.string().max(100).optional(), brand: z.string().max(200).nullish(), market, productId: id.optional(), asins: asins.optional(), pattern: id.optional(), copyOf: id.optional() }).strict()
const copy = z.object({ market, texts: z.array(z.object({ module: z.number().int().min(0).max(30), path: z.string().max(300), text: z.string().max(6000), english: z.string().max(6000).optional() }).strict()).max(600).optional(), into: z.object({ id, revision: z.number().int().min(0) }).strict().optional() }).strict()
const press = z.object({ requestKey: z.string().min(8).max(100), revision: z.number().int().min(0), replaces: z.array(z.string().max(300)).max(200) }).strict()

type Request = FastifyRequest<{ Params: { id: string; other: string }; Querystring: Record<string, string | undefined>; Body: unknown }>
const RELOAD = 'This request is not valid. Reload the page and try again.'

function area(app: FastifyInstance, base: string, kind: DocKind) {
  const route = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, failed: string, work: (request: Request, reply: FastifyReply) => Promise<unknown>) => app.route({ method, url: `${base}${url}`, handler: async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    try { return await work(request as Request, reply) } catch (error) {
      if (error instanceof WorkspaceScopeError) return reply.code(error.statusCode).send({ error: error.message })
      if (error instanceof z.ZodError) return reply.code(422).send({ error: RELOAD })
      request.log.error({ err: error }, failed)
      return reply.code(500).send({ error: failed })
    }
  } })
  const actor = (request: Request) => request.authUser?.id ?? null
  /** A document of the other area is not found here: its right is another one. */
  const own = async (r: Request) => { const row = await findDoc(r.params.id); if (row.kind !== kind) throw new WorkspaceScopeError('This document is not here. Reload the page.', 404); return row }

  route('GET', '', 'The documents could not be loaded. Try again.', async r => ({ ...await listAplus(kind, { without: Math.min(Number(r.query.without) || 50, 500) }), ai: await contentAiState() }))
  route('GET', '/kinds', 'The module kinds could not be loaded. Try again.', async () => ({ kinds: aplusModuleTable().filter(k => (kind === 'BRAND_STORY') === (k.tier === 'BRAND_STORY')).map(k => ({ ...k, name: KIND_NAMES[k.type] })), most: APLUS_MAX_MODULES }))
  route('GET', '/patterns', 'The patterns could not be loaded. Try again.', () => patterns(kind))
  route('DELETE', '/patterns/:id', 'The pattern could not be deleted. Try again.', r => removePattern(r.params.id))
  route('GET', '/products', 'The products could not be loaded. Try again.', async r => ({ products: await productChoices(kind, market.parse(r.query.market), r.query.q ?? '') }))
  route('POST', '/read', 'The read could not be started. Try again.', async (r, reply) => { const answer = await askAplusRead(z.object({ market: market.optional() }).strict().parse(r.body ?? {}).market); return reply.code(answer.started ? 202 : 200).send(answer) })
  route('GET', '/read', 'The state could not be loaded. Try again.', async () => ({ markets: await aplusMarkets() }))

  route('POST', '/docs', 'The document could not be made. Try again.', async (r, reply) => { const row = await makeDoc({ ...make.parse(r.body), kind } as Parameters<typeof makeDoc>[0], actor(r)); return reply.code(201).send(await docView(row.id)) })
  route('GET', '/docs/:id', 'The document could not be loaded. Try again.', async r => { await own(r); return docView(r.params.id) })
  route('PUT', '/docs/:id', 'The change could not be saved. Try again.', async r => { const change = draft.parse(r.body); await own(r); await saveDraft(r.params.id, change as Parameters<typeof saveDraft>[1], actor(r)); return docView(r.params.id) })
  route('DELETE', '/docs/:id', 'The document could not be deleted. Try again.', async r => { await own(r); return removeDraft(r.params.id) })
  route('POST', '/docs/:id/undo-delete', 'The document could not be put back. Try again.', r => undoRemove(r.params.id))
  route('POST', '/docs/:id/drop-draft', 'The draft could not be thrown away. Try again.', async r => { await own(r); await dropDraft(r.params.id, actor(r)); return docView(r.params.id) })
  route('GET', '/docs/:id/shown-on', 'The products could not be loaded. Try again.', async r => { const row = await own(r); return { shownOn: await shownOnOf(asins.parse((r.query.asins ?? '').split(',').filter(Boolean)), row.marketplace, row) } })

  route('GET', '/docs/:id/versions', 'The versions could not be loaded. Try again.', async r => { await own(r); return { versions: await listVersions(r.params.id) } })
  route('POST', '/docs/:id/versions', 'The version could not be kept. Try again.', async r => { await own(r); return { number: await saveVersion(r.params.id, 'manual_save', actor(r)) } })
  route('GET', '/docs/:id/versions/:other', 'The version could not be loaded. Try again.', async r => { const row = await own(r), version = await readVersion(r.params.id, r.params.other); return { ...version, pictures: await pictureMap(row, version.modules) } })
  route('POST', '/docs/:id/versions/:other/restore', 'The version could not be put back. Try again.', async r => { await own(r); await restoreVersion(r.params.id, r.params.other, actor(r)); return docView(r.params.id) })
  route('POST', '/docs/:id/pattern', 'The pattern could not be kept. Try again.', async r => { await own(r); return keepPattern(r.params.id, z.object({ name: z.string().trim().min(1).max(100) }).strict().parse(r.body).name, actor(r)) })

  // ── Words: proposals only. The page shows them, a person keeps them. ──
  route('POST', '/docs/:id/translate', 'The translation could not be made. Try again.', async r => { await own(r); return proposeTranslation(r.params.id, z.object({ market }).strict().parse(r.body).market) })
  route('POST', '/docs/:id/copy', 'The copy could not be made. Try again.', async (r, reply) => { await own(r); const row = await keepCopy(r.params.id, copy.parse(r.body) as Parameters<typeof keepCopy>[1], actor(r)); return reply.code(201).send(await docView(row.id)) })
  route('POST', '/docs/:id/english', 'The English lines could not be made. Try again.', async r => {
    const row = await own(r), have = (row.english ?? {}) as Record<string, string>, language = languageOf(row.locale)
    if (language === 'en') return { english: {} }
    const lines = await englishLines(textsOf(draftOf(row)).map(t => t.from).filter(t => !have[t.trim()]), { from: language, brand: row.brand, entity: { type: 'APlusContent', id: row.id } })
    await saveEnglish(row.id, lines)
    return { english: { ...have, ...lines } }
  })
  route('POST', '/docs/:id/alt-text', 'The alt text could not be written. Try again.', async r => {
    const row = await own(r), body = z.object({ name: z.string().max(300).optional(), words: z.string().max(2000).optional() }).strict().parse(r.body), language = languageOf(row.locale)
    const texts = (await proposeAltTexts([{ id: 'picture', about: { product: row.name, brand: row.brand, name: body.name, words: body.words }, languages: [...new Set([language, 'en'])], max: 100 }])).picture ?? {}
    return { text: texts[language] ?? '', english: language === 'en' ? '' : texts.en ?? '' }
  })

  // ── To Amazon ──
  route('GET', '/docs/:id/send', 'This could not be loaded. Try again.', async r => { await own(r); return sendPreview(r.params.id) })
  route('POST', '/docs/:id/send', 'The send could not be started. Nothing was sent.', async (r, reply) => {
    // The manifest asks for marketing.publish here; the document's own right is asked too.
    const need = kind === 'BRAND_STORY' ? F.brandManage : F.aplusManage
    if (!r.authUser || !hasPermission(r.__rbacResolved ?? await resolvePermissions(r.authUser), need)) return reply.code(403).send({ error: 'You do not have the right to send this.' })
    await own(r)
    return reply.code(202).send(await startAplusSend(r.params.id, press.parse(r.body), actor(r)))
  })
  route('POST', '/docs/:id/send/:other/stop', 'The stop could not be saved. Try again.', async r => { await own(r); return stopAplusSend(r.params.id, r.params.other) })
}

const contentAplusRoutes: FastifyPluginAsync = async app => { area(app, '/content/aplus', 'APLUS'); area(app, '/content/story', 'BRAND_STORY') }
export default contentAplusRoutes
