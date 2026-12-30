import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * Send-time optimization windows (STO.2) — CRUD for ReviewSendWindow.
 *
 * - GET  /api/review-send-windows[?marketplace=IT]  → list (global + overrides)
 * - PUT  /api/review-send-windows                   → upsert a marketplace's 7 rows
 * - POST /api/review-send-windows/seed[?reset=1]    → (re)seed the global default
 * - GET  /api/review-send-windows/conversion[?marketplace=IT&windowDays=90] → review rate by send weekday×hour
 *
 * marketplace '*' = global default pattern; a code (IT/DE/…) overrides it for
 * that market. The resolver (STO.3) reads these to pin each request's send hour.
 */

import type { FastifyInstance } from 'fastify'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { marketKey, readSendHours, saveSendHours, type DayHour } from '../services/reviews/review-rules.service.js'
import { computeSendHourConversion } from '../services/reviews/review-sendhour-analytics.service.js'

const GLOBAL_SEED = [
  { dayOfWeek: 0, hourLocal: 11, dayRank: 2 }, // Sun
  { dayOfWeek: 1, hourLocal: 19, dayRank: 6 }, // Mon
  { dayOfWeek: 2, hourLocal: 19, dayRank: 1 }, // Tue
  { dayOfWeek: 3, hourLocal: 19, dayRank: 1 }, // Wed
  { dayOfWeek: 4, hourLocal: 19, dayRank: 3 }, // Thu
  { dayOfWeek: 5, hourLocal: 18, dayRank: 7 }, // Fri
  { dayOfWeek: 6, hourLocal: 11, dayRank: 2 }, // Sat
]

export default async function reviewSendWindowsRoutes(app: FastifyInstance) {
  // list — global + any per-market overrides (optionally filtered)
  app.get('/review-send-windows', async (req, reply) => {
    return reply.send({ windows: await readSendHours((req.query as any)?.marketplace) })
  })

  // upsert a marketplace's rows (the grid saves all 7 days for one market at once)
  app.put('/review-send-windows', async (req, reply) => {
    const body = (req.body || {}) as { marketplace?: string; windows?: DayHour[] }
    try {
      return reply.send({ ok: true, ...(await saveSendHours(body.marketplace, Array.isArray(body.windows) ? body.windows : [])) })
    } catch (err: any) {
      logger.error('review-send-windows PUT failed', { error: err?.message })
      return reply.status(500).send({ error: err?.message ?? 'failed' })
    }
  })

  // STO.5 — descriptive conversion by send weekday×hour (read-only; not auto-applied)
  // PR C (B11) — `?marketplace=IT` reads one market's requests ('*' or none = every market).
  app.get('/review-send-windows/conversion', async (req, reply) => {
    const windowDays = Number((req.query as any)?.windowDays) || 90
    const marketplace = marketKey((req.query as any)?.marketplace)
    try {
      return reply.send(await computeSendHourConversion({ windowDays, marketplace: marketplace === '*' ? null : marketplace }))
    } catch (err: any) {
      logger.error('review-send-windows conversion failed', { error: err?.message })
      return reply.status(500).send({ error: err?.message ?? 'failed' })
    }
  })

  // (re)seed the global default pattern
  app.post('/review-send-windows/seed', async (req, reply) => {
    const reset = (req.query as any)?.reset === '1'
    if (reset) await prisma.reviewSendWindow.deleteMany({ where: { marketplace: '*' } })
    for (const s of GLOBAL_SEED) {
      await prisma.reviewSendWindow.upsert({
        where: { marketplace_dayOfWeek: workspaceKey({ marketplace: '*', dayOfWeek: s.dayOfWeek }) },
        update: reset ? { hourLocal: s.hourLocal, dayRank: s.dayRank, isActive: true } : {},
        create: { marketplace: '*', dayOfWeek: s.dayOfWeek, hourLocal: s.hourLocal, dayRank: s.dayRank },
      })
    }
    const rows = await prisma.reviewSendWindow.findMany({
      where: { marketplace: '*' },
      orderBy: { dayOfWeek: 'asc' },
    })
    return reply.send({ ok: true, windows: rows })
  })
}
