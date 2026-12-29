import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { STOCK_MOVE_REASONS } from '@nexus/factory-domain/inventory/ledger/moves'
import { VALUATION_METHODS } from '@nexus/factory-domain/inventory/ledger/valuation'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { LOCALES } from '../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { canFor, COLOURS, ITEMS, ledgerRow, LOCATIONS, LOTS, named, SITE, stockRow, uid } from '../../_shared/stock/fixtures'
import { isWorkOrderMove, reverseHeldKey } from '../../_shared/stock/model'
import { designScreen as movesScreen } from '../moves/fixtures'
import { adjustKeyOf, explainsFigure, ledgerQueryOf, mirrorOf, movesAddressOf, movesQueryString, MOVE_BAR, MOVE_TILES, PERIODS, reverseProblemKey, runningBalances, tileActive, tileCount, tileFilter, writeOffHeldKey } from '../moves/model'
import { adjustBody, adjustChecks, adjustPreview, adjustProblemKey, blankDraft, type AdjustTarget } from './adjust/model'
import { designScreen as stockScreen, ROWS } from './fixtures'
import { adjustHeldKey, asOfParam, dailyCan, holdHeldKey, holdSubjectsOf, movesAsGarment, onHandPerUnit, overReservedKeys, reservedPerUnit, scanTarget, STOCK_BAR, STOCK_TILES, STOCK_VIEWS, stockAddressOf, stockLines, stockNotices, stockQueryString, tileLots, underTiles, visibleLines } from './model'
import { holdOf } from './demo/fixtures'
import type { ReservedKey } from '../../_shared/stock/api'

/**
 * Warehouse › Stock (SCR-060) and Movements (SCR-064): their rules, and every design case drawn in both languages with
 * no message key left on screen and no money for a role without the cost grain.
 */

const params = (query: string) => new URLSearchParams(query)
const base = { site: null, view: 'material' as const, q: '', tile: null, asOf: null, f: '' }

