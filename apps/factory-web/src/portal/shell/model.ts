import type { ActionDue } from '@nexus/ui/patterns/ActionList/index'
import { DEFAULT_FREQUENCY, defaultFrequencyOf, isTopic } from '@nexus/factory-domain/portal/notifications/topics'
import { formatDate, formatDateTime, formatTime } from '../../lib/i18n/format'
import type { Locale } from '../../lib/i18n/locales'
import type { PortalAddress } from '../signin/model'
import type { EmailFrequency, EmailSettings, MyAccess, PortalMe, PortalTask } from './api'
import { isPortalKind, PORTAL_KINDS, type PortalKind } from './nav/portal-nav'

/**
 * The portal frame's rules without a screen (B-W2b-173): pure, held by model.vitest.test.ts. The address, the kinds a person
 * reads as, the notices in order, when "Still there?" asks, the task list as the DS ActionList takes it, the menu's counts
 * (owr-s1-19: the rail's badge words went with the frame's last count), the e-mail settings' draft and what a save sends, and the keys.
 */

// ── the address ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** Addresses under /p/ that are pages of their own, never a party (B-W2b-164's sign-in, B-W2b-167's unsubscribe page). */
export const RESERVED_SEGMENTS: ReadonlySet<string> = new Set(['signin', 'unsubscribe'])

/** The portal's address of a party: `/p/<party code>`. */
export const portalPrefix = (code: string): string => `/p/${encodeURIComponent(code)}`

/** The address names this session's party: its code (any case, as typed in a mail) or its id. */
export function addressNamesParty(segment: string, party: Pick<PortalMe['party'], 'id' | 'code'>): boolean {
  let typed: string
  try {
    typed = decodeURIComponent(segment)
  } catch {
    return false
  }
  return typed === party.id || typed.toLowerCase() === party.code.toLowerCase()
}

/** A portal address without its `/p/<party>` (`/` for Home). */
export function portalPathOf(pathname: string, prefix: string): string {
  if (pathname === prefix || pathname === `${prefix}/`) return '/'
  return pathname.startsWith(`${prefix}/`) ? pathname.slice(prefix.length) : pathname
}

/** Why the frame sent the person to sign in, as B-W2b-164's sign-in reads `ended=` (its "You were signed out" banner). */
export type SessionEnd = 'idle' | 'revoked'

/**
 * Sign in first, then back to the page the person was going to (B-W2b-164 reads `next`; a mailed link keeps its anchor).
 * `ended`: the frame ended the session (idle) or found it ended (revoked): the sign-in says so, this tab's e-mail prefilled.
 * A person who chose to sign out, or who arrives with no session, gets no `ended`. `address`: whose portal (a box's QR names it).
 */
export function signInHref(next: string | null, ended: SessionEnd | null = null, address: PortalAddress | null = null): string {
  const query = [address ? `tenant=${encodeURIComponent(address.tenant)}` : null, address?.company ? `company=${encodeURIComponent(address.company)}` : null, next ? `next=${encodeURIComponent(next)}` : null, ended ? `ended=${ended}` : null].filter((part) => part !== null).join('&')
  return query ? `/p/signin?${query}` : '/p/signin'
}

/** The kinds a person reads the portal as: their own; an office preview has none and reads as every kind of its party. */
export function kindsOf(me: Pick<PortalMe, 'user' | 'party'>): PortalKind[] {
  if (isPortalKind(me.user.partnerKind)) return [me.user.partnerKind]
  const kinds = me.party.kinds.filter(isPortalKind)
  return kinds.length > 0 ? PORTAL_KINDS.filter((kind) => kinds.includes(kind)) : []
}

/** A guest of the portal: an accountant, who comes for our books and not for orders of theirs (an office preview of their room too). */
export function isGuest(me: Pick<PortalMe, 'user' | 'party'>): boolean {
  const kinds = kindsOf(me)
  return kinds.length > 0 && kinds.every((kind) => kind === 'GUEST')
}

/**
 * Whether the top bar's Chat stands there. An accountant's one conversation is their page's own ("Ask finance", about their firm): a button to a list of
 * one says nothing new. With any other conversation in the list it is the way to that one.
 */
export function showsChatButton(guest: boolean, partyId: string, rows: readonly { readonly key: { readonly recordType: string; readonly recordId: string } }[] | null): boolean {
  return !guest || (rows ?? []).some((row) => row.key.recordType !== 'Party' || row.key.recordId !== partyId)
}

