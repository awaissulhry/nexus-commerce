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
const draw = (send: TaskRowState | null, tab: 'status' | 'request' = 'status', locale: 'en' | 'it' = 'en'): string =>
  renderToStaticMarkup(
    createElement(
      I18nProvider,
      { locale, messages: messagesFor(locale, [NS, 'portal', 'ds-words', 'lists']) },
      createElement(CaseRecordView, {
        model: { state: 'ready', case: { type: 'RETURN', record: returnRecord('AUTHORISED') }, tab, prefix: '/p/EXAMPLE', offlineSince: null, notice: null, photosHeld: null, fileHeld: null, labelHref: null, creditHeld: null, readsComplaints: false, dialog: null, send },
      }),
    ),
  )

describe('the goods wait to be sent back', () => {
  it('the press stands under the next step', () => {
    expect(draw(task())).toContain('Mark as sent')
    expect(draw(null)).not.toContain('fw-pret-send')
  })
  it('pressed: the page says it, and Undo takes it back while the server lets it', () => {
    const done = draw(task({ done: { canUndo: true } }))
    expect(done).toContain('Marked as sent')
    expect(done).toContain('Undo')
    expect(done).not.toContain('Mark as sent')
    expect(draw(task({ done: { canUndo: false } }), 'status', 'it')).toContain('Segnato come spedito')
    expect(draw(task({ done: { canUndo: false } }))).not.toContain('Undo')
  })
  it('it is this return\'s own request, and only one that the reader may answer', () => {
    const groups = [{ rows: [task({ id: 'other', href: '/p/EXAMPLE/open/ReturnAuthorisation/r2' }), task({ id: 'upload', kind: 'UPLOAD_DOCUMENT' }), task()] }]
    expect(sendTaskOf(groups, 'r1')?.id).toBe('t1')
    expect(sendTaskOf([{ rows: [task({ act: 'link' })] }], 'r1')).toBeNull()
    expect(sendTaskOf([], 'r1')).toBeNull()
  })
})