describe('Stock: the address, the rows, the views', () => {
  it('reads and writes the address (unknown values fall back)', () => {
    expect(stockAddressOf(params('view=lot&tile=crvi&q=LOT&site=s1'))).toEqual({ site: 's1', view: 'lot', q: 'LOT', tile: 'crvi', asOf: null, f: '' })
    expect(stockAddressOf(params('view=nope&tile=nope'))).toEqual(base)
    expect(stockQueryString({ ...base, view: 'leather', q: ' HD ' })).toBe('view=leather&q=HD')
    expect(stockQueryString(base)).toBe('')
  })

  it('folds a leather lot’s hides into one row per place, the hides counted, values only with the cost grain', () => {
    const lines = stockLines(ROWS, false, true)
    const nappaBin = lines.find((line) => line.lot?.id === LOTS.nappa.id && line.location.id === LOCATIONS.binA1.id)!
    expect(nappaBin).toMatchObject({ hides: 5, hide: null, onHand: '257.8000', unitCost: '6.850000' })
    expect(nappaBin.value).toBe(ROWS.slice(0, 5).reduce((sum, row) => sum + (row.value ?? 0), 0))
    expect(stockLines(ROWS, false, false).find((line) => line.id === nappaBin.id)).toMatchObject({ unitCost: undefined, value: undefined })
    // The Leather view keeps one row per hide; a lot of one hide at a place keeps its hide (adjustable).
    expect(stockLines(ROWS, true, false).filter((line) => line.item.tracking === 'HIDE')).toHaveLength(12)
    expect(stockLines(ROWS, false, false).find((line) => line.lot?.id === LOTS.nappa.id && line.location.id === LOCATIONS.cutting.id)?.hides).toBe(2)
  })

  it('the views, the tiles and the search', () => {
    const crVi = new Set([LOTS.nappaQuarantine.id])
    expect(visibleLines(ROWS, { ...base, view: 'lot' }, false).every((line) => line.lot !== null)).toBe(true)
    expect(visibleLines(ROWS, { ...base, view: 'leather' }, false).every((line) => line.item.tracking === 'HIDE' && line.hide !== null)).toBe(true)
    expect(visibleLines(ROWS, { ...base, view: 'quarantine' }, false).map((line) => line.lot?.qualityStatus).sort()).toEqual(['BLOCKED', 'QUARANTINE', 'QUARANTINE'])
    expect(visibleLines(ROWS, { ...base, tile: 'crvi' }, false, crVi).map((line) => line.lot?.code)).toEqual(['LOT-D-000102'])
    expect(visibleLines(ROWS, { ...base, tile: 'blocked' }, false).map((line) => line.lot?.code)).toEqual(['LOT-D-000103'])
    expect(visibleLines(ROWS, { ...base, q: 'n-tag' }, false).map((line) => line.location.code)).toEqual(['N-TAG', 'N-TAG'])
    expect(scanTarget(ROWS, 'hd-demo-0003')).toEqual({ type: 'Hide', id: uid('8282', 3) })
    expect(scanTarget(ROWS, 'LOT-D-000104')).toEqual({ type: 'Lot', id: LOTS.lining.id })
    expect(scanTarget(ROWS, 'nothing')).toBeNull()
  })

  it('N33: the filter bar reads the older links, presses the tiles that say the same, and filters the rows', () => {
    const [S1, S2, M, P] = [uid('7a01', 1), uid('7a01', 2), uid('7a03', 1), uid('7a02', 1)]
    const old = stockAddressOf(params(`site=${S1}&tile=blocked`))
    expect(STOCK_BAR.term(old).split(';').sort()).toEqual(['quality:BLOCKED,REJECTED', `site:${S1}`])
    const several = { ...old, ...STOCK_BAR.change(old, `site:${S1},${S2};quality:QUARANTINE;colour:BLK;reserved:true`) }
    expect(several).toMatchObject({ site: null, tile: 'quarantine', f: `site:${S1},${S2};colour:BLK;reserved:true` })
    expect(stockAddressOf(params(stockQueryString(several)))).toEqual(several)
    expect(STOCK_BAR.term(several)).toBe(`site:${S1},${S2};colour:BLK;reserved:true;quality:QUARANTINE`)
    // A tile keeps exactly the bar it was counted under: never a quality beside Cr VI, which its number leaves out.
    expect(STOCK_BAR.tile({ ...base, f: `quality:BLOCKED;reserved:true;material:${M}` }, 'crvi')).toEqual({ tile: 'crvi', f: underTiles({ ...base, f: `quality:BLOCKED;reserved:true;material:${M}` }) })
    // A tile takes the place of the same filter in the bar and keeps the rest; below minimum keeps what its materials can say.
    expect(STOCK_BAR.tile({ ...base, f: `quality:RELEASED;material:${M}` }, 'blocked')).toEqual({ tile: 'blocked', f: `material:${M}` })
    expect(STOCK_BAR.tile({ ...base, f: `quality:RELEASED;material:${M};place:${P}` }, 'low')).toEqual({ tile: 'low', f: `material:${M}` })
    expect(STOCK_BAR.change({ ...base, tile: 'crvi' }, 'quality:QUARANTINE')).toMatchObject({ f: 'quality:QUARANTINE' }) // Cr VI is no field of the bar: it stays beside it
    expect(STOCK_BAR.change(several, '')).toEqual({ site: null, tile: null, f: '' })

    const lots = (f: string) => visibleLines(ROWS, { ...base, f }, false).map((line) => line.lot?.code ?? null)
    expect(new Set(lots('quality:QUARANTINE,BLOCKED'))).toEqual(new Set(['LOT-D-000102', 'LOT-D-000103', 'LOT-D-000105']))
    expect(lots(`material:${ITEMS.lining.id};place:${LOCATIONS.binA2.id}`)).toEqual(['LOT-D-000104'])
    const told = ROWS.map((row) => (row.item.id === ITEMS.lining.id ? { ...row, materialKind: 'LINING', supplier: { id: P, code: 'S', name: 'Made-up' } } : row))
    expect(visibleLines(told, { ...base, f: `materialKind:LINING;supplier:${P}` }, false)).toHaveLength(2)
    expect(visibleLines(told, { ...base, f: `materialKind:LINING;supplier:${M}` }, false)).toHaveLength(0)
    expect(visibleLines(told, { ...base, f: 'reserved:false' }, false)).toHaveLength(visibleLines(told, base, false).length)
    expect(tileLots(ROWS, 'quarantine', new Set(), '')).toBe(2)
    expect(tileLots(ROWS, 'quarantine', new Set(), `material:${ITEMS.leather.id}`)).toBe(1)
    // Whether a lot waits for its Cr VI result is the row's own word (no longer the first 200 waiting lots).
    expect(visibleLines(ROWS.map((row) => ({ ...row, waitsCrVi: row.lot?.id === LOTS.lining.id })), { ...base, tile: 'crvi' }, false)).toHaveLength(2)
  })

  it('totals per unit, never across units', () => {
    const totals = onHandPerUnit(visibleLines(ROWS, base, false))
    expect(totals.map((entry) => entry.uom).sort()).toEqual(['FT2', 'M', 'M2', 'PCS'])
    expect(totals.find((entry) => entry.uom === 'PCS')?.quantity).toBe('348.0000')
  })

  it('the notices, the most serious first; Adjust is one stock key at one place', () => {
    expect(stockNotices({ quarantine: 2, waitingCrVi: 1, crViFailed: 1, blocked: 1, rejected: 0, released: 2 }, true, 3).map((notice) => notice.key)).toEqual(['st.notice.truncated' /* N33: a cut list first */, 'st.notice.crViFailed', 'st.notice.crVi', 'st.notice.quarantine', 'st.notice.unvalued'])
    expect(stockNotices(null, false, null)).toEqual([])
    const lines = stockLines(ROWS, false, false)
    const folded = lines.find((line) => line.hides > 1)!
    const single = stockLines(ROWS, true, false).find((line) => line.hide !== null)!
    expect(adjustHeldKey(folded, canFor('warehouse'))).toBe('st.held.severalHides')
    expect(adjustHeldKey(single, canFor('warehouse'))).toBeNull()
    expect(adjustHeldKey(single, canFor('quality'))).toBe('st.held.noAdjust')
    expect(adjustHeldKey(null, canFor('warehouse'))).toBe('st.held.pickOne')
  })
})