/** The person's language: theirs when it is one the portal speaks, else Italian. */
export const localeOfPerson = (locale: string): Locale => (locale === 'en' ? 'en' : 'it')

// ── the notices ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** One banner, the most serious first (design portal.frame › notices). `value` is what a dismissal keeps. */
export interface PortalNotice {
  id: 'preview' | 'offline' | 'record' | 'access-ends'
  tone: 'info' | 'warning' | 'danger' | 'neutral'
  /** The words' key and their values (the view translates). */
  key: string
  params?: Readonly<Record<string, string>>
  /** A dismissal is kept for this value only: a new value shows again. Absent: it cannot be dismissed. */
  value?: string
}

const SEVERITY: Record<PortalNotice['tone'], number> = { danger: 0, warning: 1, info: 2, neutral: 3 }
const ORDER: Record<PortalNotice['id'], number> = { offline: 0, preview: 1, 'access-ends': 2, record: 3 }

export interface NoticeFacts {
  /** An office person's preview: their name, the company, the party. */
  preview?: { viewer: string; company: string; party: string } | null
  /** The connection dropped: what is on screen was loaded at this time (written). */
  offlineSince?: string | null
  /** The person's access ends soon (written date). */
  accessEnds?: string | null
  /** The page's record is read-only (its words' key). */
  record?: { key: string; params?: Readonly<Record<string, string>> } | null
}

/** Every notice that holds, most serious first; the frame shows the first one not dismissed. */
export function noticesOf(facts: NoticeFacts): PortalNotice[] {
  const out: PortalNotice[] = []
  if (facts.preview) out.push({ id: 'preview', tone: 'info', key: 'notice.preview', params: { name: facts.preview.viewer, company: facts.preview.company, party: facts.preview.party } })
  if (facts.offlineSince) out.push({ id: 'offline', tone: 'warning', key: 'notice.offline', params: { time: facts.offlineSince } })
  if (facts.accessEnds) out.push({ id: 'access-ends', tone: 'warning', key: 'notice.accessEnds', params: { date: facts.accessEnds }, value: facts.accessEnds })
  if (facts.record) out.push({ id: 'record', tone: 'neutral', key: facts.record.key, ...(facts.record.params ? { params: facts.record.params } : {}) })
  return out.sort((a, b) => SEVERITY[a.tone] - SEVERITY[b.tone] || ORDER[a.id] - ORDER[b.id])
}

/** The one banner shown: the most serious one not dismissed (a dismissal holds for its value only). */
export function shownNotice(notices: readonly PortalNotice[], dismissed: Readonly<Record<string, string>>): PortalNotice | null {
  return notices.find((notice) => !(notice.value !== undefined && dismissed[notice.id] === notice.value)) ?? null
}

// ── "Still there?" ───────────────────────────────────────────────────────────────────────────────────────────────────
/** The API's idle end: 30 minutes without a request (slid at most once a minute), never past the absolute end. */
export const PORTAL_IDLE_MS = 30 * 60_000
const SLIDE_MS = 60_000
/** The dialog asks this long before the idle sign-out (design pop:stay-signed-in). */
export const STILL_THERE_LEAD_MS = 2 * 60_000

/**
 * The idle end after a request at `at`: the API slides it once a minute, so it is at least `at + 30 min - 1 min`.
 * owr-s1-19 (look F41): it moves only by a whole slide (or onto the absolute end); otherwise the SAME number comes back, so the frame's
 * state does not change and the frame does not draw again after every answer (that redraw re-sent child reads in a loop until the
 * API's 300-a-minute limit refused them: "The chat info could not be read."). The idle end is then at most one more minute early.
 */
export function idleEndAfterCall(current: number, at: number, absoluteEnd: number): number {
  const next = Math.min(absoluteEnd, Math.max(current, at + PORTAL_IDLE_MS - SLIDE_MS))
  return next - current >= SLIDE_MS || (next === absoluteEnd && next !== current) ? next : current
}

/** When the dialog opens: two minutes before the session ends (the idle end, or the absolute end when that is first). */
export const stillThereAt = (idleEnd: number, absoluteEnd: number): number => Math.min(idleEnd, absoluteEnd) - STILL_THERE_LEAD_MS

/** "Stay signed in" can help: the idle end, not the absolute 12 hours, is what ends the session. */
export const staying = (idleEnd: number, absoluteEnd: number): boolean => idleEnd < absoluteEnd - SLIDE_MS

