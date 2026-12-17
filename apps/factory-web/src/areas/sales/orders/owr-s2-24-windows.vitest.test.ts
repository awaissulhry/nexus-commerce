import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { WINDOW_WIDTHS } from '../../../lib/window-shell/model'

/**
 * owr-s2-24 — S2's windows on BASE's owr-b-18 window props (`width`, `leave={false}`): the design's widths (prototype `css/base.css:219`
 * `.modal{width:min(var(--mw,560px),…)}` with each window's `--mw`: 520 `.paymodal` · 760 `.sendmodal` · 860 `.wide` · 1180 `.mkmodal`),
 * no hand-made width rule. The windows draw only in a browser: their sources are read (node environment).
 */
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const json = (path: string): Record<string, unknown> => JSON.parse(source(path)) as Record<string, unknown>
/** The props of the first `<tag` after `from`, up to its body (`>` on a line of its own, or `footer=` / `act=` — whichever is first). */
const openingOf = (text: string, from: string, tag: string): string => {
  const at = text.indexOf(`<${tag}`, text.indexOf(from))
  expect(at, `${tag} after ${from}`).toBeGreaterThan(-1)
  const ends = ['\n    >\n', '\n      >\n', '\n        >\n', 'footer=', '>\n'].map((end) => text.indexOf(end, at)).filter((index) => index > at)
  return text.slice(at, Math.min(...ends))
}

