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
import { countBarOf, countBody, countedPhrase, countHeld, countProblem, KNOWN_REFUSALS, mayCount, offerOf, offerShown, selectionOf, TAKE_BACK_MS, takeBackBody, takenBackPhrase, whoOf } from './model'
import { UNDO_WINDOW_MS } from '@nexus/factory-domain/production/scans/rules'
import { ChainsView, type ChainsModel } from './view/ChainsView'

/**
 * owb-fl-lm16 (S5, the closing feature; LF look/S5.md row 30; P/lines.js chainMatrix `.lc` + chainSelBar; lead 88's yes of 2026-11-29) —
 * the office counts at a chain's cell on someone's behalf: a person who may count (the read of who a count may name answered) taps a
 * cell and gets the prototype's bar ("Tap a cell to count pieces at a step." until then): the cell's picture, "model · size S · step",
 * "n of N done · m wait from the step before", For whom, "+12 (a bundle)" and "All done"; anyone else reads the cells as before, no tap
 * and no hint. −1 and +1 are not drawn (a count is one report per bundle and step). owr-s5-2 step 4 (R6 D1; P/lines.js chainSelBar
 * "−12" with ↻): the pin "no −12" moved to the new truth — "−12" stands first on the cell of this person's last count, inside its Undo
 * time only (the page's `takeBack`). Made-up data.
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
      expect(html).not.toContain('<button type="button" class="fw-chains-cell')
      expect(html).not.toContain(en.sel.hint)
      expect(html).not.toContain('fw-chains-sel ')
      expect(html.match(/<span class="fw-chains-cell/g)).toHaveLength(4)
    }
  })

  it('a person who may count: each cell is a button (its words for a screen reader, not pressed), the prototype\'s hint under the table', () => {
    const html = view({ behalf: people })
    expect(html.match(/<button type="button" class="fw-chains-cell/g)).toHaveLength(4)
    expect(html).toContain('aria-pressed="false"')
    expect(html).toContain('aria-label="TEE M, Print the logo: 12 of 24"')
    expect(html).toContain('Tap a cell to count pieces at a step.')
    expect(html.indexOf('Tap a cell')).toBeGreaterThan(html.indexOf('</table>'))
    expect(html).not.toContain('fw-chains-sel ')
  })

  // Pin moved (owr-s5-20 step 10, S5-14 (1), (2), to the new truth): the bar always offers the prototype's five — ↺ −12 · −1 · +1 ·
  // +12 (a bundle) · All done — −12 / −1 / +1 HELD with their reasons where the existing commands cannot act (no own count; a bundle
  // of 12, never a part of it). For whom stays.
  it('a tapped cell: pressed, and the bar in the step\'s colour — picture, words, For whom, ↺ −12 · −1 · +1 (held) · "+12 (a bundle)" · "All done"', () => {
    const html = view({ behalf: people, sel: { workOrderSizeId: 'cell-m', operationId: 'op-print' }, who: 'worker-omar' })
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    const sel = html.slice(html.indexOf('<div class="fw-chains-sel '))
    expect(sel).toContain('fw-dept-tone-pink')
    expect(sel).toContain('TEE · size M · Print the logo')
    expect(sel).toContain('12 of 24 done · 12 wait from the step before')
    expect(sel).toContain('For whom')
    expect(sel).toContain('Omar Example')
    expect(sel).toContain('Sara Example')
    expect(sel).toContain('+12 (a bundle)')
    expect(sel).toContain('All done')
    // The buttons' own words (each ends at its button's close): a held +1's reason also says "+12 (a bundle)." in its description.
    const order = ['−12<', '−1<', '+1<', '+12 (a bundle)<', 'All done<'].map((word) => sel.indexOf(word))
    expect(order.every((at) => at >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(sel.match(/aria-disabled="true"/g)).toHaveLength(3)
    expect(sel).toContain(`aria-description="${en.sel.takeBackNone}"`)
    expect(sel).toContain('aria-description="A count is a whole bundle of 12 pieces: use +12 (a bundle)."')
    expect(html).not.toContain('Tap a cell to count pieces at a step.')
  })

  // Pin moved (owr-s5-20 step 10, to the new truth): ↺ −12 always stands first; it acts only with the page's offer (else held).
  it('owr-s5-2: "−12" (↻) stands FIRST, before "+12 (a bundle)", acting only with the page\'s offer; a tap sends the take-back', () => {
    let taken = 0
    const withTakeBack = { ...actions, onTakeBack: () => void taken++ }
    const sel = { workOrderSizeId: 'cell-m', operationId: 'op-print' }
    const html = view({ behalf: people, sel, who: 'worker-omar', takeBack: { pieces: 12 } }, withTakeBack)
    const bar = html.slice(html.indexOf('<div class="fw-chains-sel '))
    expect(bar).toContain('−12')
    expect(bar).toContain('aria-label="Take 12 back: your last count"')
    expect(bar.indexOf('−12')).toBeLessThan(bar.indexOf('+12 (a bundle)'))
    expect(bar.slice(0, bar.indexOf('+12 (a bundle)'))).toContain('lucide-rotate-ccw')
    // −1 says the −12 that takes this count back; +1 a whole bundle.
    expect(bar).toContain('aria-description="Your last count here was 12 pieces: take it back with −12."')
    // No offer (another cell, its time over), or no action wired: −12 drawn, held with its reason.
    for (const held of [view({ behalf: people, sel, who: 'worker-omar', takeBack: null }, withTakeBack), view({ behalf: people, sel, who: 'worker-omar', takeBack: { pieces: 12 } })]) {
      const heldBar = held.slice(held.indexOf('<div class="fw-chains-sel '))
      expect(heldBar).toContain('−12')
      expect(heldBar).toContain(`aria-description="${en.sel.takeBackNone}"`)
    }
    // Italian: the same sign, the words of the label.
    expect(view({ behalf: people, sel, who: 'worker-omar', takeBack: { pieces: 12 } }, withTakeBack, 'it')).toContain('aria-label="Riprendi 12: il tuo ultimo conteggio"')
    expect(taken).toBe(0)
  })

  it('the first step says no wait; a lot with a picture draws it; a full cell holds the counts with its reason', () => {
    const html = view({ behalf: people, sel: { workOrderSizeId: 'cell-s', operationId: 'op-cut' }, who: 'worker-omar' })
    const sel = html.slice(html.indexOf('<div class="fw-chains-sel '))
    expect(sel).toContain('12 of 12 done')
    expect(sel).not.toContain('wait from the step before')
    expect(sel).toContain('src="https://files.example.com/hoodie.jpg"')
    // Pin moved (owr-s5-20 step 10, to the new truth): the full cell holds its counts (+1, +12, All done: the full reason) and the bar's
    // ↺ −12 and −1 stand held too (no count of the office's own here) — five held buttons, each with its reason.
    expect(sel.match(/aria-disabled="true"/g)).toHaveLength(5)
    expect(sel.split(`aria-description="${en.sel.full}"`).length - 1).toBe(3)
    expect(sel.split(`aria-description="${en.sel.takeBackNone}"`).length - 1).toBe(2)
  })

  it('nobody picked yet holds the counts ("Pick for whom first."); a STATION site picks the chain\'s station (the only one: picked)', () => {
    const none = view({ behalf: people, sel: { workOrderSizeId: 'cell-m', operationId: 'op-print' }, who: null })
    expect(none).toContain('Pick who did the work')
    expect(none).toContain(en.sel.whoFirst)
    const station = view({ behalf: stations, sel: { workOrderSizeId: 'cell-m', operationId: 'op-print' } })
    expect(station).toContain('Pick the station')
    expect(station).toContain('<option value="station-p1" selected="">Print 1</option>')
    // Pin moved (owr-s5-20 step 10, to the new truth): the station picked, the counts (+12 (a bundle), All done) are not held; only the
    // bar's ↺ −12 and −1 (nothing of the office's own to take back) and +1 (a bundle of 12) stand held, with their reasons.
    const stationBar = station.slice(station.indexOf('<div class="fw-chains-sel '))
    expect(stationBar.match(/aria-disabled="true"/g)).toHaveLength(3)
    expect(stationBar).not.toContain(en.sel.whoFirst)
    expect(stationBar.split(`aria-description="${en.sel.takeBackNone}"`).length - 1).toBe(2)
    expect(stationBar).toContain('aria-description="A count is a whole bundle of 12 pieces: use +12 (a bundle)."')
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

// ---- owr-s5-2 step 4 (R6 D1; P/lines.js chainSelBar "−12"; KEEP: −1, +1 and a worker's count) --------------------------------------
describe('owr-s5-2 — "−12": the office\'s own last count, pure', () => {
  const sel = { workOrderSizeId: 'cell-m', operationId: 'op-print' }
  const NOW = Date.parse('2026-11-30T09:00:00.000Z')
  const counted = (reports: { scan: { id: string } | null; bundle: { id: string; code: string; quantity: number } }[]) => countSchema.parse({ reports, pieces: reports.reduce((sum, report) => sum + report.bundle.quantity, 0), replayed: false, stopped: null })

  it('the offer is the LAST bundle counted (of "All done" too), with its pieces, for the Undo time less the way there', () => {
    expect(TAKE_BACK_MS).toBe(UNDO_WINDOW_MS - 5_000)
    const one = offerOf(counted([{ scan: { id: 'scan-1' }, bundle: { id: 'b-1', code: 'BN-1', quantity: 12 } }]), sel, NOW)
    expect(one).toEqual({ scanId: 'scan-1', sel, pieces: 12, until: NOW + TAKE_BACK_MS })
    const all = offerOf(counted([{ scan: { id: 'scan-1' }, bundle: { id: 'b-1', code: 'BN-1', quantity: 12 } }, { scan: { id: 'scan-2' }, bundle: { id: 'b-2', code: 'BN-2', quantity: 8 } }]), sel, NOW)
    expect(all).toMatchObject({ scanId: 'scan-2', pieces: 8 })
    // A Done that only moved a basket on counted nothing: nothing to take back.
    expect(offerOf(counted([{ scan: null, bundle: { id: 'b-1', code: 'BN-1', quantity: 12 } }]), sel, NOW)).toBeNull()
  })

  it('"−12" stands only on its own cell and only inside its time; after it, gone', () => {
    const offer = offerOf(counted([{ scan: { id: 'scan-1' }, bundle: { id: 'b-1', code: 'BN-1', quantity: 12 } }]), sel, NOW)!
    expect(offerShown(offer, sel, NOW)).toBe(true)
    expect(offerShown(offer, sel, offer.until - 1)).toBe(true)
    expect(offerShown(offer, sel, offer.until)).toBe(false)
    expect(offerShown(offer, { ...sel, operationId: 'op-cut' }, NOW)).toBe(false)
    expect(offerShown(offer, null, NOW)).toBe(false)
    expect(offerShown(null, sel, NOW)).toBe(false)
  })

  it('one send names the count and its own id; what it said; the refusals in this page\'s words (en + it)', () => {
    const offer = { scanId: 'scan-1', sel, pieces: 12, until: NOW }
    expect(takeBackBody('line-1', offer, 'send-0001')).toEqual({ lineId: 'line-1', scanId: 'scan-1', clientEventId: 'send-0001' })
    expect(takenBackPhrase(offer)).toEqual({ said: { key: 'count.takenBack', values: { count: 12 } }, why: null })
    const refused = (code: string) => new ApiError('conflict', 409, 'conflict', 'English words', null, [{ path: `refusal/${code}`, message: 'English words' }, { path: 'fix', message: 'English fix' }])
    for (const code of ['NOT_YOURS', 'UNDO_TOO_LATE', 'NEXT_REPORTED', 'VOIDED_ALREADY', 'NOT_A_REPORT']) expect(countProblem(refused(code))).toEqual({ key: `refusal.${code}` })
    const said = view({ behalf: people, note: { tone: 'success', ...takenBackPhrase(offer) } })
    expect(said).toContain('12 pieces taken back.')
    expect(view({ behalf: people, note: { tone: 'success', ...takenBackPhrase(offer) } }, actions, 'it')).toContain('12 pezzi ripresi.')
  })
})

// ---- owr-s5-20 step 10 (look S5-14 (1), (2); P/lines.js:15–17 chainSelBar) ------------------------------------------------------------
describe('owr-s5-20 — the count bar\'s five on the existing commands, pure', () => {
  it('↺ −b and −1 take back only the office\'s own last count (−1 only when it was one piece); +1 only when a bundle is one piece', () => {
    expect(countBarOf(12, null)).toEqual({ pieces: 12, minusBundle: { key: 'sel.takeBackNone' }, minusOne: { key: 'sel.takeBackNone' }, plusOne: { key: 'sel.plusOneHeld', values: { count: 12 } } })
    expect(countBarOf(12, { pieces: 12 })).toEqual({ pieces: 12, minusBundle: null, minusOne: { key: 'sel.minusOneHeld', values: { count: 12 } }, plusOne: { key: 'sel.plusOneHeld', values: { count: 12 } } })
    expect(countBarOf(1, { pieces: 1 })).toEqual({ pieces: 1, minusBundle: null, minusOne: null, plusOne: null })
    expect(countBarOf(null, null)).toMatchObject({ pieces: 1, plusOne: { key: 'sel.plusOneNoBundle' } })
    for (const key of ['plus', 'takeBackNone', 'minusOneHeld', 'plusOneHeld', 'plusOneNoBundle']) {
      expect((en.sel as Record<string, string>)[key], key).toEqual(expect.any(String))
      expect((it_.sel as Record<string, string>)[key], key).toEqual(expect.any(String))
    }
  })
})
