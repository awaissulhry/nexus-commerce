import { test } from '@playwright/test'
import { endChecks } from './golden-flow/_harness/checks'
import { Flow } from './golden-flow/_harness/flow'
import { inPart, loadStage, PLAN_STAGES, stageNames } from './golden-flow/_harness/stages'

/**
 * The one end-to-end W1 test (PLAN §4.7, B-W1-06): one brand size-run order, from a new customer to a paid invoice and a
 * CLOSED order, through the real screens, with every outside service FAKE. Three kinds of browser context: the office
 * (one per person), the links (the customer, the supplier) and the floor (enrolled tablets). The stages are the files of
 * tests/golden-flow/ (NN-name.ts), run in name order in one browser; a stage of the plan without its file is reported
 * "not built yet", a stage that says it is blocked does its part through the API and is reported with its reason. The
 * end checks close the run: an audit row for every write, the stock ledger reconciles, DDT and invoice numbers have no
 * gap, floor answers carry no cost, margin or price, link answers carry prices only of the party's own document.
 *
 * Run it with `node scripts/factory/browser-golden-flow.mjs` (it starts the stack and the web on a fresh database).
 */

/** One part of three (`--part 2/3`): the other parts' stages are not of this run, so none is counted as skipped. */
const part = process.env.FACTORY_BGF_PART || undefined
const only = new Set((process.env.FACTORY_BGF_STAGES ?? '').split(',').map((name) => name.trim()).filter(Boolean))
let flow: Flow

test.describe.configure({ mode: 'serial' })

test.beforeAll(async ({ browser }) => {
  flow = await Flow.open(browser)
  await endChecks.before(flow)
})

test.afterAll(async () => {
  await flow?.close()
})

for (const name of stageNames().filter((stage) => inPart(part, stage))) {
  test(name, async () => {
    test.skip(only.size > 0 && !only.has(name), 'not in --stages')
    const loaded = await loadStage(name)
    if (loaded.kind === 'missing') {
      test.info().annotations.push({ type: 'missing', description: `${name} is not built yet` })
      test.skip(true, `${name}: not built yet`)
      return
    }
    if (!(PLAN_STAGES as readonly string[]).includes(name)) test.info().annotations.push({ type: 'extra', description: 'not a stage of PLAN §4.7' })
    if (loaded.stage.blocked) test.info().annotations.push({ type: 'blocked', description: loaded.stage.blocked })
    test.info().annotations.push({ type: 'proves', description: loaded.stage.proves })
    flow.stage = name
    try {
      await loaded.stage.run(flow)
    } finally {
      flow.save()
    }
  })
}

// ── B-TH-302 (threads plan TH-1a): the Orders sheet of two customers and the brand wall's DOM scan, on the W1 world ──
if (inPart(part, 'th1a-sheet')) test('th1a-sheet', async () => {
  test.skip(only.size > 0 && !only.has('th1a-sheet'), 'not in --stages')
  const { default: stage } = (await import('./golden-flow/th1a-sheet')) as { default: { proves: string; run: (flow: Flow) => Promise<void> } }
  test.info().annotations.push({ type: 'extra', description: 'TH-1a: not a stage of PLAN §4.7' }, { type: 'proves', description: stage.proves })
  flow.stage = 'th1a-sheet'
  try {
    await stage.run(flow)
  } finally {
    flow.save()
  }
})
// ── end B-TH-302 ──

// ── B-TH-227 (threads plan TH-1b): a request like an e-mail from customer A's portal to a quote draft, behind the brand wall ──
if (inPart(part, 'th1b-request')) test('th1b-request', async () => {
  test.skip(only.size > 0 && !only.has('th1b-request'), 'not in --stages')
  const { default: stage } = (await import('./golden-flow/th1b-request')) as { default: { proves: string; run: (flow: Flow) => Promise<void> } }
  test.info().annotations.push({ type: 'extra', description: 'TH-1b: not a stage of PLAN §4.7' }, { type: 'proves', description: stage.proves })
  flow.stage = 'th1b-request'
  try {
    await stage.run(flow)
  } finally {
    flow.save()
  }
})
// ── end B-TH-227 ──

