import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { AMEND_PREVIEW, LINE_BLK, order as demoOrder } from './_demo/fixtures'
import type { AmendPreview } from './api'
import { EMPTY_HISTORY, setCell } from './record/lines-draft'
import type { ReviewState } from './record/lines-tab-model'
import { ReviewSave } from './record/view/lines/ReviewSave'
import { addPeopleOf, requestChatOf } from './draft/view/DraftOverview'
import { onChatInfoAsk, takePendingAdd, type ChatInfoAsk } from '../../../lib/chat-panel/profile/bus'
import type { FrameDoor } from '../../_shared/record-frame/model'

/**
 * owr-s2-44 — look round 9's last S2 rows (LF2/look/S2.md "## Real-side round 9", "Next — S2's" 1–4). Each item's pins move to the
 * design's truth (the prototype, read only), never loosened; every word in en AND it.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

// The DS Modal draws into a portal once hydrated, never on the server: here it draws in place (as owr-s2-42 and lines-save do).
vi.mock('@nexus/ui/components', async (original) => {
  const actual = await original<typeof import('@nexus/ui/components')>()
  const Modal = ({ open, title, subtitle, children, footer }: { open: boolean; title?: unknown; subtitle?: unknown; children?: unknown; footer?: unknown }) =>
    open ? createElement('section', { role: 'dialog', 'data-modal': '' }, createElement('h2', null, title as never), createElement('p', { 'data-sub': '' }, subtitle as never), children as never, footer as never) : null
  return { ...actual, Modal }
})

// ---- item 1: r10 (prototype rec.js:81 the office band's chips, :88-89 the office's notices, :510 the Asks & changes row) -----------------
describe('owr-s2-44 item 1 — r10: the office never draws the reapproval banner on the flow face, Overview included', () => {
  const view = read('./record/view/OrderRecordView.tsx')

  it('the banner "Waiting for the customer to accept the change" stands only on the older face (no flow), on every tab there', () => {
    expect(view).toContain('{order.reapprovalNeededAt && !isFinal(order) && !model.flow && (')
    // ONE reapproval banner on the page, never a second copy, and no new band tag for it (the design's office band has none, rec.js:81).
    expect(view.match(/order\.reapprovalNeededAt/g)?.length).toBe(1)
    expect(read('./record/band/model.ts')).toContain("export const BAND_TAGS = ['CUSTOMER_ON_HOLD', 'DESIGN', 'RESTRICTED', 'PROBLEMS', 'REMAKE'] as const")
  })

  it('the wait is still said where the design says it: Changes › Agreement reads the order\'s reapprovalNeededAt', () => {
    expect(read('./record/changes/agreement.ts')).toContain('if (!changes?.reapprovalNeededAt) return null')
  })
})

// ---- item 2: the price check's "Open Prices" (prototype rec.js:680 `sbtn('go', `${door}|prices`, 'Open Prices', 'tag')`, both doors) -----
describe('owr-s2-44 item 2 — Open Prices wears the design\'s tag icon on both doors\' price check', () => {
  it('the portal\'s price check: lucide Tag (as TagIcon), no banknote', () => {
    const portal = read('../../../portal/customer/orders/view/PriceCheck.tsx')
    expect(portal).toContain("<TagIcon size={14} aria-hidden /> {t('priceCheck.openPrices')}")
    expect(portal).not.toContain('Banknote')
  })

  it('the office\'s own price check (the order\'s Money tab): the same tag before "Open Prices"', () => {
    const office = read('./record/money/view/PriceCheckSection.tsx')
    expect(office).toMatch(/import \{[^}]*\bTag as TagIcon\b[^}]*\} from 'lucide-react'/)
    expect(office).toContain("<TagIcon size={14} aria-hidden /> {t('priceCheck.card.openPrices')}")
  })

  it('the other banknote places stay (round 9: they match) — the Sheet\'s Prices ›, the List\'s Prices ›, Pay, the menu\'s Orders › Prices', () => {
    expect(read('../../../portal/customer/orders/sheet/view/SheetParts.tsx')).toContain("<Banknote size={14} aria-hidden /> {t('ordersSheet.openPrices')}")
    expect(read('../../../portal/customer/orders/OrdersPage.tsx')).toContain("<Banknote size={14} aria-hidden /> {ts('ordersSheet.prices')}")
    expect(read('../../../portal/customer/documents/view/PayDialog.tsx')).toContain('<Banknote size={16} aria-hidden />')
    expect(read('../../../portal/shell/nav/portal-nav.ts')).toContain("href: '/prices', icon: Banknote")
  })
})

// ---- item 3: S2-14 Production (prototype rec.js:466-471) ----------------------------------------------------------------------------------
describe('owr-s2-44 item 3 — Production: the Materials row keeps its chip (no one-field write), What we make it to gets the Print again… icon', () => {
  const make = read('./record/view/production/MakeToSection.tsx')
  const materials = read('./record/view/production/MaterialsSection.tsx')

  it('(a) the line\'s material is written only by the line\'s Options window (the whole pick set at its version): the row keeps its chip', () => {
    // The ONE write of a line's material: PUT …/options with every pick, after a price check (keepPrice a visible choice there).
    // owr-s2-ov2a (pin moved): S4's A41 "Use anyway" (#2676) adds the override to the same one write.
    expect(read('../quotes/record/configurator/api.ts')).toContain("api.request('PUT', `${base(target)}/options`, { body: { version, picks, ...(keepPrice ? { keepPrice: true } : {}), ...(override ? { override } : {}) }")
    // No second write path from the Materials card: no select, no options write, today's chip.
    expect(materials).not.toContain('saveOrderOptions')
    expect(materials).not.toContain('<select')
    expect(materials).toContain("{row.material ? <span className=\"fw-lt-szb\">{row.material}</span> : <Tag tone=\"warning\">{f('owr.lines.notDecided')}</Tag>}")
  })

  it('(b) the icon button opens the order\'s ONE Print again window, by the door\'s ONE rule, on the flow face only', () => {
    // owr-s2-reprint (pin moved): the SAME rule reads the order's first print (chain.printedAt)
    expect(make).toContain("const mayPrintAgain = !!model.flow && printAgainShownOf({ status: order.status, printedAt: order.chain.printedAt }, !!model.can.printStart)")
    expect(make).toContain('<ToolbarButton key="printAgain" variant="boxed" icon={<Printer size={14} aria-hidden />} label={f(\'production.printAgain\')}')
    expect(make).toContain('<PrintAgainWindow open={againOpen} onClose={() => setAgainOpen(false)} companyId={order.companyId} orderId={order.id} />')
    // After "Place the scan code…", as the design's acts (`(mayPlaceCode() ? sbtn(…) : '') + (rpMay(o) ? ibtn(…) : '')`).
    expect(make.indexOf('<PlaceScanCodeButton key="place"')).toBeLessThan(make.indexOf('<ToolbarButton key="printAgain"'))
    // Baskets keeps its words door with the same rule (the design: "its words stand in the head of Baskets").
    expect(read('./record/view/production/WorkOrdersSection.tsx')).toContain('printAgainShownOf({ status: order.status, printedAt: order.chain.printedAt }, !!model.can.printStart) ? <PrintAgainButton key="printAgain"') // owr-s2-reprint
  })
})

// ---- item 4: the small ones --------------------------------------------------------------------------------------------------------------
describe('owr-s2-44 item 4a — S2-17: "+ Add people" on the Sent page opens the chat info with its Add people box CLOSED (app.js:119 addp = false)', () => {
  it('the panel at the record, then the chat\'s info, no pending add (the person presses "+ Add people" in the info)', () => {
    const asks: ChatInfoAsk[] = []
    const stop = onChatInfoAsk((ask) => void asks.push(ask))
    const steps: string[] = []
    const chat = requestChatOf({ id: 'rq-7', status: 'SENT' }, true)
    addPeopleOf(true, { openDoor: (door: FrameDoor) => void steps.push(`door:${door}`), showThread: () => void steps.push('show') }, chat)?.()
    stop()
    expect(steps).toEqual(['show'])
    expect(asks).toEqual([{ chat: { recordType: 'PortalOrderRequest', recordId: 'rq-7' }, add: false, opened: true }])
    expect(takePendingAdd({ recordType: 'PortalOrderRequest', recordId: 'rq-7' })).toBe(false)
  })
})

describe('owr-s2-44 item 4b — W-14e: the tick a grey card, Discard the design\'s ghost (the link colour), the phone change a card', () => {
  const production = demoOrder('IN_PRODUCTION')
  const draft = setCell(EMPTY_HISTORY, production, LINE_BLK, '50', 3).draft
  const preview: AmendPreview = { ...AMEND_PREVIEW, ok: true, problems: [], amountChanges: true, totalUp: true }
  const review: ReviewState = { phase: 'ready', key: 'k', preview, problem: null, words: '', ask: null, tell: { words: '' }, extraOutcome: null, fee: '', changedMeanwhile: false }
  const html = render(createElement(ReviewSave, { order: production, draft, review, seesPrices: true, freeze: null, floors: {}, saving: false }), 'en')
  const css = read('./record/view/lines/review-save.css')

  it('the ask\'s card: ticked (a rise), yet no DS "on" wash — the design\'s `.tick` is the same grey card ticked or not', () => {
    const card = html.match(/<label class="([^"]*fw-lt-review-tick[^"]*)"/)
    expect(card?.[1]).toBeDefined()
    expect(card?.[1]?.split(' ')).not.toContain('on')
    expect(html).toMatch(/<label class="[^"]*fw-lt-review-tick[^"]*"><input(?=[^>]*type="checkbox")(?=[^>]*checked)[^>]*>/)
    expect(css).toMatch(/\.fw-lt-review \.fw-lt-review-tick \{\s*padding: var\(--nds-space-10\) var\(--nds-space-12\);\s*background: var\(--nds-surface-raised\);\s*border-radius: var\(--nds-radius-xl\);/)
  })

  it('Discard: the DS link button (no fill, no line, the link colour), with its x, between Cancel and Save changes', () => {
    expect(html).toMatch(/<button[^>]*class="nds-btn link sm"[^>]*>.*?Discard<\/button>/s)
    const text = textOf(html)
    expect(text.indexOf('Cancel')).toBeLessThan(text.indexOf('Discard'))
    expect(text.indexOf('Discard')).toBeLessThan(text.indexOf('Save changes'))
  })

  it('under 560 px of the table\'s own room each change is ONE card: line · what + "applies now" on top, then Before / After rows', () => {
    expect(css).toContain('container-type: inline-size;')
    expect(css).toContain('@container (max-width: 559px) {')
    expect(css).toMatch(/\.fw-lt-review-tbl tr \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1fr\) auto;[^}]*border: 1px solid var\(--nds-border-subtle\);\s*border-radius: var\(--nds-radius-xl\);\s*background: var\(--nds-surface-raised\);/)
    expect(css).toMatch(/\.fw-lt-review-tbl td\.fw-lt-review-end \{\s*grid-column: 2;\s*grid-row: 1;/)
    expect(css).toMatch(/\.fw-lt-review-tbl td\[data-l\]::before \{\s*content: attr\(data-l\);\s*flex: 0 0 104px;/)
    expect(css).toMatch(/\.fw-lt-review-tbl td\.fw-lt-review-arrow \{\s*display: none;/)
    // the cells carry the labels the cards print
    expect(html).toContain('data-l="Before"')
    expect(html).toContain('data-l="After"')
  })
})

describe('owr-s2-44 item 4c — S2-41 phone: People\'s doors stay inside the card; the ⓘ keeps the head\'s row', () => {
  it('in a narrow card the doors take the row under the head, the card\'s width, and wrap there', () => {
    const css = read('./record/view/overview/people.css')
    expect(css).toMatch(/@container fw-so-ov-card \(max-width: 520px\) \{\s*\.fw-so-people\.fw-ro-marked > \.fw-ro-head > \.fw-flow-peopledoors \{\s*order: 1;\s*flex: 1 1 100%;\s*min-width: 0;\s*max-width: 100%;\s*flex-wrap: wrap;/)
    // the card is the People card's (its test hook), the doors S2's own; the kit's file is not touched.
    expect(read('./record/view/overview/PeopleCard.tsx')).toContain('className="fw-so-people"')
    expect(read('./record/view/overview/FlowParts.tsx')).toContain('<div className="fw-flow-peopledoors">')
  })
})
