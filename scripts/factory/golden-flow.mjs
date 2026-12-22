#!/usr/bin/env node
/**
 * golden-flow — RULE: the API golden flow (B-W1-06a: the first real order, a brand size run, from the customer to the
 * paid invoice) passes end to end THROUGH THE HTTP ROUTES on a loopback PostgreSQL 17, in a throwaway database built
 * from the migrations, with every provider FAKE (VIES, SES, R2, SDI, Sendcloud, print relay), and nothing of the run
 * stays on the server.
 *
 *   1. The server is FACTORY_PG_TEST_SERVER_URL (shell only, never a `.env`), else the local factory stack at
 *      127.0.0.1:5442. It must be loopback and run PostgreSQL 17 or newer (the same rules as run-pg-tests.mjs).
 *   2. Runs vitest on apps/factory-api/src/golden-flow/ with FACTORY_PG_TEST_RUN set to a fresh id: the file makes its
 *      own database (factory-db's migratedDatabase: factory_test_<run>_golden_…), seeds the base seeds into it and
 *      drops it. Each step of the flow is one test, in order; a step another lane still has to make reachable is an
 *      `it.todo` naming the reason.
 *   3. Prints the steps passed / todo / failed, then drops every factory_test_<run>_… database this run left behind
 *      (a crashed file), and only those: other worktrees share the server.
 *
 * Second suite (B-W2a-82): `node scripts/factory/golden-flow.mjs daily` runs only src/golden-flow/daily/ — the W2a day
 * (a second order by manual entry at a price list, partial shipment and backorder, a return with grading and a credit
 * note, an NCR from a failed inspection with rework, a count, a subcontract kit, a supplier invoice matched, the
 * month-end export and period lock) in its own throwaway database, the same rules. Without an argument the runner runs
 * the W1 golden flow exactly as before (the daily folder is left out).
 *
 * Third suite (B-W2b-36): `node scripts/factory/golden-flow.mjs followups` runs only src/golden-flow/followups/ — the
 * W2a follow-ups of W2b-0 (SHIPMENT, CUSTOMER_RETURN and SUPPLIER_RETURN moves, reason codes, the claim letter, the
 * caparra carried onto its invoice, a numbered hold, an NCR from picked defects, search and export, the month locks) in its
 * own throwaway database, the same rules. The default run leaves that folder out too.
 *
 * Fifth suite (B-W2b-150): `node scripts/factory/golden-flow.mjs quality` runs only src/golden-flow/quality/ — the W2b-2 records
 * that cross quality, stock, production, plant and safety (a lot from the dock to a cut piece, a cut order with a lay, the line's
 * checks and a final inspection, a hold by genealogy, an NCR to CAPA, a machine check, a safety year) in its own throwaway
 * database, the same rules. The default run leaves that folder out too.
 *
 * Sixth suite (B-W2b-202): `node scripts/factory/golden-flow.mjs portal` runs only src/golden-flow/portal/ — the W2b-3 portal
 * and link records that cross sales, purchasing, shipping, payments, quality and files (a customer, a tannery and a workshop
 * online, every link page, the partner wall on every route) in its own throwaway database, the same rules. The default run
 * leaves that folder out too.
 *
 * Seventh suite (B-W2b-273): `node scripts/factory/golden-flow.mjs product` runs only src/golden-flow/product/ — the W2b-4 product
 * and compliance records that cross styles, production, sales, purchasing, quality and the portal (a style from concept to release
 * with a change order, a sample round decided by the brand, a DoC and a label checked for a market, a recall) in its own throwaway
 * database, the same rules. The default run leaves that folder out too.
 *
 * Eighth suite (B-W2b-359): `node scripts/factory/golden-flow.mjs sales-depth` runs only src/golden-flow/sales-depth/ — the W2b-5
 * sales, planning, buying and stock records (an inquiry to a confirmed order with options and a credit check, a promise kept,
 * planned work to a workshop, a PO approved and received by scan, a count and a transfer, a return and a safety report) in its
 * own throwaway database, the same rules. The default run leaves that folder out too.
 *
 * Ninth suite (B-W2b-436): `node scripts/factory/golden-flow.mjs money-depth` runs only src/golden-flow/money-depth/ — the W2b-6
 * money, logistics and platform records (a cost sheet approved, an order packed by scan into cartons, held and released, shipped
 * with a pickup and the day's manifest, delivered with proof, invoiced with stamp duty, paid by a matched bank line and a Ri.Ba.
 * batch, a work order closed with its variances, cost of goods sold and the accountant's export, a person's data exported and
 * erased) in its own throwaway database, the same rules. The default run leaves that folder out too.
 *
 * Tenth suite (B-TH-102): `node scripts/factory/golden-flow.mjs threads` runs only src/golden-flow/threads/ — the threads plan's
 * flows (TH-1a: the orders sheet of two customers — pictures from small previews, the garment's label, Invoiced, the Customer
 * switcher, the honest file and the brand wall) in its own throwaway database, the same rules. The default run leaves that
 * folder out too.
 *
 * Eleventh suite (B-PR-36): `node scripts/factory/golden-flow.mjs production` runs only src/golden-flow/production/ — the production
 * plan's flow (two customers: urgency and the brand-slot rule, set back and lock, supervisors, notes and escalation, bulk approve
 * and asks, the files zip, a problem answered once, a hold and its resume, PP and size set decided for the customer and reversed,
 * the customer's news, the brand wall and the B-PR-10 sweep at the end) in its own throwaway database, the same rules. The default
 * run leaves that folder out too. Long: run it alone, nice, one worker.
 *
 * Twelfth suite (B-SA-089): `node scripts/factory/golden-flow.mjs sales-page` runs only src/golden-flow/sales-page/ — the sales page
 * plan's flow (two customers: Brand Alpha asks a size decrease and a design change of its private-label jacket, its own messages in
 * the order's conversation; the office answers from the order's door, picks the extra pieces' outcome and accepts; the work-order
 * change applied with Lower to the order; one system line, one bell item per person, a floor note with no names, the workshop
 * told, Still to do closed, who was told; a design change of our own collection's jacket held; at every step Brand Beta's people
 * and a person limited to Brand Beta get nothing of Alpha) in its own throwaway database, the same rules. The default run leaves
 * that folder out too. Long: run it alone, nice, one worker.
 *
 * Thirteenth suite (B-CP-022): `node scripts/factory/golden-flow.mjs money-wall` runs only src/golden-flow/money-wall/ — the customer
 * page plan's money-wall sweep (every persona — the Owner, an Accountant (prices), Sales worker, Production manager, Planner,
 * Administrator, Finance, the office Factory designer, Brand Alpha's Buyer, Designer, Production person and Viewer, Brand Beta's
 * Buyer — on every surface "as Sales worker" and "as Production manager": the API, the export, PDFs and files, attachments and
 * links, the audit and the dock timeline, live events, notifications, search; only the Owner gives a price role; the four blind
 * price acts; the brand wall inside it) in its own throwaway database, the same rules. The default run leaves that folder out too.
 *
 * Run: node scripts/factory/golden-flow.mjs [daily|followups|people|quality|portal|product|sales-depth|money-depth|threads|production|sales-page|money-wall] — exit 1 when a step fails or the server is not usable. The vitest
 * database guard needs FACTORY_DATABASE_URL (loopback, factory_test… or this worktree's database) on the command line
 * when the worktree has no apps/factory-api/.env.
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { tsImport } from 'tsx/esm/api'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const WORKSPACE = join(ROOT, 'apps/factory-api')
const FOLDER = 'src/golden-flow/'
// The second suite (B-W2a-82): its own folder; the default run leaves it out.
const DAILY = 'src/golden-flow/daily/'
// The third suite (B-W2b-36): the W2b-0 follow-ups; the default run leaves it out too.
const FOLLOWUPS = 'src/golden-flow/followups/'
// The fourth suite (B-W2b-72): the W2b-1 shift and month; the default run leaves it out too.
const PEOPLE = 'src/golden-flow/people/'
// The fifth suite (B-W2b-150): the W2b-2 quality, stock, production, plant and safety records; the default run leaves it out too.
const QUALITY = 'src/golden-flow/quality/'
// The sixth suite (B-W2b-202): the W2b-3 portal and link pages; the default run leaves it out too.
const PORTAL = 'src/golden-flow/portal/'
// The seventh suite (B-W2b-273): the W2b-4 product and compliance records; the default run leaves it out too.
const PRODUCT = 'src/golden-flow/product/'
// B-W2b-359: the eighth suite, the W2b-5 sales, planning, buying and stock records; the default run leaves it out too.
const SALES_DEPTH = 'src/golden-flow/sales-depth/'
// B-W2b-436: the ninth suite, the W2b-6 money, logistics and platform records; the default run leaves it out too.
const MONEY_DEPTH = 'src/golden-flow/money-depth/'
// B-TH-102: the tenth suite, the threads plan's flows; the default run leaves it out too.
const THREADS = 'src/golden-flow/threads/'
// B-PR-36: the eleventh suite, the production plan's flow; the default run leaves it out too.
const PRODUCTION = 'src/golden-flow/production/'
// B-SA-089: the twelfth suite, the sales page plan's flow; the default run leaves it out too.
const SALES_PAGE = 'src/golden-flow/sales-page/'
// B-CP-022: the thirteenth suite, the customer page plan's money-wall sweep; the default run leaves it out too.
const MONEY_WALL = 'src/golden-flow/money-wall/'
const SUITES = {
  w1: { folder: FOLDER, extra: ['--exclude', `${DAILY}**`, '--exclude', `${FOLLOWUPS}**`, '--exclude', `${PEOPLE}**`, '--exclude', `${QUALITY}**`, '--exclude', `${PORTAL}**`, '--exclude', `${PRODUCT}**`, /* B-W2b-359 */ '--exclude', `${SALES_DEPTH}**`, /* B-W2b-436 */ '--exclude', `${MONEY_DEPTH}**`, /* B-TH-102 */ '--exclude', `${THREADS}**`, /* B-PR-36 */ '--exclude', `${PRODUCTION}**`, /* B-SA-089 */ '--exclude', `${SALES_PAGE}**`, /* B-CP-022 */ '--exclude', `${MONEY_WALL}**`] },
  daily: { folder: DAILY, extra: [] },
  followups: { folder: FOLLOWUPS, extra: [] },
  people: { folder: PEOPLE, extra: [] },
  quality: { folder: QUALITY, extra: [] },
  // One file at a time: three files load the whole start data, and side by side on a small machine a step of it passes its 5 seconds.
  portal: { folder: PORTAL, extra: ['--maxWorkers=1'] },
  product: { folder: PRODUCT, extra: [] },
  // B-W2b-359
  'sales-depth': { folder: SALES_DEPTH, extra: [] },
  // B-W2b-436
  'money-depth': { folder: MONEY_DEPTH, extra: [] },
  // B-TH-102. END CHECK (fix wave 3c): the threads plan's seven flows run one after the other. In parallel (vitest takes one
  // worker per file on this machine) seven worlds migrate and seed at once, and the seed's transactions outlive their 5 s
  // (P2028): five files stopped in their setup and their 61 steps never ran.
  threads: { folder: THREADS, extra: ['--no-file-parallelism'] },
  // B-PR-36
  production: { folder: PRODUCTION, extra: ['--maxWorkers=1'] },
  // B-SA-089
  'sales-page': { folder: SALES_PAGE, extra: ['--maxWorkers=1'] },
  // B-CP-022
  'money-wall': { folder: MONEY_WALL, extra: ['--maxWorkers=1'] },
}
const suiteName = process.argv[2] ?? 'w1'
const suite = SUITES[suiteName]
if (!suite) {
  console.error(`golden-flow: unknown suite ${JSON.stringify(suiteName)} (w1, daily, followups, people, quality, portal, product, sales-depth, money-depth, threads, production, sales-page, money-wall)`)
  process.exit(2)
}
const VITEST = join(ROOT, 'node_modules/.bin/vitest')

