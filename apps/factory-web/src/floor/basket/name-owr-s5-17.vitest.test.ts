import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { BasketRead, BasketRow } from './api'
import { basketRead, FRAME, STITCHING } from './fixtures'
import { BasketCard } from './home/view/BasketCard'
import { basketNameOf, deptOf, dockOf, elsewhereOf, qualityOf, stepBarOf, viewOf } from './model'
import { BasketPageView, type BasketPageViewModel } from './page/view/BasketPageView'
import { STEPS_READY } from './steps'
import { UndoBar } from './undo/view/UndoBar'

/**
 * owr-s5-17 group C (look row W-82 (4); design walk 82: the prototype names a basket "B-0405"; the printed card and page "B-0001J1",
 * production/prints/sheet.ts basketNoOf) — the floor SHOWS a basket by its name, "B-" and the running part of its card code, in the
 * head, the cards, the Undo bar and For you (and the leader's rows, the board, the Steps, Give and Late windows); the card CODE stays
 * what a scan reads, what opens the page and what is sent. Made-up codes.
 */

// fl8's help parts read the floor app: a page drawn alone draws their places empty.
vi.mock('./help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))

const CODE = 'BN-NZ-0001J1-4'
const draw = (element: ReactElement) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket']) }, element))
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const read = (): BasketRead => basketRead({ basket: { ...basketRead().basket!, code: CODE } })
const pageModel = (raw: BasketRead): BasketPageViewModel => {
  const v = viewOf(raw)!
  const dock = dockOf({ view: v, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality: qualityOf(v.quality, v.quality?.steps ?? []) })
  return {
    frame: { ...FRAME, title: 'Basket B-0001J1' },
    state: 'ready',
    refusal: null,
    read: raw,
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
    design: null,
    photo: null,
    online: true,
  }
}

describe('owr-s5-17 C: the basket\'s name — the print\'s rule', () => {
  it('"B-" and the running part of a card code (BN-<tag>-<ref>-<check>); a code of another shape stays as it is', () => {
    expect(basketNameOf('BN-NZ-0001J1-4')).toBe('B-0001J1')
    expect(basketNameOf('BN-7K-00003R-M')).toBe('B-00003R')
    expect(basketNameOf('SEED-BN-0002')).toBe('B-0002')
    expect(basketNameOf('B-0431')).toBe('B-0431')
    expect(basketNameOf('B0431')).toBe('B0431')
    expect(basketNameOf('A--')).toBe('A--')
  })
})

describe('owr-s5-17 C: the floor shows the name, never the card code', () => {
  it('the home\'s card: the name big; the code only in what the picture part is given', () => {
    const row: BasketRow = { bundleId: 'bnd-1', code: CODE, picture: null, customerCode: 'SEED-C1', step: { operationId: 'op-4', department: STITCHING }, state: 'WAITING', flags: { first: false, late: false, problem: false } }
    const html = draw(createElement(BasketCard, { row, locale: 'en', now: 0, newDesign: false, onOpen: () => undefined }))
    expect(html).toContain('<bdi class="fw-bkc-id">B-0001J1</bdi>')
    expect(html).not.toContain(`>${CODE}<`)
  })

  it('a size in words has its own line and leaves the number its room; a short size stays in the box at the end', () => {
    const card = (size: string): string => {
      const row: BasketRow = { bundleId: 'bnd-1', code: CODE, picture: null, customerCode: 'SEED-C1', step: { operationId: 'op-4', department: STITCHING }, state: 'WAITING', flags: { first: false, late: false, problem: false }, size }
      return draw(createElement(BasketCard, { row, locale: 'en', now: 0, newDesign: false, onOpen: () => undefined }))
    }
    expect(card('Made to measure')).toContain('<bdi class="fw-bkc-size">Made to measure</bdi>')
    expect(card('Made to measure')).not.toContain('fw-ck-size')
    for (const size of ['52', 'XXL', '38/32']) expect(card(size)).toContain('fw-ck-size')
    const id = readFileSync(join(process.cwd(), 'src/floor/basket/home/view/home.css'), 'utf8').match(/\.fw-bkc-id \{[^}]*\}/)![0]
    expect(id).not.toMatch(/ellipsis|nowrap|hidden/)
  })

  it('the basket page\'s head: the name, not cut on a phone (8 letters: no "long" look)', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(read()), onAction: () => undefined }))
    expect(html).toMatch(/<h1 class="fw-bk-id"><bdi>B-0001J1<\/bdi><\/h1>/)
    expect(html).not.toContain(`>${CODE}<`)
  })

  it('the Undo bar: the name', () => {
    const html = draw(createElement(UndoBar, { model: { entry: { kind: 'move', groupIds: ['group-1'], code: 'BN-NZ-0001J2-2', count: 1, from: deptOf(STITCHING, 'en'), to: null, toReady: true }, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(html).toContain('<bdi class="fw-bk-code">B-0001J2</bdi>')
    expect(html).not.toContain('BN-NZ-0001J2-2')
  })

  it('For you, the rows, the leader\'s rows and Who has what, the board, the Steps, Give and Late windows: the name', () => {
    // owr-s5-19 step 12: + the card's picture names the basket too (the shirt mark's number) — 5.
    expect(source('./home/view/ForYouList.tsx').match(/basketNameOf\(item\.code\)/g)).toHaveLength(5)
    expect(source('./home/view/BasketHomeView.tsx')).toContain('<bdi className="fw-bk-code">{basketNameOf(row.code)}</bdi>')
    // owr-s5-19 step 6: a Choose row hands the name to ChooseWords (bold, with 'label · n pieces' under it) and to its picture.
    expect(source('./steps/view/StepsWindowView.tsx')).toContain('<ChooseWords name={basketNameOf(basket.code)}')
    expect(source('./steps/view/StepsWindowView.tsx')).toContain('<bdi className="fw-bk-code">{name}</bdi>')
    expect(source('./steps/view/StepsWindowView.tsx')).toContain('{head.label ?? basketNameOf(head.code)}')
    // The leader's row and the Give card draw the name and the size in one part.
    expect(source('../leader/view/parts.tsx').match(/basketNameOf\(look\.code\)/g)).toHaveLength(1)
    expect(source('../leader/view/parts.tsx').match(/<RowCode look=\{look\}/g)).toHaveLength(2)
    // S5 N25 (pin moved): Who has what and Give to… draw PersonChips; the person window names each basket too.
    expect(source('../leader/view/parts.tsx')).toContain('<bdi>{basketNameOf(one.code)}</bdi>')
    expect(source('../leader/person/view/PersonSheetView.tsx')).toContain('const code = basketNameOf(basket.code)')
    expect(source('../board/view/BoardView.tsx')).toContain('{basketNameOf(card.code)}')
    expect(source('../leader/GiveWindow.tsx')).toContain("tl('give.title', { code: basketNameOf(from.code) })")
    expect(source('./leader/LateWindow.tsx')).toContain("tb('late.title', { code: basketNameOf(model.code) })")
  })

  it('the card code stays what is sent and what opens the page', () => {
    const page = source('./page/BasketPage.tsx')
    // owr-s5-ov-c2a (pin moved; C35): the Done's body is made first (a refused Done is sent again with it, under the same client id).
    expect(page).toContain("const body = { code: view.basket.code, workOrderOperationId: operationId, ...(counts ?? { good: garmentsHere(view.basket) }), ...kindReasonFor(operationId, 'report') }")
    expect(page).toContain('reportDone(api, queue, online, body,')
    expect(page).toContain("tb('page.title', { code: basketNameOf(view?.basket.code ?? code) })")
    expect(source('./home/view/BasketCard.tsx')).toContain('<BasketPic id={row.bundleId} code={row.code}')
  })
})
