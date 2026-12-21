import { randomUUID } from 'node:crypto'
import { openFactoryDatabase } from '@nexus/factory-db'
import { BASE_NAMESPACE, PROTO_NAMESPACE } from '@nexus/factory-db/seed-proto'
import { seedUuid } from '@nexus/factory-db/seeding'
import { callerFor } from '../../../core/command'
import { loadFactoryEnv } from '../../../env'
import { systemContext } from '../../outbox/system'
import { processFiles } from '../service'
import { makeSeedInvoiceFiles, reaskSeedApprovals } from './seed-finish'

/**
 * `npm run seed:finish -w @nexus/factory-api` (FR-14): the practice copy's last step, AFTER the data pack (seed:proto, seed:proto-files,
 * seed:proto-keep and apply-pack's counts compare): the seeded approval requests asked again with the app's fingerprint, and the files
 * of every issued invoice that has none — the base seed's and the pack's (seed-finish.ts). For the base seed's tenant only, and only
 * where the data pack is (a practice copy): the PostgreSQL tests' harness and a plain seeded stack keep the seed's rows as written.
 * The same settings as the API's (as seed:files). FACTORY_ENV local or test only. A second run changes nothing.
 */

function refuse(message: string): never {
  console.error(`seed:finish: ${message}`)
  process.exit(1)
}

const env = (() => {
  try {
    return loadFactoryEnv()
  } catch (error) {
    return refuse((error as Error).message)
  }
})()
if (env.FACTORY_ENV !== 'local' && env.FACTORY_ENV !== 'test') refuse(`FACTORY_ENV=${env.FACTORY_ENV}: practice data is finished on a local test server only.`)

const database = await openFactoryDatabase({ connectionString: env.FACTORY_DATABASE_URL, pool: { max: 2 } })
try {
  const files = processFiles()
  if (!files.local) refuse('this process has no local file store.')
  const tenantId = seedUuid(BASE_NAMESPACE, 'tenant')
  const caller = () => callerFor(database, systemContext(tenantId, `seed-finish-${randomUUID()}`))
  // A practice copy: the data pack's people are there (10-people writes person:dina first).
  const pack = await caller().withClient((client) => client.user.findUnique({ where: { id: seedUuid(PROTO_NAMESPACE, 'person:dina') }, select: { id: true } }))
  if (!pack) refuse('the data pack is not in this database: seed:finish is for a practice copy, after `npm run seed:proto -w @nexus/factory-db`.')

  const approvals = await reaskSeedApprovals(caller())
  console.log(`seed:finish: approvals: ${approvals.askedAgain.length} request(s) asked again, ${approvals.withdrawn.length} taken back (nothing waits for them), ${approvals.current} already current`)
  for (const row of approvals.withdrawn) console.log(`seed:finish:   taken back ${row.kind} ${row.taskId}: ${row.why}`)
  for (const row of approvals.left) console.log(`seed:finish:   left as it is ${row.kind} ${row.taskId}: ${row.why}`)

  const invoices = await makeSeedInvoiceFiles(files, caller())
  console.log(`seed:finish: invoice files: made for ${invoices.made.length} issued invoice(s) in ${files.local.root}`)
  for (const row of invoices.failed) console.log(`seed:finish:   not made for invoice ${row.number ?? row.invoiceId}: ${row.why}`)
  if (approvals.left.length > 0 || invoices.failed.length > 0) process.exitCode = 1
} catch (error) {
  console.error(`seed:finish: ${(error as Error).message}`)
  process.exitCode = 1
} finally {
  await database.close()
}
process.exit(process.exitCode ?? 0)