/**
 * Why the session ended at `at`, for the sign-in's banner: the frame's idle clock ran out first → `idle` ("after 30 minutes
 * without use"); anything else → `revoked` ("Your session was ended"): the API refused the session (401) before its idle
 * end — the office ended it, the access ended, a sign-out in another tab: the API answers one 401 for all of them — or the
 * 12 hours ended it, which is no idleness either.
 */
export const sessionEndOf = (at: number, idleEnd: number, absoluteEnd: number): SessionEnd => (at >= idleEnd && idleEnd < absoluteEnd ? 'idle' : 'revoked')

// ── the task list (COL-043) ──────────────────────────────────────────────────────────────────────────────────────────
const DUE_STATE: Record<PortalTask['due'], ActionDue['state']> = { OVERDUE: 'overdue', TODAY: 'today', SOON: 'soon', LATER: 'later', NONE: 'none' }

export interface TaskRow {
  id: string
  kind: string
  title: string
  /** The verb, said in the row. */
  verb: string
  /** The record as the partner reads it. */
  record: string
  /** Who at the company asked (null: the system). */
  askedBy: string | null
  due: ActionDue | null
  /** `inline`: marked done here with Undo; `link`: the record's page at the request. */
  act: 'inline' | 'link'
  href: string
  /**
   * owr-s2-36 (S2's ask in LF2/shared-asks.md 2026-12-01 02:21; owr-s3-21 § 4): the customer's own number the record names (null: none)
   * and what the label says after it (null: nothing), both languages — absent on an older read. Home's Waiting for you reads them.
   */
  yours?: PortalTask['yours']
  detail?: PortalTask['detail']
  /** owr-s2-43 (owr-s3-22): the approval's kind the task answers — absent on every other task (and on an older read). */
  approval?: PortalTask['approval']
  /** The deposit it asks to pay. */
  depositRequestId?: PortalTask['depositRequestId']
}

export interface TaskGroup {
  /** The kind (`CONFIRM_PO`; a claim's `ANSWER_CLAIM`): its name is `tasks.kind.<KIND>`. */
  kind: string
  rows: TaskRow[]
}

/** The open tasks as the DS ActionList groups them: one group per kind, in the API's order (due first). */
export function taskGroupsOf(tasks: readonly PortalTask[], locale: Locale, prefix: string, timeZone?: string): TaskGroup[] {
  const groups = new Map<string, TaskRow[]>()
  for (const task of tasks) {
    // A claim about their goods is no message to answer: it has a heading of its own.
    const kind = task.record.type === 'SupplierClaim' ? 'ANSWER_CLAIM' : task.kind
    const rows = groups.get(kind) ?? []
    rows.push({
      id: task.id,
      kind: task.kind,
      title: task.words[locale],
      verb: task.verb[locale],
      record: task.record.label,
      askedBy: task.askedBy,
      due: task.dueAt && task.due !== 'NONE' ? { at: task.dueAt, state: DUE_STATE[task.due], text: formatDate(task.dueAt, { locale, timeZone }) } : null,
      act: task.canMarkDone ? 'inline' : 'link',
      href: portalLink(task.link, prefix),
      ...(task.yours !== undefined ? { yours: task.yours } : {}), // owr-s2-36 (S2's ask): passed through, absent on an older read
      ...(task.detail !== undefined ? { detail: task.detail } : {}),
      ...(task.approval !== undefined ? { approval: task.approval } : {}), // owr-s2-43: passed through, absent stays absent
      ...(task.depositRequestId !== undefined ? { depositRequestId: task.depositRequestId } : {}),
    })
    groups.set(kind, rows)
  }
  return [...groups.entries()].map(([kind, rows]) => ({ kind, rows }))
}

/**
 * PR-16 (video look CUS-02): a request marked done here — or undone — keeps its place in the list. The read after "Done" no longer
 * holds it (it is not open), so it was added after the open ones and jumped below the next row, and Undo dropped it until the next
 * read put it back. `open`: the read's open requests, in its order; `kept`: the requests answered here that the read does not hold
 * (shown with "Done" and Undo); `before`: the ids in the order last shown. Each kept request goes back after the nearest row that
 * stood before it (else before the nearest that stood after it, else last). Nothing else moves.
 */
