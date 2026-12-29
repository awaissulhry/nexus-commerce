/**
 * P0 #27: Per-brand / per-marketplace terminology preferences.
 *
 *   GET    /api/terminology?brand=&marketplace=
 *   POST   /api/terminology
 *   PATCH  /api/terminology/:id
 *   DELETE /api/terminology/:id
 *
 * Used by ListingContentService to inject brand glossary into the
 * Gemini prompt (Giubbotto vs Giacca and similar). Read by the
 * /settings/terminology admin UI.
 */

import type { FastifyPluginAsync } from 'fastify'
import prisma from '../db.js'
import { listTerminology } from '../services/ai/terminology.service.js'
import { writeSettingsAudit } from '../utils/settings-audit.js'

const TERM_SNAPSHOT_FIELDS = [
  'brand',
  'marketplace',
  'language',
  'preferred',
  'avoid',
  'context',
  'kind',
  'english',
] as const

function termSnapshot(
  row: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!row) return null
  const out: Record<string, unknown> = { id: row.id }
  for (const k of TERM_SNAPSHOT_FIELDS) out[k] = row[k] ?? null
  return out
}

interface CreateBody {
  brand?: string | null
  marketplace?: string
  language?: string
  preferred?: string
  avoid?: string[]
  context?: string | null
  /** USE: say `preferred`, not `avoid`. AVOID: never say `avoid`; `preferred` is the word in its place, or ''. */
  kind?: string
  english?: string | null
}

interface PatchBody {
  brand?: string | null
  marketplace?: string
  language?: string
  preferred?: string
  avoid?: string[]
  context?: string | null
  /** USE: say `preferred`, not `avoid`. AVOID: never say `avoid`; `preferred` is the word in its place, or ''. */
  kind?: string
  english?: string | null
}

const words = (list: unknown): string[] => (Array.isArray(list) ? list.map((s) => String(s).trim()).filter((s) => s.length > 0) : [])
const kindOf = (kind: unknown): 'USE' | 'AVOID' => (kind === 'AVOID' ? 'AVOID' : 'USE')

const terminologyRoutes: FastifyPluginAsync = async (fastify) => {
  // List — optional brand / marketplace filters. `brand=*` (or omit)
  // returns everything; `brand=Xavia%20Racing` returns brand-specific
  // + brand=null defaults; `brand=__none__` returns only defaults.
  fastify.get<{
    Querystring: { brand?: string; marketplace?: string }
  }>('/terminology', async (request) => {
    const { brand, marketplace } = request.query
    // MCP full control T4 — the query lives in the terminology service, which Claude's content-guidelines tool
    // reads too. Only these two filters: the route takes no other.
    const items = await listTerminology({ brand, marketplace })
    return { items, count: items.length }
  })

  fastify.post<{ Body: CreateBody }>('/terminology', async (request, reply) => {
    const body = request.body ?? {}
    const marketplace = body.marketplace?.toUpperCase()
    const language = body.language?.toLowerCase()
    const preferred = body.preferred?.trim() ?? ''
    const kind = kindOf(body.kind)
    const avoid = words(body.avoid)
    // A word that is never said needs no other word in its place.
    if (!marketplace || !language || (kind === 'AVOID' ? avoid.length === 0 : !preferred)) {
      return reply.code(400).send({ error: 'Give the word, the market and the language.' })
    }
    const created = await prisma.terminologyPreference.create({
      data: {
        brand: body.brand ?? null,
        marketplace,
        language,
        preferred,
        avoid,
        context: body.context?.trim() || null,
        kind,
        english: body.english?.trim() || null,
      },
    })
    await writeSettingsAudit({
      key: 'terminology',
      action: 'create',
      before: null,
      after: termSnapshot(created as any),
      metadata: { event: 'term_created' },
    })
    return { item: created }
  })

  fastify.patch<{ Params: { id: string }; Body: PatchBody }>(
    '/terminology/:id',
    async (request, reply) => {
      const body = request.body ?? {}
      const data: any = {}
      if (body.brand !== undefined) data.brand = body.brand
      if (body.marketplace !== undefined) {
        data.marketplace = body.marketplace.toUpperCase()
      }
      if (body.language !== undefined) {
        data.language = body.language.toLowerCase()
      }
      if (body.preferred !== undefined) data.preferred = body.preferred.trim()
      if (body.avoid !== undefined) {
        data.avoid = words(body.avoid)
      }
      if (body.context !== undefined) {
        data.context = body.context?.trim() || null
      }
      if (body.kind !== undefined) data.kind = kindOf(body.kind)
      if (body.english !== undefined) data.english = body.english?.trim() || null
      try {
        const before = await prisma.terminologyPreference.findUnique({
          where: { id: request.params.id },
        })
        // What is left after the change must still hold a word.
        const next = { ...before, ...data }
        if (before && (next.kind === 'AVOID' ? !next.avoid?.length : !next.preferred)) return reply.code(400).send({ error: 'Give the word first.' })
        const updated = await prisma.terminologyPreference.update({
          where: { id: request.params.id },
          data,
        })
        await writeSettingsAudit({
          key: 'terminology',
          action: 'update',
          before: termSnapshot(before as any),
          after: termSnapshot(updated as any),
          metadata: { event: 'term_updated' },
        })
        return { item: updated }
      } catch (err: any) {
        if (err?.code === 'P2025') {
          return reply.code(404).send({ error: 'Not found' })
        }
        throw err
      }
    },
  )

  fastify.delete<{ Params: { id: string } }>(
    '/terminology/:id',
    async (request, reply) => {
      try {
        const before = await prisma.terminologyPreference.findUnique({
          where: { id: request.params.id },
        })
        await prisma.terminologyPreference.delete({
          where: { id: request.params.id },
        })
        if (before) {
          await writeSettingsAudit({
            key: 'terminology',
            action: 'delete',
            before: termSnapshot(before as any),
            after: null,
            metadata: { event: 'term_deleted' },
          })
        }
        return { ok: true }
      } catch (err: any) {
        if (err?.code === 'P2025') {
          return reply.code(404).send({ error: 'Not found' })
        }
        throw err
      }
    },
  )
}

export default terminologyRoutes