describe('Stock every day (B-W2a-64): reservations per row, holds, as of a date, Put on hold', () => {
  const reserved = ROWS.map((row, index) => (index === 0 ? { ...row, reserved: row.onHand, available: '0.0000' } : { ...row, reserved: '0.0000' }))
  const keys: ReservedKey[] = [
    { siteId: SITE.id, itemId: ITEMS.leather.id, itemColourId: COLOURS.black.id, lotId: LOTS.nappa.id, reserved: '132.4000', reservations: 2, stale: 0 },
    { siteId: SITE.id, itemId: ITEMS.lining.id, itemColourId: COLOURS.black.id, lotId: null, reserved: '30.0000', reservations: 1, stale: 0 },
  ]

  it('places a lot’s and an any-lot reservation on its rows in place order; available is what is left', () => {
    const lines = visibleLines(reserved, base, false, new Set(), { reservations: keys })
    const nappaBin = lines.find((line) => line.lot?.id === LOTS.nappa.id && line.location.id === LOCATIONS.binA1.id)!
    const nappaCut = lines.find((line) => line.lot?.id === LOTS.nappa.id && line.location.id === LOCATIONS.cutting.id)!
    // The bin row holds the hide reserved whole (52,4) and the 80 ft² by area (bin before the cutting rack in place order).
    expect(nappaBin.reserved).toBeCloseTo(132.4, 4)
    expect(Number(nappaBin.available)).toBeCloseTo(257.8 - 132.4, 4)
    expect(nappaCut.reserved).toBe(0)
    const lining = lines.filter((line) => line.item.id === ITEMS.lining.id)
    expect(lining.map((line) => line.reserved)).toEqual([30, 0])
    expect(reservedPerUnit(lines).map((entry) => [entry.uom, entry.quantity]).sort()).toEqual([['FT2', '132.4000'], ['M', '30.0000']])
    expect(visibleLines(reserved, { ...base, tile: 'reserved' }, false, new Set(), { reservations: keys })).toHaveLength(2)
    // Without the reservations read, a hide's own reservation still shows.
    expect(visibleLines(reserved, base, false).find((line) => line.id === nappaBin.id)?.reserved).toBeCloseTo(52.4, 4)
  })

  it('says a key reserved beyond its free stock (never shown as free)', () => {
    const over = [...keys, { siteId: SITE.id, itemId: ITEMS.suede.id, itemColourId: COLOURS.grey.id, lotId: null, reserved: '6.0000', reservations: 1, stale: 0 }]
    expect(overReservedKeys(reserved, false, keys)).toBe(0)
    expect(overReservedKeys(reserved, false, over)).toBe(1)
    expect(stockNotices(null, false, null, 1)[0]).toMatchObject({ key: 'st.notice.overReserved', tile: 'reserved' })
  })

  it('a quality hold on a lot rides on its rows (the On hold view lists it); none as of a past date', () => {
    const holds = [holdOf(1, 'Lot', [LOTS.lining])]
    const lines = visibleLines(reserved, base, false, new Set(), { holds })
    expect(lines.filter((line) => line.hold !== null).map((line) => line.lot?.code)).toEqual(['LOT-D-000104', 'LOT-D-000104'])
    const past = ROWS.map((row) => ({ ...row, held: null, reserved: null, available: null }))
    const pastLines = stockLines(past, false, false)
    expect(pastLines.every((line) => line.held === null && line.reserved === null && line.available === null)).toBe(true)
  })

  it('the as-of instant in the address: a past UTC instant, else now', () => {
    const now = Date.parse('2026-10-30T09:00:00Z')
    expect(asOfParam('2026-09-30T21:59:59.999Z', now)).toBe('2026-09-30T21:59:59.999Z')
    expect(asOfParam('2026-11-30T21:59:59.999Z', now)).toBeNull()
    expect(asOfParam('30/09/2026', now)).toBeNull()
    expect(stockQueryString({ ...base, asOf: '2026-09-30T21:59:59.999Z' })).toBe('asOf=2026-09-30T21%3A59%3A59.999Z')
  })

  it('Put N lots on hold: each lot once, rows without a lot left out; who may and when', () => {
    const lines = stockLines(reserved, false, false)
    const picked = lines.filter((line) => line.lot?.id === LOTS.nappa.id || line.item.id === ITEMS.zip.id)
    const { subjects, leftOut } = holdSubjectsOf(picked)
    expect(subjects.map((subject) => [subject.code, subject.hides])).toEqual([['LOT-D-000101', 7]])
    expect(leftOut).toBe(1)
    const quality = dailyCan(['quality.holds.place'])
    expect(holdHeldKey(picked, quality, false)).toBeNull()
    expect(holdHeldKey(picked, dailyCan([]), false)).toBe('hold.held.noRight')
    expect(holdHeldKey(picked, quality, true)).toBe('hold.held.pastDate')
    expect(holdHeldKey(picked.filter((line) => line.lot === null), quality, false)).toBe('hold.held.noLot')
    expect(adjustHeldKey(stockLines(ROWS, true, false).find((line) => line.hide !== null)!, canFor('warehouse'), true)).toBe('st.held.pastDate')
  })
})

