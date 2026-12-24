import type { ContactStep, ContactUntil } from '@nexus/factory-domain/threads/designer/contact'
import { plusDays } from '@nexus/factory-domain/calendars/dates'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import type { Contact, DesignerContact, Pass } from './schemas'

/**
 * The designer's wall on the page, pure: what the small menu shows and sends, its sentence with "Undo", and where a thing that goes through the
 * office stands in words. The rule itself is the server's (factory-domain threads/designer/contact).
 */

export const DESIGNER_CONTACT_NS = 'designer-contact'

export const firstNameOf = (name: string): string => name.trim().split(/\s+/)[0] || name

export type ContactScope = 'order' | 'all'

export interface ContactForm {
  readonly step: ContactStep
  readonly scope: ContactScope
  readonly until: ContactUntil
  readonly day: string
}

/** What the page knows of the order beside its contacts: whether its design is approved already, and today. */
export interface OrderFacts {
  readonly approved: boolean
  readonly today: string
}

/** The usual end of a new contact on an order: its design approved — or, when it is approved already, a week. */
export const usualEnd = (facts: OrderFacts | null): { readonly until: ContactUntil; readonly day: string } => (facts?.approved ? { until: 'DAY', day: plusDays(facts.today as BusinessDate, 7) } : { until: 'DESIGN_APPROVED', day: '' })

/** The menu as it opens: the contact that counts here, else "no contact" for this order until its usual end. */
export function formOf(contact: Pick<DesignerContact, 'step' | 'here' | 'all'> | null, onOrder: boolean, facts: OrderFacts | null = null): ContactForm {
  const inForce: Contact | null = contact ? (contact.here ?? contact.all) : null
  const scope: ContactScope = !onOrder || (inForce !== null && inForce.record === null) ? 'all' : 'order'
  if (!inForce || inForce.step === 'NONE') return { step: contact?.step ?? 'NONE', scope: onOrder ? 'order' : 'all', ...(onOrder ? usualEnd(facts) : { until: 'NO_END' as const, day: '' }) }
  return { step: inForce.step, scope, until: inForce.until, day: inForce.untilDay ?? '' }
}

/** The ends a scope offers: all orders have no one design, and an approved design is no end that can still come. */
export const untilsOf = (scope: ContactScope, approved = false): readonly ContactUntil[] => (scope === 'order' && !approved ? ['DESIGN_APPROVED', 'DAY', 'NO_END'] : ['DAY', 'NO_END'])

/** A change of the menu; `send`: it counts at once (a contact is open, or a step was picked, and the day is there when it needs one). */
export function changed(form: ContactForm, next: Partial<ContactForm>, approved = false): { readonly form: ContactForm; readonly send: boolean } {
  const merged = { ...form, ...next }
  const until = untilsOf(merged.scope, approved).includes(merged.until) ? merged.until : 'NO_END'
  const after: ContactForm = { ...merged, until, day: until === 'DAY' ? merged.day : '' }
  const needsDay = after.step !== 'NONE' && after.until === 'DAY' && after.day === ''
  return { form: after, send: !needsDay && (next.step !== undefined || after.step !== 'NONE') }
}

/** The key of the sentence after a pick (`said.<step>.<scope>.<until>`; no contact: `said.NONE.<scope>`). */
export const saidKey = (form: Pick<ContactForm, 'step' | 'scope' | 'until'>): string => (form.step === 'NONE' ? `said.NONE.${form.scope}` : `said.${form.step}.${form.scope}.${form.until}`)

/** Until when, short: "design approved", "28 Dec", "no end". */
export const untilKey = (contact: Pick<Contact, 'until'>): string => `until.short.${contact.until}`

/** How a thing stands for its designer, as a key with who did it. */
export function passStateKey(pass: Pick<Pass, 'kind' | 'state' | 'moved'>): string {
  if (pass.state === 'WAITS') return pass.kind === 'ASK' ? 'pass.askWaits' : pass.kind === 'DESIGN' ? 'pass.designWaits' : 'pass.waits'
  if (pass.state === 'TAKEN_BACK') return 'pass.takenBack'
  if (pass.state === 'SENT') return pass.kind === 'ASK' ? 'pass.askYes' : 'pass.sent'
  if (pass.moved?.stopped) return 'pass.stopped'
  return pass.kind === 'ASK' ? 'pass.askNo' : 'pass.declined'
}

/** What a designer did on the order after something was not sent: read by the strip below. */
export interface DesignerSince {
  /** When they last wrote in this chat (null: never, or not read). */
  readonly wroteAt?: string | null
  /** The cards they put away. */
  readonly away?: ReadonlySet<string>
}

/** It was not sent, and says so until it is read: put away, or let go because the designer went on (wrote again, handed the next thing over). */
export const maySetAside = (pass: Pick<Pass, 'state'>): boolean => pass.state === 'DECLINED'

