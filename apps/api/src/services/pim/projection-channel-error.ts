/**
 * The Variants page of a store reads the store itself. When the store does not answer, the person must see THAT, with the
 * store's own reason — not "Nexus could not finish" (a 500), which sends them to look for a fault in the wrong place.
 * 424: the request was fine, what it depends on was not there. `sendError` passes a 4xx with a code on as it is.
 */
import { channelLabel } from '@nexus/shared/channel-label'

export class ChannelUnreadableError extends Error {
  readonly statusCode = 424
  readonly code = 'channel_unreadable'
}

/** A store read that failed, in one sentence. An error that is not one line (a database or code fault) keeps its own type. */
export function channelReadError(channel: string, error: unknown): unknown {
  const message = error instanceof Error ? error.message.trim() : ''
  const classified = typeof (error as { statusCode?: unknown } | null)?.statusCode === 'number'
  if (channel.toUpperCase() !== 'SHOPIFY' || classified || !message || message.length > 240 || message.includes('\n')) return error
  return Object.assign(new ChannelUnreadableError(`${channelLabel(channel)} did not answer, so its variants cannot be shown. ${/[.!?]$/.test(message) ? message : `${message}.`}`), { cause: error })
}
