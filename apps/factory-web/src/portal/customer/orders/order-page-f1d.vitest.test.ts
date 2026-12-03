import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { QUIET_LINE_KEYS } from '@nexus/factory-domain/threads/quiet-lines'
import type { ApiClient } from '../../../lib/api/client'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import type { OrderDraftPort } from '../../../lib/order-draft/api-port'
import type { DraftRecord } from '../../../lib/order-draft/schema'
import { render } from '../../../lib/record-thread/parts/testing'
import { officeQuietLineOf, quietLineOf } from '../../../lib/record-thread/partner/quiet'
import { noticeBodyOf } from './money'
import { designScreen as recordScreen } from './record/fixtures'
import { draftOf } from './request/fixtures'
import { useRequestLines, type RequestLinesInput } from './request-lines'

/**
 * owb-f1d — the fix round's four extra items on the order page: (1) the order docks no conversation anywhere (its design cases too; the
 * band's Chat, "Ask a question" and an old `?tab=messages` open the top bar's panel); (2) a Draft's lines change in place on the request
 * page (A's ONE table through the draft's port; the New order window stays a door); (3) "I paid" takes the customer's own proof file;
 * (4) a quiet line in the OFFICE feed names the person (`event.who`), the portal never does.
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('owb-f1d item 1 — the order page docks no conversation; the band’s Chat is its door', () => {
  it('no order design case docks a conversation; a case about the conversation draws the Chat panel open instead', () => {
    for (const entry of recordScreen.cases) {
      const html = render(createElement(recordScreen.view, { model: entry.model }), 'en')
      expect(html, entry.id).not.toContain('fw-prf-dock')
    }
    expect(recordScreen.cases.map((entry) => entry.id)).not.toContain('th-275-narrow')
    expect(read('./view/CustomerCase.tsx')).toContain('<ChatPanelView model={{ open: true, record: {')
  })

  it('"Ask a question" and an old `?tab=messages` open the panel at the page’s chat (never a dead link to the same page)', () => {
    const shell = read('../../shell/PortalShell.tsx')
    expect(shell).toContain('if (record && band?.chat && band.chat.type === record.type && band.chat.id === record.id) {')
    expect(shell).toContain('if (!portalArrivalOf(window.location.search, window.location.hash).openThread) return')
    expect(shell).toContain('setChat(chatOpensAt(chatHere))')
  })
})

describe('owb-f1d item 2 — a Draft’s lines change in place (A’s ONE table, the draft’s port)', () => {
  const fakePort = (record: DraftRecord) => {
    const answer = vi.fn(async () => record)
    const port = { read: answer, header: answer, changeLine: answer, removeLine: answer, addCustomLine: answer, changeCustomLine: answer, addPeople: answer, changePerson: answer, removePerson: answer, announceFile: vi.fn(), completeFile: vi.fn(), removeFile: answer, markFile: answer, copyLine: answer, putBackLine: answer } as unknown as OrderDraftPort
    return port
  }
  const hookOf = (over: Partial<RequestLinesInput> & { record: DraftRecord }) => {
    const seen: Array<ReturnType<typeof useRequestLines>> = []
    function Probe() {
      seen.push(useRequestLines({ api: {} as ApiClient, port: fakePort(over.record), locale: 'en', enabled: true, held: null, onRecord: () => undefined, onRead: async () => undefined, onFailed: () => undefined, openWindow: () => undefined, ...over }))
      return null
    }
    renderToStaticMarkup(createElement(Probe))
    return seen.at(-1)!
  }

  it('a Draft this reader may change: draft mode with every door; who may not reads with the page’s words; a Sent order reads', () => {
    const draft = hookOf({ record: draftOf() })
    expect(draft.model).toMatchObject({ mode: 'draft', writeHeld: null, columnsDoor: true, door: 'portal' })
    for (const door of ['onModel', 'onMaterial', 'onPieces', 'onOwnValue', 'onCopy', 'onTakeOut', 'onPutBack', 'onAdd', 'onSizes', 'onColumns'] as const) expect(draft.actions?.[door], door).toBeTypeOf('function')
    const reader = hookOf({ record: draftOf(), enabled: false, held: 'Your role reads draft orders' })
    expect(reader.actions).toBeUndefined()
    expect(reader.model?.writeHeld).toBe('Your role reads draft orders')
    const sent = hookOf({ record: draftOf({ status: 'SENT' }) })
    expect(sent.model).toMatchObject({ mode: 'sent', writeHeld: null, removed: [] })
    expect(sent.actions).toBeUndefined()
  })

  it('a line taken out goes through the port with the draft’s version; Sizes opens the New order window (still a door)', async () => {
    const base = draftOf()
    // One line in the customer's words (made-up): the fixture's draft has none.
    const line = { id: 'line-1', seq: 1, version: 1, kind: 'DESCRIBED', description: 'Jacket for the spring team', colourText: null, style: null, colourway: null, garmentType: null, quantity: 4, sizes: [], byPerson: false, pieces: 4, people: [], peopleInSheet: false, note: null, problems: [], sizing: null, choices: null }
    const record = { ...base, request: { ...base.request, customLines: [line] } } as unknown as DraftRecord
    const port = fakePort(record)
    const openWindow = vi.fn()
    const onRecord = vi.fn()
    const lines = hookOf({ record, port, openWindow, onRecord })
    const rowId = lines.model!.rows[0]!.id
    lines.actions!.onTakeOut!(rowId)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(port.removeLine).toHaveBeenCalledWith(record.request.id, rowId, record.request.version, expect.any(String))
    expect(onRecord).toHaveBeenCalledWith(record)
    lines.actions!.onSizes!(rowId)
    expect(openWindow).toHaveBeenCalledTimes(1)
    // Held (a preview, offline): nothing is written.
    const heldPort = fakePort(record)
    const held = hookOf({ record, port: heldPort, held: 'Offline' })
    held.actions!.onTakeOut!(rowId)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(held.model?.writeHeld).toBe('Offline')
    expect(heldPort.removeLine).not.toHaveBeenCalled()
  })

  it('the request page mounts it with the portal’s draft port, and keeps "Open the order" as a door', () => {
    const page = read('./RequestOrderPage.tsx')
    expect(page).toContain('const draftPort = useMemo(() => portalDraftPort(api), [api])')
    expect(page).toContain('<OrderLinesTable model={requestLines.model} {...(requestLines.actions ? { actions: requestLines.actions } : {})} />')
    expect(page).toContain("<a href={windowHref}>{t('request.lines.open')}</a>")
    const host = read('./request-lines.ts')
    for (const rule of ['modelFields(choice)', 'nextLineFields(rows[rows.length - 1])', "kind: 'REQUEST_LINE'"]) expect(host, rule).toContain(rule)
  })
})

describe('owb-f1d item 3 → owr-s2-17 M-53 — "I paid" as the design: the notice alone', () => {
  it('the body names the uploaded file only when there is one', () => {
    const draft = { amount: '324', paidOn: '2026-11-27', method: '', note: '' }
    expect(noticeBodyOf(draft, 's', 'f-1')).toEqual({ fileId: 'f-1', stepId: 's', amount: 32400, paidOn: '2026-11-27' })
    expect(noticeBodyOf(draft, 's')).toEqual({ stepId: 's', amount: 32400, paidOn: '2026-11-27' })
  })

  // owr-s2-17 (look M-53, moved on purpose; P/rec.js moneyModal 'opaid'): the design's "I paid" window has no "Proof of payment" block —
  // the window sends the notice alone (the server's optional `fileId` stays in its contract, unsent); the block's words went with it.
  it('M-53: no proof block — no file field, no upload on the notice, no proof words (en + it)', () => {
    const page = read('./OrderPage.tsx')
    expect(page).not.toContain('noticeFileId(')
    expect(page).not.toContain("pageT('money.file.mayUpload')")
    expect(page).toContain('const body = noticeBodyOf(open.draft, open.step?.id ?? null)')
    const tab = read('./view/MoneyTab.tsx')
    expect(tab).not.toContain("page('money.field.file')")
    expect(tab).not.toContain('onNoticeFile')
    for (const locale of ['en', 'it'] as const) for (const key of ['money.field.file', 'money.file.hint', 'money.file.choose', 'money.file.remove', 'money.file.checking', 'money.file.mayUpload']) expect(CATALOGUE[locale]['portal-order-page']![key], `${locale} ${key}`).toBeUndefined()
  })
})

describe('owb-f1d item 4 — the office’s quiet line names the person; the portal only by the read’s face (owr-s1-c2)', () => {
  it('every key, both languages: "<who> …" when the office read names one, else "The customer" / "The factory"', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = createTranslator(locale, CATALOGUE[locale]['record-thread-card'] ?? {})
      for (const key of QUIET_LINE_KEYS) {
        const named = officeQuietLineOf({ key, args: { by: 'CUSTOMER' }, count: 1, who: 'Bea Esempio' }, t)
        expect(named, `${locale} ${key}`).toMatch(/^Bea Esempio /)
        expect(named!, `${locale} ${key}`).not.toMatch(/quiet\./)
        expect(officeQuietLineOf({ key, args: { by: 'CUSTOMER' }, count: 1, who: null }, t), `${locale} ${key}`).toMatch(locale === 'en' ? /^The customer / : /^Il cliente /)
        expect(officeQuietLineOf({ key, args: { by: 'FACTORY' }, count: 1 }, t), `${locale} ${key}`).toMatch(locale === 'en' ? /^The factory / : /^La fabbrica /)
      }
    }
    const en = createTranslator('en', CATALOGUE.en['record-thread-card'] ?? {})
    expect(officeQuietLineOf({ key: 'quiet.lineAdded', args: { by: 'FACTORY', words: 'a new jacket', pieces: 3 }, count: 2, who: 'Sam Esempio' }, en)).toBe('Sam Esempio added a line: a new jacket, 3 pieces · 2 changes')
    expect(officeQuietLineOf({ key: 'quiet.unknown', args: {}, count: 1, who: 'Sam Esempio' }, en)).toBeNull()
    // The portal's line names a person only from the read's FACE (owr-s1-c2: `who: { name, you, hidden }`); a bare name is not one.
    const portal = createTranslator('en', CATALOGUE.en['record-thread-partner'] ?? {})
    expect(quietLineOf({ key: 'quiet.lineAdded', args: { by: 'FACTORY' }, count: 1, who: 'Sam Esempio' } as never, portal)).toBe('The factory added a line')
  })

  it('the office reads `who` (optional, never waits for it) and draws the line as the system’s pill — no lock (it is shared)', () => {
    // owr-s2-fx2 (moved: S1's owr-s1-5 added `line` and `whom` after `who` in the same event — `who` stays optional, the event stays
    // optional and caught, never waited for).
    expect(read('../../../areas/_shared/record-thread/api.ts')).toMatch(/\n {2}event: z\.object\(\{ key: z\.string\(\), args: [^\n]*, count: z\.number\(\)\.int\(\)\.min\(1\), who: z\.string\(\)\.nullable\(\)\.optional\(\), [^\n]*\}\)\.nullable\(\)\.optional\(\)\.catch\(undefined\),\n/)
    expect(read('../../../lib/record-thread/card/model.ts')).toContain('...(message.event ? { event: message.event } : {}),')
    const card = read('../../../lib/record-thread/card/view/MessageCard.tsx')
    expect(card).toContain("const system = (message.kind === 'note' && message.authorKind === 'SYSTEM') || quiet !== null")
    expect(card).toContain('{quiet === null ? <Lock size={13} className="fw-rt-lock" aria-hidden /> : null}')
    expect(card).toContain('<span className="fw-rt-sys-text">{quiet ?? message.body}</span>')
  })
})
