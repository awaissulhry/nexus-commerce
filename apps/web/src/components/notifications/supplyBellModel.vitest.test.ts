import { describe, expect, it } from 'vitest'
import {
  BELL_READ_PATH, bellItems, bellLabel, bellSettingsOf, chipCounts, dayGroups, entryTime, nothingNewWords, quietHoursUntil, readFailedWords,
  rowsForChip, snoozeBody, snoozeWords, snoozedToastWords, snoozesByProduct, splitSupplyBody,
  supplyEntryOf, bellUnreadCount, isOpenChannelAlert, untilWords, waitsForYou, type BellAlertSettings, type NotificationRow,
} from './supplyBellModel'

const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi)
const NOW = at(2026, 12, 15, 11, 0)

function row(p: Partial<NotificationRow> & { id: string }): NotificationRow {
  return {
    type: 'info', severity: 'info', title: 't', body: null, entityType: null, entityId: null, meta: null, href: null,
    readAt: null, createdAt: at(2026, 12, 15, 10, 0).toISOString(), ...p,
  }
}

// As FB-7 writes it (supply-alert-sender.service.ts, in-app channel).
const supply = (id: string, p: Partial<NotificationRow> = {}, meta: Record<string, unknown> = {}) => row({
  id, type: 'supply-level', severity: 'danger', title: 'GALE jacket black M is out',
  body: 'Own 0 sellable · Amazon 4 d (Critical). Next: Wait · 60 land Fri 18 Dec',
  entityType: 'Product', entityId: 'p1', href: '/fulfillment/inbound?sku=GALE-JKT-BLK-M',
  meta: { sku: 'GALE-JKT-BLK-M', productId: 'p1', from: 'CRITICAL', to: 'OUT', level: 'OUT', nextPage: 'inbound', nextWords: 'Wait · 60 land Fri 18 Dec', ...meta },
  ...p,
})

describe('supply entries (X14)', () => {
  it('maps a supply-level notice: old → new, SKU, facts, next step, the page that acts, ONE link', () => {
    expect(supplyEntryOf(supply('n1'))).toEqual({
      id: 'n1', unread: true, from: 'CRITICAL', to: 'OUT', sku: 'GALE-JKT-BLK-M', productId: 'p1',
      at: at(2026, 12, 15, 10, 0).toISOString(), title: 'GALE jacket black M is out',
      facts: 'Own 0 sellable · Amazon 4 d (Critical)', next: 'Wait · 60 land Fri 18 Dec', page: 'inbound',
      href: '/fulfillment/inbound?sku=GALE-JKT-BLK-M',
    })
  })

  it('a first level has no "from"; Back to OK carries to = OK', () => {
    const e = supplyEntryOf(supply('n2', {}, { from: null, to: 'OK', level: 'BACK_TO_OK' }))
    expect(e?.from).toBeNull()
    expect(e?.to).toBe('OK')
  })

  it('other notices and a supply notice without a level are not supply entries', () => {
    expect(supplyEntryOf(row({ id: 'x', type: 'supply-alert-webhook-failed' }))).toBeNull()
    expect(supplyEntryOf(supply('y', {}, { to: 'NOPE' }))).toBeNull()
  })

  it('reads the next step from the body when meta has no words', () => {
    expect(supplyEntryOf(supply('z', {}, { nextWords: undefined }))?.next).toBe('Wait · 60 land Fri 18 Dec')
  })

  it('splits the body into facts and next', () => {
    expect(splitSupplyBody('Next: Draft PO · 120')).toEqual({ facts: null, next: 'Draft PO · 120' })
    expect(splitSupplyBody('Own 5 d · Amazon 7 d (Low). Next: Draft PO')).toEqual({ facts: 'Own 5 d · Amazon 7 d (Low)', next: 'Draft PO' })
    expect(splitSupplyBody('Just words')).toEqual({ facts: 'Just words', next: null })
    expect(splitSupplyBody(null)).toEqual({ facts: null, next: null })
  })

  it('lists supply entries newest first', () => {
    const rows = [supply('old', { createdAt: at(2026, 12, 14, 9, 0).toISOString() }), supply('new', { createdAt: at(2026, 12, 15, 9, 0).toISOString() })]
    expect(bellItems(rows).map((i) => i.entry?.id)).toEqual(['new', 'old'])
  })
})

