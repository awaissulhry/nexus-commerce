---
name: fba-send
description: Plan a send to Amazon FBA in Nexus, ask to send, book and ship it, and follow it - read what each Amazon market needs and why (units, cases, boxes, pallets, kg, space at Amazon), what waits for a person today, put the units in the FBA draft, decide proposals, set rules, case sizes and boxes, and read where a send stands, what Amazon has counted and its claim. Use when the person asks what to send to Amazon or FBA, why a number is what it is, about FBA proposals, runs, rules or limits, about case sizes or what is in a box, about a shipment to Amazon, or about units missing at Amazon.
---

# Send to Amazon FBA

Read, plan, fill the draft, then ask for each step at Amazon: a person approves each one in Nexus. An FBA quantity is Amazon's number: nothing here ever changes it.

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

A person decides an exception in Nexus, under Fulfillment › Outbound › FBA. For a proposal, show its lines and ask, then `decide-fba-proposal`: `approve` (the units go into the draft), `skip` or `edit` (both with the person's reason), or `undo` while the draft was not sent.

Rules: `set-fba-rule` makes, changes or deletes a rule, changes the days and the rounding, and only LOWERS a limit. A new rule is OFF; a person switches it on in Nexus. A person always approves a change or a delete of a rule, and a change of the days or the rounding. To raise a limit or change the own stock floor, send the person to Nexus. Claude never switches FBA Auto on.

## 3. Fill the draft

Show the lines and ask. Then `plan-fba-shipment` (`marketplace`, `lines` with `cases` or `units`, `from`): one request that a person approves. There is one open draft per warehouse and market; a SKU in it takes the new numbers. Tell the person everything in `beforeSending`: "Send to Amazon" would refuse these today.

It also takes a new day (`readyToShipOn`) or `mixedBox`, alone or with lines. `owners` is for SKUs without a prep or label owner: ask the person who preps and who labels, never choose. `action: "delete"` (`planId`) deletes a whole draft: it does not come back.

A SKU without a case size: ask the person for the units, size and weight of a case, then `set-case-sizes`. `sizes` is the full list: name the sizes to keep too. If it refuses because of sealed cases, tell the person that `open-cases` makes them loose units for good, and ask.

## 4. Send it, book it, ship it

A person approves each of these requests in Nexus, always. Show the plan, ask, then make ONE request and wait: read `approval-status` and `fba-shipment-options` before the next step.

1. `send-fba-shipment` `action: "send"`: the draft goes to Amazon and its units are held. Nothing is booked. Amazon needs some minutes for its options.
2. Boxes packed and weighed: `action: "boxes"`. It comes before the booking, because Amazon makes new options for the real boxes. `accept: ["WEIGHT_UNVERIFIED"]` only when the person says that typed weights may go.
3. `fba-shipment-options`: show each option with its places, carrier, fees, price and end time. Ask which one. Then `confirm-fba-placement` `action: "book"` with `placementOptionId` and `shipments`, or without both for the cheapest offer. Booking is final at Amazon.
4. `ship-fba-shipment` `action: "labels"` makes the PDF; a person prints it.
5. `ship-fba-shipment` `action: "shipped"` (`shipmentId`) only when the person says that the boxes left. The own stock goes down for good. Your own carrier needs one tracking number per box (`tracking`); Amazon's carrier needs none.

- **The price is exact.** When Amazon's price, currency or option changed, nothing is booked. Say so, ask for new options (`action: "options"`), and show the new price. A choice with an Amazon fee above 0 can be approved by the Owner only.
- **No clear answer from Amazon** means it may have worked. Never ask for another way around it. The same request again is safe: Nexus reads Amazon first.
- **Taking it back.** Before a booking: `send-fba-shipment` `action: "cancel"`. A booked Amazon carrier: `confirm-fba-placement` `action: "void"` before `voidableUntil`; it cancels the whole send. After "shipped" there is no way back.
- A failed step: `action: "retry"`. A failed booking is tried again by a person in Nexus.
- **Pallets**: read them only. A person asks for the quote and books.

## 5. Follow it

`fba-shipment-options` without `planId` lists the sends. With `planId`: the status, and what Amazon offers; `show` adds `details`, `boxes`, `labels`, `booking` (until when it can be voided) and `pallets`.

While a person packs, `set-fba-boxes` writes down one real box: `open`, `change`, `close` or `reopen`, with `contents` (ALL that is in it) and `weightKg`. Use only what the person tells you; never fill a box from the plan. The weight is kept as typed, not as read from a scale.

## 6. What Amazon counted

`fba-receiving` (`shipmentId`, from the list): sent against received per SKU. While `receivingClosed` is false Amazon still counts: a difference is not final. After that, `claim` shows the claim, its proof and what proof is missing.

`update-fba-claim`: `draft` it, `change` its words, `file` with the case number after a person filed it in Seller Central, `close` it with Amazon's answer. Never say a claim was filed before the person gives you the case number.
