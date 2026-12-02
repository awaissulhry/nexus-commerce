import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { draftViewOf, headerDraftOf } from '../../../../lib/order-draft/model'
import { DRAFT_NS } from '../../../../lib/order-draft/words'
import { DraftPage, type DraftPageModel } from '../../../../lib/order-draft/view/DraftPage'
import { textOf } from '../../../../lib/record-thread/parts/testing'
import { kindsRecord, TODAY } from '../../../../portal/customer/neworder/design-data'

// owr-s2-fl6 (full list row 9's named gap, the Owner's yes 2026-12-02; prototype rec.js:385 "Add a column…" / "Columns · n…" on any office
// order it may edit, oplus.js:100-119 the window): the office DRAFT page's lines get the customer's own columns door — the same window,
// port and handlers as the Sent lines (owr-s2-fl2), for orders.manage (the server's officeAddLineWriter for a DRAFT).

function officeDraft(over: Partial<DraftPageModel> = {}): string {
  const record = kindsRecord({ request: { subject: 'Race team kit for 2027' } })
  const model: DraftPageModel = {
    draft: draftViewOf(record),
    today: TODAY,
    header: headerDraftOf(record.request),
    headerErrors: {},
    save: { kind: 'idle' },
    writeHeld: null,
    addAddressHeld: null,
    problem: null,
    stale: false,
    notice: null,
    offlineSince: null,
    pending: false,
    styles: [],
    saving: [],
    uploads: [],
    keys: [],
    ...over,
  }
  return textOf(renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [DRAFT_NS, 'ds-words']) }, createElement(DraftPage, { kind: 'office', model }))))
}

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-s2-fl6 — "Add a column…" on the office DRAFT page (prototype rec.js:385)', () => {
  it('the door shows on a Draft for a writer (columnsDoor), and not without it', () => {
    expect(officeDraft({ columnsDoor: true })).toMatch(/Add a column…|Columns · \d+…/)
    expect(officeDraft({ columnsDoor: false })).not.toMatch(/Add a column…|Columns · \d+…/)
    expect(officeDraft()).not.toMatch(/Add a column…|Columns · \d+…/)
  })

  it('the draft form joins the own-columns handlers to the products-table actions (as SentLines does)', () => {
    const page = read('../../../../lib/order-draft/view/DraftPage.tsx')
    expect(page).toContain('ownColumns?: Pick<OrderLinesActions, \'onOwnValue\' | \'onColumns\'>')
    expect(page).toContain('const lines = actions?.lines ?? (fromTable ? { ...fromTable, ...(actions?.ownColumns ?? {}) } : undefined)')
  })

  it('the office page opens it on a DRAFT for orders.manage only, through the Sent lines\' ONE window and port', () => {
    const view = read('./view/OfficeDraftView.tsx')
    expect(view).toContain('columnsDoor: model.draftColumns === true')
    expect(view).toContain('ownColumns: actions?.ownColumns')
    const host = read('./OfficeDraftPage.tsx')
    expect(host).toContain("draftColumns: record?.request.status === 'DRAFT' && manages,")
    // ONE window and port for both (row 9's): the page mounts OwnColumnsWindow once.
    expect(host.match(/<OwnColumnsWindow/g)).toHaveLength(1)
  })
})