describe('chips and the bell count', () => {
  const rows = [
    supply('s1'),
    supply('s2', { readAt: at(2026, 12, 15, 10, 30).toISOString() }),
    row({ id: 'w', type: 'supply-alert-webhook-failed', severity: 'danger' }),
    row({ id: 'o', readAt: at(2026, 12, 15, 9, 0).toISOString() }),
  ]

  it('Supply = level changes only; the webhook failure is under Everything; Unread = every unread notice', () => {
    expect(rowsForChip(rows, 'supply').map((r) => r.id)).toEqual(['s1', 's2'])
    expect(rowsForChip(rows, 'everything').map((r) => r.id)).toEqual(['s1', 's2', 'w', 'o'])
    expect(rowsForChip(rows, 'unread').map((r) => r.id)).toEqual(['s1', 'w'])
  })

  it('the bell does not count other notices', () => {
    expect(bellUnreadCount(rows)).toBe(1)
  })

  it('🔴 a red channel alert that stands open counts and needs somebody; a read one, a yellow one and an ads one do not', () => {
    const ended = row({ id: 'c', type: 'channel-sign-in-ended', severity: 'danger' })
    expect(bellUnreadCount([...rows, ended])).toBe(2)
    const others = [
      row({ id: 'c1', type: 'channel-sign-in-ended', severity: 'danger', readAt: at(2026, 12, 15, 10, 30).toISOString() }),
      row({ id: 'c2', type: 'channel-dead-letters', severity: 'warn' }),
      row({ id: 'c3', type: 'google-ads-disapproved', severity: 'danger' }),
    ]
    expect(bellUnreadCount([...rows, ...others])).toBe(1)
    expect([ended, ...others].filter(isOpenChannelAlert).map((r) => r.id)).toEqual(['c'])
  })

  it('🔴 a question that waits for a yes or no counts and stands in the first view, read or not; an answered or an old one does not', () => {
    const hours = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString()
    const read = row({ id: 'q', type: 'right.asked', createdAt: hours(1), readAt: hours(0) })
    expect(bellUnreadCount([read])).toBe(1)
    expect([read, row({ id: 'done', type: 'right.asked.done', createdAt: hours(1) }), row({ id: 'old', type: 'right.asked', createdAt: hours(8 * 24) })].filter(waitsForYou).map((r) => r.id)).toEqual(['q'])
  })

  it('🔴 "Ask an admin" of a what-if rings: it counts until it is read and stands under Supply', () => {
    const asked = row({ id: 'ask', type: 'scenario-asked', href: '/fulfillment/replenishment/plan?scenario=s1' })
    expect([bellUnreadCount([asked]), bellUnreadCount([{ ...asked, readAt: asked.createdAt }]), bellItems([asked]).map((i) => [i.row.id, i.entry])]).toEqual([1, 0, [['ask', null]]])
  })

  it('chip numbers: Unread is the API count (never less than the unread rows read)', () => {
    expect(chipCounts(rows, 7)).toEqual({ supply: 2, everything: 4, unread: 7 })
    expect(chipCounts(rows, 0).unread).toBe(2)
  })

  it('reads 100 notices', () => {
    expect(BELL_READ_PATH).toBe('/api/notifications?limit=100')
  })
})

// As easy send slice 7 writes it (apps/api fba-inbound/plan-notify.ts).
const send = (id: string, p: Partial<NotificationRow> = {}) => row({
  id, type: 'fba-send', title: 'Amazon\'s price is ready', body: '36 units to Amazon IT. Nothing is booked yet: choose a price.',
  entityType: 'FbaInboundPlanV2', entityId: 'plan1', href: '/fulfillment/outbound/fba?view=shipments&plan=plan1',
  meta: { planId: 'plan1', status: 'WAITING_FOR_CHOICE' }, ...p,
})

describe('a send to Amazon that needs its person (easy send slice 7)', () => {
  const rows = [
    supply('s1', { createdAt: at(2026, 12, 15, 9, 0).toISOString() }),
    send('f1', { createdAt: at(2026, 12, 15, 10, 0).toISOString() }),
    send('f0', { createdAt: at(2026, 12, 14, 10, 0).toISOString(), readAt: at(2026, 12, 14, 11, 0).toISOString() }),
    row({ id: 'w', type: 'supply-alert-webhook-failed', severity: 'danger' }),
  ]

  it('is counted on the bell and shown when it opens, without another press', () => {
    expect(bellUnreadCount(rows)).toBe(2)
    expect(rowsForChip(rows, 'supply').map((r) => r.id)).toEqual(['s1', 'f1', 'f0'])
    expect(chipCounts(rows, 3)).toEqual({ supply: 3, everything: 4, unread: 3 })
  })

  it('stands between the level changes by time; it is no level change itself', () => {
    expect(bellItems(rowsForChip(rows, 'supply')).map((i) => [i.row.id, i.entry?.to ?? null])).toEqual([['f1', null], ['s1', 'OUT'], ['f0', null]])
  })

  it('the bell says how many are unread, not that they are all SKUs', () => {
    expect(bellLabel(2)).toBe('Notifications, 2 unread')
    expect(bellLabel(0)).toBe('Notifications')
  })
})

