import type { DeskRead } from './api'

/** The design's answers: a change is asked (refused, or approved with changes) · waits (open). */
export const changeAsked = (state: string): boolean => state === 'REFUSED' || state === 'APPROVED_WITH_CHANGES'
export const waitsForApproval = (state: string): boolean => state === 'OPEN'

/**
 * The designer's day, pure: what is still to draw, what is on its way to the customer's yes, and what the customer said yes to. One order is one card.
 *
 *   to draw    the orders and sent orders they were given or asked on; first what came back: a design the customer wants changed, or the office did not send. An order leaves the list
 *              while its design waits (the office looks, or the customer looks) and once the customer said yes; help asked after that, or a new word of the customer passed on, brings it back
 *   on the way the office looks (their own design, which they may take back), or the customer looks; since when
 *   yes        the designs approved this week, each with what is left: its scan code
 */
type Asked = DeskRead['asked'][number]
type Approval = DeskRead['approvals'][number]
type Kind = 'ORDER' | 'REQUEST'

export interface DeskWork {
  readonly key: string
  readonly kind: Kind
  readonly id: string
  readonly companyId: string | null
  readonly number: string | null
  readonly subject: string | null
  readonly party: string
  readonly pieces: number | null
  /** It came back: the customer asked a change, or the office did not send it; since when, and the words. */
  readonly back: { readonly from: 'CUSTOMER' | 'OFFICE'; readonly by: string | null; readonly at: string; readonly words: string | null } | null
  readonly since: string
  readonly givenBy: string | null
  /** The newest word of the customer the office passed on. */
  readonly passed: { readonly by: string | null; readonly at: string; readonly words: string } | null
  readonly files: NonNullable<Asked['files']>
  readonly fileCount: number
  readonly send: Asked['send']
  /** The customer's language: what it is asked in. */
  readonly language: 'it' | 'en'
  readonly toOffice: boolean
}

export interface DeskWay {
  readonly key: string
  readonly kind: Kind
  readonly id: string
  readonly number: string | null
  readonly subject: string | null
  readonly party: string
  /** AGAIN: the order has another design since the customer was asked: the office asks again. */
  readonly who: 'OFFICE' | 'AGAIN' | 'CUSTOMER'
  readonly since: string
  /** Their own design at the office: "take it back". */
  readonly waits: { readonly passId: string; readonly version: number } | null
}

const kindOf = (row: Approval): Kind => row.record ?? 'ORDER'
const placeOf = (kind: Kind, id: string): string => `${kind}:${id}`
/** Asked for, or given: work, whatever went before it. */
const isAsk = (row: Asked): boolean => row.why === 'HELP_ASKED' || row.why === 'GIVEN'

/** The newest open design of each order the customer looks at now. */
const openOf = (read: DeskRead): Map<string, Approval> => {
  const out = new Map<string, Approval>()
  for (const row of read.approvals) if (waitsForApproval(row.state)) out.set(placeOf(kindOf(row), row.orderId), row)
  return out
}

/** The office passed on a word of the customer after their yes: it is work again, with those words. */
const wishAfter = (row: Asked): boolean => row.approvedAt != null && row.passed != null && row.passed.at > row.approvedAt

/** Whether an order they are on is still to draw (see the head). */
export function stillToDraw(row: Asked, open: { readonly sentAt: string } | undefined): boolean {
  if (row.waits) return false
  const settled = open?.sentAt ?? row.approvedAt ?? null
  return settled === null || (isAsk(row) && row.since > settled) || (!open && wishAfter(row))
}

