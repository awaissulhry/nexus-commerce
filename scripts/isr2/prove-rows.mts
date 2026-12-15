#!/usr/bin/env -S npx tsx
/**
 * ISR v2 (local build only) — P5 of `stack.sh prove`: the rows each seed says it wrote (isr2-seed.json `<part>.rows`)
 * are in the database, table by table, by id prefix; and no channel connection holds credentials.
 *
 *   npx tsx scripts/isr2/prove-rows.mts --url <nexus_isr2_test> --seed <isr2-seed.json>
 */
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { sheetFixtureDatabaseConfig } from '../ci/sheet-fixture-target.mjs'

const args = process.argv.slice(2)
const value = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined }
const seed = JSON.parse(readFileSync(value('--seed') ?? '', 'utf8'))
const client = new pg.Client(sheetFixtureDatabaseConfig(value('--url') ?? ''))
await client.connect()
const PREFIX: Record<string, string> = { base: 'isr2\\_b\\_%', inbound: 'isr2\\_in\\_%', stock: 'isr2\\_st\\_%', replenishment: 'isr2\\_re\\_%', fba: 'isr2\\_fba\\_%' }
let bad = 0
for (const part of ['base', 'inbound', 'stock', 'replenishment', 'fba']) {
  const s = seed[part]
  if (!s) { console.log(`   ✗ ${part}: not seeded`); bad++; continue }
  const diffs: string[] = []
  for (const [table, n] of Object.entries(s.rows as Record<string, number>)) {
    const got = (await client.query(`SELECT count(*)::int AS n FROM "${table}" WHERE "workspaceId" = $1 AND id LIKE $2`, [seed.workspace, PREFIX[part]])).rows[0].n
    if (got !== n) diffs.push(`${table} ${got}≠${n}`)
  }
  if (diffs.length) bad++
  console.log(`   ${diffs.length ? '✗' : '✓'} ${part} (seeded ${s.seededAt}): ${Object.keys(s.rows).length} tables${diffs.length ? ' · ' + diffs.join(', ') : ' match'} · counts ${JSON.stringify(s.counts)}`)
}
const cred = (await client.query(`SELECT count(*)::int AS n FROM "ChannelConnection" WHERE COALESCE("accessToken","refreshToken","ebayAccessToken","ebayRefreshToken","credentialsEnc") IS NOT NULL`)).rows[0].n
console.log(`   ${cred ? '✗' : '✓'} connections with credentials: ${cred} (expected 0)`)
if (cred) bad++
await client.end()
process.exit(bad ? 1 : 0)
