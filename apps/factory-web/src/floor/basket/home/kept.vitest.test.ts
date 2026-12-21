import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, messagesFor, URDU } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { QueueItem } from '../../queue/model'
import { basketHome } from '../fixtures'
import { homeOf } from '../model'
import { keptHomeWith } from './kept'
import { BasketCard } from './view/BasketCard'

/**
 * Fix round 21 Dec (FR-5, R3 #12) — the home's lists with no network were the last read as it was: a basket the worker marked Done (kept on
 * the phone) still showed as Working. Now keptHomeWith lays THIS person's own Start, Resume, Pause, Done and moves over the lists: kept on
 * the phone (not refused) → the row changes and carries "Saved here"; recorded by the office after the lists were read → the row changes,
 * no mark. Another person's act, a refused one and one the read already holds change nothing.
 */

const ADA = 'w-ada'
const BEA = 'w-bea'
const READ_AT = Date.parse('2026-12-21T09:00:00.000Z')
const BEFORE = '2026-12-21T08:59:00.000Z'
const AFTER = '2026-12-21T09:01:00.000Z'

let seq = 0
const item = (kind: QueueItem['kind'], payload: Record<string, unknown>, extra: Partial<QueueItem> = {}): QueueItem => ({
  clientEventId: `evt-${++seq}`,
  seq,
  kind,
  payload,
  occurredAt: AFTER,
  workerId: ADA,
  deviceId: 'dev-1',
  state: 'waiting',
  attempts: 0,
  refusal: null,
  recordedAt: null,
  result: null,
  numbered: null,
  ...extra,
})
const timing = (kind: 'production.scan.start' | 'production.scan.resume' | 'production.scan.pause', code: string, extra: Partial<QueueItem> = {}) => item(kind, { code, workOrderOperationId: 'op-4' }, extra)
const done = (code: string, extra: Partial<QueueItem> = {}) => item('production.scan.report', { code, workOrderOperationId: 'op-4', good: 6 }, extra)
const move = (bundleId: string, kind: 'BACK' | 'FORWARD' | 'TAKEN_HERE', extra: Partial<QueueItem> = {}) => item('production.baskets.move', { bundleIds: [bundleId], toOperationId: 'op-3', kind }, extra)
const REFUSAL = { id: 'refused-1', code: 'ALREADY_RUNNING', message: 'words', fix: 'fix', final: false }

/** The home's rows as [code, state], in the home's order (homeOf ranks them). */
const rowsOf = (home: ReturnType<typeof keptHomeWith>['home']) => {
  const lists = homeOf(home, [])
  return { here: lists.here.map((row) => [row.code, row.state]), next: lists.next.map((row) => row.code) }
}

