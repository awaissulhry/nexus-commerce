import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Flow } from './flow'

/**
 * The stages of the one end-to-end W1 test (PLAN §4.7), in order. Each lives in `tests/golden-flow/<name>.ts` and
 * default-exports `defineStage({ proves, run })`. The runner (golden-flow.spec.ts) loads them by name: a stage of the
 * plan without its file is reported "not built yet"; a stage that cannot go through its screens yet says why in
 * `blocked` and does its part through the API instead (`run`), so the stages after it still run, and the report names it.
 */
export const PLAN_STAGES = [
  '01-customer',
  '02-style',
  '03-certificate',
  '04-cost',
  '05-quote',
  '06a-accept',
  '06b-deposit',
  '07-order',
  '08-buy',
  '09a-receive',
  '09b-cr6',
  '10-work-order',
  '11a-issue',
  '11b-cut',
  '12-scans',
  '13a-labels',
  '13b-release',
  '14-ship',
  '15-invoice',
  '16-close',
] as const

export interface StageSpec {
  /** What the stage proves, in the plan's words. */
  readonly proves: string
  /** Set when a part cannot go through the screens yet: why, and what `run` does instead. */
  readonly blocked?: string
  run(flow: Flow): Promise<void>
}

export function defineStage(spec: StageSpec): StageSpec {
  return spec
}

const DIR = fileURLToPath(new URL('../', import.meta.url))
const FILE = /^(\d{2}[a-z]?-[a-z0-9-]+)\.ts$/

/**
 * F-OP-218: stages that run right after a plan stage, in the same run (its world is warm): the order page's dock (th8-dock) after
 * 07-order. Each also runs alone on a fresh stack (`--stages th8-dock`): it makes the world it needs.
 * F-OP-129: the order page's end stage (th9-order-page) after 16-close — the W1 order is closed by then, so nothing of it moves
 * under the stage; it works on the seeded orders of P1 (as Brand Alpha) and one order it makes.
 */
// F-CP-158 (customer page plan C5, C7): the brand's one draft order (cp-portal-draft) after th9-order-page — the brand's Designer starts it,
// asks its factory designer, its Buyer sends it (keyboard only); alone on a fresh stack too (`--stages cp-portal-draft`).
// owr-s1-r5-5 (no-stops row 5): the design yes before Confirm (cp-design-yes) after cp-portal-draft — Sales sends the design on the brand's
// Sent order, its Buyer says yes in the portal's design window, Sales confirms and the order reads it approved; alone on a fresh stack too.
export const AFTER_STAGES: Readonly<Record<string, readonly string[]>> = Object.freeze({ '07-order': ['th8-dock'], '16-close': ['th9-order-page', 'cp-portal-draft', 'cp-design-yes', 'th10-serial'] })

/**
 * GitHub runs the flow in three parts beside each other (`--part 2/3`), each on a fresh stack of its own and with the end checks at its end:
 *   1  the plan's road, where a stage needs the one before it, with the order page's dock on it, and every stage that reads what the road
 *      made (`flow.state`: its customer, its order), wherever it stands: th1a-sheet;
 *   2  the stages after that road (AFTER_STAGES of 16-close): the order page's end stage alone takes a quarter of the whole time;
 *   3  every other stage. A new one is here by itself, so none is ever left out.
 * So a stage outside part 1 makes the world it needs on a fresh stack. Without `--part` all run one after the other.
 */
const readsTheRoad = (name: string): boolean => existsSync(`${DIR}${name}.ts`) && readFileSync(`${DIR}${name}.ts`, 'utf8').includes('flow.state')
export function partOf(name: string): 1 | 2 | 3 {
  if ((PLAN_STAGES as readonly string[]).includes(name) || AFTER_STAGES['07-order']!.includes(name) || readsTheRoad(name)) return 1
  return AFTER_STAGES['16-close']!.includes(name) ? 2 : 3
}
/** Of `--part n/3`: does this run hold the stage? No part asked: every stage. */
export const inPart = (part: string | undefined, name: string): boolean => !part || Number(part.split('/')[0]) === partOf(name)

/** The plan's stages and any other stage file of the folder, in name order; a stage of AFTER_STAGES right after its own. */
export function stageNames(): string[] {
  const files = readdirSync(DIR).map((name) => FILE.exec(name)?.[1]).filter((name): name is string => Boolean(name))
  const ordered = [...new Set<string>([...PLAN_STAGES, ...files])].sort()
  return ordered.flatMap((name) => [name, ...(AFTER_STAGES[name] ?? [])]) // F-OP-218
}

export type Loaded = { readonly kind: 'missing' } | { readonly kind: 'stage'; readonly stage: StageSpec }

export async function loadStage(name: string): Promise<Loaded> {
  const files = readdirSync(DIR)
  if (!files.includes(`${name}.ts`)) return { kind: 'missing' }
  const module = (await import(pathToFileURL(`${DIR}${name}.ts`).href)) as { default?: StageSpec }
  if (!module.default || typeof module.default.run !== 'function') throw new Error(`tests/golden-flow/${name}.ts does not default-export defineStage({ proves, run })`)
  return { kind: 'stage', stage: module.default }
}
