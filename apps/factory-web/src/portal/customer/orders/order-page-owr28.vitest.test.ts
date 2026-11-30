import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { OrderFilesBody } from '../../../lib/record-thread/files-view/view/FilesView'
import { orderSectionsOf, portalFilesRead } from '../../../lib/record-thread/files-view/model'
import { withGroupWords } from './files-tab'

/**
 * owr-s2-28 (look round 3, LF2/look/S2.md § "Real-side round 3" › Batch C + the re-check on 4b70be85c2) — the portal order page and the
 * New order window as the prototype draws them (P/files.js FILE_GROUPS, P/rec.js waitingOf / waitingGroups / changesWindow /
 * agreementOf, P/portal.js composeWin). Made-up data only. Written, run through heavy.sh with the touched folders.
 */

// ── M-40 Files: the deposit invoice is no shipment ─────────────────────────────────────────────────────────────────────────────────
describe('M-40 Files — an invoice of the order sits in "Invoices & credit notes", never under "Shipments" (P/files.js FILE_GROUPS money)', () => {
  const file = (id: string, name: string, documentKind: string | null, documentWords: { it: string; en: string } | null, from: { type: string; id: string; label: string | null }) => ({
    id,
    name,
    kind: 'DOCUMENT',
    category: null,
    documentKind,
    documentWords,
    contentType: name.endsWith('.xml') ? 'application/xml' : 'application/pdf',
    sizeBytes: 4096,
    versionNo: 1,
    at: '2026-10-29T10:00:00Z',
    from,
    line: null,
  })
  // The server's read after owr-s2-28: FINANCE entries in their own group (the order is what an invoice is for: `from.type` SalesOrder).
  const READ = {
    order: { id: 'o-alpha' },
    groups: [
      { key: 'ORDER', words: { en: 'Order & thread', it: 'Ordine e conversazione' }, files: [file('f1', 'Sizes-order-7.xlsx', null, null, { type: 'SalesOrder', id: 'o-alpha', label: '#7' })] },
      { key: 'SHIPMENTS', words: { en: 'Shipments', it: 'Spedizioni' }, files: [file('f2', 'DDT-2026-0144.pdf', 'DDT', { en: 'Delivery note (DDT)', it: 'DDT' }, { type: 'Shipment', id: 's1', label: null })] },
      { key: 'INVOICES', words: { en: 'Invoices & credit notes', it: 'Fatture e note di credito' }, files: [file('f3', 'IT00000000001_00001.xml', 'DEPOSIT_INVOICE', { en: 'Deposit invoice', it: 'Fattura di acconto' }, { type: 'SalesOrder', id: 'o-alpha', label: '#7' })] },
      { key: 'RETURNS', words: { en: 'Returns & complaints', it: 'Resi e reclami' }, files: [] },
    ],
    total: 3,
  }
  const read = portalFilesRead(READ, 'Your order 7')

  it('the sections: Your order · Shipments · Invoices & credit notes — the deposit invoice in the last, the DDT alone under Shipments', () => {
    const sections = orderSectionsOf(read, 'customer')
    expect(sections.map((section) => section.key)).toEqual(['ORDER', 'SHIPMENTS', 'INVOICES'])
    expect(sections.find((section) => section.key === 'SHIPMENTS')!.blocks.flatMap((block) => block.files).map((one) => one.id)).toEqual(['f2'])
    expect(sections.find((section) => section.key === 'INVOICES')!.blocks.flatMap((block) => block.files).map((one) => one.id)).toEqual(['f3'])
    // The web's own words for both (OWN_WORDS_GROUPS), never the read's.
    expect(sections.find((section) => section.key === 'INVOICES')!.words).toBeNull()
  })

  it('drawn in both languages: the group heads in the design’s words, the invoice under its own head', () => {
    for (const locale of ['en', 'it'] as const) {
      const named = withGroupWords(read, (key) => (key === 'ORDER' ? (locale === 'en' ? 'Your order' : 'Il vostro ordine') : key))
      const html = render(createElement(OrderFilesBody, { model: { read: named, problem: null, selected: [], canShare: false, face: 'customer' }, party: null, actions: {} }), locale)
      const text = textOf(html)
      const shipments = text.indexOf(locale === 'en' ? 'Shipments' : 'Spedizioni')
      const invoices = text.indexOf(locale === 'en' ? 'Invoices & credit notes' : 'Fatture e note di credito')
      expect(shipments, 'Shipments head').toBeGreaterThan(-1)
      expect(invoices, 'Invoices head').toBeGreaterThan(shipments)
      // The invoice comes after its own head, the DDT before it.
      expect(text.indexOf('IT00000000001_00001.xml')).toBeGreaterThan(invoices)
      expect(text.indexOf('DDT-2026-0144.pdf')).toBeGreaterThan(shipments)
      expect(text.indexOf('DDT-2026-0144.pdf')).toBeLessThan(invoices)
      expect(text).not.toContain(locale === 'en' ? 'Shipments & invoices' : 'Spedizioni e fatture')
    }
  })
})
