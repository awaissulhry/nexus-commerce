import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import en from '../../../../messages/en/production-chains.json'
import it_ from '../../../../messages/it/production-chains.json'
import { ApiError } from '../../../lib/api/errors'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { behalfSchema, chainSchema, countSchema, type ChainBehalf } from './api'
import { countBody, countedPhrase, countHeld, countProblem, KNOWN_REFUSALS, mayCount, selectionOf, whoOf } from './model'
import { ChainsView, type ChainsModel } from './view/ChainsView'

/**
 * owb-fl-lm16 (S5, the closing feature; LF look/S5.md row 30; P/lines.js chainMatrix `.lc` + chainSelBar; lead 88's yes of 2026-11-29) —
 * the office counts at a chain's cell on someone's behalf: a person who may count (the read of who a count may name answered) taps a
 * cell and gets the prototype's bar ("Tap a cell to count pieces at a step." until then): the cell's picture, "model · size S · step",
 * "n of N done · m wait from the step before", For whom, "+12 (a bundle)" and "All done"; anyone else reads the cells as before, no tap
 * and no hint. −12, −1 and +1 are not drawn (a count is one report per bundle and step; its take-back is the floor's own Undo).
 * Made-up data.
 */

const dept = (number: number, name: string, tone: string) => ({ id: `dept-${number}`, number, name, shortName: name, nameI18n: null, tone, icon: 'layers' })
const chain = chainSchema.parse({
  line: { id: 'line-1', code: 'L1', name: 'Line 1 (A1)' },
  order: null,
  steps: [
    { operationId: 'op-cut', name: 'Cut the panels', department: dept(2, 'Cutting', 'orange'), waiting: 0, done: 36, slowest: false },
    { operationId: 'op-print', name: 'Print the logo', department: dept(3, 'Patch & print', 'pink'), waiting: 12, done: 24, slowest: true },
  ],
  lots: [
    { workOrderSizeId: 'cell-s', model: 'HOODIE', size: 'S', quantity: 12, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 12, waiting: 0 }, { operationId: 'op-print', done: 12, waiting: 0 }], picture: { fileId: 'file-h', src: 'https://files.example.com/hoodie.jpg' } },
    { workOrderSizeId: 'cell-m', model: 'TEE', size: 'M', quantity: 24, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 24, waiting: 0 }, { operationId: 'op-print', done: 12, waiting: 12 }] },
  ],
})
const people: ChainBehalf = { subject: 'WORKER', who: [{ id: 'worker-omar', name: 'Omar Example' }, { id: 'worker-sara', name: 'Sara Example' }] }
const stations: ChainBehalf = { subject: 'STATION', who: [{ id: 'station-p1', name: 'Print 1' }] }
const actions = { onCell: () => undefined, onWho: () => undefined, onCount: () => undefined }
const view = (model: Partial<ChainsModel>, count: typeof actions | null = actions, locale: 'en' | 'it' = 'en') =>
  renderToString(
    createElement(
      I18nProvider,
      { locale, messages: messagesFor(locale, ['production-chains']) },
      createElement(ChainsView, { model: { lines: [{ id: 'line-1', code: 'L1', name: 'Line 1 (A1)' }], lineId: 'line-1', chain, state: 'ready', problem: null, ...model }, onLine: () => undefined, onRetry: () => undefined, count: count ?? undefined }),
    ),
  )

describe('owb-fl-lm16 — the answers the office reads', () => {
  it('who a count may name, and what a count answered (the bundles, their pieces, why "All done" stopped)', () => {
    expect(behalfSchema.parse(people).who).toHaveLength(2)
    expect(() => behalfSchema.parse({ subject: 'NOBODY', who: [] })).toThrow()
    const answer = countSchema.parse({ reports: [{ scan: { id: 'scan-1' }, bundle: { id: 'b-1', code: 'SEED-BN-0001', quantity: 12 } }], pieces: 12, replayed: false, stopped: { code: 'ON_HOLD', message: 'English words', fix: 'English fix' } })
    expect(answer.stopped?.code).toBe('ON_HOLD')
  })
})

