import { describe, expect, it } from 'vitest'
import {
  answerWords, bounceWords, cancelHeldReason, daysWords, eventWords, footerWords, formFromSettings, formProblems, isDirty, isSettingsView,
  lastTestWords, mailWords, maskWebhookUrl, putBody, repeatHint, roleOptions, saveHeldReason, secretWords, sentWords, settingsFromForm, splitWho,
  testHeldReason, timeZoneChoices, webhookListens, whoOptions, whoValue, whoWords,
  type DeliveryView, type SupplyAlertSettings,
} from './supplyAlertsModel'

/** The API's defaults (SUPPLY_ALERT_DEFAULTS, the Owner's picks 2026-12-14). */
const rule = (inApp: boolean, email: boolean, webhook: boolean, where: 'OWN' | 'AMAZON' | 'EITHER', roles: string[]) =>
  ({ inApp, email, webhook, where, roles, userIds: [] as string[] })
const DEFAULTS = (): SupplyAlertSettings => ({
  levels: {
    OUT: rule(true, true, true, 'EITHER', ['OWNER', 'OPS_MANAGER']),
    CRITICAL: rule(true, true, true, 'EITHER', ['OPS_MANAGER']),
    LOW: rule(true, false, true, 'EITHER', ['OPS_MANAGER']),
    BACK_TO_OK: rule(true, false, true, 'EITHER', ['OPS_MANAGER']),
    OVER: rule(false, false, false, 'OWN', ['OWNER']),
  },
  soldWithinDays: 60, brands: [], quietHoursOn: true, quietFrom: '20:00', quietTo: '07:30', outIgnoresQuiet: true,
  timeZone: 'Europe/Rome', digestOn: true, digestAt: '07:30', digestDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
  digestRoles: ['OWNER', 'OPS_MANAGER'], digestUserIds: [], digestEmails: [], webhookId: null, repeat: 'ONCE',
})

const NAMES = { OWNER: 'Owner', ADMIN: 'Admin', OPS_MANAGER: 'Operations Manager', VIEWER: 'Viewer' }

describe('form ↔ settings', () => {
  it('a fresh form is not dirty and sends nothing', () => {
    const s = DEFAULTS()
    const f = formFromSettings(s)
    expect(isDirty(s, f)).toBe(false)
    expect(putBody(s, f)).toEqual({})
  })

  it('the form is a copy: editing it never changes the stored settings', () => {
    const s = DEFAULTS()
    const f = formFromSettings(s)
    f.levels.OUT.roles.push('ADMIN')
    f.digestDays.push('SUN')
    expect(s.levels.OUT.roles).toEqual(['OWNER', 'OPS_MANAGER'])
    expect(s.digestDays).toHaveLength(6)
  })

  it('sends only the changed level, whole, and only the changed fields', () => {
    const s = DEFAULTS()
    const f = formFromSettings(s)
    f.levels.LOW.email = true
    f.quietFrom = '21:00'
    f.soldWithinDays = '30'
    expect(putBody(s, f)).toEqual({
      levels: { LOW: { inApp: true, email: true, webhook: true, where: 'EITHER', roles: ['OPS_MANAGER'], userIds: [] } },
      quietFrom: '21:00',
      soldWithinDays: 30,
    })
  })

  it('a re-ordered list is not a change; a toggled-back switch is not a change', () => {
    const s = DEFAULTS()
    const f = formFromSettings(s)
    f.levels.OUT.roles = ['OPS_MANAGER', 'OWNER']
    f.digestDays = ['SAT', 'MON', 'TUE', 'WED', 'THU', 'FRI']
    f.levels.OVER.inApp = true
    f.levels.OVER.inApp = false
    expect(isDirty(s, f)).toBe(false)
  })

  it('normalises as the server does: trimmed brands, lower-case e-mails, days in week order', () => {
    const f = formFromSettings(DEFAULTS())
    f.brands = [' GALE ', 'GALE', 'XAVIA']
    f.digestEmails = ['Buyer@Example.com']
    f.digestDays = ['SUN', 'MON']
    const n = settingsFromForm(f)
    expect(n.brands).toEqual(['GALE', 'XAVIA'])
    expect(n.digestEmails).toEqual(['buyer@example.com'])
    expect(n.digestDays).toEqual(['MON', 'SUN'])
  })

  it('a webhook picked or cleared is sent as webhookId', () => {
    const s = DEFAULTS()
    const f = formFromSettings(s)
    f.webhookId = 'wh_1'
    expect(putBody(s, f)).toEqual({ webhookId: 'wh_1' })
    const saved = { ...s, webhookId: 'wh_1' }
    const g = formFromSettings(saved)
    g.webhookId = null
    expect(putBody(saved, g)).toEqual({ webhookId: null })
  })

  it('reads a settings view and refuses anything else', () => {
    expect(isSettingsView({ settings: DEFAULTS(), source: 'DEFAULTS' })).toBe(true)
    expect(isSettingsView({ ok: false, error: 'x' })).toBe(false)
    expect(isSettingsView(null)).toBe(false)
  })
})

