---
name: order-desk
description: Run the daily order desk in Nexus - what must ship today, what is late, shipments waiting for a label, tracking that did not reach the channel, and returns whose refund is near the 14-day limit - then prepare the work (shipments, labels, confirmations, notes, invoice numbers) as requests a person approves. Use when the person asks what to ship, what is late or overdue, about the order queue, shipping labels, tracking, or refunds that are due.
---

# Order desk

Buyers are shown masked (first name, city, country, masked e-mail): never ask for or guess an address, phone or e-mail. Orders Amazon ships (FBA or Multi-Channel Fulfilment) are read only: Nexus never ships, cancels or labels them.

## Ground rules

The Nexus server's instructions hold the rules for every change — say which business, read first and ask, one change plan for many changes, follow each change until approval-status says it ran, a temporary ad stop is lower bids (a real pause only when the person means one), never an FBA quantity, never the old flat-file pages. Follow them. Read `business-overview` for the exact market codes and account ids before you name one.

- **When something is missing.** If no Nexus tools are available, Nexus is not connected or its server is off (Claude Code: `/mcp`, choose Nexus, Authenticate; claude.ai: Customize › Connectors). If a tool is not offered, refuses, or says it is turned off for Claude, pass on the reason in plain words and carry on with the rest.

## 1. The desk today

- `order-report` (`kind: "orders"`): orders by status, channel and market, to ship and late. `kind: "shipping"`: the queue by urgency, shipments and tracking uploads. `kind: "refund-deadlines"`: received returns against the 14-day refund rule. `kind: "sync-health"`: the newest order per channel (is each channel's order sync alive?).
- `outbound-today`: what was picked, packed, labelled and shipped today, what is due, and how many wait per stage. `view: "shipments"` (tab exceptions by default) says why a parcel is a problem; `"tracking"` lists tracking numbers a channel did not take, `"tracking_missing"` parcels that left with no upload, `"pickups"` the carrier pickups.
- `shipping-queue` (`urgency`: OVERDUE, TODAY, TOMORROW, …; `channel`, `marketplace`): orders still to ship, most urgent first; Amazon-shipped orders are counted apart. `tab`: ready, waiting (which SKU is short), held (why), snoozed (until when).
- `pick-batches`: who picks what; with `batchId`, the units and shelf per SKU. `mcf-shipments`: own orders Amazon ships from FBA stock (what Nexus last read).
- `order-search` (`status`, `channel`, `shipByBefore`, `search`) and `order-detail` (`orderId`) for one order: lines, shipments and tracking, returns, invoice, timeline.
- `shipment-detail` (`shipmentId`) for a label or tracking problem; `shipping-rates` (`shipmentId`) for what a label would cost (reads, buys nothing).

Report in a few lines: overdue (how many, oldest), due today, waiting for a label, tracking not uploaded, refunds due in the next 3 days (see `handle-return`), and whether any channel's orders stopped coming in.

## 2. Prepare the work (only when asked)

| To | Tool |
|---|---|
| Make shipments for orders | `create-shipments` (`orderIds` up to 200; routing and shipping rules choose unless a warehouse or carrier is named; no label bought) |
| Ship what is in stock now, the rest later | `create-shipments` with `action: "part"` (up to 20 orders from `shipping-queue` `tab: "waiting"`; two parcels, so two labels; a person always approves; not put back) |
| Hold, release, cancel a shipment, or set its service | `update-shipment` (a person always approves a cancel; also the undo of `create-shipments`, which cancels) |
| Hold or release whole orders, snooze them, wake them | `hold-orders` (`reason` for a hold; `until` for a snooze, at most 30 days; an order without a shipment can only be snoozed) |
| Split a parcel, or put a split back | `update-shipment` (`action: "split"` with `items`: SKU and units; `"join"` with `intoShipmentId`) |
| Write down that a parcel is packed | `update-shipment` (`action: "packed"`, `weightKg`, size in cm; a person always approves) |
| Make, start, close or cancel a pick batch | `update-pick-batch` (shipments of ONE warehouse; a person approves each request in Nexus) |
| Buy labels | `buy-shipping-label` (`shipmentIds`; costs money in live mode: the preview gives each price, the total, and live or dry run) |
| Void a label that has not left | `void-shipping-label` |
| Mark shipped with tracking | `confirm-shipment` (uploads tracking to the channel; cannot be undone) |
| Book a carrier pickup | `schedule-pickup` |
| Note, tag or mark delivered | `update-order` |
| Read new orders now | `sync-orders-now` (`channel`: AMAZON or EBAY; at most once per channel every 10 minutes) |
| Cancel an order that has not shipped | `cancel-order` (`reason`; on the channel too — a live cancel refunds the buyer; cannot be undone) |
| Number invoices and credit notes | `issue-fiscal-document` (`orderIds` / `refundIds`; numbers are permanent; refused while company details are missing in Settings › Company) |

- Group the day's work in ONE `submit-change-plan` where the steps do not depend on each other (for example shipments for 30 orders + notes). A label can only be bought for a shipment that exists: shipments first, labels after they ran.
- Say `picked` or `packed` only when the person told you the goods are picked or packed: it is written down with their name.
- `hold-orders` `hold` is for shipments nobody worked on. For one that is picked, packed or in a batch use `hold-started` and say that this work is lost. `release` frees every held shipment of the order, also one that waits for stock: look at `shipping-queue` `tab: "held"` first.
- Show the money before asking: label totals per carrier, live or dry run.
- Messages to buyers: `buyer-message`. Returns and refunds: `handle-return`.
- `schedule-pickup` with SENDCLOUD: the dry run picks the carrier. With one pickup carrier, leave `carrierCode` out; with more, you must choose: the refusal lists them as "Name (code)" — "BRT (brt), DHL Express (dhl_express)" — so ask the person and pass the code as `carrierCode`. `contractId` only with `carrierCode`, when that carrier has several contracts (the refusal lists them). The province (BRT, GLS, Poste) and the phone (DHL Express, UPS) live on the warehouse and you cannot set them: tell the person which field of which warehouse to fill (Carriers › Sendcloud › Warehouses: Province, Pickup phone), then try again. MANUAL takes no `carrierCode` or `contractId`.
- Etsy tracking reaches Etsy only when the server's Etsy ship-confirm switch is on; otherwise the preview says nothing is sent.
