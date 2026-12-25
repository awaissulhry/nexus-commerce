import type { ApiClient } from '../../../lib/api/client'
import { phonesLineOf, readPhones } from '../../production/calls/phones/model'
import { listAccounts } from '../connections/api'
import { listCompanies, listDevices, listIdentities, listPrinters, listWorkers, printersCanBeAdded, privacyOverview } from '../shared/api'
import { problemKey } from '../shared/model'
import { readSetup } from './api'
import { readLater } from './later/api'
import { READ_RIGHTS, type OverviewFacts, type ReadName } from './model'

/** The read of each fact of "Get the factory ready" (the page, and the card of Today: one count). */
export const overviewReads = (api: ApiClient): Record<ReadName, () => Promise<unknown>> => ({
  companies: () => listCompanies(api),
  setup: () => readSetup(api),
  identities: () => listIdentities(api),
  devices: () => listDevices(api),
  printers: () => listPrinters(api),
  printing: () => printersCanBeAdded(api),
  privacy: () => privacyOverview(api),
  accounts: () => listAccounts(api),
  workers: () => listWorkers(api),
  phones: () => readPhones(api, null).then((answer) => ({ switchedOn: answer.ready, line: phonesLineOf(answer) })),
  later: () => readLater(api),
})

/** All of them at once, each only when the person may read it. */
export async function readOverviewFacts(api: ApiClient, held: ReadonlySet<string>): Promise<OverviewFacts> {
  const reads = overviewReads(api)
  const facts = await Promise.all(
    (Object.keys(READ_RIGHTS) as ReadName[]).map(async (name) => {
      const right = READ_RIGHTS[name]
      if (right && !held.has(right)) return [name, { state: 'no-right', need: right }] as const
      return [name, await reads[name]().then((value) => ({ state: 'ok', value }) as const, (error: unknown) => ({ state: 'failed', problem: problemKey(error) }) as const)] as const
    }),
  )
  return Object.fromEntries(facts) as unknown as OverviewFacts
}
