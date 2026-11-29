import { ArrowLeftRight, Boxes, ClipboardCheck, ClipboardList, Layers, MapPin, PackageCheck, Route, Settings, Squircle, Truck, Warehouse } from 'lucide-react'
import type { OfficeAreaNav } from '../../shell/nav/office-nav'
// B-W2b-356: the Reports section's icon (its own line: a merge point).
import { BarChart3 } from 'lucide-react'
// B-W2b-355: the Warehouse rules row's icon (its own line: a merge point).
import { SlidersHorizontal } from 'lucide-react'

/**
 * Warehouse (design 01 area 6 "Warehouse / Magazzino": Main (Stock, Hides, Lots & traceability, Movements), Inbound (Receipts),
 * In the warehouse, Outbound, Reports, Settings; owr-b-2: + the order workflow design's Shipping heading after Main, and the area
 * 7th in the rail, the design's Shipping slot). Labels are message keys (`shell:` = messages/<locale>/shell.json). Each
 * row's permission is the one its page's API needs. Main › Stock, Hides, Lots & traceability, Movements and Settings ›
 * Locations (SCR-060, SCR-200, SCR-201, SCR-064, SCR-065): the stock screens step. B-W1-32 part 2 builds Inbound › Receipts (SCR-063, with the
 * receipt's lots and hides one by one, SCR-061/062; inventory.stock.view: warehouse, buyer, planner, read-only, the
 * owner); the shipping steps (B-W1-46 … 49, part 2) build Outbound › Shipments (SCR-066, its record SCR-067:
 * shipping.view) and Settings › Carriers & shipping (SCR-068: shipping.settings.view). The other pages join with their
 * steps, in the tree's order.
 */
