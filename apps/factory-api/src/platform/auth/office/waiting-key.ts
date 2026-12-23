import type { AuthSecrets } from '../sessions/secrets'

/**
 * The key of an authenticator that waits for its first code (User.totpPendingSecretEnc): sealed together with the moment it was made, and good
 * for an hour. After that nobody can finish the set-up with it, and it is gone at once when the person cancels. The key itself is given out once,
 * when it is made.
 */
const GOOD_FOR_MS = 60 * 60_000

export const sealWaitingKey = (secrets: AuthSecrets, secret: string, now: Date): string => secrets.seal(`${secret} ${now.toISOString()}`)

/**
 * The key while it is good; null: none waits, it is too old, it says no moment, or it was sealed with a secret of before. That one is no fault of
 * the page that asks (every page of the office does): the person starts the set-up again.
 */
export function openWaitingKey(secrets: AuthSecrets, sealed: string | null, now: Date): string | null {
  if (sealed === null) return null
  let opened: string
  try {
    opened = secrets.open(sealed)
  } catch {
    return null
  }
  const [secret, at] = opened.split(' ')
  const age = now.getTime() - Date.parse(at ?? '')
  return secret && age <= GOOD_FOR_MS ? secret : null
}