describe('Adjust stock (one dialog for Stock and Movements)', () => {
  const target: AdjustTarget = { siteId: SITE.id, siteCode: SITE.code, item: ITEMS.leather, colour: COLOURS.black, lot: LOTS.nappa, hide: { id: 'h1', code: 'HD-1' }, location: named(LOCATIONS.cutting), onHand: '31.2000' }

  it('holds the post with the missing field named, and previews the change', () => {
    const draft = blankDraft(target)
    expect(adjustChecks({ target, draft, withCost: false })).toEqual(['quantity', 'note'])
    expect(adjustChecks({ target, draft: { ...draft, quantity: '40', note: 'x' }, withCost: false })).toEqual(['tooMuch'])
    expect(adjustChecks({ target, draft: { ...draft, quantity: '1', note: 'x', unitCost: 'abc' }, withCost: true })).toEqual(['unitCost'])
    expect(adjustPreview({ target, draft: { ...draft, quantity: '1,5' } })).toMatchObject({ before: 31.2, after: 29.7, place: 'row' })
    expect(adjustPreview({ target, draft: { ...draft, direction: 'IN', locationId: 'other', quantity: '2' } })).toMatchObject({ before: null, after: null, delta: 2, place: 'other' })
  })

  it('asks how a number is meant that could be two, before anything is posted', () => {
    const says = (quantity: string, unitCost = '') => adjustChecks({ target, withCost: true, draft: { ...blankDraft(target), note: 'Counted again', quantity, unitCost } })
    expect(says('1,250')).toEqual(['quantity'])
    expect([says('1,5'), says('1.5000')]).toEqual([[], []])
    // A cost has up to six decimals, and the same doubt.
    expect([says('1', '0,123456'), says('1', '1.250'), says('1', '1,1234567')]).toEqual([[], ['unitCost'], ['unitCost']])
  })

  it('the request: the row’s key, a decrease at the row’s place, a cost only with the grain', () => {
    const draft = { ...blankDraft(target), quantity: '1,5', note: ' Bordo rovinato ', unitCost: '6,9' }
    expect(adjustBody({ target, draft, withCost: false })).toEqual({ siteId: SITE.id, itemId: ITEMS.leather.id, itemColourId: COLOURS.black.id, lotId: LOTS.nappa.id, hideId: 'h1', locationId: LOCATIONS.cutting.id, direction: 'OUT', quantity: '1.5', note: 'Bordo rovinato' })
    expect(adjustBody({ target, draft: { ...draft, direction: 'IN', locationId: 'bin' }, withCost: true })).toMatchObject({ direction: 'IN', locationId: 'bin', unitCost: '6.900000' })
    expect(adjustProblemKey('conflict', 'conflict', true)).toBe('adj.problem.notEnough')
    expect(adjustProblemKey('conflict', 'conflict', false)).toBe('adj.problem.changed')
    expect(adjustProblemKey('unavailable', 'x', false)).toBe('adj.problem.offline')
  })
})

