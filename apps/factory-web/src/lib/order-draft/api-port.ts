import type { CustomLineFields, CustomLineKind, DraftChoice, DraftFile, DraftFileAnnounce, DraftRecord, HeaderBody, PersonFields, RowsAnswer, RowsBody, SizeAsk, Sizing } from './schema'

/**
 * The ONE draft order's commands (THE SIMPLE ORDER START, od-w1.1): each host gives them through this port — the portal on
 * `/portal/order-requests/:id/…` (its session's party), the office on `/sales/order-requests/:id/…` (the draft's own customer, after
 * its right). Same bodies, same answers (the draft's record), the same draft commands behind both doors (13-backend § 2, § 4). The
 * shared part never fetches (no `lib/api` in a view): the host's container calls the port and hands the views their model. Every
 * write carries the DRAFT's version and an Idempotency-Key; a body names no party and no company.
 */

/** A catalogue row's change: its sizes, its colour, its note, its sizing and open options (od- R3). */
export interface LineChange {
  version: number
  sizes?: SizeAsk[]
  colourwayId?: string
  note?: string | null
  sizing?: Sizing | null
  choices?: DraftChoice[] | null
}

/** Where a file's bytes go once it is announced (a presigned PUT). */
export interface DraftFileTicket {
  file: DraftFile
  upload: { method: 'PUT' | 'GET'; url: string; headers: Record<string, string>; expiresAt: string }
}

export interface OrderDraftPort {
  read(id: string, signal?: AbortSignal): Promise<DraftRecord>
  header(id: string, body: { version: number } & HeaderBody, idempotencyKey: string): Promise<DraftRecord>
  changeLine(id: string, lineId: string, body: LineChange, idempotencyKey: string): Promise<DraftRecord>
  /** A line of any kind out (its people with it). */
  removeLine(id: string, lineId: string, version: number, idempotencyKey: string): Promise<DraftRecord>
  addCustomLine(id: string, body: { version: number; line: { kind: CustomLineKind } & CustomLineFields }, idempotencyKey: string): Promise<DraftRecord>
  changeCustomLine(id: string, lineId: string, body: { version: number } & CustomLineFields, idempotencyKey: string): Promise<DraftRecord>
  /** Session 2 PR 2: the lines grid's batch write — every typed cell and every paste (at most 200 rows), an answer per row. */
  saveRows(id: string, body: RowsBody, idempotencyKey: string): Promise<RowsAnswer>
  addPeople(id: string, lineId: string, body: { version: number; people: PersonFields[] }, idempotencyKey: string): Promise<DraftRecord>
  changePerson(id: string, lineId: string, personId: string, body: { version: number } & Partial<PersonFields>, idempotencyKey: string): Promise<DraftRecord>
  removePerson(id: string, lineId: string, personId: string, version: number, idempotencyKey: string): Promise<DraftRecord>
  announceFile(id: string, body: DraftFileAnnounce, idempotencyKey: string): Promise<DraftFileTicket>
  completeFile(id: string, fileId: string, idempotencyKey: string): Promise<DraftFile>
  /** The FILE's version; the draft as read comes back. */
  removeFile(id: string, fileId: string, version: number, idempotencyKey: string): Promise<DraftRecord>
  /** od-w2.4: a file of the draft marked a logo or a reference (the DRAFT's version; a measurement sheet stays one: 409). */
  markFile(id: string, fileId: string, body: { version: number; part: MarkablePart }, idempotencyKey: string): Promise<DraftRecord>
  // ---- owb-po3 (owb-po-server § Shape "COMMANDS", the server's owb-po1): optional, so a door that has not wired them yet (the office
  // twin) still compiles; the ONE lines table hides Copy / Put it back where the host gives no command.
  /** Copy a line (its model, material, sizes, options and own values): the new line comes right after it. */
  copyLine?(id: string, lineId: string, version: number, idempotencyKey: string): Promise<DraftRecord>
  /** A line taken out comes back as it was (its options, people and files stayed). */
  putBackLine?(id: string, lineId: string, version: number, idempotencyKey: string): Promise<DraftRecord>
}

/** What a draft's own file may be marked (od-ts: the draft files' own values; a measurement sheet never moves). */
export type MarkablePart = 'LOGO' | 'REFERENCE'
