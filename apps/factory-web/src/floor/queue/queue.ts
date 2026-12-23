import { ACCIDENT_REPORT_KIND, QUEUED_ACTIONS, type FloorSyncKind } from '@nexus/factory-domain/floor-sync/kinds'
import { waitsForNobody } from '@nexus/factory-domain/floor-sync/rules'
import type { ScanIdKind } from '@nexus/factory-domain/numbering/kinds'
import type { ApiClient } from '../../lib/api/client'
import { isApiError } from '../../lib/api/errors'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { discardRefused, fetchMine, sendDeviceHurt, sendDeviceReport, sendQueue, type MineAnswer, type SentEvent } from './api'
import { applyAnswers, applyClosed, HURT_AGAIN_MS, isCall, isHurt, isLow, nextSend, NOBODY, overtakenCalls, pruned, SEND_LIMIT_MS, sendLimitOf, remainingOf, takeNumber, withBlocks, type ClockCheck, type Numbers, type QueueItem, type StorageState } from './model'
import { EMPTY_META, mergeMeta, type Meta, type QueueStorage } from './storage'
import { addSent, sentEntryOf, type SentNote } from '../me/sent-log' // owr-s5-20 step 14: My record keeps what went at once, on the device

/**
 * The tablet's offline queue at run time (B-W0-30; PLT-237, PLT-239, PLT-240, PLT-242; design floor.sync): every floor
 * action that may queue (factory-domain floor-sync QUEUED_ACTIONS) is saved here first — "Saved on this tablet", one
 * tick — and sent in the queue's order when the network is there; the server's answer moves it to "Recorded by the
 * office" (two ticks), or to the refused list with its reason and one fix. A call for help goes before everything else, in
 * a send of its own; the one for a person hurt does not even wait for a send that is under way (sendHurt). Sends happen when the network comes back,
 * when the screen comes back into view, after each new action, and on a timer while anything waits; one at a time.
 * A label the action prints offline takes its number from the tablet's own block (the queue tops the blocks up with
 * each send). Actions that need a number from the office at once (receipts, inspections, releases) never come here:
 * their screens hold them while offline.
 */

export type QueueProblem = 'signedOut' | 'unavailable' | null

const isSignedOut = (error: unknown): boolean => isApiError(error) && error.kind === 'signed_out'
/** The office answered, with a failure; false: the network failed, so nothing else gets through either. */
const isAnswered = (error: unknown): boolean => isApiError(error) && error.status > 0

/** With nothing to send, the person's refused list is read again at most this often (the office may discard one). */
const REFRESH_EVERY_MS = 5 * 60_000

export interface QueueSnapshot {
  /** The stored queue was read. */
  readonly ready: boolean
  readonly online: boolean
  /** A send is in flight. */
  readonly sending: boolean
  readonly items: readonly QueueItem[]
  /** The server's last answer to a send. */
  readonly lastSentAt: string | null
  /** The tablet's clock against the server's, at the last send (PLT-240). */
  readonly clock: ClockCheck | null
  readonly numbers: Numbers
  /** The person's open refused actions on the server, and other people's counted (refreshed when online). */
  readonly server: MineAnswer | null
  readonly storage: StorageState & { readonly durable: boolean }
  /** Why the last send did not reach the office. */
  readonly problem: QueueProblem
}

export interface QueueContext {
  readonly deviceId: string | null
  /** The person signed in (null: nobody; nothing is sent). */
  readonly workerId: string | null
  /** The label kinds this tablet numbers offline (its permissions: making bundles → BUNDLE). */
  readonly numberKinds: readonly ScanIdKind[]
}

export interface QueueOptions {
  readonly now?: () => Date
  readonly newId?: () => string
  /** owr-a-gh3 (A7): runs a write alone on this device (default: the browser's Web Locks; a test passes its own). */
  readonly lock?: <T>(work: () => Promise<T>) => Promise<T>
}

/** owr-a-gh3 (A7): the device's queue lock — every tab of the floor app on this browser shares it (one writer at a time). */
export const QUEUE_LOCK = 'nexus-floor-queue'
const webLock = <T,>(work: () => Promise<T>): Promise<T> => {
  const locks = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { locks?: LockManager }).locks
  return locks ? (locks.request(QUEUE_LOCK, work) as Promise<T>) : work()
}

