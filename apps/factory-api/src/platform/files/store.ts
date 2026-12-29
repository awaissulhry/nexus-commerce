import { widenOnce } from '../gateway/wide-account'
import type { AdapterAccount } from '@nexus/factory-domain/ports/provider'
import type { CommandCaller } from '../../core/command'
import { gatewayAccount, ProviderError, type Gateway } from '../gateway/gateway'
import type { DownloadTarget, FileStoreAdapter, PresignedRequest, PutTarget, StoredObject, UploadTarget } from './port'
import { deleteBlockers, isStorageKey } from './rules'

/**
 * The file store behind the gateway (plan A1 §4; Commerce hard rule 4 for the factory): each store operation is ONE
 * gateway call for the file's R2 account — re-read and checked (mode, PAUSED kill switch, circuit, rate limit), recorded
 * as one IntegrationCall row — and inside it the adapter of the account's mode: FAKE → the local folder (local and test
 * only), LIVE and SANDBOX → R2. The caller is an office session or a tenant's system context (the gateway refuses
 * floor and partner callers; their downloads presign as the system after the audience check, files.ts).
 *
 *   files.presign_upload     files.presign_download     files.head     files.put     files.delete     files.read
 *
 * The ledger keeps the storage key, type and size of a call, never a file name (personal data) or a presigned URL.
 * owr-b-42 (plan row 16): the two presigns are `signedHere` — signed on our side, nothing sent to the store — so they take no token
 * from the account's rate bucket (a page of many small pictures no longer uses it up); every other step still runs for them.
 */

export interface FileStoreAdapters {
  readonly r2: FileStoreAdapter
  /** The local store (FACTORY_ENV local or test), else null: a FAKE account then has no store. */
  readonly local: FileStoreAdapter | null
}

/** The delete was refused before anything was sent: the file is still retained. */
export class RetainedFileError extends Error {
  override name = 'RetainedFileError'
}

export interface FileStorage {
  presignUpload(caller: CommandCaller, accountId: string, target: UploadTarget): Promise<PresignedRequest>
  presignDownload(caller: CommandCaller, accountId: string, target: DownloadTarget): Promise<PresignedRequest>
  head(caller: CommandCaller, accountId: string, key: string): Promise<StoredObject | null>
  /** Writes bytes the API made (a generated document) under a new key. */
  put(caller: CommandCaller, accountId: string, target: PutTarget): Promise<void>
  /** Removes the object of a file, refused (RetainedFileError) while the file is on legal hold or retained. */
  remove(caller: CommandCaller, accountId: string, file: { readonly key: string; readonly legalHold: boolean; readonly retainUntil: Date | null }, now: Date): Promise<void>
  /**
   * The object's bytes (null: no object), at most maxBytes (else TooLargeObjectError): server-side work on a file. `maxRateWaitMs`:
   * how long the read may wait for its turn in the store account's rate limit (default: the gateway's).
   */
  read(caller: CommandCaller, accountId: string, key: string, maxBytes: number, options?: StoreReadOptions): Promise<Buffer | null>
}

/**
 * PR-13: a read that may wait longer for its turn (a picture a browser draws waits; a job retries later instead). PR-18: longer than
 * the gateway's own wait, it queues in the store account's wait lane (gateway/limits.ts): the account's other calls keep their share.
 */
export interface StoreReadOptions {
  readonly maxRateWaitMs?: number
  /** Only so many bytes from the beginning. */
  readonly first?: number
  /** A look that nothing depends on, while a person waits: asked once, and not for long. */
  readonly glance?: boolean
}
const GLANCE = Object.freeze({ maxAttempts: 1, timeoutMs: 8_000, maxRateWaitMs: 2_000 })

/**
 * How many calls the store's account takes: three people with twenty photos each are some three hundred calls in one moment (a photo is looked at, read,
 * and written twice: its clean copy and its small one). An account that still has the two numbers nobody chose (the table's own, 60 and 10) gets these with
 * its first call; numbers that a person changed stay.
 */
