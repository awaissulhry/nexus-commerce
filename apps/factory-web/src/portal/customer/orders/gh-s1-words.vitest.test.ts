import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { approvalPageSchema } from './api'
import { orderRecord } from './design-data'
import { DesignWindowBody, type DesignWindowModel } from './view/DesignWindow'

// gh-s1-words (glitch hunt 12-07, lane S1): the portal's design window shows what the yes is about (E10); a design change's files area
// says the uploads are closed before any drop (E11).
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const model = (over: Partial<DesignWindowModel> = {}): DesignWindowModel => ({ state: 'ready', head: 'Your order 12 · Race suits 2027', lines: orderRecord().lines, sheets: null, step: 'look', words: '', name: '', held: null, problem: null, busy: false, ...over })

describe('E10: the design window shows the request’s own files and question', () => {
  it('the approval page keeps the files the API sends (none: an empty list)', () => {
    const page = { request: { id: 'r', kind: 'ARTWORK', question: 'Is order 12’s design right?', dueAt: '2026-12-10', status: 'OPEN', answer: null, version: 1 }, content: { revisedOrder: null }, may: { answer: true, withChanges: true, held: null } }
    expect(approvalPageSchema.parse(page).files).toEqual([])
    expect(approvalPageSchema.parse({ ...page, files: [{ id: 'f1', originalName: 'mockup.pdf', contentType: 'application/pdf', sizeBytes: 1200 }] }).files).toHaveLength(1)
  })
  it('the window draws "What you are asked to approve", the question and each file, above the lines (en + it)', () => {
    const asked = { question: 'Is order 12’s design right?', files: [{ id: 'f1', name: 'mockup.pdf' }] }
    const text = textOf(render(createElement(DesignWindowBody, { model: model({ asked }) })))
    expect(text).toContain('What you are asked to approve')
    expect(text).toContain('Is order 12’s design right?')
    expect(text).toContain('mockup.pdf')
    expect(text).toContain('Each line of the order, as it is made')
    expect(textOf(render(createElement(DesignWindowBody, { model: model({ asked }) }), 'it'))).toContain('Che cosa vi chiediamo di approvare')
    expect(textOf(render(createElement(DesignWindowBody, { model: model({ asked: { question: 'x', files: [] } }) })))).not.toContain('What you are asked to approve')
  })
  it('the page reads the request’s pictures and PDFs with the lines’ pages', () => {
    // owr-s1-r5-4b (pins moved): the window's files come from the ONE hook (use-design-window), read with the lines' pages.
    const page = read('./OrderPage.tsx')
    expect(page).toContain('    ...design.askedFiles,')
    const hook = read('./use-design-window.ts')
    expect(hook).toContain('askedFiles: dialog?.page ? dialog.page.files.filter((file) => drawableAsked(file.contentType)).map((file) => file.id) : [],')
    expect(hook).toContain("export const drawableAsked = (contentType: string): boolean => contentType.startsWith('image/') || contentType === 'application/pdf'")
  })
})

describe('E11: a design change’s files area reads the uploads’ gate', () => {
  it('read when the ask opens; a closed gate says its words before any drop; unread stays open', () => {
    const page = read('./OrderPage.tsx')
    expect(page).toContain("const designAsk = dialog?.kind === 'ask' && dialog.ask === 'DESIGN'")
    expect(page).toContain('fetchRequestsOpen(api, abort.signal)')
    expect(page).toContain('open: filesGate?.open ?? true, // gh-s1-words (E11)')
    expect(page).toContain('closedWords: filesGate && !filesGate.open ? filesGate.words : null,')
  })
})

describe('A16 · E13: the office order page', () => {
  it('A16: Copy the number says it went, or that it did not (en + it)', () => {
    const view = read('../../../areas/sales/orders/record/view/OrderRecordView.tsx')
    expect(view).toContain("const said = (ok: boolean) => toast(ok ? t('action.copiedNumber', { number: order.number }) : t('action.copyFailed'), ok ? 'success' : 'danger')")
    expect(view).not.toContain('writeText(order.number).catch(() => undefined)')
    for (const language of ['en', 'it']) {
      const words = read(`../../../../messages/${language}/orders.json`)
      expect(words, language).toContain('"copiedNumber": "{number} ')
      expect(words, language).toContain('"copyFailed": "')
    }
  })
  it('E13: Italian says "grafica" for the design, one word throughout the agreement', () => {
    const it = read('../../../../messages/it/order-record-flow.json')
    expect(it).not.toContain('Il design attende')
    expect(it).toContain('"design": "La grafica attende l’approvazione"')
    expect(it).toContain('"chat": "Modifica della grafica: apri la chat"')
  })
})
