/**
 * The page Calendar over HTTP (services/advertising/calendar/).
 *
 *   GET /advertising/calendar?from=&to=    AdsCalendar: what comes, what clashes, and what is missing before the next sale days
 *
 * Reads only. No amount of money is in it.
 */
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { adsCalendar } from '../services/advertising/calendar/calendar.js'
import { answer } from './advertising-manager.routes.js'

const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const SPAN = z.object({ from: DAY, to: DAY }).refine((q) => q.from < q.to && Date.parse(q.to) - Date.parse(q.from) <= 400 * 86_400_000, 'at most 400 days')
const advertisingCalendarRoutes: FastifyPluginAsync = async (app) => { app.get('/advertising/calendar', (request, reply) => answer(reply, SPAN, request.query, (q) => adsCalendar(q.from, q.to))) }

export default advertisingCalendarRoutes
