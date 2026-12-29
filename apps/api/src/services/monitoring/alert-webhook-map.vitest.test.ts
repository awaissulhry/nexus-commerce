/**
 * FBA v3 FB-7 — monitoring/alert.service.ts's bridge to Settings › Webhooks (research D-coordination row 33): LOW_STOCK
 * was an event-type a subscriber could tick that nothing ever sent, because only SYNC_FAILURE was mapped. Now an alert
 * of type LOW_STOCK reaches the LOW_STOCK subscribers and SUPPLY_STATUS the SUPPLY_STATUS ones; SYNC_FAILURE (and
 * CONNECTION_HEALTH, which rides on it) is unchanged; an internal type still goes to no webhook.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ emit: vi.fn(async () => ({ matched: 1, delivered: 1, failed: 0, skipped: 0 })) }))
vi.mock('../webhook-dispatch.service.js', () => ({ emitWebhookEvent: h.emit }))
vi.mock('../email/transport.js', async (original) => ({ ...(await original<object>()), sendEmail: vi.fn(async () => ({ ok: true, provider: 'mock', dryRun: true })) }))
vi.mock('@nexus/database', () => { const prisma = { auditLog: { create: vi.fn(async () => ({})) } }; return { prisma, default: prisma } })

import { ALERT_TYPE_TO_WEBHOOK_EVENT, AlertService, AlertType } from './alert.service.js'

beforeEach(() => { h.emit.mockClear() })

describe('alert type → webhook event', () => {
  it('LOW_STOCK and SUPPLY_STATUS are delivered to their subscribers', async () => {
    const svc = new AlertService()
    expect(await svc.createAlert(AlertType.LOW_STOCK, 'GALE-JKT-BLK-M is low', 'Cover 4 d', 1, ['p1'])).not.toBeNull()
    expect(await svc.createAlert(AlertType.SUPPLY_STATUS, 'GALE-JKT-BLK-M is out', 'Critical → Out', 1, ['p1'])).not.toBeNull()
    expect(h.emit.mock.calls.map((c) => (c as unknown as [{ event: string }])[0].event)).toEqual(['LOW_STOCK', 'SUPPLY_STATUS'])
    expect((h.emit.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0].data).toMatchObject({ alertType: 'LOW_STOCK', title: 'GALE-JKT-BLK-M is low', affectedIds: ['p1'] })
  })

  it('SYNC_FAILURE is unchanged (and CONNECTION_HEALTH still rides on it); an internal type goes to no webhook', async () => {
    const svc = new AlertService()
    await svc.createAlert(AlertType.SYNC_FAILURE, 'Amazon sync failed', 'x', 1)
    await svc.createAlert(AlertType.CONNECTION_HEALTH, 'Reconnect eBay', 'x', 1)
    await svc.createAlert(AlertType.ORPHANED_VARIANTS, 'Orphans', 'x', 3)
    expect(h.emit.mock.calls.map((c) => (c as unknown as [{ event: string }])[0].event)).toEqual(['SYNC_FAILURE', 'SYNC_FAILURE'])
    expect(ALERT_TYPE_TO_WEBHOOK_EVENT).toEqual({
      SYNC_FAILURE: 'SYNC_FAILURE', CONNECTION_HEALTH: 'SYNC_FAILURE', LOW_STOCK: 'LOW_STOCK', SUPPLY_STATUS: 'SUPPLY_STATUS',
    })
  })
})
