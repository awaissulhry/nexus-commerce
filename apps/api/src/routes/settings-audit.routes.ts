/**
 * Settings rebuild — Phase B.4
 *
 * GET /api/settings/audit
 *   List settings change history. Backed by AuditLog rows where
 *   entityType = 'Settings'. Queryable by key, action, and date range.
 *   Always paginated; default page size 50, max 200.
 *
 * GET /api/settings/audit/keys
 *   Lightweight aggregation — count of audit rows per key for the
 *   last 30 days. Drives the filter-chip count badges on the
 *   /settings/audit page.
 *
 * POST /api/settings/audit/:id/revert
 *   Restore the `before` snapshot from a specific audit row. Only
 *   accepts the `update` action (create/delete reverts would need
 *   per-key resurrection logic that we'd rather encode as Phase I
 *   work). Writes a new audit row of its own so the revert itself
 *   is auditable.
 *
 * MCP full control P3: the two reads live in services/audit/audit-search.service.ts; the
 * revert (a write) stays here.
 *
 * No auth gate yet — single-tenant. When auth lands, wrap with
 * the standard requireAuth() middleware.
 */

import type { FastifyPluginAsync } from 'fastify'
import prisma from '../db.js'
import { writeSettingsAudit, type SettingsAuditKey } from '../utils/settings-audit.js'
import { applySettingsRevert, KNOWN_KEYS, PERSONAL_KEYS } from '../services/settings/settings-revert.service.js'
import { listSettingsAudit, settingsAuditKeyCounts, type SettingsAuditQuery } from '../services/audit/audit-search.service.js'

const settingsAuditRoutes: FastifyPluginAsync = async (fastify) => {
  // ── GET /api/settings/audit ─────────────────────────────────────
  fastify.get<{
    Querystring: SettingsAuditQuery
  }>('/settings/audit', async (request, reply) => {
    try {
      return await listSettingsAudit(request.query)
    } catch (err: any) {
      fastify.log.error({ err }, '[settings/audit GET] failed')
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // ── GET /api/settings/audit/keys ────────────────────────────────
  // 30-day rollup. Cheap groupBy; one query, no joins.
  fastify.get('/settings/audit/keys', async (_request, reply) => {
    try {
      return await settingsAuditKeyCounts()
    } catch (err: any) {
      fastify.log.error({ err }, '[settings/audit/keys] failed')
      return reply.code(500).send({ error: err?.message ?? String(err) })
    }
  })

  // ── POST /api/settings/audit/:id/revert ─────────────────────────
  fastify.post<{ Params: { id: string } }>(
    '/settings/audit/:id/revert',
    async (request, reply) => {
      try {
        const row = await prisma.auditLog.findUnique({
          where: { id: request.params.id },
        })
        if (!row || row.entityType !== 'Settings') {
          return reply.code(404).send({ error: 'Audit row not found' })
        }
        if (row.action !== 'update') {
          return reply.code(400).send({
            error:
              'Only `update` rows can be reverted. Reverting `create` (delete the row) or `delete` (recreate the row) is not supported.',
          })
        }
        const key = row.entityId as SettingsAuditKey
        if (process.env.NEXUS_WORKSPACES_ENABLED === '1' && PERSONAL_KEYS.includes(key) && row.userId !== request.authUser?.id) {
          return reply.code(403).send({ error: 'Personal settings can only be restored by their owner.' })
        }
        if (!KNOWN_KEYS.includes(key)) {
          return reply.code(400).send({ error: `Unknown settings key: ${key}` })
        }
        const before = row.before as Record<string, unknown> | null
        if (!before || Object.keys(before).length === 0) {
          return reply.code(400).send({
            error: 'Audit row has no `before` snapshot to restore from.',
          })
        }

        const applied = await applySettingsRevert(key, before)
        if (!applied.ok) {
          return reply.code(applied.code ?? 500).send({ error: applied.error })
        }

        // The revert itself is auditable — log it so the trail
        // shows "reverted from <auditId>".
        await writeSettingsAudit({
          key,
          action: 'update',
          before: applied.before ?? null,
          after: applied.after ?? null,
          metadata: { event: 'reverted', fromAuditId: row.id },
        })

        return {
          ok: true,
          key,
          fieldsRestored: Object.keys(before).length,
        }
      } catch (err: any) {
        fastify.log.error({ err }, '[settings/audit/revert] failed')
        return reply.code(500).send({ error: err?.message ?? String(err) })
      }
    },
  )
}

export default settingsAuditRoutes
