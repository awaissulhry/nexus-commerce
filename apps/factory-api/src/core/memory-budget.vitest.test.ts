import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { CLIENT_HEAP_BOUND_MB, DEFAULT_CLIENT_CAPACITY, ENGINE_HEAP_BOUND_MB, INNER_LANE_CONNECTIONS, PLAN_CACHE_HEAP_BOUND_MB } from '@nexus/factory-db'
import { DATABASE_POOL } from '../env'
import { ROUTES_BOOT_TIMEOUT_MS } from '../testing/timeouts'

/**
 * Every process fits under its heap limit on the live server, with its database engine and every client it may keep. The sum counts
 * what the program holds before the first client as well, so that a growing schema or new routes turn this test red first.
 *
 * Every part is measured: the start of the program here (testing/start-memory.ts, in a process of its own), the engine, its
 * query plans and one client in factory-db (client.ts names the bounds and the tests that hold them). When this fails after
 * the schema or the routes grew: find what grew (nearly all of the API's start is the descriptions of its requests and
 * answers), or raise the limit in infra/factory/server/compose.yml if the server's memory allows it. Never the share of air.
 */
const AIR = 0.15

const WORKSPACE = fileURLToPath(new URL('../..', import.meta.url))
const COMPOSE = fileURLToPath(new URL('../../../../infra/factory/server/compose.yml', import.meta.url))

/** The heap limit the live server gives a service, in MB: `--max-old-space-size` in its own block of compose.yml. */
function heapLimitOf(service: string): number {
  const block = readFileSync(COMPOSE, 'utf8').split(/^(?= {2}\S)/m).find((part) => part.startsWith(`  ${service}:`))
  const limit = /^ +NODE_OPTIONS: '--max-old-space-size=(\d+)'$/m.exec(block ?? '')
  if (!limit) throw new Error(`${service} has no NODE_OPTIONS '--max-old-space-size=…' of its own in compose.yml`)
  return Number(limit[1])
}

/** What the program holds before any database client, in MB. */
async function startOf(program: 'api' | 'background'): Promise<number> {
  const args = ['--expose-gc', '--max-old-space-size=6144', '--import', 'tsx', 'src/testing/start-memory.ts', program]
  const run = promisify(execFile)(process.execPath, args, { cwd: WORKSPACE, env: { ...process.env, NODE_OPTIONS: '' } })
  // `background` ends with exit code 2 (no mode given), which execFile reports as an error that carries the output.
  const { stdout, stderr } = await run.catch((error: { stdout: string; stderr: string }) => error)
  const heap = /^heap (\d+)$/m.exec(stdout)
  if (!heap) throw new Error(`the ${program} did not start: ${stderr.slice(-2000)}`)
  return Number(heap[1])
}

describe('a process with its engine and every client it may keep fits under its heap limit', () => {
  it.each([
    ['api', ['factory-api'], 1_200],
    ['background', ['factory-worker', 'factory-scheduler'], 500],
  ] as const)('%s', async (program, services, light) => {
    const start = await startOf(program)
    // 885 and 303 on 2026-12-29; 1,851 and 432 without core/light-schemas, which would fit too, and nobody would see that it is off.
    expect(start, 'core/light-schemas is off, or no longer the first import?').toBeLessThan(light)
    // A program that measured next to nothing did not load: the sum below would pass for the wrong reason.
    expect(start).toBeGreaterThan(100)
    const most = start + ENGINE_HEAP_BOUND_MB + PLAN_CACHE_HEAP_BOUND_MB + DEFAULT_CLIENT_CAPACITY * CLIENT_HEAP_BOUND_MB
    for (const service of services) {
      const limit = heapLimitOf(service)
      expect(most, `${service}: ${start} MB at the start + ${ENGINE_HEAP_BOUND_MB} MB engine + ${PLAN_CACHE_HEAP_BOUND_MB} MB query plans + ${DEFAULT_CLIENT_CAPACITY} × ${CLIENT_HEAP_BOUND_MB} MB, of ${limit} MB less ${AIR * 100}%`).toBeLessThanOrEqual(limit * (1 - AIR))
    }
  }, ROUTES_BOOT_TIMEOUT_MS)
})

/** PostgreSQL's own default (compose.yml sets no other), less the three it keeps for its administrator. */
const DATABASE_ALLOWS = 100 - 3
/** For the migrations, the backup, a second copy of each program during a restart, and a person who looks. */
const DATABASE_SPARE = 0.5

describe('the connections of all processes fit in what the database allows', () => {
  it('each pool with its inner lane, and as much again to spare', () => {
    expect(readFileSync(COMPOSE, 'utf8')).not.toMatch(/max_connections/)
    const api = DATABASE_POOL.api + INNER_LANE_CONNECTIONS
    const background = DATABASE_POOL.background + INNER_LANE_CONNECTIONS
    expect(api + 2 * background, `API ${api} + worker and scheduler ${background} each`).toBeLessThanOrEqual(DATABASE_ALLOWS * DATABASE_SPARE)
  })
})
