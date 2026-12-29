import { HANGS_MS, KEEPS_VERSION_MS, photoPauseMs, type PhotoWay } from '../shared/goes-later'
import type { KeptPhoto, NotSent } from './model'

/**
 * The photos of a return that the office has not got yet. The return itself is recorded; its photos were the page's own, and went with it. Now they are the
 * app's until they are there, as the photos of an accident are (incident/unsent.ts): they go by themselves, one after the other, whatever page is open, each
 * under its own key, so it is never there twice; and only while the person who took them is signed in. One that can never go stays, says why, and waits for
 * that person to remove it. They are written nowhere on the device: closed with the app they are lost, and the browser asks before that.
 */
export interface WaitingPhoto extends Omit<KeptPhoto, 'why'> {
  readonly person: string
  readonly at: number
  /** How far it got: tried again, it goes on from there. */
  readonly way: PhotoWay
  /** null: on its way for the first time, and nobody is told of it yet. */
  readonly why: NotSent | null
}

export interface WaitingPhotosSnapshot {
  readonly photos: readonly WaitingPhoto[]
  readonly busy: boolean
}

/** Sends one; null: the office has it. `still`: its person is signed in, since then without a break. */
export type SendPhoto = (photo: WaitingPhoto, still: () => boolean) => Promise<NotSent | null>

const goes = (photo: WaitingPhoto): boolean => photo.why === null || photo.why === 'again'

export class WaitingPhotos {
  private snapshot: WaitingPhotosSnapshot = { photos: [], busy: false }
  private person: string | null = null
  private online = false
  /** One for each time that somebody signed in or out. */
  private turn = 0
  private rest: ReturnType<typeof setTimeout> | null = null
  /** Rounds in a row that brought nothing there. */
  private fails = 0
  private readonly listeners = new Set<() => void>()

  constructor(private readonly send: SendPhoto) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  readonly getSnapshot = (): WaitingPhotosSnapshot => this.snapshot

  /** Who is signed in, and whether the server answers. */
  readonly setContext = (person: string | null, online: boolean): void => {
    if (person === this.person && online === this.online) return
    if (person !== this.person) this.turn += 1
    this.person = person
    this.online = online
    this.again()
  }

  readonly add = (person: string, photos: readonly Omit<KeptPhoto, 'why'>[]): void => {
    if (photos.length === 0) return
    const at = Date.now()
    this.put({ photos: [...this.snapshot.photos, ...photos.map((photo) => ({ ...photo, person, at, why: null, way: { key: photo.key } }))] })
    const keys = new Set(photos.map((photo) => photo.key))
    setTimeout(() => this.put({ photos: this.snapshot.photos.map((photo) => (keys.has(photo.key) && photo.why === null ? { ...photo, why: 'again' as const } : photo)) }), HANGS_MS)
    this.again()
  }

  /** At once, without the pause: the person's own press, somebody signed in, the network is back. */
  readonly again = (): void => {
    this.fails = 0
    this.go()
  }

  private go(): void {
    if (this.rest !== null) clearTimeout(this.rest)
    this.rest = null
    void this.run()
  }

  /** The person has read why these never go. */
  readonly drop = (person: string, why: Exclude<NotSent, 'again'>): void => this.put({ photos: this.snapshot.photos.filter((photo) => photo.person !== person || photo.why !== why) })

  private mine(): readonly WaitingPhoto[] {
    return this.snapshot.photos.filter((photo) => photo.person === this.person && goes(photo))
  }

  private async run(): Promise<void> {
    if (this.snapshot.busy || this.person === null || !this.online || this.mine().length === 0) return
    const { turn } = this
    const still = () => this.turn === turn
    const tried = new Set<string>()
    let went = false
    this.put({ busy: true })
    // One that came meanwhile goes too; each once in a round.
    const next = () => (still() && this.online ? this.mine().find((one) => !tried.has(one.key)) : undefined)
    for (let photo = next(); photo; photo = next()) {
      const { key } = photo
      tried.add(key)
      const why = await this.send(photo, still).catch((): NotSent => 'again')
      went ||= why === null
      this.put({ photos: this.snapshot.photos.flatMap((one) => (one.key !== key ? [one] : why === null ? [] : [{ ...one, why }])) })
    }
    this.put({ busy: false })
    if (!still()) return this.run()
    this.fails = went ? 1 : this.fails + 1
    if (this.mine().length > 0) this.rest = setTimeout(() => this.go(), photoPauseMs(this.fails))
  }

  private put(how: Partial<WaitingPhotosSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...how }
    for (const listener of this.listeners) listener()
  }
}

export interface PhotosHere {
  /** On their way for longer than a moment. */
  readonly waiting: number
  readonly open: number
  readonly other: number
}
/** What the person signed in is told of their own. */
export function photosOf(snapshot: WaitingPhotosSnapshot, person: string | null): PhotosHere {
  const count = (why: NotSent) => snapshot.photos.filter((photo) => photo.person === person && photo.why === why).length
  return { waiting: count('again'), open: count('open'), other: count('other') }
}
/** Would a sign-out leave some behind? */
export const leavesPhotos = (snapshot: WaitingPhotosSnapshot, person: string | null): boolean => snapshot.photos.some((photo) => photo.person === person && goes(photo))
/** The returns whose photos a page that is loaded anew would lose, whoever took them. */
export const returnsWaiting = (snapshot: WaitingPhotosSnapshot): number => new Set(snapshot.photos.filter(goes).map((photo) => photo.returnId)).size
/** How many a new version of the app waits for. */
export const photosKeepVersion = (snapshot: WaitingPhotosSnapshot, now = Date.now()): number => snapshot.photos.filter((photo) => goes(photo) && now - photo.at < KEEPS_VERSION_MS).length
