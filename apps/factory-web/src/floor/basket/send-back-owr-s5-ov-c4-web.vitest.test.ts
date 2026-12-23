import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EVENT_CATALOGUE } from '@nexus/factory-domain/events/catalogue'
import type { ApiClient, HttpMethod, RequestOptions } from '../../lib/api/client'
import { CATALOGUE, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { moveBaskets } from './api'
import { QcCard } from './dock/QcCard'
import { atQuality, STITCHING } from './fixtures'
import { HOME_LIVE_TYPES, homeReadsAgainOn } from './home/live'
import { deptOf, dockOf, qualityOf, viewOf, type DockInput } from './model'
import { STEPS_READY } from './steps'

/**
 * owr-s5-ov-c4-web (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C41; P/floor.js:69 the quality card at Quality, P/fplus.js:126 "Not
 * good: send back to ‹step›", P/core.js:586; main's yes of 2026-12-04) — the floor's quality inspector sends a basket back. Nothing new is
 * drawn: PR 1's read gives the inspector (no floor.lead, no production.baskets.route; moves baskets and records inspections) `can.moveBack`
 * at a quality step, and the phone's quality card draws its one "Not good: send back" button, which sends a move BACK with REDO. The team
 * leader is told: production.basket_sent_back reads the homes again — the workers' (BasketHome) AND the team leader's (LeaderHome). Made-up
 * data.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const draw = (element: ReactElement) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket']) }, element))
const en = CATALOGUE.en['floor-basket']!

// The inspector's read at Quality (PR 1's read.ts): can.moveBack, never can.route — atQuality's own `can` is exactly that.
const inspector = atQuality(8)
const input = (extra: Partial<DockInput> = {}): DockInput => {
  const view = viewOf(inspector)!
  return { view, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality: qualityOf(view.quality, view.quality?.steps ?? []), ...extra }
}

describe('owr-s5-ov-c4-web (C41) — the inspector\'s basket at Quality', () => {
  it('the read: can.moveBack without the route right; the dock (no floor.lead) offers the send back to the step before', () => {
    expect(inspector.can).toMatchObject({ moveBack: true, route: false })
    expect(dockOf(input())).toMatchObject({ kind: 'working', main: 'passed', back: { operationId: 'op-4' } })
  })

  it('the quality card draws ONE "Not good: send back to Stitching" for it', () => {
    const view = viewOf(inspector)!
    const card = draw(createElement(QcCard, { model: { steps: view.quality?.steps ?? [], progress: qualityOf(view.quality, view.quality?.steps ?? [])!, back: { dept: deptOf(STITCHING, 'en'), name: STITCHING.name }, busy: false }, onAction: () => undefined }))
    const words = en['dock.sendBack']!.replace('{dept}', deptOf(STITCHING, 'en')!.shortName)
    expect(card.split(words).length - 1).toBe(1)
  })

  it('the page sends a move BACK with REDO (the API takes it as the quality send back), online first as every move', async () => {
    const page = read('./page/BasketPage.tsx')
    // One word first ("Not good: what is wrong?"), then the move with that word as its note.
    expect(page).toContain("case 'sendBack':\n        return back ? setNotGood('words') : undefined")
    expect(page).toContain("case 'notGood':\n        return void move('BACK', action.to.operationId, action.note, action.to.dept)")
    expect(page).toContain("...(kind === 'BACK' ? { reason: 'REDO' as const, ...(faultNote ? { note: faultNote } : {}) } : {})")
    const writes: { path: string; body: unknown }[] = []
    const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
      if (method === 'GET') return {} as T // the CSRF read before a write
      writes.push({ path, body: options.body })
      return (options.schema ? options.schema.parse({ groupId: 'grp-9', moved: 1, stay: 0, stayWords: [] }) : {}) as T
    }
    const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => { throw new Error('no files here') } }
    const queue = { enqueue: async () => { throw new Error('online: nothing is kept') } }
    await moveBaskets(api, queue, true, { bundleIds: ['bnd-0431'], toOperationId: 'op-4', kind: 'BACK', reason: 'REDO' })
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ path: '/production/baskets/move', body: { bundleIds: ['bnd-0431'], toOperationId: 'op-4', kind: 'BACK', reason: 'REDO' } })
  })
})

describe('owr-s5-ov-c4-web (C41) — the team leader is told', () => {
  it('production.basket_sent_back is a home type, declared, and the floor receives it (floor.work)', () => {
    expect(HOME_LIVE_TYPES).toContain('production.basket_sent_back')
    expect(homeReadsAgainOn('production.basket_sent_back')).toBe(true)
    expect(EVENT_CATALOGUE.get('production.basket_sent_back', 1).live?.floor).toBe('floor.work')
  })

  it('the team leader\'s home (LeaderHome) reads its lists again on the workers\' home types and more (one line each)', () => {
    const line = 'useLiveChanges({ onChange: (change) => (homeReadsAgainOn(change.type) ? void read() : undefined), onReconnect: () => void read() }, Boolean(person) && online)'
    // owr-a-gh2 (pin moved; glitch hunt A2): the leader's line reads the leader's list (the home types + the team's calls and gives).
    expect(read('../leader/LeaderHome.tsx')).toContain(line.replace('homeReadsAgainOn', 'leaderReadsAgainOn'))
    expect(read('./home/BasketHome.tsx')).toContain(line)
    expect(read('./home/BasketStart.tsx')).toContain("me?.permissions.includes('floor.lead') ? <LeaderHome /> : <BasketHome />")
  })
})
