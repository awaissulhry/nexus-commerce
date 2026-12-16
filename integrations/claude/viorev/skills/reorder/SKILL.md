---
name: reorder
description: Reorder stock in Nexus - read what needs reordering and from which supplier, draft the purchase orders, then submit, approve and send each one as its own request a person approves (sending e-mails the supplier and commits the spend), and receive the goods when they arrive. Use when the person asks what to reorder, to restock, to draft or send a purchase order, about suppliers, or about goods arriving.
---

# Reorder

Suggest, draft, approve, send — then receive. A draft goes nowhere. Sending a purchase order e-mails the supplier and commits the money: it is one request per PO, never automatic, and cannot be taken back. Supplier costs and PO totals show only to a person who may see them.

## Ground rules

The Nexus server's instructions hold the rules for every change — say which business, read first and ask, one change plan for many changes, follow each change until approval-status says it ran, a temporary ad stop is lower bids (a real pause only when the person means one), never an FBA quantity, never the old flat-file pages. Follow them. Read `business-overview` for the exact market codes and account ids before you name one.

- **When something is missing.** If no Nexus tools are available, Nexus is not connected or its server is off (Claude Code: `/mcp`, choose Nexus, Authenticate; claude.ai: Customize › Connectors). If a tool is not offered, refuses, or says it is turned off for Claude, pass on the reason in plain words and carry on with the rest.

## 1. What needs reordering

- `replenishment-suggestions` (`urgency`: CRITICAL, HIGH, …): per product how much and when, days of stock left, sales per day, lead time, Amazon's own restock number; with `productId`, its suppliers ranked for this order and when it runs out.
- `replenishment-forecast` (`productId`), `stock-levels` (`productId`) and `fba-inventory` for the detail. FBA stock is Amazon's number: read only.
- `supply-status`: which SKUs are out, critical or low (own warehouses and Amazon), why, and the next step; `story` (a product id) tells what moved one SKU's supply and what is on its way.
- `replenishment-setup`: the reorder settings per product (low level, reorder point, order units, supplier), the sales events, the what-ifs, the nightly jobs, and whether Nexus makes orders by itself (read only: Claude never switches that).
- `supplier-search` (`supplierId` for one: products, cost, MOQ, case pack, lead time, recent POs) and `purchase-orders` (`status`, `supplierId`, `lateOnly`) for what is already on order.

Show per supplier: products, suggested quantities (rounded to MOQ and case pack), expected arrival, and the total when visible. Ask which to order.

## 2. Tidy the suggestions (optional)

`replenishment-action`: dismiss or restore a suggestion, choose a product's `preferred` supplier, link a `substitute`, or set the cash on hand. Supplier details and prices: `upsert-supplier` (a supplier is switched off, never deleted).

## 2b. Change how Nexus counts (optional)

Read `replenishment-setup` first: it has the ids and the `updatedAt` to pass as `version`.

- `set-reorder-settings` (`items`, one per product): `low-level` (`minStock`), or `reorder` (`reorderPoint`, `reorderQuantity`, `supplierId`; null = Nexus works it out). A person always decides `reorder`: automatic orders count with it.
- `set-retail-event`: make, change or delete an own sales event (`expectedLift` 2 = twice the sales). A person always decides. Calendar, Pricing and ads-rule events are changed in Pricing.
- `run-supply-scenario`: make, change or run a what-if (sales go up, goods come later, another supplier). It changes nothing real; read the result per SKU with `replenishment-setup` (`scenarioId`, `runId`).

Claude never switches automatic orders on or off, for the business, a supplier or a product.

## 3. Draft

`draft-purchase-order`: a new PO for a `supplierId` from `lines` (`productId`, `quantity`, optional `unitCostCents`) or `fromSuggestions: true`; or change a DRAFT (`purchaseOrderId` + the `version` you read). Several suppliers: ONE `submit-change-plan` with one draft step each.

## 4. Submit, approve, send — one PO per request

After the draft ran, read it with `purchase-orders` (`purchaseOrderId`) for its id, total and `version`, show it, and ask. Then `advance-purchase-order` (`purchaseOrderId`, `transition`, `version`):

- `submit-for-review` (straight to approved when no approval is needed and the total is under the threshold), `approve`, `send` (e-mails the supplier with an acknowledgement link), `acknowledge` (the supplier confirmed).
- Each transition is its own request and its own card: the card shows the supplier's e-mail, the total and currency, and whether the e-mail really goes out. Never put several POs' sends in one plan.
- A PO not yet sent can be cancelled: `cancel-purchase-order` (`reason`). A sent PO is cancelled with the supplier.

## 5. When goods arrive

- `inbound-shipments` (`query`, `status`, `delayedOnly`) for what is on the way; `update-inbound-shipment` for reference, carrier, tracking, expected date, costs or status.
- `receive-stock` (`shipmentId` or a sent `purchaseOrderId`, `lines` with `qc` PASS / HOLD / FAIL, and `bin` for the bin the units go to): units that pass go into stock; never more than still expected. A shortage or damage: `action: "report-discrepancy"`.
- Landed cost: `set-product-costs` with the received `purchaseOrderId`.

Sending stock into Amazon FBA: use the `fba-send` skill (`fba-send-needs` says what must go and why; `plan-fba-shipment` fills the draft; `send-fba-shipment` asks to send it).
