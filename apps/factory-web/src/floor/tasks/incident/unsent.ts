import type { IncidentKind } from '@nexus/factory-domain/safety/incidents/rules'
import type { QueueSnapshot } from '../../queue/queue'
import { AGAIN_MS, HANGS_MS, KEEPS_VERSION_MS, photoPauseMs, type PhotoWay } from '../shared/goes-later'
import { queuedView } from '../shared/queued'
import type { TaskOutcome, TaskProblem } from '../shared/task-api'
import type { TickState } from '../shared/view/TaskParts'
import type { ReportAnswer, ReportState } from './api'
import { isKnownRefusal, nextUpload, photoName, type IncidentDraft, type PhotoUpload, type ReportBody, type WherePick } from './model'

/**
 * The reports of this app that the office has not got whole: one without a name that waits for the network, and the photos of any. They were the page's own,
 * and the page went with the phone's Back key, with one tap on another page, with the sign-out of a tablet that nobody touched: a danger that somebody
 * reported was gone without a word. Now they outlive their page:
 *
 *   the page is left     they go by themselves, once (the key stays the same), and the photos after them; every page says that one waits (view/UnsentLines.tsx)
 *   nobody is signed in  they wait for their own person. Never in the time of the next one: a report without a name that comes in the first second of
 *                        somebody's work would point at them, or at who was there before
 *   they sign in again   it still waits for a while, by chance: in the first second of their own work it would point at them just the same
 *   the app is closed    a report without a name is lost: it is written nowhere on the device, where others could read it. The browser asks before that
 *
 * A report with a name is safe in the device's queue; only its photos are here.
 */
export interface UnsentReport {
  /** Without a name: the key it is sent under. With it: its id in the queue. */
  readonly id: string
  readonly person: string
  readonly at: number
  readonly kind: IncidentKind
  readonly where: WherePick | null
  readonly place: string
  /** Without a name, until the office has it: what is sent, and what was written (to look at again when the office says no). */
  readonly unnamed: { readonly body: ReportBody; readonly draft: IncidentDraft } | null
  readonly anonymous: boolean
  readonly ticks: TickState
  /** Why it waits; null: its first request is on the way. */
  readonly why: 'offline' | 'unavailable' | null
  readonly busy: boolean
  readonly problem: TaskProblem | null
  readonly refusal: { readonly code: string; readonly message: string } | null
  readonly incidentId: string | null
  readonly number: string | null
  /** When the office's answer named it: photos may follow for a while. */
  readonly since: string | null
  readonly seenAt: string | null
  readonly closed: boolean
  /** The office knows it no more: nothing is asked again. */
  readonly gone: boolean
  readonly uploads: readonly PhotoUpload[]
  /** The office refused a photo, and the person has not looked since. */
  readonly unread: boolean
}

export interface UnsentSnapshot {
  readonly reports: readonly UnsentReport[]
  /** The one its page shows now. */
  readonly shown: string | null
  /** The one a line was tapped for: its page opens it. */
  readonly asked: string | null
  /** A report that arrived while its page was not open, a moment ago. */
  readonly arrived: { readonly person: string; readonly number: string } | null
}

export type UnsentWhat = 'refused' | 'report' | 'photoRefused' | 'photo'

export interface UnsentDeps {
  /** `still`: its person is still signed in, since then without a break. */
  readonly send: (body: ReportBody, key: string, still: () => boolean) => Promise<TaskOutcome<ReportAnswer>>
  readonly read: (incidentId: string) => Promise<TaskOutcome<ReportState>>
  readonly photo: (incidentId: string, blob: Blob, name: string, way: PhotoWay, still: () => boolean) => Promise<TaskOutcome<unknown>>
  readonly signedOut: () => void
}

export const ARRIVED_MS = 10_000
/** After its person signed in again, one without a name waits so long: at least, and at most. */
export const QUIET_MS = { least: 20_000, most: 90_000 } as const

const later = (): { readonly ok: false; readonly problem: TaskProblem } => ({ ok: false, problem: { kind: 'unavailable' } })
const quiet = (problem: TaskProblem): boolean => problem.kind === 'offline' || problem.kind === 'unavailable' || problem.kind === 'signedOut'
const ups = (report: UnsentReport): boolean => report.ticks !== 'refused' && report.uploads.some((photo) => photo.state !== 'added' && !photo.refusal)

/** What of this report still waits; null: nothing. */
export const waitsOf = (report: UnsentReport): UnsentWhat | null =>
  report.unnamed ? (report.ticks === 'refused' ? 'refused' : 'report') : ups(report) ? 'photo' : report.unread ? 'photoRefused' : null

