import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { brandKit, brands, deleteKit, deleteWord, followsKit, readVoiceTest, restoreKit, restoreWord, saveKit, saveWord, type KitChange, type WordInput } from '../services/content/brand-kit.service.js'
import { WorkspaceScopeError } from '../services/pim/workspace-destination.js'

/** Content › Brand kit (`/content/brand…`). Watermarks keep their own address (`/brand-kits/:brand/watermarks`), "Read again" too (`/brand-brain/ingest`). */
const short = z.string().max(300), long = z.string().max(6000), language = z.string().regex(/^[a-zA-Z]{2,3}$/)
const kit = z.object({ name: short.optional(), line: short.optional(), notes: long.optional(), everyVoice: long.optional(), voices: z.record(language, z.object({ text: long, english: long.optional() }).strict()).optional(),
  logos: z.array(z.object({ name: short, role: short.optional(), words: short.optional(), assetId: z.string().max(80).optional(), url: z.string().max(2000).nullish() }).strip()).max(40).optional(),
  colours: z.array(z.object({ name: short, hex: z.string().max(9), role: short.optional(), words: short.optional() }).strip()).max(60).optional(),
  fonts: z.array(z.object({ name: short, family: short, weight: z.coerce.string().max(20).optional(), role: short.optional(), sample: short.optional() }).strip()).max(20).optional() }).strict()
const word = z.object({ kind: z.enum(['USE', 'AVOID']), language, word: short, not: z.array(short).max(20).optional(), why: short.optional(), instead: short.optional(), english: short.optional() }).strict()
type Request = FastifyRequest<{ Params: { brand: string; id: string }; Body: unknown }>

const contentBrandRoutes: FastifyPluginAsync = async app => {
  const route = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, failed: string, work: (request: Request) => Promise<unknown>) => app.route({ method, url: `/content/brand${url}`, handler: async (request, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store')
    try { return await work(request as Request) } catch (error) {
      if (error instanceof WorkspaceScopeError) return reply.code(error.statusCode).send({ error: error.message })
      if (error instanceof z.ZodError) return reply.code(422).send({ error: 'This request is not valid. Reload the page and try again.' })
      request.log.error({ err: error }, failed)
      return reply.code(500).send({ error: failed })
    }
  } })
  route('GET', '', 'The brands could not be loaded. Try again.', async () => ({ brands: await brands() }))
  route('GET', '/kit/:brand', 'The brand kit could not be loaded. Try again.', r => brandKit(r.params.brand))
  route('PUT', '/kit/:brand', 'The brand kit could not be saved. Try again.', r => saveKit(r.params.brand, kit.parse(r.body) as KitChange, r.authUser?.id ?? null))
  route('DELETE', '/kit/:brand', 'The brand kit could not be deleted. Try again.', r => deleteKit(r.params.brand))
  route('POST', '/kit/:brand/restore', 'The brand kit could not be put back. Try again.', r => restoreKit(z.object({ undo: z.object({ kit: z.record(z.string(), z.unknown()), watermarks: z.array(z.record(z.string(), z.unknown())) }).strict() }).strict().parse(r.body).undo))
  route('GET', '/kit/:brand/follows', 'The check could not be made. Try again.', async r => ({ lines: await followsKit(r.params.brand) }))
  route('POST', '/kit/:brand/test-voice', 'The test text could not be written. Try again.', r => readVoiceTest(r.params.brand, z.object({ language }).strict().parse(r.body).language))
  route('POST', '/kit/:brand/words', 'The word could not be saved. Try again.', r => saveWord(r.params.brand, word.parse(r.body) as WordInput))
  route('PUT', '/kit/:brand/words/:id', 'The word could not be saved. Try again.', r => saveWord(r.params.brand, word.parse(r.body) as WordInput, r.params.id))
  route('DELETE', '/words/:id', 'The word could not be deleted. Try again.', r => deleteWord(r.params.id))
  route('POST', '/words/restore', 'The word could not be put back. Try again.', r => restoreWord(z.object({ undo: z.object({ brand: short.nullable(), marketplace: short, language, preferred: z.string().max(300), avoid: z.array(short), context: long.nullable(), kind: z.enum(['USE', 'AVOID']), english: short.nullable() }).strict() }).strict().parse(r.body).undo as Parameters<typeof restoreWord>[0]))
}
export default contentBrandRoutes
