import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { oldDoc, oldList, type OldQuery } from '../services/aplus/aplus-list.service.js'

/**
 * Content 2026-12-24 — the addresses of the old A+ and Brand Story pages. Reads answer from the one table (APlusContent, both
 * kinds) with Amazon's own state; every write says where it moved. The old "Submit" made up an Amazon number and the old
 * "Schedule" was read by no job: neither has a way back in.
 */
const contentMovedRoutes: FastifyPluginAsync = async app => {
  const area = (base: string, modules: string, kind: 'APLUS' | 'BRAND_STORY', one: string, page: string, words: string) => {
    app.get<{ Querystring: OldQuery }>(base, async request => ({ items: await oldList(kind, request.query) }))
    app.get<{ Params: { id: string } }>(`${base}/:id`, async (request, reply) => { const doc = await oldDoc(kind, request.params.id); return doc ? { [one]: doc } : reply.code(404).send({ error: `This document is not here. Open ${words}.` }) })
    const moved = async (_request: unknown, reply: FastifyReply) => reply.code(410).send({ error: `This moved. Open ${words}.`, movedTo: page })
    for (const url of [base, `${base}/*`, `${modules}/*`]) app.route({ method: ['POST', 'PUT', 'PATCH', 'DELETE'], url, handler: moved })
  }
  area('/aplus-content', '/aplus-modules', 'APLUS', 'content', '/marketing/content/aplus', 'Content › A+ content')
  area('/brand-stories', '/brand-story-modules', 'BRAND_STORY', 'story', '/marketing/content/brand-story', 'Content › Brand Story')
}
export default contentMovedRoutes
