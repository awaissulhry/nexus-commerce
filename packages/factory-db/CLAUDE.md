# packages/factory-db — the factory's Prisma schema, migrations, policies and scoped client

Prisma 7.10 with a schema folder, `prisma/schema/`: `schema.prisma` holds the generator and the datasource, and each
module adds its own `<module>.prisma` (`_core.prisma`: Tenant, Company, Site, Line, WorkCentre, Station). The client is
generated into `src/generated/prisma` (git-ignored), never into `node_modules`, where Commerce's client lives.

## What it offers
- `@nexus/factory-db`: `openFactoryDatabase({ connectionString })` → `withScope(scope, client => …)`. One audited pg
  pool for the runtime login `factory_app` (db-kit's `AuditedPool`; the first connection is audited at open, so an
  unsafe login stops the boot), and one Prisma client per scope, all on ONE shared Prisma
  engine (`src/shared-engine.ts`), kept in a cache (`clientCapacity`, default 64, least recently used idle one dropped;
  nobody waits for a place). Scopes: `office` (tenantId, actorId), `floor`
  (+ siteId), `partner` (+ partyId), `platform` (none). Ids are UUIDs; a missing value throws before any query. Use a
  client only inside its callback. Also the model types and enums. Never the PrismaClient class.
- One engine, many scopes (`src/shared-engine.ts`): Prisma's engine takes about 165 MB of heap (12-22; it decodes the generated
  parameterization graph into objects) and 25 MB outside it, so there is one per process. Each scope has a small client of its own (0.1-3 MB, about 1 ms) whose engine calls run inside
  `SharedTenantPg.runInScope(scope, …)`. Never let two scopes share a client: Prisma joins the reads by id of one client that
  arrive in one tick into one statement. It stands on inner fields of Prisma 7.10: a new Prisma version refuses to start until its engine
  was read again and `REVIEWED_PRISMA_VERSION` moved. `shared-engine.pg.vitest.test.ts` is the proof (51 scopes at once on 8
  connections, failures in the middle, every statement on the wire checked); change nothing here without it.
- Connections: the pool's are few and all scopes share them. Inside an open transaction (`command`'s work, `$transaction`) never ask for
  a second one: no `withScope`/`withClient` for another scope, no `client` where `tx` is meant. Read before the transaction, or on
  its `tx`. Where a read must happen inside, in another scope and under the transaction's locks (the floor may not see the rows itself), say
  `besideTransaction(() => …)`: it runs on the inner lane, 3 connections of their own whose work waits for nobody. It is right only when all three
  hold: a read, that the transaction's own role may not do, and that must see the state under its locks. The database refuses a write there and
  ends a statement after 5 s; a transaction on the lane opens nothing further.
  Without it, and for a third connection from the lane, the call is refused (`inside_transaction`) while building and testing; on a live server it goes
  on the inner lane as well and is reported with its place (`insideTransaction: 'report'`). No place on the lane in time (`no_connection`) and a
  statement past its limit are answered 503 "busy, try again" by the API. `query_timeout` is refused for the pool; session advisory locks
  are refused by db-kit's guard.
- The same tick: Prisma starts everything one client was asked in a tick together, in the context of whoever asked first. `ownContexts` runs each part in
  the context of its own requests and joins nothing inside a transaction with anything outside it, so one request never decides for another.
- The engine's life: when Prisma's query compiler panics, the engine is retired, not stopped: what runs on it goes on to its end, new
  calls get a new engine, and it is reported. `shared-fate.pg.vitest.test.ts` holds this, the lanes and the plan cache (4,000 plans, about 13 KB each).
- A client is chosen by the role and the settings the walls read (tenant; site; party), never by the actor: the actor is
  required in every office, floor and partner scope but is not a database setting, and every actor of a tenant, site or party
  shares one client. `client.vitest.test.ts` fails when a migration reads a setting no scope sets (a guard on
  `factory.actor_id` would put the actor back into `SCOPE_DEFINITIONS` and the cache back to one client per person), and when
  the engine or a client costs more heap than `ENGINE_HEAP_BOUND_MB` / `CLIENT_HEAP_BOUND_MB`. What must fit is the start of the
  program + the engine + the clients: factory-api's `src/core/memory-budget.vitest.test.ts` does that sum against the live heap limits.
