import { FactoryEnvError, readFactoryVariables } from '../../../env'
import { scanConfigOf, scannerFor } from './service'
import { LIST_DAYS, listDays, proveScanner } from './watch'

/**
 * Asks the virus scanner the way the program does, on the server, and says in one line whether it works (infra/factory/server/update.sh and check.sh):
 *
 *   node dist/platform/files/scan/cli.js      "works: ClamAV 1.4.7/28210", exit code 0; "works, but its list of viruses is 9 days old: …", exit code 0 (the
 *                                             doors for files from outside are shut until it has a new one); else "does not work: …", exit code 1
 *
 * It sends the harmless test virus and a few plain letters. It reads no file and no database, and changes nothing.
 */
try {
  const variables = readFactoryVariables()
  const scanner = scannerFor(scanConfigOf(variables.FACTORY_ENV ?? '', variables))
  if (!scanner) throw new FactoryEnvError('no scanner is set (FACTORY_VIRUS_SCAN)')
  const { engine, list } = await proveScanner(scanner)
  const days = list ? listDays(list, Date.now()) : null
  console.log(days === null ? `works, but it names no list of viruses: ${engine}` : days >= LIST_DAYS ? `works, but its list of viruses is ${days} days old: ${engine}` : `works: ${engine}`)
} catch (error) {
  console.log(`does not work: ${(error as Error).message}`)
  process.exitCode = 1
}