describe('Movements: the address, the query, the running balance, the reversal', () => {
  it('a stock key reads the whole ledger by default; else the last 30 days', () => {
    expect(movesAddressOf(params('')).period).toBe('30d')
    expect(movesAddressOf(params(`lot=${LOTS.nappa.id}`)).period).toBe('all')
    const address = movesAddressOf(params(`site=s&item=i&reasons=ADJUSTMENT,NOPE&period=7d&note=with&reversed=yes&open=m`))
    expect(address).toMatchObject({ site: 's', item: 'i', reasons: ['ADJUSTMENT'], period: '7d', note: 'with', reversed: 'yes', open: 'm' })
    expect(movesQueryString(address)).toBe('site=s&item=i&reasons=ADJUSTMENT&period=7d&note=with&reversed=yes&open=m')
    expect(explainsFigure(address)).toBe(true)
    expect(explainsFigure(movesAddressOf(params('lot=l')))).toBe(false)
  })

  it('the API query: the period’s start, never an upper bound (the running balance holds)', () => {
    const now = new Date('2026-10-30T10:00:00Z')
    const query = ledgerQueryOf(movesAddressOf(params('reasons=SCRAP&note=without')), now, 'c1', 500)
    expect(query).toMatchObject({ reasons: ['SCRAP'], hasNote: false, reversed: null, cursor: 'c1', limit: 500, from: '2026-09-30T10:00:00.000Z' })
    expect(query.to).toBeUndefined()
    expect(ledgerQueryOf(movesAddressOf(params('lot=l')), now, null).from).toBeNull()
  })

  it('N33: the stock key and the older words show in the bar; several values and days go into its term; a tile keeps the rest', () => {
    const [leather, lining, lot, place] = [ITEMS.leather.id, ITEMS.lining.id, LOTS.nappa.id, LOCATIONS.cutting.id]
    const now = new Date('2026-10-30T10:00:00Z')
    const old = movesAddressOf(params(`item=${leather}&colour=${COLOURS.black.id}&lot=${lot}&reasons=SCRAP,COUNT&note=with`))
    expect(MOVE_BAR.term(old)).toBe(`material:${leather};lot:${lot};note:with;reason:SCRAP,COUNT`)
    // The same, written in the bar's term: one material is the stock key itself.
    expect(movesAddressOf(params(`f=${encodeURIComponent(`material:${leather};reason:SCRAP`)}`))).toMatchObject({ item: leather, reasons: ['SCRAP'], f: '', period: 'all' })
    // Several materials: no stock key any more, and the colour of the one before goes.
    const two = { ...old, ...MOVE_BAR.change(old, `material:${leather},${lining};lot:${lot};reason:SCRAP`) }
    expect(two).toMatchObject({ item: null, colour: null, lot, note: null, reasons: ['SCRAP'], f: `material:${leather},${lining}`, period: 'all' })
    expect(movesAddressOf(new URLSearchParams(movesQueryString(two)))).toEqual(two)
    expect(ledgerQueryOf(two, now, null)).toMatchObject({ lotId: lot, reasons: ['SCRAP'], f: `material:${leather},${lining}` })
    // Days asked open the whole ledger; taken out, the last 30 days again.
    const start = movesAddressOf(null)
    const days = { ...start, ...MOVE_BAR.change(start, `place:${place};date:last-week`) }
    expect(days).toMatchObject({ location: place, period: 'all' })
    const month = { ...start, ...MOVE_BAR.change(start, 'date:this-month') }
    expect([month.f, month.period, movesQueryString(month)]).toEqual(['date:this-month', 'all', 'f=date%3Athis-month'])
    expect({ ...month, ...MOVE_BAR.change(month, '') }).toEqual(start)
    // A tile takes its own fields out of the bar and leaves the rest; pressed again it is off.
    const tiled = { ...two, ...MOVE_BAR.tile({ ...two, f: `${two.f};date:today` }, 'reversals') }
    expect(tiled).toMatchObject({ reasons: [], reversed: 'yes', period: '30d', f: `material:${leather},${lining}` })
    expect(tileActive('reversals', tiled)).toBe(true)
    expect(MOVE_BAR.tile(tiled, 'reversals')).toMatchObject({ reversed: null, period: 'all' })
  })

  it('the running balance: the balance now less the deltas of the newer rows above', () => {
    const rows = [ledgerRow(3, { reason: 'ADJUSTMENT', delta: '-1.5000' }), ledgerRow(2, { reason: 'TRANSFER', delta: '0.0000' }), ledgerRow(1, { reason: 'RECEIPT', delta: '50.0000' })]
    expect([...runningBalances(rows, '48.5000')!.values()]).toEqual([48.5, 50, 50])
    expect(runningBalances(rows, null)).toBeNull()
  })

  it('B-W2a-64: the search and the write-offs filter go to the ledger; the Write-offs tile; when Write off may start', () => {
    const now = new Date('2026-10-30T10:00:00Z')
    const address = movesAddressOf(params('q= LOT-D-000105 &writeOffs=yes'))
    expect(address).toMatchObject({ q: 'LOT-D-000105', writeOffs: 'yes' })
    expect(movesQueryString(address)).toBe('q=LOT-D-000105&writeOffs=yes')
    expect(ledgerQueryOf(address, now, null)).toMatchObject({ q: 'LOT-D-000105', writeOffs: true })
    expect(ledgerQueryOf(movesAddressOf(null), now, null)).toMatchObject({ q: null, writeOffs: null })
    expect(tileFilter('writeOffs')).toMatchObject({ writeOffs: 'yes', period: '30d', reasons: [] })
    expect(tileActive('writeOffs', { ...movesAddressOf(null), writeOffs: 'yes' })).toBe(true)
    expect(tileActive('reversals', { ...movesAddressOf(null), reversed: 'yes', writeOffs: 'yes' })).toBe(false)
    expect(tileCount('writeOffs', { adjustments7d: 0, scraps30d: 4, counts30d: 0, reversals30d: 0, writeOffs30d: 2 })).toBe(2)
    expect(tileCount('writeOffs', { adjustments7d: 0, scraps30d: 4, counts30d: 0, reversals30d: 0 })).toBeNull()
    expect(writeOffHeldKey(movesAddressOf(params('site=s&item=i')), canFor('warehouse'))).toBeNull()
    expect(writeOffHeldKey(movesAddressOf(null), canFor('warehouse'))).toBe('wo.held.noKey')
    expect(writeOffHeldKey(movesAddressOf(params('site=s&item=i')), canFor('readOnly'))).toBe('wo.held.noRight')
  })

  it('the tiles are saved filters; the mirror swaps the places; a refusal in our words', () => {
    for (const tile of MOVE_TILES) if (tileFilter(tile)) expect(tileActive(tile, { ...movesAddressOf(null), ...tileFilter(tile)! })).toBe(true)
    expect(tileFilter('unvalued')).toBeNull()
    const move = ledgerRow(1, { reason: 'TRANSFER' })
    expect(mirrorOf(move)).toMatchObject({ from: move.to, to: move.from, baseQuantity: move.baseQuantity })
    expect(reverseProblemKey('conflict', 'conflict', true)).toBe('rev.problem.used')
    expect(reverseProblemKey('conflict', 'invalid_state', false)).toBe('rev.problem.notNow')
    // The work order's own reversal says why: a hide cut already, reversed meanwhile.
    expect(reverseProblemKey('conflict', 'conflict', true, 'ALREADY_CUT')).toBe('rev.problem.cut')
    expect(reverseProblemKey('conflict', 'conflict', true, 'MORE_THAN_AT_WORK_ORDER')).toBe('rev.problem.partBack')
    expect(reverseProblemKey('conflict', 'conflict', true, 'PART_OF_SUBSTITUTE')).toBe('rev.problem.substitute')
    expect(reverseProblemKey('conflict', 'conflict', true, 'REVERSED_ALREADY')).toBe('rev.problem.changed')
    expect(adjustKeyOf(movesAddressOf(params('site=s&item=i&lot=l')), null)).toMatchObject({ siteId: 's', itemId: 'i', lotId: 'l' })
    expect(adjustKeyOf(movesAddressOf(null), move)).toMatchObject({ siteId: SITE.id, itemId: ITEMS.leather.id, locationId: LOCATIONS.cutting.id })
  })
})