export class UnsentReports {
  private snapshot: UnsentSnapshot = { reports: [], shown: null, asked: null, arrived: null }
  private person: string | null = null
  /** One for each time that somebody signed in or out. */
  private turn = 0
  private online = false
  private readonly photos = new Map<string, { readonly blob: Blob; readonly way: PhotoWay }>()
  private readonly working = new Set<string>()
  private readonly resting = new Map<string, ReturnType<typeof setTimeout>>()
  /** How often in a row a report's photo did not go. The report itself is small, and is tried every time. */
  private readonly fails = new Map<string, number>()
  /** Without a name, and its person has just signed in again: it goes from this moment on. */
  private readonly quietUntil = new Map<string, number>()
  private readonly listeners = new Set<() => void>()
  private leave: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly deps: UnsentDeps,
    private readonly chance: () => number = Math.random,
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  readonly getSnapshot = (): UnsentSnapshot => this.snapshot
  readonly of = (id: string): UnsentReport | null => this.snapshot.reports.find((report) => report.id === id) ?? null

  /** Who is signed in, and whether the server answers. */
  readonly setContext = (person: string | null, online: boolean): void => {
    if (person === this.person && online === this.online) return
    if (person !== this.person) {
      this.turn += 1
      // Its photos too: the office sees when each came.
      for (const report of this.snapshot.reports) if (report.anonymous && report.person === person && waitsOf(report) !== null) this.waitQuietly(report.id)
    }
    this.person = person
    this.online = online
    for (const timer of this.resting.values()) clearTimeout(timer)
    this.resting.clear()
    this.fails.clear()
    this.run()
  }

  /** "Send" was pressed. From here on it is not the page's any more, whatever comes of its first request. */
  readonly add = (pressed: { readonly id: string; readonly person: string; readonly draft: IncidentDraft; /** Without a name. */ readonly body: ReportBody | null }, shown: boolean): void => {
    const { id, person, draft, body } = pressed
    for (const photo of draft.photos) this.photos.set(photo.id, { blob: photo.blob, way: { key: photo.id } })
    const report: UnsentReport = {
      id,
      person,
      at: Date.now(),
      kind: draft.kind!,
      where: draft.where,
      place: draft.place,
      unnamed: body ? { body, draft } : null,
      anonymous: body !== null,
      ticks: 'saved',
      why: body && !this.online ? 'offline' : null,
      busy: false,
      problem: null,
      refusal: null,
      incidentId: null,
      number: null,
      since: null,
      seenAt: null,
      closed: false,
      gone: false,
      uploads: draft.photos.map((photo, index) => ({ id: photo.id, name: photoName(null, index + 1), state: 'waiting' as const })),
      unread: false,
    }
    this.put({ reports: [...this.snapshot.reports, report], ...(shown ? { shown: id } : {}) })
    if (body) {
      setTimeout(() => {
        const now = this.of(id)
        if (now?.unnamed && now.why === null) this.change(id, { why: 'unavailable' })
      }, HANGS_MS)
    }
    this.run()
  }

  /** The page shows this one; null: none, or the page is gone. */
  readonly show = (id: string | null): void => {
    if (this.snapshot.shown === id) return
    const before = this.snapshot.shown
    const reports = this.snapshot.reports.map((report) => (report.id === before ? { ...report, unread: false } : report))
    this.put({ reports, shown: id })
  }

  /** A line was tapped: its page takes it. */
  readonly ask = (id: string): void => this.put({ asked: id })
  readonly takeAsked = (): string | null => {
    const { asked } = this.snapshot
    if (asked !== null) this.put({ asked: null })
    return asked !== null && this.of(asked)?.person === this.person ? asked : null
  }

  /** Out of the book: thrown away on purpose, sent with the name instead, or back in the form because the office said no. */
  readonly take = (id: string): IncidentDraft | null => {
    const report = this.of(id)
    for (const photo of report?.uploads ?? []) this.photos.delete(photo.id)
    this.put({ reports: this.snapshot.reports.filter((one) => one.id !== id) })
    return report?.unnamed?.draft ?? null
  }

  readonly addPhoto = (id: string, photo: { readonly id: string; readonly blob: Blob }): void => {
    const report = this.of(id)
    if (!report) return
    this.photos.set(photo.id, { blob: photo.blob, way: { key: photo.id } })
    this.change(id, { uploads: [...report.uploads, { id: photo.id, name: photoName(report.number, report.uploads.length + 1), state: 'waiting' }] })
    this.run()
  }

