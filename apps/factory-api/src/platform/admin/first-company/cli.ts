import { rmSync, writeFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { parseArgs } from 'node:util'
import { openFactoryDatabase } from '@nexus/factory-db'
import { setTokenProofKey } from '@nexus/factory-domain/auth/token-proof'
import { insideTransactionOn, loadFactoryEnv } from '../../../env'
import { FirstCompanyError, makeFirstCompany, newOwnerLink, ownerResetTwoFactor, ownerSignInLink } from './first-company'

/**
 * GOLIVE step 2, on the new server, once, after the migrations (first-company.ts says what it makes):
 *
 *   node dist/platform/admin/first-company/cli.js --slug <sign-in name> --name <business name> \
 *     --company-code <CODE> --legal-name <legal name> [--vat <VAT number>] [--country IT] \
 *     --owner-email <address> --owner-name <name> [--locale it|en] --link-file <absolute path of a NEW file>
 *   (`npm run first-company -w @nexus/factory-api -- …` from the source)
 *
 * The apps/factory-api settings as the API's (env.ts: FACTORY_DATABASE_URL, FACTORY_WEB_ORIGIN, …). The Owner's one-time
 * link is a secret: it is written ONLY to --link-file (a new file, readable by this user alone, mode 600), never printed and
 * never logged. The Owner opens it within 72 hours, sets a password and sets up two-factor; then deletes the file.
 *
 * owr-b-93: the link lapsed unused (nobody signed in yet)? A new one, the old ones revoked (first-company.ts newOwnerLink):
 *
 *   node dist/platform/admin/first-company/cli.js --new-owner-link --slug <sign-in name> --link-file <absolute path of a NEW file>
 *
 * gh-b-4 (glitch hunt 12-07): the Owner forgot the password, or lost the phone and the recovery codes (alone on the server,
 * mail off: no other way back). From this machine (first-company.ts ownerSignInLink / ownerResetTwoFactor):
 *
 *   node dist/platform/admin/first-company/cli.js --owner-sign-in-link --slug <sign-in name> --email <the Owner's address> \
 *     --link-file <absolute path of a NEW file>          (a single-use 72-hour link to choose a new password; two-factor stays)
 *   node dist/platform/admin/first-company/cli.js --owner-reset-two-factor --slug <sign-in name> --email <the Owner's address> \
 *     --link-file <absolute path of a NEW file>          (a lost phone: authenticator, recovery codes and password cleared, every
 *                                                        session and earlier link ended; the one new link starts everything anew)
 */

function refuse(message: string): never {
  console.error(`first-company: ${message}`)
  process.exit(1)
}

const { values } = (() => {
  try {
    return parseArgs({
      options: {
        slug: { type: 'string' },
        name: { type: 'string' },
        'company-code': { type: 'string' },
        'legal-name': { type: 'string' },
        vat: { type: 'string' },
        country: { type: 'string' },
        'owner-email': { type: 'string' },
        'owner-name': { type: 'string' },
        locale: { type: 'string' },
        'link-file': { type: 'string' },
        'new-owner-link': { type: 'boolean' },
        'owner-sign-in-link': { type: 'boolean' },
        'owner-reset-two-factor': { type: 'boolean' },
        email: { type: 'string' },
      },
      strict: true,
    })
  } catch (error) {
    return refuse((error as Error).message)
  }
})()

const modes = (['new-owner-link', 'owner-sign-in-link', 'owner-reset-two-factor'] as const).filter((key) => values[key] === true)
if (modes.length > 1) refuse(`one of ${modes.map((key) => `--${key}`).join(', ')} at a time.`)
const mode = modes[0] ?? 'make'
const ownerLinkOnly = mode === 'new-owner-link'
const makeOnly = (['name', 'company-code', 'legal-name', 'vat', 'country', 'owner-email', 'owner-name', 'locale'] as const).filter((key) => values[key] !== undefined)
if (mode !== 'make' && makeOnly.length > 0) refuse(`--${mode} takes only --slug${mode === 'new-owner-link' ? '' : ', --email'} and --link-file (not ${makeOnly.map((key) => `--${key}`).join(', ')}).`)
if ((mode === 'make' || mode === 'new-owner-link') && values.email !== undefined) refuse('--email is for --owner-sign-in-link and --owner-reset-two-factor (the new Owner\'s address is --owner-email).')
if ((mode === 'owner-sign-in-link' || mode === 'owner-reset-two-factor') && !values.email) refuse(`--${mode} needs --email: the Owner's address.`)
const linkFile = values['link-file'] ?? ''
if (!linkFile || !isAbsolute(linkFile)) refuse('--link-file must be the absolute path of a new file (the Owner\'s one-time link goes there, never to the screen).')
const locale = values.locale ?? 'it'
if (locale !== 'it' && locale !== 'en') refuse('--locale must be it or en.')

const env = (() => {
  try {
    return loadFactoryEnv()
  } catch (error) {
    return refuse((error as Error).message)
  }
})()
// The link it writes carries the server's proof, as the API's own (platform/auth/token-gate.ts).
setTokenProofKey(env.FACTORY_COOKIE_SECRET)

// The file first, empty and only this user's: a path that exists already, or a folder that cannot take it, stops here
// before anything is written to the database.
try {
  writeFileSync(linkFile, '', { mode: 0o600, flag: 'wx' })
} catch (error) {
  refuse(`--link-file ${linkFile}: ${(error as Error).message}`)
}

const database = await openFactoryDatabase({ connectionString: env.FACTORY_DATABASE_URL, pool: { max: 2 }, insideTransaction: insideTransactionOn(env.FACTORY_ENV) })
try {
  if (mode === 'owner-sign-in-link') {
    const made = await ownerSignInLink(database, { slug: values.slug ?? '', email: values.email ?? '', webOrigin: env.FACTORY_WEB_ORIGIN })
    writeFileSync(linkFile, `${made.link}\n`, { mode: 0o600 })
    console.log(
      `first-company: done. Business ${values.slug}: a single-use link for the Owner to choose a new password (${made.earlierLinksStopped} earlier link(s) stopped working; ` +
        `two-factor stays). It is in ${linkFile} (valid until ${made.expiresAt}); delete the file after use.`,
    )
  } else if (mode === 'owner-reset-two-factor') {
    const made = await ownerResetTwoFactor(database, { slug: values.slug ?? '', email: values.email ?? '', webOrigin: env.FACTORY_WEB_ORIGIN })
    writeFileSync(linkFile, `${made.link}\n`, { mode: 0o600 })
    console.log(
      `first-company: done. Business ${values.slug}: the Owner's authenticator, recovery codes and password are cleared, ${made.sessionsEnded} session(s) ended and ` +
        `${made.earlierLinksStopped} earlier link(s) stopped working. The one new link is in ${linkFile} (valid until ${made.expiresAt}): the Owner chooses a new password there, ` +
        'then sets up a new authenticator at that sign-in. Do it now, then delete the file.',
    )
  } else if (ownerLinkOnly) {
    const made = await newOwnerLink(database, { slug: values.slug ?? '', webOrigin: env.FACTORY_WEB_ORIGIN })
    writeFileSync(linkFile, `${made.link}\n`, { mode: 0o600 })
    console.log(
      `first-company: done. Business ${values.slug}: a new one-time link for the Owner (${made.invitationsRevoked} earlier link(s) stopped working). ` +
        `It is in ${linkFile} (valid until ${made.invitationExpiresAt}); delete the file after use.`,
    )
  } else {
    const made = await makeFirstCompany(database, {
      slug: values.slug ?? '',
      name: values.name ?? '',
      companyCode: values['company-code'] ?? '',
      legalName: values['legal-name'] ?? '',
      vatNumber: values.vat ?? null,
      country: values.country,
      ownerEmail: values['owner-email'] ?? '',
      ownerName: values['owner-name'] ?? '',
      locale,
      webOrigin: env.FACTORY_WEB_ORIGIN,
    })
    writeFileSync(linkFile, `${made.link}\n`, { mode: 0o600 })
    console.log(
      `first-company: done. Business ${values.slug}: tenant ${made.tenantId}, company ${made.companyId}, ${made.rolesCreated} system role(s), ${made.reasonsAdded} standard reason(s), ${made.seriesMade} number series, ` +
        `the Owner invited (two-factor required). The Owner's one-time link is in ${linkFile} (valid until ${made.invitationExpiresAt}); delete the file after use.`,
    )
  }
} catch (error) {
  if (linkFile) rmSync(linkFile, { force: true }) // still empty: nothing to keep, and a new run may use the same path
  console.error(`first-company: ${error instanceof FirstCompanyError ? error.message : (error as Error).stack ?? String(error)}`)
  process.exitCode = 1
} finally {
  await database.close()
}
process.exit(process.exitCode ?? 0)
