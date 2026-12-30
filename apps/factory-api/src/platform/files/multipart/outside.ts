import type { FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { saidAlways, inWords, DomainError } from '@nexus/factory-domain/core/errors'
import { requireContext } from '../../../core/context'
import { readFactoryVariables } from '../../../env'
import { systemCallerOf, tenantOf } from '../files'
import { storeSpace } from '../space'
import { processScanner } from '../scan/service'
import { scannerState, scannerTrusted, type ScannerState } from '../scan/watch'

/**
 * Uploads from outside need the virus scanner (B-W2b-160, follow-up FV1:02 of B-W2a-42; GATE-SPEND): in a live
 * environment (staging, production, own-server: every environment but local and test) an upload from a partner's portal
 * or from a one-off link is refused unless the scanner is ClamAV (FACTORY_VIRUS_SCAN=clamav) and works (scan/watch.ts); local and test runs are not
 * gated (the fake scanner or none). Every
 * route that takes a file from outside calls `assertOutsideUploadsOpen()` before it announces the upload — today the
 * supplier's confirmation PDF on its PO link (modules/purchasing/confirm/upload.ts); the portal and link upload steps
 * (B-W2b-171, -172, -182, -189, -192) call it too, for a single PUT or an upload in parts alike.
 *
 * And the Owner's own yes: SecuritySettings.outsideFiles, one press on the page Settings (platform/admin/settings/outside-files.ts), false until then.
 * Both must hold; the scanner shuts the doors by itself, only the Owner opens them. A disk that is nearly full shuts them too (../space.ts).
 *
 * "Unshared until CLEAN" is held by the status: a portal or a link sees a file only once it is AVAILABLE
 * (files.ts readVisible and listFiles), and with a scanner a file becomes AVAILABLE only when its scan says CLEAN.
 */

export type ScannerKind = 'clamav' | 'fake' | null

/**
 * Glitch hunt C8: the sentence in the reader's language (a portal person is Italian unless set otherwise); en for anyone else. It says what to do,
 * and nothing of a virus: a customer who reads that word on their first day thinks that something is wrong with their file, or with us.
 */
const CLOSED_WORDS = {
  en: 'Photos and files cannot be added here yet. Please send them to your contact at the factory.',
  it: 'Per ora qui non si possono aggiungere foto o file. Mandateli al vostro contatto in fabbrica.',
} as const

/** What the office reads of it: the reason, because the office can change it. */
const CLOSED_FOR_THE_OFFICE = {
  SCANNER: saidAlways('Uploads from outside are closed for now: the virus scanner is not running here yet. The customer sends the file to their contact.', 'Per adesso da fuori non si caricano file: qui il controllo dei virus non è ancora acceso. Il cliente manda il file al suo contatto.'),
  LIST: saidAlways('Uploads from outside are closed for now: the list of viruses of the scanner is old, and it has not fetched a new one. The customer sends the file to their contact.', 'Per adesso da fuori non si caricano file: l’elenco dei virus è vecchio e non è arrivato quello nuovo. Il cliente manda il file al suo contatto.'),
  OWNER: saidAlways('Uploads from outside are closed: the Owner allows them on the page Settings. The customer sends the file to their contact.', 'Da fuori non si caricano file: il titolare li permette nella pagina Impostazioni. Il cliente manda il file al suo contatto.'),
  SPACE: saidAlways('Uploads from outside are closed for now: the disk of the server is nearly full. The customer sends the file to their contact.', 'Per adesso da fuori non si caricano file: il disco del server è quasi pieno. Il cliente manda il file al suo contatto.'),
} as const

/** Glitch hunt C5–C8: the issue a refused upload carries, so a screen says the gate in its own words (not "no connection"). */
export const UPLOADS_CLOSED_ISSUE = 'refusal/UPLOADS_CLOSED'

export type DoorShut = 'SCANNER' | 'LIST' | 'OWNER' | 'SPACE'

/** GOLIVE: every known environment but local and test is live (own-server too), so a new one starts closed. */
export const outsideDoorsGuarded = (environment: string | undefined): boolean => environment !== undefined && environment !== 'local' && environment !== 'test'

/** Why uploads from outside are closed: no scanner that works, or no yes of the Owner; null when they are open (the room on the disk is asked after it). */
export function outsideDoorShut(environment: string | undefined, scanner: ScannerKind, allowed: boolean): DoorShut | null {
  if (!outsideDoorsGuarded(environment)) return null
  return scanner !== 'clamav' ? 'SCANNER' : allowed ? null : 'OWNER'
}

/** The process's scanner, or null when it is off, has been silent for too long, or its configuration is broken. */
function scannerKind(): ScannerKind {
  try {
    return scannerTrusted() ? (processScanner()?.kind ?? null) : null
  } catch {
    return null
  }
}

/** What the scanner says to these doors now (the page Settings): only WORKS lets them open. */
export function outsideScanner(): ScannerState {
  if (scannerKind() === 'clamav') return 'WORKS'
  try {
    return processScanner()?.kind === 'clamav' && scannerState() === 'OLD' ? 'OLD' : 'SILENT'
  } catch {
    return 'SILENT'
  }
}

/** Reads the Owner's yes in the tenant's own scope (a partner's role reads no settings). */
export type SettingsReader = { readonly securitySettings: Pick<FactoryClient['securitySettings'], 'findFirst'> }

async function shutNow(db: () => Promise<{ readonly outsideFiles: boolean } | null>, environment: string | undefined): Promise<DoorShut | null> {
  const scanner = scannerKind()
  // The Owner's yes is read only where it decides: on a guarded machine whose scanner works.
  if (outsideDoorShut(environment, scanner, true)) return outsideScanner() === 'OLD' ? 'LIST' : 'SCANNER'
  if (!outsideDoorsGuarded(environment)) return null
  return outsideDoorShut(environment, scanner, (await db())?.outsideFiles ?? false) ?? ((await storeSpace())?.state === 'full' ? 'SPACE' : null)
}
const yesOf = (db: SettingsReader) => db.securitySettings.findFirst({ select: { outsideFiles: true } })
const wordsFor = (locale: string): string => (locale === 'it' ? CLOSED_WORDS.it : CLOSED_WORDS.en)
const environmentNow = (): string | undefined => readFactoryVariables().FACTORY_ENV

// ---- B-TH-085: the portal says it before the customer drops a file (T6-F07: "held before typing, in the API's own words").
/** The sentence that closes uploads from outside here now, for the office, or null when they are open. */
export async function outsideUploadsWords(db: SettingsReader, environment: string | undefined = environmentNow()): Promise<string | null> {
  const shut = await shutNow(() => yesOf(db), environment)
  return shut && CLOSED_FOR_THE_OFFICE[shut]
}

/** Glitch hunt C8: the same, in the reader's language — what a portal screen says before a file is dropped. */
export async function outsideUploadsWordsIn(db: SettingsReader, locale: string, environment: string | undefined = environmentNow()): Promise<string | null> {
  return (await shutNow(() => yesOf(db), environment)) && wordsFor(locale)
}
// ---- end B-TH-085

/** The same for a reader whose own scope reads no settings (a partner's thread). */
export async function outsideUploadsWordsFor(request: FastifyRequest, locale: string): Promise<string | null> {
  const shut = await shutNow(() => systemCallerOf(request)(tenantOf(requireContext(request))).withClient(yesOf), environmentNow())
  return shut && wordsFor(locale)
}

/**
 * 503 when uploads from outside are closed (above); glitch hunt C5–C8: with the issue `refusal/UPLOADS_CLOSED`. `tenantId`: the request's own, or the
 * one that its ticket names (a page without a login).
 */
export async function assertOutsideUploadsOpen(request: FastifyRequest, tenantId?: string, environment: string | undefined = environmentNow()): Promise<void> {
  const read = () => systemCallerOf(request)(tenantId ?? tenantOf(requireContext(request))).withClient(yesOf)
  if (await shutNow(read, environment)) throw new DomainError('not_ready', CLOSED_WORDS.en, [{ path: UPLOADS_CLOSED_ISSUE, ...inWords(CLOSED_WORDS.en, CLOSED_WORDS.it) }], { en: CLOSED_WORDS.en, it: CLOSED_WORDS.it })
}
