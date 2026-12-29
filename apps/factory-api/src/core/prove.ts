import { verifyPin as pinIsRight } from '@nexus/factory-domain/auth/floor/pin'
import { verifyPassword as passwordIsRight } from '@nexus/factory-domain/auth/password/password'
import { matchesPortalCode as codeIsRight } from '@nexus/factory-domain/auth/portal/codes'
import { mayAct } from './only-tell'

/**
 * Whether a PIN, a password or a mailed code is right. To try one is an act: it is counted, and after some wrong ones the person waits. So it has a door like
 * every act (./only-tell.ts), and everything of ours that asks it asks it here (./prove.vitest.test.ts).
 */
export const verifyPin: typeof pinIsRight = async (...given) => {
  mayAct()
  return pinIsRight(...given)
}

export const verifyPassword: typeof passwordIsRight = async (...given) => {
  mayAct()
  return passwordIsRight(...given)
}

export const matchesPortalCode: typeof codeIsRight = (...given) => {
  mayAct()
  return codeIsRight(...given)
}
