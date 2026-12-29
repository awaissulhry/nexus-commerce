import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import type {} from '@fastify/multipart'
import { z } from 'zod'
import { captureWorkspace, workspaceContext } from '../lib/workspace-context.js'
import { auditLogService } from '../services/audit-log.service.js'
import { contentAiState } from '../services/content/content-ai.js'
import { addToProduct, changeFile, deleteFacts, deleteFiles, deleteFolder, deleteForGood, fileView, keepOne, moveFiles, proposeAlts, readBin, replaceFile, restoreFolder, restoreFromBin, saveAlts, saveFolder, tagFiles, undoLibrary, type LibraryUndo } from '../services/content/library-edit.service.js'
import { PROBLEMS, readLibrary, storageReport, type LibraryQuery } from '../services/content/library-read.js'
import { FILE_MAX_BYTES, previewVersion, saveVersion, SHAPES, storeFile, storeFromAddress, storeZip, ZIP_MAX_BYTES, type Shape, type VersionInput } from '../services/content/library-store.service.js'
import { PhotoFileError } from '../services/images/photo-file.js'
import { WorkspaceScopeError } from '../services/pim/workspace-destination.js'

/** Content › Library (`/content/library…`): find, name, tag, move, alt text, versions, uploads, the bin. Nothing here reaches a channel. */
const id = z.string().min(1).max(80), ids = z.array(id).min(1).max(1000), text = z.string().max(4000), language = z.string().regex(/^[a-z]{2,3}$/)
const query = z.object({ kind: z.enum(['photo', 'video', 'file']).optional(), folder: id.optional(), problem: z.enum(PROBLEMS as [string, ...string[]]).optional(), product: id.optional(), tag: id.optional(), text: z.string().max(200).optional(), since: z.string().datetime().optional(), sort: z.enum(['new', 'name', 'size']).optional(), from: z.coerce.number().int().min(0).optional(), take: z.coerce.number().int().min(1).max(400).optional() })
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const version = z.object({ shape: z.enum(Object.keys(SHAPES) as [string, ...string[]]), mark: z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('logo'), file: id, place: z.enum(['NE', 'NW', 'SE', 'SW', 'CENTER']), width: z.number().min(5).max(50), strength: z.number().min(10).max(100) }).strict(),
  z.object({ kind: z.literal('band'), text: z.string().max(120), place: z.enum(['top', 'bottom']), color, ground: color }).strict(),
  z.object({ kind: z.literal('diagonal'), text: z.string().max(40), color, strength: z.number().min(5).max(100) }).strict()]).nullish() }).strict()
const removal = z.object({ id, productId: id.nullish() }).strict()
type Request = FastifyRequest<{ Params: { id: string }; Querystring: Record<string, string | undefined>; Body: unknown }>
const RELOAD = 'This request is not valid. Reload the page and try again.'