describe('time and days', () => {
  it('today the time, this week the weekday, before the date', () => {
    expect(entryTime(at(2026, 12, 15, 10, 41).toISOString(), NOW)).toBe('10:41')
    expect(entryTime(at(2026, 12, 13, 16, 20).toISOString(), NOW)).toBe('Sun 16:20')
    expect(entryTime(at(2026, 12, 2, 8, 0).toISOString(), NOW)).toBe('2 Dec')
  })

  it('groups Today / Yesterday / a dated day in the order given', () => {
    const items = [
      { at: at(2026, 12, 15, 10, 0).toISOString() }, { at: at(2026, 12, 15, 8, 0).toISOString() },
      { at: at(2026, 12, 14, 16, 0).toISOString() }, { at: at(2026, 12, 10, 16, 0).toISOString() },
    ]
    expect(dayGroups(items, NOW).map((g) => [g.label, g.items.length])).toEqual([['Today', 2], ['Yesterday', 1], ['Thu 10 Dec', 1]])
  })
})

describe('states (X17)', () => {
  it('a failed read is not empty: the status, the time, the badges\' last time', () => {
    expect(readFailedWords({ status: 503, at: at(2026, 12, 15, 10, 42) }, at(2026, 12, 15, 9, 12)))
      .toBe('Nexus answered 503 at 10:42. Page badges still show the last counts (09:12).')
    expect(readFailedWords({ status: null, at: at(2026, 12, 15, 10, 42) }, null)).toBe('Nexus did not answer at 10:42.')
    expect(readFailedWords({ status: 401, at: NOW }, null)).toBe('Sign in to see your notifications.')
  })

  it('nothing new names the digest only when it is on', () => {
    expect(nothingNewWords('07:30')).toBe('No SKU changed level since you last looked. The daily digest goes at 07:30.')
    expect(nothingNewWords(null)).toBe('No SKU changed level since you last looked.')
  })

  const quiet: BellAlertSettings = {
    quietHoursOn: true, quietFrom: '20:00', quietTo: '07:30', outIgnoresQuiet: true, timeZone: 'UTC', digestOn: true, digestAt: '07:30',
  }
  it('quiet hours show only while on, in the business\'s time zone, across midnight', () => {
    expect(quietHoursUntil(quiet, new Date('2026-12-15T22:00:00Z'))).toBe('07:30')
    expect(quietHoursUntil(quiet, new Date('2026-12-15T06:00:00Z'))).toBe('07:30')
    expect(quietHoursUntil(quiet, new Date('2026-12-15T12:00:00Z'))).toBeNull()
    expect(quietHoursUntil({ ...quiet, quietHoursOn: false }, new Date('2026-12-15T22:00:00Z'))).toBeNull()
    expect(quietHoursUntil(null, NOW)).toBeNull()
    // 22:00 UTC is 23:00 in Rome (winter): still quiet; 07:00 UTC is 08:00 in Rome: over.
    expect(quietHoursUntil({ ...quiet, timeZone: 'Europe/Rome' }, new Date('2026-12-15T07:00:00Z'))).toBeNull()
  })

  it('reads the settings answer, or nothing (a Buyer gets 403: no banner)', () => {
    expect(bellSettingsOf({ settings: { ...quiet, extra: 1 } })).toEqual(quiet)
    expect(bellSettingsOf(null)).toBeNull()
    expect(bellSettingsOf({ ok: false, code: 'FORBIDDEN' })).toBeNull()
  })
})

describe('snoozes (per person, per SKU)', () => {
  const answer = {
    snoozes: [
      { productId: 'p1', sku: 'A', mode: 'UNTIL', until: at(2026, 12, 16, 10, 44).toISOString(), levelAtSnooze: 'LOW', createdAt: '' },
      { productId: 'p2', sku: 'B', mode: 'UNTIL', until: at(2026, 12, 15, 9, 0).toISOString(), levelAtSnooze: null, createdAt: '' },
      { productId: 'p3', sku: 'C', mode: 'MUTE', until: null, levelAtSnooze: null, createdAt: '' },
    ],
  }
  it('keeps the snoozes in force', () => {
    expect([...snoozesByProduct(answer, NOW).keys()]).toEqual(['p1', 'p3'])
    expect(snoozesByProduct(null, NOW).size).toBe(0)
  })

  it('says what a snooze holds', () => {
    const m = snoozesByProduct(answer, NOW)
    expect(snoozeWords(m.get('p1')!, NOW)).toBe('Snoozed until Wed 10:44')
    expect(snoozeWords(m.get('p3')!, NOW)).toBe('Muted for you')
    expect(untilWords(at(2026, 12, 15, 18, 5).toISOString(), NOW)).toBe('18:05')
  })

  it('the toast says only for you, and that Out still comes through a snooze', () => {
    expect(snoozedToastWords('1d', 'GALE-JKT-BLK-L', at(2026, 12, 16, 10, 44).toISOString(), NOW))
      .toBe('GALE-JKT-BLK-L snoozed until Wed 10:44 · only for you. Out still comes through.')
    expect(snoozedToastWords('mute', 'X', null, NOW)).toBe('X muted · only for you.')
  })

  it('the PUT body and path (FB-6)', () => {
    expect(JSON.parse(snoozeBody('1d'))).toEqual({ for: '1d' })
  })
})