- `@nexus/factory-db/testing`: `migratedDatabase(label)`, a throwaway database copied from `factory_tpl_<hash of the migrations>` (B-W2b-F27, `src/testing/template.ts`: built once per migration set under the lock, then `CREATE DATABASE … TEMPLATE` without it); `FACTORY_PG_TEST_TEMPLATE=off` migrates each one from zero instead.
- The test migration lock (B-W2b-F11, `src/testing/migration-lock.ts`): builds of test databases on one server take
  turns under `MIGRATION_LOCK`, now a transaction-level advisory lock on a connection of its own that is closed when the
  build ends. A killed process frees it at once; one that stops acting (frozen, stalled, a lost socket) stops its
  `SELECT 1` heartbeat, and the server ends its session after 60 s idle (`idle_in_transaction_session_timeout`); a
  build that holds it over 5 min gives it back and fails. A waiter waits 5 s at a time and reads the holder from
  `pg_locks` and `pg_stat_activity`; a holder idle for 3 min, or 15 min of waiting, ends the wait with a
  `MigrationLockError` that names it (pid, application_name, state, idle time, last query). The kit never ends anyone
  else's session. Every kit connection is named `factory-test <lock|root|admin> <client pid> <database>`, so a holder can
  be traced to its process (Docker hides the client port). `check-migrations-replay` takes the same lock (B-W2b-F15:
  `withMigrationLock`, `prisma migrate deploy` as an asynchronous child the lost lock kills; its connections named
  `factory-test <lock|root|admin> <pid> replay_<hex>`); an older worktree's copy may still take the old session-level lock on
  the same key, and the two exclude each other. A Mac that sleeps freezes every holder and the server alike, and on
  waking the server counts the sleep as idle time (11-07's 600 s "stuck" holder matched a 596 s sleep): a build caught
  by a sleep may lose the lock and fail with a clear message; run it again.
- `@nexus/factory-db/test-database`: the test-database guard.
- The walls (`src/roles.ts`, plan A1 §2.2): NOLOGIN roles `factory_runtime`, `factory_floor_runtime`,
  `factory_partner_runtime`, `factory_platform`; the login `factory_app` enters each WITH INHERIT FALSE, SET TRUE, so
  outside a role it reads nothing; only it may EXECUTE `set_config`. The migrations run as the owner login, never as
  `factory_app`; the migrations create `factory_app` without a password (Railway's is set once by hand).

## Commands
    cd packages/factory-db && npx prisma validate
    npm run generate -w @nexus/factory-db             # typecheck runs it first
    npm run typecheck -w @nexus/factory-db
    cd packages/factory-db && npx vitest run          # pure + real PostgreSQL (local stack), about 3 s
    node scripts/factory/run-pg-tests.mjs [filter]    # the PostgreSQL tests of every factory workspace
    node scripts/factory/check-ownership.mjs          # also in run-guards
    node scripts/factory/check-policy-parity.mjs      # also in run-guards
    node scripts/factory/check-migrations-replay.mjs  # = npm run check:drift -w @nexus/factory-db; needs the stack
    FACTORY_MIGRATION_DATABASE_URL=postgresql://postgres@127.0.0.1:5442/factory_<step> npm run migrate -w @nexus/factory-db
    FACTORY_DATABASE_URL=postgresql://factory_app@127.0.0.1:5442/factory_<step> npm run seed -w @nexus/factory-db
    npm run seed:files -w @nexus/factory-api          # then the seeded files' bytes in the stack's store (B-W2b-F59)

## A schema change
1. Edit your module's `prisma/schema/<module>.prisma` (conventions at the top of `_core.prisma`) and classify every new
   model in `ownership/<module>.json` (rules in `src/ownership.ts`).
2. `npm run migration -w @nexus/factory-db -- <YYYYMMDDHHmm>_<module>_<name>` (diff of the migrations, applied to a
   throwaway database, against the schema), then `npm run policies -w @nexus/factory-db -- <YYYYMMDDHHmm>_<module>_policies`
   (a later timestamp). Folder names: `<timestamp>_<module>_<name>`, so `_core` gives `…__core_…`.
3. Run the schema checks above and the PostgreSQL tests; the isolation tests cover a new table by themselves.
4. Merging (the lead, under the schema token, plan §2.1): merge `origin/main`, delete the branch's GENERATED migration
   folders, re-run step 2 with new timestamps, re-run the checks, merge, release the token. The hand-written folders
   (`…_audit_append_only`, `…_numbering_guards`, `…_outbox_guard`, `…_integration_guards`, `…_files_guards`,
   `…_links_guards`, `…_threads_guards`, `…_print_guards`, `…_parties_guards`, `…_email_guards`, `…_product_guards`,
   `…_email_in_guards`, `…_sales_guards`, `…_supply_guards`, `…_production_guards`, `…_quality_shipping_guards`,
   `…_money_guards`, `…_costing_guards`, `…_money_sdi_archive_guards`, `…_sales_settings_guards`,
   `…_inventory_issue_work_order_guards`, `…_company_bank_details_guards`, `…_privacy_guards` (it also redefines
   production's `factory_production_check_subject`), `…_quality_lab_guards` (it also redefines the register's
   `factory_ppe_register_entry_guard`: source type LabResult), `…_supply_po_proposals_guards` (it redefines the two
   purchase order functions of `…_supply_guards`), `…_production_scan_records_guards`, `…_numbering_floor_guards`,
   `…_production_garment_labels_guards` (it redefines the quality step's `factory_style_garment_tracking_guard`),
   `…_quality_final_release_guards` (it redefines the quality step's maker, inspection, release, reversal and serial
   functions), `…_production_leftovers_guards` (it redefines production's `factory_production_settings_guard` and
   `factory_bundle_guard` and supply's `factory_hide_guard`), `…_numbering_floor_documents_guards` (the floor's series and
   numbers; Inspection/QualityRelease numbers given once), `…_floor_sync_guards` (the floor sync's ledger append-only,
   refused actions closed once), `…_insights_attention_actions_guards` (Today's actions: the history append-only, a
   resolution needs its note, every action in its history at commit), `…_platform_w2a_guards` (W2a wave 1/7: calendars,
   notifications, tasks, views, exports, alerts, timers, reasons, search, drills; it redefines files'
   `factory_stored_file_guard` (the virus scan) and the three Today functions of `…_insights_attention_actions_guards`
   (the snooze)), `…_sales_w2a_guards` (W2a wave 2/7: terms, price lists, amendments, schedules, returns, repairs,
   complaints; it redefines sales' `factory_sales_order_line_guard` (closing short), the sales settings'
   `factory_sales_settings_guard` (return policy) and the register's `factory_ppe_register_entry_guard` (source type
   Complaint)), `…_supply_w2a_guards` (W2a wave 3/7: PO revisions and reminders append-only, claims, discrepancies,
   subcontract orders, type-change reviews; it redefines the two purchase order functions of
   `…_supply_po_proposals_guards`), `…_stock_plan_w2a_guards` (W2a wave 4/7: reservations, counts and their history,
   item parameters, settings, capacity, pegging append-only, exceptions; it redefines supply's
   `factory_material_requirement_guard` (the firm planned order)), `…_production_w2a_guards` (W2a wave 5/7: the work-order gate and hold, repair kind,
   line, bundle split, finished goods and production receipts, rework, replacements, plan versions and slots; it
   redefines production's `factory_work_order_guard` and `factory_work_order_size_guard` and wave 4's
   `factory_reservation_guard` (a held work order's reservations stay open)), `…_quality_plant_w2a_guards` (W2a wave 6/7:
   the defect library, disposition codes, holds and what they block (issue, cut, scan, release, packing, shipping), NCRs,
   machines and the unsafe lock, maintenance, freight; it redefines shipping's `factory_shipment_guard` (freight,
   transport evidence) and `factory_ddt_check` (a DDT for another reason) and the register's
   `factory_ppe_register_entry_guard` (source type Nonconformance)), `…_money_w2a_guards` (W2a wave 7/7: refunds, reminders, supplier invoices and their match, standard costs, the cost ledger append-only, accounting exports, period locks; it redefines money's `factory_invoice_check_issue`, `factory_invoice_line_guard`, `factory_payment_guard` and `factory_payment_allocation_check`, and adds its own period-lock triggers on Invoice, Payment and StockMove and the method lock on CostingSettings), `…_sales_advance_invoice_guards` (B-W2a-F2, no schema folder of its own: it redefines
   the wave-2 `factory_sales_order_milestone_guard` so a BEFORE_SHIPPING step may name its own deposit request too), `…_followups_stock_w2b_guards` (W2b wave 1/7, B-W2b-01: move reasons CUSTOMER_RETURN / SUPPLIER_RETURN / SHIPMENT and reason codes, hides coming back from SCRAPPED or RETURNED, the system release of a reservation, the posted receipt's DDT correction, claim and discrepancy reason codes, the claim line's replacement DDT, freight cost and transport mode, generated documents and subcontract receipts append-only, subcontract bundles, the outside operation's scan, scrap reason words, the split reason, work-order kits; it redefines supply's `factory_stock_move_check` and `factory_goods_receipt_guard`, the leftovers' `factory_hide_guard`, wave 5's `factory_reservation_guard`, wave 3's `factory_supplier_claim_line_guard`, wave 6's `factory_shipment_guard` and production's `factory_operation_scan_check`, `…_followups_quality_money_w2b_guards` (W2b wave 2/7: certificate renewals, purchasing and payables settings, files of several supplier invoices, the SDI inbox, interest reference rates, the live-number and one-delivery partial uniques of SupplierInvoice, the deferred `PaymentAllocation_carry_due`; it redefines numbering's two floor document functions (HOLD, NCR), `factory_material_requirement_guard` (a carried firm line made planned again), `factory_work_order_cost_entry_check` (scrap of a hand-opened rework), `factory_supplier_invoice_guard` (lotto, claim), `factory_payment_allocation_check` (a NONE deposit carried onto the invoice) and `factory_refund_guard` (the reason), `…_followups_platform_w2b_guards` (W2b wave 3/7: dated customer price lists, first-load steps written once, report runs never changed, a lifted suppression and one block in force per address, the personal default view, Style's copied-from, Role.requireMfaSince kept by the database, a supplier calendar's time zone; it makes ExportJob's view key ON DELETE SET NULL ("viewId") and redefines wave 1's `factory_export_job_guard` (the cleared view) and wave 2's `factory_sales_order_line_guard` (the closed-short reason code), `…_people_w2b_guards` (W2b wave 4/7: employees, teams and loans, leaver cases and steps, people settings, the legal gate per site and purpose, skills, levels and machine authorisations; its own triggers on Line (the area) and Worker / Employee (one office account per person); no W0-W2a function redefined), `…_time_w2b_guards` (W2b wave 5/7: roster,
   overtime asks and answers, clock events append-only, attendance days and anomalies, absences, overtime entries,
   timesheets, the month close that nothing is written into once closed, corrections append-only, working-time limits;
   it redefines no earlier function), `…_pay_w2b_guards` (W2b wave 6/7: piece pay and the payroll export; its own functions
   only, no earlier body redefined; it calls money's `factory_money_rome_day`), `…_floor_work_w2b_guards` (W2b wave
   7/7: operation timing, team members and ticked steps append-only, off-standard time and line days, LabourEdit
   append-only, disputes, dispatch, coupons, scan findings, crews, device modes, help calls, targets, handover notes;
   it redefines production's `factory_work_order_guard` (rush, split) and pay's `factory_earnings_entry_check` and
   `factory_held_scan_guard` (PARTIAL and HAND_BACK pay and hold their pieces), and recreates the OperationScan
   triggers `OperationScan_check`, `OperationScan_awaits_hold` and `OperationScan_awaits_quality_hold` with WHEN
   clauses, their functions untouched), `…_followups_people_pay_w2b1_guards` (W2b schema wave 9/16, B-W2b-75: the standard review limits, the printer of statements and the labour consultant in the people settings, a layout's confirmation, the payroll code, EarningsKind BONUS inside the legal switch's window; it redefines people's `factory_people_settings_guard`, pay's `factory_payroll_export_layout_guard` and wave 7's `factory_earnings_entry_check`), `…_followups_people_pay_w2b1_copy` (B-W2b-89, data only: moves the CARRIED row of an export's checks into `correctionsCarried` with `PayrollExport_guard` off for that one statement, a layout's `definition.confirmation` into its columns and `definition.companyCode` into Company.payrollCode; a regenerated policy migration follows it), `…_followups_f1_w2b_guards` (B-W2b-F1: a new hold comes numbered;
   Shipment.carrierReturnReceivedAt set once while RETURNED, then the release cap no longer counts that shipment and its
   SHIPPED serials may go back to RELEASED; the RMA as a PPE register source; it redefines wave 2's
   `factory_quality_hold_number_guard`, wave 1's `factory_shipment_guard`, shipping's `factory_shipment_line_guard`, the
   final release's `factory_garment_serial_guard` and wave 6's `factory_ppe_register_entry_guard`, and fills the new
   column for carrier returns received before it),
   `…_followups_floor_w2b_guards` (W2b wave 8/16, B-W2b-74: COUPON a scan-id
   kind, unplanned operations and the parallel group's frozen copy, a floor session's decision of a correction, scrap
   approvals, the work order of an off-standard block, what a material call asks, an unplanned operation's piece rate; it
   redefines numbering's `factory_number_series_document_kind` and `factory_number_block_guard`, production's
   `factory_work_order_operation_guard` and the scan records' `factory_scan_correction_request_guard`, and recreates
   `OffStandardEntry_edit_recorded` with the work order among its facts),
   `…_inspection_plans_w2b_guards` (W2b wave 10/16: plans and versions (a second person approves, then frozen with their
   checks), AQL profiles (critical locked at 0) and assignments, the rules that open an inspection, incoming inspections with
   hides, rolls and components, in-process checks, results, measurements, amendments append-only; no W1 inspection or release
   function is redefined: it adds its own triggers `Inspection_plan_guard` and `OperationScan_awaits_first_piece`, and
   redefines numbering's two floor document functions (INCOMING_INSPECTION)),
   `…_quality_problems_w2b_guards` (W2b wave 11/16, B-W2b-79: CAPA and 8D with sources and actions, cause codes, a defect
   charged to its operation, NCR cost lines and concessions, hold groups, the bench settings and the four-eyes list, alert
   rules, the complaint's investigation and letter, a document of a record with no site; it redefines wave 6's
   `factory_nonconformance_guard`, the final release's `factory_quality_release_check` and wave 1's
   `factory_generated_document_check`, which waves 14 and 15 extend with their record tables),
   `…_leather_stock_w2b_guards` (W2b wave 12/16: leather grades and article rules, shade groups, hide marks, hide measures
   append-only, remnants, fabric rolls, protector lots, consumables by pack, ROLL and REMNANT as scan-id kinds, the move reason
   REMNANT as RETURN's twin; it redefines numbering's `factory_number_series_document_kind` and `factory_number_block_guard`,
   wave 1's `factory_stock_move_check` and `factory_hide_guard`, production's `factory_cut_log_check` and wave 2's
   `factory_work_order_cost_entry_check`, and recreates the trigger `StockMove_bound_to_work_order` with REMNANT in its WHEN),
   `…_cutting_room_w2b_guards` (W2b wave 13/16: cut orders and lines, cut and recut tickets (one per lay, one per leather cut order:
   partial uniques), lays with the ply check at both ends, lay rolls of one shade, ply runs, the reconciliation append-only, the
   consumption, secondary processes, trolleys to sewing, pattern pieces frozen with their revision (it reuses the product part rule),
   second quality; its own trigger `CutLog_cutting_rules` (photo, thickness, overrides) and no cut log function touched; it redefines
   wave 5's `factory_rework_order_guard` (the repair station's scans) and `factory_replacement_request_guard` (the recut ticket)),
   `…_plant_care_w2b_guards` (W2b wave 14/16: check types, plans (one active per machine and type: a partial unique) and results
   append-only (corrected once: a partial unique), the machine status history append-only, written by its own trigger
   `Machine_status_history` on every status change, clicking dies, the site's plant rules held at Owner answer H1, routing rules;
   its own trigger `StoredFile_floor_guard` (the floor adds and confirms only the photos and voice notes of a request or job); it
   redefines wave 6's `factory_maintenance_request_guard` (progress, routing, escalation) and `factory_maintenance_job_guard`
   (failure code, minutes, the lead's confirmation, the check result) and wave 11's `factory_generated_document_check` (CHECK_REPORT
   of its MachineCheckResult)),
   `…_safety_w2b_guards` (W2b wave 15/16: the safety organisation and the RLS notice, typed deadlines (one next per occurrence: a
   partial unique), DVR versions frozen until signed, their signatures append-only (one per role: a key), measures, role sheets with
   their risks, kits and courses, the course catalogue, sessions, attendance (one per person: a key) signed with the PIN only by a
   floor session, training records append-only (corrected once, one per attendance: partial uniques), the instruction register,
   PPE items and PPE issues append-only (voided once by a VOID row: a partial unique); its own trigger `Employee_role_sheet_check`
   (Employee's guard untouched); it redefines wave 14's `factory_generated_document_check` (DVR_FROZEN of its
   RiskAssessmentVersion, PPE_RECEIPT of its PpeIssue)),
   `…_protected_safety_w2b_guards` (W2b wave 16/16, protected safety data: health plans (one per role: a key), visits, fitness
   judgements (outcome and task limits only, voided once, one live per visit: a partial unique), the view log ProtectedView
   append-only, incidents (numbered from the floor's INCIDENT series; a nameless report holds no reporter, creator or tablet;
   closing held while an action or a filing waits), the people involved (the floor inserts, never reads), actions, INAIL filings
   (48 hours from the certificate; one per person and type: a key), chemicals and data sheets (one current per language: a
   partial unique); its own triggers `StoredFile_protected_office_only` and `SearchEntry_not_protected`; it redefines wave 10's
   numbering floor functions `factory_number_series_floor_guard` and `factory_number_allocation_floor_guard` (INCIDENT)),
   `…_portal_identity_w2b_guards` (W2b schema wave 17/22, B-W2b-152: a person's audience (a partner user has one party
   and a fitting kind, never a password; a guest's access ends), sessions bound to their person's party (30 minutes idle,
   12 hours at most; office previews), partner invitations, a partner role at most the price grain and its assignments
   bound to the person's party, sign-in codes (15 minutes, 5 tries, hashes only, one live per person and purpose: a partial
   unique; dead codes never open again), portal settings, company branding, the portal terms' acknowledgements append-only;
   its own triggers on User, Session, Invitation, Role and RoleAssignment, no earlier function redefined),
   `…_mailbox_guards` (one mailbox account per tenant, for no single company, without a key once disconnected; why a mail waits only
   while it is queued; it redefines `factory_email_outbound_guard`: a mail that never left goes back into the queue,
   `factory_email_outbound_undo_check`: one that waits may be taken back, and `factory_sales_order_depth_check`: "confirmation sent" goes back
   when its mail did not go),
   `…_portal_password_guards` (no generated part; it redefines the User and Session functions of `…_portal_identity_w2b_guards`: a
   CUSTOMER's person may have a password (with the day it was set) and a kept session of 30 days; supplier, workshop, adviser and preview as before),
   `…_files_depth_w2b_guards` (W2b wave 18/22, files in depth: versions numbered in their series, one new version at a time and
   one current at commit (deferred), a superseded version read-only, copies with their source's bytes, the expiry reminder, the
   thumbnail once, upload sessions in parts, markups append-only, one active required-document rule per key (partial uniques);
   it redefines W2a's `factory_stored_file_guard`),
   `…_links_depth_w2b_guards` (W2b wave 19/22, links in depth: a link's password as a scrypt hash only (DOCUMENT_VIEW, SECURE_FILE),
   five wrong passwords hold it up to 15 minutes, the receipt once (SECURE_FILE), a renewal of the same record and purpose; a link's
   files added while it is unused, never changed; drafts sealed, only for a long form and only while the link opens; record shares
   (VIEW always, 180 days at most, the party switches its e-mail only); approval requests answered once by the party; no link, file
   set, share or approval of a pay record (`factory_link_pay_record`); it redefines W0's `factory_guard_link_change` and wave 11's
   `factory_ncr_concession_guard` (the customer writes the answer columns only, after its approval request's answer)),
   `…_portal_frame_w2b_guards` (W2b wave 20/22, the portal frame: partner tasks born OPEN, closed exactly with a time, done by an
   active person of their party, a partner session only closes an open one as DONE, reopened by the office, never deleted;
   e-mail settings of a partner user of the row's party, only the frequency changes; a partner user's notification carries
   the person's party, an office person's none (`Notification_party_check`); what a portal session posts (`Message_partner_post`:
   INBOUND, PARTNER, PORTAL, PARTY, the person's name, files of the record shared with its party); it redefines W2a's
   `factory_notification_delivery_check` (EMAIL_DIGEST names its mail), `…_portal_sales_w2b_guards` (W2b wave 21/22, the customer portal: order requests kept as the customer's DRAFT, sent with their number and pieces, decided by the office (one order or quote, words to refuse) or withdrawn, their lines only while DRAFT; change and cancel requests of an order still open to amendments (a cancel's reason code), answered by the office, withdrawn by the customer, an accepted one naming its amendment once, their cells written once; payment intents moved forward only, no card number in any column (`factory_payment_provider_text_ok`), a succeeded one naming its payment once; its own triggers on MeasurementProfile (a link session adds the revision sent through its MEASUREMENTS link; only the photos' deletion date moves) and SalesSettings (the cut-off rules); no earlier function redefined, `…_portal_supply_w2b_guards` (W2b wave 22/22, the supplier portal: ship notices DRAFT → SENT (numbered by the office) → RECEIVED (a posted receipt names it), lines and the packing list per hide while DRAFT or SENT, a goods receipt's ship notice of its own order; progress reports append-only; return notices announced once, then received or cancelled; questionnaire versions fixed once published, answers reviewed once; the kit line's check by the workshop once while SENT; it redefines W2a's `factory_purchase_order_line_guard` (the substitute and the buyer's-yes flag in the proposal) and `factory_subcontract_order_guard` (the workshop's answer and the office's answer to its date; cleared back to DRAFT; a partner session answers only)),
   `…_portal_followups_w2b_guards` (W2b schema wave 23, B-W2b-F12, the portal steps' follow-ups: a PORTAL purchase order
   confirmation with its person and a proposal by a portal person instead of a link (exactly one), accepted as a PORTAL
   confirmation by the same person; a delivery address a partner session adds that WAITS for the office's check (decided
   once, a refusal archived) and that no quote version or shipment names meanwhile; supplier document uploads and party
   change requests (decided once, the request's version moves by one, a partner session only withdraws); a return's
   channel, wish and words fixed at insert (a portal or link request starts REQUESTED); a LINK DVR signature names an
   APPROVED approval request of its version for the appointment of the request's party, and no other safety register is
   signed LINK; a partner task's assignee, a parcel's https tracking page, the cancel fee, a party's website; it redefines
   W2a's `factory_purchase_order_guard`, F1's `factory_shipment_guard` (the carrier's ETA after the goods left) and wave
   15's `factory_risk_assessment_signature_check`),
   `…_followups_quality_cutting_w2b2_guards` (W2b schema wave 24/33, B-W2b-204, the W2b-2 quality and cutting follow-ups:
   the inspected count up to the sample on the three inspection records (a counted unit freezes the AQL profile) and the
   in-process check's own sample; the rule that opened a record (given at insert by the office, never changed, of an event
   of that kind of record, on the rule's plan; a rule that opened records is not deleted: Restrict); a rule's due hours and
   the in-process check's due time (never the floor's); the site's cutting rules, the leather area tolerance, the tenant's
   severity words (tenant-wide row only; CRITICAL's meaning locked); a downgrade's second-quality move named once; it
   redefines W1's `factory_inspection_guard` (a rule-opened inspection waits for its inspector while OPEN or CANCELLED) and
   wave 13's `factory_replacement_request_guard` (a RECUT DONE by its DONE recut ticket; a VOID ticket replaced while OPEN)
   and `factory_garment_downgrade_guard` (moveId set once), `…_routings_instructions_w2b_guards` (W2b-4 schema wave 25/33, B-W2b-205: an operation's and a routing step's minutes from basic minutes and allowances, an approved SMV version as the only way to change a governed operation's SMV, SMV versions proposed and decided once by a second person, a routing step's checkpoint, cells and set-up/wait/move minutes, per-size times and machine settings as parts of the revision (W1's `factory_style_revision_part_guard` as it is), a revision's effective days, work instructions (one ACTIVE per operation and revision: partial uniques) with versions published by a second person and frozen (one PUBLISHED per instruction: a partial unique), steps and media only while DRAFT carrying their version's status (ON UPDATE CASCADE), acknowledgements append-only; it redefines W1's `factory_style_revision_guard`: a released revision freezes every column but its status and effectiveTo, a later one too, `…_styles_libraries_w2b_guards` (W2b schema wave 26/33, B-W2b-206, styles and libraries in depth; it first fills the rows made before it: a style's lifecycle from its record state and revisions, a material of a released BOM APPROVED by its first release; then: a style's lifecycle moves with its time, into IN_PRODUCTION only with a RELEASED revision, its replacement only while PHASE_OUT or DISCONTINUED, its product type of its kind and company, sold under our name only with a brand; a SKU's GTIN in its shortest form with its check digit, fixed once garments with it shipped; a colour's system and reference; a material's approval with who, when and why, its properties typed per kind, a BLOCKED one on no new BOM line and in no release; names per language; pictures (one main per style: a partial unique; frozen with a released revision but for their place and main mark); revision files (PATTERN and CAD frozen with a released revision); product types (one kind up the tree, no circle, defaults that fit); GTIN ranges (next never back, limits fixed once used, never deleted); branding sets (a brand, its own files, library colours, packaging rules, one ACTIVE per company and brand: a partial unique); product settings; its own triggers on Style, Variant, Colour, Item, BomLine and StyleRevision, no earlier function redefined, `…_sizes_measures_w2b_guards` (W2b-4 schema wave 27/33, B-W2b-210: a scale of one or two dimensions and a size's fit, points of measure (kind and unit fixed once named, a garment point's body point, the picture a photo of the point), measurement specs and their values and protector placement as parts of the revision (W1's `factory_style_revision_part_guard` as it is), one live spec per revision (a partial unique), an approved spec's values frozen until it is reopened, grade rules with one standard increment per point (a partial unique), prepacks of a style or a scale with one line per size (a partial unique), template points of a body point with their limits, the plausibility rules, the base size rule, a BOM line's made-to-measure point of the style's template; no earlier function redefined, `…_bom_options_w2b_guards` (W2b schema wave 28/33, B-W2b-211, BOM depth and the option library: a line's group row with no circle, a sub-assembly (a revision of another style, DRAFT or RELEASED when named, the line a COMPONENT we make in PCS, PAIR or SET, no circle of styles, at most 10 levels: transaction advisory locks), RELEASED when its parent is released, customer-supplied material (a CUSTOMER or BRAND party, no supplier), the source rule's key, an option line of a group the style offers; a revision's output (1-1000 PCS, PAIR or SET; frozen by 205's guard); line alternates as parts of the revision (W1's part rule as it is; removed with their line; not the line's material, not BLOCKED, a certificate check for a PPE component; a release refused while one is BLOCKED); option groups (SINGLE takes 1 at most), values (the free-text rule), rules (requires or excludes, block or warn, of the group's company), effects (each kind its own columns; price @grain price), style offers (one ACTIVE per style and group: a partial unique; removed only while no line or routing step is for its values) and the routing step's option values checked at last; its own triggers on BomLine, StyleRevision and RoutingOperation, no earlier function redefined, `…_changes_samples_w2b_guards` (W2b schema wave 29/33, B-W2b-212, change control, release and samples: change requests (a floor device inserts its own, numbered later by the office; never deleted), change orders DRAFT → SUBMITTED → APPROVED → RELEASED with their lines only while DRAFT, approvals decided once while SUBMITTED by someone who is not the author (one live change order per proposed revision: a partial unique), sample rounds (cells, the pinned revision, a decision by the office or as the brand's answer to its approval request, frozen once decided), fit measurements against the frozen spec, comments, swatches, sample shipments, order gates (one per kind but OTHER: a partial unique; an override by someone who is neither owner nor maker); its own triggers on StyleRevision (the release scope only widens; the completeness score once) and WorkOrder (a SAMPLE work order and its round); it redefines B-W2b-205's `factory_style_revision_guard` (a released revision also moves its release scope and score), W2a's `factory_work_order_size_guard` (a SAMPLE cell names a SIZE_GRID line) and plant care's `factory_stored_file_floor_guard` (a floor photo of a change request), `…_compliance_rules_w2b_guards` (W2b schema wave 30/33, B-W2b-216, the compliance rule library: register entries (one per code without an edition: a partial unique; no circle of successors), standard changes OPEN → ASSESSED → CLOSED (the assessment filed once, a CLOSED one frozen, the certificates and type-change reviews it names checked), markets (a country code, languages, marks, national rules; switched OFF only with a reason), requirements (OFF only with a reason; a gate the law locks stays locked and blocked, the requirement on and ACTIVE, its kind, check, scope and dates fixed), gate events append-only (a refusal by an ACTIVE switched-on requirement that blocks that gate; an override never from the floor, of a refusal of the same gate, subject and requirement, not at a locked gate, with a step-up of at most 15 minutes before and an end within the requirement's days), economic operators (a style or a brand, a party for every role but MANUFACTURER), phrases (the revision up by one with new source words), translations (inserted DRAFT, approved by someone other than their author on the phrase's current revision, then frozen; one APPROVED and one DRAFT per phrase and language: partial uniques; only a DRAFT removed), notified bodies (four digits, one ACTIVE per number: a partial unique; the number fixed once a certificate names it); its own triggers on Certificate (the body's number is the typed one; body, levels and base certificate filled once after DRAFT; an own-brand certificate held by a brand rests on a company's certificate with no base) and CertificateCoverage (a bought-in part's supplier named once), no earlier function redefined, `…_substances_w2b_guards` (W2b-4 schema wave 31/33, B-W2b-217, materials and restricted substances: substances with their CAS and EC check digits (given once; one ACTIVE per CAS: a partial unique), lists and Annex XVII entries; substance rules (one substance or group, a limit with its unit and bound, a CUSTOMER rule with its brand, switched OFF with the reason); Candidate List versions fixed once published and kept while named (a BEFORE DELETE trigger); material profiles (the SVHC answer with its list version and SVHCs, what the evaluator found, BLOCKED with why); declaration requests SENT → ANSWERED | OVERDUE | CANCELLED → ACCEPTED | REFUSED (the answer a portal upload or a file of the request, set once; accepted with every line answered), their lines only while open (an SVHC above 0.1 % w/w); test plan rules (a kind or a material, a rule of its own test); it redefines W1's `factory_lab_result_guard`: CR_VI as it was, the new tests AZO, NICKEL, PAH, DMFU, NPE, PFAS with their method, unit and the rule's limit, `…_techfiles_labels_w2b_guards` (W2b schema wave 32/33, B-W2b-218, declarations, technical files and labels: a GENERATED compliance document stays a DRAFT (or WITHDRAWN) until GATE-PPE-TEXTS, carries its Annex IX content or Annex II 1.4 sections with their sources and names the brand as maker only when the brand sells the style under its own name; translations of an original of the same style and kind in another language, CHECKED by someone other than their author before issue; the new document and label template columns fixed once out of DRAFT; batch records written once and kept ten years (retainUntil, no delete before; one per document and batch without a shipment: a partial unique); technical files numbered (TECHNICAL_FILE), one live per style (a partial unique), COMPLETE only with every Annex III point (a)-(m) reviewed or not applicable, ARCHIVED then kept ten years; their items written only while OPEN; risk assessments DRAFT → SIGNED (one per file: a partial unique) → SUPERSEDED with rows only while DRAFT; production-control tests recorded once and kept ten years after the test day; evidence packs numbered (EVIDENCE_PACK), BUILDING → BUILT (contents with SHA-256, files of the pack, kept ten years) or FAILED; artwork versions approved by someone other than their author (one APPROVED per template revision: a partial unique); spoiled and returned labels append-only, at most a print's quantity; its own triggers on ComplianceDocument and LabelTemplate (W1's guards untouched); it redefines wave 15's `factory_generated_document_check` (COMPLIANCE_PACK, EVIDENCE_PACK, TECH_PACK, USER_INFORMATION), `…_recall_claims_w2b_guards` (W2b-4 schema wave 33/33, B-W2b-222, recall, authority and claims: authority notices drafted for an OPEN register entry and a market of the tenant, sent once by a person (a RISK only once the entry's risk is YES), then frozen but the authority's reference and the copy, filled in once; recalls and withdrawals numbered (RECALL), of the entry's style, DRAFT → ACTIVE → CLOSED (or CANCELLED), the scope (the whole style or batches, serials, work orders, shipments) set while DRAFT and only widened once started, the public notice per language published once by a person while ACTIVE and never changed after (a language may be added), taken down once; their progress adding up (sent = returned + repaired + destroyed + still out), of a shipment of its own customer, written while the recall is DRAFT or ACTIVE, removed only while DRAFT; distributor notices DRAFT → SENT → ANSWERED | FAILED (or CANCELLED), an address for their way, what was sent never changed; authority requests numbered (AUTHORITY_REQUEST), received not in the future, due not before, the evidence by record type + id, the register entry of their style set once, frozen once answered; sustainability claims approved with available evidence of their company that has not expired, then frozen but their withdrawal; claim uses only while their claim is approved and holds, ended once; nothing deleted but a DRAFT recall's progress; it redefines F1's `factory_ppe_register_entry_guard`: word for word, with the source type AuthorityRequest), `…_followups_product_w2b4_guards` (W2b-5 schema wave 34/44, B-W2b-275, the W2b-4 follow-ups for product, samples and compliance: point of measure codes unique whatever the case (an index on lower(code)), a style's markets by their codes, the lab's cost of a lab result with its currency, PPE text approvals recorded once and withdrawn once, never deleted; it redefines B-W2b-212's `factory_work_order_size_guard` (a SAMPLE cell may name no order line, with its party, both or neither), wave 10's `factory_inspection_measurement_guard` (the asymmetric band and the pass written from it), and B-W2b-218's `factory_compliance_document_w2b4_check` (a generated document leaves DRAFT only while a live PpeTextApproval of its template covers it) and `factory_compliance_document_batch_check` (a SUPERSEDED document for a batch made while it was in force)), `…_approvals_w2b_guards` (W2b-5 schema wave 35/44, B-W2b-276, approvals and workflow: approval rules (a RuleBuilder condition, exactly one approver: an OFFICE role or one OFFICE person who has not left, kind, company and creation fixed, switched off and never deleted); requests for a yes asked PENDING, what was asked fixed, decided once (APPROVED with when, who, a comment, the step-up within 15 minutes where asked; REJECTED with an APPROVAL_REJECT code and words) or WITHDRAWN or STALE, never deleted, and NEVER DECIDED BY THE PERSON WHO ASKED (nor the writer, nor the office account of the worker who asked; a named approver is never one of them and is the only one who decides; Owner answer Q3 = A); the history append-only, a task's line agreeing with its task, a domain approval's decision never by the person of the record's last REQUESTED line; no earlier function redefined; it calls recall's `factory_recall_words_ok`, `factory_recall_not_future` and `factory_recall_model_name_ok`),
   `…_warehouse_depth_w2b_guards` (W2b-5 schema wave 36/44, B-W2b-277, the warehouse in depth: a bin label's code, a block that
   refuses moves in and out (but a COUNT) until it ends, a CUSTOMER place of a customer or brand; TRANSFER_OUT / TRANSFER_IN naming
   their transfer line, the ship onto and the receipt off the from-site's TRANSIT place, which only a transfer moves; a frozen count
   line refuses moves of its item at its place until counted; a posting date within the company's back-dating limit (today's from
   the floor); the lot's lifecycle kept in step with its quality status (its own trigger `Lot_lifecycle`, which writes NEW), its
   parent lot and typed attributes; goods without a PO held in a place and posted only once a purchase order names them; default
   locations (one active per site, kind and purpose: two partial uniques), transfers numbered (TRANSFER) with their DDT from
   SHIPPED on, count schedules, scans append-only (a RECOUNT another person's), warehouse rules, the task inbox, substitutes nobody
   decides for themselves; its own triggers `StockMove_warehouse_check`, `Location_w2b_check`, `GoodsReceipt_unplanned_check`; it
   redefines W1's `factory_lot_guard` (a REJECTED lot's lifecycle moves), W2a's `factory_location_party_guard` (CUSTOMER),
   `factory_stock_move_period_lock` (the posting date), `factory_stock_count_guard` (freezeMoves chosen while DRAFT, the count's lock
   when it leaves COUNTING, the counter-not-approver switch and scans) and `factory_stock_count_line_guard` (a floor session: the
   count's lock instead of its row, ADDED lines and its count only; frozenAt; a recount by another person)),
   `…_sales_intake_w2b_guards` (W2b-5 schema wave 37/44, B-W2b-279, sales intake and customers: inquiries numbered (INQUIRY),
   logged open, NEW → ASSIGNED ⇄ NEED_INFO → QUOTED (with the quote, one inquiry per quote) | DECLINED (with the reason) | LOST
   (with words), then frozen but the note and the prospect's erasure; a party or a prospect with its lawful basis, one inquiry per
   mail (partial uniques), the tech pack's files of the inquiry or its mail, the prospect blank for good once erased; their lines
   only while open, sizes and total that agree; customer requirements fixed once written, ended once, superseded by a new row
   (once: a partial unique); holds placed with words, never edited, released once (one in force per party, company and reason:
   a partial unique); terms per company of a tenant-wide customer (one live per party and company: a partial unique), frozen
   once ended; seasons with their code fixed, CLOSED with its time; its own triggers on QuoteVersion and SalesOrder (an OPEN
   season of their company), Party (a rider under a team is a PERSON, a team with riders stays an ORGANISATION) and
   PartyContact (consent with when and how; an erased contact archived and blank for good); no earlier function redefined),
   `…_sales_pricing_w2b_guards` (W2b-5 schema wave 38/44, B-W2b-280, quotes, pricing and configuration: quote templates (company and creation fixed, a deposit for a paid acceptance, never deleted) and their lines (SIZE_GRID or FEE, a style of the template's company); a quote's template named once; a SENT version's reminder set or moved later by the office only; the Incoterm with its place on versions and orders; a FEE line's fee kind; the price waterfall (QuoteLine / SalesOrderLine.priceSteps) adding up to the unit price, dropped by a BEFORE trigger when a price changes without it; delivery schedules and chosen options as parts of their line (the quote DRAFT, the order CONFIRMED, IN_PRODUCTION or READY; a size never scheduled beyond the line's; a free text by its value's rule; none on a FEE line); quantity breaks and version size surcharges only while the version is a DRAFT (partial uniques for the version-wide and style rows); an entry's dated validity; minimum order rules; size curves totalling 100; margin floors by office role; a work order cell's option values chosen on its order line, never a FEE line's cell; it redefines W1's `factory_quote_version_guard`: word for word, the reminder one more change of a SENT version),
   `…_sales_orders_depth_w2b_guards` (W2b-5 schema wave 39/44, B-W2b-281, orders, credit and changes: an order waits for a yes (PENDING_APPROVAL) only from its making, then CONFIRMED or CANCELLED, its lines and sizes changing meanwhile, nothing made, shipped or confirmed for it; URGENT with its reason; the confirmation sent a version of its own ORDER_CONFIRMATION, never going back; a priced amendment (parts with signed amounts, a fee, an extra deposit of the same order of at most the growth, once; the new yes a SALES_ORDER_CHANGE of its order); the caparra penitenziale only while the company's sales settings switch it on (GATE-ACCOUNTANT); freeze rules (one active per company, field and stage: a partial unique; a later stage never loosens an earlier BLOCKED; never deleted); credit checks append-only (a record of the step and of its customer and company, sums that add up, a result that fits, an override naming its HOLD and an APPROVED CREDIT_OVERRIDE about it, once); a customer's materials (a BOM line the customer sends, counts that add up, removed only while nothing moved); customer-owned lots (owner fixed, a CUSTOMER or BRAND party, a CUSTOMER_SUPPLIED receipt's lots owned by its sender and no others) never valued or costed, issued and held only for their owner's orders, never matched to a supplier invoice; it redefines W1's `factory_sales_order_guard` and `factory_sales_order_line_size_guard`, wave 3's `factory_sales_order_line_guard` and wave 32's `factory_generated_document_check` (ORDER_CONFIRMATION of a SalesOrder), and calls recall's three helpers and `factory_styles_decimal_ok`),
   `…_buying_depth_w2b_guards` (W2b-5 schema wave 40/44, B-W2b-285, buying and subcontracting in depth: a purchase order waits for its yes as PENDING_APPROVAL with its approval task (by id), frozen, then is sent with it or goes back to DRAFT; the send's checks run when it asks too, with each live line's deliveries adding up to it and a foreign currency's rate and value in the company's currency; a SAMPLE order's style and round of its company; a third party to ship to, its usable address and its workshop place; a line's rolls, a protector's VALID covering certificate, an ACTIVE variant of the line's (and a lot's) colour, a lot of a variant's line of that variant; delivery schedules written while DRAFT, each delivery confirmed once (a partner session while SENT); a set confirmed date (a line's or a delivery's) moved only to its newest PoDateChange (append-only, checked both ways: the other at commit); tolerances and variants never deleted; requests to buy OPEN → PENDING_APPROVAL → OPEN → CONVERTED | REJECTED | CANCELLED; a SENT kit line's material balance (append-only, under a lock per line: never more than sent, never below 0) and the workshop's cost entries (append-only, a reversal once); its own triggers on PurchaseOrder, PurchaseOrderLine and Lot; it redefines the portal follow-ups' `factory_purchase_order_guard` and the supplier portal's `factory_purchase_order_line_guard`),
   `…_planning_depth_w2b_guards` (W2b-5 schema wave 41/44, B-W2b-286, planning in depth: planned work and subcontract orders (the size run adds up, MAKE on a line, SUBCONTRACT to a workshop with its steps and kit date, firm and protected fields with who and when, made real once then frozen, moved on only by a later run, removed only while plain), MRP action messages (each action's from and to, about a record of the run's site, decided once while the run is DONE, never deleted), the promise history and the board's change log append-only (one FIRST per line and size, one undo per change: partial uniques), what-ifs DRAFT then applied or discarded once, a workshop's weekly capacity, and its own triggers on ItemPlanning (lot sizing, scrap, yield, delays, plan level and strategy of made items, phantom components), PlanningSettings (the size groups), PlanningRun (the inputs object), MaterialRequirement (the hard peg), SalesOrder (the backlog rank), ScheduleSlot (a pinned slot stays put), SubcontractOrder (the kit date) and WorkOrderOperation (outside with a live subcontract order); it redefines supply's `factory_material_requirement_guard` (the hard peg set while OPEN), W2a's `factory_schedule_slot_guard` (the pin is part of a move) and W2b-2's `factory_work_order_operation_guard` (outside or back in while RELEASED, IN_PROGRESS or ON_HOLD)),
   `…_suppliers_depth_w2b_guards` (W2b-5 schema wave 42/44, B-W2b-287, suppliers in depth: a party's supplier kinds and status only with a supplier role, each status change with when and by whom, a hold's reason, never cleared, the origin and a tannery's hides and tannages (its own triggers `Party_supplier_check_insert` and `Party_supplier_check`, AFTER UPDATE OF the new columns only); what a contact receives each once; bank accounts NEVER CHANGED IN PLACE: proposed PROPOSED (the IBAN's ISO 7064 check digits; the masked IBAN written by a BEFORE INSERT trigger; a portal session proposes only for its own party by its own person), the call-back once to a contact or address phone on file before the proposal and unchanged since, by someone who neither proposed nor wrote it, the second person's check after it (nobody verifies their own change, the Owner included: Q3 = A), one ACTIVE per party and currency (a partial unique), refused and retired once, never deleted; qualifications PENDING → APPROVED | CONDITIONAL | REFUSED, suspended and lifted back, withdrawn, their scope by role and library and their evidence (accepted, of the party) fixed once decided, never deleted; subcontract agreements DRAFT → SIGNED with an available file → SUPERSEDED | TERMINATED, one SIGNED per company and workshop (a partial unique), only a DRAFT deleted; no earlier function redefined; it calls recall's `factory_recall_words_ok` and `factory_recall_not_future`),
   `…_service_safety_w2b_guards` (W2b-5 schema wave 43/44, B-W2b-291, returns, repairs, service and product safety: return policies (at least 14 days for consumers at a distance, the withdrawal words only for them, one live per company and channel: a partial unique; one an RMA names keeps its terms) and fee rules (a percent or an amount, the reason group's codes; one a line names keeps its terms); an RMA's scan code set once, its finish reason only when CLOSED, its policy and withdrawal only before the goods arrive; repair estimates DRAFT → SENT → ACCEPTED | DECLINED (or WITHDRAWN), what was sent frozen, lines only while DRAFT; service cases numbered (SERVICE_CASE), NEW → OPEN → WAITING_CUSTOMER | WAITING_PART → RESOLVED → CLOSED, the cover decided with its guarantee and words, links only while open; safety reports numbered (SAFETY_REPORT), seen once, a SAFETY case and the register entry set once, the reporter's data erasable after CLOSED; the injury apart (one per report: its key `injury:<report>`, words only with the consent, erased once, never a search entry: `SearchEntry_not_injury`); the accident log append-only by revision; its own triggers on ReturnAuthorisation and RepairOrder (the new columns); it redefines W2a's `factory_return_line_guard` (a line split after a partial receipt with the deferred `ReturnLine_split_kept`, credit without the goods, the size exchange, the fee dropped when the cause is ours, the garment and lot of ours, never a sample made for no order) and B-W2b-222's `factory_ppe_register_entry_guard` (source type ProductSafetyReport); it calls `factory_document_number_guard`, `factory_money_rome_day`, recall's three helpers and approvals' `factory_approval_code_ok`),
   `…_mtm_office_w2b_guards` (W2b-5 schema wave 44/44, B-W2b-297, the made-to-measure office, built OFF: a measurement profile's factory review WAITING → CONFIRMED | NEED_MORE (NEED_MORE again or CONFIRMED; CONFIRMED final), who and when exactly once reviewed, the words to ask for more, nobody confirming measures they took themselves (Q3), who of ours measured (an office person, never on a link send) and where, given once; appointments inserted BOOKED, then DONE | MISSED | CANCELLED and frozen but their notes and the revision a DONE one led to (once), at most 24 hours long, a FITTING of a profile revision, a DONE one with who was there, a cancel with why; fitting results of a FITTING appointment and/or a MADE_TO_MEASURE order line of the fitted revision, per point the change asked (points of the profile, in their unit), OK | ALTER | REMAKE, written once but the ALTERATION repair it opened and the later revision it led to, named once each; a MADE_TO_MEASURE quote or order line of a style flagged made-to-measure (PRD-017; its own triggers `QuoteLine_mtm_style`, `SalesOrderLine_mtm_style`); it redefines the portal step's `factory_measurement_profile_portal_guard` (the review columns move) and wave 39's `factory_generated_document_check` (MTM_WORKSHEET of a MeasurementProfile, any company of the tenant, no site); it calls recall's `factory_recall_words_ok` and `factory_recall_not_future`),
   `…_planning_board_record_guards` (B-W2b-F39: the board's record keeps its own copy of the operation it names; its schema
   folder drops ScheduleChange's foreign key to WorkOrderOperation and adds `operationSeq`, `operationName`; its own trigger
   `ScheduleChange_operation_copy` checks the copy against the operation at insert; the changes written before it keep no
   copy (filling them would change an append-only ledger); no earlier function redefined):
   `…_production_option_steps_w2b_guards` (B-W2b-F40, no schema folder of its own: a work order is released with the
   routing steps its cells are for, as factory-domain's `stepIsFor` reads them (a step only for sizes, colourways or
   options none of its cells has may be left out; every other step stays required); it redefines W2b wave 7's
   `factory_work_order_guard`, the rest of the body word for word):
   `…_followups_sales_w2b5_guards` (W2b-6 schema wave 45/57, B-W2b-363, the W2b-5 follow-ups for sales, buying and
   approvals: REMAKE as a return's wish, marked once by the office while the RMA is open; MTM_PHOTO (of a MeasurementProfile)
   and FITTING_PHOTO (of a FittingResult) PHOTO files, the office's only, with a delete date (`StoredFile.deleteAfter`: only
   theirs, not before retainUntil, moved but never cleared, fixed once DELETED, still set on a superseded version); a supplier
   file's document type, an ACTIVE code of the new SUPPLIER_DOCUMENT_TYPE reason list, only on a vault category; option groups
   that take a COLOUR or a MATERIAL (the line options of a COLOUR group pick no material, of a MATERIAL group no library colour;
   a group takes one only while none of its options picks the other); PRICE_LIST of a PriceListVersion; quote and timesheet
   approvals never by the person who asked or the person's own office account (Q3 = A, own triggers `QuoteApproval_not_own`,
   `TimesheetApproval_not_own`); a receipt line held for a yes, never POSTED while held; the confirm-by 1-720 hours and the
   reminder cadence 1-30 days; a CHASE only while the order waits for goods, of its current revision; the partner's `iban` is
   write-only (ownership `writeOnlyColumns`, which db-kit's policySql leaves out of the SELECT grant only; one open IBAN per
   party stays an API rule: a partial unique broke the isolation copy); a FEE line credited against another order of its company and
   customer with goods lines, not cancelled, whatever its own order's state, fixed once credited; a reason group's words; it
   redefines the portal follow-ups' `factory_return_request_check`, wave 18's `factory_stored_file_guard` (`deleteAfter`
   among a superseded version's moves), wave 44's `factory_generated_document_check` and wave 39's
   `factory_sales_order_line_guard` (the fee credit changes in any state); it calls recall's `factory_recall_words_ok` and
   `factory_recall_not_future`):
   `…_packing_w2b_guards` (W2b-6 schema wave 46/57, B-W2b-364, packing and the shipment queue: packaging types (name,
   inner size all or none, tare below the maximum weight, a pallet kind exactly on a PALLET, the cost with its currency;
   company and kind fixed) and defaults per style or size run (one live per company, kind, style and run: a partial unique);
   carton contents (ParcelLine) written only while the shipment is a DRAFT, the size the line's, no cap while DRAFT but at
   DRAFT → PACKED each line with contents counted exactly; mark templates (1 to 16 fields each once, an ISO 639-1 language,
   one live per company and customer or default: a partial unique); holds on a shipment placed only while DRAFT or PACKED
   (the shipment FOR NO KEY UPDATE), never edited, released once with why, one in force per shipment and reason (a partial
   unique); while one is in force nothing goes into the shipment's cartons or parcels, no carrier label, no move to PACKED or
   SHIPPED (`factory_packing_refuse_held`, the shipment FOR SHARE); cut-offs per site, carrier and weekday (HH:MM); its own
   triggers on Shipment (the split from a DRAFT or PACKED shipment of the same order, given once; the PACKED checks of
   contents, serials per carton and "n of N"), Parcel (its packaging a CARTON, BOX or PALLET of the shipment's company,
   ACTIVE; "n of N"; not removed with contents), ShipmentLine (not removed with contents, its size not changed under them)
   and GarmentSerial (the carton of its line's shipment, set while RELEASED and DRAFT; `GarmentSerial_unpack_carton`, a
   BEFORE trigger that fires after the guard, clears the carton when the line is cleared); no earlier function redefined;
   it calls recall's `factory_recall_words_ok` and `factory_recall_not_future`):
   `…_notify_depth_w2b_guards` (W2b-6 schema wave 47/57, B-W2b-366, notifications, My work and mail in depth: an office
   person's notification preferences and an office role's defaults (person or role, kind, channel and key fixed, the key
   beginning `pref:`/`default:` with them: one row each; the daily digest only on EMAIL); push subscriptions (the endpoint
   https and fixed, a live one with its keys sealed as a SecretValue of purpose `notifications.push`, the keys going only
   once it is turned off, turned off once and then frozen, one live per endpoint: a partial unique; never deleted); view
   follows (the key `view:<view>:<person>`, an ONLY_ME view followed only by its owner, the last count all three or none
   and only forward; removed with their view: ON DELETE CASCADE); reminders (born waiting, AT_TIME with a time after
   `since`, a new time or kind only with a later `since`, came back once and cleared only by a put-off, done then frozen
   but for Undo, a message of the record's own thread); team inboxes (the local part, not `r-`/`c-`, members office people
   each once; never deleted); capture addresses (a base32 token, the default inbox switched on, turned off once then
   frozen, one live per company: a partial unique; never deleted); InboundEmail's team-inbox columns (its own triggers
   `InboundEmail_team_inbox_check` and `InboundEmail_follow_up_ends`: a later MATCHED mail on the thread clears the earlier
   mails' follow-ups); EmailOutbound.bounceKind written PERMANENT with bouncedAt by its own BEFORE trigger
   `EmailOutbound_bounce_kind` (and filled for the rows that bounced before); SalesSettings.inquiryAddresses checked by its
   own trigger; it redefines W0's `factory_inbound_email_guard` (a MATCHED mail's team-inbox columns still move), the rest
   word for word; it calls recall's `factory_recall_words_ok`, `factory_recall_not_future` and
   `factory_recall_model_name_ok`):
   `…_carriers_w2b_guards` (W2b-6 schema wave 48/57, B-W2b-367, carriers, labels and dispatch: our own carrier contracts (the
   number a SecretValue of purpose `shipping.carrier_account`, required while live; company, site, carrier fixed; one live per
   company, site or every site, and carrier: a partial unique; never deleted), pickups (what was asked fixed; REQUESTED →
   CONFIRMED | FAILED | CANCELLED, CONFIRMED → FAILED | CANCELLED, the last two final; the provider's reference set once; why it
   failed exactly when FAILED; an address with a two-capital country; never deleted) and day sheets (company, site, carrier and
   day fixed; closed once with when and its own file, then frozen; one per site, carrier and day; never deleted); its own
   triggers on Shipment (a hand-typed tracking number only for a CARRIER shipment with no Sendcloud shipment; who collected, the
   plate and a signature of the shipment only when the customer collects; a day sheet only for a CARRIER shipment of its
   carrier, PACKED or gone, on and off only while the sheets are open (FOR SHARE), never back to DRAFT or CANCELLED on one),
   Parcel (declared value 0 or more, insured above 0 and at most declared), ShippingSettings (live exactly with when and who,
   fixed while live, cleared in test mode), Party (the customer's carrier account a SecretValue of purpose
   `parties.carrier_account` with its preferred carrier; COLLECT and THIRD_PARTY only with it), Printer (DIRECT only on a label
   printer) and PrintJob (a reprint of the same record with 3-200 characters of why, fixed once queued); it redefines the
   portal follow-ups' `factory_shipment_guard` (the hand-typed tracking number and the day sheet still change once the goods
   left) and wave 45's `factory_generated_document_check` (PROFORMA of a Shipment, SampleShipment or DepositRequest with its
   record's PROFORMA NumberAllocation; MANIFEST of a DispatchManifest; SHIPPING_MARKS and SHIPMENT_PACK of a Shipment); it calls
   recall's `factory_recall_words_ok` and `factory_recall_not_future`):
   `…_tax_currency_w2b_guards` (W2b-6 schema wave 49/57, B-W2b-369, invoicing, tax and currency: tax codes as data (a rate or a
   Natura with its law, ACTIVE versions of a code that never overlap: a transaction advisory lock per code; a version in force
   never edited, ended from yesterday on and a new one made; VERIFIED never back, the accountant's confirmation once; deleted
   only before its first day); declarations of intent (the tax agency's protocol, used up to the amount, the check with its
   receipt once, one live per protocol: a partial unique; revoked then frozen; never deleted); stamp duty quarters (paid after
   the quarter, then frozen); self-invoices PENDING → ISSUED | CANCELLED (one live per supplier invoice: a partial unique; its
   invoice of its type, issued); e-invoice test mode (live with when and who, fixed while live); our own copy of an SDI send
   (keyed `sdi:<send>`, receipts only added); invoice runs PREVIEW → ISSUED with no draft left; deposit rules on cancellation
   (one ACTIVE per company, kind, side and order type: a partial unique); currencies (the base one never off; one active per
   code: a partial unique) and exchange rates (keyed `<base>:<quote>:<day>:<source>`, an ECB one EUR-based and never changed,
   only a MANUAL one removed); the payment terms' skipped months; GATE-ACCOUNTANT: CompanyEInvoiceSettings' switches, OFF by
   default, hold an invoice naming a declaration of intent, a STAMP_DUTY charge line (one per invoice: a partial unique) and a
   TD16-TD19 leaving DRAFT; its own triggers on Invoice (language, rate, run, declaration, debit note TD05), InvoiceLine and
   PaymentTerms; it redefines W2a's `factory_invoice_check_issue` (the SELF_INVOICE series for TD16-TD19), the rest word for
   word; it calls recall's `factory_recall_words_ok`, `factory_recall_not_future` and money's `factory_money_rome_day`):
   `…_bank_bridge_w2b_guards` (W2b-6 schema wave 50/57, B-W2b-370, bank, receivables, payables and the accountant's bridge:
   a company's own bank accounts (the IBAN's check digits; company, IBAN and currency fixed; one live per company and IBAN: a
   partial unique; switched off, never deleted; the migration's data copy fills each company's first one from its Company
   bank columns, which stay), statement files and their lines never changed (a live account, the period not after today, the
   file of the company; a line inside its statement's days in the account's currency, its fingerprint unique per account),
   matches (money in: issued TD01 / TD24 invoices and deposit requests of the party, or a payment typed by hand; money out:
   one supplier invoice; accepted once with the payment it recorded, RECEIVED for the line's amount; reversed once after
   that payment is VOIDED; one live acceptance per line and per payment: partial uniques; only a suggestion deleted),
   write-offs append-only (an UNDERPAYMENT on an allocation to an invoice, an OVERPAYMENT of the payment; within the
   company's tolerance in force; the caps under the money locks; a reversal once), Ri.Ba. batches DRAFT → ISSUED (only while
   the company's `ribaOn`, with its file, each instalment once and in no other issued batch) | CANCELLED and their items
   (an instalment of the invoice's payment terms inside the window, added and removed while DRAFT, then PAID | UNPAID with
   the bank's fee, once), reminder stops (a promise names its day; lifted once; never deleted), a customer's own figures
   (their shape), payment proposals DRAFT → APPROVED (never by the person who made it, Q3 = A; each invoice APPROVED, once,
   in no other live proposal, paid to the supplier's ACTIVE account) → PAID (every invoice PAID) | CANCELLED and their lines
   (only while DRAFT), account mappings (fixed from their first day), the bridge settings, exported documents (written while
   the export is a DRAFT, flagged once after it), integrity check runs append-only; its own triggers `Payment_write_offs_check`,
   `PaymentReminder_stopped`, `AccountingExport_documents_once` (a document once per export, NEW in no other exported one,
   CHANGED only after one), `ReceivablesSettings_bank_check`, `Party_reminder_trusted_check`; it redefines the followups'
   `factory_payment_allocation_check` and `factory_refund_guard` (the write-offs counted; their messages unchanged while
   nothing is written off); it calls suppliers' `factory_supplier_iban_ok`, `factory_supplier_list_ok`,
   `factory_supplier_office_person_ok`, recall's three helpers and money's `factory_money_lock`, `factory_money_rome_day`,
   `factory_invoice_credited`):
   `…_delivery_customs_w2b_guards` (W2b-6 schema wave 51/57, B-W2b-372, delivery, returns and customs: tracking problems raised
   on a shipment that left (one open per shipment and kind: a partial unique; an open one only while SHIPPED), their task named
   once, resolved once then frozen; return labels made OFFERED (a RETURN_LABEL link of the RMA) or BOOKED while the RMA is
   AUTHORISED or RECEIVED, OFFERED → BOOKED | CANCELLED, BOOKED → USED | CANCELLED, the booking reference and the label (a file
   of the RMA) together from BOOKED on, each set once; customs declarations made PACK_SENT, PACK_SENT → FILED → EXITED, the MRN
   from FILED on (set once), the exit (when and its proof, a file of the declaration) exactly when EXITED against an issued
   invoice once the goods left, removed only while PACK_SENT; the proof of delivery only on a DELIVERED shipment, each part set
   once (`Shipment_pod_check`); an order's deliveredAt exactly in the move SHIPPED → DELIVERED with a delivered shipment and
   none travelling (`SalesOrder_delivered_check`); the EORI's shape (`Company_eori_check`); a BROKER_PACK link of a declaration
   of its company and broker while PACK_SENT and the site's broker pack switched on, a RETURN_LABEL link of an open RMA of its
   company and party (`OneOffLink_delivery_customs_check`); it redefines 367's `factory_shipment_guard` (the proof of delivery
   still changes once the goods left) and `factory_generated_document_check` (COMMERCIAL_INVOICE, CN22, CN23 of a Shipment),
   wave 39's `factory_sales_order_guard` (DELIVERED only from SHIPPED, then only CLOSED) and wave 19's
   `factory_link_file_guard` (a BROKER_PACK link carries files), each word for word but for that; it calls recall's
   `factory_recall_words_ok`, `factory_recall_not_future` and carriers' `factory_carriers_code_ok`):
   `…_security_audit_w2b_guards` (W2b-6 schema wave 52/57, B-W2b-373, security and audit in depth: the tenant's security
   settings (office idle 15 minutes to 24 hours and longest 1 hour to 30 days; portal idle 5 to 30 minutes and longest 1 to 12
   hours, never beyond what `Session_audience_guard` holds; step-up locks after 3 to 10 failures for 5 minutes to 24 hours;
   the actions switched off by their keys, each once; never deleted); a custom role archived by someone (both or neither),
   only while nobody holds it, frozen until restored on its own, never given while archived (`RoleAssignment_role_archived`,
   `WorkerRole_role_archived`: the role FOR SHARE), never deleted (`Role_custom_never_deleted`; a system role is never
   archived and may still go with its template); a session's device, browser, country and city set once
   (`Session_device_check`); step-up tries append-only, the fingerprint of the code that worked exactly on SUCCESS (once per
   person: the unique key), the lock counted per person under a transaction advisory lock (the tenant's failures in a row
   since the last SUCCESS within its lock time; LOCKED exactly while locked); security events append-only (the site exactly
   on FLOOR, a party only on PORTAL or LINK, API_KEY_USED only on API, nobody known only for SIGN_IN_FAILED and API_KEY_USED,
   the address as a 64-hex keyed hash, details as codes without `@`); reads of sensitive records append-only, only the
   record types of `factory_read_log_record_type_ok`, only an office person's (OFFICE, API or SYSTEM); its own triggers on
   Role, RoleAssignment, WorkerRole and Session, no earlier function redefined; it calls recall's `factory_recall_words_ok`,
   `factory_recall_not_future` and `factory_recall_model_name_ok`):
   `…_privacy_integration_w2b_guards` (W2b-6 schema wave 53/57, B-W2b-375, privacy duties and the error queue: data requests
   born RECEIVED for a person's record of their kind (WORKER a Worker or an Employee, USER a User, CONTACT a PartyContact,
   PROSPECT an Inquiry, REPORTER a ProductSafetyReport) of the request's company, due exactly 720 hours after receipt,
   extended once (at most 2160 hours after receipt) with the reason, the identity check once, RECEIVED → IN_PROGRESS → DONE
   (the identity checked; ACCESS with its package, an AVAILABLE file of the request; ERASURE with an ErasureRecord) | REFUSED
   (with the reason) | WITHDRAWN, then frozen, never deleted; erasure records append-only, for exactly one ERASURE request
   IN_PROGRESS (FOR SHARE) or one APPLY sweep RUNNING whose rule's action they follow, naming real columns of the record's
   table (pg_attribute; never id or tenantId), what stays with why; retention rules (a table of the database, the key
   `retention:<type>:<company | all>`, 1-1200 months, the legal reason; GATE-PRIVACY: `applyOn` with when and by whom, only
   while active, OFF by default) and sweeps (an APPLY sweep only of a rule switched on, FOR SHARE; the rule's period as it
   stood, the cut-off the business day (`factory_money_rome_day`) less its months; counts that never go down; finished once;
   never deleted); failed messages born OPEN of a source row that failed (a DEAD or PUBLISHED outbox event, a FAILED or
   REJECTED webhook, a FAILED, TIMED_OUT or REFUSED call; its provider, a call's operation, its company), the key
   `<outbox | webhook | call>:<source>`, RETRIED → OPEN only with one more try after the retry, DISMISSED with a reason and
   frozen, deleted only closed 720 hours after; job runs one per tick and tenant (the key `<job>@<epoch seconds>`, or
   `<job>@now:<request>` with who asked), finished once, the error exactly when FAILED, deleted only 168 hours after they
   finished; its own trigger `SalesSettings_safety_report_form_check` (the outside doors of safety reports switched on only on
   a company's own row while its SAFETY_REPORT notice is published); it redefines wave 16's `factory_protected_view_check`
   (PRODUCT_SAFETY_INJURY: the ProductSafetyInjury, no employee) and wave 52's `factory_read_log_record_type_ok`
   (DataRequest), each word for word but for that; it calls recall's `factory_recall_words_ok`, `factory_recall_not_future`,
   `factory_recall_model_name_ok` and money's `factory_money_rome_day`):
   `…_cost_actuals_w2b_guards` (W2b-6 schema wave 54/57, B-W2b-376, actual cost to the end: the settings (a close tolerance of 0
   to 100, where the purchase price variance is taken, the company's switch for the accountant's figures GATE-ACCOUNTANT: only on a
   company's row, on with when and by whom; never deleted); work-order closes (the reason code exactly beyond the tolerance in force
   on garments, material cost, minutes or scrap; a live close only of a COMPLETED work order with no other live close, under the
   work order's costing lock; undone once: the Undo within 60 seconds by the person who closed it, a reopen later with why; an undone
   close frozen; written undone as history; at commit a live close's work order CLOSED at its time and an undone one's not
   (`WorkOrderClose_settled`, deferred); never deleted); the variance split append-only (a live close, the switch on, a material only
   for material price, usage and scrap); its own trigger `WorkOrderCostEntry_close_check` beside the W2a check (a CLOSED or settled
   work order takes no cost entry but a reversal; a VARIANCE entry is the opposite of its variance, before the CLOSE entry; the CLOSE
   entry leaves the work order's entries at 0; both dated at the close and only while the switch is on; reversed only once their
   close is undone) and `WorkOrder_close_reopen_check` (CLOSED → COMPLETED only with its close undone and the close's entries
   reversed); purchase price variances append-only (at the company's place, RECEIPT of a POSTED receipt line of ours for its whole
   base quantity or INVOICE of a GOODS line, the difference = quantity × (paid − standard) within one minor unit, reversed once);
   cost of goods sold append-only (one source: a shipment line of a shipment that left, for its garments, or a GOODS line of an
   issued invoice; the categories adding up; reversed once); landed cost DRAFT → POSTED (the shares adding up, the switch on, one
   POSTED per charge line: a partial unique) → REVERSED with why, of a CHARGE line for its net amount, only a DRAFT deleted, shares
   (`share:<allocation>:<lot>`) only while DRAFT on our received lots; every posting outside a HARD-locked period; it redefines W2b
   F40's `factory_work_order_guard` (CLOSED → COMPLETED, changing only the status, the closing time and the note), the rest word for
   word; it calls recall's `factory_recall_words_ok`, `factory_recall_not_future` and money's `factory_money_rome_day`,
   `factory_period_refuse_locked`):
   `…_cost_sheets_w2b_guards` (W2b-6 schema wave 55/57, B-W2b-378, cost sheets in depth: cost sheet versions per style,
   company and season (the key `costsheet:<style>:<company>:<season | none>`) born DRAFT (a style of the company or
   tenant-wide, an OPEN season, the company's currency, a base size of the range, a copy of a lower version of the same
   series), DRAFT → APPROVED (at least one line, never by its maker (Q3 = A), with a COST_SHEET approval task of the sheet on
   its yes by the person who decided it) → FROZEN (with why), an approved sheet never edited (only frozen), a frozen one
   frozen, one APPROVED per series (a partial unique), only a DRAFT deleted; lines written only while the sheet is a DRAFT
   (the sheet FOR SHARE), cost = quantity × unit cost rounded once to 6 places, a percent line only for overhead, freight,
   duty or a commission, a size of the range, a source record of the revision (BomLine, RoutingOperation) or of its named
   table, the source fitting the category, a LEATHER line a leather article, a LABOUR line its kind of work centre in minutes,
   a PIECE_RATE line only while the company's costing settings switch piece-rate labour on; leather bases (FT2 or DM2, the
   yield, a grade mix of active grade codes totalling 100), overhead rules (whole months, a percent or an amount with its
   currency, the active rules of a key never overlapping: a transaction advisory lock per key), cost-per-minute calculations
   (whole months, cost per minute = direct ÷ minutes + indirect + overhead, applied once as a LabourRate of its company,
   kind, figure and currency, then frozen; one applied per key and period: a partial unique), material uplifts (exactly one
   target: a material, a kind or a SUBCONTRACTOR workshop; percents or a transport per piece; LANDED_COST with its receipt
   days) archived, never deleted, size weights of the style's range; its own triggers `CostingSettings_piece_rate_check`
   (GATE-PIECE-PAY: switched on only on a company's own row while a site of the company has piece pay ON) and
   `OptionValue_cost_delta_check` (a material cost delta with its currency, minutes, never 0); no earlier function
   redefined; it calls recall's `factory_recall_words_ok`, `factory_recall_not_future`, `factory_recall_model_name_ok` and
   styles' `factory_styles_decimal_ok`):
   `…_config_templates_w2b_guards` (W2b-6 schema wave 56/57, B-W2b-379, configuration without code: custom fields on a record
   type that is a table of the tenant (the code once per record type: the key `field:<recordType>:<code>`; a unit only on NUMBER;
   the grain exactly with the MONEY audience, a MONEY field always MONEY; the portal only for INTERNAL or a price; a list exactly on
   SELECT/MULTI_SELECT, of its company or every company's, active when made or restored; a linked record type exactly on LINK;
   company, record type, code, type, list and link fixed; archived, never deleted); their values (a record of the field's type that
   exists, of the field's company when it has one; one per field and record: the key `value:<fieldId>:<recordId>`; the value in the
   shape of the field's type: a list's code active when newly written, an office person, a record of the linked type, an available
   file of the record; changed forward; an archived field's values neither written nor removed); picklists and their values (keys
   `picklist:<code>`, `option:<picklistId>:<code>`; swatch, icon, place; added to an active list; a list archived only while no
   active field picks from it; deactivated, never deleted); document and e-mail template versions (born DRAFT, DRAFT → ACTIVE (once,
   with when and by whom) → RETIRED, words frozen once published, RETIRED frozen whole, only a DRAFT removed; placeholders only as
   `{{name}}`; one ACTIVE per company, kind and language, or per event, company or every company, and language: the partial uniques
   `DocumentTemplate_one_active`, `EmailTemplate_one_active`; document templates are no longer written by the API); saved replies (an office person's own or shared; a record type of the
   tenant); a quote template line's options (B-W2b-374's need: the rules of a quote line's option; its own triggers
   `QuoteTemplateLine_options_check` (a line with options keeps its style and becomes no fee) and `OptionGroup_template_takes_check`
   (words `options: …` for the takes route); no earlier function redefined; it calls recall's `factory_recall_words_ok`,
   `factory_recall_not_future`, `factory_recall_model_name_ok` and the privacy step's `factory_privacy_ops_key_ok`):
   `…_privacy_erasure_w2b_guards` (B-W2b-F54, no schema folder of its own: the guarded erasure of mail, messages and audit
   rows; it redefines email-in's `factory_inbound_email_guard` (its notify-depth body), email's `factory_email_outbound_guard`,
   threads' `factory_refuse_message_change` and audit's `factory_refuse_audit_change` (an AuditLog-only branch; the other
   ledgers that reuse it stay refused), each word for word but for the erasure branch, and adds the door
   `factory_privacy_erase_row` (SECURITY DEFINER, a fixed search path, EXECUTE for factory_runtime only): exactly the named
   columns go blank, only with an ErasureRecord of an ERASURE request written in the same transaction),
   `…_privacy_partner_w2b_guards` (B-W2b-GF1, no schema folder of its own: it redefines privacy's `factory_staff_notice_ack_check`
   (an OFFICE person only), wave 6's `factory_stored_file_w2b6_check` (a DataRequest's package takes a delete date; a file without a
   category no longer slips through), email-in's `factory_inbound_email_guard` (the envelope sender in the erasure; the retention
   sweep's branch) and the door `factory_privacy_erase_row` (envelopeFrom), each word for word but for the lines marked B-W2b-GF1, and
   adds `factory_privacy_ops_mail_swept_ok`: six columns of a settled mail go NULL only inside an APPLY sweep of a switched-on
   InboundEmail ANONYMISE rule written in the same transaction),
   `…_insights_depth_w2b_guards` (W2b-6 schema wave 57/57, B-W2b-381, the metric layer: KPI versions born DRAFT, made from a
   lower version of the same key with what changed, DRAFT → ACTIVE → SUPERSEDED | RETIRED (one ACTIVE per key: a partial unique),
   an ACTIVE one changed only by its end, a past one frozen, only a DRAFT deleted; names, definitions and formulas in Italian and
   English, source records that are tables, measure keys, an office owner role, a MONEY unit with its grain (PRICE, COST, MARGIN:
   never wages or pay); KPI uses of a KPI in force, never changed; a person's dashboard layout (panels, widths, each id once); a
   company's switch for the morning e-mail (OFF by default, on with when and by whom, never deleted) and a person's digest (on with
   when and by whom, HH:MM in a known time zone, ISO weekdays, it | en, sections; marked sent only forward, only while it is on and
   its company's switch is on, read FOR SHARE); alert routes (one office role that is not archived or one invited or active office
   person; a company, site, line or customer that exists; never wider than the rule's place; never changed); daily and hourly facts
   (a line with its site, exactly one number, the company's currency with an amount, today at the latest on the site's clock, an
   hour a whole hour of that clock with its day, rebuilt only forward; keys `fact:…` / `facth:…`); its own triggers only, no
   earlier function redefined; it calls recall's `factory_recall_words_ok`, `factory_recall_not_future`, styles'
   `factory_styles_distinct` and privacy's `factory_privacy_ops_table_ok`, `factory_privacy_ops_code_ok`),
   `…_protected_safety_fatal_w2b_guards` (B-W2b-GF2, Owner G505 A: InailFilingType FATAL, a fatal or presumed fatal accident
   due exactly 24 hours after the incident happened (DPR 1124/1965 art. 53), no certificate, never WAITING_CERTIFICATE; it
   redefines the protected-safety step's `factory_inail_filing_guard`, every other rule and word kept),
   `…_planning_gb29_w2b_guards` (B-W2b-GB29: two CHECKs only — an unplanned operation's planned garments above 0 and never on a
   routing operation; a style's planning cutting loss of 0 up to below 100 percent; no function),
   `…_production_brand_wall_guards` (production plan schema wave 1/5, B-PR-01, one customer per work order: its own triggers
   `WorkOrder_party_fixed` (every kind but SAMPLE made with its customer, a SAMPLE of a customer's round that customer's;
   never changed, but set once from none when every cell left is of that one customer) and `WorkOrderSize_one_party` (a
   cell of its work order's customer; a work order of none takes only cells of none and only as a SAMPLE; a mixed one made
   before the rule takes no new or changed cell, its cells only leave it by removal or a lower quantity: the split); no
   earlier function redefined; its data step `…_production_brand_wall_copy` (hand-written, between the schema and the
   guards folders) fills WorkOrder.partyId from the cells once, with `WorkOrder_guard` off for that one statement, and
   raises a NOTICE of the mixed count),
   `…_sales_intake_orders_th_guards` (threads plan schema wave 3/9, B-TH-022, a request becomes an order: it redefines
   sales intake's `factory_inquiry_guard` word for word but for the lines marked B-TH-022 (ORDERED a fourth final state,
   from an open one only, exactly with its order, named once, never at insert); its own trigger
   `Inquiry_style_drafts_check` (the style drafts made from it: none at insert, then only appended, each once, at most 50,
   of its company or tenant-wide, never another customer's private label, rechecked when its customer changes) and the
   partial unique `Inquiry_one_per_order`; NOT_AN_ORDER is a decline reason needing no words),
   `…_threads_reads_th_guards` (wave 4/9, B-TH-023: its own triggers `ThreadRead_guard` (an office person's mark has no
   party, a portal person's their own party; the message of its own thread and, for a portal person, shared with their
   party; thread, person and party fixed; read not in the future), `Thread_owner_check` (who answers it: an active office
   person when named) and `ErasureRecord_thread_reads` (a User's erasure, but KEPT, removes that person's marks in the same
   transaction); no earlier function redefined),
   `…_files_record_party_th_guards` (follow-up WALL-G02 of TH-0 part A, no schema folder of its own: its own triggers
   `StoredFile_record_party` and `StoredFile_record_party_change` with `factory_file_record_party`: a file that names a
   party names its record's own, read from the record's "partyId" or the resolver's column (Party id, Style brandPartyId,
   Invoice buyerPartyId, Certificate holderPartyId, Lot and GoodsReceipt supplierId, Capa customerId); a record of none
   shares with none; a table with no party column, a row or column the session cannot read is left to the API; a NOTICE
   counts older files that disagree; no earlier function redefined),
   `…_threads_composer_th_guards` (wave 5/9, B-TH-038, the composer in depth: its own triggers `Message_composer_check` (a typed
   amount with its currency, 0 or more, only on an office note not for the floor; at most one reply or correction, of its own
   thread, written before, one the writer reads; a shared message points only at a shared one that is not held; a correction keeps
   the direction; `held` only on a mail sent's message), the deferred `Message_held_has_mail` (a held message has its mail with a
   send-after time by commit), `EmailOutbound_undo_check` (a window only on a thread mail, from its queueing for at most a minute,
   exactly with a held message; taken back only from QUEUED, never claimed, by an office person, with when and by whom set once;
   never born WITHDRAWN), `EmailOutbound_release_message` (SECURITY DEFINER `factory_message_release`: a mail with a window that
   leaves QUEUED for SENDING or FAILED releases its message) and `Task_message_check` (a task's message is of its record's thread,
   named once); it redefines threads' `factory_refuse_message_change` (the release of `held`, nothing else) and email's
   `factory_email_outbound_guard` (sendAfter fixed, QUEUED → WITHDRAWN), each from its latest body (…_privacy_erasure_w2b_guards),
   word for word but for the lines marked B-TH-038),
   `…_files_measurements_th_guards` (wave 6/9, B-TH-082: its own triggers `StoredFile_th_kinds_check` / `StoredFile_th_kinds_change`:
   a MEASUREMENTS file is a document, an attachment or a photo, never shared with a floor; a design file (Illustrator, EPS, Photoshop,
   ZIP) an attachment or a document, never a photo, never a thumbnail; no HTML, SVG or script type at all; a NOTICE counts older
   files that break it; no earlier function redefined),
   `…_config_brand_fields_th_guards` (wave 7/9, B-TH-055: its own triggers `CustomField_party_check` (a field for one customer: an
   active CUSTOMER of the tenant, of the field's company or every company, on a record type whose records name their customer;
   never changed) and `CustomFieldValue_party_check` (its values only on that customer's records, read with the files step's
   `factory_file_record_party`); no earlier function redefined),
   `…_production_brand_limits_guards` (production plan schema wave 2/5, B-PR-12, a customer's production limits: it redefines
   portal identity's `factory_portal_settings_guard` (every earlier rule kept; progressShared kept equal to "productionLevel is
   PROGRESS or more", one written moving the other; the urgent quota 0 to 20; the supervisor with since when, both or neither;
   the backup only beside a supervisor, never the same person; each an active office person when named or changed; the
   production asks HOLD, RESUME, SPLIT_SHIPMENT and SAMPLE_ROUND only, each once (RUSH follows the urgency switch); the named
   approver an active portal person of the party itself; these limits only for a customer or a brand) and orders in depth's
   `factory_order_freeze_rule_check` with its partial unique `OrderFreezeRule_one_active`, now per customer (a rule's
   customer fixed, a CUSTOMER or BRAND party; one active rule per company, customer or none, field and stage; no loosening
   inside one set, the company's set keeping its lock key); its data step `…_production_brand_limits_copy` (hand-written,
   between the schema and the guards folders) sets the level PROGRESS where progress was shared and overrideFourEyes for the
   customers listed for a second person at release, and raises a NOTICE of both counts),
   `…_projects_th_guards` (threads plan schema wave 8/9, B-TH-065, projects: the number from the company's PROJECT series
   (numbering's `factory_document_number_guard`); its own triggers `Project_guard` (made ACTIVE; ACTIVE ⇄ ON_HOLD → CLOSED with
   outcome DONE or STOPPED, its one line and when → reopened ACTIVE on its own; a CLOSED one frozen; company, number, outside
   company and creation fixed; an active office lead; the outside company a customer, brand, supplier or subcontractor of its
   company or every company, not blocked or archived), `ProjectLink_party` (BEFORE: the link's party is its project's),
   `ProjectLink_fixed` (never changed; removed only while the project is not CLOSED), `ProjectLink_guard` (one of the linkable
   kinds of `factory_project_link_columns`, a record of the tenant read by `factory_project_link_record`, of the project's
   company or tenant-wide and of its outside company or of none; the key; the project open), one `<Table>_project_links`
   trigger per linkable table (Style, Certificate, SampleRound, Quote, SalesOrder, PurchaseOrder, SubcontractOrder,
   ChangeRequest, Inquiry, Shipment, MeasurementProfile: a change of its party or company column that would leave it in a
   project of another company is refused), `RecordFollower_party_check` (a portal person follows only as a member of a project
   of their own party, ADDED by the office; ADDED names someone else as the adder; the party fixed) and `Thread_project_party`
   (a project's thread names the project's own outside company, or none); no earlier function redefined),
   `…_threads_later_th_guards` (wave 9/9, B-TH-090: its own triggers `Thread_done_check` (Done both or neither, by an active
   office person, never on a new thread), `ThreadPin_party` (BEFORE: the pin's party is its message's; never changed),
   `ThreadPin_guard` (the key, never a held mail, an active office pinner, not in the future), `ComposerDraft_guard` (person,
   party, record and key fixed; an office person's with no party or a portal person's of their own party, on their own party's
   record (`factory_file_record_party`) or their New order, never an office note; text, fields and files in shape),
   `ErasureRecord_composer_drafts` (a User's erasure, but KEPT, removes that person's drafts) and
   `Inquiry_production_answer_check` (production's answer all or none, NOT_BEFORE exactly with a Monday, an active office
   person); it redefines the wave 3/9 `factory_inquiry_guard` word for word but for the lines marked B-TH-090 (WITHDRAWN a
   fifth final state, from an open one, only for a customer's request, closed by a portal person of that customer)),
   `…_brand_production_guards` (production plan schema wave 3/5, B-PR-15, a customer's production state, its issues and the
   plain production hold: its own triggers `BrandOrderProduction_guard` (order, customer, key `brand-production:<salesOrderId>`
   and creation fixed; urgentRank set exactly while URGENT and 1 or more, no unique on it; who set the urgency and when both or
   neither, an Urgent mark always with them, a BRAND setter a portal person of the order's customer, a FACTORY one an office
   person; a locked row REGULAR, its reason (one line, ≤ 500), when and by whom exactly while locked; supervisor and since when
   both or neither, an active office person when named or changed; a health raise only to AT_RISK with reason, when, by whom,
   until, all or none, the office note only beside it; never deleted), `ProductionIssue_guard` (a SalesOrder or WorkOrder of
   ONE customer, of the issue's company, site and customer; its task a Task of the tenant, its message one of its record's
   own thread; born OPEN, OPEN → ANSWERED | CANCELLED, an OFFICE issue ANSWERED → OPEN; answeredAt exactly when ANSWERED;
   escalation step 0-2 with escalatedAt from step 1; due day not before the raise's Rome day; never deleted),
   `WorkOrderHold_guard` (the work order's company and customer; BRAND only on a customer's work order, its ask a HOLD
   request of that customer, PRODUCTION names none; placed ACTIVE on an open work order, read FOR SHARE, by an office person,
   or written whole as LIFTED history; ACTIVE → LIFTED once with when, by whom, why; while ACTIVE only the note and the
   customer's words change; never deleted) and `WorkOrder_production_holds` (a work order leaves ON_HOLD only when no ACTIVE
   WorkOrderHold names it); no earlier function redefined),
   `…_brand_asks_guards` (production plan schema wave 4/5, B-PR-23, a customer's asks and our answers: it redefines portal
   sales' `factory_order_change_request_guard` (every earlier rule kept; the production asks' own columns: a reason code only on
   a CANCEL or a HOLD, the date on a CHANGE, a RUSH (the need-by date) or a SPLIT_SHIPMENT, the address on a CHANGE only, the kind
   of round exactly on a SAMPLE_ROUND and the round it made only once ACCEPTED, named once; a PARTLY_SHIPPED order still asks
   CANCEL, RUSH, HOLD, RESUME; a RESUME only after an ACCEPTED HOLD; the impact shown at Send a JSON object with no number in it,
   never changed; a batch of ONE customer and ONE kind, never changed, read by the SECURITY DEFINER helper
   `factory_order_change_request_batch_ok`; OPEN → COUNTERED by the office only with an OPEN COUNTER_OFFER approval about it,
   when, an active office person and a date, a fee or words; COUNTERED → ACCEPTED exactly after the customer's yes to the
   counter, → REFUSED or WITHDRAWN otherwise; one OPEN or COUNTERED request per order and kind stays the API's: a partial unique
   cannot stand beside the isolation tests' copy of the first, OPEN, request) and `factory_order_change_request_line_guard`
   (another colourway of the line's own style on a change; a SPLIT_SHIPMENT's first part; one line of a SAMPLE_ROUND; no line
   on a RUSH, HOLD or RESUME), links in depth's `factory_approval_request_guard` (COUNTER_OFFER of an OPEN change request and
   REPROMISE of a sales order, each of the request's company and customer; exactly one answerer of three: the portal user, the
   link, or the active office person who decided for the party, never its asker, with why; reversed once with when, who and
   why, only once answered; neither on a CONCESSION, REVISED_ORDER, SIGNATURE or PROOF), and samples'
   `factory_sample_swatch_guard` (a FABRIC swatch of a textile, lining, membrane or padding, a TRIM swatch of a trim, hardware,
   thread or label) and `factory_order_gate_guard` (a SIZE_SET gate waits for a SIZE_SET round)),
   `…_production_wave5_guards` (production plan schema wave 5/5, B-PR-40, the old progress switch goes: its schema folder drops
   PortalSettings.progressShared; it redefines portal identity's `factory_portal_settings_guard` from B-PR-12's body (every rule
   kept but the two columns in step; production progress — the level PROGRESS or more, at insert or when raised to it — only for
   a customer or a brand)), `…_production_wave5_samples_guards` (B-PR-40 EXTRA 1, no schema folder of its own, for B-PR-30b's
   reverse: it redefines samples' `factory_sample_round_guard` (a DECIDED round back UNDER_REVIEW, its decision cleared and
   nothing else, only by the reversal of the approval request whose answer decided it — about it, answered at its decidedAt,
   reversed: `factory_sample_decision_reversed`), wave 4's `factory_sample_swatch_guard` (a decided swatch undecided by the same
   rule) and `factory_order_gate_guard` (a gate passed by its round waits again, its pass cleared and nothing else, only once
   the round is back without a decision by that reversal and no work started on its order — no cut log piece not reversed, no
   bundle not VOID for a cell of its lines: `factory_order_gate_waits_again`, `factory_sales_order_work_started`)),
   `…_production_wave5_counter_guards` (B-PR-40 EXTRA 2, no schema folder of its own: it redefines wave 4's
   `factory_order_change_request_guard`: a COUNTERED request is ACCEPTED exactly when the customer said yes to the counter and
   that yes was not put back; a yes put back is no yes — the request is refused or withdrawn, never accepted)),
   `…_order_apply_guards` (sales page plan schema wave 1/1, B-SA-005: the DESIGN ask, its files and its ask's message — it
   redefines `factory_order_change_request_guard` (from …_production_wave5_counter_guards) and
   `factory_order_change_request_line_guard` (from …_brand_asks_guards), with a deferred "a DESIGN request has a line"; a
   CUSTOMER ChangeRequest naming the customer's DESIGN request only for that customer's private-label style
   (`ChangeRequest_order_ask`); `Message.aboutKind/aboutId` a part of the thread's own order (`Message_about_check`);
   WorkOrderChange's moves and wall; and R1's "Lower to the order": it redefines production's `factory_work_order_size_guard`
   (from …_followups_product_w2b4_guards) and `factory_work_order_material_guard` (W1's) so a RELEASED or IN_PROGRESS cell and
   its planned materials go down or go, never below `factory_work_order_cell_floor` — what is cut, bundled or on a cut order)),
   `…_order_apply_design_asks_guards` (sales page plan schema wave 2/2, B-SA-005b, guard only, no schema folder of its own: it
   redefines …_production_wave5_guards' `factory_portal_settings_guard` so a customer's ask-kinds switch may also open the design
   change DESIGN — factory-domain production-brand/kinds `LIMITS_ASK_KINDS`, the API's list)),
   `…_order_page_guards` (order page plan schema wave 1/1, B-OP-005, N5 + N6 LINES-DERIVED: a shipment's orders are the orders
   of its lines, `Shipment.salesOrderId` its first order, no table of its own; the new helper `factory_order_shipments` (the
   shipments of an order: its first-order ones and those that carry its garments) and the trigger `Ddt_not_elsewhere` (no Nexus
   DDT of a shipment made ELSEWHERE); it redefines …_followups_f1_w2b_guards' `factory_shipment_line_guard` (a line of another
   OPEN order of the shipment's customer and company, in the first order's currency and tax mode, while DRAFT; the floor still
   skips the order check, R-8), …_delivery_customs_w2b_guards' `factory_shipment_guard` (origin never changes; ELSEWHERE never
   split, never packed, DRAFT → SHIPPED in one step, at most 60 days back; the paper DDT both or neither, as printed, fixed once
   it left; `manualTrackingUrl` in after_leaving) and `factory_sales_order_delivered_check` (its shipments through its lines),
   …_carriers_w2b_guards' `factory_shipment_carriers_check` (the typed tracking link: https, ≤ 500, one line, no user-info,
   only with its number; its trigger recreated with the column), …_quality_shipping_guards' `factory_shipment_shipped_has_ddt`
   (R-23: an ELSEWHERE shipment leaves with its paper DDT's number unless an immediate invoice travelled) and …_order_apply_guards'
   `factory_message_about_ok` (a shipment that carries the order's garments is a part of it)),
   `…_customer_page_guards` (customer page plan schema wave 1/1, B-CP-005: the NEW `OrderBrandPrice` (the customer's own price
   of an order line or its total, sales-brand-prices.prisma: a line row exactly one of unit price and line total, the total
   row an amount, ≥ 0, the order's currency, a line of its own order, never on a CLOSED or CANCELLED order, the source file a
   file of its own order of no other customer, `enteredById` exactly when the factory typed it; a portal session writes PORTAL
   line rows only, the office PORTAL only as a carry: inserted or moved with its line by a split; the partial unique
   `OrderBrandPrice_one_total`; the partner role has no grant on `enteredById`) and `PortalOrderRequestPerson` (the people of a
   by-person draft line: DRAFT only, SIZE · SHEET (a MEASUREMENTS file of this request or its lines) · LATER); it redefines
   …_portal_sales_w2b_guards' `factory_portal_order_request_guard` (laterParts, lastEdited* as draft columns; Send counts a
   line's pieces by its kind: sizes, a described total, people or a sheet on a by-person line) and
   `factory_portal_order_request_line_guard` (CATALOGUE · DESCRIBED · MADE_TO_MEASURE shapes, `brandUnitPrice` ≥ 0 and frozen
   at Send with the line, a by-person line keeps its people), …_order_apply_design_asks_guards' `factory_portal_settings_guard`
   (the factory designer slot: active office people, a backup only beside a designer and never the same, a customer or a
   brand only; `mtmDraftsOn` defaults on) and …_followups_sales_w2b5_guards' `factory_stored_file_guard` (`StoredFile.priced`,
   the money wall's lock flag, may change on a superseded version too); data once: `priced` on the files that show prices and
   their copies and versions, `requireMfa` on the custom office roles that see prices, costs or margins; the size guard is
   verified, not redefined),
   `…_order_page_paper_ddt_guards` (order page B-OP-033, end-check fix op-fx2; no schema folder of its own, a policy folder
   after it: it redefines …_tax_currency_w2b_guards' `factory_invoice_check_issue` so a TD24's GOODS line without a Nexus DDT
   passes only when a shipment of the invoice's company and customer recorded ELSEWHERE, not cancelled, carries its order line
   and the invoice cites that shipment's paper DDT, number and date as recorded, in documentRefs),
   `…_order_overview_guards` (order overview plan schema wave 1/1, B-OO-015, N12 + D7; no schema folder of its own, a policy
   folder after it: it redefines …_order_apply_guards' `factory_work_order_cell_floor` so the garments on cut orders count
   per material — the cut order's kind, item and colour — and the floor takes the largest material, not the sum of every
   material: a garment takes its lining AND its leather; two cut orders or lines of ONE material still add up),
   `…_brand_production_stage_set_guards` (set the stage by hand, T-MS-001, schema wave 'stage by hand 1/1', design A; after
   its schema folder `…_brand_production_stage_set` (StageSetReason + BrandOrderProduction's five nullable stageSet…
   columns, all hidden from the partner role) and before its policy folder: it redefines …_brand_production_guards'
   `factory_brand_order_production_guard` whole, + the stage set by hand: CUTTING, SEWING or QUALITY only and `stage` equal
   to it while it stands (the keeper clears it in the same write in which the floor passes it), its reason, when and by
   whom all or none, the note only beside it (one line of at most 200, required for OTHER), the setter an active office
   person when set or changed),
   `…_brand_production_stage_any_guards` (stage control B, T-SC-001, schema wave 'stage control 1/1'; no schema folder of its
   own, a policy folder after it: it redefines …_brand_production_stage_set_guards' `factory_brand_order_production_guard` from
   that newest body, word for word, but the hand stage may be any of the five stages, PREPARING and READY too; `stage` still
   equal to it while it stands),
   `…_order_money_guards` (order money B-OM-019, schema wave 'order money 1/1': the NEW `OrderPriceAcceptance` (no row on a
   CLOSED or CANCELLED order, insert-only except its withdraw fields once, never deleted) and `OrderCostLine` (append-only except
   its remove fields once, never deleted), and `SalesOrder.targetMarginPct` allowed on an open order),
   `…_order_files_guards` (order files B-OF-030, schema wave 'order files 1/1': the NEW `FileAsk`, an ask for a file on one sales
   order (`factory_file_ask_guard`: never deleted; born OPEN; the order's company and customer, none on a CLOSED or CANCELLED order;
   the order, a line of it or a work order of it (and a step); exactly one addressee of its kind; the floor only on a work order,
   never priced or body data; OPEN → ARRIVED → ACCEPTED, ARRIVED → OPEN asked again, → CANCELLED; the files of the record it lands
   on, accepted only AVAILABLE; no earlier function redefined, nothing old reads it)),
   `…_order_start_guards` (order start OD s.1, schema wave 'order start 1/1', with the Owner's change of 11-25 10:12 "no
   requirements at all": it first back-fills `PortalOrderRequestLine.sizing` once (MADE_TO_MEASURE kind → MADE_TO_MEASURE; size
   rows, a total, or people / a sheet on a by-person line → STANDARD; else null) with `PortalOrderRequestLine_guard` off for that
   one statement; then it redefines the portal's `factory_portal_order_request_guard` and
   `factory_portal_order_request_line_guard` from their newest bodies in `…_customer_page_guards` (the office edits a DRAFT and
   names its style drafts; NEW SENT → SENT for `styleIds`, office only; a new request starts with no style draft; `subject` a
   draft column of both doors, null or 1 to 200 trimmed; Send needs NOTHING, no line, no pieces, the date rule stays; a line's
   `choices` are null or 1 to 10 {topic, options, picked}; every line cell optional: a CATALOGUE line needs its style but not its
   colourway, a DESCRIBED line no words, a MADE_TO_MEASURE line no garment type (still by person); kind MADE_TO_MEASURE exactly
   when `sizing` is MADE_TO_MEASURE), and adds `factory_portal_draft_choices_ok` and
   `factory_portal_order_request_style_drafts_check` (a copy of the Inquiry's, without its party-change part)),
   `…_order_workflow_guards` (order workflow build owb-b1, schema wave 'order workflow 1/1', between its generated schema and
   policy folders: it REDEFINES the portal's `factory_portal_order_request_guard` from `…_order_start_guards` (the order's picture
   a draft column; SENT → SENT: the office's `styleIds` and the picture, the customer's picture only; NEW SENT → DRAFT "Take it
   back" by both doors, the number kept for the next Send, refused once the office named a style draft; a numbered DRAFT is
   never deleted, it may be withdrawn) and production's `factory_bundle_guard` from `…_production_leftovers_guards` (a basket
   made at print, `madeAtPrint`, only where the site's `ProductionSettings.basketsAtPrint` is on and with no cut log; its cut
   logs only grow later; `madeAtPrint` never changes); NEW: the order picture's file check `factory_order_picture_check` on
   SalesOrder and PortalOrderRequest (G2), the Department guard and one default library operation per department (G3), the
   OrderTeam guard and its partial uniques (G4), OrderPrint, BasketMove and BasketRouteEdit append-only with their insert checks
   (G5), FloorLateWarning and PaymentNotice answered once (G6, G7), the own columns' shapes (G8), the warehouse leg and the
   trigger `Shipment_warehouse_leg_delivered` (no DELIVERED while a leg waits to be sent on; no shipment function redefined;
   G9), the People-by-customer pool PartyOfficePerson (G11)),
   `…_production_floor_baskets_2_guards` (order workflow build owb-fl0, schema wave 'floor baskets 2', between its generated
   schema and policy folders; no earlier function redefined: it verified `factory_help_call_guard` (the spot is in none of its
   frozen columns) and the checklist result's append-only rule): the NEW `BasketFlag` ("Do this first": born open at version 1
   on a basket of its work order, cleared once, then frozen, never deleted; one open mark per basket and kind, the partial
   unique `BasketFlag_one_open`), `FloorSuggestion` append-only (words of 1 to 1000; without a name no employee and no device;
   the voice note an AUDIO file this session can open), `OperationChecklistResult.fileId` (the quality step's photo: an image
   this session can open, never a fiscal archive, a voice note, body data or a priced file; of the work order's company), and
   `HelpCall.spot` (the CHECK `HelpCall_spot_range` 0-8 and its own trigger `HelpCall_spot`: changed only while the call is
   open)),
   `…_order_structures_guards` (order workflow build owb-ssw, S3 schema wave 'structures + units', between its generated schema
   and policy folders; it redefines no earlier function: NEW `Team_unit_check` (a unit's word, profile and stand-in day; never
   under or merged into itself, a merged unit archived, no cycle and under 50 deep), the OrderStructure and OrderStructureRule
   guards (closed, never deleted; teams and people of the company; an open rule gives an open structure; the partial uniques
   `OrderStructureRule_open_same_orders(_any_kind)`: two open rules never fit exactly the same orders), the order's structure by
   hand (`OrderStructureOverride_one_open`, only ended, normal way exactly without a structure), OrderLineStructureKept
   append-only with its insert check, and ScanCodePlacement (a line of its own order, an image or PDF of its own customer,
   page, place and a side of 20 mm or more)),
   `…_product_routes_guards` (order workflow build owb-pd2w, S4 schema wave 'routes' with 'cost Keep', between its generated
   schema and policy folders: it REDEFINES the cost sheets' `factory_cost_sheet_guard` from `…_cost_sheets_w2b_guards` (a
   sheet approved by its maker only when the company's own `CostingSettings.oneKeeperAllowed` is on and `keptAloneReason` is
   not blank; the reason 1 to 500, fixed once approved) and drops and makes again the costing guards' index
   `LabourRate_one_tenant_rate_per_kind_and_day` with `"departmentId" IS NULL` (its schema folder put the department into the
   generated LabourRate key); NEW: StyleRoute and StyleRouteStep under the product guards' part rule as it is (frozen with
   the revision) with their own checks (a customer route names its customer, of the route's company, the brand itself on a
   brand's product; a step's operation of its department), RouteTemplate (closed, never deleted; the partial uniques
   `RouteTemplate_open_name(_factory)`) and its steps, SalesOrderLineRoute (fixed once the order has an OrderPrint FIRST; a
   picked route of the line's product and revision, never another customer's; "Only this order" with steps, why and when),
   `LabourRate_department_check` with the partial uniques `LabourRate_one_company_rate_per_kind_and_day` and
   `LabourRate_one_tenant_rate_per_department_and_day`, `BomLine_one_main`, and `CostingSettings_one_keeper_check`),
   `…_product_other_costs_guards` (order workflow build owb-pd-lm7s, S4 look-match wave 'other costs', between its generated
   schema and policy folders; no earlier function redefined: `factory_style_other_cost_guard` on StyleOtherCost (born at version
   1, company, style and creation fixed, the version up by one, a name of 1 to 80 on one line, an amount above 0 and at most
   99999, the style's own company or any company for a style of the whole factory; deleted freely) and the partial unique
   `StyleOtherCost_one_name` (a name once per style and company, whatever its case)),
   `…_packaging_garments_per_carton_guards` (owb-pd-f5, between its generated schema and policy folders: the CHECK
   `PackagingDefault_garments_per_carton_range`, a default's garments per carton null or 1 to 10 000; no function redefined),
   `…_owr_chat_rest_guards` (order workflow, the rest owr-b-1 half A, between its generated schema and policy folders: the
   chat side tables ChatGroup, ChatGroupMember, ChatMention, MessageErasure, MessageHide, OrderPortalPerson, the site's
   FloorRoom, StyleArtwork, CustomerFileAsk, OrderStructureStep, HelpCall's customer ask and the new Thread_chat_record
   trigger; it REDEFINES, widening only, `factory_message_about_check` of `…_order_apply_guards` (aboutKind 'Bundle' on an
   office message of the basket's own work order thread) and `factory_style_image_guard` of `…_styles_libraries_w2b_guards`
   ('view' may still change on a released revision's picture)), `…_owr_book_prices_guards` (owr-b-1 half B: the brand's own
   customer book (D10: partner grants only, the office none), BrandBookAgreement, OrderDeliverTo, AgreedPrice / Step / Ask,
   the draft line's leather; no earlier function redefined), `…_owr_wave2_guards` (owr-b-8, NOT additive, each item with the
   Owner's yes; no schema folder of its own, its policy folder follows it: re-creates the partial unique
   `HelpCall_one_open_per_station_type` for calls with no basket and adds `HelpCall_one_open_per_station_type_basket` (D5);
   REDEFINES `factory_department_guard` of `…_order_workflow_guards` (13 tones: + indigo, brown, lime; D9),
   `factory_portal_order_request_line_guard` of `…_order_start_guards` (on a SENT request only the partner changes the line's
   own `brandUnitPrice`; D6), `factory_style_image_guard` of `…_owr_chat_rest_guards` (a released revision's picture may also
   change its `callouts`) and `factory_style_callouts_problem` of `…_styles_libraries_w2b_guards` (a pin's `out` / `outAt`)),
   `…_owb_wf3_sent_line_guards` (walk fix owb-of-wf3, the Owner's "Follow the design" for "+" on a sent order; no schema folder of its
   own, its policy folder follows it: REDEFINES `factory_portal_order_request_line_guard` of `…_owr_wave2_guards` — on a SENT request
   the office (factory_runtime) inserts a new line with no customer's own price and no price shown; it changes and removes none),
   `…_owr_s2_file_ask_guards` (owr-s2-9b, S2 small wave, between its generated schema folder — CustomerFileAsk's acceptedAt /
   acceptedById / askedAgainAt / askedAgainWhy / rounds, SalesFeeKind CHARGE — and its policy folder: REDEFINES
   `factory_customer_file_ask_guard` of `…_owr_chat_rest_guards` word for word plus the customer's answer to the file that came: accepted
   (when, an active portal person) or asked again (when, why 1 to 200), once, never both, only on an answered ask; the ask keeps its
   answer and the next round is a NEW ask of the same order and words at `rounds` + 1 (one round for each asked-again round); the office
   never writes the customer's answer; a portal session changes only withdrawnAt, those four columns, the version and updatedAt),
   `…_owb_wf4_hand_price_guards` (walk fix owb-of-wf4, the Owner's "Follow the design" for our price on a sent order; between its
   generated schema folder `…_owb_wf4_hand_price` (PortalOrderRequestLine.handUnitPrice) and its policy folder: REDEFINES
   `factory_portal_order_request_line_guard` of `…_owb_wf3_sent_line_guards` — the customer's portal never writes our price; on a
   SENT request the office changes that one column of a line; at least 0), `…_owb_wf5_sent_edit_guards` (walk fix owb-of-wf5, the
   Owner's "Follow the design" for cell edits and take-out on a sent order; no schema folder of its own, its policy folder follows it:
   REDEFINES `factory_portal_order_request_line_guard` of `…_owb_wf4_hand_price_guards` — on a SENT request the office changes a live
   line's cells or takes it out, never a price on it; `factory_portal_order_request_size_guard` of `…_portal_sales_w2b_guards` — the
   office writes a sent line's size rows; `factory_portal_order_request_guard` of `…_order_workflow_guards` — SENT → SENT the office
   also changes the subject and the requested day), `…_production_redo_start_guards` (owr-s5-13, look row W-93, the Owner's yes of
   2026-11-30 for "Work again"; no schema folder of its own, its policy folder follows it: REDEFINES
   `factory_operation_scan_timing_check` of `…_floor_work_w2b_guards` — a START at a reported step passes when the bundle's newest
   counting BACK move has the reason REDO, went back to that step or an earlier one, and is not older than the report; MISTAKE, OTHER,
   the move's Undo and a newer report keep the refusal), `…_owr_s2_portal_no_guards` (owr-s2-22, "Your order n" of a sent portal
   order; between its generated schema folder — PortalOrderRequest.customerSeq and its unique index per company and customer — and
   its policy folder: NEW `factory_portal_order_request_customer_seq` (none on a draft; the first Send gives the next of the
   customer's ONE series with its orders; never changed) and `factory_sales_order_customer_seq_give` (SalesOrder_customer_seq
   recreated on it, Inquiry and Quote keep `factory_customer_seq_give`: the next also counts the requests; an order made naming the
   number of its customer's request that has no order yet keeps it — Confirm, or the quote that request became); REDEFINES
   `factory_portal_order_request_guard` of `…_owb_wf5_sent_edit_guards` — customerSeq joins the Send's columns; numbers the requests
   sent before it once), `…_production_help_call_ask_to_guards` (owr-s5-15, look row W-19, lead 14's yes: between the generated
   schema folder — enum HelpCallAskTo and the nullable HelpCall.askTo — and the policy folder: NEW `factory_help_call_ask_to_check`
   (trigger HelpCall_ask_to, BEFORE UPDATE OF "askTo": the person a floor ask goes to is set when the call is sent, never changed,
   cleared or filled later; null = by the ask's code)), `…_production_floor_overrides_guards` (owr-s5-ov-c1 C15 + owr-s5-c15-fold
   C12, C13, C19; between the generated schema folder — HoldPass and HoldPassKind — and its policy folder. C15: an UNDO and a
   CORRECTION pass a hold, as the first piece's does — OperationScan_awaits_quality_hold RECREATED with the first piece's WHEN; NEW
   `factory_operation_scan_gate_check` under OperationScan_awaits_hold (UNDO / CORRECTION take the gate lock only and pass ON_HOLD).
   The fold: a HoldPass (one basket under one standing quality or PRODUCTION hold; a first piece's whole run; never a BRAND pause) lets
   the basket's work through when the act also declares the kit's code (factory_override_allows QUALITY_HOLD / WORK_ORDER_ON_HOLD /
   FIRST_PIECE_PENDING) — NEW `factory_hold_pass_of`, `factory_quality_hold_unpassed`, `factory_work_order_hold_passed`,
   `factory_basket_gate_check` (OperationChecklistResult_awaits_hold RECREATED on it), `factory_hold_pass_check` (+ append-only); REDEFINES
   `factory_operation_scan_check` (from `…_followups_stock_w2b_guards`), `factory_operation_scan_quality_hold_check` (from
   `…_quality_plant_w2a_guards`), `factory_operation_scan_timing_check` (from `…_production_redo_start_guards`),
   `factory_operation_checklist_result_check` (from `…_floor_work_w2b_guards`), `factory_operation_scan_first_piece_check` (from
   `…_inspection_plans_w2b_guards`), each its newest body with the marked lines),
   `…_serial_blocks_random_guards` (the brand wall, guard only: a GARMENT_SERIAL block starts at a random free place and overlaps no
   block of its kind, the other kinds still start above the highest; it redefines numbering's `factory_number_block_guard` from
   `…_leather_stock_w2b_guards`), `…_files_removed_guards` (Session 3 PR 1, N11 "files like Gmail"; after the generated schema
   folder — FileStatus REMOVED: REDEFINES `factory_stored_file_guard` (from `…_customer_page_guards`: AVAILABLE ↔ REMOVED, REMOVED →
   DELETED for the system purges, a removed file keeps its availableAt and is never shared more widely) and the six link functions an
   order file reaches, REMOVED beside DELETED: `factory_order_brand_price_guard` (`…_customer_page_guards`), `factory_file_ask_guard`
   (`…_order_files_guards`), `factory_order_picture_check` and `factory_shipment_warehouse_leg_guard` (`…_order_workflow_guards`),
   `factory_scan_code_placement_guard` (`…_order_structures_guards`), `factory_measurement_page_placement_guard`
   (`…_owr_s3_measurement_placement_guards`)),
   `…_sales_order_step_set_guards` (N16 "step by hand", owner round 2026-12-17: SalesOrderStepSet
   append-only but for its end set once, at most one standing row per order (the partial unique `SalesOrderStepSet_one_standing`),
   never on a Closed / Cancelled order or one waiting for a yes, never the facts' own step; and the NEW trigger
   `SalesOrder_step_set_ends` (AFTER UPDATE OF "status"): the facts moved, so the standing hand step ends (FACTS); no earlier function
   redefined),
   `…_sales_order_seen_guards` (N15 "not read", owner round 2026-12-17: OrderSeen names exactly one record — the CHECK
   `OrderSeen_one_record` — with its company and customer; its person is an office user, or a portal user of that customer (`portal`),
   never the floor; record, person and door never change, no time in the future; the NEW trigger `ErasureRecord_order_seen` removes an
   erased person's marks; and ONE fill: `SalesSettings.ordersUnreadSince` = the moment it runs, so no old order turns bold; no
   earlier function redefined),
   `…_returns_grid_guards` (session 4 of the Owner round 2026-12-17, schema wave 'returns grid 1/1', N28–N30; between the generated
   `…_returns_grid_schema` and its policy folder: it redefines `factory_return_line_guard` from `…_service_safety_w2b_guards`, that
   newest body word for word but the lines marked `-- s4:` (a line is never deleted: taken out with when, by whom and why and put
   back before the goods arrive, out of every sum while out, nothing received, decided or priced while out; a FREE row names
   nothing sold, is credited only once linked FREE → SOLD (once, before it is decided, also after the goods arrived: exactly the
   link's columns), never SOLD → FREE; a split keeps its parent's kind); NEW `factory_return_sold_currency` and the NEW
   `ReturnPriceProposal`'s `factory_return_price_proposal_guard` (in force at birth, withdrawn once with when, by whom and why,
   never deleted or truncated; its RMA and line read FOR SHARE; the row's currency; an accept names the other side's row in force
   with the same amount) and the partial unique `ReturnPriceProposal_one_in_force`),
   `…_files_photo_order` (session 4, N30: a GENERATED folder — `StoredFile.seq` — with one hand line appended, the CHECK
   `StoredFile_seq_placed` (null or 0 and more); when it is regenerated, append that line again),
   `…_s2_order_grid_guards` (session 2 of the Owner round 2026-12-17, the order lines grid's server, D4 and D8; between the generated
   `…_s2_order_grid_schema` and its policy folder: it redefines `factory_portal_order_request_guard` from `…_owr_s2_ov1_guards` (the
   layout changes on a draft and on a SENT request) and `factory_portal_order_request_line_guard` from
   `…_owr_b78_request_line_leather_guards` (the office changes a SENT line's own address), each newest body word for word but the lines
   marked `s2-grid`; NEW `factory_line_layout_ok` and `factory_line_ship_to_ok` with their checks, and
   `factory_portal_request_line_key_check` (a grid row key is set once, never changed)),
   `…_baskets_track_guards` (S5 N26, owner round 2026-12-17, the lead's conditions: `BasketTrack`
   append-only — UPDATE, DELETE and TRUNCATE refused for every login by `factory_refuse_production_ledger_change` — and NEW
   `factory_basket_track_check` (AFTER INSERT: a team act names its order and team and no basket or person, any other act its
   work order; an employee only beside their worker; done by one; an end only on an ending act; a known source; words of 1 to
   500; the work order's company and customer and its steps; a team act's order's customer); no earlier function redefined),
   `…_s2_order_line_ask_guards` (session 2 PR 3 of the same round, plan item 7, after its generated `…_s2_order_line_ask_schema`: NEW
   `factory_order_line_ask_guard` (`OrderLineAsk`: changed and withdrawn by the customer while ASKED, confirmed or refused once by the
   office, end states frozen, never deleted or truncated), the checks `SalesOrderLine_customer_words` and
   `OrderChangeRequestLine_asked_words`, and `factory_colourway_brand_check` (the customer a colour is made for is named at its making)),
   `…_s2_change_ask_guards` (the same PR, plan item 8, no schema folder of its own: it redefines `factory_order_change_request_line_guard`
   from `…_order_apply_guards`, its newest body word for word but the lines marked `s2-lines-tabs` (a CHANGE may ask a line's note,
   material or address in one row with no size); NEW `factory_order_change_request_adds_to` (a change that takes a waiting one in)),
   `…_s2_order_line_taken_out` (the same PR: its column `SalesOrderLine.takenOut` and, in the same folder, `factory_sales_order_line_guard`
   redefined from `…_owr_s4_ov4c_price_to_follow`, its newest body: a line an order change takes out is closed whole, net and VAT 0; its put back gets
   its money back, also on a PARTLY_SHIPPED order),
   `…_s2_files_move_guards` (the same PR, no schema folder: NEW `factory_stored_file_moves`, true only for the office's move of a file from
   an order request, its line or a new-line ask to the order or line of the same customer made from it; the `StoredFile_guard` trigger is
   split in two, `StoredFile_guard` (insert, delete) and `StoredFile_guard_change` (update, all but that move): the function
   `factory_stored_file_guard` itself is NOT redefined, so a later folder redefines it from its newest body as before),
   `…_brand_privacy_guards` (session 6 of the Owner round 2026-12-17, N22; between the generated `…_brand_privacy_schema` and its policy
   folder: NEW `factory_designer_share_guard` (`DesignerShare`: born open at version 1 by a portal person of the brand, on an order or an
   order request of its own or on every order; only ended, once, then frozen; never deleted or truncated) and the partial uniques
   `DesignerShare_one_open_always` / `DesignerShare_one_open_record`; it uses three functions of `…_owr_book_prices_guards` as they are;
   no earlier function redefined),
   `…_packing_box_labels_guards` (box labels, 2026-12-22: a mark template's rows a list of at most 36, a right logo only beside a
   left one, its NEW `factory_shipping_mark_logo_guard` (a logo is an available PNG or JPEG of the template's company or of its own
   customer, never another customer's), a shipment's typed label values an object; it redefines the packing wave's
   `factory_shipping_mark_template_guard`: word for word, a template with rows may show no field),
   `…_designer_contact_guards` (a factory designer's contact with a customer, 2026-12-22, after its generated
   `…_designer_packages_looks_help_schema`: NEW `factory_designer_contact_office_person`, `factory_designer_contact_guard` (born open, for an order of its
   own customer or all of them, only ended, once) and `factory_designer_pass_guard` (what goes through the office only moves, a version at a
   time), and the partial uniques `DesignerContact_one_open_all` / `DesignerContact_one_open_record`, `DesignerPass_one_ask_waits` /
   `DesignerPass_shown_once`; no earlier function redefined),
   `…_packages_guards` (packages a customer asks for, 2026-12-22, after its generated `…_designer_packages_looks_help_schema`: Package,
   its lines, offers, steps and rules — never deleted, the state only moves along its ways, what was asked never changes, an offer is
   closed once, steps append-only, a package holds the pieces of one company, "the same piece" is the same product, colour and size —
   by NEW `factory_package_guard`, `factory_package_line_guard`, `factory_package_line_offer_guard`, `factory_package_rule_guard` and
   `factory_shipment_package_guard` (a shipment keeps its package; one packer at most); the partial uniques `PackageLineOffer_open_key`,
   `PackageRule_company_key` / `PackageRule_party_key`; it uses `factory_customer_seq_give` as it is; no earlier function redefined),
   `…_quality_check_once_guards` (one check at the quality step, 2026-12-22, after its generated `…_quality_check_once_schema`: NEW
   `factory_quality_scan_is_making` (a scan at an INSPECTION or PACKING step is no making), `factory_production_office_check` (the
   office's own check of a basket names no worker), `factory_quality_basket_check` (an inspection and a release of one basket) and the
   SECURITY DEFINER `factory_quality_release_quiet_undo` (the releaser's own release of a basket, whole, before the next step: the one
   way a floor session takes a release back); it redefines the final release's `factory_quality_worker_made`,
   `factory_quality_makers_unnamed`, `factory_quality_check_not_maker` and `factory_quality_release_reversal_check` and the floor
   overrides' `factory_operation_scan_check` and `factory_operation_checklist_result_check`),
   `…_quality_makers_guards` (who worked on the garments of a work order, 2026-12-22: NEW `factory_quality_makers` — the ONE answer,
   read by the four-eyes functions and by the API's `makersOf`: cuts, reports, part-counts and their teams at a step that works on the
   garment, the Done of a mended basket (for good), baskets made by hand; a row with no name when a record names nobody, or a basket that
   came back was moved on by a hand that is not its mender's (a scan only forgotten says nothing) — and `factory_quality_route_step_seq` (a step's place on ONE basket's own route); it redefines the check once's
   `factory_quality_worker_made` and `factory_quality_makers_unnamed` to read it, and the overrides' `factory_quality_release_check`: a
   signed check was asked the inspector's sentence at its signature, and is not asked again at the release),
   `…_alone_yes_guards` and `…_alone_made_guards` (one person alone, 2026-12-29, each after its generated `…_schema`: Company.aloneYesAt, off
   until the Owner switches it on; `decidedAlone`, `approvedAlone`, `saidAlone` on the row that one person did both). NEW, SECURITY DEFINER, yes
   or no only, for the office and the floor: `factory_others_may(tenant, company, right, person)` — another ACTIVE person holds the right now, by
   an office role or a floor role, whatever their site or customers; an office user and the worker linked to them are one person —,
   `factory_alone_may` (switched on, and no others), `factory_order_protects` (the garment protects, or nobody said it does not) and
   `factory_alone_made` (`factory_alone_may` for an order that does NOT protect). The API asks the same functions (platform/approvals/alone.ts,
   quality/final/alone.ts): never write the question a second time. A login and its worker are ONE person only when joined (`Worker.userId`):
  `factory_same_name` and `factory_others_if_joined` only say what a page may OFFER, never what is allowed. `factory_alone_said` (called by
  the `*_said_alone_*` triggers and by commands without such a row) sets `Company.aloneSaidAt/ById` and `aloneUntold`: who said one that no
  other person looked at yet (`factory_alone_untold`: what a viewer has not seen, never their own). `factory_order_protects` also says yes while a
  part that protects stands in the order's version, or in a part made separately that goes into it (`factory_version_protects`), or was put on these
  garments (by its lot, instead of a material, given out); `factory_held_protects` asks it for a hold on a lot or a hide (a shipment, a parcel: always yes).
  They redefine the guards of ApprovalTask, SupplierInvoice, PaymentProposal, CostSheet,
   Inspection, QualityRelease, QualityHold, InProcessCheck and the cut's rules: the flag is looked at when the yes is given, and stands later.
   Protective clothing keeps its four eyes with the switch on; so does a second person promised to a customer,
   `…_alone_more_guards` (more doors for one person alone, 2026-12-29, after its generated `…_alone_more_schema`: Company.aloneYesList, the number
   of the list of doors the Owner said yes to, factory-domain approvals/alone ALONE_DOORS: a door of a later list stays shut until they say yes to
   it; ApprovalRequest.heardFrom/On/How, all or none). NEW: `factory_alone_door(tenant, company, list, right, person)` asks, `factory_alone_says`
   asks and marks the second person's line in one (for guards), both with `_all` for a record of every company; `factory_material_protects` and
   `factory_checked_protects` (what a check or a non-conformity is about; unknown: it protects). It redefines the guards of QuoteApproval,
   StockCount and its scans, ScanCorrectionRequest, ScrapApproval, ReplacementRequest, ApprovalTask, SupplierBankAccount, MaterialSubstitution,
   InspectionPlanVersion, WorkInstructionVersion, OperationTimeVersion, MeasurementProfile, OffStandardEntry, InspectionAmendment,
   NcrDispositionLine and ApprovalRequest (an answer of a customer written down by who asked: with who gave it, when and how). No column says
   "alone" on these rows: the same person on both sides is possible in no other way, and the history says it,
   `…_document_looks_guards` (how the papers look, 2026-12-22, after its generated `…_designer_packages_looks_help_schema`: DocumentLook — a version
   names its papers, when it was put into use and by whom, all or none (a draft); once used its design, papers, people and number
   never change, it is stopped and the stop taken back, a draft again only while no invoice names it; only a draft is removed; its
   key `look:<companyId>:<everybody | partyId | paper-<id>>:<revision>` — and Invoice: a look it names is in use, of its company, for
   everybody or its buyer; `documentLookId`, `paperWords` and `paperKept` (never on a draft) are frozen from the issue on by
   `factory_invoice_guard` as it is — and StoredFile: a picture a used look shows, or the logo an issued invoice was made with, is
   not removed; no earlier function redefined),
   `…_phone_alarm_guards` (the alarm on a phone that sleeps, after its generated `…_phone_alarm_schema`: PhoneAlarm, CallAlarm, CallRing;
   a phone's push address and sealed keys stand there only while its alarm is on, and only for the one person of a phone of their own;
   none of the three is deleted; no earlier function is made again),
   `…_shipping_take_back_guards` (a wrong shipment taken back on a later day, no schema folder of its own: it redefines
   `factory_shipment_carriers_check` from `…_order_page_guards`: a shipment leaves a day's sheet the app closed by itself, only in the
   move SHIPPED back to PACKED with SHIP_UNDO; a sheet a person closed keeps it),
   `…_shipping_warehouse_parts_guards` (some pieces of a shipment leave our warehouse on their own, after its generated
   `…_shipping_warehouse_parts`: NEW `factory_shipment_warehouse_part_guard`, `factory_shipment_warehouse_part_line_guard` (never more than the
   line has, by number, each once) and the deferred `factory_shipment_warehouse_part_adds_up`; it redefines the quality and plant wave's
   `factory_ddt_check` (a part is a source of a note, always a SALE, from the warehouse) and the removed files' `factory_shipment_warehouse_leg_guard`
   (with parts the leg ends when the last garment left and opens again only when one was taken back)),
   `…_shipping_package_pieces_guards` (a customer's package asks for single pieces of a box in our warehouse, after its generated
   `…_shipping_package_pieces_schema`: whether the whole box or some pieces were asked never changes, a line names only a sending of its own box
   that stands; a sending arrived, and is said not to have, while it is not taken back, and names once who fetched it; it redefines
   `factory_package_line_guard` and `factory_shipment_warehouse_part_guard`, word for word but for the marked lines),
   `…_production_help_call_place_guards` (a call for help never waits behind another person's, after its generated
   `…_designer_packages_looks_help_schema` — HelpCall's `standsElsewhere`, `place`, `perPerson`: NEW `factory_help_call_place_check` (a
   SAFETY call is `perPerson`, set by the database; whether the sender stands at the station never changes; a SAFETY call that names
   nobody is refused, as `HelpCall_one_open_per_moment`, only within a minute of another of its device), one open call per device, type
   and person for a call that hangs elsewhere, and per person for SAFETY; the wave 2 guards' two
   `HelpCall_one_open_per_station_type…` indexes made again narrower; first it moves the app's own place lines of old notes to `place`),
   `…_production_letter_outside_italy_guards` (the basis for naming workers fits where the site stands, after its generated
   `…_production_letter_outside_italy_schema` — MonitoringBasis' `WORKERS_INFORMED`: NEW `factory_site_in_italy` and
   `factory_basis_place_check` on ProductionSettings, when a basis is recorded, and on PeopleLegalGate, at its insert; no earlier
   function redefined)):
   `…_floor_own_phone_guards` (after its generated `…_floor_own_phone_schema`: only a PHONE switches `staySignedIn` off; a site's emergency
   number is one a phone can dial, and "this number is right" names when and who together)):
   `…_production_now_guards` (the office's page Production, 2026-12-22: a solved help call opened again by the office, a second answer to
   "will be late" and an answer taken back; it redefines the floor work's `factory_help_call_guard` and the order workflow's
   `factory_floor_late_warning_guard` in their UPDATE branch only; the office role writes `BasketFlag`, whose guard knew it already),
   `…_portal_answer_holds_guards` (a customer's answer that can be taken back for a minute at most, after its generated
   `…_portal_answer_holds_schema` — NEW `ApprovalAnswerHold`: one WAITING per request, ends once, never deleted; it redefines
   `factory_payment_notice_guard` (the customer takes "I paid" back while OPEN; the invoice it names is issued) and
   `factory_agreed_price_guard` (a yes that waits some seconds); only a DRAFT order request waits for its deletion),
   `…_answer_proof_guards` (the proof of an answer is not kept for ever, 2026-12-23, no schema folder: the hashed address and the browser of an
   answered ApprovalRequest and of a LinkEvidence row go only inside the APPLY sweep of a switched-on keeping rule
   (`factory_privacy_ops_proof_swept_ok`); LinkEvidence stays append-only, the sweep goes through the one door `factory_link_proof_emptied(ids)`;
   it redefines `factory_approval_request_guard`, `factory_refuse_audit_change` and `factory_retention_rule_guard` whole: a rule for either type
   keeps 120 months or more, factory-domain LEAST_KEEP_MONTHS),
   `…_chat_wait_guards` (a message in its ten seconds, 2026-12-23, after its generated `…_chat_wait_schema`: ChatWait — written by an office person,
   or by one of the customer's own people (`fromPortal`), its words never change, WAITS → GOING → SENT (a message between the same two) or FAILED,
   UNDONE from WAITS and FAILED —, MessageOk (one OK of one person under a message they may read), and MessageErasure's `byWorkerId`: it redefines
   `factory_message_erasure_check`, whole, with a branch for a worker's own message),
   `…_packing_baskets_in_boxes_guards` (which basket lies in which carton, after its generated `…_packing_baskets_in_boxes_schema`:
   ParcelBasket — written and removed only while its shipment is a DRAFT, never updated, of a live basket and of a cell the shipment
   carries, over the cartons still going never more than the basket's garments (advisory lock per basket); refusals 'packing: …'),
   `…_box_label_count_guards` (how many boxes a printed label said, `Parcel.marksCount`, after its generated `…_box_label_count_schema`: labels
   printed before it get the count they said, past the guards: the rows of boxes that left are shut; empty, or 1 to 9999),
   `…_people_past_stays_guards`
   (EmployeePastStay: written while the person is LEFT, its days fixed, taken back once; `Employee.addedByMistakeAt` set once on a LEFT record; its
   own functions only), `…_people_past_stays_stricter_guards` (it redefines both functions of `…_people_past_stays_guards`: the days are the
   record's own, "added by mistake" only for somebody new; LEFT opens again only with that row),
   `…_incident_from_call_guards` (after its generated schema: the report made of a call for a hurt person, and the call's health erased once after its term),
   `…_hurt_call_erased_whole_guards` (redefines its `factory_help_call_erase_guard`: whole, only after the term of the rule in force),
   `…_hurt_call_people_guards` (after its generated enum value; redefines `factory_protected_view_check` (HURT_CALL) and `factory_help_call_erase_guard` (every
   call of an accident stays with the report of the last); a closed refused call for a hurt person goes after the same term, through NEW
   `factory_refused_hurt_calls_away(ids)`; `FloorRefusedAction_guard` split: `FloorRefusedAction_away` asks a delete),
   `…_buying_request_back_guards` (2026-12-23: a request to buy made into a line of a DRAFT purchase order opens again, CONVERTED → OPEN,
   when the line or the draft goes; it redefines the buying depth's `factory_purchase_request_guard`, every other rule word for word),
   `…_order_and_price_rules_together_guards` (after all of them: the four functions two of them both redefined, each with the rules of
   both; a folder that redefines one of them again starts from this text, and `rules-together.pg` says so),
   `…_rules_together_again_guards` (a folder that ran is never changed: the deposit's function once more, whole, with the newer rule of
   `…_deposit_right_part_stays_guards`),
   `…_floor_warehouse_place_guards` (a person who said "I am at the warehouse" on their phone, `FloorSession.atWarehouse`, stands at no
   department and no station, so a call for help never names the table they stood at before),
   `…_refused_hurt_calls_over_guards` (redefines `factory_refused_hurt_call_over`: since when a refused one is over), `…_people_rules_guards`
   (redefines it once more, whole: a refused report of an accident that says who was hurt goes after the same term; and `factory_incident_person_guard`:
   the mark of a colleague changes with the name and never stands beside a staff record),
   `…_people_rules_again_guards` (`factory_protected_view_check` once more, whole: a refused report of an accident is opened as a REFUSED_REPORT),
   `…_kept_answers_expiry_guards` (after its generated index: NEW `factory_kept_answers_away(at_most)`, SECURITY DEFINER: the one door that deletes an
   `IdempotencyReceipt` past its day, only of the tenant that calls, only of people),
   `…_invoice_outside_italy_guards` (a company outside Italy: NEW `factory_company_outside_italy`, a line of its invoice carries a rate and
   a reason and no Natura, its invoice no Italian state after the issue; a home rate from 0 to 100; it redefines `factory_invoice_line_guard`
   and `factory_company_bank_details_guard`: an IBAN or an account number with its bank),
   `…_invoice_outside_italy_no_italian_seller` (`factory_invoice_outside_italy_check` again: at the issue such a company has no Italian regime
   and no Italian VAT number),
   `…_company_outside_italy_number_and_moment` (NEW `factory_is_italian_vat`; the same check again: the number also without its IT, in both
   number fields)):
   triggers, partial unique indexes and deferred
   constraint triggers) are not regenerated: `git mv` the branch's one, unchanged, to a timestamp between its new schema and policy folders; keep it
   out of `prisma/migrations` while `npm run migration` runs (it replays every folder, and the triggers need the new
   table). `…_platform_w2a_extensions` (`CREATE EXTENSION pg_trgm`, for SearchEntry's trigram index) is hand-written
   too but goes the other way: keep it IN `prisma/migrations`, under a timestamp before its schema folder, while
   `npm run migration` runs (the generated index needs the extension). A guards folder with no schema folder of its own (…_inventory_issue_work_order_guards) still gets a policy
   folder after it (the generator's output again): the policy folder is always the last migration.

## Rules
- Run the Prisma CLI only from this folder. `prisma.config.ts` reads only `packages/factory-db/.env`
  (`FACTORY_MIGRATION_DATABASE_URL`, else `FACTORY_DATABASE_URL`; the process environment wins) and refuses a
  non-loopback database off Railway. `prisma migrate diff` needs a datasource even with `--from-empty`.
- Every model is classified (`check-ownership`): kind `tenant` (a `tenantId` column with the standard default, which
  the app never sets) or `platform`. An unclassified model gets no grant and no policy.
- A role's access may list `writeOnlyColumns` (B-W2b-363): columns it inserts or updates but never reads back (left out of
  its SELECT grant only, e.g. the partner's `SupplierBankAccount.iban`); a statement of that role naming one in a WHERE or
  RETURNING is refused, so its code selects the other columns only.
- The policies are generated, never hand-written: each policy migration holds the whole generated SQL, and the newest
  one must be the last migration and equal the generator (`check-policy-parity`).
- The history replays from zero, unlike Commerce (`check-migrations-replay`). Never `prisma migrate reset`,
  `prisma db push` or `prisma migrate dev` against a shared database.
- References inside a tenant include `tenantId` (and `siteId` between rows of one site): foreign-key checks skip
  row-level security, these keys do not let a row point at another tenant's row.
- The roles are cluster-wide and shared by every worktree on the local server: tests never drop or alter them; a test
  role gets a random name and is dropped. Migrations take the advisory lock in `src/testing/database.ts`.
- Seeds (`seed/<module>.ts`, run in name order) hold made-up data only and write through the scoped client.
- A seeded file (B-W2b-F59, `src/seed-files.ts`): build its StoredFile row with `seedFile(tenantId, row)`, never with a
  made-up sha256: the row gets the SHA-256 of the small valid file of its type that `seedFileBytes` makes (exactly its
  `sizeBytes`), and its key is checked against the files platform's rule (`factory-domain/files/keys.ts`; a new key:
  `seedFileKey`, in the year of its createdAt; `legal/` exactly for FISCAL_ARCHIVE). A copy passes its source's row
  (`{ bytesOf }`). `npm run seed:files -w @nexus/factory-api` then puts those bytes in a local stack's store; a test that reads
  a seeded file's bytes calls apps/factory-api's `putSeedFileBytes` (platform/files/seed-bytes). Seed companies have a
  made-up fiscal identity (`_core.ts`): never a real company's Partita IVA.
- Seed dates follow the calendar (B-W2b-F53, `src/seed-calendar.ts`): a seed date on or before `SEED_DAY` (2026-11-15) is
  history and never moves; a later one is the seeds' future and goes through `seedDay` / `seedAt`, which move it on by
  whole weeks so it is still to come on the day the seed runs (same weekday, never nearer than written). What HAPPENED
  after `SEED_DAY` (cut, scanned, released, packed, shipped, a DDT issued, a tracking event: owr-b-89) goes through
  `seedHappened` / `seedHappenedDay`: as written, never moved, on or before `HAPPENED_BY` (2026-12-04), so never after the
  run day; a test names such a time through the same functions. Holidays,
  closures and other calendar facts are plain dates; a record that must hold in today's year uses `seedYear()`. A test
  that names a seeded future date names it through the same functions (`@nexus/factory-db/testing`); a test file that
  fixes its clock on a day of the seeds' story calls `seedsAsWritten()` in a `vi.hoisted` before the seeds load.
- Every generator has an `output` inside this package (`check-prisma-output`). No `Float` (`check-no-float`): amounts
  are Int minor units, unit prices and costs Decimal(18,6), quantities Decimal(18,4).
- Never hand-edit `src/generated/` or a policy migration.
- The day a rule counts in: a new guard never asks Italy's day (`factory_money_rome_day`, `factory_people_today`, `AT TIME ZONE 'Europe/Rome'`). "Not after today" asks
  `factory_day_latest(tenant, company, site, at)`, "not before the day it came" `factory_day_earliest(…)`, a closed month `factory_period_refuse_locked_at(tenant, company, at, what)`: they take the company's
  day, its site's and Italy's, because the server moves to the company's day module by module. A function that is written again starts from its LAST version (…_company_day_guards wrote 58);
  `company-day.pg.vitest.test.ts` names the twelve that may still say Italy, and leads `now()` to an hour where the days differ.
