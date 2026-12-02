import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s2-44 — look round 9's last S2 rows (LF2/look/S2.md "## Real-side round 9", "Next — S2's" 1–4). Each item's pins move to the
 * design's truth (the prototype, read only), never loosened; every word in en AND it.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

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
    expect(read('../quotes/record/configurator/api.ts')).toContain("api.request('PUT', `${base(target)}/options`, { body: { version, picks, ...(keepPrice ? { keepPrice: true } : {}) }")
    // No second write path from the Materials card: no select, no options write, today's chip.
    expect(materials).not.toContain('saveOrderOptions')
    expect(materials).not.toContain('<select')
    expect(materials).toContain("{row.material ? <span className=\"fw-lt-szb\">{row.material}</span> : <Tag tone=\"warning\">{f('owr.lines.notDecided')}</Tag>}")
  })

  it('(b) the icon button opens the order\'s ONE Print again window, by the door\'s ONE rule, on the flow face only', () => {
    expect(make).toContain("const mayPrintAgain = !!model.flow && printAgainShownOf({ status: order.status, workOrders: order.chain.workOrders.length }, !!model.can.printStart)")
    expect(make).toContain('<ToolbarButton key="printAgain" variant="boxed" icon={<Printer size={14} aria-hidden />} label={f(\'production.printAgain\')}')
    expect(make).toContain('<PrintAgainWindow open={againOpen} onClose={() => setAgainOpen(false)} companyId={order.companyId} orderId={order.id} />')
    // After "Place the scan code…", as the design's acts (`(mayPlaceCode() ? sbtn(…) : '') + (rpMay(o) ? ibtn(…) : '')`).
    expect(make.indexOf('<PlaceScanCodeButton key="place"')).toBeLessThan(make.indexOf('<ToolbarButton key="printAgain"'))
    // Baskets keeps its words door with the same rule (the design: "its words stand in the head of Baskets").
    expect(read('./record/view/production/WorkOrdersSection.tsx')).toContain('printAgainShownOf({ status: order.status, workOrders: order.chain.workOrders.length }, !!model.can.printStart) ? <PrintAgainButton key="printAgain"')
  })
})