export const officeArea: OfficeAreaNav = {
  // owr-b-2 (the Owner's pick E: the 13 areas kept, the order workflow design's seven first — Today · Sales · Products · Production ·
  // Finance · People · Warehouse with its Shipping heading — then Planning · Purchasing · Quality · Compliance · Plant · Admin): was 6.
  order: 7,
  area: {
    id: 'warehouse',
    label: 'shell:nav.warehouse.area',
    href: '/warehouse',
    icon: Warehouse,
    phone: 'more',
    sections: [
      {
        id: 'warehouse-main',
        label: 'shell:nav.warehouse.main',
        hideLabel: true,
        noCrumb: true,
        // SCR-060 stock, SCR-200 hides one by one, SCR-201 lots with their trace, SCR-064 the ledger (inventory.stock.view).
        items: [
          { id: 'warehouse-stock', label: 'shell:nav.warehouse.stock', href: '/warehouse/stock', icon: Boxes, permission: 'inventory.stock.view' },
          { id: 'warehouse-hides', label: 'shell:nav.warehouse.hides', href: '/warehouse/hides', icon: Squircle, permission: 'inventory.stock.view' },
          { id: 'warehouse-lots', label: 'shell:nav.warehouse.lots', href: '/warehouse/lots', icon: Layers, permission: 'inventory.stock.view' },
          { id: 'warehouse-moves', label: 'shell:nav.warehouse.moves', href: '/warehouse/moves', icon: ArrowLeftRight, permission: 'inventory.stock.view' },
        ],
      },
      {
        // owr-b-2 (the Owner's pick E; PL-review § 2: "Ready to ship + Our warehouses go under a 'Shipping' heading. Warehouse keeps
        // the rest"): the order workflow design's Shipping area is this heading — its two pages in the design's order and words. It
        // sits right after Main: Main's label is hidden, so a heading above it would seem to hold Stock … Movements too, and the
        // Warehouse address keeps opening Stock. Ready to ship: orders with ready pieces in no shipment yet; Our warehouses: orders
        // waiting at our warehouse for the label (owb- S3 ss3, shipping.view).
        id: 'warehouse-shipping-group',
        label: 'shell:nav.warehouse.shippingGroup',
        items: [
          { id: 'warehouse-ready-to-ship', label: 'shell:nav.warehouse.readyToShip', href: '/warehouse/ready-to-ship', icon: PackageCheck, permission: 'shipping.view' },
          { id: 'warehouse-our-warehouses', label: 'shell:nav.warehouse.ourWarehouses', href: '/warehouse/our-warehouses', icon: Warehouse, permission: 'shipping.view' },
        ],
      },
      {
        id: 'warehouse-inbound',
        label: 'shell:nav.warehouse.inbound',
        items: [{ id: 'warehouse-receipts', label: 'shell:nav.warehouse.receipts', href: '/warehouse/receipts', icon: PackageCheck, permission: 'inventory.stock.view' }],
      },
      {
        id: 'warehouse-in-the-warehouse',
        label: 'shell:nav.warehouse.inTheWarehouse',
        // B-W2a-28: SCR-132 cycle counts and the year-end physical inventory (inventory.counts.view: warehouse, finance,
        // read-only, the owner).
        items: [
          // B-W2a-58: SCR-237 Picking & kits, what the floor must pick and whether it is there (inventory.stock.view).
          { id: 'warehouse-picking', label: 'shell:nav.warehouse.picking', href: '/warehouse/picking', icon: ClipboardList, permission: 'inventory.stock.view' },
          // B-W2b-326: SCR-360 transfers between sites and the goods in transit (inventory.stock.view: who sees the stock).
          // B-W2b-361: between Picking & kits and Counts, the tree's order (design 01 warehouse "In the warehouse").
          { id: 'warehouse-transfers', label: 'shell:nav.warehouse.transfers', href: '/warehouse/transfers', icon: Route, permission: 'inventory.stock.view' },
          { id: 'warehouse-counts', label: 'shell:nav.warehouse.counts', href: '/warehouse/counts', icon: ClipboardCheck, permission: 'inventory.counts.view' },
        ],
      },
      {
        id: 'warehouse-outbound',
        label: 'shell:nav.warehouse.outbound',
        // SCR-066 / SCR-067: the ship-today queue with the carrier cut-off, then every shipment and its record.
        // owr-b-2: Ready to ship and Our warehouses moved up under the Shipping heading; Outbound keeps Shipments.
        items: [{ id: 'warehouse-shipments', label: 'shell:nav.warehouse.shipments', href: '/warehouse/shipments', icon: Truck, permission: 'shipping.view' }],
      },
      {
        id: 'warehouse-reports',
        label: 'shell:nav.warehouse.reportsGroup',
        // B-W2b-356: SCR-257 stock ageing by material type and leather use by article and supplier lot (inventory.reports.view).
        items: [{ id: 'warehouse-reports', label: 'shell:nav.warehouse.reports', href: '/warehouse/reports', icon: BarChart3, permission: 'inventory.reports.view' }],
      },
      {
        id: 'warehouse-settings',
        label: 'shell:nav.warehouse.settings',
        // SCR-065: the site's places (warehouses, zones, bins); SCR-068: each site's shipping settings (the carrier
        // account, ship-from and return addresses, defaults, printers).
        items: [
          { id: 'warehouse-locations', label: 'shell:nav.warehouse.locations', href: '/warehouse/locations', icon: MapPin, permission: 'inventory.locations.view' },
          { id: 'warehouse-shipping', label: 'shell:nav.warehouse.shipping', href: '/warehouse/shipping', icon: Settings, permission: 'shipping.settings.view' },
          // B-W2b-355: SCR-258 Warehouse rules — separation of duties, default places, adjustment approval, posting dates
          // (GET /inventory/rules: inventory.stock.view).
          { id: 'warehouse-rules', label: 'shell:nav.warehouse.rules', href: '/warehouse/settings', icon: SlidersHorizontal, permission: 'inventory.stock.view' },
        ],
      },
    ],
  },
}
