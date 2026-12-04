import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../../../lib/record-thread/parts/testing'
import { OrderFilesBody } from '../../../lib/record-thread/files-view/view/FilesView'
import { portalFilesRead } from '../../../lib/record-thread/files-view/model'
import { orderFilesSchema } from './api'

/**
 * owr-s2-c6 (finish audit CHAT row 11, S2's part; S1's chatAt / usePortalChatAt landed with owr-s1-c6) — the portal's order files say
 * which chat message a file came with (the read's `inThread`, the customer's own shared messages only), and the Files tab's card of
 * such a file opens the order's chat at that message. P's "Show in the chat" in the viewer's foot (dl.js:80) comes with the portal
 * Files tab's move to the ONE viewer (F14, with "Zoom…"); the Overview's "Open big" opens a line's design file, which no message carries.
 */

const file = (id: string, name: string, inThread?: { messageId: string } | null) => ({
  id,
  name,
  kind: 'DOCUMENT',
  category: null,
  documentKind: null,
  documentWords: null,
  contentType: 'application/pdf',
  sizeBytes: 2048,
  versionNo: 1,
  at: '2026-11-12T10:00:00Z',
  from: { type: 'SalesOrder', id: 'o-alpha', label: 'Your order 12' },
  line: null,
  ...(inThread !== undefined ? { inThread } : {}),
})

const READ = {
  asOf: '2026-12-04T09:00:00Z',
  order: { id: 'o-alpha', customerRef: 'PO-7731', yourNumber: { seq: 12, words: { en: 'Your order 12', it: 'Il vostro ordine 12' } } },
  groups: [{ key: 'ORDER', words: { en: 'Order & thread', it: 'Ordine e conversazione' }, files: [file('f1', 'Sizes-2027.xlsx', { messageId: 'm-7' }), file('f2', 'Order sheet.pdf', null), file('f3', 'Old read.pdf')] }],
  total: 3,
}

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s2-c6: the portal order files — the chat message a file came with', () => {
  it('the read: inThread parsed (absent on an older answer: none) and carried to the body', () => {
    const parsed = orderFilesSchema.parse(READ)
    const files = portalFilesRead(parsed, 'Your order 12').groups.flatMap((group) => group.files)
    expect(files.map((one) => [one.id, one.inThread])).toEqual([
      ['f1', { messageId: 'm-7' }],
      ['f2', null],
      ['f3', null],
    ])
  })

  it('the card: "Open in the thread" only on the file a message carries, only when the page can open the chat', () => {
    const body = portalFilesRead(orderFilesSchema.parse(READ), 'Your order 12')
    for (const [locale, door] of [['en', 'Open in the thread'], ['it', 'Apri nel thread']] as const) {
      const wired = render(createElement(OrderFilesBody, { model: { read: body, problem: null, selected: [], canShare: false, face: 'customer' }, party: null, actions: { onOrderMessage: () => undefined } }), locale)
      expect(wired.split(door).length - 1, locale).toBe(1)
      const unwired = render(createElement(OrderFilesBody, { model: { read: body, problem: null, selected: [], canShare: false, face: 'customer' }, party: null, actions: {} }), locale)
      expect(unwired, locale).not.toContain(door)
    }
  })

  it('the page: the Files tab hands the door to the body; the order page opens the order’s chat at the message (S1’s chatAt)', () => {
    expect(read('./view/DocumentsTab.tsx')).toContain('onOrderMessage: actions?.onOrderMessage')
    const page = read('./OrderPage.tsx')
    expect(page).toContain('const chatAt = usePortalChatAt()')
    expect(page).toContain("onOrderMessage: (messageId: string) => chatAt({ type: 'SalesOrder', id, label: record ? orderNameOf(record.order, locale, t) : null }, messageId)")
  })
})
