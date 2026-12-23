import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Locale } from '../../lib/i18n/locales'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { basketReadSchema, type BasketRead } from './api'
import { basketRead, FRAME, route, STITCHING } from './fixtures'
import { deptOf, dockOf, elsewhereOf, qualityOf, stepBarOf, viewOf, type BasketView } from './model'
import { BasketPageView, type BasketPageViewModel } from './page/view/BasketPageView'
import { STEPS_READY } from './steps'

/** A garment that came back, on the phone of who mends it: its page says "Repair", what is wrong and what to do; done, it goes back with its repair, not with an order. */
vi.mock('./help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))

const pageModel = (read = basketRead(), extra: Partial<BasketPageViewModel> = {}): BasketPageViewModel => {
  const v: BasketView = viewOf(read)!
  const quality = qualityOf(v.quality, v.quality?.steps ?? [])
  const dock = dockOf({ view: v, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality })
  return {
    frame: { ...FRAME, title: 'Basket B-0431' },
    state: 'ready',
    refusal: null,
    read,
    view: v,
    bar: stepBarOf(v, 'en'),
    readAt: 0,
    speechLang: 'en-GB',
    scanned: false,
    leader: false,
    stepsReady: STEPS_READY,
    helpReady: true,
    designWords: null,
    designPending: false,
    elsewhere: elsewhereOf(v),
    dock: { dock, next: deptOf(v.next.department, 'en'), here: deptOf(STITCHING, 'en'), canAsk: true, busy: false, problem: null },
    qc: null,
    stepsOpen: false,
    askOpen: false,
    photo: null,
    online: true,
    accessAsked: false,
    ...extra,
  }
}
const REPAIR = { number: 'REP-0007', problem: 'Test: the seam at the left knee is open', workWanted: 'Test: close it, the same thread' }
const repaired = (repair: NonNullable<BasketRead['basket']>['repair'], extra: Partial<BasketRead> = {}): BasketRead => {
  const read = basketRead(extra)
  return basketReadSchema.parse({ ...read, basket: { ...read.basket, repair } })
}
const page = (read: BasketRead, locale: Locale = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) }, createElement(BasketPageView, { model: pageModel(read), onAction: () => undefined })))
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')

describe('a repair on the phone', () => {
  it('says that it is one, what is wrong and what to do', () => {
    const text = page(repaired(REPAIR))
    for (const words of ['Repair', 'What is wrong:', REPAIR.problem, 'What to do:', REPAIR.workWanted]) expect(text, words).toContain(words)
    expect(page(repaired(REPAIR), 'it')).toContain('Che cosa non va:')
  })
  it('an alteration of a fitting: what to do stands on the printed sheet, so nothing of it stands here', () => {
    expect(page(repaired({ ...REPAIR, workWanted: null }))).not.toContain('What to do:')
  })
  it('its last step done: "Repair done", never "Ready to ship"', () => {
    const over = { route: { own: false, addable: [], steps: route(6) }, place: { operationId: null, how: 'SCANS' as const, waitingFirst: false }, next: { operationId: null, department: null } } as unknown as Partial<BasketRead>
    const text = page(repaired(REPAIR, over))
    expect(text).toContain('Repair done')
    expect(text).not.toContain('Ready to ship')
    expect(page(basketRead(over))).toContain('Ready to ship')
  })
  it('any other basket says nothing of a repair; an older server neither', () => {
    expect(page(basketRead())).not.toContain('Repair')
  })
})