export const FILE_STORE_LIMITS = Object.freeze({ rateLimitPerMinute: 1_200, rateLimitBurst: 300 })
const NOBODY_CHOSE = Object.freeze({ rateLimitPerMinute: 60, rateLimitBurst: 10 })
export const wideStore = (caller: CommandCaller, accountId: string): Promise<void> => widenOnce(caller, accountId, { action: 'files.widenStore', narrow: { provider: 'R2', ...NOBODY_CHOSE }, data: FILE_STORE_LIMITS })

export function fileStorage(gateway: Gateway, adapters: FileStoreAdapters): FileStorage {
  function adapterFor(account: AdapterAccount): FileStoreAdapter {
    if (account.provider !== 'R2') throw new ProviderError('This account is not a file store (provider R2).', { retryable: false })
    if (account.mode !== 'FAKE') return adapters.r2
    if (!adapters.local) throw new ProviderError('A FAKE file store needs the local folder, which this environment does not have.', { retryable: false })
    return adapters.local
  }

  return Object.freeze({
    presignUpload: (caller, accountId, target) =>
      gateway.call(
        gatewayAccount(caller, accountId),
        // owr-b-42: a presigned address is signed here (r2.ts getSignedUrl): no token from the store account's rate bucket.
        { name: 'files.presign_upload', idempotent: true, signedHere: true, request: { key: target.key, contentType: target.contentType, sizeBytes: target.sizeBytes } },
        (call) => adapterFor(call.account).presignUpload(call, target),
      ),
    // Outside the office a file is saved under its shown name, whichever module hands it out (./shown-names.ts; read when used: it reads the records).
    presignDownload: async (caller, accountId, target) => {
      const { dispositionShown } = await import('./shown-names')
      const shown = { ...target, disposition: await dispositionShown(caller, target) }
      return gateway.call(gatewayAccount(caller, accountId), { name: 'files.presign_download', idempotent: true, signedHere: true, request: { key: target.key } }, (call) => adapterFor(call.account).presignDownload(call, shown))
    },
    // B-W2b-F56: a key storageKeyFor could not have made holds no object: null at once. Sent on, the store refuses the key,
    // the gateway counts that as a failed call and enough of them open the account's circuit: every file call an outage.
    head: async (caller, accountId, key) => {
      if (!isStorageKey(key)) return null
      await wideStore(caller, accountId)
      return gateway.call(gatewayAccount(caller, accountId), { name: 'files.head', idempotent: true, request: { key } }, (call) => adapterFor(call.account).head(call, key))
    },
    async put(caller, accountId, target) {
      await wideStore(caller, accountId)
      await gateway.call(
        gatewayAccount(caller, accountId),
        { name: 'files.put', idempotent: true, request: { key: target.key, contentType: target.contentType, sizeBytes: target.body.byteLength } },
        (call) => adapterFor(call.account).put(call, target),
      )
    },
    async remove(caller, accountId, file, now) {
      const blockers = deleteBlockers(file, now)
      if (blockers.length > 0) throw new RetainedFileError(`The object is retained; deleting it needs ${blockers.join(' and ')}.`)
      await wideStore(caller, accountId)
      await gateway.call(gatewayAccount(caller, accountId), { name: 'files.delete', idempotent: true, request: { key: file.key } }, (call) => adapterFor(call.account).remove(call, file.key))
    },
    // B-W2b-F56: as head, a key no upload could have made reads as no object (null), never a failed store call.
    read: async (caller, accountId, key, maxBytes, options = {}) => {
      if (!isStorageKey(key)) return null
      await wideStore(caller, accountId)
      return gateway.call(gatewayAccount(caller, accountId), { name: 'files.read', idempotent: true, maxRateWaitMs: options.maxRateWaitMs, ...(options.glance ? GLANCE : {}), request: { key, maxBytes } }, (call) => adapterFor(call.account).read(call, key, maxBytes, options.first))
    },
  } satisfies FileStorage)
}