const { testServerUrl } = await tsImport('../../packages/factory-db/src/testing/database.ts', import.meta.url)

if (!existsSync(join(WORKSPACE, suite.folder))) {
  console.error(`golden-flow: ${suite.folder} is missing in apps/factory-api`)
  process.exit(1)
}

const server = testServerUrl()
const run = randomBytes(4).toString('hex')
const root = new pg.Client({ connectionString: server.href })
await root.connect()
const reportDir = mkdtempSync(join(tmpdir(), 'factory-golden-flow-'))
const reportFile = join(reportDir, 'report.json')
let failed = false
try {
  const version = (await root.query('SHOW server_version')).rows[0].server_version
  if (!/^1[7-9]\.|^[2-9]\d\./.test(version)) throw new Error(`the server runs PostgreSQL ${version}; the factory needs 17`)
  console.log(`golden-flow: suite ${suiteName}, run ${run} on PostgreSQL ${version} at ${server.host}\n`)
  const result = spawnSync(VITEST, ['run', suite.folder, ...suite.extra, '--reporter=verbose', '--reporter=json', `--outputFile.json=${reportFile}`], {
    cwd: WORKSPACE,
    stdio: 'inherit',
    env: { ...process.env, FACTORY_PG_TEST_RUN: run },
  })
  if (result.status !== 0) failed = true
  if (existsSync(reportFile)) {
    const report = JSON.parse(readFileSync(reportFile, 'utf8'))
    const steps = report.testResults.flatMap((file) => file.assertionResults)
    const count = (status) => steps.filter((step) => step.status === status).length
    console.log(`\ngolden-flow: ${steps.length} step(s): ${count('passed')} passed, ${count('todo')} todo, ${count('failed')} failed, ${count('skipped') + count('pending')} skipped`)
    for (const step of steps.filter((entry) => entry.status === 'todo')) console.log(`  todo  ${step.title}`)
    for (const step of steps.filter((entry) => entry.status === 'failed')) console.log(`  FAIL  ${step.title}`)
  }
} catch (error) {
  console.error(`golden-flow: ${error.message}`)
  failed = true
} finally {
  rmSync(reportDir, { recursive: true, force: true })
  const left = (await root.query('SELECT datname FROM pg_database WHERE starts_with(datname, $1) ORDER BY 1', [`factory_test_${run}_`])).rows
  for (const { datname } of left) await root.query(`DROP DATABASE IF EXISTS "${datname}" WITH (FORCE)`)
  if (left.length > 0) console.log(`golden-flow: dropped ${left.length} database(s) the run left behind`)
  await root.end()
}
console.log(`\ngolden-flow: ${failed ? 'FAILED' : 'passed'}`)
process.exit(failed ? 1 : 0)
