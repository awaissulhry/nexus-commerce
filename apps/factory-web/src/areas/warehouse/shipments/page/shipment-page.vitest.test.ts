import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { shipment } from '../_demo/fixtures'
import { render } from '../../../../lib/record-thread/parts/testing'
import { designScreen as recordScreen } from '../record/fixtures'
import type { ShipmentRecordModel } from '../record/record-model'
import { ShipmentRecordView } from '../record/view/ShipmentRecordView'
import { boxesOf, eventsOf, PAGE_NS, papersLikely, stepsOf } from './model'
import { OnePageView, type OnePageModel } from './view/OnePageView'

/** One shipment on one page: where it is, what is in it, where it goes, its papers, what happened. Made-up data. */

const packed = shipment('PACKED')
const said = (steps: ReturnType<typeof stepsOf>) => steps.map((step) => `${step.key} ${step.state}${step.stops ? ` ${step.stops}` : ''}`)

describe('the four steps', () => {
  it('say where it is, what comes next, and what stops it', () => {
    expect(said(stepsOf(shipment('DRAFT'), 1))).toEqual(['made done', 'packed next', 'left later 1', 'arrived later'])
    expect(said(stepsOf(packed, 1))).toEqual(['made done', 'packed done', 'left next 1', 'arrived later'])
    expect(said(stepsOf(shipment('SHIPPED'), 0))).toEqual(['made done', 'packed done', 'left done', 'arrived next'])
    expect(said(stepsOf(shipment('CANCELLED'), 0)).filter((step) => step.includes('next'))).toEqual([])
  })
})

describe('what is in it, and what happened', () => {
  it('each kind of piece once in its box; what lies in none says so first', () => {
    const boxes = boxesOf(packed)
    expect(boxes.reduce((sum, box) => sum + box.pieces.reduce((inside, piece) => inside + piece.quantity, 0), 0)).toBe(packed.lines.reduce((sum, line) => sum + line.quantity, 0))
    expect(boxesOf({ ...packed, lines: packed.lines.map((line) => ({ ...line, parcelId: null })) })[0]).toMatchObject({ id: null, seq: null })
  })
  it('the newest first, with the delivery note', () => {
    const events = eventsOf({ createdAt: '2026-12-20T08:00:00.000Z', packedAt: '2026-12-21T09:00:00.000Z', shippedAt: null, deliveredAt: null, cancelledAt: null }, [{ number: '158/2026', at: '2026-12-21T09:00:00.000Z', annulledAt: null }])
    expect(events.map((event) => event.key)).toEqual(['note', 'packed', 'made'])
  })
  it('opened again: the first packing stays, and the annulled paper with its number', () => {
    const at = (time: string) => `2026-12-21T${time}:00.000Z`
    const events = eventsOf(
      { createdAt: at('08:00'), packedAt: at('11:00'), shippedAt: null, deliveredAt: null, cancelledAt: null, openedAgain: [{ packedAt: at('09:00'), at: at('10:00') }] },
      [{ number: '151/2026', at: at('11:00'), annulledAt: null }, { number: '150/2026', at: at('09:00'), annulledAt: at('10:00') }],
    )
    expect(events.map((event) => [event.key, event.number ?? null, event.at.slice(11, 16)])).toEqual([['note', '151/2026', '11:00'], ['packed', null, '11:00'], ['annulled', '150/2026', '10:00'], ['opened', null, '10:00'], ['note', '150/2026', '09:00'], ['packed', null, '09:00'], ['made', null, '08:00']])
  })
})

const drawn = (locale: 'en' | 'it', over: Partial<OnePageModel> = {}) =>
  renderToStaticMarkup(
    createElement(
      I18nProvider,
      { locale, messages: messagesFor(locale, [PAGE_NS, 'ds-words', 'record-sections', 'record-picture']) },
      createElement(OnePageView, { model: { shipment: packed, prefix: '/w/a', stops: 1, notes: [], tracking: { number: 'SEED-1', url: null }, expectedAt: null, papers: 'the papers', mayPrint: true, mayChange: true, busy: false, ...over } }),
    ),
  )

