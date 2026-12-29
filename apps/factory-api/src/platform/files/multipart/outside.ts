import { DomainError } from '@nexus/factory-domain/core/errors'
import { readFactoryVariables } from '../../../env'
import { processScanner } from '../scan/service'
import { scannerTrusted } from '../scan/watch'

/**
 * Uploads from outside need the virus scanner (B-W2b-160, follow-up FV1:02 of B-W2a-42; GATE-SPEND): in a live
 * environment (staging, production, own-server: every environment but local and test) an upload from a partner's portal
 * or from a one-off link is refused unless the scanner is ClamAV (FACTORY_VIRUS_SCAN=clamav) and works (scan/watch.ts); local and test runs are not
 * gated (the fake scanner or none). Every
 * route that takes a file from outside calls `assertOutsideUploadsOpen()` before it announces the upload — today the
 * supplier's confirmation PDF on its PO link (modules/purchasing/confirm/upload.ts); the portal and link upload steps
 * (B-W2b-171, -172, -182, -189, -192) call it too, for a single PUT or an upload in parts alike.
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
const CLOSED_FOR_THE_OFFICE = 'Uploads from outside are closed for now: the virus scanner is not running here yet. The customer sends the file to their contact.'

/** Glitch hunt C5–C8: the issue a refused upload carries, so a screen says the gate in its own words (not "no connection"). */
export const UPLOADS_CLOSED_ISSUE = 'refusal/UPLOADS_CLOSED'

/** Why uploads from outside are closed here, in words (`locale`: it or en, default en); null when they are open. */
export function outsideUploadsRefusal(environment: string | undefined, scanner: ScannerKind, locale: string = 'en'): string | null {
  // GOLIVE: every known environment but local and test is live (own-server too), so a new one starts closed.
  const live = environment !== undefined && environment !== 'local' && environment !== 'test'
  if (!live || scanner === 'clamav') return null
  return locale === 'it' ? CLOSED_WORDS.it : CLOSED_WORDS.en
}

/** The process's scanner, or null when it is off, has been silent for too long, or its configuration is broken. */
function scannerKind(): ScannerKind {
  try {
    return scannerTrusted() ? (processScanner()?.kind ?? null) : null
  } catch {
    return null
  }
}

// ---- B-TH-085: the portal says it before the customer drops a file (T6-F07: "held before typing, in the API's own words").
/** The sentence that closes uploads from outside here now, for the office, or null when they are open. */
export function outsideUploadsWords(environment: string | undefined = readFactoryVariables().FACTORY_ENV): string | null {
  return outsideUploadsRefusal(environment, scannerKind()) === null ? null : CLOSED_FOR_THE_OFFICE
}

/** Glitch hunt C8: the same, in the reader's language — what a portal screen says before a file is dropped. */
export function outsideUploadsWordsIn(locale: string): string | null {
  return outsideUploadsRefusal(readFactoryVariables().FACTORY_ENV, scannerKind(), locale)
}
// ---- end B-TH-085

/** 503 when uploads from outside are closed (above); glitch hunt C5–C8: with the issue `refusal/UPLOADS_CLOSED`. */
export function assertOutsideUploadsOpen(environment: string | undefined = readFactoryVariables().FACTORY_ENV): void {
  const refusal = outsideUploadsRefusal(environment, scannerKind())
  if (refusal) throw new DomainError('not_ready', refusal, [{ path: UPLOADS_CLOSED_ISSUE, message: refusal }])
}
