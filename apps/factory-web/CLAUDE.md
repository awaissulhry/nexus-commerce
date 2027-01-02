# apps/factory-web — the factory web app

Next.js 16 (App Router), the same Next and React versions as `apps/web`, built from the design system `@nexus/ui`
(packages/ui, compiled here: `transpilePackages`). Four views as route groups: Office `(office)` (built), Links
`(links)` (built), Floor `(floor)` (built: B-W0-29) and Portal `(portal)` (the frame: B-W2b-173); office sign-in `(auth)` (built:
B-W0-26).

## Commands (from the repository root unless noted)
    FACTORY_API_URL=http://127.0.0.1:8190 npm run dev -w @nexus/factory-web     # :3200
    npm run typecheck -w @nexus/factory-web     # next typegen + typecheck.mjs (op-fx11): `tsc --noEmit -p tsconfig.json`,
                                                # the same program and options, checked in batches as factory-api's
                                                # (heap capped at 7 GB, no NODE_OPTIONS needed); needs no API
    cd apps/factory-web && npx vitest run
    cd apps/factory-web && FACTORY_API_URL=http://127.0.0.1:1 npx next build
    node scripts/factory/run-guards.mjs        # check-view-boundaries, check-i18n, check-no-design-route among them
    node scripts/factory/check-no-design-route.mjs --require-build   # after `next build`: no /design in the build
    # Beside a running dev server, build elsewhere (Next adds that folder to tsconfig.json's include: do not commit it):
    cd apps/factory-web && FACTORY_WEB_DIST_DIR=.next-check FACTORY_API_URL=http://127.0.0.1:1 npx next build
    node scripts/factory/check-no-design-route.mjs --require-build --dist .next-check

The design index: `FACTORY_API_URL=http://127.0.0.1:1 npm run dev -w @nexus/factory-web`, then
http://localhost:3200/design (every screen by SCR id) → a screen (every case in light and dark, desktop 1440, tablet 1024
(the floor's first size) or phone 390, Italian or English) → "Open alone" for the keyboard. It needs no API.

## Layout
- `src/app/layout.tsx` — every view's root: DS stylesheets (tokens → primitives → components → patterns → a11y),
  Inter + JetBrains Mono, theme (`factory_theme` cookie; "system" set before paint by `THEME_SCRIPT`), language
  (`factory_locale` cookie, else Accept-Language, else Italian), skip link, pdf.js for every PdfViewer.
- `src/app/(office)/layout.tsx` — the session loader (`GET /auth/office/me`; no session → `/sign-in`); the person's
  language. `(office)/w/[company]/layout.tsx` — one company (`x-factory-company` = the address's company; 403 → "go to
  your company"), the Office shell. Pages live under `/w/<company code>/<area>/…`.
- The Office shell's area navigation is the DS `WorkspaceSubheader` NOT `pinned`, exactly as Commerce's Settings
  (`apps/web/src/app/settings/_shell/SettingsShellHeader.tsx`): a band on top of the page — the toggle button, then a
  dense `DetailHeader` (page title, area › group as meta) — whose button opens the area's pages as an overlay. No
  permanent column, no collapse strip (Owner, 2026-10-28).
- `src/app/(auth)/` — office sign-in (SCR-001), no chrome, no session: `/sign-in`, `/forgot-password`, and the mailed
  links `/reset-password#token=…`, `/accept-invitation#token=…` (the token read from the fragment once, then removed
  from the address bar). One flow container (`_auth/OfficeAuth.tsx`) over one view; the company's sign-in name is a
  page cookie (`factory_tenant`). A new session opens `/w/<company>`, or the profile's authenticator card while
  the person's role needs two-factor they have not set up. `src/areas/me/` — my profile & security (SCR-007,
  `/w/<company>/me`, from the person menu; no navigation row).
- `src/app/(portal)/p/signin/` + `src/portal/signin/` — the portal's Sign in (B-W2b-164, SCR-026), outside the portal frame:
  `/p/signin?tenant=<slug>&company=<code>&next=<portal path>&ended=idle|revoked` (the invitation mail's address; the frame's
  `next`; with neither, the portal this device remembers: cookie `factory_portal`), `/p/signin/continue#token=…` (the mailed
  link: read with `…/link/preview`, used only on Continue), `/p/signin/privacy?company=<id>` (the company's public privacy
  notice, a new tab). Whose portal comes from `GET /branding/portal-sign-in`; `server.ts` reads an open session (PORTAL cookie
  only) and sends it on, or to its first visit; `PortalSignIn.tsx` is the container (the proof of work in `pow.ts` only after
  a 429 `challenge`), `model.ts` the rules, `view/PortalSignInView.tsx` the view (DS CodeInput, EndState). Catalogue
  `portal-signin` (+ `ds-words`).
- People (`src/areas/people/everybody/`): `/people/employees` opens Everybody (one row a person, `?show=`, `?who=`, `?print=<staff ids>`); a question of the
  staff register (`asksRegister`: `?tile=`, `?rows=`, `?view=` …) still opens the register. The tabs are links (`PeopleTabs`), drawn over By customer too. The
  badge on paper (`BadgePapers`) is the one that signs in: its code lives in the open sheet only; the paper's words are in the worker's language (`paper-words.ts`).
- `src/app/(portal)/p/welcome/` — `/p/welcome#token=pi1.…`, the first visit by the invitation's own link (the same container and words as the sign-in:
  `view/WelcomeStep.tsx`): read without using it, a customer's person chooses a password, the portal rules in place, Start; `#token=pr1.…`: a link for a
  new password (`view/NewPasswordStep.tsx`). The sign-in asks e-mail and password, or sends a code (only while mail can go). A person who may not come in yet reads why; the link stays good.
- Office entries — `/w/<company>` and each area's own address (`/home`, `/admin`; the rail and the brand link go
  there) — redirect on the server to the first page the person may open, in navigation order, among the BUILT pages
  (`shell/office/office-entry.ts`, `OFFICE_PAGES` in shell/nav/office-nav.ts); none built: My profile. A step that
  builds an office page adds its address to `OFFICE_PAGES`; a new area adds its entry page (`office-entry.vitest.test.ts`
  holds both).
- B-W2b-F58: the bare address `/` (`src/app/page.tsx`) sends a signed-out person to `/sign-in` and a signed-in one to their
  company's office entry `/w/<company>` (`lib/session/office-start.ts`, the rule a new session opens). While the person's role
  waits for two-factor on this session (`me.mfa.required && !satisfied`), the navigation holds ONE row in words that opens
  Me › Authenticator (`shell/office/mfa-hint.ts` navWithMfaHint; the Me page puts that card first). On the Owner's local test
  server only, `GET /shell/notices` may say `bannerHidden` (no top TEST MODE bar) and `localMailbox` (the person menu opens
  Local mailbox, `/w/<company>/me/mailbox`, `areas/me/mailbox`, SCR-007-mailbox; a 404 wherever the API has no mailbox).
- The TEST MODE bar over the pages comes once a week (`shell/office/test-mode-rest.ts`: a page cookie that the server reads too): its cross, or ten seconds
  in sight, puts it to rest; something else in test mode brings it back at once. While it rests the invoice pages say it in one quiet line (`said-on-top.ts`).
- `src/app/(links)/` — no chrome: `/l#token=…` (a one-off link; the token is read from the fragment, removed from the
  address bar, sent only in `x-factory-link`), `/privacy/<company id>` (the privacy-notice slot, GAP-005).
  B-W2b-170: `/t?tenant=<slug>&company=<code>` — Find your order (the public tracking search, `links/tracking/TrackSearch.tsx`);
  a SHIPMENT_TRACK link opens `links/tracking` (SCR-194, task `track-order`).
- `src/app/(floor)/` + `src/floor/` — the Floor view (SCR-020 … 025): `/floor` (tile home), `/floor/enrol`,
  `/floor/sign-in`, `/floor/notice`, `/floor/scan`, `/floor/sync` (Waiting to send, SCR-023), the web app manifest
  `/floor/manifest.webmanifest` and icon. The web's one service worker (`src/sw/push.ts`) only shows pushes; a person's own phone registers it for `/floor` (`floor/alarm/`: "Ring this phone when somebody needs help", after a sign-in and from Me; `lib/push/browser.ts` is the browser's half for office and floor). The offline queue (B-W0-30, `floor/queue/`): every
  floor action that may queue (factory-domain floor-sync QUEUED_ACTIONS) is saved in IndexedDB first (queue.ts:
  `store.queue.enqueue(kind, payload)`; a bundle's ticket numbered from the tablet's own BUNDLE block) and sent in
  order to `POST /floor/sync` when the network is back, on view, after each action and every 20 s; receipts,
  inspections, releases and serials never queue (Home says what waits). A screen that tries the route first falls back to
  the queue through `queue/online-first.ts` (or `enqueue(kind, payload, clientEventId)` itself): the try and the retry are
  ONE client id, because a network failure says nothing of the office (B-W2b-77). A call for help (`keepsWhenBusy`) is also kept when the
  office is busy or fails (503, 500, 429); every other act shows that answer. The shell's banner counts come from
  `floor/shell/banner.ts`; dev builds expose the queue as `window.__nexusFloorQueue` for the live check (never in a
  production build). One client root (`floor/FloorApp.tsx`, mounted by the group's
  layout) knows the device (`GET /floor/device`) and the operator (`GET /floor/me`), speaks the operator's language
  (else the one picked on the screen, else the tenant's; it brings that language's words before the start and holds them), runs the idle sign-out
  and the frame's pop-ups, and sends each state to its screen (no device → enrol; nobody → sign-in; a PIN to choose →
  sign-in; just signed in → the notice when due, else Home; owr-s5-n2: a page load of any other floor page with the notice due → the
  notice, once per load, `gate.ts noticeOnLoad`). Rules without a screen in `floor/model.ts` (mode from the
  work centre, tiles = mode AND permission, only built pages open; `homeTiles` = every tile, the scan router reads it,
  `tilePage` = what one page shows, B-W2b-73: more than six, a More tile) and `floor/scan/scan-model.ts` (the scan router);
  calls in `floor/api.ts`. A step that builds a floor page sets its tile `built` in `TILE_RULES`.
- `src/floor/basket/page/renew.ts` — the open basket page reads itself again: live changes about this basket, the phone wakes, every 30 s while a
  call is open; never while somebody types or an act is on its way. Such a read is quiet: when it fails the page stays.
- `src/floor/calls/` — somebody calls ME: `use-calls.ts` (in FloorApp; `GET /production/calls/for-me`, live, on a beat, when the screen wakes) feeds
  `FrameModel.calls`, so `CallsStrip` stands first on EVERY floor page and Baskets carries the number; a page never lists such a call again
  (`store.calledIds`). `heard.ts` + `HeardLine` = the one true sentence for the caller (sent to whom and not seen yet, seen, or nobody has it): never
  write that somebody knows before they do. The red button (`tasks/help/hurt.ts` `pressHurt`) asks nothing of the device and goes by the code SAFETY.
  Nobody signed in, or a new person who must choose their PIN first: `use-device-hurt.ts` + `DeviceHurtCard` (the device calls by itself; the place is
  asked after the call, "By mistake" in its first minutes, a button for another person).