export function tasksInPlace<T extends { readonly id: string }>(open: readonly T[], kept: readonly T[], before: readonly string[]): T[] {
  const shown = [...open]
  for (const task of kept) {
    if (shown.some((row) => row.id === task.id)) continue
    const at = before.indexOf(task.id)
    let place = -1
    if (at >= 0) {
      for (let back = at - 1; back >= 0 && place < 0; back--) {
        const index = shown.findIndex((row) => row.id === before[back])
        if (index >= 0) place = index + 1
      }
      for (let ahead = at + 1; ahead < before.length && place < 0; ahead++) {
        const index = shown.findIndex((row) => row.id === before[ahead])
        if (index >= 0) place = index
      }
    }
    shown.splice(place < 0 ? shown.length : place, 0, task)
  }
  return shown
}

/** PR-16: what stays kept after a new read — the requests done here (Undo); one undone here shows from the read again. */
export const keptAfterRead = <T extends { readonly status: string }>(kept: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(kept).filter(([, task]) => task.status === 'DONE'))

/** The API's portal links name the party by code (`/p/<code>/open/…`): kept as they are, or put under this prefix. */
export function portalLink(link: string, prefix: string): string {
  if (link.startsWith('/p/')) return link
  return `${prefix}${link.startsWith('/') ? link : `/${link}`}`
}

// ── owr-s1-7 step 7.4 (P1; prototype ui.js:136-150 `pageCount`, `railHTML`): the MENU's counts ────────────────────────────────────
/**
 * The portal's rail draws no count (the design); its menu (an area's pages) counts what a page lists: Orders — the orders the reader may
 * see (a plain count); Prices — the prices that are not equal (red; S4's read, owr-s4-2: none until it lands, never a made-up number).
 * null: not read (no count, never 0).
 */
export interface MenuCounts {
  readonly orders: number | null
  readonly prices: number | null
}
/** A menu row's count by the page's key (the page's `badge` key in the nav: `orders`; `prices` when S4's row names it). */
export function menuCountOf(counts: MenuCounts | null | undefined, key: string): number | undefined {
  if (!counts) return undefined
  const n = key === 'orders' ? counts.orders : key === 'prices' ? counts.prices : null
  return n !== null && n > 0 ? n : undefined
}

// ── the bell ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/** When a notification came: the time today, else the date and time. */
export function whenText(iso: string, now: number, locale: Locale, timeZone?: string): string {
  const day = (value: number | string) => formatDate(value, { locale, timeZone })
  return day(iso) === day(now) ? formatTime(iso, { locale, timeZone }) : formatDateTime(iso, { locale, timeZone })
}

// ── e-mail settings (COL-063) ────────────────────────────────────────────────────────────────────────────────────────
export type EmailDraft = Readonly<Record<string, EmailFrequency>>

/** The draft as read: every topic's frequency. */
export const emailDraftOf = (settings: EmailSettings): EmailDraft => Object.fromEntries(settings.topics.map((topic) => [topic.topic, topic.frequency]))

/** The topics whose frequency the person changed (never a locked one). */
export function emailChanges(settings: EmailSettings, draft: EmailDraft): { topic: string; frequency: EmailFrequency }[] {
  return settings.topics.filter((topic) => !topic.locked && draft[topic.topic] !== undefined && draft[topic.topic] !== topic.frequency).map((topic) => ({ topic: topic.topic, frequency: draft[topic.topic] }))
}

/** Every non-essential topic is off in the draft (the one switch's state). */
export const allNonEssentialOff = (settings: EmailSettings, draft: EmailDraft): boolean => settings.topics.filter((topic) => !topic.locked).every((topic) => (draft[topic.topic] ?? topic.frequency) === 'OFF')

// ---- B-TH-221 follow-up (B-TH-045, Owner decision 5): back on, a topic gets the API's own default for a person with no
// setting (factory-domain defaultFrequencyOf) — messages AS IT HAPPENS (a message from us waits for its answer: a daily
// summary would delay it by a day), every other topic the daily summary.
/** A non-essential topic's frequency when the one switch turns mail back on: the default a new person has. */
export const backOnFrequency = (topic: string): EmailFrequency => (isTopic(topic) ? defaultFrequencyOf(topic) : DEFAULT_FREQUENCY)
// ---- end B-TH-221 follow-up

