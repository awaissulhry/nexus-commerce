import { Briefcase, Contact, FileText, Inbox, LifeBuoy, Settings, ShoppingBag, Tags, Undo2 } from 'lucide-react'
import type { OfficeAreaNav } from '../../shell/nav/office-nav'
// B-W2b-348: the Reports section's icon.
import { BarChart3 } from 'lucide-react'
// B-W2b-362: the Special orders section's icon.
import { Ruler } from 'lucide-react'

/**
 * Sales (design 01 area 2 "Sales / Vendite", group Main with no label). Labels are message keys (`shell:` =
 * messages/<locale>/shell.json). B-W1-07 builds Customers (SCR-032, its record SCR-033: one party record, parties.view);
 * B-W1-21/24 build Quotes (SCR-034, SCR-035); B-W1-25 part 2 builds Orders (SCR-038 list and board, SCR-039 the order
 * studio with the deposit: orders.view).
 */
export const officeArea: OfficeAreaNav = {
  order: 1,
  // owb-of-lm15 (LOOK MATCH, lead 88 YES): the Factory designer (orders.view.own) has no Sales › Orders list, as the prototype — she opens
  // her orders from the Design desk (was alsoOpens orders.view.own, owb-lead-end #2098).
  area: {
    id: 'sales',
    label: 'shell:nav.sales.area',
    href: '/sales',
    // owr-b-12 (12.5 B-3; prototype ui.js:117 Sales icon 'brief' = the sprite's briefcase, lucide Briefcase): was a handshake.
    icon: Briefcase,
    // owr-b-4 (R2 C1; prototype ui.js railHTML: the Sales icon carries Incoming's number): the rail's Sales = Incoming's count.
    // FR-12 (R2 #20): that number is Incoming's "To answer" rows; the Incoming row's link opens them (shell/office/use-nav-counts.ts
    // NAV_COUNT_DOORS) and its words say "N to answer".
    badge: 'sales.incoming.waiting',
    phone: 'tab',
    sections: [
      {
        id: 'sales-main',
        label: 'shell:nav.sales.main',
        hideLabel: true,
        noCrumb: true,
        // F-SA-210 — Sales plan N1 (Owner yes on plan.md, 2026-11-18): Sales opens on Orders (the first row is where it opens);
        // Orders · Incoming · Quotes · Customers. A person without orders.view (buyer, quality inspector) lands on their first
        // allowed row, Customers.
        items: [
          // SCR-038 / SCR-039 (B-W1-25): orders from accepted quotes, the board by state, the order studio with the deposit.
          // owr-b-4 (prototype pageCount 'orders'): its number = the sheet's "all" the reader sees (shell/office/use-nav-counts.ts).
          // owr-b-14 (14.4; BASE look B-3; prototype ui.js:117 the Orders page's icon 'bag' = the sprite's i-bag, _sprite.html:3 = lucide
          // ShoppingBag, as the phone bar's Orders tab, shell/office/phone-bar.ts): was a clipboard.
          { id: 'sales-orders', label: 'shell:nav.sales.orders', href: '/sales/orders', icon: ShoppingBag, permission: 'orders.view', badge: 'sales.orders.all' },
          // SCR-105 (B-W2b-322): requests and RFQs from mail, phone, a fair or the office, until they become a quote.
          // B-TH-216 (threads plan TH-1b): Inquiries renamed Incoming — every request of every customer on one page, same place;
          // the production manager reads it too (B-TH-014: sales.inquiries.view). The old address redirects (shell/nav/renamed.ts).
          // F-SA-210: its badge (shell/office/use-nav-counts.ts; none while unknown, never a guessed 0). FR-12 (R2 #20): "N to answer" —
          // exactly the To answer rows, and while it shows the row opens Incoming at them (`?tile=TO_ANSWER`); its address stays this one.
          // owr-b-7 (D8; P/ui.js pageCount 'incoming'): the count is blue, as the design draws it.
          { id: 'sales-incoming', label: 'shell:nav.sales.incoming', href: '/sales/incoming', icon: Inbox, permission: 'sales.inquiries.view', badge: 'sales.incoming.waiting', badgeTone: 'blue' },
          // SCR-034 / SCR-035 (B-W1-21, B-W1-24): quotes by style, colour and size with price, margin, approval and send.
          { id: 'sales-quotes', label: 'shell:nav.sales.quotes', href: '/sales/quotes', icon: FileText, permission: 'quotes.view' },
          { id: 'sales-customers', label: 'shell:nav.sales.customers', href: '/sales/customers', icon: Contact, permission: 'parties.view' },
        ],
      },
      // B-W2b-362: Special orders › Made-to-measure (SCR-036, a rider profile SCR-036-record): rider measurement profiles, the
      // factory review, fittings, proofs, the worksheet (B-W1-18, deferred on 10-28; built switched off per template, GATE-MTM).
      {
        id: 'sales-special',
        label: 'shell:nav.sales.specialOrders',
        items: [{ id: 'sales-mtm', label: 'shell:nav.sales.mtm', href: '/sales/made-to-measure', icon: Ruler, permission: 'sales.measurements.view' }],
      },
      // SCR-111 / SCR-112 (B-W2a-77): After-sales › Returns & repairs — customer returns (RMAs) and repairs in one grid.
      {
        id: 'sales-aftersales',
        label: 'shell:nav.sales.aftersales',
        items: [
          { id: 'sales-returns', label: 'shell:nav.sales.returns', href: '/sales/returns', icon: Undo2, permission: 'sales.returns.view' },
          // SCR-217 / SCR-413 (B-W2b-353): After-sales › Warranty & service — service cases with the warranty check (B-W2b-345).
          { id: 'sales-service', label: 'shell:nav.sales.service', href: '/sales/service', icon: LifeBuoy, permission: 'sales.service.view' },
        ],
      },
      // SCR-106 (B-W2a-49): Pricing › Price lists & contracts — customer price lists by dated version, their customers.
      {
        id: 'sales-pricing',
        label: 'shell:nav.sales.pricing',
        items: [{ id: 'sales-pricelists', label: 'shell:nav.sales.pricelists', href: '/sales/price-lists', icon: Tags, permission: 'pricelists.view' }],
      },
      // B-W2b-348: Reports › Sales reports (SCR-250; GET /sales/reports/headline, intake, backlog, returns).
      {
        id: 'sales-reports',
        label: 'shell:nav.sales.reportsGroup',
        items: [{ id: 'sales-reports', label: 'shell:nav.sales.reports', href: '/sales/reports', icon: BarChart3, permission: 'sales.reports.view' }],
      },
      // SCR-235 (B-W2a-77): Settings › Sales settings — quote rules and defaults, return policy and reasons, numbering.
      {
        id: 'sales-settings',
        label: 'shell:nav.sales.settings',
        items: [{ id: 'sales-settings-page', label: 'shell:nav.sales.salesSettings', href: '/sales/settings', icon: Settings, permission: 'quotes.view' }],
      },
    ],
  },
}
