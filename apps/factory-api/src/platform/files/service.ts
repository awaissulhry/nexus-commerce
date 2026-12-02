import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localFileStore, type LocalFileStore } from '../../adapters/local-files/local'
import { r2FileStore } from '../../adapters/r2/r2'
import { serverClock, type Clock } from '../../core/time'
import { loadFactoryEnv, type FactoryEnv } from '../../env'
import type { Gateway } from '../gateway/gateway'
import { processGateway } from '../gateway/service'
import type { FileStoreAdapter } from './port'
import { fileStorage, type FileStorage } from './store'
import { multipartStorage, type MultipartStorage } from './multipart/store'

/**
 * The process's files runtime: the store behind the gateway and, with FACTORY_ENV local or test, the local store whose
 * `/local-files` routes serve its presigned requests. Made on first use from apps/factory-api/.env
 * (FACTORY_LOCAL_FILES_DIR, default a folder under the system's temporary directory named after the queue prefix) and
 * the process gateway; tests set their own with useFiles(createFilesRuntime({ … })), like useGateway().
 */

export interface FilesRuntime {
  readonly storage: FileStorage
  /** B-W2b-160 (COL-052): large uploads in parts, through the same adapters and gateway. */
  readonly multipart: MultipartStorage
  /** The local store, or null (staging and production: every FAKE account is refused there anyway). */
  readonly local: LocalFileStore | null
  /** Presigned requests' expiry and the local tokens' check. */
  readonly clock: Clock
}

export interface FilesRuntimeOptions {
  readonly gateway: Gateway
  readonly local: LocalFileStore | null
  /** Default: the real R2 adapter. Tests pass one with a fake S3 request handler. */
  readonly r2?: FileStoreAdapter
  readonly clock?: Clock
}

export function createFilesRuntime(options: FilesRuntimeOptions): FilesRuntime {
  const adapters = { r2: options.r2 ?? r2FileStore(), local: options.local }
  return Object.freeze({
    storage: fileStorage(options.gateway, adapters),
    multipart: multipartStorage(options.gateway, adapters),
    local: options.local,
    clock: options.clock ?? serverClock,
  })
}

let configured: FilesRuntime | undefined
let fromEnv: FilesRuntime | undefined

export function useFiles(runtime: FilesRuntime | undefined): void {
  configured = runtime
}

/** The local file store's folder (local, test, own-server): FACTORY_LOCAL_FILES_DIR (own-server: required), else one under the system's temporary directory. */
// B-W2b-F58: also the parent of the local mailbox (platform/local/stack.ts).
export function localFilesRootOf(env: Pick<FactoryEnv, 'FACTORY_LOCAL_FILES_DIR' | 'FACTORY_QUEUE_PREFIX'>): string {
  return env.FACTORY_LOCAL_FILES_DIR ?? join(tmpdir(), 'nexus-factory-files', env.FACTORY_QUEUE_PREFIX)
}

export function processFiles(): FilesRuntime {
  if (configured) return configured
  if (!fromEnv) {
    const env = loadFactoryEnv()
    const keepsFiles = env.FACTORY_ENV === 'local' || env.FACTORY_ENV === 'test' || env.FACTORY_ENV === 'own-server'
    const local = keepsFiles ? localFileStore({ root: localFilesRootOf(env), environment: env.FACTORY_ENV }) : null
    fromEnv = createFilesRuntime({ gateway: processGateway(), local })
  }
  return fromEnv
}
