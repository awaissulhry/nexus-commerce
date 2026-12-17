/**
 * Session 5 of the Owner round 2026-12-17, wish N24 ("a full chat for the team leader") — the pure rules of the floor chat's new parts.
 * Nothing here reads a database.
 *
 *   team room   one chat per team (factory-db chat.prisma TeamRoom): the floor's chat key `team:<teamId>`; the team's leader and its
 *               workers (an active TeamMember row of the team at the device's site) and the office read and write it
 *   the office  an office person's post shows on the floor as "Office · <first name>" — the first word of their display name, never
 *               more (no surname, no id, no role)
 *   floor kind  a floor post may say what it is: UPDATE (news, nothing asked) or QUESTION (an answer is wanted). A QUESTION waits in the
 *               office's list until an office person writes in that chat after it (openQuestions)
 *   files       the floor chat takes PDFs and other papers too (beside photos and voice messages): the type the floor reads is a short
 *               word (PDF · Document · Sheet · Text), never the file's name (it could name a person or a customer)
 *   the money   a floor room ("Floor · everybody") and a team room are read by the floor: an office note there takes the HARD floor price
 *               hold (factory-domain threads/price-check floorPriceRefusal, never "send it anyway"), carries no amount, and its files are
 *               shared with the floor (so never priced: files/priced pricedFileProblem)
 *
 * Words: the floor's in English, Italian and Urdu (the floor's three languages); the office's in English and Italian.
 */

export interface FloorWords {
  readonly en: string
  readonly it: string
  readonly ur: string
}

export interface OfficeWords {
  readonly en: string
  readonly it: string
}

// ---- the team room's key -------------------------------------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const TEAM_KEY_PREFIX = 'team:'

/** The floor's chat key of a team's room. */
export const teamKeyOf = (teamId: string): string => `${TEAM_KEY_PREFIX}${teamId}`

/** The team of a floor chat key `team:<teamId>`, or null (not a team room's key). */
export function teamIdOfTeamKey(key: string): string | null {
  if (!key.startsWith(TEAM_KEY_PREFIX)) return null
  const id = key.slice(TEAM_KEY_PREFIX.length)
  return UUID.test(id) ? id.toLowerCase() : null
}

/** The record type of a team room's conversation (Thread.recordType; the database's Thread_chat_record knows it). */
export const TEAM_ROOM_RECORD = 'TeamRoom'
/** The record type of a site's room "Floor · everybody". */
export const FLOOR_ROOM_RECORD = 'FloorRoom'

/** The rooms the floor reads every office note of (an office note there reaches the floor, ticked or not). */
export const FLOOR_READ_ROOMS: ReadonlySet<string> = Object.freeze(new Set([FLOOR_ROOM_RECORD, TEAM_ROOM_RECORD]))

/** Is this a room the floor reads (a site's "Floor · everybody" or a team's room)? */
export const isFloorReadRoom = (recordType: string): boolean => FLOOR_READ_ROOMS.has(recordType)

/** Does an office note reach the floor: ticked "For the floor" (a work order's), or written in a room the floor reads? */
export const noteReachesFloor = (recordType: string, forFloor: boolean): boolean => forFloor || isFloorReadRoom(recordType)

/**
 * Is a team member row in the team today (its first day reached, its last one not passed)? Days are the site's calendar days
 * (`YYYY-MM-DD`), as TeamMember.since / until are kept.
 */
export function inTeamOn(member: { readonly since: string; readonly until: string | null }, day: string): boolean {
  return member.since <= day && (member.until === null || member.until >= day)
}

// ---- the office writer's name on the floor -------------------------------------------------------------------------------------

/** The longest first name the floor reads (a longer one is cut with "…"). */
export const OFFICE_FIRST_NAME_MAX = 24

/**
 * The first name of an office person as the floor reads it: the first word of their display name ("Sam Sales" → "Sam"), cut to
 * OFFICE_FIRST_NAME_MAX; null when there is none (the floor then reads "Office" alone). Never a surname, an id or a role.
 */
export function officeFirstName(displayName: string | null | undefined): string | null {
  const first = (displayName ?? '').trim().split(/\s+/u)[0] ?? ''
  if (first.length === 0) return null
  return first.length <= OFFICE_FIRST_NAME_MAX ? first : `${first.slice(0, OFFICE_FIRST_NAME_MAX - 1)}…`
}

/** "Office" in the floor's languages (the face OFFICE). */
export const OFFICE_FACE_WORDS: FloorWords = Object.freeze({ en: 'Office', it: 'Ufficio', ur: 'دفتر' })