/** These read or draw only: they change nothing, so they leave no line in the audit log. */
const LOOKS: ReadonlySet<string> = new Set(['/alt-text', '/delete-facts', '/files/:id/version-preview'])
/** Who changed what: one line in the audit log for each press, with the files it was about (the first 50 of them). */
function noteChange(request: Request, press: string, answer: unknown) {
  const body = (request.body && typeof request.body === 'object' ? request.body : {}) as { ids?: string[]; items?: Array<{ id?: string }>; from?: string; keep?: string; productId?: string; undo?: { kind?: string } }, made = (answer ?? {}) as { id?: string }
  const files = body.ids ?? body.items?.map(i => i.id ?? '') ?? [request.params?.id ?? body.from ?? body.keep ?? made.id ?? 'library'], what = press.replace(/^(\w+) \/?/, (_, m: string) => `${m === 'DELETE' ? 'delete-' : ''}`).replace(/\/:id/g, '').replace(/\//g, '-').replace(/-$/, '')
  void auditLogService.write({ userId: request.authUser?.id ?? null, entityType: 'DigitalAsset', entityId: files[0] || 'library', action: `LIBRARY_${what.replace(/-/g, '_').toUpperCase()}`, metadata: { count: files.length, files: files.slice(0, 50), ...(body.productId ? { productId: body.productId } : {}), ...(body.undo?.kind ? { undo: body.undo.kind } : {}) } })
}

const contentLibraryRoutes: FastifyPluginAsync = async app => {
  const route = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, failed: string, work: (request: Request, reply: FastifyReply) => Promise<unknown>) => app.route({ method, url: `/content/library${url}`, handler: async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    try {
      const answer = await work(request as Request, reply)
      if (method !== 'GET' && !LOOKS.has(url)) noteChange(request as Request, `${method} ${url}`, answer)
      return answer
    } catch (error) {
      if (error instanceof WorkspaceScopeError || error instanceof PhotoFileError) return reply.code(error.statusCode).send({ error: error.message })
      if (error instanceof z.ZodError) return reply.code(422).send({ error: RELOAD })
      if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: `This file is too big. Nexus takes files up to ${FILE_MAX_BYTES / 1024 / 1024} MB.` })
      request.log.error({ err: error }, failed)
      return reply.code(500).send({ error: failed })
    }
  } })
  const actor = (request: Request) => request.authUser?.id ?? null
  /** What arrived is saved, also when the page closes now. */
  const kept = <T>(work: () => Promise<T>) => (workspaceContext() ? captureWorkspace()(work) : work())

  route('GET', '', 'The library could not be loaded. Try again.', async r => ({ ...await readLibrary(query.parse(r.query) as LibraryQuery), ai: await contentAiState() }))
  route('GET', '/files/:id', 'The file could not be loaded. Try again.', r => fileView(r.params.id))
  route('PATCH', '/files/:id', 'The change could not be saved. Try again.', r => changeFile(r.params.id, z.object({ name: z.string().max(200).optional(), folderId: id.nullish(), tags: z.array(z.string().max(60)).max(50).optional(), alt: z.record(language, text.nullable()).optional() }).strict().parse(r.body)))
  route('POST', '/tag', 'The tags could not be saved. Try again.', r => { const b = z.object({ ids, add: z.array(z.string().max(60)).max(20).default([]), remove: z.array(z.string().max(60)).max(20).default([]) }).strict().parse(r.body); return tagFiles(b.ids, b.add, b.remove) })
  route('POST', '/move', 'The files could not be moved. Try again.', r => { const b = z.object({ ids, folderId: id.nullable() }).strict().parse(r.body); return moveFiles(b.ids, b.folderId) })
  route('POST', '/undo', 'This could not be taken back. Try again.', r => undoLibrary(z.object({ undo: z.object({ kind: z.enum(['files', 'delete', 'replace', 'add', 'keep-one']) }).passthrough() }).strict().parse(r.body).undo as unknown as LibraryUndo))

  route('POST', '/alt-text', 'The alt texts could not be written. Try again.', r => { const b = z.object({ ids: z.array(id).min(1).max(60), languages: z.array(language).min(1).max(12) }).strict().parse(r.body); return proposeAlts(b.ids, b.languages) })
  route('POST', '/alt', 'The alt texts could not be saved. Try again.', r => saveAlts(z.object({ items: z.array(z.object({ id, alt: z.record(language, text.nullable()) }).strict()).min(1).max(200) }).strict().parse(r.body).items as Array<{ id: string; alt: Record<string, string | null> }>))

  route('POST', '/folders', 'The folder could not be made. Try again.', r => saveFolder(z.object({ name: z.string().max(80), parentId: id.nullish() }).strict().parse(r.body)))
  route('PATCH', '/folders/:id', 'The folder could not be changed. Try again.', r => saveFolder({ id: r.params.id, ...z.object({ name: z.string().max(80).optional(), parentId: id.nullish() }).strict().parse(r.body) }))
  route('DELETE', '/folders/:id', 'The folder could not be deleted. Try again.', r => deleteFolder(r.params.id))
  route('POST', '/folders/restore', 'The folder could not be put back. Try again.', r => restoreFolder(z.object({ folder: z.object({ id, name: z.string(), parentId: id.nullable(), order: z.number().int() }).strict(), children: z.array(id), assets: z.array(id), photos: z.array(id) }).strict().parse(r.body) as Parameters<typeof restoreFolder>[0]))

  route('POST', '/add-to-product', 'The files could not be added. Try again.', r => { const b = z.object({ ids, productId: id, show: z.boolean().default(false) }).strict().parse(r.body); return addToProduct(b.ids, b.productId, b.show, actor(r)) })
  route('POST', '/replace', 'The file could not be replaced. Try again.', r => { const b = z.object({ from: id, to: id }).strict().parse(r.body); return replaceFile(b.from, b.to, actor(r)) })
  route('POST', '/keep-one', 'This could not be done. Try again.', r => { const b = z.object({ keep: id, other: id }).strict().parse(r.body); return keepOne(b.keep, b.other, actor(r)) })

  route('POST', '/delete-facts', 'This could not be loaded. Try again.', r => deleteFacts(z.object({ ids }).strict().parse(r.body).ids))
  route('POST', '/delete', 'The files could not be deleted. Nothing was changed.', r => deleteFiles(z.object({ ids }).strict().parse(r.body).ids, actor(r)))
  route('GET', '/bin', 'The bin could not be loaded. Try again.', () => readBin())
  route('POST', '/bin/restore', 'The files could not be put back. Try again.', r => restoreFromBin(z.object({ items: z.array(removal).min(1).max(500) }).strict().parse(r.body).items as Array<{ id: string; productId?: string | null }>))
  route('POST', '/bin/delete-for-good', 'The files could not be deleted. Try again.', r => deleteForGood(z.object({ items: z.array(removal).min(1).max(500) }).strict().parse(r.body).items as Array<{ id: string; productId?: string | null }>))
  route('GET', '/storage', 'The storage could not be loaded. Try again.', () => storageReport())

  route('POST', '/upload', 'The file could not be saved. Try again.', async (r, reply) => {
    const folderId = z.object({ folderId: id.optional() }).parse(r.query).folderId ?? null, file = !r.isMultipart() ? undefined : await r.file({ limits: { files: 1, fileSize: FILE_MAX_BYTES } })
    if (!file) return reply.code(400).send({ error: 'No file arrived. Choose the file again.' })
    const buffer = await file.toBuffer()
    return kept(() => storeFile({ buffer, name: file.filename || 'File', folderId }))
  })
  route('POST', '/upload-zip', 'The ZIP could not be read. Try again.', async (r, reply) => {
    const folderId = z.object({ folderId: id.optional() }).parse(r.query).folderId ?? null, file = !r.isMultipart() ? undefined : await r.file({ limits: { files: 1, fileSize: ZIP_MAX_BYTES } })
    if (!file) return reply.code(400).send({ error: 'No file arrived. Choose the ZIP again.' })
    const buffer = await file.toBuffer()
    return kept(() => storeZip(buffer, folderId))
  })
  route('POST', '/upload-address', 'The file could not be saved. Try again.', r => { const b = z.object({ address: z.string().max(2000), folderId: id.nullish() }).strict().parse(r.body); return storeFromAddress(b.address, b.folderId ?? null) })

  route('GET', '/shapes', 'The shapes could not be loaded. Try again.', async () => ({ shapes: Object.entries(SHAPES).map(([key, s]) => ({ id: key as Shape, name: s.name, words: s.words, width: s.width, height: s.height })) }))
  route('POST', '/files/:id/version-preview', 'The preview could not be made. Try again.', async (r, reply) => { const image = await previewVersion(r.params.id, version.parse(r.body) as VersionInput); return reply.type('image/jpeg').send(image) })
  route('POST', '/files/:id/version', 'The version could not be saved. Try again.', async r => saveVersion(r.params.id, version.parse(r.body) as VersionInput))
}
export default contentLibraryRoutes