  /** The person's own "Try again": of the report, or of one photo. */
  readonly again = (id: string, photoId?: string): void => {
    this.quietUntil.delete(id)
    this.fails.delete(id)
    clearTimeout(this.resting.get(id))
    this.resting.delete(id)
    if (photoId !== undefined) this.changePhoto(id, photoId, { state: 'waiting', refusal: null })
    this.run()
  }

  /** The queue's word on the reports with a name: once the office has one, its photos follow. */
  readonly queueSays = (queue: Pick<QueueSnapshot, 'items' | 'online' | 'sending'>): void => {
    for (const report of this.snapshot.reports) {
      if (report.anonymous || report.incidentId !== null) continue
      const view = queuedView(queue, report.id)
      if (!view) continue
      const result = view.ticks === 'recorded' ? view.item?.result : null
      const incidentId = result?.type === 'Incident' ? result.id : null
      if (view.ticks === report.ticks && incidentId === null && (view.refusal?.code ?? null) === (report.refusal?.code ?? null)) continue
      this.change(report.id, {
        ticks: view.ticks,
        refusal: view.refusal ? { code: view.refusal.code, message: view.refusal.message } : null,
        ...(incidentId === null ? {} : { incidentId, since: new Date().toISOString() }),
      })
    }
    this.run()
  }

  /** Its number and "seen by safety", read again. */
  readonly refresh = async (id: string): Promise<void> => {
    const incidentId = this.of(id)?.incidentId
    if (!incidentId) return
    const still = this.still()
    const answer = await this.deps.read(incidentId).catch(later)
    if (answer.ok) return this.change(id, { number: answer.value.number, seenAt: answer.value.seenAt, closed: answer.value.closed })
    if (answer.problem.kind === 'signedOut') return still() ? this.deps.signedOut() : undefined
    // The office knows no such report any more: no photo can follow it.
    if (!quiet(answer.problem)) this.change(id, { uploads: this.of(id)?.uploads.map((photo) => (photo.state === 'added' ? photo : { ...photo, state: 'failed' as const, refusal: 'NOT_OPEN' })) ?? [], unread: true, gone: true })
  }

  /** Whoever is signed in now, without a break: a late answer of before is nobody's business any more. */
  private still(): () => boolean {
    const { turn } = this
    return () => this.turn === turn
  }

  private waitQuietly(id: string): void {
    const wait = Math.round(QUIET_MS.least + this.chance() * (QUIET_MS.most - QUIET_MS.least))
    this.quietUntil.set(id, Date.now() + wait)
    setTimeout(() => this.run(), wait)
  }

  private run(): void {
    if (this.person === null || !this.online) return
    for (const report of this.snapshot.reports) {
      if (report.person !== this.person || this.working.has(report.id) || this.resting.has(report.id) || (this.quietUntil.get(report.id) ?? 0) > Date.now()) continue
      const step = this.next(report)
      if (!step) continue
      this.working.add(report.id)
      void step().then((went) => {
        this.working.delete(report.id)
        const now = this.of(report.id)
        if (went) this.fails.delete(report.id)
        if (!went && now) {
          if (!now.unnamed) this.fails.set(report.id, (this.fails.get(report.id) ?? 0) + 1)
          clearTimeout(this.resting.get(report.id))
          this.resting.set(
            report.id,
            setTimeout(() => {
              this.resting.delete(report.id)
              this.run()
            }, now.unnamed ? AGAIN_MS : photoPauseMs(this.fails.get(report.id) ?? 1)),
          )
        }
        this.run()
      })
    }
  }

  /** The next thing to do for a report. It answers whether it went; else there is a pause. */
  private next(report: UnsentReport): (() => Promise<boolean>) | null {
    if (report.unnamed) return report.ticks === 'refused' ? null : () => this.sendIt(report.id, report.unnamed!.body)
    const { incidentId } = report
    if (incidentId === null || report.gone) return null
    // Named by the report's number, which a report with a name gets only by asking.
    if (report.number === null) return () => this.refresh(report.id).then(() => this.of(report.id)?.number != null)
    const photo = nextUpload(report.uploads) ?? report.uploads.find((one) => one.state === 'failed' && !one.refusal)
    return photo ? () => this.sendPhoto(report.id, incidentId, photo, report.uploads.indexOf(photo)) : null
  }

