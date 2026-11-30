import { ImageIcon } from 'lucide-react'
import type { OfficeAreaNav } from '../../shell/nav/office-nav'

/**
 * Design — owr-b-9 (O13; the Owner, 2026-11-30: "follow the design"; prototype ui.js `OFFICE_NAV` { id:'design', label:'Design',
 * icon:'image', only:['dina', 'otto'] }): the order workflow design's first rail area, the Factory designer's and the Owner's. It holds
 * ONE page, the Design desk (owb- S2 of7: floor asks, help asked, designs waiting for approval, scan codes to place, over the orders
 * the reader may see) — moved here from Home (Today); its address stays /home/design-desk (the design names none), and so does its
 * right: orders.view.own (the Owner, Read-only and the designer hold it: roles.vitest `holders('orders.view.own')`). The area's own
 * address is the page itself: the rail opens it, and the rail's longest-address rule lights Design there, not Today (/home).
 * Above Today (order 0, the design's place): the Owner's start page stays Today (office-nav `firstOfficePage` starts in Home).
 */
export const officeArea: OfficeAreaNav = {
  order: 0,
  area: {
    id: 'design',
    label: 'shell:nav.design.area',
    href: '/home/design-desk',
    icon: ImageIcon,
    // The designer opens none of the phone bar's four pages: her bar is her own `tab` areas (phone-bar.ts) — the Design desk.
    phone: 'tab',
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