const eventOf = (item: QueueItem): SentEvent => ({ clientEventId: item.clientEventId, seq: item.seq, kind: item.kind, occurredAt: item.occurredAt, workerId: item.workerId, payload: item.payload })

export class FloorQueue {
  private snapshot: QueueSnapshot
  private meta: Meta = EMPTY_META
  private readonly listeners = new Set<() => void>()
  private context: QueueContext = { deviceId: null, workerId: null, numberKinds: [] }
  private flight: Promise<void> | null = null
  private again = false
  /** The calls for a person hurt, and the reports the device sends alone, that are on their way now; and the next try of those that did not get through. */
  private readonly hurt = new Set<string>()
  private hurtAgain: ReturnType<typeof setTimeout> | null = null
  private sends = 0
  /** When the refused list was last read from the server (ms). */
  private refreshedAt = 0
  /** The actions a send has named: the office may hold them, whatever became of its answer. */
  private readonly named = new Set<string>()
  private readonly now: () => Date
  private readonly newId: () => string
  private readonly lock: <T>(work: () => Promise<T>) => Promise<T>

  constructor(
    private readonly storage: QueueStorage,
    private readonly api: ApiClient,
    options: QueueOptions = {},
  ) {
    this.now = options.now ?? (() => new Date())
    this.newId = options.newId ?? (() => globalThis.crypto.randomUUID())
    this.lock = options.lock ?? webLock
    this.snapshot = { ready: false, online: true, sending: false, items: [], lastSentAt: null, clock: null, numbers: EMPTY_META.numbers, server: null, storage: { persisted: null, freeMb: null, durable: storage.durable }, problem: null }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): QueueSnapshot => this.snapshot

