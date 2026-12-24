/**
 * Messages — the live hints of the Messages page: "a chat got a message", "a chat changed", "somebody writes here". SSE
 * subscribers of GET /api/messages/events read the list and the open chat again when one arrives. Ids only: a buyer's
 * words or name never travel on a bus. A lost hint costs a few seconds until the page's next read.
 *
 * The bus itself (local delivery, other replicas, replay) is lib/events/bus.ts, as review-events.service.ts uses it.
 */
import { createCrossReplicaBus } from '../lib/events/bus.js'
import type { EventType } from '@nexus/events'
import type { MessageLiveEvent } from '@nexus/shared/messages'

const CARRIED = ['message.received', 'message.thread.changed', 'message.writing'] as const satisfies readonly EventType[]

const bus = createCrossReplicaBus<MessageLiveEvent>({ name: 'message-sse', types: CARRIED, replay: { max: 100, ttlMs: 5 * 60_000 } })

export const publishMessageEvent = (event: MessageLiveEvent): void => bus.publish(event)
export const subscribeMessageEvents = (listener: (event: MessageLiveEvent) => void): (() => void) => bus.subscribe(listener)
export const replayMessageEventsSince = (sinceMs: number): MessageLiveEvent[] => bus.replaySince(sinceMs)

/** A chat changed: the page reads it again. Call it after the commit, never inside a transaction. */
export const threadChanged = (threadId: string): void => publishMessageEvent({ type: 'message.thread.changed', threadId, ts: Date.now() })

/** Attach this process to events raised on OTHER replicas. Call once at boot. */
export const startMessageEventIntake = (): Promise<void> => bus.startIntake()
export const stopMessageEventIntake = (): Promise<void> => bus.stopIntake()