- `src/floor/moves.ts` (B-W2b-F6) — a floor move with the network gone. A screen moves with `useFloorRouter()` (FloorApp), never Next's `useRouter` (a test holds it). A move needs no network between `FLOOR_PAGES` (Home, every tile, what the frame and the menu open): FloorApp prefetches them whole while online and `experimental.staleTimes.static` keeps that a day; a page once on screen, which Next does not prefetch, stays by its `export const unstable_dynamicStaleTime = 86_400`. `experimental.useOffline` makes Next wait instead of falling back to a full page load (the browser's error page: a kiosk has no reload button). A page the tablet does not hold: `FloorMoves` takes the waiting move back, the frame says why (`frame.moveHeld`). A new floor page joins `FLOOR_PAGES` and exports the stale time. `tasks/scans/left.ts`: what a person typed on Operation comes back with the bundle after a move, and an offline Home offers Continue. No service worker and no offline shell (B-W0-30): a real reload offline ends on the browser's error page. A check of any of this needs `next start` behind a TCP proxy: `next dev` has no prefetch, and Playwright's `setOffline` alone leaves sockets open.
- `src/floor/tasks/pack/phone/` — SCR-098 pack a box, for a phone and a table's tablet (the same page in two columns, `[data-wide]`; catalogue `floor-box`; the API is `modules/shipping/packing-phone`): `PackPhone.tsx` the live container of `/floor/pack[?box=<shipment>]` — opens the box to this packer, each code of the camera or the hand scanner = ONE `POST /shipping/packing/:id/scan`, offline the floor-sync kind `shipping.carton.scan` through `queue/online-first.ts` (same body and id), an answer that does not come in 8 seconds counts as offline (the kept scan has the same key), the last scan opens the weight, one press closes and prints under one key until the office answered or the page reads that its box is closed (`pressIsOver`); with two open boxes the packer picks one and every scan names it; `model.ts` the rules (`stageOf` says what the page is), `view/` drawing only, `fixtures.ts` every case for `/design`. `use-boxes.ts` + `view/BoxesPart.tsx`: the boxes to pack first on the basket home for who stands at packing; on the first page of a device that stands nowhere (tile home and basket home, `BoxesWait`) how many wait and the first three, one tap into each. A size in words ("Made to measure") gets a line of its own on every card (`basket/check/SizeChip.tsx isSizeCode`); a basket's number is never cut. `../carton/`: the bench's shape, the labels as a PDF made here and printed. `src/floor/tasks/scan/result/carton/` — Scan anything's carton card (`GET /shipping/cartons/scan`; the lookup `carton`, shipping.pack, only for a code shaped like marks, last); its "Open its shipment in Pack" hands the marks code to the bench, which opens the shipment.
- `src/floor/warehouse/` — the warehouse on a person's phone (catalogue `floor-warehouse`, CSS `fw-wh-`). "Warehouse" stands last in the window
  Department (`phoneHead.warehouse`, kept for the session by `place-kept.ts`, the office asked once); then `/floor` is `WarehouseHome`: ONE list, `model.ts`
  `todoOf` says its order; a part with nothing in it is not there, one that could not be read says so. `give/` = `/floor/give?work=<id>`: a scan gives at once
  (`giveScan`; the walk, the issue and its queue are `tasks/issue/picklist`'s); `takenHere` takes what still waits on the phone off the list.
- `src/floor/tasks/myday/` — SCR-171 My day (B-W2b-68; `/floor/myday`, catalogue `floor-myday`): the one floor screen with money, the worker's own, on a tablet other people can see. The figures live in the container's state only (never `AsOfMemory`, a cache, the queue or storage; the only thing kept is the ids of answers opened, for the tile's badge), and leave with another person (`key`), the tab out of view, the network, Done, and 60 s without a touch (the last 10 hide them). It always opens on the PIN.
- `src/floor/tasks/scans/` — SCR-090 Operation, the screen every operator uses all shift (B-W2b-69; `/floor/operation`, catalogue
  `floor-scans`): `model.ts` (W1: counts, report, undo, correction), `timing.ts` (the bundle's clock, what the tablet knows after a
  queued action), `checks.ts` (findings, the quantity rule, steps, lots, why Finish waits), `stack.ts`, `indirect.ts`, `notes.ts`, all
  pure and held by `shift.vitest.test.ts`; `Operation.tsx` the container; `view/` one part per job. Right after the scan the API says
  the rest (`/production/terminal/state`, `/production/guards/check`, `/production/checklists/state`), kept beside the card for an
  offline scan. Finish stays one tap with or without a Start (F3): it makes no call when all good. A timing action, a tile and a stack
  answer at once online (a refusal is a screen) and queue the same action when the network is gone; the report, a tick and a note
  always queue; an override and a picture only exist online (held with the reason). `floor/home/` shows the person's open work
  ("Unfinished on this tablet", `/production/terminal/open`; never carried to the next person on the tablet).
- `src/floor/tasks/cutting/` — SCR-094 Cut a hide (W1 B-W1-40; B-W2b-110 on B-W2b-103's API): the hide check in depth on the card (`model.ts cardCheck`: the office's `checks` with the thickness measured at the table counted in; words from facts in `view/check-words.ts`, never the API's English); a warning no lead passed STOPS the card ("Cut anyway" instead of "+ 1 set"; the size buttons pick the first set); `view/AnywayDialog.tsx` = pop:hidecut.override (what differs, reason tile, lead's badge or name + PIN), online only (`api.ts cutAnyway`, the cut's client id as Idempotency-Key, never queued): the signature records ONE set at once, the rest of the hide queues as before; the photo of the hide (DS PhotoCapture via `view/HidePhoto.tsx`, online upload, the next cut names it) and the thickness pad (it goes with every cut of the hide this visit).
- `src/app/(portal)/` + `src/portal/shell/` — the Portal view's frame (B-W2b-173, SCR-027, SCM-101): `/p/<party code>/…`
  (`p/[party]/layout.tsx`: `GET /portal/me` with the PORTAL cookie only (`shell/server.ts`), the person's own language, the
  company's branding; no session or the first visit's terms due → `/p/signin?next=<the whole address>` (B-W2b-164's page);
  another organisation's address → a gate). `PortalShell.tsx` is the container (the one task list = badges and Home, the bell,
  ONE live channel per tab `GET /portal/live`, the idle sign-out + "Still there?", notices, the pop-ups, keys `/` `?` `g`,
  the unsaved guard, `brandPortals` + comfortable density on `<body>`); `view/` the frame and its pop-ups.
  B-W2b-F16: a session that ends sends `signInHref(next, ended)` (`model.ts sessionEndOf`: the idle clock → `ended=idle`; a 401 before it,
  or the 12 hours → `ended=revoked`); a chosen sign-out sends none. A cut ticket's number (`CT…-YYYY-N`) is read before the carton rule
  (`floor/scan/scan-model.ts isCutTicketNumber`: a free code with `cutTicket`): Home opens Fabric cutting with it at a cutting table.
  A label code has its hyphens where a label prints them, or none (factory-domain numbering/scan-id `splitAsPrinted`): an office number
  (`WO-2026-03942`, a batch `BT-…`) is never "misread". A design page carries its one basket's code, else its work order's number: `pageBasketsFor`
  opens its basket or lists them. A new printed code gets its line in `floor/scan/every-code.vitest.test.ts` (from the maker to the reader).
  `nav/portal-nav.ts` is THE merge point of every portal page: an area/page sets its `built`, a record page its line in
  `RECORD_PAGES` (`/open/<type>/<id>`, the API's links, opens it; else the generic page, B-TH-274). Pages read
  `usePortalFrame()` (session, prefix, `api` that moves the idle clock, `access`, `ask`), fill the band with `usePortalBand`,
  guard typed work with `usePortalUnsaved`, listen with `usePortalLive`, and draw a record's conversation with
  `thread/PortalThread`. Home (`p/[party]/page.tsx`, a merge point of the Home steps) is the frame's task list for now.
  Catalogue `portal` (every partner permission, role, task kind, search group and record type has words: a test).
- B-TH-273 / B-TH-274 (threads TH-6, PL3, PL5): `src/portal/shell/record/` — `PortalRecordFrame` docks a record's ONE conversation
  (PortalThread) on every portal record page: ~40 % (3 : 2) from 1280 px, sticky; below, "Messages (2 new)" opens it full width
  (`?thread=open`, Back). No Messages tab, no Ask modal: the dock is `#messages`, the frame's ⋯ "Ask a question" sends it
  `PORTAL_ASK_EVENT` (focus; narrower opens the view first), a page with no docked conversation opens the conversation as a page
  (`model.ts conversationHref` = `/open/<type>/<id>?view=conversation`, the account `/open/Party/<own id>`). Old `?tab=messages`
  / `?thread=new` / `#messages` show the conversation on arrival (`portalArrivalOf`; `tabOrFirst` maps a removed tab). The
  generic page (`RecordPage.tsx`, `view/RecordView.tsx`) = the summary (GET /records/:type/:id/summary, partner view) beside the
  conversation. `usePortalRecordFrame()`: PortalThread reports its new count and marks read only while on screen.
- `src/app/(portal)/p/unsubscribe/` — `/p/unsubscribe#token=…`, the link of every portal notification mail: whose mail, one press stops it, the way back.
  `src/app/mail-links.vitest.test.ts` reads every address the API's mails carry and fails when one has no page here.
- `src/areas/sales/customers/new-brand/` — "New brand…" (catalogue `new-brand`): ONE window for a brand (or a shop, a club, one rider), the person who
  orders and their login; it took the place of New customer. `NewBrand.tsx` the container (one press proves the code and makes everything),
  `LinkWindow.tsx` the link's window every first link is shown in once (WhatsApp, copy, stop). Doors: the Customers page (`?new=1`), the search
  (office-nav `PALETTE_ACTS`), All settings and Users (`view/LoginsDoor.tsx`).
- `src/areas/sales/customers/logins/` — who can sign in (catalogue `logins`; one read, `GET /partners/logins`): `LoginsList` = Customers › Logins
  (`?tab=logins`, `show=<filter>`), every brand, also one where nobody signs in; `LoginsCard` = one organisation, on a customer's People and on a
  supplier's Portal access (it took the place of the people table there and answers `?invite=`). One state per person and its next act as a button
  (`model.ts rowActs`), one window for every act with the code asked inside it only when the last one is old, Undo where the server has a counter-act.
- `src/areas/sales/customers/portal/` — Portal access in the office (B-W2b-180; SCR-033-portal, SCR-057-portal): ONE tab both party
  records mount through the `portal` slot (`?tab=portal`; partners.view): the portal's switch, people at most, roles offered,
  What they see (`POST /partners/:id/preview`, then `/p/<code>` in a new
  tab: `admin/users/partners/preview.ts`), People with access (list frame; invite, change, resend, revoke, suspend,
  reactivate, deactivate behind the step-up), the live line (`partner_user.signed_in`), Requests waiting for them (B-W2b-167).
  F-PR-07 `portal/limits/` + `view/LimitsCard.tsx` (anchor `#production-limits`) — a customer's production limits card, in place of
  the old progress switch: level, urgency + quota, production asks, named approver, second person (`PUT /partners/:id/production`,
  step-up), freeze points (`/sales/order-freeze-rules?partyId`), the office-only supervisor + backup (`PUT /production/brands/:id/
  supervisor`, drawn with the portal off), preset "Production partner", "Open My production as …" (`/p/<code>/production`).
  `src/areas/admin/users/partners/` — the partner client and rules every partner screen shares (`api.ts`, `model.ts`:
  the end of access as a site day, reaches, drafts, refusals in words), Admin › Users audience Partners (SCR-010-partners,
  `use-partners.ts`) and User › Partner organisation (SCR-011-partner). Catalogue `portal-access`. The order studio's ⋯
  "See it in the customer's portal" previews `/p/<code>/open/SalesOrder/<id>`.
- `src/areas/sales/customers/depth/` — Customer 360 and customers in depth (B-W2b-324 on its own `GET /sales/customer-360/:id` and
  B-W2b-290's routes; SCR-033 cases `w2b-324-*`, SCR-032 `w2b-324-riders*`; catalogue `sales-customers-depth`, CSS prefix `fw-cdp-`): ONE
  container (`use-depth.ts`, provided by `CustomerDepth.tsx` above the shared party record) fills B-W2b-334's `depth` slot for a customer —
  key numbers Free credit and Promises, Now's samples in progress, measurement profiles, a team's riders and repairs, the side panel's hold
  and its reason, a rider's team and the requirements in force, Tax & terms › Hold (Toggle, Put on hold, Release, history, accepted quotes
  waiting) and Customer PO number required per company (EditModeBar), the Requirements tab (`?tab=requirements`: add, replace, end), and
  the contacts' lawful basis, consent, objection, access copy and erasure (the step-up on 403 `stepUp`; 409 `privacy/PORTAL_USER` links
  Portal access). The list's Rows ▾ Riders (people) = `?view=riders` (GET /parties `kind=PERSON`).
- `src/portal/customer/account/` — the customer's Account (B-W2b-196, SCR-188, `/p/<party>/account`; catalogue
  `portal-account`): `AccountRoute.tsx` (the gate: a customer with portal.colleagues.view), `AccountPage.tsx` (the container:
  each card reads on its own; the profile draft with ⌘S and the frame's unsaved guard; delivery addresses and company data;
  colleagues, the e-mail settings and the sessions are `../../shared/account/` — B-W2b-193's lift), `model.ts` (pure),
  `view/` (its cards, the addresses list, its pop-ups, `AccountCase` for the design review). `RECORD_PAGES.PartyAddress`
  opens `/account?address=<id>#addresses`.
- Shipping, the ONE page of what goes out: `src/areas/warehouse/ready-to-ship/` (`/warehouse/ready-to-ship?tab=send|way|warehouse|arrived|all&q=&f=`;
  `/warehouse/our-warehouses` opens it on its tab, an old `?shipments=` too): five tabs and Find, a row says one thing and has ONE next step,
  the rest behind ⋯. The full list with its filters and its end of day stays `/warehouse/shipments`.
- `src/areas/warehouse/pack-window/` — "Pack…" (catalogue `pack-window`, CSS `fw-pww-`; `POST /shipping/packing/:id/finish`): ONE window from ready
  to the paper and the label, mounted by any page as `<PackWindow target={…} />`, a shipment that is there or orders nobody planned. It opens and
  leaves the box (one packer), prints or opens ONE PDF, and its message has Undo. Never a second way to mark packed, weigh or make the note for
  who may pack.
- `src/areas/warehouse/papers-needed/` — the papers of a shipment (catalogue `papers-needed`, CSS `fw-pnd-`): `PapersList`, one line and one act for each (make it, or
  `useAskForPaper`: "Ask Quality…"), in "Pack…" and on the shipment. `src/areas/warehouse/shipments/page/` — a shipment on ONE page (catalogue `shipment-page`,
  CSS `fw-spg-`): the bare address `/warehouse/shipments/<id>`; its five parts keep their `?tab=` addresses, behind ⋯. Whether goods cross a customs border
  is asked with the read's `leavesFrom`, never with Italy.
- `src/areas/warehouse/send-pieces/` — "Send pieces…" (catalogue `send-pieces`, CSS `fw-spc-`): `SendPieces`, one piece out of our warehouse to one
  person (what, to whom, who brings it; one press, one PDF, Undo), opened from Shipping › In our warehouse and from the shipment; `SentPieces`, the
  shipment's card of what is still there and what left, each with its paper, "It arrived" and "Take back…". Pieces a customer's package waits for (`packageId`, or picked at the
  top of the window) come with their address and courier; without a package only the free ones go. The package's card opens it with "Send pieces…".
  "Send on" (`orders/record/shipments/legs/LegActWindow.tsx`) brings each box a new label with the customer's address in the same press: from the warehouse's printer, else as one
  PDF in the tab the press opens; the message says "Put the new paper over the old one", and a box that has none stands in red with "Print the new label" (Shipping, the shipment).
- `src/areas/warehouse/leaving/` — "It left" (catalogue `leaving`): `useLeaving` for one row or many with Undo and "Take back…";
  `useLeftNotice` = the message with Undo for a window that lets goods leave itself.
  `door.ts` + `DoorWindow.tsx` = the ONE window of what is asked before goods leave (papers of the law, labels, who fetched them, a payment, a price; each line with its
  way to put it right, one reason, one press). A paper of the LAW is never passed with that reason: it has a tick and words of its own, and no ready-made ones. A window
  with a door of its own asks through `useDoor` (`use-door.tsx`): `door.ask(error, item, again, passed)`, of several goods `door.askAll(entries, again)`: each answer goes back
  only to the goods that asked (`nameOf`), and every refusal is a new window, so no line stays green from the one before; never a window of its own. "Pack…" of several
  orders: `pack-window/round.ts` tries each order with its own answer; those that ask stand in one window, the others are packed.
- `src/areas/warehouse/packages/` — the office's side (catalogue `office-packages`, CSS prefix `fw-opk-`): `PackagesOnTop` is ONE part another
  page shows with one line (today Ready to ship; `?package=<id>` opens a notice's package there; `OrderPackages`: the order's Shipments tab, only its own): the cards that wait for an answer, those to
  pack, their windows and "New package…"; `model.ts` the ways for a missing piece (`Choice`: the first way, those not offered, the office's
  own); `PackagesSettings` the company's switch, the couriers and the products without a kind, a card of Carriers & shipping.
- `src/portal/customer/packages/` — the customer's Packages (`/p/<party>/packages?tab=mine|arrived&order=&change=&again=` and
  `/packages/<id>`; catalogue `portal-packages`, CSS prefix `fw-ppk-`): `model.ts` the rules (ticks, places, the ask, one act per state),
  `use-packages.ts` the reads and every act with its Undo, `view/` the list, the form, the address window, one package. Only where
  `GET /portal/me` says `packages` (the company's switch; the nav's `needs: 'packages'`): the menu row, Home's card (`useHomePackages`: the page reads, the rows only draw) and the
  order's "Send a package" all read `readsPackages`. A box in our warehouse goes whole with one tick, or single pieces of it with a tick each (`model.ts pickShare`; all of them are the box again).
- `src/portal/shared/account/` — the account parts every partner kind shares (lifted from the customer's Account by B-W2b-193;
  words `portal-account`, CSS `account.css` `fw-pacc-`): `api.ts` (colleagues, hand-over, step-up, sessions), `model.ts` (pure),
  `usePortalPeople.ts` (the colleagues and the admin's acts behind the e-mail step-up — asked first and again on 403 `stepUp`;
  Deactivate hands the leaver's assigned requests to the chosen colleague first, F14 —, the e-mail settings with ⌘S, the
  sessions), `view/` (`AccountCard`, `SettingsCards`, `ColleaguesSection` and `PeopleDialogs` with `prices={false}` for a
  supplier or workshop, C2). The customer's Account and the supplier's Profile both use it.
- `src/lib/returns-grid/` — THE RETURNS SHEET, both doors (s4 N28–N30; catalogue `returns-grid`, CSS prefix `fw-rgr-`): `useReturnsGrid(door, tab, q)`
  is the one read and the one writer, `ReturnsGridView` draws it (one row per line, both amounts pinned right, cards on a phone); `new/` is
  "New return or claim" (the draft stays in the browser until Send or Discard: `keeper.ts`; one resumable Send: `send.ts`). Pages that mount
  it: `src/portal/customer/returns/` and `src/areas/sales/returns/`.
- `src/portal/customer/returns/` — the customer's Returns & claims (B-W2b-197 on B-W2b-192's API, SCR-187; catalogue
  `portal-returns`, CSS prefix `fw-pret-`): `/p/<party>/returns?tab=&q=&start=RETURN|COMPLAINT|REPAIR&order=<id>` (the returns
  sheet, under it the repairs and the Quality role's complaints), `/returns/<id>` and `/returns/complaints/<id>` `?tab=request|status`
  (B-TH-275: the conversation docked, PL3; `CasePage.tsx`: Add photos, Cancel this request?, the return label and credit note PDFs in a
  new tab, the case's thread). `RECORD_PAGES.ReturnAuthorisation` and `.Complaint` open them; their partner views are in factory-api
  `platform/search/partner/views/`.
- `src/portal/customer/returns/repair/` and `src/links/claim/types/repair/` — repairs and alterations from outside (B-W2b-342 on its
  own API, factory-api `modules/sales/repairs-depth`; catalogue `returns-repair`): "Ask for a repair or alteration" behind the
  band's ⋯ (`RepairAsk.tsx`, `use-repair-ask.tsx`), "Your repairs" on Returns & claims (`RepairsSection.tsx`), the repair's page
  `/returns/repairs/<id>?tab=status|request` (SCR-358, `RepairPage.tsx`: the steps, where to send the garment, the estimate with
  Accept / Decline — prices only with the price grain —, the damage photos); on the claim link the REPAIR type (offered when GET
  /link/claim/repair says so; its steps, checks, body and draft part in `types/repair`). `RECORD_PAGES.RepairOrder` opens the page.
- `src/portal/customer/documents/` — the customer's Documents (B-W2b-195, SCR-186, `/p/<party>/documents?group=&q=&by=&versions=&invoice=`;
  catalogue `portal-documents`, CSS prefix `fw-pdoc-`) on B-W2b-178's and B-W2b-185's APIs: the chips of the role's groups, To pay
  (Finance/Admin: the open invoices and deposits, PDF/XML in new tabs, Pay = the DS PaymentPanel on the FAKE provider's own answers,
  then the page polls the intent), All documents (the list frame; Download N, `d`), conformity per style received. `preview/` is
  THE document pop-up (api, rules, `useDocumentPreview`, `view/DocumentPreview`), lifted from Home: Home and the order's Documents
  tab use it. `RECORD_PAGES.Invoice` opens `/documents?invoice=<id>` (its Pay pop-up; `&tab=messages` its conversation).
- `src/portal/supplier/deliveries/` — the supplier's Ship notices (B-W2b-186 on B-W2b-182's API, SCR-227; catalogue
  `portal-deliveries`, CSS prefix `fw-psn-`): `/p/<party>/deliveries?state=&q=` (the list frame, Export N, ⋯ Cancel…),
  `/deliveries/new?po=<id>` and `/deliveries/<id>?step=lines|packing|transport|review` (`NoticePage.tsx`: a draft on its
  four steps, a SENT notice as it stands or — with `step` — being changed; each step writes at its version with one
  Idempotency-Key per body; the sheet is read with `apply: false`, kept with `apply: true`). `model.ts` says every check,
  sheet row and refusal from codes, columns and issue paths (the API's English is dropped by the zod schemas).
  `RECORD_PAGES.ShipNotice` opens `/deliveries/<id>`; the PO record's Ship notices tab has "Announce delivery".
- `src/portal/supplier/documents/` and `src/portal/supplier/profile/` — a supplier's or a workshop's Documents (B-W2b-193 on
  B-W2b-189's API, SCR-190, `/p/<party>/documents`: the route file's SUPPLIER/SUBCONTRACTOR line; CSS `fw-psdoc-`) and Profile
  (SCR-191, `/p/<party>/profile`; CSS `fw-psprof-`); catalogue `portal-supplier-profile`. Documents: "We ask for" on the DS
  ActionList (why in our words from the codes; Upload in the row), "Your documents" on the list frame (Open in a new tab,
  Download N of what we shared back, Replace, Upload again), the upload pop-up in three steps (announce → the store → complete;
  `u`). Profile: company, addresses and contacts typed on the page and sent together for our check (EditModeBar, ⌘S; Withdraw),
  then the shared account cards. Both read again on their `live.events`.
- `src/portal/customer/orders/` — the customer's Orders & tracking (B-W2b-191, SCR-184, `/p/<party>/orders?chip=&q=&print=1`,
  `/orders/<id>?tab=status|lines|shipments|documents&line=` (B-TH-275: the conversation docked); catalogue `portal-orders`): `OrdersPage.tsx` / `OrderPage.tsx`
  (containers; the route files pick them for a CUSTOMER), `api.ts` (every call: orders, change/cancel requests, the REVISED_ORDER
  re-confirmation, the order's documents, the deposit on the FAKE provider), `model.ts` (pure), `band.ts`, `view/` (list, print,
  record tabs, the pop-ups, `CustomerCase` for the design review). `RECORD_PAGES.SalesOrder` opens `/orders/<id>`.
- F-PR-11 `src/portal/customer/production/` — a customer's orders in production (catalogue `portal-production`): the board "Where it is" of the
  Orders page (`board/`), the windows of the acts on many orders (`bulk/`, `problem/`, `view/`), `api.ts` (B-PR-18 reads, B-PR-22a urgency
  writes), `model.ts` (pure). `/p/<party>/production` has no page of its own: it opens the Orders page at the board. Never the office's
  number, a queue place or who set something.
  F-PR-12a: the order's Status & progress reads `GET /portal/production/:orderId` (OrderPage, portal.production.view; 404/403 =
  hidden: no section) — waiting for you on this order, the hold banner (lib/production), the plain stage as the "In production"
  step's note, health and waiting on (StatusTab's F-PR-12a block). F-PR-12b: + Gates & dates (real gates, swatch answers as
  approvals, the published plan's days) and + Progress (lib PiecesGrid per line and size, read again every `refreshSeconds`) from
  the same read; today's progress card only where that read does not draw (`productionOwnsProgress`). F-PR-12c: + Quality & photos
  (`view/QualityCard.tsx`) from `GET /portal/production/:orderId/quality`, asked only at the level QUALITY (`qualityShared`) and again
  with every production read: released / taken back per line and size, checks, final inspections (report PDF from
  `…/quality/report/:inspectionId` in the order's PDF viewer, saved under our own name), holds, shared photos (`GET /files/:id/preview`,
  one at a time in `QualityPhotoDialog`). Never the inspection's number, a work order or a person of ours.
  F-PR-13: the order's Ask dialog (`orders/ask-model.ts` pure, `view/AskDialog.tsx`, `view/AskImpact.tsx`; band "Ask us…", `?ask=<KIND>`
  opens it at a kind): change, cancel and the production asks the customer's limits open (B-PR-25 rules `asks`); a waiting one is
  withdrawn there, a countered one answered in Waiting for you; step 3 = `POST …/change-requests/impact` (also in the change and
  cancel pop-ups' review steps): frozen in the API's words, cost (an amount only with prices), earliest date, our notes.
- F-PR-14 `src/portal/customer/waiting/` — Waiting for you of a supplier or a workshop (`/p/<party>/waiting`, catalogue `portal-waiting`, nav page
  `home.waiting` built): `api.ts` (GET /portal/approvals?state=OPEN with `waitingFor` / `waitingForBuyer`; the answer and the
  payments re-exported from home/ and documents/), `model.ts` (pure: groups by kind, one verb per row, the 10 s Undo window),
  `WaitingPage.tsx` (container: Home's ApproveDialog, an answer sent after `UNDO_MS`, sent at once when the page is left),
  `view/WaitingView.tsx` (DS ActionList). F-PR-12a/b's "See what waits for you" leads here (`waitingHrefOf`).
- `src/portal/customer/home/` — the customer's Home: the card Waiting for you stands FIRST (`homeWaitsOf`: what needs a yes, questions, new
  prices, open deposits, packages, labels, the task list, one row per order for its leather or sizes, never of made or shipped goods), then
  three tiles, then six orders in work; drafts are one link. `/waiting` shows it too for a customer (`?decide=<id>` opens the window); the
  page `waiting/` is the supplier's and the workshop's.
- `src/portal/customer/answers/` — answering what the factory asks, from any customer page: `useAnswers` (window, one press for many, Undo
  from the server: POST /portal/approvals/hold and …/holds/undo; signed with the signed-in name), `asksOf`, `AnswerStrip`. A concession and a
  signature keep `home/view/ApproveDialog` with the typed name.
- `src/portal/customer/orders/acts/` — what a customer can do with one order: `orderActsOf` (which acts there are), `useOrderActs` (what a
  press does, and its windows), `OrderActsMenu` and `WaitsButton`. The board's card, the list's row, the ticked rows and the order's page use
  the same list: a new act goes there once. An act the factory closed for this customer is not drawn; a grey one says why and passes.
- One order in the portal: the band has the ONE button the order needs now (`orders/band.ts`: "Ask…" in work, "Something is wrong" on its
  way, "Order again" delivered), the chat and ⋯ (`acts/`, the same list as on the card and the row); `onePhone` makes that one line on a
  phone. "Ask…" opens every ask that is open now (`ask-doors.ts`, `view/AskChangeWindow.tsx`); a line is changed in the Lines tab. An ask
  goes at once with its Undo; what it means is shown before only when there is something to say (`nothingToSay`). Every yes of this order
  opens the answers' own window (`answers/use-answers.tsx`), more than one as one row ("Look at all 3…").
- `src/portal/customer/orders/look.ts` — the Orders page's tabs and looks (Where it is · List · Sheet). `/production` only opens it there.
- F-PR-24 `src/portal/customer/production/problem/` (CSS `fw-pprob-`) — THE "Report a problem" dialog: `api.ts` (B-PR-45's POST
  `/portal/production/problems`; the pointer sources of ONE order: its shared documents and its thread's messages), `model.ts`
  (pure: orders ≤ 50, the pointer's line, held words, refusals, the result per order, the chip "Waiting on us since …" → "Answered …"
  → "Answered in your order 13", never who; `orderFilesOf`), `useReportProblem.ts` (the container hook both pages use: one key per
  body, the text kept on failure and on close), `view/ReportProblemDialog.tsx`. Opened from the order's band ⋯ and Status &
  progress (OrderPage: portal.comment + production; StatusTab F-PR-24 block: the chip and "Order files (n)" from the order's
  documents read, "All in Documents (n)") and from a My production row's ⋯ (the row's chip in the Waiting on cell). F-PR-23a opens
  the same hook with N orders.
- F-PR-23a `src/portal/customer/production/bulk/` — the bulk bar on My production: `model.ts` (pure: picked rows, the bar — at
  most five actions, More ▾, ≤ 50 —, the review before Send of Mark urgent / Mark regular / Move to top as the API decides them,
  results per row, the Done line, Undo words, the zip's words and name), `api.ts` (B-PR-46a withdraw of an asked batch, B-PR-46b
  files zip), `useBulk.ts` (THE container: selection, review, one key per body, Undo = urgency undo + asks withdrawn, Download
  files, Export = `GET /portal/production?format=csv&orderIds=`), `../view/BulkBar.tsx` (the frame's selection actions; a phone
  keeps two), `../view/BulkReview.tsx` (DS ReviewChangesModal: names each order, Now → New + why, result per row, Undo). A single
  row's Mark urgent that becomes "Urgent – asked" (B-PR-46a) reads so with Undo of the ask (`markedNotice` `undoAsks`).
  F-PR-23b: Approve (`approve-model.ts` pure, `useApproveMany.ts`; the view is `portal/customer/waiting/view/BulkApproveDialog.tsx`
  beside F-PR-14's answer dialogs: B-PR-46b's list, ticked one by one, files opened in place, one typed name in DS SignBlock, the
  no-Undo words before Send, a result per approval) and Ask ▾ (`ask-model.ts`, `useAskMany.ts`, `../view/AskManyReview.tsx`: the
  kinds the limits open read once from a picked order's rules — pause, cancel, resume; each order's rules and impact, four at a
  time; one request per order of one batch; Undo = withdraw). A row's "Ask us" (over the limit or from Cutting) opens the order's
  Ask dialog at `?ask=RUSH`. The order's Change asks a colour per line (B-PR-27a `lines[].colourways`; `colourwaysAsked`).
- Sales › the Confirm window (`areas/sales/orders/draft/`): one window for every page; `look-api.ts` asks the server before the press, `questions.ts` holds the answers, `use-confirm-undo.ts` the message with Undo, `ConfirmWaitingWindow.tsx` an order that waits for our yes again. The order page: its own acts in the band's one menu (`record/band/menu.ts`), `record/take-back/`, `record/before-print/`.
- Sales › the Confirm window (`areas/sales/orders/draft/view/`): `AheadList` = all that stands in the way, at once, with the place of each. The print window (`orders/record/print/view/StartAsks`) says in red what stops and which pieces do not start, then one tick for each open kind; the pages stay folded.
- Sales › the message after a cancel, a close, a no and a print has Undo: `record/take-back/use-end-undo.ts`, `record/print/use-print-undo.ts`; later "Take back…" (`record/take-back/`) and, on a refused order, `draft/RefusedBack`.
- Files of a made-to-measure line have two places (`lib/files-cell` `onMeasures`): the design and the measurements. Never guess which from the kind of file: the measurements are body data.
- Sales › "Set the price" (`areas/sales/orders/price/`; words `order-price.json`): ONE window for every page; a page opens it through `useSetPrice` (null for who sets no prices), Today through `areas/home/today/price-cards/`.
- `src/portal/customer/neworder/` + `src/portal/customer/catalogue/` — New order & reorder and the Catalogue (B-W2b-194, SCR-185,
  SCR-226, on B-W2b-190's API; one catalogue `portal-ordering`): `/p/<party>/orders/new?draft=<id>&way=pick|reorder|upload&styles=
  &reorder=&line=` (`NewOrderPage.tsx`: the draft is the server's; header saved on leaving a field, a line on leaving the line, every
  write queued with the version the last one left and one Idempotency-Key per body; Send held while `request.problems`, saves what
  was typed first), `/p/<party>/catalogue?q=&category=&season=&ppe=&range=&view=&style=` (`CataloguePage.tsx`; "Add to order" =
  `/orders/new?styles=…`: the newest draft takes them, else a new one), `/p/<party>/catalogue/<style>/sheet` (tab:style-sheet).
  Problems, reorder differences and sheet reasons are said from codes and figures (`model.ts`); the address pop-up uses
  `portal-account`'s field words. The Orders band, its empty state, a line's ⋯ "Reorder this line" and Home's band link here.
- B-TH-220/222/223/303 (threads TH-1b, portal): `/orders/new` is New order as an e-mail (`neworder/ComposePage.tsx` over the shared
  compose `src/lib/request-compose/` — fixed "Goes to: Sales at <company>", subject, message, files held with the API's sentence,
  "Add details (optional)", draft kept on this device, same-words guard, one Idempotency-Key per content; catalogue `request-compose`;
  the receipt says "your request N"). B-TH-304: the catalogue door above is OPEN again (`request-model.ts CATALOGUE_DOOR_OPEN`): New order's
  side column offers its three ways (`?way=pick|reorder|upload`); the door's pages name the customer's own order numbers (`/portal/reorder/*`
  `yourNumber`) and its PO, never an office number.
  `src/portal/customer/requests/` — POST/GET /portal/inquiries (`api.ts`), the request page `/orders/requests/<id>` (SCR-185-request:
  true states, the question with Answer, PortalThread type Inquiry; `RECORD_PAGES.Inquiry`; catalogue `portal-requests`). Orders &
  tracking became Orders & requests (requests first, "Closed requests" chip, Kind/Subject columns, Next shipment from 1600 px); Home's
  Start card (New order / Ask a question / the draft). Portal pages show the customer's own numbers only, never INQ-/SO-/QT-/RQ-.
  B-TH-282 (TH-7): customers' files — `lib/request-compose/files.ts` (pure: kinds, refusals, the measurement tick on a PDF or photo,
  design files download-only, states sent / held for the virus scan / failed) + `view/ComposeFiles.tsx`; `requests/use-request-files.ts`
  uploads (announce → PUT → complete → ONE message carries them): New order holds them and sends them right after Send onto the new
  request (the receipt says how they went, Retry); the request page's "Add files" beside the thread uses the request's door while
  undecided, its thread's after (the DS PartnerThread has no upload slot: B-TH-305 waits for the Owner). Closed uploads say the API's
  sentence (GET /portal/inquiries/open `files`). B-TH-291: "Withdraw this request" while undecided (`version`, one key per question).
- B-TH-236 / B-TH-237 / B-TH-283 (the office thread): Undo for 10 s on the sender's mail (`email.undoUntil`, POST …/emails/:id/undo,
  the text back in the box), the amount field on an office note for `money.price` (`lib/record-thread/helpers/amount.ts`), the floor's
  price check, Reply / Correct links (`DraftLink`; Correct on one's own message the way it went), "In the portal only" (POST …/replies;
  NO_PORTAL removes the choice), and measurement sheets (the paper clip's "Measurement sheet…", the box's measurement side, the Files
  view's tick; a sheet the reader opens is marked "each opening is recorded").
- `src/app/design/` — the LOCAL design index. Route files are `*.design.tsx`: `next.config.ts` reads that extension
  only under `next dev` (`src/lib/design/route.ts`), so `/design` does not exist in a build.
- `src/shell/` — the frames: `office/` (SCR-003), `switcher/` (SCR-002), `palette/` (SCR-004), `links/` (SCR-028),
  `nav/office-nav.ts` (assembles the area manifests). `src/areas/<area>/nav.ts` — one navigation declaration per area.
- ONE CLOCK (`src/lib/i18n/clock.ts`; guard `scripts/factory/check-one-clock.mjs`): a time is shown and typed on `pageTimeZone()`, set by the frame from its session
  before anything under it draws (office and portal: the company's, floor: the site's, a link: the sender's), the default of every writer in `lib/i18n/format`. A page names
  a zone only for a better one (a plan's site). A day that is offered, checked or sent is the company's, `pageDayOf(new Date())`, as the server counts it (a date picker's own day: `lib/i18n/picker-day`). Only where the server still counts in Italy (quality, compliance, people, plant, products) it is the SERVER's: `SERVER_DAY_ZONE`, `serverDayOf`, `serverYear`; such a page moves with its module, never alone. A typed time:
  `lib/i18n/moment` (`momentAt`, `inputOf`, `instantOfInput`) and `DateTimeField` of `lib/i18n/ds-parts`, never the design system's own (the reader's clock). Drawn on the
  server and kept (a print page's "printed at"): `usePrintedWhen` (`lib/session/printed-when`), the session's clock. Goods that cross a border: `<ClockNote from to />` says once whose clock it is.
- `src/lib/` — shared by every view: `api/` (the client), `session/`, `i18n/`, `theme/`, `pdf/`, `links/`, `design/`.
- A window opened by its address (`?new=…`, `?enrol=…`, `?change=…`) goes through `whenRead` (`lib/when-read.ts`): it opens when the lists it starts from
  are read. `areas/admin/overview/doors.vitest.test.ts` walks every window "Get the factory ready" opens.
- A stored file's picture is drawn with `lib/store-address` (`StoreImage`, `StoreThumbnail`), never a plain `<img>`: it renews an address that ran out, and it draws the first page of a PDF (`lib/pdf/held-pdf.ts`, once per file, two at a time), because a design is often a PDF.
- A page that shows a PDF prints the file, never itself: `printPdf` (`lib/print-pdf.ts`; bytes, an address, or several files in one
  print). `window.print()` is for a page that is real HTML; `lib/print-pdf.vitest.test.ts` holds it.
- `src/areas/products/styles/` — Products › Styles (SCR-040 list, SCR-041 … SCR-045 the Style studio): `api.ts` (every call, checked
  against factory-domain's own contracts), `model.ts` (pure rules), `list/`, `record/` (studio shell, Overview, Colourways &
  sizes), `bom/`, `routing/`, `cost/`, `compliance/` (the revision tabs), `demo/fixtures.ts` (made-up data for the design cases).
- `src/areas/products/styles/made/` + `styles/new/` + `src/areas/products/set-up/` — the product page's tab How it is made (route tiles and materials typed in place, one press "Save and use it", `useLook` reads after every change which orders take it and which certificate it touches, so it stands there before the press, `useVersionAgain` = the way back; catalogue `products-made`, CSS `fw-md-`), the window "A new product" with the card "What is still open" (`products-new`, `fw-np-`), and Product set-up (sizes, colours, choices and kinds on one page; `products-set-up`, `fw-su-`). The product page has six tabs (`STRIP_TABS`); a part in full (`bom`, `routing`, `patterns`, `compliance`, `techpack`) keeps its `?tab=` and stands under its tab (`stripTabOf`).
- `src/areas/products/{materials,operations,sizes}/` — the product libraries: Materials & trims (SCR-047 list, SCR-048
  the record: Overview with the units converter, Colours, Properties & grades, Suppliers & prices (cost grain only),
  Compliance, Stock), Operations (SCR-049, the record with Where used → "Update N to the library value" on draft
  routings), Sizes & measurements (size scales; the scale record with its sizes' body measures). Shared parts, rules,
  role cases and the `library` catalogue's test in `products/library/`. Each folder: `api.ts`, `model.ts`, the page
  container, `view/`, `record/`, `fixtures.ts` (made-up data).
- `src/areas/products/samples/` — Products › Development › Samples & prototypes (B-W2b-261 on B-W2b-246/-252's API; SCR-110
  `/products/samples?mode=table|calendar&tile=&kind=&party=&internal=1&style=&revision=&q=&new=1` — the board by stage is the page,
  the list frame's `modes`; SCR-110-record `/products/samples/<id>?tab=request|sample|fit|approval|shipments|activity&panel=`;
  catalogue `products-samples`, CSS prefix `fw-smp-`): `view/DecideDialog.tsx` is THE "Decide on the sample" (a round or a swatch;
  the Approval is read first), "Ask the customer" = Activity › Approvals (`&panel=approvals`). `RECORD_PAGES.SampleRound`.
- `src/areas/products/changes/` — Products › Development › Changes & versions (B-W2b-244 on B-W2b-226/-215/-220's API; SCR-117
  `/products/changes?view=released&tile=&kind=&style=&q=&new=1&newOrder=1&request=&decide=<kind>:<id>` — change requests, change orders
  and the SMV changes waiting as ONE list (factory-domain product/changes/screens.ts `changeListsOf`), or the released versions;
  SCR-117-record `/products/changes/requests/<id>` and `/orders/<id>` `?tab=change|impact|approvals|affected|activity`; catalogue
  `products-changes`, CSS prefix `fw-chg-`): `view/DecideDialog.tsx` + `use-decide.ts` are THE "Approve change" (A / R, J / K),
  `view/Redline.tsx` the redline (B-W2b-220's compare, one VersionCompare per part), `view/Impact.tsx` the work in progress and the
  drift. `RECORD_PAGES.ChangeRequest` / `.ChangeOrder` open the records.
- `src/areas/products/projects/` — Products › Development › Projects (threads plan TH-5, B-TH-248 … B-TH-253 on the API's
  modules/product/projects, B-TH-066 … B-TH-072): `api.ts` (every office call, zod written here: the contract lives in the API),
  `model.ts` + `parts.tsx` (shared: rights, addresses, status and target words, refusals from `refusal/<CODE>`), the list
  `/products/projects?view=&party=|office=1&lead=&season=&target=&q=&new=1&link=<Type>:<id>` (SCR-700, `ProjectsPage.tsx`,
  `list-model.ts`; every cell a door; never Close in bulk), the project page `/products/projects/<id>` (SCR-701, `record/`: the
  shared RecordFrame's design band with `ownBody` around its own `ProjectBody` — the thread ~2/3 left, the side column right,
  `?details=open` below 1280 px from the band's ⋯ › Details; `ProjectFrame` is the generic record page's; `/records/Project/<id>`
  redirects there), `record/people/` (SCR-701-people), `record/linked/` (SCR-701-linked; `use-in-project.ts` = the thread head's "In
  project" chip, read by DockedOfficeThread), `record/news/` (linked news, asked only: `kinds=linked`), `add-to/` (bulk "Add to
  project" on Styles and Samples, SCR-701-addto). One catalogue per part: `products-projects` (shared + list),
  `products-projects-record`, `-people`, `-linked`. Today's My projects is `areas/home/today/projects/` (SCR-029-projects),
  "Start a project…" the request pane's ⋯ (`areas/sales/inquiries/start-project.ts`, `use-start-project.ts`), the portal's side
  `src/portal/customer/projects/` (`/p/<party>/projects/<id>`, SCR-702; never the office's PRJ number). Members-only office
  projects and templates (B-TH-292) come later.
- `src/areas/products/styles/versions/` + `styles/release/` + `src/areas/production/work-orders/spec/` — B-W2b-245 (SCR-348, SCR-349;
  catalogue `products-versions`, CSS prefix `fw-ver-`): the style's Versions & changes tab (`?tab=versions`: revisions, Compare
  revisions — also a pop-up from the band ⋯ —, the style's change requests and orders, orders on older revisions), THE Release
  modal on B-W2b-231's gate (`release/use-release.ts`: replaces W1's check while open; "Release only some colourways or sizes" =
  PUT …/release-scope then W1's release; "Release more…" widens a released revision), and the work order's spec against the
  master (newer-spec banner, Spec differences, Change request from the work order). Reuses B-W2b-244's Redline, DriftTable, api.
- `src/areas/products/colours/` — Products › Libraries › Colours & artwork (B-W2b-247, SCR-118, `/products/colours?view=&q=&system=&family=&sets=&open=<set>&new=colour|set`; catalogue `products-colours`, CSS prefix `fw-col-`): the colour library on the list frame (tiles, notices kept dismissed by value in localStorage, inline edit of name / system / reference / family / hex through the bulk target `products.colours`, Archive N / Restore N / Export N, New and Edit colour with its photo) and the branding sets (list frame `products.colours.2`, Archive N; the DetailModal `?open=<id>`: files, packaging rules, brand colours, styles; New branding set). `src/areas/products/_shared/Swatch.tsx` — the area's colour chip (`Swatch`, `SwatchRow`; only a plain #RRGGBB drawn), for every product screen.
- `src/areas/products/settings/` — Products › Settings › Product settings (B-W2b-239 on B-W2b-221's API, SCR-251 `/products/settings?scope=all&status=ACTIVE|ARCHIVED|ALL&type=<id>|new`; catalogue `products-settings`, CSS prefix `fw-pst-`): whose settings (this company / every company), Product types (the tree in the list frame, Archive N / Restore N, the type dialog: required fields with the parent's fixed, each default with what it inherits), Edit rules per lifecycle state (the state × rule radio table, what each rule lets through from factory-domain's `editRefusal`; a looser rule → the reason first), Consumption tolerance (general RadioCards + per material kind, what applies once saved = factory-domain `toleranceFor`), Costing defaults (read only, Finance settings their home; the cost per minute only with money.cost). Each form card its EditModeBar (⌘S) and "Changed by" from `GET /audit` (audit.read). `RECORD_PAGES.ProductTypeProfile`.
- `src/areas/products/styles/record/overview/` — the Style studio in depth (B-W2b-237, SCR-342; catalogue `products-styles-depth`, CSS prefix `fw-sdp-`): the container hook `use-style-depth.ts` (lifecycle, product type, names per language, private label, where-used, the release gate's completeness, GTIN ranges and Assign) builds `slots.tsx` parts that StyleRecordView passes to OverviewTab (identity column, side panel, inside the release check) and VariantsTab (the matrix header, what a cell shows). `src/areas/products/styles/list/depth/` (SCR-343): the list's Release column (`GET /product/release-gate`, 25 styles a call) and Set season.
- B-W2b-283 (catalogue `products-followups-w2b4`): the Overview's Markets card in `src/areas/products/styles/record/overview/markets/` (hook `use-style-markets.ts`, the depth slot `markets`, cases `w2b-283-*` on SCR-342) and the type dialog's measurement template pick in `src/areas/products/settings/template-picker/` (cases `w2b-283-*` on SCR-251). Both use `w` for their catalogue's translate: the depth's and Product settings' key tests read every `t('…')` under their folders as their own keys.
- B-W2b-413 — security and audit on screen (catalogue `admin-security-depth`, keys `session.*` `me.*` `person.*` `lengths.*` `fresh.*` `events.*` `newRole.*` `saveRole.*` `archive.*` `reads.*` `search.*`): My profile › Where I'm signed in (`areas/me/sessions/`, the `signedIn` slot of SCR-007; End one, Sign out everywhere else = DS ActionConfirm); Admin › Users › a person › Sessions & sign-ins (`admin/users/record/sessions/`, tab `sessions`, users.sessions.manage; one's own are never read there); Admin › Roles › New role (`admin/roles/new-role/`, the band's button) and Change role (`admin/roles/save-role/`: the editable matrix of a custom role → ReviewChangesModal → fresh code; Archive… / Restore in the record's band; Role.archivedAt); Admin › Security › Session lengths, Actions that ask for a fresh code, Security events (`admin/security/{sessions,step-up,events}/`, mounted by `sessions/view/SecurityDepth.tsx`; events list = listKey `admin.security`, its address `?view=&surface=&ip=&event=`); Admin › Audit › Who looked (`admin/audit/reads/`) and the IP filter, a window between two days and the session's country (`admin/audit/search/`). `admin/security/step-up/fresh.ts useFreshCode` asks the fresh code FIRST for a change known to ask one. Cases `w2b-413-*` on SCR-007, SCR-011, SCR-012, SCR-166, SCR-018. Keys in code never start with an Admin prefix (`user.`, `roles.` …: admin-screens' key test reads them as `admin` keys).
- Admin › Documents & numbering has four tabs over one page (`admin/documents/view/DocumentsTabs.tsx`, keys 1 to 4): How papers look (the
  bare address), Numbers `?view=numbers`, Mails `?view=mail`, Papers that must be there `?view=required`; what of the branding only the
  portal and our mails show is `?view=branding`, linked from the first tab.
- `src/areas/admin/documents/looks/` — how papers look (catalogue `admin-looks`, CSS `fw-lk-`, `fw-lkd-` designer, `fw-lkp-` paper;
  SCR-014-looks, SCR-014-designer, SCR-081-paper). `paper/on-screen.ts` composes and arranges a paper with factory-domain's own functions,
  `paper/view/PaperView.tsx` draws it in points of its width: never place or word anything of a paper here, change `documents/look/`
  and the PDF follows. The designer (`/admin/documents/looks/<id>`, `?invoice=` for one draft, `?other=` another version begun) keeps its rules pure in
  `designer/model.ts` (each act: a design → the next one, so Undo is the one before; its floors are the server's, `smallestSpan` / `smallestWidth`) and `designer/pull.ts` (where a pull lands);
  DesignerPage saves by itself, one save at a time. `invoice/InvoicePaperCard.tsx` is mounted on a draft invoice (the depth slot
  `paper`). A person without money.price gets a made-up invoice, always.
- B-W2b-432 — mail templates on screen (catalogue `admin-templates`, keys `tpl.*`; on B-W2b-422's `/templates/*` routes): Admin › Documents ›
  Mails (`mail-templates/`, SCR-632, `?view=mail`) opens the one-area builder `admin/documents/template-editor/`
  (`view/TemplateEditor.tsx` = DS Builder in page mode + band; SCR-633 `/admin/documents/mail/<id>` with the filled mail; ⌘S, Publish /
  Retire / Delete through the DS ActionConfirm; `RECORD_PAGES.EmailTemplate`). Admin › Languages › per partner
  contact (`admin/languages/partner/`, SCR-634; parties.view, else held with why). The send panel's parts
  (`_shared/document-send/{language,template}/`, SCR-635): a host calls `template/use-send-parts.tsx useSendParts` and passes
  `parts` to DocumentSendView (the quote does; Send waits while the language on screen is not the document's). Keys in code start with
  `tpl.` (never `docs.` / `langs.`: those folders' key tests read them as their own).
- B-W2b-288 (catalogue `compliance-followups-w2b4`, keys grouped `ppe.*`, `notSold.*`, `labCost.*`): Rules & markets › Templates in `src/areas/compliance/settings/ppe-texts/` (tab `templates`, its own step-up dialog, cases `w2b-288-templates-*` on SCR-262); Not sold there in `src/areas/compliance/status/not-sold/` (cell state NOT_SOLD, cases `w2b-288-not-sold-*` on SCR-119); the lab's price in `src/areas/compliance/tests/lab-cost/` (the Lot tests column shows only when the API sent `labCost`; the price field only with the cost grain; cases `w2b-288-lab-cost-*` on SCR-054 and SCR-054-lot). Keys in code are `'ppe.…'` so the settings key test (which reads `'held.…'`, `'problem.…'`, `'notice.…'` literals under its folder) never takes them for its own.
- `src/areas/compliance/certificates/` (SCR-050 register, SCR-051 the record with coverage and the lapse check; B-W2a-66: the
  Renewals tab `?tab=renewals&act=renew|applied|link` in `renewals/` — api, model, `use-renewals.ts` container hook, view, made-up
  fixtures — and the register's "Change waiting" column and `?view=changes`; the style compliance tab's "Changes that may need the
  notified body" + Tell Compliance (the ONE New task dialog)) and
  `src/areas/compliance/labels/` (SCR-053 list, `SCR-053-label` the PPE label builder: the preview re-rendered as you
  type with factory-domain's `renderLabel` over the values the API's preview answers; CE mark, pictogram and care
  symbols are named stand-ins). Catalogues `certificates`, `labels`.
- `src/links/public-doc/` + `app/(links)/doc/{page,[code]/page}.tsx` — the public DoC (B-W2b-166, SCR-102, catalogue `public-doc`): `/doc/<code>` (a batch's label QR or a style's address) and `/doc` (Type the code); no token, no session: `POST /public/doc/lookup` (a 429 `challenge` solved once, `pow.ts`), the declaration in the reader's language (navigator.languages first) in the PdfViewer, the PDFs' permanent `/api/public/doc/<code>/files/<id>` addresses for Download and the new tab.
- B-W2b-357 — product-safety reports on screen (catalogue `safety-reports`): the form every door shares in `src/lib/safety-reports/` (`intake.ts` = factory-domain's intakeProblems by field and the body, `dialog.ts` + `use-dialog.ts` the outside dialog, `view/IntakeFields`, `view/ReportDialog`, `view/SafetyPhotos`, the label camera); links.doc › Report a problem in `src/links/public-doc/report/` (SCR-102-report: `GET /public/safety-reports/status`, closed said with whom to write to); the portal's Report a safety incident in `src/portal/customer/returns/safety/` (the band's ⋯, held with why; SCR-187-safety); the office in `src/areas/compliance/register/accidents/` — the accident log (SCR-422, `/compliance/register/accidents?view=toTell&told=&outcome=&from=&to=`, the register's ⋯ › Accident log), the reports (SCR-421, `/compliance/register/accidents/reports?view=&source=&q=&new=1`) and a report (SCR-421-record, `…/reports/<id>?tab=report|accident|photos&do=revise|told`; `RECORD_PAGES.ProductSafetyReport`). The injury only through `POST …/injury/open` into a ProtectedValue; never in a list, a CSV or an address.
- `src/links/<task>/` — a one-off link's task page, in the Links view (`links/quote-accept`, SCR-099: the link landing
  opens it for a QUOTE_ACCEPT link with the same client; the token stays in its header; `links/pay`, SCR-199 (B-W2b-199):
  a PAYMENT link's invoice or deposit and a DEPOSIT_INFO link's deposit — the bank transfer, each field with Copy, and card
  or SEPA on the DS PaymentPanel, FAKE provider only; `src/lib/payments/online.ts` holds the shared pure parts). `src/areas/_shared/` — Office
  parts several areas share (`document-send`, SCR-037: the send dialog any document uses; the host passes its words).
- B-W2b-165 (SAL-199) proofs signed with the quote: SCR-099's Proofs section (`links/quote-accept/view/ProofsSection.tsx`: tiles, the end state's list; the accept sends `proofFileIds`), the quote record's Documents › Proofs (`areas/sales/quotes/record/proofs/`, SCR-035-proofs, mounted through `QuoteRecordView`'s `proofs` slot), both on `src/lib/proofs/ProofViewer.tsx` (the DS Modal with a picture or the PdfViewer, Previous / Next, ← →; the DS Lightbox speaks English only) and `lib/proofs/address.ts`. Catalogue `quote-proofs`.
- `src/list-frame/` — the ONE list frame of every Office list with actions over many rows (Owner rule 2026-10-29):
  `<ListFrame rows rowId columns count search tools right selection updates more keys onHelp onOpen state />` — the DS
  grid (NexusGrid in GridCard), toolbar count/search ⇄ bulk actions while rows are selected, the header select-all box
  (mixed when some), shift-click range, keys `/` j k x Enter Space ?, a footer with Show more and ONE keys icon
  (`ListKeysInfo`; never key hints above a table). Its words are `messages/<locale>/lists.json`; lab: `/design/list-frame`.
  Its toolbar also holds the list tools (B-W2a-23, `list-frame/tools/`, SCR-232): Columns ▾ (saved views — mine, shared
  with a role or everyone, a role's default; Save view as…, Update, Rename or share with Copy link, Remove; Customise
  columns… = the DS PreferencesModal with the density) and Export ▾ (this view as CSV or Excel, my recent exports, the
  export-job dialog) for every Office list page without work: the key is the page's (`/sales/orders` → `sales.orders`;
  a second frame `<page>.2`; `listKey` prop to name one, null for none; record pages have none). A view's filters are
  the list's own address terms, so a list keeps its state in its address as before. The seam is `ListToolsContext`
  (`tools/transport.ts`), mounted once by the Office shell (`areas/_shared/list-tools/ListToolsProvider.tsx`: the API,
  the address, the clipboard, the working layout in localStorage per list); `areas/_shared/list-tools/memory.ts` is the
  same in memory (the gallery). Export ▾ appears only for a list with an API export source.
  B-W2b-13 (`list-frame/w2b/`, SCR-232's `w2b-*` cases) adds the W2b frame, each part OPT-IN by one prop (a list without
  it keeps its table): `modes` { mode, onMode, board?, calendar? } (Table · Board · Calendar · Cards, a DS SegmentedControl
  beside Columns ▾; the mode is the list's OWN address term `?mode=` — `modeOfAddress` / `withMode` — so a saved view keeps
  it; board = DS BoardView over the rows (a card from the columns, `onMove` only where no review is needed, `moveHeld`,
  `heldReason`); calendar = DS CalendarGrid (rows per day) + the chosen day's rows, moved through the inline edit's save),
  `cards` { fields?, hrefOf?, sort? } (DS GridCardList below 720 px and the Cards mode; a trailing right-pinned column is
  the card's ⋯), `edit` { fields (by colId: kind date|integer|text|choice, valueOf, held), versionOf, labelOf, onSaved,
  bulk?: { noun }, held? } (cells edit in AG read-only mode and save through the list's API bulk target —
  `POST /views/bulk/apply`, version-checked — with the DS CellSaveTracker marks and SaveStatus; a pasted range is one
  write; `bulk` adds Edit N → fields → ReviewChangesModal (old → new, already so, refused, conflicts) → Done with Undo),
  `quick` { filters (me | date with RELATIVE_DAYS | flag), values, onChange } (Quick filters ▾ + chips; the words stay in
  the address, the API resolves them), `selection.exportSelected` (Export N of the selected rows through the export
  engine, `ids`), `withheld` (Columns ▾ "Hidden: …"). Columns ▾ also offers Freeze the first column and the density.
  The transport gained `bulkPreview` / `bulkApply`. First list on it: Production › Work orders (due date, priority).
  B-W2b-18: the phone card list is ON for every list (leave `cards` out for the defaults; `cards={null}` keeps a table on a
  phone); an `endless` list gets "Show more" on its cards.
  B-TH-241 (threads plan TH-4), two more opt-ins: `custom` { recordType, companyId?, partyId?, partyOf? } (`list-frame/custom/`)
  draws the record type's custom fields as columns `cf:<code>` read through the transport's `fields` seam (`GET /fields` in the
  list's scope, `POST /fields/rows/:type` for the loaded rows, 200 ids a read, only while one is in view): OPT-IN columns
  (`ColDef.context.optIn`: hidden until a layout orders them — tools/model.ts — so lists and views saved before keep theirs),
  "… (custom field)" in Customise, written by Export when shown; a field for one customer shows only on that customer's rows.
  `groups` { keyOf, groups: [{ key, name, label, summary, state?, more? }], collapsed, onToggle, total? } (`list-frame/groups/`):
  full-width group lines (header with the fold toggle, its name a door, the LIST's figures — never summed from loaded rows —,
  "Show more of …", reading / failed), the grand total pinned under the grid (sticky), a section per group on a phone.
- `src/areas/search/` — global search (B-W2a-32): All results (SCR-248, `/w/<company>/search?q=&type=`, a frame page
  with no navigation row) and the shared parts of the palette's record groups (`model.ts`: where a result opens —
  its company's Office, `recordAddress`, a supplier on the buying side —, the type/status words of `search.json`;
  `RecordTypeIcon`). The palette's record search is `shell/palette/use-record-search.ts` (the shell container asks
  `GET /search`; the view only reads `model.records`). A step that indexes a new record type adds its words
  (`type.<Type>`, `chip.<Type>`, new status codes) to `messages/*/search.json` and the type to `SEARCH_TYPES`, its icon to
  `RecordTypeIcon` and its view permission to `SEARCH_VIEW_PERMISSIONS` (B-W2b-23: 32 types; a type without a page of its own,
  `Ddt`, opens its record panels — the navigation test's PANELS_ONLY).
- `src/record-panels/standard-label/` — "Make the standard label" in one press (`StandardLabelAct`, catalogue `standard-label`), drawn on the page that stopped for it: Print and start the work, Quality check. A view gets it as `labelAct(styleId)` from its container.
- `src/record-panels/` — what stays of the old record panels (B-TH-280 removed RecordPanels, its Thread / Files / History /
  Tasks panels and its print form): the shared record modules — `api.ts` (threads, files, uploads), `store.ts`, `live.ts`
  (`useLiveChanges`), `model.ts` (file words, upload rules, live parts), `i18n.tsx` (`WithMessages`: a screen with its own
  catalogue wraps its view in it; the layouts load `shell` only), and `approvals/`, `share/`, `tasks/` (TaskNewDialog,
  FollowersControl), `files/` (files in depth: type and expiry, versions, markup) and `custom-fields/`, which the docked thread
  (`areas/_shared/record-thread`) and the record frame use. A record page is RecordFrame + `<OfficeRecordThread docked />`;
  no thread print (owr-b-21, owr-s2-25, owr-b-25: no `printThread`, no ThreadPrint; owr-b-27: no `printHref`); its custom fields are the frame's
  `fields` slot on its first tab.
- Connections (`src/areas/admin/connections/home/`, catalogue `connections-home`): `/admin/connections` in plain words: one line for each
  outside thing, "Connect your mailbox" (the password lives in the window's draft only; "New password…" for the same mailbox keeps the limit and every waiting mail, another address is said before the press to leave them behind), the mail card, `?view=not-sent|blocked`; the page
  of before is `?view=technician` (`#capture` leads there; `#mail` is the plain page; a mail domain's records: `TECHNICIAN_MAIL`). The card says whether the app looks for mails that came back (`card.returned.*`; `WhatItReads` says the limits wherever somebody may say yes: the tick at connecting, off until a person sets it, the question once when the mailbox works, ReturnedWindow). `?connect=1` opens the window that repairs it (Today, the bell). Classes `fw-cnx-…`; `refusal.<CODE>` are the words of `MAIL_REFUSALS`. `src/lib/mail-now/`: `<MailNowLine hand="link|paper|message" />` in
  every window that sends mail: from whose address, or that it is not sent and what to do (from `GET /shell/notices`, given by OfficeShell).
  Beside "sent" on a record: `<PaperMailState record />` (`src/record-panels/`), silent while it is true, else why the mail waits or did not go.
- B-W2b-397 (catalogue `mail-depth`): `src/shell/panels/mis-send/` = "Send to <party>?" (SCR-437, COL-004): the old record
  panels' email send went through `useMisSend` (`POST /threads/:type/:id/emails/check`, then the panel's own send; Send held while checking, on
  an office-only file and until the warnings are ticked). `src/areas/home/mail/{team-inbox,create-inquiry,capture}/` = Home › Mail
  to sort's parts (SCR-438): the team inbox tiles and queue (`?inbox=<id>&view=OPEN`, the list frame; take, assign, give back,
  close, reopen, snooze, wake, follow up, move, each with the mail's version), "Create an inquiry" (a link to
  `/sales/inquiries?mail=<id>`), "Copy capture address". `src/areas/admin/connections/mail-domain/capture/` = the capture
  address card in Your mail domain (SCR-439, `#capture`).