// ---- B-TH-273 (PL3-F05; Owner decision 5, B-TH-045): the topic whose default is "as it happens" (messages: a message from us often
// waits for the person's answer) says so beside its setting; a locked topic says why it is locked instead, any other nothing.
/** The words' key of the note beside a topic's setting, or null. */
export const emailTopicNoteKey = (topic: { readonly topic: string; readonly locked: boolean }, /** Goods come back to us from this person's company: a customer's only. */ returns = true): string | null =>
  topic.locked ? null : topic.topic === 'CLAIMS' ? (returns ? 'email.returnsAtOnce' : null) : backOnFrequency(topic.topic) === 'INSTANT' ? 'email.defaultInstant' : null
// ---- end B-TH-273

/** The one switch: every non-essential topic off, or back to its default (messages as it happens, the rest daily). */
export function withNonEssential(settings: EmailSettings, draft: EmailDraft, off: boolean): EmailDraft {
  const next: Record<string, EmailFrequency> = { ...draft }
  for (const topic of settings.topics) if (!topic.locked) next[topic.topic] = off ? 'OFF' : backOnFrequency(topic.topic)
  return next
}

// ── keys ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A key press inside a field, a pop-up's own field or with a modifier is never the portal's. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as { tagName?: string; isContentEditable?: boolean; closest?: (selector: string) => unknown } | null
  if (!element || typeof element.tagName !== 'string') return false
  if (element.isContentEditable) return true
  return /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName)
}

/** What a portal key does: `/` search, `?` the shortcuts, `g` then a letter goes to an area. */
export type PortalKeyAction = { kind: 'search' } | { kind: 'shortcuts' } | { kind: 'chord' } | { kind: 'go'; href: string } | null

/**
 * pg-fx3 (walk W-01): a page that shows a list's own search keeps `/` — the list frame (list-frame/ListFrame.tsx) focuses it, as on
 * the office's lists; elsewhere `/` opens the portal's Search. It is the field the frame's own `/` looks for: the frame's root
 * `.fw-list`, its toolbar's input (a list without a search box, or its phone cards, leave `/` to Search).
 */
export const LIST_SEARCH_SELECTOR = '.fw-list .nds-toolbar input'
export const pageKeepsSlash = (doc: { readonly querySelector: (selector: string) => unknown }): boolean => doc.querySelector(LIST_SEARCH_SELECTOR) !== null

export function portalKeyAction(key: string, chordOpen: boolean, chords: Readonly<Record<string, string>>): PortalKeyAction {
  if (chordOpen) {
    const href = chords[key.toLowerCase()]
    return href ? { kind: 'go', href } : null
  }
  if (key === '/') return { kind: 'search' }
  if (key === '?') return { kind: 'shortcuts' }
  if (key === 'g') return { kind: 'chord' }
  return null
}

// ── My access: the admin line ────────────────────────────────────────────────────────────────────────────────────────
/** Where an admin changes the colleagues' access: a customer on Your people, a supplier or workshop on Profile › Portal users. */
export type AccessAdminPage = 'people' | 'profile'
const ADMIN_PAGE: Readonly<Partial<Record<PortalKind, AccessAdminPage>>> = { CUSTOMER: 'people', SUPPLIER: 'profile', SUBCONTRACTOR: 'profile' }

/**
 * Video look CUS-00: My access told an admin "Your admin: <the reader's own name>. Ask them to change your access." The
 * reader's own row leaves the admins' names (as Your people's `adminNames`); when the reader was one of them, `adminOn` says
 * where their kind changes the colleagues' access (null: not an admin, or a kind with no such page).
 */
export function accessAdminsOf(access: Pick<MyAccess, 'admins' | 'kind'> | null, me: string): { admins: string[]; adminOn: AccessAdminPage | null } {
  const all = access?.admins ?? []
  const admins = all.filter((admin) => admin.id !== me).map((admin) => admin.displayName)
  const kind = access?.kind
  return { admins, adminOn: all.some((admin) => admin.id === me) && isPortalKind(kind) ? (ADMIN_PAGE[kind] ?? null) : null }
}

/** Who opens a page the reader has not got: their admins by name, or us. An admin has every page of their company, so nobody there can open one more. */
export interface ClosedHere {
  homeHref: string
  admins: string[]
  us: boolean
}

export function closedHere(frame: { readonly prefix: string; readonly access: Pick<MyAccess, 'admins'> | null; readonly me: { readonly user: { readonly id: string } } }): ClosedHere {
  const all = frame.access?.admins ?? []
  const us = all.some((admin) => admin.id === frame.me.user.id)
  return { homeHref: frame.prefix, admins: us ? [] : all.map((admin) => admin.displayName), us }
}