  private set(next: Partial<QueueSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next }
    for (const listener of this.listeners) listener()
  }

  /** Reads the stored queue (once); old recorded actions leave. A browser that refuses its storage starts empty, and says so. */
  async start(): Promise<void> {
    let stored: { items: QueueItem[]; meta: Meta }
    try {
      stored = await this.storage.load()
    } catch {
      this.set({ ready: true, storage: { ...this.snapshot.storage, durable: false } })
      return
    }
    const { items, meta } = stored
    const kept = pruned(items, this.now())
    const gone = items.filter((item) => !kept.includes(item)).map((item) => item.clientEventId)
    if (gone.length > 0) await this.storage.remove(gone)
    this.meta = meta
    // owr-a-gh3 (A7): two tabs before this fix may have given one place twice: the later action takes a new place (a send names each once).
    const renumbered = renumberedOf(kept, meta.nextSeq)
    if (renumbered.changed.length > 0) {
      this.meta = { ...this.meta, nextSeq: renumbered.nextSeq }
      await this.storage.save(renumbered.changed, this.meta)
    }
    this.set({ ready: true, items: renumbered.items, lastSentAt: meta.lastSentAt, numbers: meta.numbers })
  }

  setContext(context: QueueContext): void {
    const changed = context.deviceId !== this.context.deviceId || context.workerId !== this.context.workerId
    this.context = context
    // Also when the person signed out: a call for a person hurt that waits goes on by the device alone.
    if (changed) void this.sync()
  }

  setOnline(online: boolean): void {
    if (online === this.snapshot.online) return
    this.set({ online })
    if (online) void this.sync()
  }

  setStorage(storage: StorageState): void {
    this.set({ storage: { ...storage, durable: this.snapshot.storage.durable } })
  }

  /**
   * Saves the changed actions, then puts them into the list. owr-a-gh3 (glitch hunt 2026-12-07, row A9): into the list as it is AFTER
   * the save — an action kept while a send saved its answers (or answers saved while an action was kept) stays; before, the list made
   * before the save was set back over it, and the new action waited unseen until a reload.
   */
  private persist(changed: readonly QueueItem[], meta: Partial<Meta> = {}): Promise<void> {
    return this.lock(async () => {
      await this.freshMeta()
      await this.write(changed, meta)
    })
  }

  /** owr-a-gh3 (A7): the stored meta (another tab of this device may have written it) merged into this tab's. Inside the lock. */
  private async freshMeta(): Promise<void> {
    try {
      this.meta = mergeMeta((await this.storage.load()).meta, this.meta)
    } catch {
      // The browser refused its storage: this tab's own meta (the screen says the data may not be kept).
    }
  }

  /** Saves and lists the changed actions (inside the lock; `meta` merged so nothing taken goes back). */
  private async write(changed: readonly QueueItem[], meta: Partial<Meta> = {}): Promise<void> {
    this.meta = mergeMeta(this.meta, { ...this.meta, ...meta })
    await this.storage.save(changed, this.meta)
    const byId = new Map(changed.map((entry) => [entry.clientEventId, entry]))
    const current = this.snapshot.items
    const known = new Set(current.map((entry) => entry.clientEventId))
    const items = [...current.map((entry) => byId.get(entry.clientEventId) ?? entry), ...changed.filter((entry) => !known.has(entry.clientEventId))]
    this.set({ items, numbers: this.meta.numbers, lastSentAt: this.meta.lastSentAt })
  }

  /**
   * Saves one action on the tablet ("Saved on this tablet") and sends the queue when it can. A label the action prints
   * offline takes the next number of the tablet's own block (`ticketCode` of a bundle), unless the screen gave one.
   * `clientEventId`: the id an online try of this same action used (online-first.ts): the office may hold it already, and
   * then answers it `duplicate`. An id the queue holds is that action: it is kept once, and a send never names it twice.
   */
  /**
   * owr-s5-20 step 14 (look F6; P/floor.js:88,106): an action the office took at once (online first) — kept on THIS device only for the
   * signed-in person's My record (me/sent-log.ts: its kind, the basket's code, an answer's step; the newest 12 per person), never sent.
   */
  remember(kind: FloorSyncKind, payload: Readonly<Record<string, unknown>>, clientEventId: string, note?: SentNote): void {
    const { workerId } = this.context
    if (!workerId) return
    // owr-s5-24 step 7: what the screen knew and the payload does not say (a help call's basket code and type code), for My record only.
    addSent(sentEntryOf(kind, payload, clientEventId, workerId, this.now(), note))
    this.leave([{ kind, payload, workerId, occurredAt: this.now().toISOString() }])
  }

  async enqueue(kind: FloorSyncKind, payload: Readonly<Record<string, unknown>>, clientEventId?: string): Promise<QueueItem> {
    const { deviceId, workerId } = this.context
    if (!deviceId || !workerId) throw new Error('A floor action is saved for the person signed in on an enrolled tablet.')
    const held = clientEventId ? this.snapshot.items.find((entry) => entry.clientEventId === clientEventId) : undefined
    if (held) return held
    // owr-a-gh3 (A7): the place and the ticket number are taken alone on this device, from the stored meta (another tab's too).
    const item = await this.lock(async () => {
      await this.freshMeta()
      return this.keep(kind, payload, clientEventId, deviceId, workerId)
    })
    void this.sync()
    return item
  }

  /** The call for a person hurt, pressed on the page where nobody is signed in: kept like every action, sent by the device alone. `says`: somebody else is hurt too, or the open calls ring again. */
  async keepHurt(says: 'another' | 'again' | null = null): Promise<QueueItem> {
    const { deviceId } = this.context
    if (!deviceId) throw new Error('A call is kept on an enrolled device.')
    const item = await this.lock(async () => {
      await this.freshMeta()
      return this.keep('andon.call.send', { code: SAFETY_CODE, ...(says ? { [says]: true } : {}) }, undefined, deviceId, NOBODY)
    })
    void this.sync()
    return item
  }

  /** The action saved with the next place (and a ticket number from the tablet's block). Inside the lock. */
  private async keep(kind: FloorSyncKind, payload: Readonly<Record<string, unknown>>, clientEventId: string | undefined, deviceId: string, workerId: string): Promise<QueueItem> {
    let body: Record<string, unknown> = { ...payload }
    let numbered: QueueItem['numbered'] = null
    let numbers = this.meta.numbers
    const kindOfNumber = QUEUED_ACTIONS[kind].numbers
    if (kindOfNumber && body.ticketCode === undefined) {
      const taken = takeNumber(numbers, kindOfNumber)
      if (taken) {
        numbers = taken.numbers
        numbered = { kind: kindOfNumber, code: taken.code, blockId: taken.blockId, ref: taken.ref }
        body = { ...body, ticketCode: taken.code }
      }
      // No number left on the tablet: the office numbers the ticket when the action arrives.
    }
    const item: QueueItem = {
      clientEventId: clientEventId ?? this.newId(),
      seq: this.meta.nextSeq,
      kind,
      payload: body,
      occurredAt: this.now().toISOString(),
      workerId,
      deviceId,
      state: 'waiting',
      attempts: 0,
      refusal: null,
      recordedAt: null,
      result: null,
      numbered,
    }
    await this.write([item], { nextSeq: this.meta.nextSeq + 1, numbers })
    return item
  }

  /**
   * Takes an action out again that never left this phone (its Undo before the network came back): true, and it is gone. False once a send
   * named it, also when no answer came: the office may have it, so only the act's own Undo there is true.
   */
  takeOut(clientEventId: string): Promise<boolean> {
    return this.lock(async () => {
      const item = this.snapshot.items.find((entry) => entry.clientEventId === clientEventId)
      if (!item || item.state !== 'waiting' || item.attempts > 0 || this.named.has(clientEventId)) return false
      this.set({ items: this.snapshot.items.filter((entry) => entry !== item) })
      await this.storage.remove([clientEventId])
      return true
    })
  }

  /** Sends the queue now: the calls for a person hurt at once and beside everything, the reports that wait for nobody, the rest one send at a time. */
  sync(): Promise<void> {
    return Promise.all([this.sendHurt(), this.sendReports(), this.sendRest()]).then(() => undefined)
  }

  private sending(more: 1 | -1): void {
    this.sends += more
    this.set({ sending: this.sends > 0 })
  }

  /**
   * The calls for a person hurt, each in a request of its own. They wait for nothing: not for a send that hangs on weak Wi-Fi, not for each
   * other, and not for a person who signs in: with nobody signed in, or when the session ended, the enrolled device sends it by itself and it
   * names nobody. One that does not get through is tried again every few seconds until the office has it.
   */
  private async sendHurt(): Promise<void> {
    const { deviceId, workerId } = this.context
    if (!this.snapshot.ready || !this.snapshot.online || !deviceId) return
    const now = nextSend(this.snapshot.items.filter(isHurt), deviceId, undefined, workerId, this.hurt)
    if (now.length === 0) return
    for (const item of now) this.hurt.add(item.clientEventId)
    this.sending(1)
    const failed = (await Promise.all(now.map((item) => this.sendOneHurt(item)))).includes(false)
    this.sending(-1)
    if (failed) this.soonAgain()
  }

  private soonAgain(): void {
    this.hurtAgain ??= setTimeout(() => {
      this.hurtAgain = null
      void this.sendHurt()
      void this.sendReports()
    }, HURT_AGAIN_MS)
  }

  /**
   * The reports of accidents while nobody is signed in: the enrolled device sends each by itself, with who pressed it and when, and tries again
   * until the office answers. With somebody signed in they go with the queue, before everything else.
   */
  private async sendReports(): Promise<void> {
    const { deviceId, workerId } = this.context
    // The office ended the session: for the reports that is as nobody signed in.
    if (!this.snapshot.ready || !this.snapshot.online || !deviceId || (workerId !== null && this.snapshot.problem !== 'signedOut')) return
    const now = nextSend(this.snapshot.items.filter((item) => item.kind === ACCIDENT_REPORT_KIND), deviceId, undefined, null, this.hurt)
    if (now.length === 0) return
    for (const item of now) this.hurt.add(item.clientEventId)
    this.sending(1)
    let failed = false
    for (const item of now) {
      try {
        const answer = await sendDeviceReport(this.api, eventOf(item), SEND_LIMIT_MS)
        const items = applyAnswers(this.snapshot.items, [answer.event])
        await this.persist(items.filter((entry, index) => entry !== this.snapshot.items[index]), { lastSentAt: answer.serverTime })
        // That the session ended stays said: the device went on without it.
        this.set({ clock: answer.clock, ...(this.snapshot.problem === 'unavailable' ? { problem: null } : {}) })
      } catch (error) {
        failed = true
        this.set({ problem: isSignedOut(error) ? 'signedOut' : 'unavailable' })
      } finally {
        this.hurt.delete(item.clientEventId)
      }
    }
    this.sending(-1)
    if (failed) this.soonAgain()
    // Somebody signed in meanwhile: what did not get through goes with the queue.
    if (failed && workerId === null && this.context.workerId !== null) void this.sendRest()
  }

  /** False: the office gave no answer, so it is sent again. */
  private async sendOneHurt(item: QueueItem): Promise<boolean> {
    try {
      const named = this.context.workerId !== null && item.workerId !== NOBODY
      const answer = named ? await sendQueue(this.api, { sentAt: this.now().toISOString(), events: [eventOf(item)] }, SEND_LIMIT_MS).catch((error: unknown) => (isSignedOut(error) ? null : Promise.reject(error))) : null
      if (answer === null) {
        const alone = await sendDeviceHurt(this.api, { clientEventId: item.clientEventId, occurredAt: item.occurredAt, ...(item.payload.again === true ? { again: true } : {}), ...(item.payload.another === true ? { another: true } : {}) }, SEND_LIMIT_MS)
        const at = this.now().toISOString()
        const items = applyAnswers(this.snapshot.items, [{ clientEventId: item.clientEventId, status: 'accepted', serverTime: at, result: { type: 'HelpCall', id: alone.call.id }, refusal: null }])
        await this.persist(items.filter((entry, index) => entry !== this.snapshot.items[index]), { lastSentAt: at })
        return true
      }
      const items = applyAnswers(this.snapshot.items, answer.events)
      await this.persist(items.filter((entry, index) => entry !== this.snapshot.items[index]), { lastSentAt: answer.serverTime })
      this.set({ clock: answer.clock, problem: null })
      return true
    } catch (error) {
      this.set({ problem: isSignedOut(error) ? 'signedOut' : 'unavailable' })
      return false
    } finally {
      this.hurt.delete(item.clientEventId)
    }
  }

  /** The rest (one send at a time; a call during a send sends once more after it, before it resolves). */
  private sendRest(): Promise<void> {
    if (this.flight) {
      this.again = true
      return this.flight
    }
    this.flight = (async () => {
      try {
        do {
          this.again = false
          await this.run()
        } while (this.again)
      } finally {
        this.flight = null
      }
    })()
    return this.flight
  }

  private async run(): Promise<void> {
    const { deviceId, workerId, numberKinds } = this.context
    if (!this.snapshot.ready || !this.snapshot.online || !deviceId || !workerId) return
    // Never one that the device is sending by itself at this moment.
    const rests = () => this.snapshot.items.filter((item) => !isHurt(item) && !this.hurt.has(item.clientEventId))
    // Nothing to send and no label numbers to top up: only the refused list is read again now and then.
    const due = (numbers: Numbers) => numberKinds.filter((kind) => !numbers.scanTag || isLow(numbers, kind))
    if (nextSend(rests(), deviceId, undefined, workerId).length === 0 && due(this.meta.numbers).length === 0) {
      if (this.now().getTime() - this.refreshedAt >= REFRESH_EVERY_MS || this.snapshot.items.some((item) => item.state === 'refused')) await this.refresh().catch(() => undefined)
      return
    }
    this.sending(1)
    // The calls for help and the reports of accidents this run sent: they go first, in a send of their own (model.ts nextSend); one that failed or
    // was refused holds nothing else.
    const called = new Set<string>()
    let failedCall = false
    /** After a failed send of several, each of them goes alone: what one of them does is never said of the others. */
    let alone = false
    let rest = 0
    try {
      for (let round = 0; round < 20; round++) {
        const next = nextSend(rests(), deviceId, undefined, workerId, called)
        // Calls, and the reports of accidents: whatever becomes of them (sent, failed, refused), the rest goes after them.
        const first = next.some((item) => waitsForNobody(item.kind))
        const batch = first && alone ? [...next.filter(isCall), ...next.filter((item) => !isCall(item) && waitsForNobody(item.kind))].slice(0, 1) : next
        // The tablet's own counts only for the kinds running low (or before it knows its blocks): each top-up is audited.
        const blocks = first ? [] : due(this.meta.numbers).map((kind) => ({ kind, remaining: remainingOf(this.meta.numbers, kind) }))
        if (batch.length === 0 && (rest > 0 || blocks.length === 0)) break
        if (first) for (const item of batch) called.add(item.clientEventId)
        else rest++
        for (const item of batch) this.named.add(item.clientEventId)
        const sent = sendQueue(this.api, {
          sentAt: this.now().toISOString(),
          events: batch.map(eventOf),
          ...(blocks.length > 0 ? { blocks } : {}),
        }, sendLimitOf(batch.length))
        const answer = first ? await sent.catch((error: unknown) => (isSignedOut(error) || !isAnswered(error) ? Promise.reject(error) : null)) : await sent
        if (answer === null) {
          if (batch.length > 1) {
            alone = true
            for (const item of batch) called.delete(item.clientEventId)
          } else failedCall = true
          continue
        }
        const items = applyAnswers(this.snapshot.items, answer.events)
        const changed = items.filter((item, index) => item !== this.snapshot.items[index])
        const numbers = answer.blocks ? withBlocks(this.meta.numbers, answer.blocks.scanTag, answer.blocks.blocks) : this.meta.numbers
        await this.persist(changed, { lastSentAt: answer.serverTime, numbers })
        this.leave(changed.filter((item) => item.state === 'recorded'))
        this.set({ clock: answer.clock, problem: null })
        // Everything answered was taken; another round after what goes first, and when the send was full.
        if (first) continue
        if (batch.length < 50 || answer.events.every((event) => event.status === 'waiting')) break
      }
      if (failedCall) this.set({ problem: 'unavailable' })
      // owr-a-gh3 (glitch hunt A13): the refused list read after a send that landed — its failure is no "the office did not answer".
      await this.refresh().catch(() => undefined)
    } catch (error) {
      this.set({ problem: isSignedOut(error) ? 'signedOut' : 'unavailable' })
      if (isSignedOut(error)) void this.sendReports()
    } finally {
      this.sending(-1)
    }
  }

  /** Reads the person's refused actions from the server; ones the office discarded leave this tablet's list. */
  async refresh(): Promise<void> {
    if (!this.snapshot.online || !this.context.workerId) return
    const server = await fetchMine(this.api)
    this.refreshedAt = this.now().getTime()
    const open = new Set(server.refused.map((row) => row.id))
    const shareAll = server.subject === 'STATION'
    const closed = new Map<string, 'DISCARDED'>()
    for (const item of this.snapshot.items) {
      const mine = shareAll || item.workerId === this.context.workerId
      if (item.state === 'refused' && mine && item.refusal?.id && !open.has(item.refusal.id)) closed.set(item.refusal.id, 'DISCARDED')
    }
    if (closed.size > 0) {
      const items = applyClosed(this.snapshot.items, closed)
      await this.persist(items.filter((item, index) => item !== this.snapshot.items[index]))
    }
    this.set({ server })
  }

  /** A refused call leaves the list when the same call went out later (model.ts overtakenCalls); not now (no network): at the next one. */
  private leave(went: readonly Pick<QueueItem, 'kind' | 'payload' | 'workerId' | 'occurredAt'>[]): void {
    for (const item of overtakenCalls(this.snapshot.items, went)) void this.discard(item.clientEventId).catch(() => undefined)
  }

  /** "Discard" (design sync.discard): the refused action will not be recorded; the team leader sees it was discarded. */
  async discard(clientEventId: string): Promise<boolean> {
    const item = this.snapshot.items.find((entry) => entry.clientEventId === clientEventId)
    const refusedId = item?.refusal?.id
    if (!item || item.state !== 'refused' || !refusedId || !this.snapshot.online) return false
    await discardRefused(this.api, refusedId)
    const items = this.snapshot.items.map((entry) => (entry === item ? { ...entry, state: 'discarded' as const } : entry))
    await this.persist([items.find((entry) => entry.clientEventId === clientEventId)!])
    await this.refresh().catch(() => undefined)
    return true
  }

  /** "Discard" of a refused action the server keeps and this tablet no longer holds (after a data loss). */
  async discardServer(refusedId: string): Promise<void> {
    await discardRefused(this.api, refusedId)
    await this.refresh()
  }
}

/**
 * owr-a-gh3 (A7): the actions that may still be sent with a place another one holds get new places after every place in use (the
 * earlier action, by the tablet's clock, keeps its own); the rest stay as they are.
 */
export function renumberedOf(items: readonly QueueItem[], nextSeq: number): { readonly items: QueueItem[]; readonly changed: QueueItem[]; readonly nextSeq: number } {
  const open = (item: QueueItem) => item.state === 'waiting' || (item.state === 'refused' && item.refusal !== null && !item.refusal.final)
  let next = Math.max(nextSeq, ...items.map((item) => item.seq + 1))
  const seen = new Set<number>()
  const moved = new Map<string, QueueItem>()
  for (const item of [...items].filter(open).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.seq - b.seq)) {
    if (!seen.has(item.seq)) {
      seen.add(item.seq)
      continue
    }
    moved.set(item.clientEventId, { ...item, seq: next++ })
  }
  return { items: items.map((item) => moved.get(item.clientEventId) ?? item), changed: [...moved.values()], nextSeq: next }
}