describe('checks before Save (the server refuses the same)', () => {
  it('the defaults pass', () => {
    expect(formProblems(formFromSettings(DEFAULTS()))).toEqual({})
  })

  it('times are HH:MM; quiet From and To must differ while quiet hours are on', () => {
    const f = formFromSettings(DEFAULTS())
    f.quietFrom = '7:30'
    f.digestAt = '24:00'
    expect(formProblems(f)).toMatchObject({ quietFrom: expect.any(String), digestAt: expect.any(String) })
    const g = formFromSettings(DEFAULTS())
    g.quietTo = '20:00'
    expect(formProblems(g).quietTo).toBe('From and To must differ.')
    g.quietHoursOn = false
    expect(formProblems(g).quietTo).toBeUndefined()
  })

  it('days sold: a whole number 1–365', () => {
    for (const bad of ['', '0', '366', '2.5', 'abc']) {
      const f = formFromSettings(DEFAULTS())
      f.soldWithinDays = bad
      expect(formProblems(f).soldWithinDays).toBeTruthy()
    }
  })

  it('in-app or e-mail needs a role or a person; a webhook-only level needs nobody', () => {
    const f = formFromSettings(DEFAULTS())
    f.levels.CRITICAL.roles = []
    expect(formProblems(f).CRITICAL).toMatch(/Critical: in-app or e-mail needs/)
    f.levels.CRITICAL.inApp = false
    f.levels.CRITICAL.email = false
    expect(formProblems(f).CRITICAL).toBeUndefined()
  })

  it('the digest needs a day and a recipient while it is on; e-mails are checked', () => {
    const f = formFromSettings(DEFAULTS())
    f.digestDays = []
    f.digestRoles = []
    expect(formProblems(f)).toMatchObject({ digestDays: 'Pick at least one day.', digestTo: 'The digest needs at least one recipient.' })
    f.digestEmails = ['not-an-email']
    expect(formProblems(f).digestTo).toMatch(/Not an e-mail address: not-an-email/)
    const g = formFromSettings(DEFAULTS())
    g.digestOn = false
    g.digestDays = []
    g.digestRoles = []
    expect(formProblems(g)).toEqual({})
  })

  it('a time zone is a Region/City the browser knows', () => {
    const f = formFromSettings(DEFAULTS())
    f.timeZone = 'UTC'
    expect(formProblems(f).timeZone).toBeTruthy()
    f.timeZone = 'Mars/Olympus'
    expect(formProblems(f).timeZone).toBeTruthy()
  })
})

describe('held buttons say why', () => {
  it('Save: right to change, then nothing changed, then the first problem', () => {
    expect(saveHeldReason({ canEdit: false, saving: false, dirty: true, problems: {} })).toBe('Only the Owner and admins change these settings.')
    expect(saveHeldReason({ canEdit: true, saving: false, dirty: false, problems: {} })).toBe('Nothing changed yet.')
    expect(saveHeldReason({ canEdit: true, saving: false, dirty: true, problems: { quietTo: 'From and To must differ.' } })).toBe('Fix this first: From and To must differ.')
    expect(saveHeldReason({ canEdit: true, saving: false, dirty: true, problems: {} })).toBeNull()
  })

  it('Cancel is held while nothing changed', () => {
    expect(cancelHeldReason({ saving: false, dirty: false })).toBe('Nothing changed yet.')
    expect(cancelHeldReason({ saving: false, dirty: true })).toBeNull()
  })

  it('Send a test goes to the saved webhook only', () => {
    const base = { canEdit: true, sending: false }
    expect(testHeldReason({ ...base, savedWebhookId: null, formWebhookId: null })).toBe('Pick a webhook and save first.')
    expect(testHeldReason({ ...base, savedWebhookId: 'a', formWebhookId: 'b' })).toBe('Save first: the test goes to the saved webhook.')
    expect(testHeldReason({ ...base, savedWebhookId: 'a', formWebhookId: 'a' })).toBeNull()
  })
})

