import { statfs } from 'node:fs/promises'
import { readFactoryVariables } from '../../env'
import { isOwnServer } from '../local/own-server'

/**
 * The room that is left for files, on a server whose own disk keeps them (FACTORY_LOCAL_FILES_DIR). The database lives on the same disk, so a disk that
 * fills up stops the whole factory. Security & health says it in words, and before that can happen no file from outside is taken any more
 * (multipart/outside.ts): what strangers send is the one part that nobody here decides. Null where another provider keeps the files.
 */
export interface StoreSpace {
  readonly freeGb: number
  readonly totalGb: number
  /** `filling`: somebody should look. `full`: nothing more from outside. */
  readonly state: 'ok' | 'filling' | 'full'
}

const GB = 1024 ** 3
const FILLING = 0.8
const FULL = 0.9
/** A small disk is full before nine tenths of it are used. */
const LEAST_GB = 5
const FRESH_MS = 30_000

export function spaceOf(freeBytes: number, totalBytes: number): StoreSpace {
  const used = totalBytes > 0 ? 1 - freeBytes / totalBytes : 1
  const free = freeBytes / GB
  return { freeGb: Math.floor(free), totalGb: Math.round(totalBytes / GB), state: used >= FULL || free < LEAST_GB ? 'full' : used >= FILLING ? 'filling' : 'ok' }
}

let known: { readonly at: number; readonly space: StoreSpace | null } | undefined
let made: { readonly space: StoreSpace | null } | undefined

/** Tests: a disk of their own; undefined goes back to the machine's. */
export function useSpace(space: StoreSpace | null | undefined): void {
  made = space === undefined ? undefined : { space }
  known = undefined
}

export async function storeSpace(): Promise<StoreSpace | null> {
  if (made) return made.space
  if (known && Date.now() - known.at < FRESH_MS) return known.space
  const folder = isOwnServer() ? readFactoryVariables().FACTORY_LOCAL_FILES_DIR : undefined
  // A disk that cannot be asked says nothing: the files themselves say it when they cannot be written.
  const space = folder ? await statfs(folder).then((disk) => spaceOf(disk.bavail * disk.bsize, disk.blocks * disk.bsize), () => null) : null
  known = { at: Date.now(), space }
  return space
}
