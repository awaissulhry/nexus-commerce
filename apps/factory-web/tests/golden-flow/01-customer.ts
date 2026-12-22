import { expect, type Locator /* cw fx10 */, type Page } from '@playwright/test'
import { openRecordChat, recordChatCard } from './_harness/ui' // owb-of-lm22 → owr-s1-4: the record's chat in the ONE chat panel
import { defineStage } from './_harness/stages'
import { answerOf, chooseFromMenu /* cw T.2 */, dialog, press, routerActivity } from './_harness/ui'
import { exactly /* ca T.3 */, startsWith /* cw T.2 */, words } from './_harness/words' // F-OP-218
import { seen } from './_harness/flow' // F-CP-112

/**
 * cw fx4: how many rows the grids of the page show now — the DISTINCT `row-id`s of `.ag-row[row-id]`, with no container class.
 * AG Grid 36 has no `.ag-center-cols-container` any more (it is `.ag-grid-scrolling-container`: the note in packages/ui
 * grid/editors/openGesture.ts), so a locator through it found nothing and waited its whole timeout; and a pinned column draws the
 * same row two or three times, so the rows are counted by their own ids. Seen on a running page: 8 rows, 8 ids, 0 by the old class.
 */
const shownRows = (page: Page): Promise<number> => page.locator('.ag-row[row-id]').evaluateAll((rows) => new Set(rows.map((row) => row.getAttribute('row-id'))).size)

// cw fx10: tick rows so that the tick HOLDS. The shared grid takes its ticks from the page's state each time the rows' data is new;
// a tick made in the same moment as a re-read of the rows (after a door: the rows, then their depth, then the unread counts — each
// one is new row data) is taken off again, and the bar then counts one less (the end check on 5b89a0befc: "1 selected" for two
// clicks). So: the rows are picked ONCE by their own ids (the grid does not keep its rows in the order on screen), a row is ticked
// only while its own box is not ticked, and the whole is tried again until the bar counts them. The box is the grid's own:
// `.ag-selection-checkbox` with its `input[type=checkbox]` inside (read from the failed run's page).
const tickRows = async (scope: Page | Locator, count: number, said: Locator): Promise<void> => {
  const ids = (await scope.locator('.ag-row[row-id]:has(.ag-selection-checkbox)').evaluateAll((rows) => Array.from(new Set(rows.map((row) => row.getAttribute('row-id') ?? ''))))).filter((id) => id !== '').slice(0, count)
  expect(ids.length, 'the rows to tick').toBe(count)
  await expect(async () => {
    for (const id of ids) {
      const box = scope.locator(`.ag-row[row-id="${id}"] .ag-selection-checkbox`).first()
      if (!(await box.locator('input[type="checkbox"]').first().isChecked({ timeout: 5_000 }))) await box.click({ timeout: 5_000 })
    }
    await expect(said.first()).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 60_000 })
}

/**
 * owr-s2-10 / owr-s2-18 (look C-O12; prototype rec.js custBody people): the People & addresses tab shows the design's faces; the full
 * People table (each person's e-mail, what they get, portal, personal data, Add contact) lives in ONE closed "More: every person with
 * e-mail, portal and personal data" (the DS Disclosure, a <details>). Opens it when it is closed; a second call leaves it open.
 */
const openPeopleMore = async (page: Page): Promise<void> => {
  const fold = page.locator('details.fw-ca-more').filter({ has: page.getByText(words('customer-people')('faces.more'), { exact: true }) }).first()
  await seen(fold, 60_000)
  if ((await fold.getAttribute('open')) === null) await fold.locator('summary').first().click()
  await expect(fold).toHaveAttribute('open', '')
}

/** The customer of the first order (made up): an Italian brand that sells under its own label. */
export const CUSTOMER = {
  legalName: 'Marchio Esempio Golden S.r.l.',
  vatNumber: '01234560009',
  sdiCode: 'GFC0DE1',
  orders: { name: 'Anna Golden', email: 'acquisti@marchio-golden.example.com' },
  invoices: { name: 'Bruno Golden', email: 'amministrazione@marchio-golden.example.com' },
}