describe('an older issue or return is reversed from Movements', () => {
  it('Reverse is open on an issue, a return and a part of a hide that came back; never on a reversal, one reversed already, a receipt or an opening', () => {
    const can = { reverse: true }
    for (const reason of ['ISSUE', 'RETURN', 'REMNANT'] as const) {
      const move = ledgerRow(1, { reason })
      expect(isWorkOrderMove(move), reason).toBe(true)
      expect(reverseHeldKey(move, can), reason).toBeNull()
      // A count two people said yes to goes back as a whole, with two.
      expect(reverseHeldKey({ ...move, reason: 'COUNT', needsTwo: true }, can)).toBe('held.countOfTwo')
      expect(reverseHeldKey({ ...move, reversedById: uid('9999', 9) }, can), reason).toBe('held.alreadyReversed')
      expect(reverseHeldKey(move, { reverse: false }), reason).toBe('held.noReverse')
    }
    expect(reverseHeldKey(ledgerRow(1, { reason: 'RECEIPT' }), can)).toBe('held.fromReceipt')
    expect(reverseHeldKey(ledgerRow(1, { reason: 'OPENING' }), can)).toBe('held.opening')
    expect(isWorkOrderMove(ledgerRow(1, { reason: 'TRANSFER' }))).toBe(false)
  })

  it('it asks the work order\'s own reversal (it checks what is cut of a hide), every other move the ledger\'s', () => {
    const page = readFileSync(new URL('../moves/MovesPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('(isWorkOrderMove(current.move) ? reversePicked : reverseMove)(api, current.move.id,')
    const api = readFileSync(new URL('../../_shared/stock/api.ts', import.meta.url), 'utf8')
    expect(api).toContain('`/inventory/picking/moves/${seg(moveId)}/reverse`')
  })
})

const NAMESPACES = ['shell', 'lists', 'stock', 'warehouse-stock', 'warehouse-daily', 'photo-kit', 'records']
function render(screen: DesignScreen<unknown>, model: unknown, locale: (typeof LOCALES)[number]): string {
  const View = screen.view as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NAMESPACES) }, createElement(View, { model })))
}
const LEFT_KEY = /\b(?:st|mv|adj|rev|problem|live|common|uom|reason|quality|crVi|hideState|side|postedBy|wait|held|money|locationKind|evidence|asof|hold|wo|reserve|photo)\.[a-zA-Z_]+(?:\.[a-zA-Z_]+)*\b/
const PERMISSIONS = /\b(?:inventory\.stock\.view|quality\.holds\.place|inventory\.scrap|files\.upload)\b/g
const MONEY = /€|EUR\b/

