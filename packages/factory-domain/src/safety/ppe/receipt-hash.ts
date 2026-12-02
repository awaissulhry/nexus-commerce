import { createHash } from 'node:crypto'
import { signedReceiptText, type SignedReceipt, type StatementLanguage } from './rules'

/**
 * owr-b-50: server-only (it hashes with node:crypto). The receipt's SHA-256 and which statement it binds, moved out of
 * safety/ppe/rules.ts, which the web's PPE screens import for their lists and checks: keeping the hash there pulled Next's crypto
 * polyfill into the browser bundle.
 */

export const sha256Hex = (text: string): string => createHash('sha256').update(text).digest('hex')

/** Which statement a kept SHA-256 binds (the person's language at the tablet), or null when neither reproduces it. */
export function signedLanguageOf(receipt: Omit<SignedReceipt, 'language'>, sha256: string): StatementLanguage | null {
  for (const language of ['it', 'en'] as const) if (sha256Hex(signedReceiptText({ ...receipt, language })) === sha256) return language
  return null
}
