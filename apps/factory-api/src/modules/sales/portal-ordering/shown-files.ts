import type { FactoryClient } from '@nexus/factory-db'
import { mayOpenPriced } from '@nexus/factory-domain/files/priced'
import { contentWalledFor } from '../../../platform/files/content-wall'
import type { DraftFileRow } from './store'

/**
 * s2-request-files (owner round 2026-12-17, session 2 PR 4): which files of a Draft / Sent order its reader is told NOTHING of — no name,
 * no place, no count, no picture. Everything the request's own reads say of a file asks this first (the draft's read at both doors, the
 * office's list and detail, ./request-previews.ts); opening one by its id asks the same of the files module (files.ts readVisible).
 *
 *   money wall   a priced file, for a reader who does not see prices (its id is "File not found." already)
 *   the portal   a file not shared with the customer; one whose content is another customer's (the content wall, the ONE rule of every
 *                portal read of files)
 *
 * The checks of the order itself (a sheet on a line stands for its people …) still count every file: nothing is said of it there.
 */
export interface FilesReader {
  readonly door: 'portal' | 'office'
  readonly seesPrices: boolean
  /** The tenant's scope (the content wall follows a copy to its source). */
  inTenant<T>(work: (client: FactoryClient) => Promise<T>): Promise<T>
}

export async function hiddenFilesOf(reader: FilesReader, partyId: string, files: readonly Pick<DraftFileRow, 'id' | 'priced' | 'visibility'>[]): Promise<ReadonlySet<string>> {
  const hidden = new Set(files.filter((file) => !mayOpenPriced(file, reader.seesPrices) || (reader.door === 'portal' && !file.visibility.includes('PARTNER'))).map((file) => file.id))
  const left = files.filter((file) => !hidden.has(file.id)).map((file) => file.id)
  if (reader.door === 'portal' && left.length > 0) for (const id of await reader.inTenant((client) => contentWalledFor(client, partyId, left))) hidden.add(id)
  return hidden
}