describe('words', () => {
  it('days as the board writes them', () => {
    expect(daysWords(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'])).toBe('Mon – Sat')
    expect(daysWords(['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'])).toBe('Every day')
    expect(daysWords(['MON', 'WED', 'FRI'])).toBe('Mon, Wed, Fri')
    expect(daysWords(['MON', 'TUE'])).toBe('Mon, Tue')
    expect(daysWords([])).toBe('No days')
  })

  it('who: Buyers first, then Owner, then people', () => {
    expect(whoWords(['OWNER', 'OPS_MANAGER'], [], NAMES)).toBe('Buyers + Owner')
    expect(whoWords(['OWNER'], ['u1', 'u2'], NAMES)).toBe('Owner + 2 people')
    expect(whoWords([], [], NAMES)).toBe('Nobody')
    expect(roleOptions(NAMES, ['CUSTOM_KEY']).map((o) => o.label)).toEqual(['Buyers', 'Owner', 'Admin', 'CUSTOM_KEY', 'Viewer'])
  })

  it('the webhook URL and secret are never shown in full', () => {
    expect(maskWebhookUrl('https://hooks.slack.com/services/T0123ABC/B0456DEF/xyzSecret')).toBe('https://hooks.slack.com/services/T0…/B0…/••••')
    expect(maskWebhookUrl('https://example.com/hook?token=abc')).toBe('https://example.com/••••')
    expect(maskWebhookUrl('https://example.com')).toBe('https://example.com')
    expect(secretWords('whsec_ab')).toBe('whsec_ab••••••••')
  })

  it('a webhook carries the alerts when it listens to Supply status or to everything', () => {
    expect(webhookListens({ events: [] })).toBe(true)
    expect(webhookListens({ events: ['SUPPLY_STATUS'] })).toBe(true)
    expect(webhookListens({ events: ['NEW_ORDER'] })).toBe(false)
  })

  const d = (over: Partial<DeliveryView>): DeliveryView => ({
    id: 'd1', kind: 'LEVEL_CHANGE', channel: 'WEBHOOK', recipient: 'wh', productId: 'p', sku: 'GALE-JKT-BLK-M', fromLevel: 'CRITICAL',
    level: 'OUT', status: 'SENT', attempts: 1, answerStatus: 200, answerMs: 182, error: null, skipReason: null, dayKey: '2026-12-14',
    sentAt: '2026-12-14T09:41:00.000Z', createdAt: '2026-12-14T09:41:00.000Z', ...over,
  })

  it('deliveries: event and answer', () => {
    expect(eventWords(d({}))).toBe('supply.status_changed · Critical → Out')
    expect(eventWords(d({ fromLevel: 'OUT', level: 'BACK_TO_OK' }))).toBe('supply.status_changed · Out → OK')
    expect(eventWords(d({ kind: 'DIGEST', level: null }))).toBe('supply.digest')
    expect(answerWords(d({}))).toEqual({ text: '200 OK · 182 ms', tone: 'success' })
    expect(answerWords(d({ status: 'FAILED', answerStatus: 502, answerMs: null, error: 'Bad gateway' })).text).toBe('Failed · 502 · Bad gateway')
    expect(answerWords(d({ status: 'WAITING', skipReason: 'quiet hours' })).text).toBe('Waits (quiet hours)')
  })

  it('times in the business time zone: today the hour, another day the date too', () => {
    const now = new Date('2026-12-14T15:00:00.000Z')
    expect(sentWords('2026-12-14T09:41:00.000Z', 'Europe/Rome', now)).toBe('10:41')
    expect(sentWords('2026-12-12T09:41:00.000Z', 'Europe/Rome', now)).toBe('12 Dec 10:41')
    expect(lastTestWords(d({ kind: 'TEST', sentAt: '2026-12-14T08:12:00.000Z' }), 'Europe/Rome', now)).toEqual({ text: 'Last test 200 OK · 09:12', tone: 'success' })
    expect(lastTestWords(d({ status: 'FAILED', answerStatus: 502 }), 'Europe/Rome', now)?.tone).toBe('danger')
    expect(lastTestWords(null, 'Europe/Rome', now)).toBeNull()
  })

  it('footer: the business, who changed it last and when', () => {
    const me = { id: 'u1', displayName: 'Awais' }
    expect(footerWords({ business: 'Xavia Racing', source: 'BUSINESS', updatedAt: '2026-12-12T10:00:00.000Z', updatedBy: 'u1', me, timeZone: 'Europe/Rome' }))
      .toBe('For Xavia Racing only · last changed by Awais 12 Dec')
    expect(footerWords({ business: 'Xavia Racing', source: 'BUSINESS', updatedAt: '2026-12-12T10:00:00.000Z', updatedBy: 'u9', me, timeZone: 'Europe/Rome' }))
      .toBe('For Xavia Racing only · last changed by a team member 12 Dec')
    expect(footerWords({ business: 'Xavia Racing', source: 'DEFAULTS', updatedAt: null, updatedBy: null, me, timeZone: 'Europe/Rome' }))
      .toMatch(/not changed yet/)
  })

  it('time zone choices keep the stored one and drop names the server refuses', () => {
    expect(timeZoneChoices('Europe/Rome', ['UTC', 'Europe/Rome'])).toEqual(['Europe/Rome'])
    expect(timeZoneChoices('Asia/Tokyo', null)[0]).toBe('Asia/Tokyo')
  })
})

describe('told again, single people, and mails that came back', () => {
  it('🔴 Repeat is born "once", also for a server that does not send it yet; a pick is one changed field', () => {
    const { repeat: _r, ...old } = DEFAULTS()
    const f = formFromSettings(old as SupplyAlertSettings)
    expect([f.repeat, putBody(old as SupplyAlertSettings, f)]).toEqual(['ONCE', {}])
    f.repeat = 'DAILY_OUT'
    expect(putBody(DEFAULTS(), f)).toEqual({ repeat: 'DAILY_OUT' })
    expect(repeatHint('ONCE', '07:30')).toBe('A SKU that stays Out is only in the digest.')
    expect(repeatHint('WEEKLY', '08:00')).toBe('Also each Monday at 08:00: one message with every SKU that is still Out, Critical or Low.')
  })
  it('🔴 Who: roles and people in one list, and back; a person who left stays visible until somebody takes them out', () => {
    const people = [{ id: 'u1', name: 'Anna' }, { id: 'u2', name: 'Bruno' }]
    const options = whoOptions([{ value: 'OWNER', label: 'Owner' }], people, ['u1', 'gone'])
    expect(options.map((o) => [o.value, o.label])).toEqual([['role:OWNER', 'Owner'], ['user:u1', 'Anna'], ['user:u2', 'Bruno'], ['user:gone', 'Somebody who left the team']])
    expect(splitWho(whoValue(['OWNER'], ['u1']))).toEqual({ roles: ['OWNER'], userIds: ['u1'] })
    expect([whoWords(['OWNER'], ['u1'], NAMES, people), whoWords([], ['u1', 'u2'], NAMES, people), whoWords([], ['gone'], NAMES, people)]).toEqual(['Owner + Anna', '2 people', '1 person'])
  })
  it('🔴 a bounced mail is a mail that did not arrive, and the page says what Nexus can know', () => {
    expect(answerWords({ status: 'BOUNCED', answerStatus: null, answerMs: null, error: null, skipReason: null })).toEqual({ text: 'Bounced: the mail came back', tone: 'danger' })
    expect([mailWords({ kind: 'DIGEST', level: null, sku: null, fromLevel: null }), mailWords({ kind: 'DIGEST', level: 'OUT', sku: null, fromLevel: null }), mailWords({ kind: 'LEVEL_CHANGE', level: 'BACK_TO_OK', sku: 'A', fromLevel: 'OUT' })]).toEqual(['Daily digest', 'Told again', 'A · Out → OK'])
    expect(eventWords({ kind: 'DIGEST', fromLevel: null, level: 'OUT' })).toBe('supply.repeat')
    expect(bounceWords(true)).toContain('email.bounced')
    expect(bounceWords(false)).toContain('cannot tell Nexus')
  })
})
