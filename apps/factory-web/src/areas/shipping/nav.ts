import { Package, Tag, Truck, Warehouse } from 'lucide-react'
import type { OfficeAreaNav } from '../../shell/nav/office-nav'

/**
 * Shipping — owr-b-9 (O14; the Owner, 2026-11-30: "follow the design"; prototype ui.js `OFFICE_NAV` { id:'shipping', label:'Shipping',
 * icon:'truck', pages: Ready to ship 'package', Our warehouses 'warehouse' }): the order workflow design's rail area, in its place —
 * Today · Sales · Products · Production · Finance · People · Shipping (7th; the design's Design area above Today is only the designer's
 * and the Owner's). Was owr-b-2's "Shipping" heading inside Warehouse; Warehouse keeps the stock pages, further down (order 8).
 * Its first two pages keep their addresses (/warehouse/ready-to-ship, /warehouse/our-warehouses: the design names none) and their right,
 * shipping.view (owb- S3 ss3): Ready to ship = orders with ready pieces in no shipment yet; Our warehouses = orders waiting at our
 * warehouse for the customer's label. The area's own address is its first page: the rail opens Ready to ship, as the design's
 * Shipping does, and so does the phone bar's Shipping tab (shell/office/phone-bar.ts PHONE_TABS, found by its address).
 */
export const officeArea: OfficeAreaNav = {
  order: 7,
  area: {
    id: 'shipping',
    label: 'shell:nav.shipping.area',
    href: '/warehouse/ready-to-ship',
    icon: Truck,
    phone: 'more',
    sections: [
      {
        id: 'shipping-main',
        label: 'shell:nav.shipping.main',
        hideLabel: true,
        noCrumb: true,
        items: [
          // owr-b-4 (prototype pageCount 'ship', 'warehouse'; shell/office/use-nav-counts.ts): Ready to ship = the orders its page lists;
          // Our warehouses = the shipments at our warehouse (arrived, not sent on).
          { id: 'shipping-ready-to-ship', label: 'shell:nav.shipping.readyToShip', href: '/warehouse/ready-to-ship', icon: Package, permission: 'shipping.view', badge: 'shipping.readyToShip.ready', badgeTone: 'emerald' },
          { id: 'shipping-our-warehouses', label: 'shell:nav.shipping.ourWarehouses', href: '/warehouse/our-warehouses', icon: Warehouse, permission: 'shipping.view', badge: 'shipping.ourWarehouses.atWarehouse', badgeTone: 'slate' },
          // Box labels (the Owner, 2026-12-22, design 2): what a box label shows, per customer; changing it is shipping.packaging.manage.
          { id: 'shipping-box-labels', label: 'shell:nav.shipping.boxLabels', href: '/warehouse/box-labels', icon: Tag, permission: 'shipping.settings.view' },
        ],
      },
    ],
  },
}