describe('owr-s2-24 step 1 — the design’s 520 (`.modal.paymodal`) on S2’s windows', () => {
  it('520 is one of the design widths', () => {
    expect(WINDOW_WIDTHS).toContain(520)
  })

  it('the order page’s Frame passes a design width on to the factory Modal; absent, its size as before', () => {
    const text = source('./record/view/Dialogs.tsx')
    const frame = text.slice(text.indexOf('export function Frame('), text.indexOf('export function DialogProblem('))
    expect(frame).toContain('width?: WindowWidth')
    expect(frame).toMatch(/size=\{size\}\n\s+width=\{width\}/)
    expect(text).toContain("import type { WindowWidth } from '../../../../../lib/window-shell/model'")
  })

  it('Record a payment (rec.js:699 opay) and Change the promise (rec.js:482) are 520; the promise has no hand-made width rule', () => {
    const text = source('./record/view/Dialogs.tsx')
    expect(openingOf(text, 'export /* F-CM-k2 */ function PaymentDialog(', 'Frame')).toMatch(/\n\s+width=\{520\}/)
    expect(openingOf(text, 'if (model.flow) {', 'Modal')).toMatch(/\n\s+width=\{520\}/)
    expect(text).not.toContain('fw-promise-win')
    expect(source('./record/view/promise-window.css')).not.toMatch(/fw-promise-win|[{;\s]width:/)
  })

  it('the money tab: Change the payment step (rec.js:711 ostep) and Set a cost by hand (rec.js:718 ocost) are 520; other hand acts keep their size', () => {
    const text = source('./record/money/view/MoneyDialogs.tsx')
    expect(text).toContain("size={act === 'CHANGE_TERMS' ? 'lg' : 'md'}\n      width={act === 'CHANGE_STEP' ? 520 : undefined}")
    expect(openingOf(text, 'function CostLineDialog(', 'Frame')).toMatch(/\n\s+width=\{520\}/)
  })

  it('W-14b Delete this draft (app.js:65 bindraft → ui.js:280 askModal): 520, "<number> · <subject>", ONE sentence, the bin on the danger button', () => {
    const text = source('./list/office-sheet/windows/DeleteDraftsWindow.tsx')
    const open = openingOf(text, 'export function DeleteDraftsWindow(', 'Modal')
    expect(open).toMatch(/\n\s+width=\{520\}/)
    expect(open).toContain("subtitle={one ? [one.number, one.subject ?? t('part.noSubject')].filter(Boolean).join(' · ') : undefined}")
    expect(text).toContain("<Trash2 size={14} aria-hidden /> {t('office.delete.go', { count: rows.length })}")
    expect(text).toContain("<p className=\"fw-osp-muted\">{t('office.delete.body', { count: rows.length })}</p>")
    // the list of rows went (the design's window names the draft in its head, not in a list)
    expect(text).not.toContain('fw-osp-list')
    expect(source('./list/office-sheet/office-sheet.css')).not.toContain('fw-osp-list')
    const en = (json('../../../../messages/en/orders-sheet.json').office as { delete: Record<string, string> }).delete
    expect(en).toMatchObject({
      title_one: 'Delete this draft?',
      title_other: 'Delete the selected drafts?',
      body_one: 'The draft was never sent. The factory has no record of it. You cannot get it back.',
      body_other: 'Only drafts are deleted. They were never sent. Sent orders stay.',
      go_one: 'Delete the draft',
      go_other: 'Delete the drafts',
    })
    expect(en.subtitle).toBeUndefined()
    const it_ = (json('../../../../messages/it/orders-sheet.json').office as { delete: Record<string, string> }).delete
    expect(Object.keys(it_).sort()).toEqual(Object.keys(en).sort())
  })

  it('W-14g Take out for every customer (app.js:65 poolout → ui.js:280 askModal): 520, the names under the title, ONE sentence, "✕ Take out"', () => {
    const text = source('../../people/by-customer/PeopleByCustomerPage.tsx')
    const open = openingOf(text, '{asking && value && (', 'Modal')
    expect(open).toMatch(/\n\s+width=\{520\}/)
    expect(open).toContain("title={t('ask.title')}")
    expect(open).toContain(".map((person) => person.name).join(', ')}")
    expect(text).toContain("<X size={14} aria-hidden /> {t('ask.go')}")
    expect(text).toContain("<p className=\"fw-pbc-muted\">{t('ask.body')}</p>")
    expect(text).not.toContain('fw-pbc-list')
    expect(source('../../people/by-customer/people-by-customer.css')).not.toContain('fw-pbc-list')
    const en = json('../../../../messages/en/people-by-customer.json').ask as Record<string, string>
    expect(en).toEqual({
      title: 'Take out for every customer?',
      body: 'A person you take out leaves the groups and the orders of every customer. Nothing is deleted: you can give the person back at any time.',
      go: 'Take out',
    })
    expect(Object.keys(json('../../../../messages/it/people-by-customer.json').ask as Record<string, string>).sort()).toEqual(['body', 'go', 'title'])
  })
})

describe('owr-s2-24 step 2 — the design’s 760 (`.modal.wide.sendmodal`: `.sendmodal` comes after `.wide` in v2.css, so 760 wins)', () => {
  it('760 is one of the design widths', () => {
    expect(WINDOW_WIDTHS).toContain(760)
  })

  it('Review and save on the order’s Lines tab (rec.js:394 leReviewModal): 760, the orange list tile of the design’s head', () => {
    const text = source('./record/view/lines/ReviewSave.tsx')
    const open = openingOf(text, 'return (\n    <Modal', 'Modal')
    expect(open).toContain('size="lg"')
    expect(open).toMatch(/\n\s+width=\{760\}/)
    expect(open).toContain('icon={List}')
    expect(open).toContain('tone="orange"')
    // owr-s2-42 item 4 (pin moved): + the foot's icons (✓ Save changes, × Discard) and the table's arrow; no Production section (Factory).
    expect(text).toContain("import { ArrowRight, Check, List, X } from 'lucide-react'")
  })

  it('W-14e Review and save from the orders sheet (the same design window): 760', () => {
    // owr-s2-42 item 4 (pin moved): the sheet hosts the order page's ONE window (ReviewSave, 760 above) — no Modal of its own.
    const host = source('./list/office-sheet/windows/ReviewChangeWindow.tsx')
    expect(host).toContain("import { ReviewSave, type ReviewLine } from '../../../record/view/lines/ReviewSave'")
    expect(host).toContain('return <ReviewSave order={shown} subject={row.subject ?? null}')
    expect(host).not.toContain('<Modal')
  })

  it('Review and send (sheet.js:140 sendModal): 760 on the window frame', () => {
    const text = source('../../../lib/order-draft/view/ReviewSendWindow.tsx')
    expect(text).toMatch(/<WindowShell [^\n]*size="lg" width=\{760\b/)
  })
})

describe('owr-s2-24 step 3 — the design’s 860 (`.modal.wide`, modalShell(…, true))', () => {
  it('860 is one of the design widths', () => {
    expect(WINDOW_WIDTHS).toContain(860)
  })

  it('Print and start the work (office.js:160), Print again (reprint.js:37), How do you ship it? (office.js:169): 860 on the window frame', () => {
    for (const file of ['./record/print/view/PrintStartView.tsx', './record/print/view/PrintAgainView.tsx', './record/shipments/ways/view/ShipWaysView.tsx']) {
      expect(source(file), file).toMatch(/<WindowShell [^\n]*size="xl" width=\{860\b/)
    }
  })

  it('W-14a The customer asks for a change (sheet.js:277): 860, no line under the title, the order first, the design’s icons, a plain Close', () => {
    const text = source('./list/office-sheet/windows/AsksWindow.tsx')
    const open = openingOf(text, 'export function AsksWindow(', 'Modal')
    expect(open).toMatch(/\n\s+width=\{860\}/)
    expect(open).toContain("title={t('office.asks.title')}")
    expect(open).not.toContain('subtitle=')
    expect(text).toContain("footer={<Button onClick={close}>{t('office.close')}</Button>}")
    // the order block: the picture at the board size (64, orderPic(o, 64)), "<number> · <subject>", "<customer> · <life>. Nothing changes …"
    expect(text).toContain('<RecordPicture source={pictures.sourceOf(row)} recordId={row.id} number={row.number ?? t(\'part.noNumber\')} size="board" read={pictures.read} />')
    // owr-s2-37b (look round 6, C-name): pin moved — the customer by its short name (the ONE rule customerNameOf: trade name, else legal)
    expect(text).toContain('const customer = customerNameOf(row.party)')
    expect(text).toContain("t('office.asks.orderLine', { customer, life: cells.life(`life.${row.life}`) })")
    // each ask: swap (✕ for a cancel); No ✕ · Yes, change it ✓
    expect(text).toContain("{entry.ask.column === 'cancel' ? <X size={16} /> : <ArrowRightLeft size={16} />}")
    expect(text).not.toContain('Repeat')
    expect(text).toContain("<X size={14} aria-hidden /> {t('office.asks.no')}")
    expect(text).toContain("<Check size={14} aria-hidden /> {t('office.asks.yes')}")
    // the sheet hands the window its pictures (as the picture window)
    expect(source('./list/office-sheet/OfficeSheetPage.tsx')).toContain("<AsksWindow row={shown.row} pictures={model.pictures} onClose={close} onDone={done} />")
    const en = (json('../../../../messages/en/orders-sheet.json').office as { asks: Record<string, unknown> }).asks
    expect(en.title).toBe('The customer asks for a change')
    expect(en.orderLine).toBe('{customer} · {life}. Nothing changes before your answer.')
    expect(en.title_one).toBeUndefined()
    expect(en.nothingBefore).toBeUndefined()
    const it_ = (json('../../../../messages/it/orders-sheet.json').office as { asks: Record<string, unknown> }).asks
    expect(Object.keys(it_).sort()).toEqual(Object.keys(en).sort())
    const css = source('./list/office-sheet/office-sheet.css')
    expect(css).toMatch(/\.fw-osp-asks-order \{\n\s+display: flex;\n\s+align-items: flex-start;\n\s+gap: var\(--nds-space-12\);/)
  })
})

describe('owr-s2-24 step 4 — the design’s 1180 (`.modal.wide.mkmodal`)', () => {
  it('1180 is one of the design widths', () => {
    expect(WINDOW_WIDTHS).toContain(1180)
  })

  it('Place the scan code (ui.js:254 qrModal): 1180; Close plain beside the print act, Close the primary alone without one (ui.js:262)', () => {
    const text = source('./record/print/place/view/PlaceScanCodeView.tsx')
    expect(text).toMatch(/<WindowShell [^\n]*size="xl" width=\{1180\b/)
    expect(text).toContain("const act = printAct ?? { words: t('place.close'), onAct: actions.onClose }")
    expect(text).toContain("leave={printAct ? t('place.close') : false}")
  })

  it('Open big — the mockup (ui.js:247 mockModal): 1180 on the DS size xl (window-width.css leaves an xxl window in its own room)', () => {
    // owr-s1-f14b (pin moved): BigPage draws the ONE big page window (lib/mockup-view, the office's and the portal's), which holds the size.
    expect(source('./record/view/overview/MockupPages.tsx')).toContain('<BigPageWindow')
    const big = source('../../../lib/mockup-view/BigPageWindow.tsx')
    expect(big).toMatch(/size="xl"\n\s+width=\{1180\}/)
    expect(big).not.toContain('xxl')
    // window-width.css: the 1180 rule skips a full, detail or xxl window — the reason the size moved off xxl
    expect(source('../../../lib/window-shell/window-width.css')).toContain(".nds-modal[role='dialog'].fw-win-w1180:not(.full, .detail, .xxl)")
  })
})

describe('owr-s2-24 step 7 — the claim link window (W-14f) in the claim window’s 520 frame, whose head it wears (owr-s2-14)', () => {
  it('both of its faces (before and after Send) are 520: the window keeps its width as it sends', () => {
    const text = source('../returns/claim-link/view/ClaimLinkDialog.tsx')
    expect(text.split('<Modal').length - 1).toBe(2)
    expect(text.match(/\bwidth=\{520\b/g)).toHaveLength(2)
  })
})
