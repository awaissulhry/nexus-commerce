import { describe, expect, it } from 'vitest'
import { HISTORY_FILE, actorOptions, changeDays, fileTime, historyEmptyWords, scopeWords, targetWords, valueWords, type AuditRow } from './syncHistoryModel'

const time = (iso: string) => `T(${iso.slice(0, 16)})`

describe('History (ST-14, S18)', () => {
  it('reads before / after values: one-key objects, lists, routes everywhere, times, null', () => {
    expect(valueWords({ pushesPaused: true }, time)).toBe('true')
    expect(valueWords({ syncRoutes: [] }, time)).toBe('(everywhere)')
    expect(valueWords({ syncRoutes: ['AMAZON:IT', 'EBAY'] }, time)).toBe('AMAZON:IT, EBAY')
    expect(valueWords({ pinnedUntil: '2026-12-21T08:00:00.000Z' }, time)).toBe('T(2026-12-21T08:00)')
    expect(valueWords(null, time)).toBe('—')
    expect(valueWords({ mode: 'PINNED', pinnedQty: 5 }, time)).toBe('mode: PINNED · pinnedQty: 5')
    expect(valueWords('x'.repeat(100), time, 10)).toBe(`${'x'.repeat(9)}…`)
  })

  it('names a policy in words and keeps any other target as written', () => {
    expect(targetWords({ scopeType: 'POLICY', scopeName: 'ETSY:*' })).toBe('Etsy · all markets')
    expect(targetWords({ scopeType: 'POLICY', scopeName: 'EBAY:DE@acc1' })).toBe('eBay · DE · one account')
    expect(targetWords({ scopeType: 'LISTING', scopeName: 'GALE-JKT-BLK-L · eBay IT' })).toBe('GALE-JKT-BLK-L · eBay IT')
    expect(scopeWords('MEMBERSHIP')).toBe('Membership')
  })

  it('the Actor filter: people by name, the jobs of the system last; a name of an old link stays to be taken off', () => {
    const people = [{ actor: 'system:drift', changes: 9 }, { actor: 'bruno@example.test', changes: 2 }, { actor: 'excel:anna@example.test', changes: 1 }]
    expect(actorOptions(people, ['gone@example.test'])).toEqual([
      { value: 'bruno@example.test', label: 'bruno', count: 2 }, { value: 'excel:anna@example.test', label: 'Excel · anna', count: 1 }, { value: 'gone@example.test', label: 'gone' },
      { value: 'system:drift', label: 'system:drift', count: 9 },
    ])
  })

  it('the chart names each day with its count', () => {
    expect(changeDays([{ day: '2026-12-08', changes: 1 }, { day: '2026-12-09', changes: 1200 }])).toEqual([
      { id: '2026-12-08', value: 1, label: 'Tue 8 Dec: 1 change' }, { id: '2026-12-09', value: 1200, label: 'Wed 9 Dec: 1,200 changes' },
    ])
  })

  it('the file says what the page says, with whole values and times that Excel sorts', () => {
    const row: AuditRow = { id: 'a', createdAt: '2026-12-08T08:20:00Z', actor: 'anna@example.test', scopeType: 'POLICY', scopeName: 'ETSY:*', field: 'pushesPaused', before: { pushesPaused: false }, after: 'x'.repeat(200), reason: 'photos' }
    expect(HISTORY_FILE.map((c) => c.header)).toEqual(['When', 'Actor', 'Scope', 'Target', 'Field', 'Before', 'After', 'Why / source'])
    expect(HISTORY_FILE.slice(1).map((c) => c.value(row))).toEqual(['anna', 'Policy', 'Etsy · all markets', 'pushesPaused', 'false', 'x'.repeat(200), 'photos'])
    expect(fileTime(row.createdAt, 'Europe/Rome')).toBe('2026-12-08 09:20')
  })

  it('the empty words differ for filtered and nothing yet', () => {
    expect(historyEmptyWords(true).title).toBe('No change matches these filters')
    expect(historyEmptyWords(false).title).toBe('No stock sync change yet')
  })
})