  private async sendIt(id: string, body: ReportBody): Promise<boolean> {
    this.change(id, { busy: true })
    const still = this.still()
    const answer = await this.deps.send(body, id, still).catch(later)
    if (answer.ok) {
      const { id: incidentId, number } = answer.value.incident
      const report = this.of(id)
      if (!report) return true
      if (this.snapshot.shown !== id) this.sayArrived(report.person, number)
      this.change(id, { busy: false, unnamed: null, ticks: 'recorded', incidentId, number, since: new Date().toISOString(), uploads: report.uploads.map((photo, index) => ({ ...photo, name: photoName(number, index + 1) })) })
      return true
    }
    if (quiet(answer.problem)) {
      this.change(id, { busy: false, why: answer.problem.kind === 'offline' ? 'offline' : 'unavailable' })
      if (answer.problem.kind === 'signedOut' && still()) this.deps.signedOut()
      return false
    }
    this.change(id, { busy: false, ticks: 'refused', problem: answer.problem })
    return true
  }

  private async sendPhoto(id: string, incidentId: string, photo: PhotoUpload, index: number): Promise<boolean> {
    const taken = this.photos.get(photo.id)
    if (!taken) {
      this.changePhoto(id, photo.id, { state: 'failed', refusal: 'PHOTO_WINDOW' })
      return true
    }
    this.changePhoto(id, photo.id, { state: 'sending' })
    const still = this.still()
    const answer = await this.deps.photo(incidentId, taken.blob, photoName(this.of(id)?.number ?? null, index + 1), taken.way, still).catch(later)
    if (answer.ok) {
      this.photos.delete(photo.id)
      this.changePhoto(id, photo.id, { state: 'added' })
      return true
    }
    if (answer.problem.kind === 'refused') {
      const { code, message } = answer.problem
      this.change(id, { unread: this.snapshot.shown !== id })
      this.changePhoto(id, photo.id, { state: 'failed', refusal: isKnownRefusal(code) ? code : message })
      return true
    }
    this.changePhoto(id, photo.id, { state: 'failed' })
    if (answer.problem.kind === 'signedOut' && still()) this.deps.signedOut()
    return false
  }

  private sayArrived(person: string, number: string): void {
    if (this.leave !== null) clearTimeout(this.leave)
    this.put({ arrived: { person, number } })
    this.leave = setTimeout(() => this.put({ arrived: null }), ARRIVED_MS)
  }

  private change(id: string, how: Partial<UnsentReport>): void {
    this.put({ reports: this.snapshot.reports.map((report) => (report.id === id ? { ...report, ...how } : report)) })
  }

  private changePhoto(id: string, photoId: string, how: Partial<PhotoUpload>): void {
    this.change(id, { uploads: this.of(id)?.uploads.map((photo) => (photo.id === photoId ? { ...photo, ...how } : photo)) ?? [] })
  }

  /** What is done and not looked at leaves the book. */
  private put(how: Partial<UnsentSnapshot>): void {
    const next = { ...this.snapshot, ...how }
    this.snapshot = { ...next, reports: next.reports.filter((report) => report.id === next.shown || waitsOf(report) !== null) }
    for (const listener of this.listeners) listener()
  }
}

export interface UnsentLine {
  readonly what: UnsentWhat
  /** How many reports wait. */
  readonly count: number
  readonly id: string
}

const FIRST: readonly UnsentWhat[] = ['refused', 'report', 'photoRefused', 'photo']

/** The one line every page says to the person signed in, about what its own page does not show already: the weightiest. */
export function unsentLine(snapshot: UnsentSnapshot, person: string | null): UnsentLine | null {
  const mine = snapshot.reports.filter((report) => report.person === person && report.id !== snapshot.shown && !(report.unnamed && report.why === null && report.ticks !== 'refused'))
  for (const what of FIRST) {
    const of = mine.filter((report) => waitsOf(report) === what)
    if (of[0]) return { what, count: of.length, id: of[0].id }
  }
  return null
}

/** What this person leaves behind by signing out: a report, else a photo; null: nothing. */
export function leftBehind(snapshot: UnsentSnapshot, person: string | null): 'report' | 'photo' | null {
  const what = snapshot.reports.filter((report) => report.person === person).map(waitsOf)
  return what.includes('report') ? 'report' : what.includes('photo') ? 'photo' : null
}

/** A page that is loaded anew loses these, whoever they are of. */
export const lostByLoading = (snapshot: UnsentSnapshot): readonly UnsentReport[] => snapshot.reports.filter((report) => waitsOf(report) !== null && waitsOf(report) !== 'photoRefused')
/** How many a new version of the app waits for. */
export const keepsVersion = (snapshot: UnsentSnapshot, now = Date.now()): number => lostByLoading(snapshot).filter((report) => now - report.at < KEEPS_VERSION_MS).length