// ── B-TH-284 / B-TH-247 / B-TH-254 (threads plan TH-7, TH-4, TH-5): customer files, the customer sheet and projects, behind the brand
// wall; each runs alone on a fresh stack (`--stages th7-files`) or after th1b-request in the same run (the two brands made once) ──
type ThreadsStage = { default: { proves: string; blocked?: string; run: (flow: Flow) => Promise<void> } }
const THREADS_STAGES: readonly (readonly [string, string, () => Promise<ThreadsStage>])[] = [
  ['th7-files', 'TH-7', () => import('./golden-flow/th7-files') as Promise<ThreadsStage>],
  ['th4-sheet', 'TH-4', () => import('./golden-flow/th4-sheet') as Promise<ThreadsStage>],
  ['th5-projects', 'TH-5', () => import('./golden-flow/th5-projects') as Promise<ThreadsStage>],
  // ---- B-TH-281 (threads plan TH-6): the record pages on the record frame — customer A's portal order and claim with the docked
  // conversation, the office's order and quote with the docked thread and R-ACT, customer B and a supplier behind the brand wall
  ['th6-records', 'TH-6', () => import('./golden-flow/th6-records') as Promise<ThreadsStage>],
  // ---- end B-TH-281
  // A product without a price on a new order: said in words, typed in one window over the order, taken back with Undo.
  ['first-price', 'the first price', () => import('./golden-flow/first-price') as Promise<ThreadsStage>],
  // The customer says yes on the phone: the office writes it down, and the order is made as from their own link.
  ['yes-by-phone', 'a yes on the phone', () => import('./golden-flow/yes-by-phone') as Promise<ThreadsStage>],
  // A customer puts a design on one product of a confirmed order; after the print it is news to the office.
  ['line-design', 'a design on one product', () => import('./golden-flow/line-design') as Promise<ThreadsStage>],
  // The shop's products come in, the import is taken back, the corrected file comes in like new.
  ['shop-import', 'the shop import and its way back', () => import('./golden-flow/shop-import') as Promise<ThreadsStage>],
  // A customer's yes to a design is taken back by the office, with Undo, and asked anew.
  ['design-yes-back', 'a yes is taken back', () => import('./golden-flow/design-yes-back') as Promise<ThreadsStage>],
  // Goods that nobody ordered come into stock with one press, and their price is written afterwards.
  ['first-truck', 'the first truck', () => import('./golden-flow/first-truck') as Promise<ThreadsStage>],
  // The customer's portal on a phone, measured: every button of its bars is on the screen and free.
  ['phone-frame', 'the portal on a phone', () => import('./golden-flow/phone-frame') as Promise<ThreadsStage>],
  // The head of the floor with the red Help, measured: no jump moves it off the screen.
  ['floor-head', 'the floor on a phone', () => import('./golden-flow/floor-head') as Promise<ThreadsStage>],
  // Somebody is hurt and who said "I am coming" does not arrive: the last of the floor, for a call stands on every page of it.
  ['floor-hurt', 'nobody arrives', () => import('./golden-flow/floor-hurt') as Promise<ThreadsStage>],
]
for (const [name, slice, load] of THREADS_STAGES.filter(([stage]) => inPart(part, stage))) {
  test(name, async () => {
    test.skip(only.size > 0 && !only.has(name), 'not in --stages')
    const { default: stage } = await load()
    test.info().annotations.push({ type: 'extra', description: `${slice}: not a stage of PLAN §4.7` }, { type: 'proves', description: stage.proves })
    if (stage.blocked) test.info().annotations.push({ type: 'blocked', description: stage.blocked })
    flow.stage = name
    try {
      await stage.run(flow)
    } finally {
      flow.save()
    }
  })
}
// ── end B-TH-284 / B-TH-247 / B-TH-254 ──

test('end checks', async () => {
  test.skip(only.size > 0 && !only.has('end-checks'), 'not in --stages')
  flow.stage = 'end-checks'
  await endChecks.after(flow)
})