describe('as it is drawn', () => {
  it('no key shows as words, in both languages; every part leads on', () => {
    const [en, it] = [drawn('en'), drawn('it')]
    for (const words of ['Where it is', '1 paper is missing', 'What is in the boxes', 'Goes to', 'Print all', 'What happened', 'SEED-1', 'the papers']) expect(en).toContain(words)
    for (const words of ['Va a', 'Documenti', 'manca 1 documento']) expect(it).toContain(words)
    expect(en + it).not.toMatch(/\b(steps|boxes|to|papers|events|parts)\.[a-zA-Z]+/)
    expect(en).toContain('?tab=carrier')
  })
})

describe('while its papers are read', () => {
  const grey = (html: string) => [...html.matchAll(/class="nds-skel[^"]*" style="[^"]*height:(\d+)px/g)].map((found) => Number(found[1]))
  it('they have their most likely room, and the line under them comes with them', () => {
    const html = drawn('en', { papers: null })
    expect(grey(html)).toEqual([45, 45, 45])
    // The grey rows are seen; what stands after the mark is not, until the papers are here (lib/stand-still).
    expect(html).toMatch(/<div class="nds-card pad fw-stand-still">.*aria-busy="true">.*<\/div><span hidden="" class="fw-first-read"><\/span><p class="fw-spg-line is-more">/)
    expect(drawn('en')).not.toContain('fw-first-read')
    expect([papersLikely({ ddtRequired: true }), papersLikely({ ddtRequired: false })]).toEqual([3, 2])
  })
})

describe('its next step "Mark delivered"', () => {
  const { record } = recordScreen.cases.find((item) => item.id === 'shipped')!.model
  const head = (over: Partial<ShipmentRecordModel>) => render(createElement(ShipmentRecordView, { model: { ...record, ...over } })).match(/<span class="fw-rcf-primary">(.*?)<\/button>/)?.[1] ?? null
  it('has its place in the head until it is known where the goods go first', () => {
    expect(head({ mayArrive: true })).toMatch(/^<span class="fw-kept-place" aria-hidden="true" inert=""><button[^>]*tabindex="-1"[^>]*>Mark delivered$/)
    expect(head({ arrives: true })).toMatch(/^<button[^>]*>Mark delivered$/)
    expect(head({})).toBeNull()
    // Only while that is read: a read that failed keeps no place.
    expect(readFileSync(new URL('../record/ShipmentRecord.tsx', import.meta.url), 'utf8')).toContain('mayArrive: onItsWay && legs.legs === null && legs.problem === null,')
  })
})

describe('sent on from our warehouse', () => {
  it('says where it goes now, and from where it went on', () => {
    const to = { name: 'Demo Riders', line1: 'Made-up Street 4', line2: '', postalCode: '10115', city: 'Berlin', country: 'DE' }
    const html = drawn('en', { sentOn: { to, from: 'Milan warehouse', at: '2026-12-22T09:00:00.000Z' } })
    expect(html).toContain('Made-up Street 4, 10115 Berlin, DE')
    expect(html).toMatch(/Sent on from Milan warehouse on /)
  })
})

describe('a shipment that came back', () => {
  it('says when it left and when it was taken back, with why; without it nothing more', () => {
    const base = { createdAt: '2026-12-18T09:00:00.000Z', packedAt: '2026-12-20T09:00:00.000Z', shippedAt: null, deliveredAt: null, cancelledAt: null }
    const back = eventsOf({ ...base, cameBack: [{ at: '2026-12-22T09:00:00.000Z', leftAt: '2026-12-20T10:00:00.000Z', reason: 'The wrong box was marked' }] }, [])
    expect(back.map((event) => event.key)).toEqual(['back', 'left', 'packed', 'made'])
    expect(back[0]!.why).toBe('The wrong box was marked')
    expect(eventsOf(base, []).map((event) => event.key)).toEqual(['packed', 'made'])
  })
})