- `src/areas/quality/` (Inspections SCR-075, the record SCR-076 with its release, reversal and quality-rules dialogs, the
  evidence trail `/compliance/evidence/<batch|serial>/<subject>`) and `src/areas/compliance/` (Tests & substances SCR-054:
  lots, Cr VI results, the lot release; PPE register SCR-113): their shared parts are `areas/quality/_shared/` (record
  frame, CheckList = the DS CheckList over the gate in words, step-up hook + DS StepUpModal, live hook, `qualityCan`, the lot schema);
  catalogues `quality`, `lab`, `register`.
- `src/areas/quality/settings/` — Quality › Settings › Quality rules (B-W2b-118; SCR-260 `/quality/settings?scope=all&rule=<id>|new`, catalogue `quality-rules`): whose rules (this company / every company; a company follows every company where it keeps nothing), Separation of duties and four-eyes (radio cards, the conditions, the customers, the hold release; EditModeBar ⌘S; a looser rule = `model.ts dutiesLooseningsOf` → the confirm in words with the reason → the step-up), Result rules, Who signs always (locked and fixed rules with their why, scans per site, the separations every role keeps), Alerts and escalation (the list frame, the rule dialog, Test: send to me). `RECORD_PAGES.QualityAlertRule`. B-W2b-118 also builds the Severity, Causes and Leather grades tabs of `areas/quality/defects/` (`vocabulary.ts`, `view/VocabularyTabs.tsx`, catalogue `defects-vocab`).
- `src/areas/production/now/` — Production › Now (`/production/now`, catalogue `production-now`, CSS prefix `fw-pn-`), the first of Production's four link tabs (`areas/production/_shared/view/ProductionTabs.tsx`: Now · Board · Teams · Who had what, each at its own address): the departments, the list of the orders with why each waits and its ONE button (the server's: factory-domain `production/now/rows`), and the open order's panel with six acts. `NowPage.tsx` has ONE way to act (`act`): a key kept over a lost answer, "Do it anyway…" on a warning, then the page reads itself and the next row opens. `model.ts` `nowRights` / `actFor` decide what a person may press; what only Sales, Quality or the warehouse may do is asked of them or said, never a dead button.
- `src/areas/production/one-first/` — "Make one first" (catalogue `production-one-first`): any page that shows an order takes it with the hook `useOneFirst({ onChanged })` → `open(orderId)`, `makeRest(order)`, `stops`, `element` (draw it once).
- `src/floor/leader/day/` is the first screen of the team leader's phone (catalogue `floor-day`): one card that changes with the shift, and under it only what that moment asks, at most eight things to tap; every other basket stands behind "All baskets". `use-leader-day.tsx` holds the acts, `ShareWindow` gives through `lib/team-hand/give-many.ts`. An act kept on the phone is said as not sent; its Undo takes it out of the queue only while no send named it (`queue.takeOut`), and the bar is told when the office has it (`undoStore.settle`).
- `src/areas/production/teams/` also reads who has what now (`now-api.ts`, `now-model.ts`, catalogue `teams-now`): a person a line with "Give…" beside who has nothing, "Share out…" (the app proposes, one press gives), and one order to one team in one press or by a drop (`use-pick-team.tsx`); an order printed and split between teams opens the whole window (`use-give.ts`). Every give goes through `lib/team-hand/give-many.ts`.
- `src/areas/purchasing/buying/` — Buying as one page with tabs (catalogue `buying-now` read by `useBuyingWords()`, so its windows open from any area; CSS
  prefix `fw-bn-`): To buy = `/purchasing/requests`, Ordered = `/purchasing/orders` (`?show=`), Bad deliveries = `/purchasing/claims`, Suppliers =
  `/purchasing/suppliers`. `Doors.tsx`: an address with any other question (a filter, a saved view, `?open=`, `?list=all`) opens the long list of before.
  `order/use-order-window.tsx` = THE "Order from …" window for every page that orders (one press, server-held Undo, WhatsApp beside the app);
  A thing nobody sold us yet goes through `openNew(wanted)`: the supplier is picked and the window opens with the thing in it.
  Each thing is ticked once and opens with one line (`model.ts usualTicks`, `linesOf`): what the app counted, else what somebody asked for with the number the orders still miss.
  `ask/use-ask-person.tsx` = "Tell the buyer…", "Ask Sales…" (a task for a colleague who may); `always/use-always.tsx` = "You want 20 always".
