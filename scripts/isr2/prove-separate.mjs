/**
 * ISR v2 (local build only) — proves that a second stack (stack.sh, ISR2_DB …) is separate: ONE write through its API shows
 * in its own database and not in the shared one. The shared database is only read, in a read-only transaction.
 *
 *   node scripts/isr2/prove-separate.mjs --api http://127.0.0.1:8094 --smoke <smoke.json> --own nexus_isr2_gate_test
 */
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import pg from 'pg'

const value = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined }
const api = new URL(value('--api')), own = value('--own'), SHARED = 'nexus_isr2_test'
if (!['127.0.0.1', 'localhost'].includes(api.hostname) || api.port === '8096') throw new Error('--api must be the second stack on this Mac')
if (!/^nexus_isr2_\w+_test$/.test(own)) throw new Error('--own must be nexus_isr2_<name>_test')
const smoke = JSON.parse(readFileSync(value('--smoke'), 'utf8'))
const W = 'nexus_legacy_workspace', ID = 'isr2_in_ship_po_2026_0412', mark = `separate-${randomBytes(6).toString('hex')}`

const jar = new Map()
async function call(path, init = {}) {
  const res = await fetch(new URL(path, api), { ...init, headers: { 'Content-Type': 'application/json', 'x-nexus-workspace-id': W, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...init.headers } })
  for (const line of res.headers.getSetCookie()) { const [pair] = line.split(';'); const at = pair.indexOf('='); jar.set(pair.slice(0, at), pair.slice(at + 1)) }
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${JSON.stringify(body).slice(0, 200)}`)
  return body
}
async function marked(database) {
  const c = new pg.Client({ connectionString: `postgresql://postgres@127.0.0.1:55460/${database}` })
  await c.connect()
  try {
    await c.query('BEGIN READ ONLY')
    await c.query(`SELECT set_config('nexus.workspace_id', $1, true)`, [W])
    return Number((await c.query(`SELECT count(*) FROM "InboundShipment" WHERE id = $1 AND notes = $2`, [ID, mark])).rows[0].count)
  } finally { await c.query('ROLLBACK'); await c.end() }
}

let csrf = (await call('/api/auth/csrf')).csrfToken
await call('/api/auth/login', { method: 'POST', headers: { 'x-nexus-csrf': csrf }, body: JSON.stringify({ email: smoke.email, password: smoke.password }) })
csrf = (await call('/api/auth/csrf')).csrfToken
const read = () => call(`/api/fulfillment/inbound/${ID}`)
const before = (await read()).notes ?? null
const save = async (notes) => call(`/api/fulfillment/inbound/${ID}`, { method: 'PATCH', headers: { 'x-nexus-csrf': csrf }, body: JSON.stringify({ notes, expectedVersion: (await read()).version }) })
await save(mark)
const here = await marked(own), there = await marked(SHARED)
await save(before)
console.log(`mark ${mark}: ${own} ${here} (expected 1), ${SHARED} ${there} (expected 0)`)
if (here !== 1 || there !== 0) { console.error('✗ NOT SEPARATE'); process.exit(1) }
console.log('✓ SEPARATE')
