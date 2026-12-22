import { ImageIcon } from 'lucide-react'
import type { OfficeAreaNav } from '../../shell/nav/office-nav'

/**
 * Design — owr-b-9 (O13; the Owner, 2026-11-30: "follow the design"; prototype ui.js `OFFICE_NAV` { id:'design', label:'Design',
 * icon:'image', only:['dina', 'otto'] }): the order workflow design's first rail area, the Factory designer's and the Owner's. It holds
 * ONE page, the Design desk (owb- S2 of7: floor asks, help asked, designs waiting for approval, scan codes to place, over the orders
 * the reader may see) — moved here from Home (Today); its address stays /home/design-desk (the design names none), and so does its
 * right: orders.view.own (the Owner, Read-only and the designer hold it: roles.vitest `holders('orders.view.own')`). The area's own
 * address is the page itself: the rail opens it, and the rail's longest-address rule lights Design there, not Today (/home).
 * N21 (the Owner, 2026-12-17: "Design … should be under production"): order 4, right under Production (it was 0, above Today).
 * The designer's own short menu still shows Design first (office-nav `forDesigner`), so the designer still starts on the Design desk.
 */
export const officeArea: OfficeAreaNav = {
  order: 4,
  area: {
    id: 'design',
    label: 'shell:nav.design.area',
    href: '/home/design-desk',
    icon: ImageIcon,
    // owr-b-12 (12.5 B-2): no phone tab of its own — the design's Today tab opens the Design desk for the designer (phone-bar.ts).
    sections: [
      {
        id: 'design-main',
        label: 'shell:nav.design.main',
        hideLabel: true,
        noCrumb: true,
        items: [
          // The design's page "Design desk" (icon 'image'): the designer's start page (DESIGNER_HIDDEN_ROWS keeps Today out of her menu).
          { id: 'design-desk', label: 'shell:nav.design.desk', href: '/home/design-desk', icon: ImageIcon, permission: 'orders.view.own' },
        ],
      },
    ],
  },
}
