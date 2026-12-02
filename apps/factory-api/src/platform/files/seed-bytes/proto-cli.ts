import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { openFactoryDatabase } from '@nexus/factory-db'
import { BASE_NAMESPACE, PROTO_DIR, PROTO_NAMESPACE } from '@nexus/factory-db/seed-proto'
import { seedUuid } from '@nexus/factory-db/seeding'
import { callerFor } from '../../../core/command'
import { loadFactoryEnv } from '../../../env'
import { systemContext } from '../../outbox/system'
import { processFiles } from '../service'
import { putProtoFileBytes, readProtoManifests } from './proto'

/**
 * `npm run seed:proto-files -w @nexus/factory-api` (owr-b-48; after `npm run seed:proto -w @nexus/factory-db`): the data pack's file bytes
 * — the pack's rows ONLY (proto.ts), into this stack's local store, for the base seed's tenant. The same settings as the API's (as
 * seed:files). FACTORY_ENV local or test only: staging and production have no seed, no pack and no local folder.
 */

function refuse(message: string): never {
  console.error(`seed:proto-files: ${message}`)
  process.exit(1)
}

const env = (() => {
  try {
    return loadFactoryEnv()
  } catch (error) {
    return refuse((error as Error).message)
  }
})()
if (env.FACTORY_ENV !== 'local' && env.FACTORY_ENV !== 'test') refuse(`FACTORY_ENV=${env.FACTORY_ENV}: the pack's files go to a local test server's store only.`)

const database = await openFactoryDatabase({ connectionString: env.FACTORY_DATABASE_URL, pool: { max: 2 } })
try {
  const files = processFiles()
  if (!files.local) refuse('this process has no local file store.')
  const filesDir = join(PROTO_DIR.pathname, 'files')
  const manifests = readProtoManifests(filesDir)
  const tenantId = seedUuid(BASE_NAMESPACE, 'tenant')
  const outcome = await putProtoFileBytes(files, callerFor(database, systemContext(tenantId, `seed-proto-files-${randomUUID()}`)), {
    filesDir,
    manifests,
    idOf: (key) => seedUuid(PROTO_NAMESPACE, key),
  })
  const rows = manifests.reduce((n, manifest) => n + manifest.rows.length, 0)
  console.log(
    `seed:proto-files: ${manifests.length} manifest(s), ${rows} file(s): ${outcome.written} put, ${outcome.thumbnails} stripped cop(ies) (${outcome.made} made now) and ${outcome.smallPreviews} small preview(s) in ${files.local.root}${outcome.noCopy > 0 ? `; ${outcome.noCopy} picture(s) the job could not strip` : ''}`,
  )
  if (outcome.noRow.length > 0) console.log(`seed:proto-files: ${outcome.noRow.length} file(s) with no row yet (run seed:proto first): ${outcome.noRow.join(', ')}`)
} catch (error) {
  console.error(`seed:proto-files: ${(error as Error).message}`)
  process.exitCode = 1
} finally {
  await database.close()
}
process.exit(process.exitCode ?? 0)