describe('every design case draws in both languages with no key left on screen', () => {
  for (const screen of [stockScreen, movesScreen] as unknown as DesignScreen<{ role: string; page: { can: { cost: boolean } } }>[]) {
    it(`${screen.screen}: ${screen.cases.length} cases × it, en; no money without the cost grain`, () => {
      for (const item of screen.cases) {
        for (const locale of LOCALES) {
          const html = render(screen as DesignScreen<unknown>, item.model, locale).replace(PERMISSIONS, '')
          expect(html.length, `${screen.screen}/${item.id}`).toBeGreaterThan(200)
          expect(html.match(LEFT_KEY)?.[0] ?? null, `${screen.screen}/${item.id} (${locale})`).toBeNull()
          if (!item.model.page.can.cost) expect(html.match(MONEY)?.[0] ?? null, `${screen.screen}/${item.id} (${locale}) shows money`).toBeNull()
        }
      }
    })
  }

  it('the dynamic words exist in both languages', () => {
    for (const locale of LOCALES) {
      const messages = messagesFor(locale, ['stock', 'warehouse-stock'])
      const own = createTranslator(locale, messages['warehouse-stock']!)
      const shared = createTranslator(locale, messages.stock!)
      const has = (t: typeof own, key: string, count?: number) => expect(t(key, count === undefined ? undefined : { count }), `${locale}: ${key}`).not.toBe(key)
      for (const view of STOCK_VIEWS) has(own, `st.view.${view}`)
      // B-W2b-327: Below minimum's words are warehouse-depth's (stock/depth/depth.vitest.test.ts draws them).
      for (const tile of STOCK_TILES.filter((tile) => tile !== 'low')) has(own, `st.tile.${tile}`)
      for (const tracking of ['NONE', 'LOT', 'HIDE', 'SERIAL']) has(own, `st.tracking.${tracking}`)
      for (const check of ['quantity', 'tooMuch', 'note', 'unitCost', 'location']) has(own, `adj.held.${check}`)
      for (const period of PERIODS) has(own, `mv.period.${period}`)
      for (const tile of MOVE_TILES) {
        has(own, `mv.tile.${tile}`)
        has(own, `mv.tileHint.${tile}`)
      }
      for (const method of VALUATION_METHODS) has(own, `mv.method.${method}`)
      for (const reason of STOCK_MOVE_REASONS) has(shared, `reason.${reason}`)
      for (const key of ['mv.notice.writeOffHides', 'mv.notice.writeOffSeveral', 'mv.countOf']) has(own, key, 2)
      for (const key of ['st.notice.crVi', 'st.notice.crViFailed', 'st.notice.quarantine', 'st.notice.unvalued', 'st.notice.overReserved', 'st.notice.more', 'st.count', 'st.tileRows', 'st.reservations', 'st.holdLots', 'mv.countAll', 'mv.countLoaded', 'mv.notice.adjustSeveral']) has(own, key, 2)
      expect(stockRow({ item: ITEMS.zip, location: named(LOCATIONS.binA2) }).onHand).toBe('0.0000')
    }
  })
})

describe('"Move…" of one row', () => {
  it('a finished garment that lies loose goes by the window that asks which one it is; everything else as before', () => {
    const lot = { id: 'lot-1', code: 'SEED-L-1' } as never
    expect(movesAsGarment({ materialKind: 'FINISHED', lot: null, hide: null })).toBe(true)
    expect(movesAsGarment({ materialKind: 'FINISHED', lot, hide: null })).toBe(false)
    expect(movesAsGarment({ materialKind: 'TRIM', lot: null, hide: null })).toBe(false)
    expect(movesAsGarment({ lot: null, hide: null })).toBe(false)
  })
})