- `src/areas/warehouse/stock-now/` — Stock as one page with tabs (catalogue `stock-now` read by `useStockWords()`, layout of `buying-now.css` + `fw-sn-`):
  Now = `/warehouse/stock` (`?show=&find=`, `?item=&colour=&at=<site>` the material beside the list; `?item=` alone opens the row that misses it, with `&buy=1` the order window too. What is
  missing says its `cover` (`_shared/buying/cover.ts`: here and waiting for its check, on its way, on an order that did not go yet, still to buy; the same answer on To buy,
  Today and in the order window); a button to buy or to ask stands only for the rest, `now/model.ts stillToAsk`, else the order somebody wrote opens), Deliveries = `/warehouse/receipts` (`?show=`,
  `?came=<purchase order>` opens "It came…"), Counts = `/warehouse/counts`, History = `/warehouse/moves` (`?thing=&of=&at=` one material). `Doors.tsx`: any
  other question in the address opens the long list of before (`_shared/stay-long.ts` keeps it when its last filter goes). Windows for every page that
  shows a material: `now/use-give.tsx`, `use-move.tsx`, `use-count.tsx`, `use-act-back.tsx`, `deliveries/use-came.tsx` (= "It came…"),
  `purchasing/buying/order/use-buy-material.tsx` (= "Buy…", or asking who may). `deliveries/numbers.ts` = exact quantities in the browser.
  The heading of a tabbed page (Stock, Buying) is the name of the whole: `_shared/tabs-head/TabsHead.tsx`, drawn by the tab row in the shell's band.
- `src/areas/quality/check/` — Quality › Quality check (`/quality/check?tab=notGood|released&open=<basket>`, catalogue `quality-check`, CSS prefix `fw-qc-`): Waiting (the list + the pane of the baskets chosen), Not good, Released; one press for one or many with one code (`model.ts` holds what is sent: only what was ticked, a basket added later clears the ticks), the released ones in the shared Undo toast, "Not good: send back…" = a move BACK with one word. The phone's twin is `src/floor/basket/check/` (tiles whose points stand on a sheet before the tick, "Passed and release" + PIN, what a checked basket waits for, "Released today"). Both say before the check what its release would wait for and who adds it (the office: the button to add it, for whoever may); the press then says "Passed", and the PIN window that it is not released yet. A label nobody can print: whoever may release says why it goes without one, on the page (`view/WithoutLabel`, the phone's `LabelSheet`; said once for an order, kept for its next pieces of that visit). Every other check (incoming, in-line, plans, New inspection, Take back…) stays on `/quality/inspections`.
- `src/areas/quality/complaints/` — Quality › Problems › Complaints (B-W2a-65; SCR-113-complaints list, SCR-113-complaint the record; catalogue `complaints`): `?view=new|safety|dueSoon|open|answeredMonth|closed|all` (the tiles = named filters), `?category=` `?severity=` `?mine=1` `?q=`, `?new=1` Log complaint (a scanned serial fills customer, garment, order, shipment through `POST /quality/complaints/preview`; photos after logging through the generic files routes), `?open=<id>` the triage DetailModal (J / K over the NEW queue; Safety asks `ComplaintSafetyConfirm`, which names who is told from `/quality/complaints/people`); the danger safety banner (one at a time, never timed out; Acknowledge = the owner's `quality.complaints.acknowledge`); the record `?tab=complaint|linked|activity` (`?do=ncr|register` from the list's verbs; NCR via POST /quality/ncr from Complaint, repair via POST /sales/repairs {complaintId}); held steps are the API's `held/<CODE>` in words (`held.<CODE>`).
- `src/areas/quality/reports/` — Quality › Reports › Quality reports (B-W2b-138; SCR-147 `/quality/reports?from=&to=&compare=0&by=line|operation|supplier|style&line=`, SCR-147-print `/quality/reports/print` (design tab:qr-pdf, the browser saves the PDF); catalogue `quality-reports`; CSS prefix `fw-qr-`): `api.ts` (the four reads), `model.ts` (pure: address, where each number leads — a list's page only once built (OFFICE_PAGES) and in the role, else the tile says why —, words, chart rows, CSV rows), `ReportsPage.tsx` (each panel reads and fails on its own; live re-read debounced), `view/{ReportsView,Panels,ArrangeDialog}.tsx` (Arrange = the DS PreferencesModal over the panels with the widths in its side slot, saved per person on this device). Groups only: a group too small to hide one person shows no figure (`tooFew`), in words; no person anywhere (ANA-075).
- B-W2a-40 (every day at Home): `src/areas/home/notifications/` (SCR-005, `/home/notifications?tab=&state=`, catalogue
  `home-notifications`; the shell's bell is `shell/office/use-bell.ts`: ONE `GET /notifications/counts` when the shell
  mounts, then live `notification.created`, a reconnect, or the window event `factory:notifications-changed` that any
  screen sends after it marks notifications read, done or snoozed) and `shell/office/bell/` (the small list it opens, read when it opens; "All
  read" has its Undo: the press answers its moment, `undoTabRead` sends it back), `src/areas/home/tasks/` (SCR-233, `/home/tasks?tile=
  &scope=&q=&open=&new=1`, catalogue `home-tasks`), the docked thread's Add task, Follow / Followers
  (`record-panels/tasks/` = every task and follower call and its zod, `tasks/view/TaskNewDialog.tsx` = the ONE New task dialog,
  `tasks/view/FollowersControl.tsx`),
  and Today with `include=TASKS,MENTIONS,ALERTS` (six tiles, my tasks and mentions with Done / Snooze, Coming up). "Snooze
  until" is ONE dialog (`areas/home/today/view/SnoozeDialog.tsx` over `today/snooze.ts`: the site's times).
- Today's "Shipped, not invoiced" (`areas/home/today/to-invoice/`, catalogue `home-to-invoice`): rows of `GET /invoicing/to-invoice` inside `orders-now`, only for who may issue and sees prices; a row opens the invoices desk on its goods and is gone once they are invoiced.
- B-W2b-388 (My work and reminders; catalogue `home-mywork`): Today's sections `areas/home/today/{waiting-on,following,my-views}/` (SCR-540 … 542; each a self-loading container mounted in TodayView's section list only where the page has its container) — Waiting on others (`GET /home/waiting-on-others`, Nudge), Changed since you looked (`GET /home/following`, Seen = done, Unfollow / Unpin), My saved views (`GET /notifications/following/views`; a view is pinned from Columns ▾ › Pin to Today: `ListToolsTransport.pins`); Today's REMINDER rows (Done / Snooze through the reminder) and Coming up's "Remind me the day before" (`onRemindDayBefore`). `shell/panels/remind-me/` (SCR-543): the Remind me dialog the docked thread's Head and each message's `MessageRemindMe` open (window event `factory:remind-me`; the thread's `use-thread-reminder`), `api.ts` = every reminder call. `areas/home/tasks/reminders/` (SCR-544, the list frame under the tasks) and `tasks/board/modes.ts` (SCR-545: `?mode=board|calendar` on My tasks). `areas/home/notifications/{preferences,push}/` (SCR-546, SCR-547): Preferences opens the matrix, band ⋯ Push on this device / Daily digest. The only service worker: `src/sw/push.ts` served at `/push-sw.js` (`src/app/push-sw.js/route.ts`); it caches nothing. SCR-548: Today with reminders.
- B-W2a-79 Home › Insights › Reports (`src/areas/home/reports/`, catalogue `home-reports`): SCR-104 the library `/home/reports?q=&area=&outside=1` (the shared list frame; reports outside the role hidden until asked; "last opened by me" in localStorage), SCR-104-report `/home/reports/<key>?tab=results|schedule|about&<filters>&group=` (filters + Group by, "What you see" banner, rows → records, Export ▾ CSV of the rows the API sent / PDF = the print tab), SCR-104-print `…/print`. My numbers on Today: `areas/home/today/numbers/` (GET /home/numbers; the flow strip's lens picks the numbers; ⓘ = "How this number is made"). A report's words: `report.<area>.<name>.{title,question,definition,sources,col.*,filter.*,choice.*}`, codes `code.<CODE>`, numbers `number.<key>.*` (the API's registry test reads them).
- B-W2a-78 (alerts and the exception rules): `src/areas/home/alerts/` Home › Insights › Alerts (SCR-234, `/home/alerts?tile=
  &severity=&kind=&q=&open=<alert>&rule=<id>|new`, `#rules`; catalogue `home-alerts`: an alert is said from its phrase `w.<key>` =
  factory-domain ALERT_TEMPLATES, held equal by a test): tiles, the open alerts (list frame, Acknowledge N), the alert's
  DetailModal (D acknowledge, Assign through `GET /alerts/:id/assignees`, Snooze = today's SnoozeDialog ≤ 30 days, Resolve with a
  note), the Rules; `RECORD_PAGES.Alert`. `src/areas/admin/automation/` Admin › Platform › Approvals, automation & AI (SCR-167
  W2a part, `?view=timers`, keys 1–5; the other four lists held with their wave; catalogue `admin-automation`). Both keep rules
  through `src/areas/_shared/rules/` (catalogue `rules`): `use-rules.ts` (THE hook: list, switch, number, the dialog's choices
  / dry run / timers / save), `view/RuleSentence.tsx` (the NEW part: a rule as one sentence with its parts as fields; its words
  equal factory-domain `ruleSentence`, held by a test), `view/RuleDialog.tsx`, `view/RulesList.tsx`, `demo.ts` (made-up rules).
- B-W2b-05 shell foundations: `src/shell/scope/` (`useOfficeScope()` = the top bar's company and site: `siteId` for the
  API, `allSites` → `siteColumn(...)` + `<ScopeSiteChip model={scope} />` "Site from the top bar"; the sites are
  `me.sites`, the person's reach; a switch re-reads the pages that put `scope.siteId` in their reads; `start/` = My
  profile's "Where I work" and the person menu's "Start with this page" (`shell/office/use-own-menu.ts`), kept with the person:
  `session.startPage`; the scope cookie's older choice counts only while the person has none), `src/shell/live/` (ONE live connection per tab:
  `useLiveBus` / `useLiveChanges`; never `new EventSource` in a screen), NO office print view and no Print in any band
  (owr-b-21, the Owner 2026-11-30; owr-b-27: `src/shell/print/` went, and the thread head takes no print address),
  window pages = `WINDOW_PAGES` in shell/nav/office-nav.ts (window frame, their row opens a new tab), the phone's tabs
  per person (`shell/office/phone-bar.ts`).
- `src/lib/records/record-links.ts` — where a record opens: its own page once built (`RECORD_PAGES`, one line per record
  page; list pages in `LIST_PAGES`), else the record panel route `/w/<company>/records/<type>/<id>` (SCR-006 panels).
  Home › Today (`src/areas/home/today/`, SCR-029) and its lists open records through it.
- `src/areas/sales/inquiries/` — Sales › Inquiries (B-W2b-322 on B-W2b-295's API; SCR-105 `/sales/inquiries?tile=&source=&party=|prospect=1&q=&open=<id>&tab=request|files|quote|activity&new=1&mail=<inbound mail id>`,
  SCR-105-full `/sales/inquiries/<id>?tab=` the full page in a new tab; catalogue `sales-inquiries`, CSS prefix `fw-inq-`): the tiles = the API's
  saved filters (a tile's chip in the filter row; "—" when not counted), the notices (one at a time, dismissed by value), the list frame
  (Assign to… / Decline N over the open rows of a selection: the API's all-or-none bulk routes), the inquiry in a DetailModal (`?open=`, J / K,
  after a decision the next one opens) and its full page on ONE container (`use-inquiry.tsx`: Request with the EditModeBar — the lines on the DS
  SizeGridEditor, a prospect matched once —, Files & specs with the brand's tech pack in force and the record panels' files, Quote, Activity =
  the record panels; Make quote, Assign, Ask for more information, Decline with an optional message through the thread, Mark as lost), New
  request (`c`, `?new=1`) and "Make incoming request" from a mail (`?mail=`: Mail to sort can link there) — B-TH-221: ONE window
  (`view/NewRequestDialog.tsx`, container `use-new-request.ts`, rules `new-request.ts`, catalogue `sales-incoming-new`, SCR-105-new)
  over the portal's compose (`lib/request-compose`, `slots.plain`, the office's voice) with the customer picked among GET
  /sales/inquiries/customers (only the customers this person may make a request for) OR a prospect with its lawful basis. Row verbs are held before the click with
  factory-domain's own refusals (model.ts). `RECORD_PAGES.Inquiry` opens the full page; search type `Inquiry`.
- `src/areas/sales/quotes/record/configurator/` — the configurator on a quote or order line (B-W2b-340 on its own API, modules/sales/configurator;
  SCR-425; catalogue `sales-configurator`, CSS prefix `fw-cfg-`): ONE container `use-configurator.ts` (reads, the person's draft, every change
  checked by POST …/configurator/check debounced — the price, margin and surcharges are the API's (B-W2b-330's waterfall), never computed
  here —, Save = PUT …/options at the document's version, artwork announce → PUT → complete), `model.ts` (pure: picks, the body, why Save
  waits, surcharge words = products/options `surchargeText`), ONE view `view/ConfiguratorView.tsx` (QUOTE, ORDER, BENCH). The quote line
  drawer's section `options` (order 20, `QuoteLineOptions`, one entry in lines-depth/drawer-sections.tsx); the order's Lines: an "Options"
  button per colour line (`orders/record/configurator/OrderLineOptions.tsx`, a Modal, through OrderRecordModel `lineOptions`); Products ›
  Options & rules: "Test a combination" (`products/options/upkeep/`, SCR-426, through OptionsViewModel `bench`).
