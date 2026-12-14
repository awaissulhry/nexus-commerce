/**
 * FBA v3 FB-6 — the supply alert settings' rules without a database: the Owner's defaults, what a PUT may change and
 * what it refuses (quiet hours, digest time and days, channels per level, people, webhook), snooze choices and when a
 * snooze holds, which level change is which alert, and the dedupe keys. The database side (the row, RLS, the unique
 * key) is in supply-alerts-postgres.vitest.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  setting: null as Record<string, unknown> | null,
  webhook: null as Record<string, unknown> | null,
}))
vi.mock('../../db.js', () => ({
  default: {
    supplyAlertSetting: { findFirst: vi.fn(async () => h.setting) },
    notificationWebhook: { findFirst: vi.fn(async () => h.webhook) },
  },
}))
vi.mock('./supply-change.service.js', () => ({ readLastSupplyStatuses: vi.fn(async () => new Map()) }))
vi.mock('../audit-log.service.js', () => ({ auditLogService: { write: vi.fn(async () => undefined) } }))

import {
  SUPPLY_ALERT_DEFAULTS,
  SupplyAlertError,
  alertLevelFor,
  applySettingsInput,
  deliveryDedupeKey,
  readSupplyAlertSettings,
  snoozeFor,
  snoozeHolds,
  type SupplyAlertSettings,
} from './supply-alert-settings.service.js'

const team = { userIds: new Set(['u-owner', 'u-buyer']), roleKeys: new Set(['OWNER', 'ADMIN', 'OPS_MANAGER', 'FULFILLMENT', 'FINANCE', 'VIEWER', 'buyers']) }
const noWebhookProblem = async () => null
const current = (): SupplyAlertSettings => structuredClone(SUPPLY_ALERT_DEFAULTS) as SupplyAlertSettings
const apply = (body: unknown, webhookOk = noWebhookProblem) => applySettingsInput(body, current(), team, webhookOk)
const refusedWith = async (body: unknown, words: string | RegExp) => {
  const err = await apply(body).then(() => null, (e: unknown) => e)
  expect(err).toBeInstanceOf(SupplyAlertError)
  expect((err as SupplyAlertError).status).toBe(400)
  expect((err as Error).message).toMatch(words)
}

beforeEach(() => { h.setting = null; h.webhook = null })

describe('defaults (no row = the Owner\'s picks)', () => {
  it('Out + Critical → in-app, e-mail, webhook; Low + Back to OK → in-app + webhook; Over off', async () => {
    const view = await readSupplyAlertSettings()
    expect(view.source).toBe('DEFAULTS')
    const { levels } = view.settings
    expect(levels.OUT).toMatchObject({ inApp: true, email: true, webhook: true, where: 'EITHER', roles: ['OWNER', 'OPS_MANAGER'] })
    expect(levels.CRITICAL).toMatchObject({ inApp: true, email: true, webhook: true })
    expect(levels.LOW).toMatchObject({ inApp: true, email: false, webhook: true })
    expect(levels.BACK_TO_OK).toMatchObject({ inApp: true, email: false, webhook: true })
    expect(levels.OVER).toMatchObject({ inApp: false, email: false, webhook: false, where: 'OWN' })
  })

  it('quiet hours 20:00–07:30 with Out coming through; digest 07:30 Mon–Sat, Europe/Rome; sold in 60 d; first seed not run', async () => {
    const view = await readSupplyAlertSettings()
    expect(view.settings).toMatchObject({
      quietHoursOn: true, quietFrom: '20:00', quietTo: '07:30', outIgnoresQuiet: true, timeZone: 'Europe/Rome',
      digestOn: true, digestAt: '07:30', digestDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'], soldWithinDays: 60,
      webhookId: null,
    })
    expect(view.seededAt).toBeNull()
    expect(view.phonePush).toBe(false)
    expect(view.webhook).toBeNull()
  })

  it('a saved row with a level missing reads that level as its default; the webhook answers no secret', async () => {
    h.setting = {
      ...SUPPLY_ALERT_DEFAULTS, id: 's1', levels: { LOW: { email: true } }, webhookId: 'wh1', seededAt: null, updatedBy: 'u-owner',
      updatedAt: new Date('2026-12-14T09:00:00Z'),
    }
    h.webhook = { id: 'wh1', label: 'Slack', url: 'https://hooks.slack.com/x', secretPrefix: 'abcd1234', isActive: true, lastFiredAt: null, lastStatus: 200 }
    const view = await readSupplyAlertSettings()
    expect(view.source).toBe('BUSINESS')
    expect(view.settings.levels.LOW).toMatchObject({ inApp: true, email: true, webhook: true })
    expect(view.settings.levels.OUT).toEqual(SUPPLY_ALERT_DEFAULTS.levels.OUT)
    expect(view.webhook).toMatchObject({ id: 'wh1', secretPrefix: 'abcd1234' })
    expect(JSON.stringify(view)).not.toContain('secretHash')
  })
})

describe('PUT validation', () => {
  it('changes only the fields sent', async () => {
    const next = await apply({ levels: { LOW: { email: true } }, digestAt: '08:15' })
    expect(next.levels.LOW.email).toBe(true)
    expect(next.levels.LOW.webhook).toBe(true)
    expect(next.digestAt).toBe('08:15')
    expect(next.quietFrom).toBe('20:00')
    expect(next.levels.OUT).toEqual(SUPPLY_ALERT_DEFAULTS.levels.OUT)
  })

  it('quiet hours: HH:MM only, From ≠ To while on; a window across midnight is fine', async () => {
    await refusedWith({ quietFrom: '25:00' }, /quietFrom/)
    await refusedWith({ quietTo: '7:30' }, /quietTo/)
    await refusedWith({ quietFrom: '07:30' }, /must differ/)
    expect((await apply({ quietFrom: '22:00', quietTo: '06:00' })).quietFrom).toBe('22:00')
    expect((await apply({ quietHoursOn: false, quietFrom: '07:30' })).quietHoursOn).toBe(false)
    await refusedWith({ quietHoursOn: 'yes' }, /true or false/)
  })

  it('digest: HH:MM, known days in week order, at least one day and one recipient while on', async () => {
    await refusedWith({ digestAt: '7.30' }, /digestAt/)
    await refusedWith({ digestDays: ['MON', 'FUN'] }, /digestDays/)
    await refusedWith({ digestDays: [] }, /at least one day/)
    expect((await apply({ digestDays: ['SAT', 'MON'] })).digestDays).toEqual(['MON', 'SAT'])
    await refusedWith({ digestRoles: [], digestUserIds: [], digestEmails: [] }, /at least one recipient/)
    expect((await apply({ digestOn: false, digestDays: [] })).digestOn).toBe(false)
    await refusedWith({ digestEmails: ['not-an-address'] }, /not an e-mail/)
    expect((await apply({ digestEmails: ['Buyer@Example.com', 'buyer@example.com'] })).digestEmails).toEqual(['buyer@example.com'])
  })

  it('channels per level: booleans, a known where, known roles and members; in-app / e-mail need someone', async () => {
    await refusedWith({ levels: { GONE: { inApp: true } } }, /unknown level GONE/)
    await refusedWith({ levels: { LOW: { sms: true } } }, /unknown field sms/)
    await refusedWith({ levels: { LOW: { email: 'yes' } } }, /levels.LOW.email/)
    await refusedWith({ levels: { LOW: { where: 'EBAY' } } }, /OWN, AMAZON, EITHER/)
    await refusedWith({ levels: { LOW: { roles: ['PIRATE'] } } }, /unknown role PIRATE/)
    await refusedWith({ levels: { LOW: { userIds: ['u-stranger'] } } }, /not a member/)
    await refusedWith({ levels: { CRITICAL: { roles: [], userIds: [] } } }, /needs at least one role or person/)
    const next = await apply({ levels: { OVER: { inApp: true, roles: ['buyers'], userIds: ['u-buyer'] } } })
    expect(next.levels.OVER).toMatchObject({ inApp: true, roles: ['buyers'], userIds: ['u-buyer'] })
    // A level that sends nowhere but the webhook needs nobody.
    expect((await apply({ levels: { LOW: { inApp: false, roles: [] } } })).levels.LOW.roles).toEqual([])
  })

  it('other fields: sold-in days 1–365, a real time zone, no unknown setting, a webhook that listens to SUPPLY_STATUS', async () => {
    await refusedWith({ soldWithinDays: 0 }, /1–365/)
    await refusedWith({ soldWithinDays: 2.5 }, /1–365/)
    await refusedWith({ timeZone: 'Mars/Olympus' }, /time zone/)
    expect((await apply({ timeZone: 'Europe/Berlin' })).timeZone).toBe('Europe/Berlin')
    await refusedWith({ phonePush: true }, /Unknown setting: phonePush/)
    await refusedWith(null, /Send the settings/)
    const err = await apply({ webhookId: 'wh9' }, async () => 'This webhook does not listen to Supply status.').catch((e) => e)
    expect(err).toBeInstanceOf(SupplyAlertError)
    expect((await apply({ webhookId: 'wh1' })).webhookId).toBe('wh1')
    expect((await apply({ webhookId: null })).webhookId).toBeNull()
  })
})

describe('snooze', () => {
  const now = new Date('2026-12-14T10:44:00Z')

  it('the X17 choices: 1 day, 3 days, until it changes, mute; anything else is refused', () => {
    expect(snoozeFor('1d', now)).toEqual({ mode: 'UNTIL', until: new Date('2026-12-15T10:44:00Z') })
    expect(snoozeFor('3d', now)).toEqual({ mode: 'UNTIL', until: new Date('2026-12-17T10:44:00Z') })
    expect(snoozeFor('level-change', now)).toEqual({ mode: 'LEVEL_CHANGE', until: null })
    expect(snoozeFor('mute', now)).toEqual({ mode: 'MUTE', until: null })
    expect(() => snoozeFor('forever', now)).toThrow(SupplyAlertError)
  })

  it('holds until its time; until the level changes; Out breaks a snooze but not a mute', () => {
    const until = { mode: 'UNTIL', until: new Date('2026-12-15T10:44:00Z'), levelAtSnooze: 'LOW' }
    expect(snoozeHolds(until, 'CRITICAL', now)).toBe(true)
    expect(snoozeHolds(until, 'CRITICAL', new Date('2026-12-15T10:45:00Z'))).toBe(false)
    expect(snoozeHolds(until, 'OUT', now)).toBe(false)
    const change = { mode: 'LEVEL_CHANGE', until: null, levelAtSnooze: 'LOW' }
    expect(snoozeHolds(change, 'LOW', now)).toBe(true)
    expect(snoozeHolds(change, 'CRITICAL', now)).toBe(false)
    expect(snoozeHolds({ mode: 'MUTE', until: null, levelAtSnooze: null }, 'OUT', now)).toBe(true)
  })
})

describe('alerts and dedupe keys', () => {
  it('OK after Out or Critical is Back to OK; OK after Low says nothing; the same level says nothing', () => {
    expect(alertLevelFor('OUT', 'OK')).toBe('BACK_TO_OK')
    expect(alertLevelFor('CRITICAL', 'OK')).toBe('BACK_TO_OK')
    expect(alertLevelFor('LOW', 'OK')).toBeNull()
    expect(alertLevelFor('LOW', 'LOW')).toBeNull()
    expect(alertLevelFor('CRITICAL', 'OUT')).toBe('OUT')
    expect(alertLevelFor(null, 'LOW')).toBe('LOW')
  })

  it('one key per (product, level, change event); a digest per day; a test per press', () => {
    expect(deliveryDedupeKey({ kind: 'LEVEL_CHANGE', productId: 'p1', level: 'OUT', eventId: 'ev1', dayKey: '2026-12-14' })).toBe('level:p1:OUT:ev1')
    expect(deliveryDedupeKey({ kind: 'LEVEL_CHANGE', productId: 'p1', level: 'OUT', dayKey: '2026-12-14' })).toBe('level:p1:OUT:2026-12-14')
    expect(deliveryDedupeKey({ kind: 'DIGEST', dayKey: '2026-12-14' })).toBe('digest:2026-12-14')
    expect(deliveryDedupeKey({ kind: 'TEST', dayKey: '2026-12-14', pressId: 'k1' })).toBe('test:k1')
    expect(() => deliveryDedupeKey({ kind: 'LEVEL_CHANGE', dayKey: '2026-12-14' })).toThrow()
  })
})
