import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * The event a job of the server works on (platform/outbox/dispatch.ts). A job writes under the number of the request that began it, so that the chain can be
 * followed; what it writes is still not what that request wrote. It happens later, and the person who pressed has not seen it. So every event a job writes names
 * the event that caused it, whichever caller the job makes for itself: command.ts asks here when the command does not say it.
 */
const handled = new AsyncLocalStorage<string>()

export const whileHandling = <T>(eventId: string, work: () => Promise<T>): Promise<T> => handled.run(eventId, work)

/** The event whose job runs now; undefined in a request. */
export const handledEvent = (): string | undefined => handled.getStore()
