---
name: stock-count
description: Count and correct stock at the business's own warehouses in Nexus - find what is due for a count, run a stock count (create, start, record what was counted, complete), show the differences, and apply them; or set counts directly, move stock between warehouses or bins, run a transfer order, hold or write off damaged units, and open a recall - each as a request a person approves. Never touches Amazon FBA or Shopify locations. Use when the person wants to count stock, fix a stock number, do a cycle count or inventory, move stock between warehouses or bins, hold damaged units, keep bins, or recall a batch.
---

# Stock count

Stock changes only through Nexus's own movements, each one audited, and every listing that follows stock shows the new number. Amazon FBA stock is Amazon's number and Shopify locations are Shopify's: neither is counted or set here. A product that sells from another business's shared stock has no own stock row.

## Ground rules

The Nexus server's instructions hold the rules for every change — say which business, read first and ask, one change plan for many changes, follow each change until approval-status says it ran, a temporary ad stop is lower bids (a real pause only when the person means one), never an FBA quantity, never the old flat-file pages. Follow them. Read `business-overview` for the exact market codes and account ids before you name one.

- **When something is missing.** If no Nexus tools are available, Nexus is not connected or its server is off (Claude Code: `/mcp`, choose Nexus, Authenticate; claude.ai: Customize › Connectors). If a tool is not offered, refuses, or says it is turned off for Claude, pass on the reason in plain words and carry on with the rest.

## 1. Read

- `stock-locations`: every location, who owns its number (nexus, amazon-fba, shopify), the markets it serves and its totals. Only `nexus` locations can be counted or set. `ownWarehouses` is the Stock page's own totals; `unitsOnParents` there are units on a parent product: somebody must move them to a size. With `location`: its bins, what is in each, and the units in no bin.
- `transfer-orders`: transfer orders between own warehouses and what is still in transit. `lot-trace`: lots and their expiry, where a lot went, recalls, serial numbers.
- `cycle-counts`: the counts and their status; `dueAt` (a location code) lists the products due for a count there; `countId` gives one count's items (expected, counted, variance).
- `stock-search` (`location`, `band`: out, critical, low; `belowThreshold`), `stock-levels` (`productId`), `stock-movements` (`productId` or `sku`, `kind`, `since`) for why a number is what it is.

## 2. A stock count (the careful way)

One request per stage, because each needs the one before to have run:

1. `stock-count` `action: "create"` with `location` (the expected numbers are taken then), and a `note`.
2. `stock-count` `action: "start"` with the `countId` (`cycle-counts` names it).
3. `stock-count` `action: "record"` with `items` (`productId` + `counted`, up to 250 per request; more in ONE plan of several record steps). `action: "ignore"` leaves products out.
4. `stock-count` `action: "complete"`.
5. Show the differences from `cycle-counts` (`countId`): per item expected → counted, and the biggest gaps first. Ask about any large one before going on.
6. `reconcile-stock-count` (`countId`, optional `productIds`): stock moves by counted − expected, one movement each. A sale between the approval and the run stops it: read again and ask again.

## 3. Quicker fixes

| To | Tool |
|---|---|
| Set the on-hand count (the absolute number) | `set-stock` (`items`: `productId`, `location`, `quantity`, up to 250; `reason`: INVENTORY_COUNT, MANUAL_ADJUSTMENT or WRITE_OFF; `note`) |
| Move units between own warehouses at once | `transfer-stock` (`items`: `productId`, `fromLocation`, `toLocation`, `quantity`; out and in together) |
| Move units between two bins of one warehouse | `transfer-stock` with `action: "bins"` (`items`: `productId`, `fromLocation`, `fromBin`, `toBin`, `quantity`; no count and no listing changes) |
| Move units that travel for a while | `update-transfer-order`, see section 4 |
| Hold units (a promotion, a customer; or units that may not be sold) | `reserve-stock` `action: "reserve"` (`reason`: MANUAL_HOLD, PROMOTION, DAMAGED, QUARANTINE, QC_HOLD; the last three have no end date) |
| Give held units back, all or some | `reserve-stock` `action: "release"` (`reservationId` from `stock-reservations`, `quantity`). Channels can show more units, so a person always decides |
| Take damaged units out of stock for good | `reserve-stock` `action: "write-off"` on a DAMAGED, QUARANTINE or QC_HOLD hold. No undo: a person always decides |
| Create, rename, switch off or on an own warehouse | `set-stock-location` (switch off only at 0 units, never the default one; a person always decides `restore`) |
| Make, describe, switch off or on a bin | `set-stock-location` (`action`: create-bin, change-bin, bin-off, bin-on; `location`, `bin`). Off only when empty |

## 4. Transfer orders and recalls

- `update-transfer-order`: `create` a draft (`fromLocation`, `toLocation`, `lines`), `edit` it, `ready` (the units are held and leave sale), `send`, `receive` (`lines`: what arrived now), `close` with `rest` (`return`: the rest went back; `lost`: it is written off), or `cancel` before it is sent. One request per step. A person always decides send, receive, close and cancel. Say what was really counted on arrival, never what was planned.
- `update-recall`: `open` a recall on a lot (`lotId` from `lot-trace`, `reason`): Nexus does not choose that lot for new orders. It holds nothing: hold the units with `reserve-stock` too (QUARANTINE). The only way back is `close`, and a person always decides it.
- Serial numbers are read only (`lot-trace`).

## Always

- Show before asking: per product and location, the number now → after, and which channels will show the change.
- How each listing takes its number (pin, follow, buffer, push now) is per listing: `set-listing-stock` with targets from `listing-matrix` (see `list-product`). Amazon's EU markets share ONE quantity.