describe('owb-fl-lm16 — the count, pure', () => {
  it('may count only when the read of who a count may name answered', () => {
    expect(mayCount(people)).toBe(true)
    expect(mayCount(null)).toBe(false)
  })

  it('the selected cell\'s facts as the prototype\'s bar says them: done of all, the wait from the step before (none at the first step), one bundle', () => {
    expect(selectionOf(chain, { workOrderSizeId: 'cell-m', operationId: 'op-print' })).toMatchObject({ index: 1, done: 12, quantity: 24, waiting: 12, bundle: 12, full: false })
    expect(selectionOf(chain, { workOrderSizeId: 'cell-m', operationId: 'op-cut' })).toMatchObject({ index: 0, done: 24, waiting: null, full: true })
    expect(selectionOf(chain, { workOrderSizeId: 'cell-gone', operationId: 'op-cut' })).toBeNull()
    expect(selectionOf(chain, null)).toBeNull()
    // one bundle never more than the lot (P chainSelBar `Math.min(c.bundle, lot.qty)`)
    expect(selectionOf({ ...chain, lots: [{ ...chain.lots[0]!, quantity: 8, bundleSize: 12 }] }, { workOrderSizeId: 'cell-s', operationId: 'op-cut' })?.bundle).toBe(8)
    expect(selectionOf({ ...chain, lots: [{ ...chain.lots[0]!, bundleSize: null }] }, { workOrderSizeId: 'cell-s', operationId: 'op-cut' })?.bundle).toBeNull()
  })

  it('whom the count names: the one picked, else the only one there is, else nobody (pick first)', () => {
    expect(whoOf(people, 'worker-sara')).toBe('worker-sara')
    expect(whoOf(people, null)).toBeNull()
    expect(whoOf(people, 'worker-gone')).toBeNull()
    expect(whoOf(stations, null)).toBe('station-p1')
  })

  it('holds the counts, with the reason said: nobody picked, nobody to pick, a full cell, a count on its way', () => {
    const open = { full: false }
    expect(countHeld(people, 'worker-omar', open, false)).toBeNull()
    expect(countHeld(people, null, open, false)).toBe('sel.whoFirst')
    expect(countHeld({ subject: 'WORKER', who: [] }, null, open, false)).toBe('sel.whoNone')
    expect(countHeld({ subject: 'STATION', who: [] }, null, open, false)).toBe('sel.whoNoneStation')
    expect(countHeld(people, 'worker-omar', { full: true }, false)).toBe('sel.full')
    expect(countHeld(people, 'worker-omar', open, true)).toBe('sel.busy')
  })

  it('ONE send: the person (a WORKER site) or the station (a STATION site); "All done" says so; its own id', () => {
    const sel = { workOrderSizeId: 'cell-m', operationId: 'op-print' }
    expect(countBody('line-1', sel, people, 'worker-omar', false, 'send-0001-abcd')).toEqual({ lineId: 'line-1', operationId: 'op-print', workOrderSizeId: 'cell-m', workerId: 'worker-omar', clientEventId: 'send-0001-abcd' })
    expect(countBody('line-1', sel, stations, 'station-p1', true, 'send-0002-abcd')).toEqual({ lineId: 'line-1', operationId: 'op-print', workOrderSizeId: 'cell-m', stationId: 'station-p1', all: true, clientEventId: 'send-0002-abcd' })
    const page = readFileSync(new URL('./ChainsPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('countBody(lineId, sel, behalf, pick, all, newIdempotencyKey())')
  })

  it('says what a count did and why it did not, in the page\'s words (never the server\'s English)', () => {
    expect(countedPhrase({ reports: [], pieces: 24, replayed: false, stopped: null })).toEqual({ said: { key: 'count.done', values: { count: 24 } }, why: null })
    expect(countedPhrase({ reports: [], pieces: 12, replayed: false, stopped: { code: 'ON_HOLD', message: 'x', fix: 'y' } })).toEqual({ said: { key: 'count.stopped', values: { count: 12 } }, why: { key: 'refusal.ON_HOLD' } })
    const refused = (code: string) => new ApiError('conflict', 409, 'conflict', 'English words', null, [{ path: `refusal/${code}`, message: 'English words' }, { path: 'fix', message: 'English fix' }])
    expect(countProblem(refused('ON_HOLD'))).toEqual({ key: 'refusal.ON_HOLD' })
    expect(countProblem(refused('NOTHING_LEFT'))).toEqual({ key: 'refusal.NOTHING_LEFT' })
    expect(countProblem(refused('BEHALF_NO_NOTICE'))).toEqual({ key: 'refusal.BEHALF_NO_NOTICE' })
    expect(countProblem(refused('SOMETHING_NEW'))).toEqual({ key: 'refusal.other' })
    expect(countProblem(new ApiError('forbidden', 403, 'forbidden', 'x'))).toEqual({ key: 'problem.forbidden' })
    expect(countProblem(new ApiError('not_found', 404, 'not_found', 'x'))).toEqual({ key: 'problem.gone' })
    expect(countProblem(new ApiError('unavailable', 0, 'network', 'x'))).toEqual({ key: 'problem.write' })
    for (const code of KNOWN_REFUSALS) {
      expect((en.refusal as Record<string, string>)[code], code).toEqual(expect.any(String))
      expect((it_.refusal as Record<string, string>)[code], code).toEqual(expect.any(String))
    }
  })
})

describe('owb-fl-lm16 — the office page', () => {
  it('a person who may not count reads the cells as before: no button, no hint, no bar', () => {
    for (const html of [view({ behalf: null }), view({}), view({ behalf: people }, null)]) {
      expect(html).not.toContain('<button type="button" class="fw-ch-cell')
      expect(html).not.toContain(en.sel.hint)
      expect(html).not.toContain('fw-ch-sel ')
      expect(html.match(/<span class="fw-ch-cell/g)).toHaveLength(4)
    }
  })

  it('a person who may count: each cell is a button (its words for a screen reader, not pressed), the prototype\'s hint under the table', () => {
    const html = view({ behalf: people })
    expect(html.match(/<button type="button" class="fw-ch-cell/g)).toHaveLength(4)
    expect(html).toContain('aria-pressed="false"')
    expect(html).toContain('aria-label="TEE M, Print the logo: 12 of 24"')
    expect(html).toContain('Tap a cell to count pieces at a step.')
    expect(html.indexOf('Tap a cell')).toBeGreaterThan(html.indexOf('</table>'))
    expect(html).not.toContain('fw-ch-sel ')
  })

  it('a tapped cell: pressed, and the bar in the step\'s colour — picture, words, For whom, "+12 (a bundle)" and "All done"; no −12, −1, +1', () => {
    const html = view({ behalf: people, sel: { workOrderSizeId: 'cell-m', operationId: 'op-print' }, who: 'worker-omar' })
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    const sel = html.slice(html.indexOf('<div class="fw-ch-sel '))
    expect(sel).toContain('fw-dept-tone-pink')
    expect(sel).toContain('TEE · size M · Print the logo')
    expect(sel).toContain('12 of 24 done · 12 wait from the step before')
    expect(sel).toContain('For whom')
    expect(sel).toContain('Omar Example')
    expect(sel).toContain('Sara Example')
    expect(sel).toContain('+12 (a bundle)')
    expect(sel).toContain('All done')
    for (const word of ['−12', '−1', '+1<', 'Take back']) expect(sel).not.toContain(word)
    expect(sel).not.toContain('aria-disabled="true"')
    expect(html).not.toContain('Tap a cell to count pieces at a step.')
  })

  it('the first step says no wait; a lot with a picture draws it; a full cell holds the counts with its reason', () => {
    const html = view({ behalf: people, sel: { workOrderSizeId: 'cell-s', operationId: 'op-cut' }, who: 'worker-omar' })
    const sel = html.slice(html.indexOf('<div class="fw-ch-sel '))
    expect(sel).toContain('12 of 12 done')
    expect(sel).not.toContain('wait from the step before')
    expect(sel).toContain('src="https://files.example.com/hoodie.jpg"')
    expect(sel.match(/aria-disabled="true"/g)).toHaveLength(2)
    expect(sel).toContain(en.sel.full)
  })

  it('nobody picked yet holds the counts ("Pick for whom first."); a STATION site picks the chain\'s station (the only one: picked)', () => {
    const none = view({ behalf: people, sel: { workOrderSizeId: 'cell-m', operationId: 'op-print' }, who: null })
    expect(none).toContain('Pick who did the work')
    expect(none).toContain(en.sel.whoFirst)
    const station = view({ behalf: stations, sel: { workOrderSizeId: 'cell-m', operationId: 'op-print' } })
    expect(station).toContain('Pick the station')
    expect(station).toContain('<option value="station-p1" selected="">Print 1</option>')
    expect(station.slice(station.indexOf('<div class="fw-ch-sel ')).match(/aria-disabled="true"/g)).toBeNull()
  })

  it('what the last count said stays under the bar, in words (Italian too)', () => {
    const done = view({ behalf: people, sel: { workOrderSizeId: 'cell-m', operationId: 'op-print' }, who: 'worker-omar', note: { tone: 'success', said: { key: 'count.done', values: { count: 12 } }, why: null } })
    expect(done).toContain('role="status"')
    expect(done).toContain('12 pieces counted.')
    const stopped = view({ behalf: people, note: { tone: 'warning', said: { key: 'count.stopped', values: { count: 24 } }, why: { key: 'refusal.ON_HOLD' } } }, actions, 'it')
    expect(stopped).toContain('24 pezzi contati, poi si è fermato: Questo lotto è bloccato')
    expect(stopped).toContain('Tocca una cella per contare i pezzi a un passo.')
  })
})
