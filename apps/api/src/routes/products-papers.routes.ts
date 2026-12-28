/**
 * Law papers of a product and the print sheets (24 December 2026): the tab Papers of "one product in all markets", and the window
 * "Print sheets" of Products. Every route asks one service of `services/products-tabs`; none calls a channel.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { seesMoney } from '../lib/auth/sees-money.js'
import { BUYER_PAPER_MAX_BYTES, BuyerPaperError, saveBuyerPaper, takeBuyerFile } from '../services/products-tabs/buyer-paper.js'
import { deletePaper, openPaper, PAPER_MAX_BYTES, PaperError, papersPage, savePaper, saveHs, saveWarn, takePaperFile, undoPaper, writeHs, type PaperAsk, type PaperUndo } from '../services/products-tabs/papers.js'
import { mailSheets, sheetAsk, SheetError, sheetsPdf, sheetsView } from '../services/products-tabs/sheets.js'

const person = (request: FastifyRequest) => ({ id: request.authUser?.id ?? null, name: request.authUser?.displayName || request.authUser?.email || null, email: request.authUser?.email ?? null, ip: request.ip })
const body = (request: FastifyRequest) => (request.body && typeof request.body === 'object' && !Array.isArray(request.body) ? request.body : {}) as Record<string, unknown>
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
async function answering<R>(reply: FastifyReply, work: () => Promise<R>): Promise<R | FastifyReply> {
  try { return await work() } catch (error) { if (error instanceof PaperError || error instanceof SheetError || error instanceof BuyerPaperError) return reply.code(error.statusCode).send({ error: error.message }); throw error }
}
const header = (name: string) => ({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' })

export default async function productsPapersRoutes(fastify: FastifyInstance) {
  // ── Papers ─────────────────────────────────────────────────────────────────────────────────────
  const oneFile = async (request: FastifyRequest, what: string, max: number): Promise<{ bytes: Buffer; name: string }> => {
    if (!request.isMultipart()) throw new PaperError(what, 400)
    const part = await request.file({ limits: { fileSize: max, files: 1 } })
    if (!part) throw new PaperError(what, 400)
    try { return { bytes: await part.toBuffer(), name: part.filename ?? '' } } catch (error) { if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw new PaperError(`This file is bigger than ${max / 1024 / 1024} MB.`, 413); throw error }
  }
  fastify.post('/products-tabs/papers/file', async (request, reply) => answering(reply, async () => { const { bytes, name } = await oneFile(request, 'Send one PDF.', PAPER_MAX_BYTES); return takePaperFile(bytes, name) }))
  // The paper for the buyer: one link for each language, for the whole business. Everybody can open it.
  fastify.post('/products-tabs/papers/buyer/file', async (request, reply) => answering(reply, async () => takeBuyerFile((await oneFile(request, 'Send one PDF or picture.', BUYER_PAPER_MAX_BYTES)).bytes)))
  fastify.post('/products-tabs/papers/buyer', async (request, reply) => answering(reply, async () => { const b = body(request); return saveBuyerPaper({ language: text(b.language), url: text(b.url) || null, was: text(b.was) || null }, person(request)) }))
  fastify.post('/products-tabs/papers/buyer/undo', async (request, reply) => answering(reply, async () => { const b = body(request), undo = (b.undo ?? {}) as { language?: unknown; url?: unknown }; await saveBuyerPaper({ language: text(undo.language), url: text(undo.url) || null, was: text(b.was) || null }, person(request), false); return { ok: true } }))
  fastify.get<{ Params: { certId: string } }>('/products-tabs/papers/file/:certId', async (request, reply) => answering(reply, async () => { const { bytes, name } = await openPaper(request.params.certId); return reply.headers(header(name)).send(bytes) }))
  fastify.post('/products-tabs/papers/undo', async (request, reply) => answering(reply, async () => { await undoPaper(body(request).undo as PaperUndo); return { ok: true } }))
  fastify.post('/products-tabs/papers/warn', async (request, reply) => answering(reply, async () => { await saveWarn(body(request)); return { ok: true } }))
  fastify.post('/products-tabs/papers/customs/undo', async (request, reply) => answering(reply, async () => { await writeHs(body(request).undo as never, person(request)); return { ok: true } }))
  fastify.post<{ Params: { certId: string } }>('/products-tabs/papers/delete/:certId', async (request, reply) => answering(reply, async () => deletePaper(request.params.certId, person(request))))
  fastify.get<{ Params: { id: string } }>('/products-tabs/papers/:id', async (request, reply) => answering(reply, async () => papersPage(request.params.id)))
  fastify.post<{ Params: { id: string } }>('/products-tabs/papers/:id', async (request, reply) => answering(reply, async () => savePaper(request.params.id, body(request) as unknown as PaperAsk, person(request))))
  fastify.post<{ Params: { id: string } }>('/products-tabs/papers/:id/customs', async (request, reply) => answering(reply, async () => saveHs(request.params.id, body(request).code, person(request))))

  // ── Print sheets ───────────────────────────────────────────────────────────────────────────────
  /** "Inside" shows what a product costs us: only who may see money gets it. */
  const asked = (request: FastifyRequest) => { const all = sheetAsk(body(request)); if (all.ask.who === 'INSIDE' && !seesMoney(request)) throw new SheetError('“Inside” shows your cost. You need the right to see all money for it.', 403); return all }
  fastify.post('/products-tabs/sheets', async (request, reply) => answering(reply, async () => { const { ids, ask } = asked(request); return sheetsView(ids, ask) }))
  fastify.post('/products-tabs/sheets/pdf', async (request, reply) => answering(reply, async () => { const { ids, ask } = asked(request), pdf = await sheetsPdf(ids, ask); return reply.headers({ ...header(pdf.name), 'X-Photos-Missing': String(pdf.photosMissing), 'Access-Control-Expose-Headers': 'Content-Disposition, X-Photos-Missing' }).send(pdf.bytes) }))
  fastify.post('/products-tabs/sheets/mail', async (request, reply) => answering(reply, async () => { const { ids, ask } = asked(request); return mailSheets(ids, ask, { to: text(body(request).to), words: text(body(request).words) }, person(request)) }))
}