/** The cards to draw: what came back first (the oldest first: it waits longest), then what was asked or given, the newest first. */
export function deskWorkOf(read: DeskRead): DeskWork[] {
  const open = openOf(read)
  const changes = read.approvals.filter((row) => changeAsked(row.state) && !row.waits)
  const changed = new Set(changes.map((row) => placeOf(kindOf(row), row.orderId)))
  const asked = new Map(read.asked.map((row) => [placeOf(row.kind, row.id), row]))
  const cards = changes.map((row): DeskWork => {
    const of = asked.get(placeOf(kindOf(row), row.orderId))
    const at = row.answeredAt ?? row.sentAt
    return {
      key: row.approvalId,
      kind: kindOf(row),
      id: row.orderId,
      companyId: row.companyId ?? of?.companyId ?? null,
      number: row.number || null,
      subject: row.subject,
      party: row.party?.name ?? of?.party.name ?? '',
      pieces: row.pieces ?? of?.pieces ?? null,
      back: row.sentBack && row.sentBack.at > at ? { from: 'OFFICE', ...row.sentBack } : { from: 'CUSTOMER', by: null, at, words: row.change ?? null },
      since: at,
      givenBy: of?.givenBy ?? null,
      passed: row.passed ?? null,
      files: row.files ?? [],
      fileCount: row.fileCount ?? 0,
      send: row.send,
      language: row.language ?? row.send?.language ?? 'it',
      toOffice: row.toOffice === true,
    }
  })
  const work = read.asked
    .filter((row) => !changed.has(placeOf(row.kind, row.id)) && stillToDraw(row, open.get(placeOf(row.kind, row.id))))
    .map((row): DeskWork => ({
      key: placeOf(row.kind, row.id),
      kind: row.kind,
      id: row.id,
      companyId: row.companyId ?? null,
      number: row.number,
      subject: row.subject,
      party: row.party.name,
      pieces: row.pieces ?? null,
      back: row.sentBack ? { from: 'OFFICE', ...row.sentBack } : wishAfter(row) ? { from: 'CUSTOMER', by: null, at: row.passed!.at, words: null } : null,
      since: row.since,
      givenBy: row.givenBy ?? null,
      passed: row.passed ?? null,
      files: row.files ?? [],
      fileCount: row.fileCount ?? 0,
      send: row.send,
      language: row.language ?? row.send?.language ?? 'it',
      toOffice: row.toOffice === true,
    }))
  const back = [...cards, ...work.filter((row) => row.back)].sort((a, b) => a.back!.at.localeCompare(b.back!.at))
  return [...back, ...work.filter((row) => !row.back)]
}

const WHO_FIRST: readonly DeskWay['who'][] = ['OFFICE', 'AGAIN', 'CUSTOMER']
/** On the way to a yes: the office's look first, then what the office asks again, then the customer's look, the oldest first in each. */
export function deskWayOf(read: DeskRead): DeskWay[] {
  const way = new Map<string, DeskWay>()
  const take = (row: DeskWay) => {
    const place = placeOf(row.kind, row.id)
    if (!way.has(place)) way.set(place, row)
  }
  for (const row of read.asked) if (row.waits) take({ key: row.waits.passId, kind: row.kind, id: row.id, number: row.number, subject: row.subject, party: row.party.name, who: 'OFFICE', since: row.waits.since ?? row.since, waits: { passId: row.waits.passId, version: row.waits.version } })
  for (const row of read.approvals) if (row.waits) take({ key: row.waits.passId, kind: kindOf(row), id: row.orderId, number: row.number || null, subject: row.subject, party: row.party?.name ?? '', who: 'OFFICE', since: row.waits.since ?? row.sentAt, waits: { passId: row.waits.passId, version: row.waits.version } })
  for (const row of read.approvals) if (waitsForApproval(row.state)) take({ key: row.approvalId, kind: kindOf(row), id: row.orderId, number: row.number || null, subject: row.subject, party: row.party?.name ?? '', who: row.changed ? 'AGAIN' : 'CUSTOMER', since: row.sentAt, waits: null })
  return [...way.values()].sort((a, b) => WHO_FIRST.indexOf(a.who) - WHO_FIRST.indexOf(b.who) || a.since.localeCompare(b.since))
}

/** A design dropped on a card: a picture a browser shows, or a PDF, of this size at most. */
export const DESIGN_ACCEPT = '.pdf,.jpg,.jpeg,.png'
export const DESIGN_MAX_BYTES = 25 * 1024 * 1024
const DESIGN_TYPES: ReadonlySet<string> = new Set(['application/pdf', 'image/jpeg', 'image/png'])
/** Why a file is no design (null: it is one). */
export function designProblemOf(file: { readonly name: string; readonly type: string; readonly size: number }): 'type' | 'big' | 'empty' | null {
  if (!DESIGN_TYPES.has(file.type) && !/\.(pdf|jpe?g|png)$/i.test(file.name)) return 'type'
  if (file.size === 0) return 'empty'
  return file.size > DESIGN_MAX_BYTES ? 'big' : null
}

/** The yeses of the week, each with what is left; a scan code to place of an order that is not among them stands under them. */
export function deskYesOf(read: DeskRead): { readonly done: NonNullable<DeskRead['done']>; readonly codes: NonNullable<DeskRead['codes']> } {
  const again = new Set(read.asked.filter(wishAfter).map((row) => row.id)) // a new wish since: it is to draw, not ready
  const done = (read.done ?? []).filter((row) => !again.has(row.orderId))
  const named = new Set(done.map((row) => row.orderId))
  return { done, codes: (read.codes ?? []).filter((row) => !named.has(row.orderId)) }
}
