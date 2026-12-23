import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { TaskRowState } from '../../shell/view/TasksView'
import { returnRecord } from './design-data'
import { NS, sendTaskOf } from './model'
import { CaseRecordView } from './view/CaseRecordView'

/** "Mark as sent" on the return's own page, where the mail leads: the same request as on Home, with its Undo. Made-up data. */
const task = (over: Partial<TaskRowState> = {}): TaskRowState => ({ id: 't1', kind: 'SEND_GOODS_BACK', title: 'Send back return #4', verb: 'Mark as sent', record: '#4', askedBy: null, due: null, act: 'inline', href: '/p/EXAMPLE/open/ReturnAuthorisation/r1#task%3At1', ...over })
const draw = (send: TaskRowState | null, stage: 'AUTHORISED' | 'RECEIVED' = 'AUTHORISED', locale: 'en' | 'it' = 'en'): string =>
  renderToStaticMarkup(
    createElement(
      I18nProvider,
      { locale, messages: messagesFor(locale, [NS, 'portal', 'ds-words', 'lists']) },
      createElement(CaseRecordView, {
        model: { state: 'ready', case: { type: 'RETURN', record: returnRecord(stage) }, tab: 'status', prefix: '/p/EXAMPLE', offlineSince: null, notice: null, photosHeld: null, fileHeld: null, labelHref: null, creditHeld: null, readsComplaints: false, dialog: null, send },
      }),
    ),
  )

describe('the goods wait to be sent back', () => {
  it('the press stands under the next step', () => {
    expect(draw(task())).toContain('Mark as sent')
    expect(draw(null)).not.toContain('fw-pret-send')
    // The goods are here already: nothing to say any more, though the request is still read as open.
    expect(draw(task(), 'RECEIVED')).not.toContain('Mark as sent')
  })
  it('pressed: the page says it, and Undo takes it back while the server lets it', () => {
    const done = draw(task({ done: { canUndo: true } }))
    expect(done).toContain('Marked as sent')
    expect(done).toContain('Undo')
    expect(done).not.toContain('Mark as sent')
    expect(draw(task({ done: { canUndo: false } }), 'AUTHORISED', 'it')).toContain('Segnato come spedito')
    expect(draw(task({ done: { canUndo: false } }))).not.toContain('Undo')
  })
  it('it is this return\'s own request, and only one that the reader may answer', () => {
    const groups = [{ rows: [task({ id: 'other', href: '/p/EXAMPLE/open/ReturnAuthorisation/r2' }), task({ id: 'upload', kind: 'UPLOAD_DOCUMENT' }), task()] }]
    expect(sendTaskOf(groups, 'r1')?.id).toBe('t1')
    expect(sendTaskOf([{ rows: [task({ act: 'link' })] }], 'r1')).toBeNull()
    // Pressed here: it cannot be pressed again, and its Undo stays.
    expect(sendTaskOf([{ rows: [task({ act: 'link', done: { canUndo: true } })] }], 'r1')?.done).toEqual({ canUndo: true })
    expect(sendTaskOf([{ rows: [task({ act: 'link', done: null })] }], 'r1')).toBeNull()
    expect(sendTaskOf([], 'r1')).toBeNull()
  })
})

describe('a repaired garment left', () => {
  const SENT = { en: 'Sent back to you on 23 Dec', it: 'Rispedito a voi il 23 dic' }
  const page = (repairs: { id: string | null; sentBack: string | null }[], sentBack: { en: string; it: string } | null, locale: 'en' | 'it' = 'en'): string => {
    const record = returnRecord('INSPECTED')
    const inspection = [{ ...record.progress.inspection[0]!, outcome: { code: 'REPAIR', words: { en: 'x', it: 'x' } }, repairs, sentBack }]
    return renderToStaticMarkup(
      createElement(
        I18nProvider,
        { locale, messages: messagesFor(locale, [NS, 'portal', 'ds-words', 'lists']) },
        createElement(CaseRecordView, { model: { state: 'ready', case: { type: 'RETURN', record: { ...record, progress: { ...record.progress, inspection } } }, tab: 'status', prefix: '/p/EXAMPLE', offlineSince: null, notice: null, photosHeld: null, fileHeld: null, labelHref: null, creditHeld: null, readsComplaints: false, dialog: null } }),
      ),
    )
  }
  it('the page says when, and leads to the repair', () => {
    const left = page([{ id: 'rep-1', sentBack: '2026-12-23' }], SENT)
    expect(left).toContain(SENT.en)
    expect(left).toContain('href="/p/EXAMPLE/returns/repairs/rep-1"')
    expect(left).not.toContain('Nothing yet.')
    expect(page([{ id: 'rep-1', sentBack: '2026-12-23' }], SENT, 'it')).toContain(SENT.it)
  })
  it('two garments of one line: the way to each of them, and where each one is', () => {
    const both = page([{ id: 'rep-1', sentBack: null }, { id: 'rep-2', sentBack: '2026-12-23' }], { en: '1 of 2 sent back to you, the last one on 23 Dec', it: 'x' })
    for (const words of ['1 of 2 sent back to you', '/returns/repairs/rep-1', '/returns/repairs/rep-2', '(1/2): Repair: with us', '(2/2): Sent back to you on']) expect(both).toContain(words)
  })
  it('still with us: the way is there too; no repair, or a reader without the way: nothing is said', () => {
    expect(page([{ id: 'rep-1', sentBack: null }], null)).toContain('Repair: with us')
    expect(page([], null)).not.toContain('/returns/repairs/')
    expect(page([{ id: null, sentBack: null }], null)).not.toContain('/returns/repairs/')
  })
})