- B-W2b-374 options follow-ups (catalogue `options-followups`, words `src/lib/options-followups/words.tsx`): SCR-432 what a value takes (`areas/products/options/takes/`, the group record's `takes` slot), SCR-433 a typed line's Options (`areas/sales/_shared/options-entry/NewLineOptions`, LinesEditor's `newLineOptions` slot on New order and Amend), the order line's artwork Show / Take out of the portal (`_shared/options-entry/PortalShare` in the configurator), SCR-434 the portal's Options and artwork (`portal/customer/orders/options/`, OrderRecordViewModel's `options` slot); the paste's Options column; the quote link page's `optionsText`.
- `src/areas/sales/service/` — Sales › After-sales › Warranty & service (B-W2b-353 on B-W2b-345's API; SCR-217
  `/sales/service?view=&kind=&cover=&serial=&q=&new=1`, SCR-413 the case `/sales/service/<id>?tab=case|warranty|linked|actions|activity&do=`;
  catalogue `sales-service`, CSS prefix `fw-svc-`): tiles = the API's `view` (a tile's chip in the filter row; "—" when not counted), the
  notices from the rows read (no delivery day, a cover to decide, no customer; dismissed by value), the list frame (colIds = the export
  source's columns; Copy N numbers + Export N), New case (`c`: the serial scanned by the camera — `camera.ts`, the Office's own ZXing lines —
  or typed, the preview read while typing, the customer the garment left for offered, never set). The case: the band's ONE primary per status
  (`primaryOf`: open, decide a warranty claim's cover, resolve, resume, close), Case = EditModeBar, Warranty check = the check said in our
  words from its states and dates (`warrantyLines`, never the API's English) + Decide, Linked records (the garment's chain + links; Link… by
  number through the order/return/repair lists or the global search), Actions (repair, return, remake, credit: ONE command each), Activity =
  the record panels + the status mails. `RECORD_PAGES.ServiceCase` opens the case; search type `ServiceCase`.
- `src/areas/sales/orders/` — Sales › Orders (SCR-038 list + board by state, SCR-039 the order studio): `api.ts` (every
  call: orders, the deposit's page and payment, an invoice's SDI state and send, the settlement, the order's work
  orders), `model.ts` (saved rows ⇄ address = the API's own filters `?late=true` `?deposit=OPEN` `?status=` `?rows=all`,
  `?view=board`; lanes, next step held with its reason, the deposit's five steps, words for API codes), `hooks.ts` (live,
  thread dock, step-up asked first when the session has none fresh), `list/` (list frame; Export N), `record/` (tabs
  `?tab=lines|dates|production|shipments|money|documents|activity`, dialogs), `_demo/fixtures.ts` (made-up data).
  "Make work orders" opens `/production/work-orders?new=1&order=<number>` (the dialog picks that order).
  B-W2a-50 (the order every day): `daily-model.ts` (pure: the daily verbs held in words, close/reopen lines, the
  amendment draft `DraftLine` and what it sends, the API's refusals by PLACE in words (`issueWords`), the cancel's impact
  in words, schedule, before → after); `record/view/LinesEditor.tsx` = ONE lines editor for "Amend order" (Lines tab in
  amend mode) and the typed New order; `record/view/DailyDialogs.tsx` (Review amendment, Close / Reopen lines, Cancel
  with the impact and the typed number, Copy as new quote, Before → after — composed: the DS ReviewChangesModal,
  ActionConfirm, ConfirmPhraseField and EditModeBar speak English only); `record/changes/` (SCR-107, `?tab=changes`);
  `new/` the typed New order `/sales/orders/new?company=&party=&contact=&ref=` (no draft row: the page holds the lines,
  session storage keeps them over a reload; Confirm = POST /sales/orders/manual); the list's New order dialog (`c`,
  `?new=1`) and "Board in a new tab" (the board re-reads its lanes on live changes).
  B-TH-225 / B-TH-226 (threads plan TH-1a, pictures 23 + 24; catalogue `orders-sheet`): the list is THE SHEET — `list/sheet/model.ts`
  (pure: each cell's door — Number → order, Customer → customer, Pieces / Promised → `?tab=lines`, Deposit → its TD02, Shipped →
  one DDT's shipment documents or the order's Shipments tab, Invoiced → one invoice or `?tab=money`, From quote → the quote; a
  door the reader may not open = words + the reason; Brand words; Invoiced word vs amount by grain; the switcher's face and
  lines; Export ▾'s words), `list/sheet/parts.tsx` (DoorCell, FunnelButton for Brand / Status / Company, PeekLink + PeekCard,
  PictureThumb + PictureViewer on the small preview `GET /sales/orders/:id/picture`, SheetChips, CustomerSwitcher = DS
  DetailPopover + AsyncListboxPanel over `GET /sales/orders/customers`). Address: `?party=` `?brand=<party>|own` `?company=`
  (every read, the tiles and the export follow). Wide columns (Ordered, Margin %, Priority, Season, From quote) from 1800 px.
  Keys `o` / ⌘↵ / Space live in the footer icon. Export N = the frame's `selection.exportSelected` (the export job with ids).
  List frame opt-ins added here: `exportAbout`, `onRowClick`, `ColDef.context.exportWith` (a cell's second fact in the file).
  B-TH-243 / B-TH-244 (threads plan TH-4): ONE Views ▾ — the rows views are the frame's `builtInViews` on top of the saved ones
  (no Rows ▾ on the list; the board keeps it), Save view as starts from "<customer> — tracking" (`viewName`), someone else's view
  changed reads "Changed · Save as your own". The overall view: `?group=party` (All customers grouped by customer; never on a
  customer's sheet) reads `GET /sales/orders/summary?group=party` and each open group's own pages (`list/sheet/overall.ts`: every
  figure of a header and of the pinned grand total is the server's and a door — `model.ts doorAddress` turns the API's filter into
  the page's address; the terms beside the rows view are `extraFromAddress`, each a chip); the built-in "Shipped, not invoiced" =
  the API's `shippedNotInvoiced=true` (factory-domain `shippedNotInvoiced`); the later columns (Open pcs, Progress — read with
  `progress=true` only while shown: the frame's `onShownColumns` —, Paid, Balance, Site, Order note, At risk, Customer's mark) are
  opt-in columns; "Invoice shipped goods for N" (invoices.manage) reads `GET /invoicing/from-ddts/candidates` and opens Finance's
  From-DDTs dialog per draft (`/finance/invoices?new=1&ddts=…&party=…`). The sheet passes `custom` (ORDER, its customer).
- `src/areas/finance/` — Finance (area order 10, Italian "Amministrazione"; SCR-080 … SCR-083): `_shared/` (api.ts every call + zod,
  model.ts the pure rules — saved views ⇄ address = the API's own `?status=` `?docType=`, journey, next step held with its
  reason, the checks in words with where to fix, payment state, placement oldest first, CSV, problems —, hooks.ts live,
  step-up asked first, thread dock; parts.tsx the named stand-ins JourneyStrip, Bridge, DialogFrame and the DS CheckList;
  placement.tsx = MatchPanel), `invoices/list` (Shipped, not invoiced + All invoices: two list frames), `invoices/record`
  (`?tab=lines|money|sdi|documents|activity`; issue = P1 confirm then send; fix and resend; credit note), `payments/list`
  (Record a payment: two steps; `?new=1&invoice=<id>`), `payments/record` (`?tab=allocation|bank`), `settings`,
  `_demo/fixtures.ts` (made-up data). `RECORD_PAGES.Invoice|Payment` and `LIST_PAGES['/invoicing/invoices'|'/payments']`.
  B-W2a-51: `finance/accounting/` Close › Accounting export (SCR-156 `/finance/accounting`: the Exports list; the wizard
  `?new=1` / `?month=&step=period|checks|contents|intrastat|review|export`; `?lock=` the lock dialog; `files/` the Export
  files tab SCR-156-files `/finance/accounting/files?export=|exports=`, `RECORD_PAGES.AccountingExport`) and
  `finance/reports/` Reports › Finance reports (SCR-239 `/finance/reports?asOf=&site=&category=&q=&group=`: the stock
  valuation, "How this lot is valued" in the value cell; `print/` SCR-239-print); catalogues `finance-accounting`,
  `finance-reports`. Words of the accountant's open questions ("to confirm with the accountant") are said on screen.
  B-W2b-426 (the accountant's bridge, catalogue `finance-accounting-depth` read through `checks/words.ts useAccountingWords`: the
  export's catalogue first, then the bridge's — their keys never meet; SCR-480 … SCR-482): `accounting/mapping/` Account mapping
  (`/finance/accounting/mapping?kind=&view=all|unmapped|upcoming|other&q=&open=KIND/KEY|<row id>`, the export's ⋯; a key's
  dialog, Map N keys, Export N / the whole mapping as CSV, the journals switch behind a fresh code; `RECORD_PAGES.AccountMapping`
  and `.AccountingSettings`), `accounting/hard-lock/` "Close <month> for good?" (the lock panel's Hard opens it in step 5 and in
  ⋯ Lock a period; the typed phrase, the month's problems, the fresh code last), `accounting/checks/` the nightly integrity checks
  on 2 · Checks (`use-integrity.ts`), the bridge's fix links and the journals' line on 3 · Contents. The cost of goods sold and the
  VAT registers are offered in 3 · Contents (not ticked by default; the VAT registers need both grains).
  B-W2b-417 (invoices in depth, catalogue `finance-invoices-depth`; SCR-440 … SCR-449): each part a container + `view/`, slotted
  through a `depth` prop — `invoices/test-mode/` (the test-mode banner on every invoice page; `depth.ts` the step's refusal words,
  `view/DepthStepUp.tsx`), `invoices/monthly-run/` (the ⋯ Monthly invoice run: pick → preview with each draft's CheckList → the
  month typed → step-up → issued and sent), `invoices/stamp-duty/` (the ⋯ Stamp duty this quarter; "stamp duty decided" in Before
  you issue), `invoices/debit-note/` (New ▾; the TD05 dialog, also from the record's ⋯; the credit note's VAT time limit),
  `invoices/balance/` (Balance before shipping on Deposits & payments), `payables/self-invoices/` (the TD17/18/19 section),
  `settings/{tax,sdi-test,terms-skip,deposit-cancel}/` (tax set-up with the accountant's switches and codes; test mode, Leave test
  mode? and Swap intermediary; skipped months in the terms dialog; refund on cancellation).
- `src/areas/_shared/vat-check/` (catalogue `vat-check`) — an order that says VAT 0 while nothing proves the customer's number: why, and both ways on (ask VIES; invoice the deposit with the VAT of today). A view puts `VatCheckSlot` (the order's Money tab), its page wraps it in `VatCheckProvider`; the list of what is to do draws `VatCheck` with its own row.
- `src/areas/finance/money/` — Money, three lists with one top (`top/`): Came in (`/finance/payments`), Bank (`/finance/bank`), We must pay
  (`/finance/payables`; the old list opens with any of its terms or `?show=all`). `came-in/` is THE window for money that came in, opened from the
  desk, an invoice and the list; `to-pay/` the list with its foot. Catalogue `finance-money`.
- `src/areas/finance/prices/` — Prices, three lists with one top (`top/`): Do we agree? (`/finance/prices-by-customer`, `agree/`: every order line,
  their price beside ours; the sheet order by order is `?view=orders`), Agreed prices (`/finance/agreed-prices`), Price lists (`/sales/price-lists`).
  The agreed grid is shared with the portal: `lib/agreed-grid/model.ts` `countsOf` says which price counts while something waits, `wayBackOf` how an
  office act comes back. Catalogue `finance-prices`.
- `src/areas/finance/costs/` — Costs & margins, three lists with one top (`top/`): By order (`/finance/margins`, `by-order/`; `?view=table` the big
  table), By customer or product (`?by=group`), Plan against real (`/finance/costing`). The container is `margins/MarginsPage.tsx`. A cost that is not
  known is said, never a guess. Catalogue `finance-costs`.
- `src/areas/finance/settings/` (SCR-083): the topics on the left with what is true about each (`topics/model.ts topicRows`), the picked one on the right (`?topic=`); each panel is its own container (`reminders/`, `differences/`, `terms/`, `tax/`, …) or a card of the view. Reminders: the ready steps are a proposal until saved or switched on; Switch on is the Owner's, everybody else reads whom to ask. Catalogue `finance-setup`.
- `src/areas/production/` — Production (SCR-069 … SCR-073): `work-orders/` the list (list frame; Export N, Release N) and
  New work order (`?new=1`); F-PR-03 `work-orders/list/model.ts`: sorted by risk (`?sort=risk|due|newest`, always written; the export
  is given `sort=risk` when the address names none), `?waitingOn=` `?risk=` `?blockedBy=` (quick filter `choice` kind) `?party=`
  `?group=party` (groups of the loaded rows, each header the server's counts for that customer); F-PR-05a the record's band facts
  (`record/view/BandFacts.tsx`: customer, SO + PO, % done, health and waiting on as tags — ONE status pill), Report finished as the
  primary while released garments wait (`record/overview/model.ts reportFirst`; the Bundles card's button then hides), ⋯ Preview as
  <customer> (partners.preview), the Overview's `record/gates/` (GET /planning/milestones?orderId=, planning.view), ONE progress
  table (`record/overview/view/ProgressTable.tsx`, the layer switch went) and `record/health/` (GET/PUT/DELETE
  /production/brand-orders/:orderId/health, Raise to At risk; the note office-only), `work-orders/record/` the work order studio (`?tab=overview|materials|cutting|
  operations|quality|labour`, `?at=<seq>`; F-PR-06: `cutting` = Cutting & bundles in `cutting/` — ONE cut-and-bundled table
  (`cutting/model.ts`), the Cut record merged in (recuts + Mark cut, the cut orders of this work order, yield per lot: `use-cut-parts.ts`,
  `view/CutParts.tsx`; `/production/cutting/<id>` redirects, `cutting/record/redirect.ts`), the bundles `bundles/view/BundlesSection`; an
  old `?tab=bundles` opens it; Operations & WIP ONE table in `progress/` (rows open to sizes); Quality the one scrap home, Share with the
  customer held on a mixed work order (`record/quality/model.ts`); Labour & cost one Scrap value line), `wip/` Floor now
  (`/production/floor`); `_shared/` api, rules (`model.ts`), hooks, made-up fixtures. Totals per work order, operation
  and line only: no person's output and no station anywhere (Statuto art. 4, Owner F2); worker names only inside one record.
  `cutting/` (B-W2a-60) Production › Cutting room › Cutting (SCR-238 `/production/cutting?view=&q=&new=1&alloc=<work order>`: tiles, one cut per work order (W2a: leather by hide), New cut order → Allocate hides = the Find hides dialog over `/inventory/reservations`; F-PR-06: a leather cut opens its work order's Cutting & bundles tab, the old Cut record address `/production/cutting/<work order>` redirects there; catalogue `cutting`) and `scrap/` Floor control › Scrap & rework (SCR-140 `/production/scrap?view=&period=&kind=&by=&group=&q=&open=&replace=`: tiles, the pareto (a bar filters), rows, the DetailModal with A / R, Replace scrapped quantity; `view=overLimit`: the reports over the site's limit, answered yes or no in the DetailModal with `production.scrap.overLimit`; catalogue `scrap`).
  `wip/` W2b (B-W2b-66): `use-floor-boards.ts` (hour by hour, the heat map, stuck bundles, tiles, per site of the top bar's scope; scans re-read at most every 10 s), `api.ts`, `model.ts`, `view/HourlyPanel` (PerformanceGraph per line, "Why was 10:00–11:00 short?" = DS DetailPopover), `view/TargetsDialog` (Set targets, one PUT per day), `view/HeatPanel` (DS Heatmap; a cell's bundles in a Modal), `view/StuckPanel` (list frame); `t` / Open line TV opens `display/` = SCR-173-preview `/production/floor/display?line=` (a WINDOW page). The board itself is `src/lib/line-board/` (schema, rules, `use-line-board.ts`, `view/LineBoardView` on the display tier, catalogue `line-board`): the Floor's `floor/display/` (SCR-173, `/floor/display`, GET /production/boards/display with the device cookie; FloorApp's gate sends a device whose `rules.landing` is LINE_BOARD there, no sign-in) and the Office's preview draw the same view, as the views may share only through `src/lib`.
  B-W2b-130 (the cutting room board and yield; catalogue `production-cutboard`): `wip/cutting/` = Floor now's Cutting room (fn-cutting, last section; `use-cutting-room.ts` GET /production/cutboard per site of the scope, production.cutting.view only; live cut_order.* / cut_ticket.* / lay.* / cut_consumption.* / production.cut_logged at most every 5 s; a number opens the cut order's record, a work order its Cutting tab); `reports/yield/` = Production reports' Cutting and yield (prr-yield, `?yield=7|30|90` days ending on the report's day, read once the daily answer names the day); `work-orders/record/leather/` = Materials › Leather (the shade lots and the one shade lot rule, every state); `work-orders/cutting/{api.ts,view/HidePhoto.tsx}` = the cut log read with photoFileId / measuredThicknessMm and the entry's hide photo (GET /files/:id/preview, skipped without files.read). Never a cutter in any of them.
  `dispatch/` (B-W2b-56) Production › Dispatch (SCR-138 `/production/dispatch?site=&line=&date=`; catalogue `dispatch`, plus `board-kit`): ONE read `GET /production/dispatch/board`, a card per line (LoadBar + the design's words, its stations with who works there, Assign, Reassign, Print: the DS lane head holds text only), the DS PlanningBoard `layout="columns"` (stations = lanes, Not assigned = the tray, one bucket; the columns wrap by app CSS). A moved card keeps its board id through `aliases` (model `boardIdsOf`) so the DS's Undo finds it; the API's `undo` bodies are kept in step with the DS history and posted back as they came; a dialog's move has its Undo in the notice. A warned person or move asks the reason on 409 `refusal/OVERRIDE_REASON_NEEDED` and sends again. Words from codes and figures, never the API's `words`. `print/` = SCR-138-print `/production/dispatch/print?line=&line=&station=&date=` (a new tab; no line named: every line of the site, the band's Print). Names only beside a station or a card, as the board brings them; no figure by person.
  `reports/` (B-W2a-38) Production › Reports › Production reports (SCR-240 `/production/reports?site=&date=`: band with ⋯ Email me / Print, Daily production tiles + PerformanceGraph bars per lane + a SummaryTable per lane by style and size; `view/SubscribeDialog` = pop:prr-subscribe; `print/` = SCR-240-print `/production/reports/print` in a new tab; catalogue `production-reports`, also Floor now's `wip/view/LinesPanel` (fn-lines: a card per line sets `?line=`, [ / ] step)). Never a person: per line, work centre, style, size; per station only signed in / machine down (F2).
  `labour/` (B-W2b-57) Production › Floor control › Labour & corrections (SCR-139, SCR-143 as one inbox, `/production/labour?kind=&line=&q=&open=<KIND>:<id>&state=&from=&to=&editKind=&editFrom=&editTo=`; catalogue `production-labour`): the legal band first (`legalRowOf`: the site's recorded basis + the API's own reading of the gate, `GET /people/privacy/what-you-see`; the page never reads a gate itself), the tiles = the API's `kind`, ONE queue (corrections, disputes, off-standard blocks, ready line days; a kind's decision goes to its own route), Line days (close, reopen with a reason), Changes to labour records, the Daily sheet (`POST /production/labour/sheets`; its figures live in the dialog's state alone). No person in a list, filter, group or total: a name only inside one record, where the API served it behind the legal gate; the scans' correction read names people with no gate, so its schema does not read them.
  `bundles/` (B-W2b-59) Production › Cutting room › Bundles (SCR-259 `/production/bundles?stuck=true|place=LINE|status=VOID|view=all&q=&check=&checkLine=&checkOp=`: the views ARE the API's filters, Floor now links `?stuck=true` and `?place=LINE`; tiles, the scan-pattern checks with the bundles behind a count, review, "Show who" = one finding, production.bundles.who, the names held by the dialog alone; the record SCR-259-record `/production/bundles/<id>?tab=progress|scans|quality|ticket`, Void bundle, Reprint; `ticket/` the ticket PDF tab; catalogue `production-bundles`). `work-orders/every-shift/` (B-W2b-59; catalogue `production-every-shift`): Release N = the review over `POST /views/bulk/preview` with listKey `production.work-orders.release` and each row's blockers, the rush flag (`?rush=true`, Edit N, the record's facts), Split work order (`use-split.ts`, a DRAFT), Documents (`?tab=documents`), Minutes on Labour & cost, `traveller/` the traveller's tab (`/production/work-orders/<id>/traveller`, `/production/work-orders/travellers?ids=`: a plain link cannot send the company header, so a page reads the PDF).
- `src/areas/warehouse/box-labels/` — Shipping › Box labels (2026-12-22; `/warehouse/box-labels`, read with shipping.settings.view, changed
  with shipping.packaging.manage; catalogue `warehouse-box-labels`): the live box label (`view/LabelPicture.tsx`, in the printer's own units and
  order: `apps/factory-api` platform/print/layouts/shipping-marks-layout.ts — change both together) beside what is on it. The words and rules are
  factory-domain's (`shipping/cartons/marks.ts`, `shipping/packaging/rules.ts`). The rows typed on each shipment are filled on the shipment's
  record, Lines & cartons › Box label (`areas/warehouse/shipments/box-label/`, catalogue `shipment-box-label`).
- `src/areas/people/shifts/` — People › Main › Shifts (B-W2b-60; SCR-263 `/people/shifts?span=month&from=&to=&line=&team=&open=<request>&overtime=1`, SCR-263-print `/people/shifts/print`; catalogue `shifts`; CSS prefix `fw-rs-`, `fw-sh-` is Shipments'): `api.ts` (every call, zod: the API's English `words` dropped; warnings are said from rule + figures, `warningWords`), `model.ts` (pure: address, range, sheet rows site › line › team › person + a foot row per line, what a key / the fill handle / Set shift writes with the reason a cell is left out, undo only while a cell holds what our edit wrote, overtime verbs held in words), `use-roster.ts` (THE write path: every edit is planned cells, sent in order with each cell's version at its turn, marks, undo stacks; a quiet read after a save brings a neighbour's warning and the foot rows), `use-overtime.ts`, `use-dialogs.ts`, `view/RosterSheet.tsx` (DS GridSheet + NexusGrid in read-only edit: edits arrive through `cellEditRequest`, gathered per tick into one write; keys in the footer's one icon), `view/ShiftCell.tsx` (the area part), `view/ShiftDialogs.tsx`, `print/` (a page per line for the notice board: a shift or the day off, never an absence, overtime or warning). A phone shows one day, a card per person.
- `src/areas/people/piecerates/` — People › Skills & pay › Piece rates (B-W2b-62; SCR-158 `/people/piecerates?tile=&rates=all&q=&open=<version>&period=&resolve=&entry=&ledgerPeriod=&ledgerLine=&ledgerKind=&held=all`; the legal switch first; the sections about people exist only once the site's switch has been on), `sheet/` (SCR-158-rate-sheet, a print tab), `statement/` (SCR-158-statement, the PDF tab: a POST, each opening recorded), `record/` (SCR-085-pay, slot `pay` of the employee record). Catalogue `piecerates`, CSS prefix `fw-pr8-`. A list names nobody (Owner answer W1): a person opens as one record, a statement only on the person's choice.
- `src/areas/people/attendance/` — People › Main › Attendance (B-W2b-61; SCR-157 `/people/attendance?month=&team=&line=&tile=&status=&anomaly=&manual=1&open=<day>&entry=<overtime entry>&new=1&close=1`; new tabs SCR-157-rollcall `/people/attendance/roll-call`, SCR-157-lul `/people/attendance/lul?close=`, SCR-157-timesheet `/people/attendance/timesheets/<id>`; Employee › Attendance `employee/`, SCR-085-attendance, `?tab=attendance&month=&day=`; catalogue `attendance`; CSS prefix `fw-at-`): the site's ATTENDANCE gate is read FIRST (`readSight`) and anything refused with `gate/ATTENDANCE` drops the page to the reason in words (`GateHeld`): nothing of a person is read or kept. `api.ts` (every call, zod: the API's English `words` dropped), `model.ts` (pure: address, tiles → the API's filters, clean days, what a fix or manual entry sends and why it is held, every code and figure in OUR words), `use-attendance.ts` (the lists, the tiles, the close, who is in), `use-day.ts` (ONE hook for a day: Approve, Fix a day, Accept, Reopen, Correct; the page and the employee tab share it and `view/DayDetail.tsx`), `view/` a panel per section. A list carries no name and no minutes (Owner answer W1): those open one record. A lead (no people.attendance.view) reaches the page at its address: who is in, the roll call, their timesheets, days and states only.
- `src/areas/people/skills/training/` — People › Skills & training, the training part (B-W2b-146 on B-W2b-133/139's API; lenses `?view=matrix|courses|needs|instruction`, `status=`, `course=<id>|new`, `need=role:<id>|class:<id>`, `entries=`, `tq=`; catalogue `people-training`, CSS prefix `fw-tr-`): the matrix's Safety column group (DueCells, Held machines, training tiles, a course cell's popover), Course catalogue (Course pop-up with "N due dates would move", Start from the standard list with the hours typed), Who needs what (counts; names inside one role or machine type; a machine type's courses), Instruction register, Record training (given elsewhere, or closing a floor sign-off session), the windows SCR-160-certificate `/people/skills/certificate?record=&person=` and SCR-160-due `/people/skills/due`. A safety reader without people.skills.view opens the page on the catalogue (alsoOpens). `constants.ts` keeps the API's lists: the domain's safety rule files reach `node:crypto`, never import them in a browser module. Employee › Safety is `src/areas/people/employees/record/safety/` (SCR-085-safety: role sheet, PPE, fitness behind ProtectedValue — the values on Show only, recorded by the API, kept in the tab's state —, incidents not served yet); Employee › Skills & training's training sections are `skills/record/training/` (SCR-085-training).
- `src/areas/people/efficiency/` — People › Skills & pay › Efficiency (B-W2b-64; SCR-161 `/people/efficiency?from=&to=&line=&style=&compare=1&day=&open=<routing operation>`, SCR-161-print `/people/efficiency/print`; catalogue `people-efficiency`; CSS prefix `fw-ef-`): `api.ts`, `model.ts` (pure; never a person key), `EfficiencyPage.tsx` (the privacy note is read FIRST, nothing else until it is ready; each section reads and fails on its own), `use-review.ts` (the DetailModal at `?open=`; J / K are the DS's, keep is ⇧K, C change, I investigate; `basedOn` = the last decision read), `use-person.ts` (one person's figures: in this hook's state ONLY, offered only when `individual.available`), `view/ArrangeDialog.tsx` (the DS PreferencesModal over the sections, shared with People reports). `src/areas/people/reports/` — People › Reports (B-W2b-64; SCR-264 `/people/reports?month=&to=&group=&team=&earnings=`, SCR-264-print `/people/reports/print`; catalogue `people-reports`; CSS prefix `fw-prp-`, section parts from `efficiency.css`): attendance per line or team with the match check, earnings per line or month, per worker only with the right (a recorded POST, in the page's state only: no address, file or print), Send report built and held in words (no link carries a report yet; pay never reaches a link).
- `src/areas/people/payroll/` — People › Skills & pay › Payroll export (B-W2b-63; SCR-159 `/people/payroll?year=` Exports, the wizard `?new=1` / `?month=&step=period|checks|mapping|preview|send&layout=`; SCR-159-record `/people/payroll/<id>` Past export, `RECORD_PAGES.PayrollExport`; SCR-159-file `/people/payroll/<id>/file?kind=summary|data` the new tabs; catalogue `people-payroll`, CSS prefix `fw-pay-`). Nexus does not run payroll: it makes a file for the labour consultant. By employee code, never a name. `api.ts` drops the API's English (`words`, `reason`, `toConfirm`): the screens say their own words from codes (`check.<CODE>.*`, `confirm.item.<n>` by the position of `PAYROLL_TO_CONFIRM`, held equal by a test). "Show me", the preview and an export's values are recorded POSTs on the person's click: their names and figures live in the page's state alone and leave with the dialog or the step (no saved view, `listKey={null}`). `model.ts` `placeOf` links a check's fix only to a page in OFFICE_PAGES, so Attendance and Piece rates link by themselves once built. `use-export-dialogs.ts` = Send, Make correction, Cancel draft, used by the list, step 5 and Past export. Code mapping: the list frame with `ProviderEditor`, a cell editor that saves on blur (the frame has no `stopEditingWhenCellsLoseFocus`). A provider layout nobody confirmed is a warning on every screen that shows it (`LayoutWarning`), never a hold.
- `src/areas/purchasing/settings/` — Purchasing › Settings › Purchasing settings (B-W2b-354; SCR-256 `/purchasing/settings?scope=all&status=ACTIVE|ARCHIVED|ALL&tolerance=<id>|new`; catalogue `purchasing-settings`, CSS prefix `fw-pus-`): PO approval = the approval engine's PURCHASE_ORDER rules (`GET /approvals/rules`, Admin automation's `api.ts`) SHOWN with the locked no-self-approval line and an honest "none switched on", opened and written only in Admin › Approvals, automation & AI (`?view=approvals&rule=<id>|new`); Delivery tolerances (B-W2b-296's routes: the default of this company or every company with its EditModeBar, the rules per supplier or material in the list frame with Archive N / Reactivate N and the dialog); Confirmation (48 h fixed in code, the Owner's reminder switch `PUT /purchasing/reminders/settings/switch` — ON asks a fresh code through `quality/_shared` `useStepUp` —, the PO_NOT_CONFIRMED alert rule opened in Home › Alerts). `RECORD_PAGES.DeliveryTolerance`.
- `src/areas/purchasing/sourcing/` — Purchasing › Sourcing & claims › RFQs & sourcing (B-W2b-347; SCR-222; catalogue `purchasing-sourcing`,
  CSS prefix `fw-src-`): the sample and development orders (`?rows=all`, `?status=`, `?q=`; the list frame, listKey `purchasing.sourcing`,
  the cost column withheld without the cost grain, ⋯ Sample order PDF in a new tab: `/api/purchasing/sample-orders/<id>/pdf`) and New
  sample order (`?new=1`: supplier, site, style and open round, lines of sample hide / swatch / colour card). A row opens W1's PO record,
  whose band tags a PO of type Sample (`order.sample`, SCR-059 case `w2b-347-sample-order`). The RFQ list and record are Later: not drawn.
- F-PR-25 `src/areas/production/work-orders/record/order-files/` — the work order band's "Order files (n)" window (B-PR-44's walled
  routes only: one group per order, the customer's PO first; Order · Lines · Measurements newest first; the measurement lock line counted;
  a PDF or picture shown beside the list, Download; phone: the list, a file full screen, ‹ / Esc back) and "Order thread" (one button, or a
  menu for several orders): the order's thread in the work order's dock, on the order's own company (`order.companyId` of the route).
- F-PR-21 `src/areas/_shared/production-supervisor/` (catalogue `production-supervisor`, CSS `fw-psv-`) — THE production supervisor
  assign dialog (DS Modal sm + ListboxPanel, the Inquiries Assign pattern; `use-assign-supervisor.ts`: the pick list per customer and
  company crossed, ONE `POST /production/orders/supervisor`, one result per order, the API's English `why` said from its code) and the
  band's `SupervisorFact` (by name inside one record; "You muted this order" for the supervisor himself). Mounted by the work order band
  (Change…) and Work orders ("Assign supervisor…", ≤ 100 orders; the Supervisor column Me / Someone else / Not set; Mine = `?supervisor=me`);
  the Customer card and the limits card mount the same dialog.
- F-PR-18 customer urgency in the office: Work orders' Customer urgency column (Columns ▾; `list/model.ts customerUrgencyCellOf`: Urgent n ·
  Urgent – asked · Regular · Set to regular by us, factory-domain `production-brand/urgency-state`) and filter (`?customerUrgency=`, the
  API's computed term); the planning board's chip (`mark.customerUrgency`) and `?sort=urgency` (`model.ts urgencyFirst`: each customer's
  urgent work orders take its own places inside our rush + priority level; a view only, nothing moves).
- F-PR-22 `src/areas/production/_shared/notes/` (catalogue `production-notes`, CSS `fw-pnt-`) — THE note dialog of Ask the supervisor
  (band ⋯ and the supervisor fact's Ask) and Note to N (Work orders: row ⋯, "Note to N…" ≤ 100): the threads MentionInput (people read
  once per customer + company), `POST /production/notes/check` before Send (who cannot read, customers, the other-customer hold until
  the tick), ONE `POST /production/notes`, one result per record (the rest counted); the bell's batch row "mentioned you on N orders".
- F-PR-04 `src/areas/production/overview/` (catalogue `production` `ovw.*`, CSS `fw-pov-`, SCR-069-overview) — Production › Overview,
  the area's FIRST page (`/production/overview`; `/production` opens it as the first built row): GET /production/overview (B-PR-33) +
  the open issues (GET /production/issues, B-PR-45). Six tiles, Exceptions by customer (+ the mixed row, the no-customer row, the Total =
  the API's `overall`, never a sum made here), WIP by stage × customer, Most urgent "10 of N · Show all" (row ⋯ Ask the supervisor = THE
  note dialog over that work order, read once), open issues. `?party=` (the one customer filter) and Only mine `?supervisor=me` are
  carried to every door: `model.ts workOrdersDoor` = the Work orders list's own address (`list/model.ts listAddress`: + `?gate=true`,
  `?mixed=true`, `?noCustomer=true`, each a chip there); Customer requests opens Home › Approvals `?kind=ORDER_CHANGE_REQUEST`.
- F-PR-05b `src/areas/production/work-orders/record/customer/` (catalogue `production` `customerCard.*`, the level and section words
  `portal-access`; CSS `fw-pcc-`) — the work order record's Customer card on Overview, one block per customer of the work order (PW-07):
  its requests (`GET /production/brand-requests?orderId=`, Answer in Approvals = `/home/approvals?open=<id>`), what we asked it to
  approve (`GET /approvals-out?recordType=SalesOrder`), Customer urgency (`GET /production/brands/:partyId/urgency`; Set to regular… /
  Lock… / Unlock… = `POST /production/brand-orders/urgency/regular|unlock` behind the page's one step-up, no second person), the
  supervisor fact, open problems (`GET /production/issues?partyId=`, the work order's and its orders' only; Open thread docks it), limits
  and what it sees (`GET /partners/:id/production`) and Open as <customer>. `work-orders/daily/`: ONE "Put on hold" dialog for the record
  and the list's Hold N — the picked reason's list decides a quality hold (`/quality/holds`) or a plain production hold (B-PR-21's
  `/production/work-orders/…/holds`, workorders.hold, the customer's words); the holds card shows both kinds; Release the hold opens what
  the work order is held under (`releaseTargetOf`).
- F-PR-08 `src/areas/home/approvals/requests/` (catalogue `approvals` `customerRequest.*`; the inbox's words `approvals-depth`) — a
  customer's requests in Home › Approvals, THE place they are answered: the source `GET /production/brand-requests?status=WAITING` (no
  customer filter: the API's wall, PW-H01; inbox kind ORDER_CHANGE_REQUEST, so the Overview's `?kind=` filters to them; Today's rows of
  that kind give way), one row per request, one per batch ("Cancel · 6 orders", PW-12); `?open=<request id|batch id>` opens the review
  window (`view/RequestReview.tsx` on today's DetailModal: the shared RequestCard, impact now, the counter, what accepting does, the
  words the customer reads); an id no row names is asked (`use-request-review.ts probeOpen`: engine task → request → batch → the neutral
  "not there any more", PW-H01b). Accept / Refuse go to Sales' `/sales/change-requests/:id/accept|refuse` for CHANGE, CANCEL,
  SPLIT_SHIPMENT and to `/production/brand-requests/:id/accept|refuse` for the others (RUSH: Accept as urgent / Accept and rush the
  floor); Suggest something else `…/counter`; a batch's Accept all / Refuse all re-read first (`batches/:batchId/accept|refuse`); the
  notice after an accept offers Lift the hold (workorders.hold, why) / Clear rush (PATCH rush false), never a generic undo.
- F-PR-09 `src/areas/_shared/customer-override/` (catalogue `customer-override`, CSS `fw-cov-`) — THE "Decide for <customer>" and
  "Reverse" on an approval asked of a customer (B-PR-30a/30b: `GET /approvals-out/:id` or `?recordType=&recordId=`, `POST
  …/decide-for-party`, `POST …/reverse`; production.brand.override, the API's step-up asked at the act, a second person's task opened in
  Home › Approvals; refusals said from their codes; another customer's id draws nothing). A view puts `slot.tsx CustomerOverrideSlot`
  (it fetches nothing and draws nothing without a provider); its page wraps the view in `CustomerOverride.tsx CustomerOverrideProvider`
  (`onDone` reads the page again). Mounted on the sample round's Approval tab (the round, each swatch's row), a gate's dialog in
  Planning › Time & action (the round it names), the customer's answer to a new date (Planning › Promise dates) and our counter-offer
  (Home › Approvals' request window); the board's Decide dialog links the round's Approval tab when CUSTOMER_DECIDES holds it. The bell
  folds one customer's Approve N into one row (`home/notifications/model.ts foldCustomerApprovals`, words `fold.customerApproved`).
- The buying office (one catalogue `buying`; shared parts `areas/_shared/buying/`: abilities with the cost grain, words for
  problems and quantities, live hook, sites from `/inventory/locations`, layout CSS, made-up fixtures): `areas/planning/mrp/`
  What to buy & make (SCR-055: `?site=` `?view=` `?q=` `?line=` the Why detail; one-click Draft PO with Undo, Draft POs per
  supplier, Set aside), `areas/purchasing/orders/` (SCR-058 list `?view=`/`?status=`/`?waitingOver48h=true`/`?new=1`; SCR-059
  studio `?tab=lines|answer|receipts|documents|activity`, the shared send dialog through `model.ts sendModelOf` with the PDF from `…/preview` (cost grain), the
  supplier's answer and the buyer's accept/refuse), `areas/warehouse/receipts/` (SCR-063 list `?view=expected|posted|today|
  waiting|reversed|all`, the receiving page `/warehouse/receipts/new?order=&lines=` posting the whole receipt at once with the
  hide entry sheet (SCR-061), the receipt `?tab=lines|lots|activity` with its lots and quality state (SCR-062) and Reverse).
- `src/areas/warehouse/receipts/reception/` + `src/floor/tasks/receive/unplanned/` — B-W2b-300 (SCM-119, SCM-122; catalogue `warehouse-receiving-depth`, in FLOOR_NAMESPACES too; CSS prefix `fw-rc-`): SCR-379 the Reception report (Receipt ⋯ of a posted receipt of an order; the list frame of the demands the goods serve, `isRowSelectable` says why not, "Reserve for N work orders" + Tell the buyer) and goods without a PO on the receipt record (the banner, Name the purchase order, Send back), mounted by `useReceiptDepth` through ReceiptRecordView's `depth` slot (its own lines); SCR-378 Goods without a PO on the goods-in tablet (Receive goods' first step → supplier, material, quantity, delivery note and photo, holding place → ONE post; online only, held offline with the reason).
- `src/areas/warehouse/receipts/inbound/` — B-W2b-182 (SCM-110) the inbound board on Warehouse › Receipts (SCR-063-inbound; catalogue `warehouse-inbound`, CSS prefix `fw-ib-`): `InboundBoard.tsx` (GET /inventory/receiving/inbound for the top bar's site, live ship_notice.* / receipts / purchase_order.*, the dock note), `view/InboundBoardView.tsx` (a DS BoardView per site, 7 day columns; `InboundMenu` = the page's ⋯ "Inbound board on / off", kept per device), `model.ts` (cards, lanes, `draftFromNotice`: the receiving page's `?notice=` fills the form from the notice and Post sends `shipNoticeId`).
- `src/areas/warehouse/transfers/` — B-W2b-326 (SCM-219, SCM-220; design warehouse.transfers, SCR-133) Warehouse › In the warehouse › Transfers: SCR-360 the list (`list/`: tiles, the shared list frame, New transfer) and SCR-361 a transfer (`record/`: Lines with autosave per cell and the stock picker on the list frame, In transit with the DDT card composed from Card + KeyValue + Pill (no DS IssuedDocumentCard yet) and Print DDT in a new tab, Received with Receive and Settle); catalogue `warehouse-transfers` (+ `lists`, `stock`), CSS prefix `fw-trf-`; contracts from factory-domain `inventory/transfers/contracts`; `model.ts` holds every held reason and body.
- `src/areas/warehouse/settings/` — Warehouse › Settings › Warehouse rules (B-W2b-355; SCR-258 `/warehouse/settings?scope=all&site=<id>`; catalogue `warehouse-settings`, CSS prefix `fw-whs-`): separation of duties (`/inventory/rules/separation-of-duties`) and posting dates, the adjustment value and low-stock alerts (`/inventory/rules/*`) on ONE InventorySettings row (one version: read it from either GET); a looser value sends the reason and asks a fresh code through `quality/_shared` `useStepUp` on the API's 403 step-up; default places per site (`/inventory/locations/defaults`, one PUT per cell, the options from factory-domain LOCATION_KIND_PROFILES + mayHold); STOCK_ADJUSTMENT approval rules shown read-only, opened in Admin; the Cr VI rule shown with its link to Compliance › Rules & markets.
- `src/areas/warehouse/shipments/{queue,holds,cartons,booking,papers,pod,notice,search}/` — B-W2b-410 shipments in depth (SCR-590 … SCR-598, catalogue `warehouse-shipments-depth`, CSS prefix `fw-shd-` in `queue/shared/depth.css`; on the APIs of B-W2b-384/386/390/391/398): each part a container (or hook) + a `view/`, slotted into the W1 screens by one prop. The list: `queue/use-queue.ts` (`useShipmentsDepth`, called by ShipmentsPage) — Rows ▾ `today` (Ship today: `GET /shipping/queue/today?siteId`, the current company's sites only, `?site=`) · `atRisk` (`GET …/at-risk` + the orders not planned, Plan a shipment = New shipment with the order) · `open` (W1's not-left list) · the states · `evidence` · `exceptions` (`GET /shipping/tracking-problems?open=true`, the Exceptions tile) · `all`; a term of 2+ characters is the search (`GET /shipping/queue/search`, any status, Found by, SSCC not kept said, list key `warehouse.shipments.2` for Export ▾); the cut-off cards come from the queue (`QueueCutOffs` in place of W1's computed strip); Hold N on every selection (ONE `POST /shipping/holds`, `holds/view/BulkHoldDialog`). The record: `queue/record-depth.tsx` (`useRecordDepth`, called by ShipmentRecord) builds `ShipmentDepthSlots` — the hold banner, "No hold" in Ready to ship with Place / Release (who releases: finance for money and the system's), the next step held while on hold, Split… in ⋯ (a DRAFT; `queue/split/`), the cartons as packed with the docked carton drawer (⌘↑/⌘↓; in place of W1's Cartons card), how it travels (own van, a carrier booked by hand with its tracking number, typed statuses, the check before printing; a carrier by hand moves the next step past Buy labels) and the label prints with Reprint with a reason, the pack as one PDF + the proforma + each style's public DoC page (`papers/`), the proof of delivery with signer, time and image + tracking problems with Resolve (in place of W1's POD card), the customer notice with Send again. Words from codes only (`refusal/<CODE>` read by `queue/shared/depth.ts writeWords`).
- B-W2b-320 (one catalogue `warehouse-lots-counts`: `ld.*` lots, `cd.*` counts, `sb.*` substitutes; on B-W2b-313/-299/-298's API): `areas/warehouse/lots/depth/` — SCR-201's Lifecycle column, Rows ▾ Depleted / Documents expiring (`?view=depleted|expiring` read `GET /inventory/lots-depth`; a W1 view's rows get their W2b columns by `?ids=`), the documents tile; SCR-201-record's lifecycle card (Check), attributes (`view/AttributesDialog`), incoming inspection, separation, Split into shade groups (`view/SplitDialog`: the hide-by-group picker on the list frame, regroup), Trace report (`view/TraceReportDialog`, the file in a tab taken in the click) through `use-lot-depth.ts`; CSS `fw-ld-`. `areas/warehouse/counts/depth/` — Due counts + the "Due this week" tile + Count schedule (`use-count-schedules.ts`), New count's class and freeze, the record's frozen lines and blocked places. `areas/warehouse/picking/substitute/` — THE "Use a substitute" dialog (`use-substitute.ts`, `view/SubstituteDialog`) and the substitutes list behind the tile (`?subs=1`, `?substitution=<id>` = `RECORD_PAGES.MaterialSubstitution`); `areas/production/work-orders/materials/substitute/` mounts the same dialog on Materials › Substitute…; CSS `fw-sub-`. Never the API's English: every held word is said from codes and facts (the tests run the domain's sentences).
- `src/areas/planning/leather/` — Planning › Leather & cut plan (B-W2b-132; SCR-252 `/planning/leather?site=&tile=&feas=&q=&open=<need row>`, SCR-252-print `/planning/leather/print` a new tab; catalogue `planning-leather`, CSS prefix `fw-lp-`): three reads, each its own section (need per order with one shade's answer, certified protectors, planned vs actual yield); the tiles are saved filters; the shade drawer (DetailModal, J / K) offers reserve / split by garment (POST /inventory/reservations), Draft PO (What to buy & make's POST /purchasing/from-plan) and a note for Sales on the order's thread; Accept (ActionConfirm) / Dismiss (reason) the cutting loss proposal. Values only with money.cost.
- `src/areas/planning/demand/` and `src/areas/planning/mps/` — Planning › Long range (B-W2b-339 on B-W2b-319's API; one catalogue `planning-demand`, the mps words under `mps.`; CSS prefixes `fw-dm-`, `fw-mps-`): Demand & forecast (SCR-374, the plan's SCR-201 being Lots & traceability's; `/planning/demand?site=&bucket=WEEK|MONTH&weeks=&layers=&q=` + the list's `layer=&rq=&style=&colour=&size=&mtm=1&cell=`): Demand at a glance (MetricStrip in the design's order, BRANDS / FORECAST "—", a tile narrows the list to its layer), Demand over time = `view/TimePhasedGrid.tsx` (the design's "NEW TimePhasedGrid", an area part: style-colour lines that open to sizes × PAST / buckets / NONE on the list frame, a cell = the layers switched on (FilterChip toggles; QUOTES never in firm; BRANDS / FORECAST held), a stacked mini bar, the cell's DS DetailPopover "What makes this number" read from `GET /planning/demand/rows` filtered to the cell; the cells read the page through a context so a popover that loads never re-mounts them; Enter on a cell opens it), Demand rows (list frame `planning.demand.2` with the API export source, Export N; the source document is a real record-links link, ⌘-click / ↗ = the new tab, held when `mayOpen` is false). Master schedule & S&OP (SCR-202, `/planning/mps?site=&q=&kind=&strategy=&set=set|default`): its W2b part only, Production strategy per item (list frame `planning.mps`; the DS Listbox in a cell saves by itself (PUT with the every-colour row's version, CellSaveMark, a refusal said in words and the item read again); Change strategy for N = ReviewChangesModal after a re-read (`itemIds`), ONE POST /bulk, Undo with each `from`); the W3 sections are not drawn.
- `src/areas/planning/promise/` — Planning › Dates › Promise dates (B-W2b-336 on B-W2b-301's and B-W2b-317's APIs; SCR-109; catalogue `planning-promise`, CSS prefix `fw-pdt-`; planning.promise.view, so sales opens it too — without planning.view the sites are the person's own): `/planning/promise?site=&tile=&risk=&q=&style=&weeks=&week=&calc=1&quote=&repromise=<order line>&proposal=<id>`. Promises = the four saved-filter tiles (MetricStrip; a tile narrows the lines); Open order lines (list frame: first promise kept forever, current, planned finish + where it comes from, slack, risk, certificate cover, Changes = DS DetailPopover with the line's history read on open; the row verb Re-promise / Review, `p`, `h`; the order a record-links link, ⌘-click the new tab); Available to promise (DS Combobox of the site's stock styles, DS SizeGridView of one week, Week by week on the list frame with a DetailPopover per cell; ticked sizes of one colour open the calculator); the Re-promise modal (`view/RepromiseModal.tsx`: the planner's proposal from the plan — or sales' word on one that waits: Accept (tell the customer), Decline with the reason, the proposer's Take it back; nobody decides their own, held in words); the Promise calculator (`view/CalculatorModal.tsx`, writes nothing; the bridge said from `bridge` numbers, never the API's English; "Use on quote" = W1's PATCH with the version, only when opened with `?quote=`). `src/areas/planning/exceptions/supply-late/` — Exceptions › Supplier dates later than needed (B-W2b-336 on B-W2b-317's API; words under `supplyLate.` of `planning-promise`, CSS `fw-psl-`): `use-supply-late.ts` (the tile's read, the open SUPPLY_LATE detail's fixes read fresh, Check now, live `supply_late.checked` / `purchase_order.*`), `view/SupplyLateFixes.tsx` (chase → the PO record `?chase=1`, move → the board `?wo=`, buy elsewhere → the plan's line, re-promise → Promise dates `?repromise=`); hooked into ExceptionsPage / ExceptionsView / ExceptionDetail in lines marked B-W2b-336; SCR-125 cases `w2b-336-*` (data in `supply-late/demo.ts`).
- B-W2b-335 (MRP in depth, on B-W2b-293/306/318's API; one catalogue `planning-mrp-depth`, CSS prefixes `fw-mrd-`, `fw-pir-`): What to buy & make (SCR-055) gains `areas/planning/mrp/depth/` (`use-depth.ts` read beside the plan; `view/MakeSection` = To make (`?view=toMake`, the tile "To make, no work order"): planned work and subcontract orders on the list frame — sizes in a DS SizeGridView popover, a kept date's dot with the plan's value, late demand and the material that makes it late (GET /planning/delays), Create n work / subcontract orders and Move n by days each reviewed first (ReviewChangesModal over the API's `preview`), Firm / Plan again, Change the dates (PATCH; each changed date protected) and Reset to plan — and the action messages (Done / Ignore with a note); `view/RunLogPanel` in Run history ("Inputs and warnings" of a run); `view/ProjectedStock` = "Projected stock — <material>" (`?profile=<line>`, a requirement row's ⋯; DetailModal with J / K, PerformanceGraph balance vs safety stock on one scale, the week table whose numbers open their orders and POs through record-links)). Planning settings › Item parameters gains `areas/planning/settings/items/` (the rule columns Lot sizing, Plan by (held for a material and without planning.strategy.manage), Scrap %, Yield %, Delay days through `use-item-rules.ts` in the Items tab's row queue; `SizeRunSection` = the site's size-run rule card above the grid). The API's English (`held`, `problems`, `reason`, `message`, `sentence`, `rules`, `words`) is dropped by the zod schemas: words are composed from codes and numbers.
- `src/areas/plant/` — Plant › Maintenance (B-W2a-53, area order 12, Italian "Stabilimento"; catalogue `plant`): `_shared/`
  (api.ts every plant call + zod; model.ts the pure rules — saved rows ⇄ the API's own filters, the board's lanes and why a
  card may not go there, the job moves a person may make, refusals `refusal/<CODE>` in our words, costs and due times typed
  in the site's zone, people in words: a floor worker never by name in a list; parts.tsx pills, the record band, the
  composed step-up; AssigneeField; fixtures.ts made-up data), `requests/` Machine requests (SCR-148 `?view=&tile=&site=&open=
  &report=1&machine=`: the queue, its DetailModal with J / K and A / M / D / C / S, Make a job, Close, Merge, Sign safe with a
  fresh code, Report a problem with the icon grid and the photo capture; `print/` SCR-148-print), `jobs/` Maintenance jobs
  (SCR-149 `?view=&site=&machine=&mode=board&new=1`: list with inline priority / due / technician, the DS board, New job,
  Assign jobs; `record/` `?tab=problem|handback|activity`; `sheet/` the job sheet with its QR), `machines/` Machines & tools
  (SCR-150 `?view=&q=&site=&class=&new=1`: inline station / work centre, New machine, Retire N; `record/`
  `?tab=overview|history`; `tags/` the tag sheet). Pickers: `GET /plant/places`, `GET /plant/technicians?siteId`.
  B-W2a-73: `settings/` Plant settings (SCR-241 `/plant/settings?class=`, catalogue `plant-settings`: the W2a section
  Symptoms on the floor — the SCR-242 editor model on the group's symptoms, saved per cell; New symptom, the starter set,
  Stop offering / Offer again / moves; `SymptomIconPicker` over `lib/plant/symptom-icons.ts`, the ONE symptom icon map the
  Office and the Floor share), and the floor's `floor/tasks/machine/` (SCR-179 `/floor/machine`, tile `machine`, catalogue
  `floor-machine`: which machine → symptom tiles (DS ReasonGrid) → the report queued as `plant.report`; a technician's My
  jobs, the job, start / wait / hand back / take back, sign safe with the PIN; Scan anything's machine card).
  B-W2b-102 (`depth.ts`, `view/{MediaParts,ProgressParts,CloseBody}.tsx`): a photo or voice note with the report (kept in the page,
  sent to the request the queue's receipt names; the voice recorder is composed), "Reported here" and one report's progress
  (`GET /plant/floor/requests[/:id]`; Seen / On my way / It works through `stepOrKeep`: online first, queued as
  `plant.request.progress` under the try's id, its key `<device>.<id>`), the technician's queue, the line lead's confirm, the
  one-screen close (factory-domain plant/jobs/close tiles), files opened through `GET /plant/floor/files/:id/download`;
  `INCIDENT_PAGE` in depth.ts opens Report an incident with the machine passed on (`incident/handoff.ts`, B-W2b-137).
  B-W2b-137: `floor/tasks/incident/` (SCR-230, `/floor/incident`, tile `incident` on every station mode, a line tablet and a phone,
  kept on Home's first page with the Line view and Scan anything; catalogue `floor-incident`; on the API of B-W2b-125): someone
  hurt first (112 is factory-domain's EMERGENCY_NUMBER, so it shows before any read; the site's first aiders from
  `GET /safety/floor/incidents/start`; the red button = the call for a person hurt, by its code, from every
  device (`pressHurt`), the place asked on the page once it is out), then What → Where ("Here: this station" first) → Send, three taps (the DS ReasonGrid moves on by a tap or
  Enter, never by an arrow). With the name: the queue's `safety.incident.report` FIRST, not an online try (the API hashes the
  report's time, so a try and a queued retry of one id would be refused as a reused id). Without the name (a near miss or a
  hazard naming nobody): online only, one key kept until answered, held in the page with the network gone, never stored.
  "Seen by safety" from live `incident.seen` + a beat; photos (≤ 4, 30 minutes) after the office names the incident.
  B-W2b-145: `floor/tasks/training/` (SCR-231, `/floor/training`, tile `training` on every station mode and a lead's line tablet;
  catalogue `floor-training`; on the APIs of B-W2b-139 and B-W2b-134): two tiles, then one job per screen. Training attendance = the
  site's open sessions (one opens at once) → a badge (its owner named first by `POST /safety/floor/training/instruction/pending`) or
  a name from the tablet's list → the person's own PIN signs (DS PinSignBlock) → the list fills; the trainer answers each person's
  language check, then countersigns with their PIN. Receive PPE = badge or name → the kit's missing items prefilled → item (tile or
  its code) → size (a tap finishes the item) → how many → the person's PIN signs the receipt. ONLINE only (a PIN is never queued);
  a 401 on a signature is the badge or PIN unless `GET /floor/me` says the session ended (`api.ts signedOrWrong`). Closed or
  cancelled in the office: signing stops with the reason (live hints + a 30 s beat).
  B-W2b-105: `floor/tasks/inline/` (SCR-176, `/floor/inline`, tile `inline` at the inspection bench and a lead's line tablet,
  quality.inprocess.record; catalogue `floor-inline`; on B-W2b-99's API): the line and its DHU today on top, Which check? (four tiles,
  the site's first pieces waiting); First piece = scan → which operation waits → the plan's checks (DS FloorChecklist, key
  measurements with DS QuantityPad + LimitMeter, the verdict by the numbers) → Approve or Reject with the PIN (DS PinSignBlock, ONE
  key per signature); Cutting and First piece online only; Roving and an end-of-line Pass online first, queued as
  `quality.inprocess.record` (the try's key = `<device>.<client event id>`); Send back = the check charged to an operation, then the
  rework loop (OTHER, else the reason asked), online only. Operation's first-piece hold: `tasks/scans/first-piece.ts` (the card's
  `firstPiece`), Finish/Start/Resume held, `use-first-piece.ts` lifts it live; the reason picker's `cause` = "Which operation caused
  it?" (`causedAtOperationId` on each scrap / rework line; Not known by default).
  B-W2b-109: the final bench on its plan, `floor/tasks/final-inspection/plan/` (SCR-097's W2b cases `w2b-*`, catalogue `floor-final-plan`; on
  B-W2b-97's and B-W2b-106's API): an inspection whose W1 read has `planVersion` reads its sheet (`GET …/sheet`) and runs the bench — a
  strip of sections (AQL sample = DS AqlCounter, "+ one piece" and the `+` key, a class's + asks which FINAL defect, − and + per defect line;
  Checks = DS FloorChecklist by class, a fail asks a FINAL defect and, where the plan asks, a photo; Measurements one point per step with DS
  QuantityPad + LimitMeter; Serial or batch = DS ScanInput; Photos = DS PhotoCapture in the slots) — every write ONLINE FIRST as one
  `quality.final.record` payload (`plan/api.ts recordOrKeep`: POST /quality/queue/record, the same payload queued under the try's id; a kept
  write moves the sheet at once, `model.ts applyKept`); photos and the PIN signature (DS PinSignBlock, `decide` with no checklist) online
  only, the signature held while the tablet still holds writes of it. Start opens on the plan that applies (`readPlans` with the lot: the
  sample and Ac/Re from the API, never computed here); a lot, batch, bundle, serial or carton label (or a code that is no work order)
  goes to POST /quality/queue/scan (QHS-065; CHOOSE lists the open inspections). My work's inspector queue, `floor/tasks/mywork/inspections/`
  (SCR-089 `w2b-insp*`, catalogue `floor-myinspections`): GET /quality/queue?scope=mine, the list at an inspection bench (a For your work
  tile elsewhere), a row's card opens the final bench or In-line with its code; the offline pack (GET /quality/queue/offline) keeps my
  open final inspections' models for the visit (`keepModel`, by id and by number).
  B-W2b-121: `floor/tasks/fabriccut/` (SCR-182, `/floor/fabriccut`, tile `fabriccut` after Cut a hide at a cutting station, production.cut;
  catalogue `floor-fabriccut`; on the APIs of B-W2b-112, -116 and -117): the ticket (scan or a row of GET /production/cut-tickets/waiting →
  the card: ratio chips, plies big; Start cutting = POST …/start) → Spread (GET /production/lays/:id; a roll scanned = one pad, four figures:
  plies — default what the lay still needs, untouched = left out so the office takes what the roll gives —, splices, end loss and the roll
  end back in metres; a roll the lay has starts at its row; the same roll scanned again = Add; Undo last roll) → Check (both ends start at
  the plies spread; a difference is the hard stop "Left 24, right 23", never sent) → Cut (FloorElapsed since the start; the ticket scanned
  again or Cut done = POST …/finish) → Ply stickers (POST /production/lays/:id/ply-runs, DS LabelPreview with the job's state) → Fabric used
  (estimate, lay report, the pad; `{}` confirms the report's figure, a typed one is sent in metres). Beside it: Recut tickets (GET
  /production/recut-tickets/waiting, a card's Start / Done / Print) and Send to sewing (trolleys: scan the label → bundles → Send N bundles
  to line X; at a line's station the same label → Received with the bundles named missing; a bundle whose secondary process waits gets
  its one tap). Online first, kept as `production.lay.roll|undo|count` and `production.trolley.load|unload|send|receive` (the try's key
  `<device>.<client event id>`; `model.ts applyKept…` moves the lay on screen); the start/end scans, stickers, fabric used, recuts and
  process taps online only. Refusals in its own words (`model.ts KNOWN_REFUSALS`, held against the domain lists by its test).
  B-W2b-115: `floor/tasks/incoming/` (SCR-175, `/floor/incoming`, tile `incoming` at the inspection bench, before Final inspection so it
  stays on Home's first page; quality.incoming.record; catalogue `floor-incoming`; on B-W2b-98's, -111's and -106's API): scan the lot (a lot,
  a hide tag or an inspection number → POST /quality/queue/scan, stage INCOMING) or a row of the site's open ones; one FloorCard with the
  sample and its bar; a strip of sections — Hides (scan → shade → Accept; grade, the area against the tannery's, the composed HideMap in
  `view/HideMap.tsx`), Fabric rolls (4-point counters, width and length, points per 100 sq yd), Armour, zips, hardware, the defect counter,
  the plan's checks (DS FloorChecklist + the shared MeasureStep), Decision (three pads, a workshop's bundles; held with every reason in
  words, `model.ts decisionHeld`; an override is the office's) → the PIN (DS PinSignBlock). A hide and the checks go ONLINE FIRST as
  `quality.incoming.record` (`api.ts recordOrKeep`; a kept write moves the record, `model.ts applyKept`); rolls, components, the counter,
  opening and signing online only. The plan checks' rules and the measure step are shared (`tasks/shared/plan-checks.ts`,
  `tasks/shared/view/MeasureStep.tsx`; In-line re-exports them). floor.kits' receipt says the goods go to that inspection first.
  B-W2b-140 (the office side of requests and jobs in depth; `areas/plant/requests/depth/` = api (the depth reads extend W2a's
  schemas, which drop unknown fields), model (pure: Age tone by escalation, Routed to, the merge's group / target / sources —
  a locking request never into another request —, Lock as unsafe, progress, the trail, the close's tiles, the lead), made-up
  fixtures, depth.css): SCR-148 the locked machines first (`GET /plant/requests/locks`, one banner each), Possible
  duplicates + Merge requests (`POST /plant/requests/merge`, the ONE merge path: D and "Merge into this" open it), Lock as
  unsafe (L), what the reporter sees (On my way, It works again), photos and voice notes (`view/MediaList.tsx`); SCR-149 the
  Hand back dialog (board drop, the record's primary, `h`; `jobs/view/CloseForm.tsx` is the ONE close form, also the tab),
  the record's Unsafe lock panel with Sign safe (`requests/view/SignSafeDialog.tsx`, the ONE sign-safe dialog), the Photos
  tab (plant files routes, before / after), Line lead confirms. The containers sit inside `PlantMessages` (they speak too).
  B-W2b-142 `preventive/` Preventive & statutory checks (SCR-266 `/plant/preventive?view=&month=&day=&due=&ended=&missing=&outcome=&plan=
  &result=&new=1&record=1|<plan>&corrects=&move=&date=`, catalogue `plant-preventive`, CSS prefix `fw-pv-`; on B-W2b-124's API): tiles, the
  calendar (the shared CalendarView with its optional `move` prop: a due check drags onto a day → Move a check) | List, Plans (`plant.preventive`,
  Move N), the check register (`plant.preventive.register`, its export source, Print N / Export N), New plan, Record a check result (the job and
  the lock in ONE call, then the report files), the Plan and result windows, Move a check; new tabs `register/` (SCR-266-register-print) and
  `report/` (SCR-266-report: the PDF, Keep in the register, the DocumentSeal). `RECORD_PAGES.MachineCheckPlan|MachineCheckResult`.
  B-W2b-136 machines in depth (`machines/depth/`, catalogue `plant-machines`, CSS prefix `fw-md-`; `machines/dies/`, catalogue `plant-dies`,
  its own section and API module so it drops in one cut if there is no clicking press): SCR-150 gains the section switch
  `?section=machines|dies|wall`, the tiles Checks overdue / No CE declaration on file as filters (`?need=checks|ce`, `GET
  /plant/machines/attention`), the columns Next check, CE on file, Tag printed (`GET /plant/machines/depth?ids=` for the rows on
  screen), Print QR tags (`depth/use-tags.ts`, the ONE tags hook for the band, the bulk bar, `t` and the Tag tab: a label printer,
  one print job per machine, Retry; Print on paper = the W2a tag sheet) and the StatusWall area part (`depth/view/StatusWall.tsx`,
  also the window page SCR-150-wall `/plant/machines/wall?site=&show=`). SCR-150-record gains Documents & CE (`?tab=docs`),
  Status & downtime (`?tab=status`: a DayStrip per day of the week), Tag (`?tab=tag`) and Change status (⋯; a release from
  do-not-use asks the technician's fresh code through the plant's `useStepUp`, words in `depth/view/ReleaseStepUp.tsx`).
- `src/areas/plant/incidents/` — Plant › Health & safety › Incidents (B-W2b-149 on B-W2b-125's API; catalogue `plant-incidents`,
  CSS prefix `fw-inc-`): SCR-210 `/plant/incidents?rows=INJURY|NEAR_MISS|HAZARD|INAIL_DUE&status=&from=&to=&q=&new=1` (the band's
  live chip = `counts.next`, the critical Banner + Countdown = `counts.deadline`, tiles = filters, the ANONYMISED list frame
  `plant.incidents` — its export source reads the list, no person; "Show people" = one recorded `POST /safety/incidents/people`
  in the container's state only, after a PrivacyNote; Mark seen N; Report an incident `c` with the DS PhotoCapture), the record
  SCR-210-record `/plant/incidents/<id>?tab=report|actions|authority` (marked seen once for a manage holder; People and the
  filings behind the recorded `…/open` reads — ProtectedValue; Make a job / Add to improvement plan in one step; Record INAIL
  filing `f`, Close held while an action is open or a filing waits) and SCR-210-print `/plant/incidents/print` (a window page,
  anonymised). `RECORD_PAGES.Incident`, search type `Incident`. The record frame is the plant's (`_shared/parts` RecordFrame).
  B-W2b-141 (Plant settings' W2b sections, SCR-241 + SCR-241-audit; `areas/plant/settings/` `depth-api.ts`, `depth-model.ts`
  (pure: rule drafts and bodies, the worked example in words, order, H1-held lock choices, check type rules, refusals),
  `use-depth.ts` (the container hook beside the W2a one), `view/{RoutingCard,LockCard,CheckTypesCard,IncidentsCard}.tsx`,
  `_demo/fixtures.ts`): Request routing and escalation (list frame `plant.settings.routing`, the rule dialog with its example,
  Where does a request go?, Move up/down = ONE `…/order`), Unsafe lock (EditModeBar; H1's other choices held; hazard report off →
  StepUpModal), Statutory check types (list frame `plant.settings.checks`, the type dialog; no interval offered), Incidents (read
  only, the API's law numbers), the band (site, SaveStatus, ⋯ History → `/plant/settings/history`). Each card's `c` is its own
  while the focus is in it; on the page `c` stays New symptom. `?rule=` / `?type=` open the dialogs (RECORD_PAGES).
- `src/areas/plant/health/` — Plant › Health & safety › Health surveillance (B-W2b-148 on B-W2b-135's API; catalogue `plant-health`,
  CSS prefix `fw-hv-`): SCR-212 `/plant/health?tile=&status=&type=&jstate=&judge=1|<visit>&planVisits=1&visit=&judgement=&plan=` — the
  protected page reads its note FIRST (`GET /safety/health`: privacy words, live use, tiles as counts) and nothing naming a person
  before it is on screen; the due list (`POST …/visits/list`, every read a recorded LIST: live changes wait behind "N updates · Show"),
  the judgements ANONYMISED until Show (the chosen rows or the page's, said first: one OPEN view per row; values in the container's
  state only), the plans per role (no person; Edit for safety.health.plans). Mark booked, Record a judgement (`j`; medical words held
  with factory-domain `clinicalWordsIn`), Plan visits (`p`; proposals are a recorded read; by hand for HR only: the staff list is
  safety.organisation.manage), a visit's and a judgement's window (each a recorded read), Who looked (DS DetailPopover, HR and the
  DPO). New tabs SCR-212-visits `/plant/health/print?visits=` (the doctor's list, a recorded PRINT) and SCR-212-copy
  `/plant/health/copy?judgement=&file=` (a COPY view, the bytes in the tab's memory; generic title). The safety officer and a
  views-only DPO open the page through `alsoOpens` without its person sections. Names and values never in the address (ids only),
  browser storage, a saved view (`listKey={null}`), an export or a search index. `RECORD_PAGES.HealthVisit|FitnessJudgement|HealthPlan`.
- The short menu (`src/shell/nav/short-menu.ts`): the ONE file that says where each row of `areas/<area>/nav.ts` goes in the menu of 11 areas and 28 rows, what is a tab of
  a page and which rows need a part. `SHORT_MENU` switches it; while it is false the rows of today are drawn. A new row of a `nav.ts` must get its place there (the test says
  so). It gives and takes no right: the search and an address open every page as before.
- The stock screens (catalogue `stock` shared + one per page; shared parts `areas/_shared/stock/`: api (every inventory read and
  write, zod), model (abilities with the cost grain, words for API faults, units never added across, leather's two numbers
  and both area units, state tones, `movesHref`), parts (pills, Qty, Dual, NoAccess, ReadFailed), made-up fixtures):
  `areas/warehouse/stock/` (SCR-060; `adjust/` the ONE Adjust stock dialog), `moves/` (SCR-064: the why panel, the ledger
  as ONE long grid = ListFrame `endless`, the move's DetailModal `?open=`, reverse), `hides/` (SCR-200 + record), `lots/`
  (SCR-201 + record: stock, trace both ways, moves; release/block/reject stay in Compliance › Tests & substances, linked),
  `locations/` (SCR-065 + record); `areas/production/settings/` (SCR-074: who floor records name, its legal basis, step-up
  when widening); `areas/admin/privacy/` (SCR-086: duties, notices, DPIA, register; sample texts said on screen);
  `areas/admin/overview/` (SCR-165 Admin › Settings: one page for everything a factory sets up) with `areas/admin/settings/` (`cards.ts`: six cards
  from facts, each row its true state and the ONE button that repairs it, only for who may change something, `CARD_RIGHTS`; facts no other read
  gives come from `GET /admin/settings`; a connection is called working only when a mail, an invoice or a label really leaves; catalogue
  `settings-page`) and `shell/palette/find-list.ts` (SETTINGS: every setting by plain words of both languages; ACTS: what ⌘K starts, with every
  right its command asks; catalogue `find`: a new settings page or a new window behind an address adds its line there; who may open the
  page's row of the menu finds it, no other; `ACT_WINDOWS` in `OfficeShell.tsx` open over the page the person is on). Rules (`/admin/rules`, `src/areas/admin/rules/`, catalogue `rules-list`, the questions in `find` `setting.<rule>`): every rule as a question,
  its answer now and the usual one, read by ONE `GET /admin/rules`. "Change…" shows the card of today alone in a window: `cards.ts` names the
  settings page and the card, `lib/one-card` (`RuleCard`, `PageOnly`) marks them in that page's view; the page's own container saves. A new
  rule adds its line in factory-domain `org/rules`, the API's `platform/admin/rules/sources.ts`, `cards.ts`, `model.ts` and the words; a
  settings page never reads its prefix from the pathname (it also runs on this page). Two cards are the list's own (`rules/own/`); a rule its own page keeps is `onlyShown` in `cards.ts`. Parts we use (`src/areas/admin/parts/`, `/admin?show=parts`, catalogue `company-parts`):
  `usesPart(session, part)` (`lib/session/session.ts`) hides what belongs to a part that is off (a rule names its `part` in `org/rules`, a setting in `find-list.ts`);
  what is not known hides nothing, and a page always opens by its address. Its first part (catalogue `factory-setup`, CSS `fw-setup-`): "Get the factory ready" = two
  lists of points, each from a read (`model.ts readyLists`; the two points of Italy only for a company there); "Fill in the usual
  things" shows its list first and sends it once (`fill.ts`, `/admin/setup/fill`); the departments card ticks, opens, closes and adds
  with the route builder's own calls and words, `WorkSelect` = "What happens here?". `areas/admin/new-company/` (catalogue
  `new-company`): "New company…" = one window (`NewCompany`; the line "The app makes" from factory-domain `org/start`), then what is still
  missing, each with its button (`startRows`); `BankWindow` for one company's account from anywhere; `PutAway` and `useOpenAgain`;
  `floor/tasks/labels/` (SCR-096, `/floor/labels`: garment labels behind the certificate gate; online only).
  A worker's basket: the home's first card is their own (`basket/model.ts` `myNextOf`) with one button; Start there opens the basket's page,
  which starts it by its own Start (`basket/start-next.ts`: a wish that lives for one step). "Not all good" in the dock and "Correct" (the
  Undo bar after a Done, "Done today" on the home) are `basket/counts/` (catalogue `floor-counts`): the first sends the one report with its
  bad and repair garments, the second asks the team leader (`production.scan.ask`). A report counts `basket.atStep`, never the card's number.
  One door for trouble: the red Help stands in the head of every page (`frame/view/PhoneBars.tsx`, `FloorFrameView.tsx`). `frame/help-door.ts`
  says who answers it: a basket page opens the window with the basket known (`basket/help` `AskWindow` → `HelpWindow group="ALL"`), any
  other page `/floor/help`. Both draw `tasks/help/view/SixPictures.tsx` ("Someone is hurt" → `/floor/incident`, then six pictures) from
  `tasks/help/six.ts`, which maps each picture to one HELP_CALL code; a new code gets a row under "More" by itself. "Machine is broken"
  offers the station's machines (`GET /plant/floor/machines`: on a phone the station picked for today) and reports one in one press.
  "By mistake" takes a call back in one press while nobody has seen it. The language is chosen on Me, not in the head. Me has no tile
  for what stands behind Help (`me/model.ts` `behindHelp`).
  B-W2b-70: `floor/tasks/help/` (SCR-172, `/floor/help`, catalogue `floor-help`; the frame's Help button opens it once someone is
  signed in: one tap queues `andon.call.send` on every device, no department asked before; the call's card asks "Where are you?" after it,
  and `kept.ts` keeps who can be called on the device for a start with no network; the open call with who is coming, `andon.call.answer` closes it) and
  `floor/tasks/lineview/` (SCR-168, `/floor/lineview`, catalogue `floor-lineview`; a LINE tablet of a team leader lands on it,
  `store.landing`: line totals, calls, Waiting for you, stations, handover note, scan on behalf; per station only a call, a
  machine down, material and "nobody signed in", Owner answer F2). B-W2b-83: corrections of a report join Waiting for you (old →
  new counts, no name); the row opens its one record (who took the scan where the scan names one, why it is asked), read for that
  decision; a correction asks the API before the PIN pad, so its refusals come first; approve and refuse both sign.
  B-W2a-76: `floor/tasks/returns-in/` (SCR-180, `/floor/returnsin`: scan the RMA → parcel condition + photos → lines by serial/batch
  scan or tap → ONE receipt, photos onto it → grade per garment (suggestion = factory-domain suggestedOutcome; the office
  decides) → the inspection place scanned) and `floor/tasks/kits/` (SCR-181, `/floor/kits`: Send a kit = ticks by scan,
  held while incomplete, the DDT's facts, send + the DDT PDF full screen with Print; Receive back = bundles by scan,
  reject/scrapped with a REWORK reason, material back) on the floor routes `/purchasing/subcontracting/kits…`; both online
  only for the write; each view wraps its catalogues (+ reason-kit, photo-kit, shell for the PDF words) in WithMessages.
  B-W2b-67: `floor/tasks/clock/` (SCR-170, `/floor/clock`, tile `clock`, catalogue `floor-clock`, open with nobody signed in: a kiosk): your time today, Break, a badge scanned here clocks at once (POST /people/clock/scan), Forgot your badge, Clock out? with open work, closed in words while the ATTENDANCE gate is off (`GET /people/clock/tablet` asks it with nobody signed in). Offline the signed-in person's taps queue (`people.clock.record`); a badge at a kiosk waits sealed in `kept.ts` (AES-GCM, a key the browser will not give out; gone once sent; `store.kept`). The API's words are English: the screen composes its own from the fields. `sign-in/`: the crew (`CrewStrip`, in the frame through `frame.crew`; `store.crewStep`; `store.crewLeft` after the active one leaves), the welcome cards after a sign-in (`Welcome.tsx`, `arrival.ts`; `store.arriving`, `store.arrived`: handover note, Continue bundle). `enrol/`: the kiosk step with its honest check, the mode the office chose. `areas/admin/devices`: the enrol wizard picks the mode; a device's record changes it while nobody is signed in. Read aloud on the notice and the reason picker (`speechLang` of the language on screen).
  B-W2b-232: `floor/tasks/instructions/` (SCR-174 Spec & instructions, `/floor/instructions`, tile `instructions` (production.scan; sewing, cutting, packing, inspection; before Call for help), catalogue `floor-instructions`; on the APIs of B-W2b-214, -220, -226): For this work (the bundle the Operation screen hands over through `memory.ts offerInstructions`, the one running bundle by itself, a scan, the person's open bundles, "New for you" = `GET …/floor/mine`), the head (operation, version, New), Spec changed (`GET /production/work-orders/:id/spec/newer`, floor words from the facts: `model.ts newerLine`), How to do it = `view/MediaSteps.tsx` (the composed FloorMediaSteps: one step per screen, picture first, zoom pop-up, read aloud, the numbered strip), Spec for this size (`…/floor/spec`: measures, materials per garment, settings, routing), Seen (held until every step was on screen; online first, else queue `production.instruction.ack`; `memory.ts markSeen` keeps it per person and version), Report a spec problem (`POST /product/floor/change-requests` or queue `product.change.report`, the photo once the request has its id). `memory.ts` keeps the instructions, specs and banners read this visit and the photos and videos as blobs (memory only; another person forgets them). On Operation (`tasks/scans/instructions.ts`): `readWork` reads the instruction in force and the banner beside the steps, the card shows New instruction / Spec changed and the Instructions button, `startWork` opens a version whose Seen waits once per visit (FI9:01); StepsPanel draws each step's icon (`lib/production/instruction-icons.ts`). My work: `mywork/instructions-tile.tsx` "New instructions N" (FI9:02, `instructions/mine.ts useMine`). SCR-288: these parts on Operation and My work (made-up cases).
  B-W2b-308: `floor/tasks/move/` (SCR-177 Move & put away, `/floor/move`, tile `move` (inventory.transfer; warehouse; B-W2b-F37: after Pick & issue, the tree's order), catalogue `floor-move`; on B-W2b-292's API): Scan what you move (a lot, hide, roll or remnant label; Home's scan router at the warehouse opens it with the label; below it the person's put-aways, moves and quarantine moves, a row opens its card) → In your hands (`GET /inventory/putaway/scan`: item, quantity, where it lies, quality, the suggested bin; where from when it lies in several places; the DS QuantityPad for part of a lot, all by default) → Scan the place (the bin label is the confirmation: `POST /inventory/putaway` | `/inventory/bin-moves`, online first else queued `inventory.putAway` | `inventory.binMove` with the same body; a hold's quarantine move = `POST /inventory/tasks/:id/done {placeCode}` / queued `inventory.task.done`); the strip with two ticks and Undo for 2 minutes online (`…/bin-moves/:moveId/undo`). Offline: what the tablet read this visit opens "as of" (`api.ts keptHand`), a code never read moves on its label alone. Refusals in the screen's words: `mywork/warehouse/write.ts warehouseProblemOf` reads `refusal/<CODE>`, `warehouse/<CODE>`, `body/placeCode`, `…/toLocationId`. `floor/tasks/mywork/warehouse/` (SCR-089 `w2b-308-*`): My work at the warehouse is the task inbox (`entry.tsx` picks it by `modeOf`; `GET /inventory/tasks/inbox` through `use-inbox.ts`, live `inventory.warehouse_task_changed`, a fresher list behind Show; Next big, then the rest; Take / Give back / Done one tap, online first else queued; the main action opens Move (`move/handoff.ts`), Receive or Pick; a count is its tap). Home's My work and Move tiles count what waits (`useWarehouseCounts`).
  B-W2b-310: `floor/tasks/count/` (SCR-178 Count, `/floor/count`, tile `count` (inventory.counts.scan; warehouse; after Pick & issue), catalogue `floor-count`; on B-W2b-299's API): What to count (`GET /inventory/stock-counts/to-count`; a recount the person counted is held, never offered) or a bin scanned (`…/bin?placeCode=`, several counts → which one) → Scan every unit, blind (no expected quantity; a tag counts by its scan, a lot's label or a line without a tag on the DS QuantityPad; the units as a big numeral; amber "Already counted") → Bin done (`…/bins/:locationId`: missing / extra / short / over, "No difference.", the move note) → Finish bin (`…/finish`; recounts the rule asked). Units and the finish online first, else queued `inventory.count.scan` | `inventory.count.finishBin`; offline the units count on this tablet's copy, Bin done waits. My work's COUNT task opens it on its place (`store.openWith`). Pick & issue in depth: `floor/tasks/issue/picklist/` (SCR-384, `walk.*` in floor-issue): the walk by bin beside the list; a stop's scan issues from its place (queued `inventory.pick.issue` | `inventory.substitute.issue`, so the walk's stops pick offline); a PICK task opens its work order (`picklist/handoff.ts`). `floor/tasks/issue/kit/` (SCR-385, `kit.*`): the Kit action — place by a label's scan, "Kit complete" held by factory-domain `kitActions` (online only).
- The designer's wall (`lib/session/designer.ts` isDesigner; the server decides): a factory designer's box writes to the office until the
  conversation's own read says `contact: 'WRITE'` (no "Customer sees it"), their "Send the design" goes to the office (`toOffice` /
  `withOffice` of the read and the ask), and no link of a customer is ever shown to them. `lib/designer-contact/`: the ONE small menu of a
  contact (`ContactMenu`), the cards over the box, "Pass to <designer>" (`areas/_shared/record-thread/use-designer-wall.tsx`), every open
  contact (`OpenContacts`, People by customer). A design reaches a customer ONE way: `areas/_shared/design-look/` "Look and send…", then
  "Send to <customer>"; no page sends one without the look.
- "Chat" beside a worker's question (`lib/record-frame/chat-start.ts` `startOnFloor(record, ask)`): the box opens on "For the floor" and holds the
  question (`ComposerDraft.ask`); Send answers it on its basket (`areas/_shared/record-thread/api.ts answerFloorAsk`), never "Which work order?".
- The chat's box is ONE at every door (`lib/record-thread/composer/view/ComposerRow.tsx`): the reader is the tab that stands on it and the
  colour of the whole box (the customer by name · Office only · Floor; one reader: no tab), in it four controls: + · words · camera · voice.
  What must be answered before the words go stands above the tabs with the button that solves it (`AskBar`), never as a line under the box.
  The chat list names an order by what it is about (`chat-panel/model.ts` titleOf), the number and the brand beside it (`refOf`); one "New",
  one search, one row of filters. Ticks: one = sent, two = somebody of the other SIDE opened it (`seen`: the company; never who, never the floor).
  Every Send between the office and the customer waits TEN SECONDS on the server (`lib/record-thread/waiting.ts`, both doors: `/threads/…/replies/waiting`,
  `/portal/threads/…/messages/waiting`): its row "Goes in 7 s · Undo" (`card/view/WaitFoot.tsx`), the page asks the server to send when the time is
  over, Undo puts the words and files back into the box. Photos and files stand in the box first with their look (`AttachmentTray`); nothing goes by
  itself. Everybody deletes their own message for everyone; the owner reads what it said.
  "OK" · "Later" under somebody else's message (`lib/record-thread/oks.ts`, `card/view/OkPills.tsx`; one word per person, names in the office, counts on the
  floor); in the customer's chat the open questions stand as cards with a one-tap yes where a yes is one tap (`partner/{cards.ts,view/PartnerCards.tsx}`; no
  sum and no button for a reader without prices). A voice message plays at 1, 1.5 or 2 times.
  On a touch screen NOTHING stands beside a bubble: a finger held on a message opens its sheet (`card/{use-hold.ts,view/MessageSheet.tsx}`), at every door;
  its buttons stay in the page for a screen reader and a keyboard. A new act of a message goes into `menu.rows`, never beside the bubble.
  The worker's box (`src/floor/chat/view/{Composer,Answers}.tsx`): camera · words · hand · voice; the hand and "Problem" open the floor's ONE help window
  (`floor/basket/help/HelpWindow`), where a chat calls nobody a paper takes the hand's place.
  A photo or a voice taken with no network waits on the device (`src/floor/chat/media-kept.ts`, IndexedDB, at most 20) and goes with the next waiting
  text; a file the device lost says so and is never sent as an empty message.
  Big (`chat-panel/width.ts` BIG_FROM, `use-chat-panel.ts` `offersBig`; the office only): the list, the chat and its facts side by side in the page's
  place; the page under it is `inert` and keeps its state; another page puts the chat beside it. A slot in the facts gets `beside`.
- `src/areas/home/design-desk/` — the designer's day on one page: `work.ts` (pure: to draw, on the way, approved; a tile counts the cards of its part),
  `use-desk-send.ts` (a dropped design stands on the card until Send; Send = the file onto the order + the ONE ask of a design with a word to the office;
  Undo takes it back; a file for the worker = the basket's floor note + the answered ask), `view/{WorkCard,SideCards}.tsx`.
- An answer to a message for the floor in an order's chat goes to the floor (`composer/model` answersFloor; POST …/floor-notes with
  `replyToMessageId`: the server finds the work order and the basket); `message.floor.open` false: Send waits, said before the press.

## Rules
- An act a person takes back with one press: write it at once, then `useUndo().doneWithUndo({ message, undo })` (`src/lib/undo/`) — never a
  timer that sends later. Only for an act whose take-back the API has; its refusal (what stands on it, by name with the door) is said by
  the bar. While a window is open the bar stands inside the top one, above its buttons, and moves to the foot of the page when it closes
  (`src/lib/undo/windows.ts`): a page need not close its window first. ONE place for messages per shell (OfficeShell, PortalShell): no page
  mounts a `ToastProvider` (`toast-provider.vitest.test.ts`).
- A stop an act may pass: `src/lib/window-shell/view/DoItAnywayWindow.tsx`, one tick per stop, a reason only when a stop needs words
  (the domain's OVERRIDE_TICK_CODES, never a page's list). A window that asks its stops before the press draws each with `StopAnswer`.
- `FACTORY_API_URL` has NO fallback: without it `next dev`, `next build` and `next start` refuse to start
  (`next.config.ts`). Only `next typegen` loads without it. Never point it at a production API from this machine.
- The API client (`src/lib/api/client.ts`) is the only way to call the API. The browser calls `/api/<route>` (the route
  `src/app/api/[...path]/route.ts` passes it to `<FACTORY_API_URL>/<route>`, `lib/api/proxy.ts`; the session cookie
  stays first-party); a server component calls FACTORY_API_URL with the request's factory cookies only (`serverApi`).
  B-W2b-F57: both send the browser's address in X-Forwarded-For (`lib/api/forwarded.ts`: the received chain only from
  an edge in FACTORY_TRUSTED_PROXIES — unset locally, `private` on Railway, required there — then the peer; `src/proxy.ts`
  sets the received header aside on every request so Next.js writes the peer). A new server-side caller passes
  `forwardedFor: forwardedForOf(await headers())`. Unsafe methods send `x-csrf-token` (the `__Host-factory_csrf`
  cookie); office pages use `useOfficeApi()` (adds `x-factory-company`); link tokens only in `x-factory-link`. Errors are
  `ApiError` with a kind (`signed_out`, `step_up`, `forbidden`, `not_found`, …); show your own words, never the API's.
- Screens: a view `…/view/<Screen>.tsx` takes ONE typed view model and fetches nothing (`check-view-boundaries`); the
  page or a container loads data and maps it. Beside `view/`, `fixtures.ts` exports
  `designScreen = defineDesignScreen({ screen: 'SCR-…', title, view, cases })` with made-up data (never real business
  data); `/design` finds it by itself. A view's labels from a manifest are message keys; the view translates them.
- Navigation: `src/areas/<area>/nav.ts` exports `officeArea = { order, area }` (the DS `AreaNavArea`; labels are
  `shell:`-style message keys; each row's `permission` is the one its page's API needs; a page more rights open names them in
  `alsoOpens`, by row id, B-W2b-73: it gives no right; a row that needs a second right AS WELL names it in `alsoNeeds`, owr-b-2:
  the Finance price pages need pricelists.view AND `money.price`). The rail, sub-sidebar, crumbs,
  phone bottom bar and palette all read it; `officeNavFor(can)` filters it per person. A permission not yet declared in
  factory-domain must be in `PENDING_PERMISSIONS` (shell/nav/office-nav.ts) until its step declares it. `order` and the
  words are the approved tree's (`shell/nav/approved-tree.ts`, its W0–W2a part, checked whole by B-W2a-83: Admin is
  "Sistema" in Italian, Finance "Amministrazione", Plant 12 right above Admin 13); `shell/nav/navigation-map.vitest.test.ts`
  walks it against the rail, every overlay, the palette, RECORD_PAGES/LIST_PAGES (and every searchable record type's
  page), the floor tiles per mode and permission (the build's differences from the tree named there) and scan router, the
  link registry (`links/_nav/link-types.ts`: purpose × record type → link task page, else the link frame) and every "Area
  › Page" pointer in the catalogues. A page that ships adds its tree entry there.
- Views never import each other (`check-view-boundaries`): Office (`app/(office)`, `shell/{office,nav,switcher,palette}`,
  `areas`), Links (`app/(links)`, `shell/links`), Floor, Portal. Share through `src/lib`. No `@nexus/factory-db`.
- UI text: `messages/<locale>/<area>.json` (it, en), found by themselves; every key in both languages with the same
  `{placeholders}` (`check-i18n`). `useT('<area>')` in client code; plurals as `<key>_one` / `<key>_other` + `count`.
  Times are UTC from the API, shown in the site's zone (`lib/i18n/format.ts`, Europe/Rome by default).
- **The browser holds only the word lists somebody names, in the page's language** (`src/lib/i18n/word-lists.browser.ts`, `lists.tsx`; the server and the
  tests hold all). `WithMessages` names those a part draws with. **A file that reads words by itself** (`catalogueFor`, `messagesFor`, `CATALOGUE[…]`) says
  so at its top: `readsLists('change-log')` (`program-lists.ts`; a written name or a constant). The build reads that and the server names those lists in
  every page whose program imports the file (`page-lists-build.ts`), so a press finds its words, also when the network is gone. Never read words while a file
  loads, and never those of one fixed language (`CATALOGUE.en`, `…WordsFor('it')`): a page in the other one has not got them. A part that draws
  in another language (a label in its customer's) takes `useWordsIn(language, list)` (`words-in.ts`); a press that writes in one (a question to a customer)
  brings them before the act: `bringWordLists(language, lists)` (`bring.ts`). A list the floor draws belongs
  to `FLOOR_NAMESPACES` or `FLOOR_SHARED_LISTS` (`src/floor/tasks/routes.ts`): the phone holds them. `word-lists.vitest.test.ts` and
  `page-lists.vitest.test.ts` name the file that forgets; the console line `words: "…" was read before it came` turns the browser golden flow red.
- **No rule asks the top of the page what is inside** (`:root:has(…)`, `body:has(…)`, `.fw-office-body:has(…)`): each part that comes or goes would make the
  browser style the whole page again. For a rule that must also reach a window drawn at the body: the mark on the document, `[data-fw-door='office']`
  (`src/lib/door-mark`; its test refuses the others; `@media print` is free).
- A list whose rows open one kind of page names it with `<BringNext>` (`src/lib/next-page/`): its program and words come while the person reads.
- Italian register: the office says "tu", the portal and the link pages say "voi" (#1618). A key only portal or link pages
  read is written in voi in its own catalogue. A key office screens read too keeps the office's word, and its portal word goes
  in `messages/<locale>/outside-words.json` as `<namespace>.<key>` (fix-voi-2): the `(portal)` and `(links)` layouts set
  `ReaderProvider reader="outside"` (the design index does the same by the screen's folder), and every translator (`useT`,
  `useScopedT`, ds-parts) then reads the outside word over the shared one. English copies today's text, unless the portal's
  fact differs (its step-up code comes by e-mail, not from an app).
- A page never sets its own max-width: it fills the shell's main area (`.fw-office-main`, equal gutters). Inner parts (a
  search field, a text column in a card, a dialog) may; on wide screens use the width (more columns, two-column cards).
- Design system only: `@nexus/ui` primitives, components, patterns (the narrower `@nexus/ui/patterns/shell/index` for
  the rail); BottomBar, PdfViewer and QrCode from their own entry points (`@nexus/ui/components/<Name>/index`). No
  Tailwind. The DS parts that SPEAK (Modal, DetailModal, StepUpModal, ReviewChangesModal, EditModeBar, ConfirmPhraseField,
  DateField, DateTimeField, Textarea, Timeline, AsOf, FileRow … the list in the file) come from `src/lib/i18n/ds-parts`
  (B-W2b-18): the same DS part with its `labels` from `ds-words.json` in the page's language; a screen's own words win.
  The B-W2b-09 parts with their own entry point (CheckList, TraceTree, charts) take `labels={useDsWords().x}`. App CSS is layout only, with semantic `--nds-*` tokens (no raw colours). A server component never imports a
  DS barrel (it holds client components): render a client component.
- `import.meta.glob` (Turbopack and Vitest): a pattern outside the calling folder needs `base` (`{ base: '../../areas' }`
  with `'./*/nav.ts'`); the keys differ between the two, so read only the last path parts.
- `tsconfig.json` has `noUncheckedIndexedAccess: false`: tsc checks the DS source this app compiles, and the DS is not
  written for it. `vitest.config.ts` compiles the DS's JSX (`oxc`), as the Commerce web's does.
- Environment only as `process.env.FACTORY_…` (`scripts/factory/check-env-loader.mjs`).
  `FACTORY_FLOOR_NO_NETWORK_PAGE=off` (read per request, no build) takes the floor's one stored page (`src/floor/no-network`) off every device at its next
  load; its worker stays for the alarm and hears no request any more.