/**
 * The things the strip over the box shows: for the office what waits; for a designer what the customer asks to change, what was answered no in the last
 * day and stands yet, and what waits. The first of them stands over the box, the others behind "+ 2 more" (PassCards).
 */
export function stripOf(passes: readonly Pass[], reader: 'office' | 'designer', now: Date, since: DesignerSince = {}): Pass[] {
  if (reader === 'office') return passes.filter((pass) => pass.state === 'WAITS')
  const day = 24 * 60 * 60_000
  // The customer's change stands until the designer handed the next design over.
  const handed = passes.filter((pass) => pass.kind === 'DESIGN' && pass.state !== 'TAKEN_BACK').map((pass) => pass.at)
  const wrote = [...passes.filter((pass) => pass.kind !== 'SHOWN' && pass.state !== 'TAKEN_BACK').map((pass) => pass.at), ...(since.wroteAt ? [since.wroteAt] : [])].map((at) => Date.parse(at))
  const wentOn = (pass: Pass): boolean => wrote.some((at) => at > Date.parse(pass.moved!.at))
  const stands = (pass: Pass): boolean => {
    if (pass.kind === 'SHOWN') return pass.change !== null && pass.state === 'SENT' && !handed.some((at) => at > pass.at)
    if (pass.state === 'WAITS') return true
    return pass.state === 'DECLINED' && pass.moved !== null && now.getTime() - Date.parse(pass.moved.at) < day && !since.away?.has(pass.id) && !wentOn(pass)
  }
  const rank = (pass: Pass): number => (pass.kind === 'SHOWN' ? 0 : pass.state === 'DECLINED' ? 1 : 2)
  return passes.filter(stands).sort((a, b) => rank(a) - rank(b)) // the newest first within each, as they were read
}

/**
 * What a message of the conversation is on the wall: a word of the customer passed on, the office's message for a designer, or a design (the note
 * "The design is ready"): where it is now, for everybody who opens the chat.
 */
export type MessageMark = { readonly kind: 'shown' | 'sentFor' | 'design'; readonly pass: Pass }
export function marksOf(passes: readonly Pass[]): ReadonlyMap<string, readonly MessageMark[]> {
  const out = new Map<string, MessageMark[]>()
  const put = (id: string, mark: MessageMark) => out.set(id, [...(out.get(id) ?? []), mark])
  for (const pass of passes) {
    if (pass.kind === 'DESIGN' && pass.messageId && (pass.state === 'SENT' || pass.state === 'DECLINED')) put(pass.messageId, { kind: 'design', pass })
    if (pass.state !== 'SENT') continue
    if (pass.kind === 'SHOWN' && pass.messageId) put(pass.messageId, { kind: 'shown', pass })
    if (pass.kind === 'MESSAGE' && pass.sentMessageId) put(pass.sentMessageId, { kind: 'sentFor', pass })
  }
  return out
}

/** Where a design is, in one line: sent, approved, a change asked, the answer taken back, not sent; and when. */
export function designLineOf(pass: Pass): { readonly key: 'sent' | 'approved' | 'approvedWithChanges' | 'change' | 'no' | 'back'; readonly at: string; readonly by: string | null } {
  const { approval } = pass
  const sentAt = pass.moved?.at ?? pass.at
  if (pass.state === 'DECLINED') return { key: 'no', at: sentAt, by: pass.moved?.by ?? null }
  if (approval?.status === 'BACK') return { key: 'back', at: approval.at ?? sentAt, by: null }
  if (approval?.status === 'APPROVED') return { key: 'approved', at: approval.at ?? sentAt, by: approval.by }
  if (approval?.status === 'APPROVED_WITH_CHANGES') return { key: 'approvedWithChanges', at: approval.at ?? sentAt, by: approval.by }
  if (approval?.status === 'REFUSED') return { key: 'change', at: approval.at ?? sentAt, by: approval.by }
  return { key: 'sent', at: sentAt, by: null }
}

/**
 * What the customer wrote since the office last answered it: there "Pass to Dina" stands on the message itself. On an older one it is a row of the message's
 * menu (a chat is no wall of buttons).
 */
export function unansweredOf(messages: readonly { readonly id: string; readonly kind: string; readonly deleted?: unknown }[]): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const message of [...messages].reverse()) {
    if (message.kind === 'ours') break
    if (message.kind === 'theirs' && !message.deleted) ids.add(message.id)
  }
  return ids
}

/** The designers a customer's message may still be passed to. */
export const passableTo = (marks: readonly MessageMark[] | undefined, designers: readonly { readonly id: string; readonly name: string }[]): { readonly id: string; readonly name: string }[] =>
  designers.filter((designer) => !(marks ?? []).some((mark) => mark.kind === 'shown' && mark.pass.designer.id === designer.id))
