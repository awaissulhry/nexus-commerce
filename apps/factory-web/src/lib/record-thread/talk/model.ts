import { z } from 'zod'

/**
 * The talk before the order, in the chat of both doors (the API: platform/threads/talk-before.ts). A sent order has its own conversation, and the order
 * made from it another; no message moves. The order's chat says on top where the talk before it is (`before`); the sent order's chat stays to read, and
 * says in the place of its box which order it is now (`now`). Each is there only where it is so, and only for who may open the other one.
 */
export interface TalkBefore {
  readonly type: string
  readonly id: string
}
export interface NowOrder {
  readonly type: string
  /** Null: this reader may not open it. */
  readonly id: string | null
  /** The order's number as this reader knows it; null: none. */
  readonly number: string | null
}

// An answer this page does not know draws nothing: the conversation itself stays.
export const talkBeforeSchema = z.object({ type: z.string(), id: z.string() }).optional().catch(undefined)
export const nowOrderSchema = z.object({ type: z.string(), id: z.string().nullable(), number: z.string().nullable() }).optional().catch(undefined)

/** A conversation the chat opens. */
export interface TalkTarget {
  readonly type: string
  readonly id: string
  readonly label: string
}

type T = (key: string, params?: Record<string, string | number>) => string

/** The door on top of an order's chat; null: no line. Its label stands until the chat knows the conversation's own name. */
export const beforeDoor = (before: TalkBefore | undefined, t: T): TalkTarget | null => (before ? { type: before.type, id: before.id, label: t('talk.before') } : null)

/** What stands in the place of the box of a sent order's chat once it is an order; null: the box. */
export function nowLine(now: NowOrder | undefined, t: T): { readonly words: string; readonly door: TalkTarget | null } | null {
  if (!now) return null
  const words = now.number ? t('talk.now', { number: now.number }) : t('talk.nowPlain')
  return { words, door: now.id ? { type: now.type, id: now.id, label: now.number ?? t('talk.nowPlain') } : null }
}