/** What the floor reads above an office post: "Office · Sam", or "Office" when no first name is known. */
export function officeLabel(firstName: string | null, locale: keyof FloorWords = 'en'): string {
  const office = OFFICE_FACE_WORDS[locale]
  return firstName ? `${office} · ${firstName}` : office
}

// ---- Update / Question -----------------------------------------------------------------------------------------------------------

export const FLOOR_KINDS = ['UPDATE', 'QUESTION'] as const
export type FloorKind = (typeof FLOOR_KINDS)[number]
export const isFloorKind = (value: unknown): value is FloorKind => (FLOOR_KINDS as readonly unknown[]).includes(value)

/** The chip's words (floor and office). */
export const FLOOR_KIND_WORDS: Readonly<Record<FloorKind, FloorWords>> = Object.freeze({
  UPDATE: { en: 'Update', it: 'Aggiornamento', ur: 'اپ ڈیٹ' },
  QUESTION: { en: 'Question', it: 'Domanda', ur: 'سوال' },
})

/**
 * May a message say what a floor post is (Message.floorKind)? Only in a conversation of the floor: a floor room's, a team room's, a
 * floor bridge's (a chat group the office opened with the floor), or a work order's note for the floor — the database's
 * Message_floor_kind holds the same.
 */
export function floorKindAllowed(facts: { readonly recordType: string; readonly forFloor: boolean; readonly isBridge: boolean }): boolean {
  if (isFloorReadRoom(facts.recordType)) return true
  if (facts.recordType === 'WorkOrder') return facts.forFloor
  if (facts.recordType === 'ChatGroup') return facts.isBridge
  return false
}

/**
 * The QUESTIONs of one chat that still wait on the office: a floor post marked QUESTION with no message of an office person (author
 * USER) after it in the same chat. `messages` in any order; the answer keeps their order of time (oldest first). An office person's
 * own QUESTION never waits (the office asked it).
 */
export function openQuestions<Row extends { readonly id: string; readonly at: Date; readonly authorKind: string; readonly floorKind: string | null }>(messages: readonly Row[]): Row[] {
  const sorted = [...messages].sort((a, b) => a.at.getTime() - b.at.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const lastOffice = sorted.reduce<Row | null>((last, row) => (row.authorKind === 'USER' ? row : last), null)
  return sorted.filter((row) => row.floorKind === 'QUESTION' && row.authorKind !== 'USER' && (lastOffice === null || isAfter(row, lastOffice)))
}

const isAfter = (a: { readonly at: Date; readonly id: string }, b: { readonly at: Date; readonly id: string }): boolean => a.at.getTime() > b.at.getTime() || (a.at.getTime() === b.at.getTime() && a.id > b.id)

// ---- files -----------------------------------------------------------------------------------------------------------------------

export const FLOOR_FILE_TYPES = ['PDF', 'DOC', 'SHEET', 'TEXT'] as const
export type FloorFileType = (typeof FLOOR_FILE_TYPES)[number]

/**
 * The papers the floor chat takes beside photos and voice messages (each an ATTACHMENT file of the files platform: its KIND_RULES hold
 * the same types), by their content type. Never a design file (it opens on no tablet), a page type or a script.
 */
export const FLOOR_PAPER_TYPES: Readonly<Record<string, FloorFileType>> = Object.freeze({
  'application/pdf': 'PDF',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOC',
  'application/vnd.oasis.opendocument.text': 'DOC',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'SHEET',
  'application/vnd.oasis.opendocument.spreadsheet': 'SHEET',
  'text/csv': 'SHEET',
  'text/plain': 'TEXT',
})

const typeOnly = (contentType: string): string => (contentType.split(';')[0] ?? '').trim().toLowerCase()

/** The short type the floor reads of a paper (PDF · DOC · SHEET · TEXT), or null: not a paper the floor chat takes. */
export function floorFileTypeOf(contentType: string): FloorFileType | null {
  const type = typeOnly(contentType)
  return Object.hasOwn(FLOOR_PAPER_TYPES, type) ? FLOOR_PAPER_TYPES[type]! : null
}

/** The type's words on the file's chip (never the file's own name). */
export const FLOOR_FILE_TYPE_WORDS: Readonly<Record<FloorFileType, FloorWords>> = Object.freeze({
  PDF: { en: 'PDF', it: 'PDF', ur: 'PDF' },
  DOC: { en: 'Document', it: 'Documento', ur: 'دستاویز' },
  SHEET: { en: 'Sheet', it: 'Foglio', ur: 'شیٹ' },
  TEXT: { en: 'Text', it: 'Testo', ur: 'متن' },
})

const PAPER_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'application/pdf': 'document.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document.docx',
  'application/vnd.oasis.opendocument.text': 'document.odt',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'sheet.xlsx',
  'application/vnd.oasis.opendocument.spreadsheet': 'sheet.ods',
  'text/csv': 'sheet.csv',
  'text/plain': 'text.txt',
})

