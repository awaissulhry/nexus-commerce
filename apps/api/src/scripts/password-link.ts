/**
 * Prints a link to a new password for one person: the way in while no mail can leave this server.
 *
 *   node dist/scripts/password-link.js name@company.example      (in the api container)
 *
 * The link works once, for one hour. It is a key: give it to that person only. The second step of the sign-in stays as it is.
 */
import { pathToFileURL } from 'node:url'
import { passwordLinkByHand } from '../services/account/password-link.service.js'

export async function passwordLinkMain(args: string[], print: (line: string) => void = console.log): Promise<number> {
  const [email, ...more] = args
  if (!email || more.length || !email.includes('@')) { print('Give one e-mail address: node dist/scripts/password-link.js name@company.example'); return 2 }
  const made = await passwordLinkByHand(email)
  if ('error' in made) { print(made.error); return 1 }
  print(made.link)
  print(`It works once, until ${made.expiresAt.toISOString().slice(11, 16)} UTC. Give it to that person only.`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  passwordLinkMain(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
    console.error(`No link was made: ${error instanceof Error ? error.message.split('\n')[0] : 'the server did not answer'}`)
    process.exit(1)
  })
}
