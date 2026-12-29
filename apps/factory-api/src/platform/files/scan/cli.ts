import { FactoryEnvError, readFactoryVariables } from '../../../env'
import { scanConfigOf, scannerFor } from './service'
import { proveScanner } from './watch'

/**
 * Asks the virus scanner the way the program does, on the server, and says in one line whether it works (infra/factory/server/update.sh and check.sh):
 *
 *   node dist/platform/files/scan/cli.js      "works: ClamAV 1.4.7/28210", exit code 0; else "does not work: …", exit code 1
 *
 * It sends the harmless test virus and a few plain letters. It reads no file and no database, and changes nothing.
 */
try {
  const variables = readFactoryVariables()
  const scanner = scannerFor(scanConfigOf(variables.FACTORY_ENV ?? '', variables))
  if (!scanner) throw new FactoryEnvError('no scanner is set (FACTORY_VIRUS_SCAN)')
  console.log(`works: ${await proveScanner(scanner)}`)
} catch (error) {
  console.log(`does not work: ${(error as Error).message}`)
  process.exitCode = 1
}