/** The name a paper is served with on the floor (its short link): a plain word and its type's ending, never the uploaded name. */
export function floorPaperName(contentType: string): string {
  const type = typeOnly(contentType)
  return Object.hasOwn(PAPER_NAMES, type) ? PAPER_NAMES[type]! : 'document'
}

const MEDIA_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'image/jpeg': 'photo.jpg',
  'image/png': 'photo.png',
  'image/webp': 'photo.webp',
  'image/heic': 'photo.heic',
  'audio/webm': 'voice-message.webm',
  'audio/ogg': 'voice-message.ogg',
  'audio/mp4': 'voice-message.m4a',
  'audio/mpeg': 'voice-message.mp3',
  'audio/aac': 'voice-message.aac',
  'audio/wav': 'voice-message.wav',
})

/**
 * The plain name of any file a floor person sends (a photo, a voice message, a paper): what it is and its type's ending, never the
 * uploaded name (a phone's file name can hold another customer, a person or a place: the brand wall).
 */
export function floorFileName(contentType: string): string {
  const type = typeOnly(contentType)
  return Object.hasOwn(MEDIA_NAMES, type) ? MEDIA_NAMES[type]! : floorPaperName(type)
}

// ---- words -----------------------------------------------------------------------------------------------------------------------

/** A team room's words on the floor's list and in the office ("Team · <name>"). */
export const TEAM_ROOM_WORDS: FloorWords = Object.freeze({ en: 'Team', it: 'Squadra', ur: 'ٹیم' })

/** The floor's new refusals (409 `refusal/<CODE>`; the floor's web words key on the code), in the floor's three languages. */
export const FLOOR_CHAT_WORDS = Object.freeze({
  /** A file the floor chat does not take (a video, a design file, a page …). */
  NOT_A_CHAT_FILE: {
    en: 'The chat takes a photo, a voice message, a PDF or an office paper.',
    it: 'La chat accetta una foto, un messaggio vocale, un PDF o un documento.',
    ur: 'چیٹ میں تصویر، آواز کا پیغام، PDF یا دفتری کاغذ بھیجا جا سکتا ہے۔',
  },
  NOT_A_CHAT_FILE_FIX: {
    en: 'Send a picture, a sound, a PDF, a Word or Excel paper, or a text file.',
    it: 'Invia una foto, un audio, un PDF, un file Word o Excel, o un testo.',
    ur: 'تصویر، آواز، PDF، ورڈ یا ایکسل فائل، یا متن بھیجیں۔',
  },
  /** The @ calls the designer or the team leader of a basket's chat or "Floor · everybody"; a team room has its leader in it. */
  NO_MENTION_TEAM: {
    en: 'The @ calls the floor in "Floor · everybody" or a basket\'s chat; your team reads this chat already.',
    it: 'La @ chiama il reparto in "Reparto · tutti" o nella chat di un cesto; la tua squadra legge già questa chat.',
    ur: '@ صرف "فلور · سب" یا ٹوکری کی چیٹ میں بلاتا ہے؛ آپ کی ٹیم یہ چیٹ پہلے ہی پڑھتی ہے۔',
  },
  NO_MENTION_TEAM_FIX: { en: 'Send it without the @.', it: 'Invialo senza la @.', ur: '@ کے بغیر بھیجیں۔' },
} satisfies Record<string, FloorWords>)

/** The office's new words (English and Italian). */
export const OFFICE_FLOOR_WORDS = Object.freeze({
  /** A file of an office note in a room the floor reads that is not shared with the floor (or shows prices). */
  ROOM_FILE_NOT_FLOOR: {
    en: 'The floor reads this chat: share the file with the floor first. A file that shows prices never goes to the floor.',
    it: 'Il reparto legge questa chat: condividi prima il file con il reparto. Un file con i prezzi non va mai al reparto.',
  },
  /** An amount on an office note in a room the floor reads. */
  ROOM_AMOUNT: {
    en: 'An amount stays in the office: the floor reads this chat. Take the amount out.',
    it: "Un importo resta in ufficio: il reparto legge questa chat. Togli l'importo.",
  },
  /** The room of a team the office opens (a team of a site whose floor chat is off, or a team closed). */
  TEAM_ROOM_CLOSED: {
    en: 'The floor chat is off at this team\'s site, or the team is closed.',
    it: 'La chat di reparto è spenta nella sede di questa squadra, oppure la squadra è chiusa.',
  },
  /** The office's waiting list: a question from the floor. */
  FLOOR_QUESTION: { en: 'Question from the floor', it: 'Domanda dal reparto' },
} satisfies Record<string, OfficeWords>)
