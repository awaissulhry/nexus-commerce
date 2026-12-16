---
name: fba-send
description: Plan a send to Amazon FBA in Nexus and follow it - read what each Amazon market needs and why (units, cases, boxes, pallets, kg, space at Amazon), what waits for a person today, put the units in the FBA draft, and read where a send stands and what Amazon has counted. Use when the person asks what to send to Amazon or FBA, why a number is what it is, about FBA proposals, runs, rules or limits, about a shipment to Amazon, or about units missing at Amazon.
---

# Send to Amazon FBA

Read, plan, fill the draft — a person sends it. An FBA quantity is Amazon's number: nothing here ever changes it.

## Ground rules

The Nexus server's instructions hold the rules for every change — say which business, read first and ask, one change plan for many changes, follow each change until approval-status says it ran, never an FBA quantity, never the old flat-file pages. Follow them. Read `business-overview` for the exact market codes before you name one.

- **Never work a number out yourself.** Give the units, cases and boxes as the tool answers them, with its own reasons (`why`, `leftOut`).
- **Markets that share one stock are one send.** `fba-send-needs` names them in `sharedStock`. Read ONE of these markets; never add their units together.
- **When something is missing.** If a tool is not offered, refuses, or is off for Claude, pass on the reason in plain words and carry on with the rest. An amount you do not get, or "(amount hidden)", means the person may not see money: say so, do not guess it.

## 1. What must go

`fba-send-needs` (`marketplace`, and `productIds` or `skus` for some only). Say, most urgent first: the SKU, the units (cases and loose), how many days Amazon's stock lasts, and the reason in one line. Then the whole send: boxes, pallets, kg, and whether it fits the space at Amazon (`fits: null` means not known — say that, never "yes").

- `amazonStockRead`: when Amazon's stock was last read. If `failed` is true or the read is old, say it first: the units may be wrong.
- `show: "left-out"`: the SKUs Nexus leaves out, each with its reason. A SKU left out is not "0 units needed".
- What-if: `days` (other days of cover, safety or transport), or `units` (the person's own numbers; `overFreeBy` says what is more than the free stock).

## 2. What waits today

`fba-today`: sends that need a decision, the last night's run, bookings that can still be voided, and exceptions. With `proposalId`: one exception and its fixes. `fba-proposals`: the proposals, the runs, one SKU's history (`productId`) and the limit checks. `fba-rules`: the rules and limits; `testRuleId` and `tryLimits` try something and save nothing.

A person decides an exception or a proposal in Nexus, under Fulfillment › Outbound › FBA. Claude never switches FBA Auto on.

## 3. Fill the draft

Show the lines and ask. Then `plan-fba-shipment` (`marketplace`, `lines` with `cases` or `units`, `from`): one request that a person approves. There is one open draft per warehouse and market; a SKU in it takes the new numbers. Tell the person everything in `beforeSending`: "Send to Amazon" would refuse these today.

A person then presses "Send to Amazon", chooses where it goes, and confirms Amazon's price.

## 4. Follow it

`fba-shipment-options` without `planId` lists the sends. With `planId`: the status, and what Amazon offers; `show` adds `details`, `boxes`, `labels`, `booking` (until when it can be voided) and `pallets`.

## 5. What Amazon counted

`fba-receiving` (`shipmentId`, from the list): sent against received per SKU. While `receivingClosed` is false Amazon still counts: a difference is not final. After that, `claim` shows the claim, its proof and what proof is missing. A person files it in Seller Central.
