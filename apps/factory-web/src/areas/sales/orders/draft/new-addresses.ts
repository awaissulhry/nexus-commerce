import { addressOfIssue, type AddressShown } from '@nexus/factory-domain/parties/address-approval'
import { isApiError, issuePath } from '../../../../lib/api/errors'

/** The delivery addresses a refusal asks to read before the yes, with their words as they are now; none: it was about something else. */
export const unreadAddressesOf = (error: unknown): AddressShown[] =>
  isApiError(error) && error.status === 409 ? error.issues.flatMap((issue) => addressOfIssue({ path: issuePath(issue), message: issue.message }) ?? []) : []

/** What a press says of the addresses it showed: each with the version it was read at. */
export const addressesNamed = (shown: readonly AddressShown[]): { addressesRead?: { id: string; version: number }[] } => (shown.length > 0 ? { addressesRead: shown.map(({ id, version }) => ({ id, version })) } : {})