export default defineStage({
  proves: 'Italian B2B customer with tax identity; VIES proof (fake): an Italian VAT number is not a VIES question, and the screen says so; the customer page opens on All orders (rows=all, one document, no loop), New order and its lines open in place, Clear all goes back to All orders, a docked order shows its own Files (N) in the chat head’s ⋮ (F-CP-112); the customers list’s six tiles count the orders by group and a pressed tile shows exactly the customers the band counts (owr-s2-10b); on the Work tab a tile shows exactly its count, the design bar says Most urgent first, ticked rows show the bar with words and Ask production opens with Needs an answer ticked, nothing written (cw T.2); on Quotes & incoming the band shows, a door opens exactly its count, Sort ▾ says Most urgent first, one ticked row shows at most 3 acts and More ▾ with words, nothing written (cq T.2); the Overview shows its sentence and a tile of its orders by group opens Work on exactly the orders it counts, nothing written (co T.3); People & addresses opened at #addresses shows its section, and People (in the tab’s More) lists the two contacts with what each gets by e-mail, nothing written (ca T.3); the payment terms set with Change terms… (the band’s More actions) on Terms & requirements, #party-hold in view and Commercial terms naming them, nothing written (ct T.3)',
  async run(flow) {
    const sales = await flow.desk('sales')
    const { page } = sales

    const party = await flow.step('sales makes the brand in the one window "New brand": its name and its tax details; it becomes customer + brand with a short code of its own', async () => {
      const N = words('new-brand')
      await sales.go('/sales/customers')
      // "New brand…" is the list's one main button, beside "More" (areas/parties/_shared/view PartiesListView). It opens ONE window for the
      // brand, its person and a login (areas/sales/customers/new-brand). Here the brand alone: its people come in the contacts step below.
      await press(page.locator('.fw-pty').getByRole('button', { name: exactly(words('parties')('customers.new.action')) }).first())
      const form = dialog(page)
      await expect(form).toBeVisible()
      await form.getByRole('textbox', { name: N('name.BRAND'), exact: true }).fill(CUSTOMER.legalName)
      // The tax details wait in the fold; their fields show once the kind of customer for tax is chosen.
      await press(form.locator('summary').filter({ hasText: N('more') }))
      await expect(form.getByRole('textbox', { name: 'VAT number', exact: true })).toHaveCount(0)
      await form.getByRole('combobox', { name: 'Tax mode', exact: true }).selectOption('IT_B2B')
      await form.getByRole('textbox', { name: 'VAT number', exact: true }).fill(CUSTOMER.vatNumber)
      await form.getByRole('textbox', { name: 'Codice fiscale', exact: true }).fill(CUSTOMER.vatNumber)
      await form.getByRole('textbox', { name: 'SDI recipient code', exact: true }).fill(CUSTOMER.sdiCode)
      const made = await answerOf(page, 'POST', /^\/parties\/new-customer$/, () => press(form.getByRole('button', { name: N('go.BRAND'), exact: true })))
      // No person was typed: no login, and nothing to send.
      expect(made.login).toBeNull()
      // The window closes and says what is made; its name opens the record.
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 })
      await press(page.getByRole('link', { name: CUSTOMER.legalName, exact: true }).first())
      await page.waitForURL(/\/sales\/customers\/[0-9a-f-]{36}/)
      expect(page.url()).toContain(made.party.id as string)
      await flow.shot(page, 'customer-made')
      return (await flow.read(page, `/parties/${made.party.id}`)).party as Record<string, any>
    })
    flow.state.party = { id: party.id, code: party.code }
    expect(party.roles).toEqual(expect.arrayContaining(['CUSTOMER', 'BRAND']))

    // ---- T.2 (customers list, cl lane) → owr-s2-10b / owr-s2-32 (the design's face, prototype rec.js custList): the "All customers"
    // card on top holds six tiles of the customers' orders by group. A tile COUNTS ORDERS (the band read's `orders`); pressed, it shows
    // the customers with an order in that group — exactly the band read's `customers` for it. The count bar says the order in plain
    // words ("Most urgent first"; Sort ▾ lives in More › Search, filters and views). A step that writes nothing (one navigation, two
    // address writes). F1 (browser run 4, 46671614175): it waited for the old Sort button and the old band of 7 doors.
    await flow.step('the customers list: Most urgent first, the six tiles of the customers’ orders by group, a pressed tile shows the customers the band counts, then leaves', async () => {
      const CL = words('customers-list')
      const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      // The page's band read (GET /parties?…&band=true): the server's own counts per group, never summed from the rows.
      const bandRead = page.waitForResponse((entry) => {
        const url = new URL(entry.url())
        return entry.request().method() === 'GET' && url.pathname.replace(/^\/api/, '') === '/parties' && url.searchParams.get('band') === 'true' && entry.ok()
      }, { timeout: 60_000 })
      await sales.go('/sales/customers')
      const { band } = (await (await bandRead).json()) as { band: { groups: ReadonlyArray<{ group: string; customers: number; orders: number | null }> } }
      const groupOf = (group: string) => band.groups.find((entry) => entry.group === group) ?? { group, customers: 0, orders: 0 }
      await expect(page.getByText(CL('sort.needs'), { exact: true }).first()).toBeVisible()
      const top = page.getByRole('region', { name: new RegExp(`^(${escape(CL('band.label.all'))}|${escape(CL('band.label.yours'))})$`) })
      const tiles = top.getByRole('group', { name: CL('lean.tiles'), exact: true }).locator('button[aria-pressed]')
      const GROUPS = ['NOT_SENT', 'NOT_STARTED', 'IN_PRODUCTION', 'READY', 'SHIPPED', 'DONE'] as const
      await expect(tiles).toHaveCount(GROUPS.length)
      const tileOf = (group: string) => tiles.filter({ has: page.locator('.fw-oc-tile-l', { hasText: exactly(CL(`lean.group.${group}`)) }) })
      // Each tile says its group's orders, as the band read counts them.
      for (const group of GROUPS) await expect(tileOf(group).locator('.fw-oc-tile-n')).toHaveText(String(groupOf(group).orders ?? 0))
      const picked = GROUPS.find((group) => groupOf(group).customers > 0) ?? GROUPS[GROUPS.length - 1]
      const customers = groupOf(picked).customers
      await press(tileOf(picked))
      await expect(page).toHaveURL(new RegExp(`[?&]work=${picked}(&|$)`))
      await expect(tileOf(picked)).toHaveAttribute('aria-pressed', 'true')
      await expect(top.getByRole('button', { name: exactly(CL('lean.showAll')) })).toBeVisible()
      // The customers the band counted = the count bar's words = the rows the press shows (the grid passes through 0 rows first: polled).
      await expect(page.getByText(CL('lean.count', { count: customers }), { exact: true }).first()).toBeVisible({ timeout: 30_000 })
      await expect.poll(() => shownRows(page), { timeout: 60_000 }).toBe(Math.min(customers, 50))
      await flow.shot(page, 'customers-band-door')
      // A second press leaves: the list as it was.
      await press(tileOf(picked))
      await expect(page).not.toHaveURL(/[?&]work=/)
      await expect(tileOf(picked)).toHaveAttribute('aria-pressed', 'false')
    })

    // fx-12 (the Owner's test server, 2026-11-19: the customer page asked its tabs ~480 times each): the page opens and rests —
    // over 10 s one document, the Work tab's one address write, a handful of the router's requests; never a loop.
    await flow.step('the customer page rests: over 10 s a handful of navigations at most (no loop)', async () => {
      const seen = await routerActivity(page, 10_000, () => sales.go(`/sales/customers/${party.id}`))
      const said = seen.lines.join('\n')
      expect(seen.documents, said).toBe(1)
      expect(seen.navigations, said).toBeLessThanOrEqual(5)
      // fx-13: a production build prefetches each visible link once (many addresses, once each); a loop asks ONE address again and again.
      expect(seen.mostOneAddress, said).toBeLessThanOrEqual(3)
      await expect(page).toHaveURL(new RegExp(`tab=work.*party=${party.id}`))
      // F-CP-112 (customer page plan C1, F-CP-101): the customer page opens on All orders — the entry address written once, rows=all.
      await expect(page).toHaveURL(/[?&]rows=all(&|$)/)
      expect(page.url()).not.toMatch(/[?&]status=all(&|$)/)
      // F-CW-201 (lead settle S16): … most urgent first — the default order written beside the default view, in the same ONE write.
      await expect(page).toHaveURL(/[?&]sort=urgent(&|$)/)
    })

    // F-OP-218 (order page plan N4; 11-dock §0, §3.4; D11): the customer page's dock is the same ONE card as the order page's — the pick
    // band inside it; All of <customer> read only, with its Head and the foot "Read only. Write in: [<customer> (general)]".
    // tw- T.3 (W2.1, Z4) → owr-s1-4 (4.2) / owr-s1-13 (the ONE chat panel; prototype chat.js chatConversation): the page's chat is the
    // panel's card, its head back · title · Search · ⋮; the pick's threads are the "Chat of" group at the top of the head's ⋮ (Thread
    // tools), one row per thread. F1 (local run r1, 2026-12-01): it looked for the old pick title in the head and found none.
    await flow.step('the customer page’s chat: the pick in the head’s ⋮ (Chat of); All of <customer> with its Head and its read-only foot', async () => {
      const P = words('parties')
      const OD = words('orders')
      const HEAD = words('record-thread-head')
      const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      // The step opens its own page (it no longer leans on the step before it having left the page there).
      await sales.go(`/sales/customers/${party.id}?tab=work`)
      await openRecordChat(page) // owb-of-lm22: the chat is closed on arrival (owb-of-lm16); a person opens it with the band's Chat
      const card = recordChatCard(page) /* owr-s1-4: the panel's card */
      await expect(card).toHaveCount(1, { timeout: 60_000 })
      const tools = card.getByRole('button', { name: HEAD('more.label'), exact: true }).first()
      await seen(tools, 60_000)
      const allWords = P('customers.work.dock.all', { customer: CUSTOMER.legalName })
      await chooseFromMenu(tools, page.getByRole('menuitemcheckbox', { name: new RegExp(`^(?:✓\\s*)?${escape(allWords)}`) })) // the row in use starts with the DS's "✓"
      await expect(page).toHaveURL(/[?&]dock=all/)
      await expect(card.locator('.fw-rth.fw-aoc-head')).toBeVisible()
      await expect(card.locator('.fw-rt-foot')).toContainText(`${P('customers.work.dock.readOnly')}. ${OD('record.dock.writeIn')}`)
      await expect(card.locator('.fw-rt-foot').getByRole('button', { name: P('customers.work.dock.general', { customer: CUSTOMER.legalName }), exact: true })).toBeVisible()
      await flow.shot(page, 'customer-dock-all')
    })

    // F-CT-527 (customer page › Terms & requirements, ct-w2 W2.3; Z8): the payment terms have ONE editor — Change terms… on Terms &
    // requirements (the Edit window no longer carries them): a term of the library (the base seed's BB30FM), PATCH …/commercial-terms.
    await flow.step('payment terms on Terms & requirements: Change terms… picks a term of the library', async () => {
      await sales.go(`/sales/customers/${party.id}?tab=terms#party-commercial`)
      // owr-s2-39b step 5 (look round 7 C-O10d; the Owner's D12 rule): Commercial terms draws no act of its own in the design, so
      // Change terms… is a line of the band's ONE More actions menu on the Terms tab (under its heading "Commercial terms").
      await chooseFromMenu(
        page.getByRole('button', { name: words('parties')('record.more'), exact: true }).first(),
        page.getByRole('menuitem', { name: 'Change terms…', exact: true }),
      )
      await dialog(page).getByRole('combobox', { name: 'Payment terms', exact: true }).selectOption({ label: 'BB30FM · Bank transfer 30 days end of month' })
      // ct-fx2: BB30FM asks no share on the order, so a new quote would carry NO deposit (quoteDefaultsOf: terms with no order
      // share → none) — the later stages (06a accept, 06b TD02, 07 order, 10 release) read the deposit the sales settings gave
      // before (30 %). The customer's own default deposit keeps it: 30 %.
      await dialog(page).getByRole('textbox', { name: 'Default deposit %', exact: true }).fill('30')
      await answerOf(page, 'PATCH', /^\/parties\/[0-9a-f-]+\/commercial-terms$/, () => press(dialog(page).getByRole('button', { name: 'Save terms', exact: true })))
      await expect(page.getByText('Commercial terms saved.', { exact: false }).first()).toBeVisible()
    })

    // ---- co T.3 (customer page › Overview, co-w1 / co-w2; 15-steps T.3) → owr-s2-32 step 7 (look C-O10b; prototype rec.js:214): the
    // Overview on the seeded customer, WRITING NOTHING — its ONE sentence in the lead card's answer line ("Where <customer> stands",
    // `.fw-so-where`); the six tiles of its orders by group inside that card ("The orders of <customer>, by group", the same tiles as
    // the Work tab's card): a tile (found by its group word) opens Work on exactly its orders (`phase=`), the sheet shows the count the
    // tile said; back to the Overview; what stops the customer is a list by its name when something does.
    await flow.step('the Overview: its sentence; a tile of the orders by group opens Work on exactly its orders (phase=, the count it says); back; what stops the customer is a named list (nothing written)', async () => {
      const P = words('parties')
      const CL = words('customers-list')
      const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const P1 = await flow.seedId('party:P1')
      await sales.go(`/sales/customers/${P1}?tab=overview`)
      // The sentence: the lead card's ONE answer line (the record kit's `.fw-pt-answer.is-lead` inside `.fw-so-where`).
      const sentence = page.locator('.fw-so-where .fw-pt-answer.is-lead')
      await seen(sentence, 60_000)
      await expect(sentence).toHaveCount(1)
      // The tiles: a group named by its catalogue words; a tile with orders is a button (aria-pressed) whose label is its group word.
      const tilesOf = () => page.getByRole('group', { name: exactly(P('customers.work.card.tiles')) })
      const group = tilesOf()
      await seen(group, 60_000)
      const PHASES = ['NOT_SENT', 'NOT_STARTED', 'IN_PRODUCTION', 'READY', 'SHIPPED', 'DONE'] as const
      const tileOf = (within: Locator, phase: string) => within.locator('.fw-oc-tile').filter({ has: page.locator('.fw-oc-tile-l', { hasText: exactly(CL(`lean.group.${phase}`)) }) })
      let picked: { readonly phase: string; readonly count: number } | null = null
      for (const phase of PHASES) {
        const tile = tileOf(group, phase)
        await expect(tile, phase).toHaveCount(1)
        const count = Number(((await tile.locator('.fw-oc-tile-n').innerText()) || '0').replace(/\D/g, '') || '0')
        if (count > 0 && picked === null) picked = { phase, count }
      }
      expect(picked, 'the seeded customer has an order in a group of the tiles').not.toBeNull()
      const { phase, count } = picked!
      await press(tileOf(group, phase))
      // The door: the Work tab on exactly that group's orders (its entry adds the lock and every order, once); the tile pressed there.
      await expect(page).toHaveURL(new RegExp(`[?&]phase=${phase}(&|$)`), { timeout: 30_000 })
      await expect(page).toHaveURL(/[?&]tab=work(&|$)/)
      await expect(tileOf(tilesOf(), phase)).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 })
      // The sheet passes through 0 rows first: polled, never one read.
      await expect.poll(() => shownRows(page), { timeout: 60_000 }).toBe(count)
      await flow.shot(page, 'customer-overview-group-door')
      // Back: the Overview again, with its sentence.
      await page.goBack()
      await expect(page).toHaveURL(/[?&]tab=overview(&|$)/, { timeout: 30_000 })
      await seen(page.locator('.fw-so-where .fw-pt-answer.is-lead'), 60_000)
      // What stops the customer: a list by its name (its role and its catalogue word) — drawn only when something stops it.
      const stops = page.getByRole('list', { name: new RegExp(`^${escape(P('customers.overview.strip.label', { customer: '@@' })).replace('@@', '.+')}$`) })
      if ((await stops.count()) > 0) await expect(stops.getByRole('listitem').first()).toBeVisible()
      await flow.shot(page, 'customer-overview')
    })
    // ---- end co T.3

    await flow.step('addresses: registered office + invoices; the warehouse for deliveries', async () => {
      await sales.go(`/sales/customers/${party.id}?tab=addresses`)
      // F-CA-W1 (ca-w1, Z22): with no address yet, the Addresses head says "Add the registered office" (the Owner's picture).
      await press(page.getByRole('button', { name: 'Add the registered office', exact: true }).first())
      let form = dialog(page)
      await form.getByRole('checkbox', { name: 'Deliveries', exact: true }).uncheck()
      await form.getByRole('checkbox', { name: 'Default delivery address' }).uncheck()
      await form.getByRole('textbox', { name: 'Street and number', exact: true }).fill('Via del Marchio 5')
      await form.getByRole('textbox', { name: 'CAP', exact: true }).fill('50100')
      await form.getByRole('textbox', { name: 'City', exact: true }).fill('Firenze')
      await form.getByRole('textbox', { name: 'Province', exact: true }).fill('FI')
      await answerOf(page, 'POST', /^\/parties\/[0-9a-f-]+\/addresses$/, () => press(form.getByRole('button', { name: 'Add address' })))
      await expect(page.getByText('Address added.').first()).toBeVisible()

      await press(page.getByRole('button', { name: 'Add address', exact: true }).first())
      form = dialog(page)
      await form.getByRole('textbox', { name: 'Name', exact: true }).fill('Magazzino')
      await form.getByRole('textbox', { name: 'Street and number', exact: true }).fill('Via del Deposito 9')
      await form.getByRole('textbox', { name: 'CAP', exact: true }).fill('50019')
      await form.getByRole('textbox', { name: 'City', exact: true }).fill('Sesto Fiorentino')
      await form.getByRole('textbox', { name: 'Province', exact: true }).fill('FI')
      await form.getByRole('checkbox', { name: 'Default delivery address' }).check()
      await answerOf(page, 'POST', /^\/parties\/[0-9a-f-]+\/addresses$/, () => press(form.getByRole('button', { name: 'Add address' })))
    })

    await flow.step('contacts: orders (Anna) and invoices (Bruno)', async () => {
      await sales.go(`/sales/customers/${party.id}?tab=people`) // the step opens its own page (never leans on the step before it)
      await openPeopleMore(page) // F1 (local run r1-a3): Add contact is in the People table, inside the tab's closed "More"
      await press(page.getByRole('button', { name: 'Add contact' }).first())
      let form = dialog(page)
      await form.getByRole('textbox', { name: 'Name', exact: true }).fill(CUSTOMER.orders.name)
      await form.getByRole('textbox', { name: 'Email', exact: true }).fill(CUSTOMER.orders.email)
      await answerOf(page, 'POST', /^\/parties\/[0-9a-f-]+\/contacts$/, () => press(form.getByRole('button', { name: 'Add contact' })))
      await expect(page.getByText('Contact added.').first()).toBeVisible()

      await openPeopleMore(page)
      await press(page.getByRole('button', { name: 'Add contact' }).first())
      form = dialog(page)
      await form.getByRole('textbox', { name: 'Name', exact: true }).fill(CUSTOMER.invoices.name)
      await form.getByRole('textbox', { name: 'Email', exact: true }).fill(CUSTOMER.invoices.email)
      await form.getByRole('checkbox', { name: /^Orders/ }).uncheck()
      await form.getByRole('checkbox', { name: /^Invoices/ }).check()
      await answerOf(page, 'POST', /^\/parties\/[0-9a-f-]+\/contacts$/, () => press(form.getByRole('button', { name: 'Add contact' })))
      await flow.shot(page, 'addresses-contacts')
    })

    // ---- ca T.3 (customer page › People & addresses; 15-steps T.3): a door to #addresses shows the Addresses section in view; People
    // lists the two contacts just added, each with what it gets by e-mail (the mail rule's words). A step that writes nothing. Its parts
    // are found by their role and their catalogue word: the Kit's section is a region named by its title, People's list is named
    // "People of <customer>", each person a list item.
    await flow.step('People & addresses: #addresses shows its section; People lists Anna and Bruno with what each gets by e-mail (nothing written)', async () => {
      const P = words('parties')
      const C = words('customer-people')
      // Nothing is written: no change reaches the customer, its contacts or addresses, an address check, the portal or a profile.
      const written: string[] = []
      const onRequest = (request: import('@playwright/test').Request) => {
        const path = new URL(request.url()).pathname
        if (request.method() !== 'GET' && /\/(parties|sales\/delivery-addresses|partners|sales\/mtm)(\/|$)/.test(path)) written.push(`${request.method()} ${path}`)
      }
      page.on('request', onRequest)
      await sales.go(`/sales/customers/${party.id}?tab=people#addresses`)
      const addresses = page.getByRole('region', { name: P('address.title'), exact: true })
      await seen(addresses, 60_000)
      await expect(addresses).toHaveCount(1)
      await expect(addresses).toBeInViewport({ timeout: 30_000 })
      // The People table is in the tab's closed "More" (owr-s2-10): opened after the Addresses check (it pushes Addresses down).
      await openPeopleMore(page)
      const people = page.getByRole('list', { name: exactly(C('people.listLabel')) })
      await seen(people, 60_000)
      const anna = people.getByRole('listitem').filter({ hasText: CUSTOMER.orders.name })
      const bruno = people.getByRole('listitem').filter({ hasText: CUSTOMER.invoices.name })
      await expect(anna).toHaveCount(1)
      await expect(bruno).toHaveCount(1)
      // Anna is the Orders contact (the oldest with an e-mail): quotes and confirmations go to her; Bruno gets the invoices.
      await expect(anna).toContainText(C('gets.QUOTES_AND_CONFIRMATIONS'))
      await expect(bruno).toContainText(C('gets.INVOICES_AND_REMINDERS'))
      await expect(bruno).not.toContainText(C('gets.QUOTES_AND_CONFIRMATIONS'))
      await flow.shot(page, 'people-addresses')
      page.off('request', onRequest)
      expect(written, 'nothing was written').toEqual([])
    })
    // ---- end ca T.3

    await flow.step('VIES: the tax tab says an Italian number is not a VIES question (EU numbers outside Italy only)', async () => {
      await sales.go(`/sales/customers/${party.id}?tab=tax`)
      // F-CT-518 (ct-w2 W2.2): the old tax tab opens Terms & requirements; its Tax identity section says it in ONE quiet line.
      await expect(page.getByText('VIES is not needed: it checks EU VAT numbers outside Italy.')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Check VIES' })).toHaveCount(0)
      await flow.shot(page, 'tax-vies')
    })

    // ---- ct T.3 (customer page › Terms & requirements, ct-t; 15-steps T.3): the Hold door lands on the Hold section in view, and the
    // answer line names the payment terms the "Change terms…" step above set (the base seed's BB30FM, its English name). A step that
    // writes nothing. Its parts are found by the id the tab draws (`#party-hold`) and the Commercial terms region; selectors from the code.
    await flow.step('Terms & requirements: #party-hold shows the Hold section in view; Commercial terms names the payment terms (nothing written)', async () => {
      // Nothing is written: no change reaches the customer, its terms, holds, requirements or carrier account.
      const written: string[] = []
      const onRequest = (request: import('@playwright/test').Request) => {
        const path = new URL(request.url()).pathname
        if (request.method() !== 'GET' && /\/(parties|customer-carrier-accounts)(\/|$)/.test(path)) written.push(`${request.method()} ${path}`)
      }
      page.on('request', onRequest)
      await sales.go(`/sales/customers/${party.id}?tab=terms#party-hold`)
      const hold = page.locator('#party-hold')
      await seen(hold, 60_000)
      await expect(hold).toHaveCount(1)
      await expect(hold).toBeInViewport({ timeout: 30_000 })
      // owr-s2-32 W / owr-s2-39b (look C-O10d; prototype rec.js:238-243): no answer line on the tab any more — Commercial terms says
      // the terms in its row of facts, "How it pays" first (F1, local run r1-a4: it looked for the old `#answer`).
      const commercial = page.getByRole('region', { name: 'Commercial terms', exact: true })
      await seen(commercial, 30_000)
      await expect(commercial.getByRole('definition').filter({ hasText: 'Bank transfer 30 days end of month' })).toHaveCount(1, { timeout: 30_000 })
      await flow.shot(page, 'terms-hold')
      page.off('request', onRequest)
      expect(written, 'nothing was written').toEqual([])
    })
    // ---- end ct T.3

    // ---- F-CP-112 (customer page plan C2a, F-CP-104 / F-CP-113): New order from the band opens in place — the customer held (no
    // Change), Add the lines opens the New order page's own editor in a large window — with no document and no address written.
    await flow.step('New order opens in place on the customer page: the customer held (no Change), its lines in a large window, no navigation', async () => {
      const P = words('parties')
      const O = words('orders')
      await sales.go(`/sales/customers/${party.id}?tab=work`)
      await expect(page).toHaveURL(/[?&]rows=all(&|$)/)
      const at = new URL(page.url())
      const activity = await routerActivity(page, 4_000, async () => {
        await press(page.getByRole('button', { name: P('customers.band.newOrder'), exact: true }).first())
        const form = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: O('newOrder.addLines'), exact: true }) }).last()
        await seen(form, 30_000)
        // The customer is the page's: picked on open, no search, no Change.
        await expect(form.getByText(CUSTOMER.legalName).first()).toBeVisible({ timeout: 30_000 })
        await expect(form.getByRole('button', { name: O('newOrder.change'), exact: true })).toHaveCount(0)
        await expect(form.getByRole('textbox', { name: O('newOrder.customer'), exact: true })).toHaveCount(0)
        await press(form.getByRole('button', { name: O('newOrder.addLines'), exact: true }))
        // The lines window: the New order page's own editor (Discard · Confirm order) over the Work tab.
        const lines = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: O('newOrder.confirm'), exact: true }) }).last()
        await seen(lines, 30_000)
      })
      const said = activity.lines.join('\n')
      expect(activity.documents, said).toBe(0)
      expect(activity.writes, said).toBe(0)
      expect(new URL(page.url()).pathname, said).toBe(at.pathname)
      await flow.shot(page, 'customer-new-order-lines-window')
      // Nothing typed: the window closes without asking and nothing is made.
      await page.keyboard.press('Escape')
      const ask = page.getByRole('dialog', { name: O('newOrder.discardAsk.title') })
      if (await ask.isVisible().catch(() => false)) await press(ask.getByRole('button', { name: O('newOrder.discard'), exact: true }))
      await expect(page.getByRole('dialog').filter({ has: page.getByRole('button', { name: O('newOrder.confirm'), exact: true }) })).toHaveCount(0, { timeout: 15_000 })
      expect(((await flow.read(page, `/sales/orders?partyId=${party.id}&limit=5`)).orders as unknown[]).length).toBe(0)
    })

    // ---- F-CP-112 (F-CP-102): Clear all goes back to the customer page's own default — All orders (rows=all) — not Open orders.
    await flow.step('Clear all on the customer page goes back to All orders (rows=all), the terms gone', async () => {
      const S = words('orders-sheet')
      await sales.go(`/sales/customers/${party.id}?tab=work&rows=all&atRisk=true&invoiced=NONE`)
      await expect(page).toHaveURL(/[?&]atRisk=true/)
      await press(page.getByRole('button', { name: S('chips.clearAll'), exact: true }).first())
      await expect(page).not.toHaveURL(/[?&](atRisk|invoiced)=/, { timeout: 15_000 })
      await expect(page).toHaveURL(/[?&]rows=all(&|$)/)
      expect(page.url()).not.toMatch(/[?&]rows=open(&|$)/)
    })

    // ---- F-CP-112 (F-CP-111): a row of a customer's orders docks that order — its thread and its own files (the order's set).
    // tw- T.3 (W2.1): the files line went; the head's Files icon says "Files (N)", N = the order's Files tab's count.
    await flow.step('the dock’s Files icon: a row of a customer’s orders docks the order with its own files count', async () => {
      const HEAD = words('record-thread-head')
      const P1 = await flow.seedId('party:P1')
      const SO1 = await flow.seedId('sales:SO1')
      await sales.go(`/sales/customers/${P1}?tab=work`)
      const row = page.locator(`.ag-row[row-id="${SO1}"]`).first()
      await seen(row, 60_000)
      // cw-fx1: the Work tab's row no longer shows Status beside the dock (it is chip 1 of Where it is; Status waits in Customise).
      // Promised is in every set of the Work tab's columns; the click lands on the cell's own padding (top left), off the date's
      // link, so it is the row's click: it docks the order and navigates nowhere.
      await row.locator('.ag-cell[col-id="promised"]').first().click({ position: { x: 6, y: 6 } })
      // The dock is that order's (the address keeps what the dock shows: `dock=SalesOrder.<id>`), never the customer's general thread.
      await expect(page).toHaveURL(new RegExp(`[?&]dock=SalesOrder\\.${SO1}(&|$)`), { timeout: 30_000 })
      await openRecordChat(page) // owb-of-lm22: the chat is closed on arrival (owb-of-lm16)
      const card = recordChatCard(page) /* owr-s1-4: the panel's card */
      await expect(card).toHaveCount(1, { timeout: 60_000 })
      // owr-s1-13 (look r8; prototype chat.js chatConversation): in the chat panel Files is a row of the head's ⋮ (Thread tools), no
      // icon of its own (F1, local run r1-a5: it waited for the old `.fw-rth-files` button). "Files (N)" — the order's own set (a priced
      // file is counted apart, never named): look only, nothing opened; the menu is closed with Escape.
      const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const tools = card.getByRole('button', { name: HEAD('more.label'), exact: true }).first()
      await seen(tools, 60_000)
      const files = page.getByRole('menuitem', { name: new RegExp(`^${escape(HEAD('files.label', { count: 7 })).replace('7', '\\d+')}$`) })
      await expect(async () => {
        if (!(await files.isVisible())) await tools.click()
        await expect(files).toBeVisible({ timeout: 3_000 })
      }).toPass({ timeout: 60_000 })
      await flow.shot(page, 'customer-dock-order-files')
      await page.keyboard.press('Escape')
      await expect(files).toHaveCount(0, { timeout: 15_000 })
      await expect(card.locator('.fw-rtf-chip, .fw-rtf-line')).toHaveCount(0)
    })
    // ---- end F-CP-112

    // ---- cw T.2 (customer Work tab, W1–W3): the tab's own things on the seeded customer — a band door, the tab's order, the bar of
    // ticked rows, Ask production. Found by role and by catalogue word; NOTHING is written (the note window is closed with Escape).
    await flow.step('the Work tab: a band door opens exactly its count, the order says "Most urgent first", ticked rows show the bar with words, Ask production opens with "Needs an answer" ticked (nothing written)', async () => {
      const P = words('parties')
      const S = words('orders-sheet')
      const D = words('sales-orders-depth')
      const N = words('production-notes')
      const L = words('lists')
      const P1 = await flow.seedId('party:P1')
      await sales.go(`/sales/customers/${P1}?tab=work`)
      // The entry writes the tab's own order beside its default view, and the design bar says it in words (owr-s2-34, look C-O10a:
      // "Orders · N orders … Most urgent first"; Sort ▾ lives behind the band's More actions › Search, sort and views).
      await expect(page).toHaveURL(/[?&]sort=urgent(&|$)/, { timeout: 30_000 })
      await seen(page.locator('.fw-so-dbar-sort').filter({ hasText: exactly(S('sort.urgent')) }), 60_000)
      // cw fx4: the rows by their own ids (shownRows above) — never through a container class of the grid.
      await seen(page.locator('.ag-row[row-id]'), 60_000)
      const all = await shownRows(page)
      expect(all, 'the seeded customer has an order').toBeGreaterThan(0)
      // A tile of the card (the first group that holds an order) shows exactly its count of orders; pressed again: all orders.
      // owr-s2-10c / -34 (prototype rec.js ordersGrid): the card's six tiles "The orders of <customer>, by group" (lib/orders-sheet
      // OfficeTiles), each number in `.fw-oc-tile-n`; a tile with orders is a button (aria-pressed).
      const doors = page.getByRole('group', { name: exactly(P('customers.work.card.tiles')) }).locator('button[aria-pressed]')
      await seen(doors, 30_000)
      let door = doors.first()
      let count = 0
      for (let index = 0; index < (await doors.count()); index += 1) {
        const held = Number((await doors.nth(index).locator('.fw-oc-tile-n').first().innerText()).replace(/\D/g, ''))
        if (held > 0) {
          door = doors.nth(index)
          count = held
          break
        }
      }
      expect(count, 'the seeded customer has an order in a group of the band').toBeGreaterThan(0)
      await press(door)
      await expect(door).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 })
      await expect(page).toHaveURL(/[?&]phase=[A-Z_]+(&|$)/)
      await expect.poll(() => shownRows(page), { timeout: 60_000 }).toBe(count)
      await flow.shot(page, 'customer-work-band-door')
      await press(door)
      await expect(page).not.toHaveURL(/[?&]phase=/, { timeout: 30_000 })
      await expect.poll(() => shownRows(page), { timeout: 60_000 }).toBe(all)
      // Tick rows (two when the customer has two): the bar shows its acts WITH WORDS, then More ▾.
      const boxes = page.locator('.ag-row .ag-selection-checkbox')
      const ticked = Math.min(2, await boxes.count())
      expect(ticked, 'a row to tick').toBeGreaterThan(0)
      // cw fx10: ticked so that the tick holds (tickRows above) — a single click per row lost one tick in an end check.
      await tickRows(page, ticked, page.getByText(L('selected', { count: ticked }), { exact: true }))
      const ask = page.getByRole('button', { name: S('bar.ask'), exact: true }).first()
      await expect(ask).toContainText(S('bar.ask'))
      await expect(page.getByRole('button', { name: D('list.setPriority', { count: ticked }), exact: true }).first()).toContainText(D('list.setPriority', { count: ticked }))
      await seen(page.getByRole('button', { name: S('bar.more'), exact: true }), 30_000)
      await flow.shot(page, 'customer-work-bar')
      // Ask ▾ › Ask production about N…: production's Note window, "Needs an answer" ticked; Escape closes it and nothing is written.
      const written: string[] = []
      const onRequest = (request: import('@playwright/test').Request) => {
        if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/production/notes')) written.push(request.url())
      }
      page.on('request', onRequest)
      await chooseFromMenu(ask, page.getByRole('menuitem', { name: startsWith(S('bar.askProduction', { count: ticked })) }))
      const note = page.getByRole('dialog', { name: S('bar.askProductionTitle', { count: ticked }), exact: true })
      await seen(note, 30_000)
      await expect(note.getByRole('checkbox', { name: startsWith(N('needsAnswer.label')) }).first()).toBeChecked()
      await expect(note.getByText(S('bar.askProductionThen'), { exact: true })).toBeVisible()
      await flow.shot(page, 'customer-work-ask-production')
      await page.keyboard.press('Escape')
      await expect(note).toHaveCount(0, { timeout: 15_000 })
      page.off('request', onRequest)
      expect(written, 'nothing was written').toEqual([])
    })
    // ---- end cw T.2

    // ---- cq T.2 (customer page › Quotes & incoming, W1–W3): the tab's own things on the seeded customer — the band "Before an order",
    // a door's number = the rows it opens, Sort ▾ Most urgent first, one ticked quote's bar (at most 3 acts + More ▾, each with words).
    // Found by role and by catalogue word; NOTHING is written (Escape leaves; no write reaches a quote, a request, a thread or a task).
    await flow.step('Quotes & incoming: the band shows, a door opens exactly its count, Sort ▾ says "Most urgent first", one ticked row shows at most 3 acts and More ▾ with words (nothing written)', async () => {
      const B = words('before-order')
      const P = words('parties')
      const Q = words('sales')
      const S = words('orders-sheet')
      const L = words('lists')
      const P1 = await flow.seedId('party:P1')
      const written: string[] = []
      const onRequest = (request: import('@playwright/test').Request) => {
        const path = new URL(request.url()).pathname
        if (request.method() !== 'GET' && /\/(sales\/(quotes|inquiries|order-requests)|threads|partners|tasks)(\/|$)/.test(path) && !/\/(pictures|unread)$/.test(path)) written.push(`${request.method()} ${path}`)
      }
      page.on('request', onRequest)
      await sales.go(`/sales/customers/${P1}?tab=quotes`)
      // The band: "Before an order · <customer>", its doors in life order, each a filter tile (a button) with its number.
      // F-CQ-B: the doors are the design system's filter tiles in a named group (they were links in a list); each number keeps `.fw-bo-count`.
      const band = page.getByRole('region', { name: startsWith(B('band.title')) })
      await seen(band, 60_000)
      const doors = band.getByRole('group', { name: B('band.pipeline'), exact: true }).getByRole('button')
      await seen(doors, 30_000)
      await flow.shot(page, 'customer-quotes-band')
      // A door that holds something (the seeded customer has its quotes): the lists below show exactly its count of rows.
      let door = doors.first()
      let count = 0
      for (let index = 0; index < (await doors.count()); index += 1) {
        const held = Number((await doors.nth(index).locator('.fw-bo-count').first().innerText()).replace(/\D/g, ''))
        if (held > 0) {
          door = doors.nth(index)
          count = held
          break
        }
      }
      expect(count, 'the seeded customer has something before an order').toBeGreaterThan(0)
      await door.click()
      await expect(page).toHaveURL(/[?&]group=[A-Z_]+(&|$)/, { timeout: 30_000 })
      // cw fx4 (the same cause as the Work step above; this step's own locator, nothing else of it touched): the rows by their ids.
      await expect.poll(() => shownRows(page), { timeout: 60_000 }).toBe(count)
      await flow.shot(page, 'customer-quotes-door')
      // The same door again: everything again (the address without the door, one replace).
      await door.click()
      await expect(page).not.toHaveURL(/[?&]group=/, { timeout: 30_000 })
      // The Quotes section: Sort ▾ says "Most urgent first".
      const quotes = page.getByRole('region', { name: P('customers.quotesTab.quotes'), exact: true })
      await seen(quotes, 30_000)
      const sort = quotes.getByRole('combobox', { name: S('sort.label'), exact: true })
      await expect(sort).toHaveValue('urgent', { timeout: 30_000 })
      await expect(sort.locator('option:checked')).toHaveText(Q('list.sort.urgent'))
      // One ticked quote: the bar shows at most 3 acts, each with words, and More ▾ (with its word) when there are more.
      const boxes = quotes.locator('.ag-row .ag-selection-checkbox')
      await seen(boxes, 60_000)
      // cw fx10: the same tick that holds as the Work step's (tickRows above; the same grid, the same shape).
      await tickRows(quotes, 1, quotes.getByText(L('selected', { count: 1 }), { exact: true }))
      const bar = quotes.locator('.fw-many-bar')
      await seen(bar, 30_000)
      const more = bar.getByRole('button').filter({ hasText: B('acts.more') })
      const acts = bar.getByRole('button').filter({ hasNotText: B('acts.more') })
      const shown = await acts.count()
      expect(shown, 'at most 3 acts on the bar').toBeLessThanOrEqual(3)
      for (let index = 0; index < shown; index += 1) expect((await acts.nth(index).innerText()).trim(), 'each act says what it does').not.toBe('')
      // A role that changes none reads one line instead (never an empty bar).
      if (shown === 0) await expect(bar.getByText(B('acts.noAct'), { exact: true })).toBeVisible()
      if ((await more.count()) > 0) await expect(more.first()).toHaveAttribute('aria-label', new RegExp(B('acts.moreLabel', { count: 0 }).replace('0', '\\d+')))
      await flow.shot(page, 'customer-quotes-bar')
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 15_000 })
      page.off('request', onRequest)
      expect(written, 'nothing was written').toEqual([])
    })
    // ---- end cq T.2

    const saved = (await flow.read(page, `/parties/${party.id}`)).party
    expect(saved).toMatchObject({ code: party.code, legalName: CUSTOMER.legalName })
    expect(saved.contacts.map((contact: Record<string, any>) => contact.email).sort()).toEqual([CUSTOMER.orders.email, CUSTOMER.invoices.email].sort())
    await flow.settle()
  },
})
