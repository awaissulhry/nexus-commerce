import { readFactoryVariables } from '../../env'

/**
 * gh-b-6 (glitch hunt 12-07, BASE B14 + B15): whether this process is an own server (FACTORY_ENV=own-server: a machine of the
 * Owner's, no providers). There the files account (R2 in FAKE mode: the data wall is unchanged) answers from this machine's own
 * folder, FACTORY_LOCAL_FILES_DIR — the ONE real store, not a test — and the backups are the copies made on that machine, not a
 * database provider's. Pages that say where the data lives read it here (Connections & API, Security & health). Read once from
 * apps/factory-api/.env (or the process), like the local stack (stack.ts); tests set it with useOwnServer().
 */

let configured: boolean | undefined
let fromEnv: boolean | undefined

/** Tests: whether to act as an own server (undefined goes back to the process's own). */
export function useOwnServer(value: boolean | undefined): void {
  configured = value
}

export function isOwnServer(): boolean {
  if (configured !== undefined) return configured
  if (fromEnv === undefined) fromEnv = readFactoryVariables().FACTORY_ENV === 'own-server'
  return fromEnv
}