describe('fix round 21 Dec (FR-5) — the kept home shows this person\'s own Start, Pause and Done', () => {
  it('nothing kept: the read as it is (the same object), no mark', () => {
    const home = basketHome()
    const kept = keptHomeWith(home, [], ADA, READ_AT)
    expect(kept.home).toBe(home)
    expect([...kept.savedHere]).toEqual([])
  })

  it('a Start kept on the phone: Working, with "Saved here"', () => {
    const kept = keptHomeWith(basketHome(), [timing('production.scan.start', 'B-0431')], ADA, READ_AT)
    expect(rowsOf(kept.home).here).toContainEqual(['B-0431', 'WORKING'])
    expect([...kept.savedHere]).toEqual(['bnd-B-0431'])
  })

  it('a Pause kept: Paused; a Resume after it: Working again (in the phone\'s order)', () => {
    expect(rowsOf(keptHomeWith(basketHome(), [timing('production.scan.pause', 'B-0402')], ADA, READ_AT).home).here).toContainEqual(['B-0402', 'PAUSED'])
    const both = keptHomeWith(basketHome(), [timing('production.scan.resume', 'B-0409', { seq: 9 }), timing('production.scan.pause', 'B-0409', { seq: 8 })], ADA, READ_AT)
    expect(rowsOf(both.home).here).toContainEqual(['B-0409', 'WORKING'])
    expect(both.savedHere.has('bnd-B-0409')).toBe(true)
  })

  it('a Done kept: the basket leaves its list (it no longer shows as Working)', () => {
    const kept = keptHomeWith(basketHome(), [timing('production.scan.start', 'B-0402'), done('B-0402')], ADA, READ_AT)
    const codes = rowsOf(kept.home).here.map(([code]) => code)
    expect(codes).not.toContain('B-0402')
    expect(codes).toHaveLength(3)
    // a row that left carries no mark
    expect(kept.savedHere.has('bnd-B-0402')).toBe(false)
  })

  it('a send back or a move on kept: the basket leaves its list; "Take it here" changes nothing (the office says where it stands)', () => {
    expect(rowsOf(keptHomeWith(basketHome(), [move('bnd-B-0431', 'BACK')], ADA, READ_AT).home).here.map(([code]) => code)).not.toContain('B-0431')
    expect(rowsOf(keptHomeWith(basketHome(), [move('bnd-B-0440', 'FORWARD')], ADA, READ_AT).home).next).not.toContain('B-0440')
    const taken = keptHomeWith(basketHome(), [move('bnd-B-0440', 'TAKEN_HERE')], ADA, READ_AT)
    expect(taken.home).toEqual(basketHome())
    expect([...taken.savedHere]).toEqual([])
  })

  it('another person\'s act changes nothing (never their work on this person\'s lists)', () => {
    const kept = keptHomeWith(basketHome(), [timing('production.scan.start', 'B-0431', { workerId: BEA }), done('B-0402', { workerId: BEA })], ADA, READ_AT)
    expect(kept.home).toEqual(basketHome())
    expect([...kept.savedHere]).toEqual([])
  })

  it('a refused act changes nothing — kept refused, or waiting with a refusal (the office said no)', () => {
    const refused = timing('production.scan.start', 'B-0431', { state: 'refused', refusal: REFUSAL })
    const waitingRefused = done('B-0402', { refusal: { ...REFUSAL, code: 'OTHER_WORKER', id: null } })
    const kept = keptHomeWith(basketHome(), [refused, waitingRefused], ADA, READ_AT)
    expect(kept.home).toEqual(basketHome())
    expect([...kept.savedHere]).toEqual([])
  })

  it('a recorded act the read already holds changes nothing; one recorded AFTER the read shows, with no mark', () => {
    const before = keptHomeWith(basketHome(), [done('B-0402', { state: 'recorded', occurredAt: BEFORE, recordedAt: BEFORE })], ADA, READ_AT)
    expect(before.home).toEqual(basketHome())
    const after = keptHomeWith(basketHome(), [done('B-0402', { state: 'recorded', occurredAt: AFTER, recordedAt: AFTER })], ADA, READ_AT)
    expect(rowsOf(after.home).here.map(([code]) => code)).not.toContain('B-0402')
    const started = keptHomeWith(basketHome(), [timing('production.scan.start', 'B-0431', { state: 'recorded', recordedAt: AFTER })], ADA, READ_AT)
    expect(rowsOf(started.home).here).toContainEqual(['B-0431', 'WORKING'])
    expect([...started.savedHere]).toEqual([])
    // no read time given: only what waits on the phone counts
    expect(keptHomeWith(basketHome(), [done('B-0402', { state: 'recorded', recordedAt: AFTER })], ADA).home).toEqual(basketHome())
  })

  it('nobody signed in: the read as it is', () => {
    const home = basketHome()
    expect(keptHomeWith(home, [timing('production.scan.start', 'B-0431')], null, READ_AT).home).toBe(home)
  })

  it('a basket given to the person (the Given list) follows the same rules', () => {
    const given = basketHome().here[0]!
    const home = basketHome({ given: [{ ...given, bundleId: 'bnd-G-1', code: 'G-1', state: 'WAITING' }] })
    const kept = keptHomeWith(home, [timing('production.scan.start', 'G-1')], ADA, READ_AT)
    expect(homeOf(kept.home, []).given.map((row) => [row.code, row.state])).toEqual([['G-1', 'WORKING']])
    expect(kept.savedHere.has('bnd-G-1')).toBe(true)
  })
})

describe('fix round 21 Dec (FR-5) — the card says "Saved here" (My record\'s words), the home passes the mark', () => {
  const draw = (locale: 'en' | 'it' | 'ur', savedHere: boolean) => {
    const row = { ...basketHome().here[1]!, state: 'WORKING' as const }
    // Urdu (the floor only): its words over the English ones (messagesFor), under an English provider, as the Me tests draw it.
    return renderToString(createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor', 'floor-basket', 'floor-help2']) }, createElement(BasketCard, { row, locale, now: 0, newDesign: false, savedHere, onOpen: () => undefined })))
  }

  it('the mark uses the existing words (no new key) in en, it and ur, and only on a marked row', () => {
    for (const locale of ['en', 'it', 'ur'] as const) {
      const words = (locale === 'ur' ? URDU : CATALOGUE[locale])['floor-help2']!['me.rec.onPhone']!
      expect(words, locale).toBeTruthy()
      expect(draw(locale, true), locale).toContain(words)
      expect(draw(locale, false), locale).not.toContain(words)
    }
    expect(CATALOGUE.en['floor-help2']!['me.rec.onPhone']).toBe('Saved here')
  })

  it('the home lays the queue over its read and hands the mark to the cards', () => {
    const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
    const home = src('./BasketHome.tsx')
    expect(home).toContain('keptHomeWith(load.home, queueSnapshot.items, person, load.at)')
    expect(home).toContain('savedHere: kept?.savedHere ?? null,')
    expect(src('./view/BasketHomeView.tsx')).toContain('savedHere={model.savedHere?.has(row.bundleId) ?? false}')
  })
})
