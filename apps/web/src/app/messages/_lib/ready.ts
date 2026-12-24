/**
 * Messages — the parts of the server that do not answer yet (501 NOT_READY). The page draws their buttons grey with this
 * reason instead of letting a person press into nothing. The change that builds a part sets its line to `null`.
 */
export const NOT_YET = {
  draftAi: 'Claude cannot write drafts here yet. “Copy chat for AI” works today.',
  translate: 'Nexus cannot translate yet. Copy the chat for an AI, or use a saved answer.',
  sizeCard: 'Nexus cannot learn from this yet.',
} as const satisfies Record<string, string | null>
export type NotYet = { draftAi: string | null; translate: string | null; sizeCard: string | null }
export const READY: NotYet = NOT_YET
