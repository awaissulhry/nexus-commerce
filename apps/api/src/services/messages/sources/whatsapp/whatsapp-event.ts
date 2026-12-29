/**
 * Messages › WhatsApp — what Meta sends when somebody writes to our WhatsApp number, read into single messages. Pure: no database, no call.
 *
 * WhatsApp has no reading back: each message comes ONCE, as a webhook of a WhatsApp Business account at Meta (field "messages"), and the
 * answers a person writes in the WhatsApp Business app come as field "smb_message_echoes" (only when the number was connected with
 * Meta's "coexistence").
 *
 * The shape (Meta's pages …/business-messaging/whatsapp/webhooks/reference/{messages, messages/text, /image, /reaction, /button, /contacts,
 * smb_message_echoes} and …/whatsapp/business-scoped-user-ids, read through Meta's search results on 29 December 2026; the pages
 * themselves could not be opened from here, so whatever is not understood is shown as "open WhatsApp", never dropped):
 *   { object: "whatsapp_business_account", entry: [{ id, changes: [{ field, value: { metadata: { display_phone_number, phone_number_id },
 *     contacts: [{ profile: { name, username? }, wa_id?, user_id? }], messages: [{ from?, from_user_id?, id, timestamp, type, <type>: {…} }] } }] }] }
 *   Since 2026 a person with a user name may hide the number: then `from` and `wa_id` are not there and `from_user_id` names them.
 */
export const WHATSAPP_EVENT = { channel: 'WHATSAPP', type: 'message' } as const

/** One message, as the inbound ledger holds it until it stands in its chat (then the row is emptied: cx/ingress/claims.ts). */
export interface WhatsAppMessage {
  id: string
  /** IN: the person wrote. OUT: we wrote it in the WhatsApp Business app. */
  direction: 'IN' | 'OUT'
  at: string
  /** Our number at Meta, and as people read it. */
  numberId: string
  number: string | null
  /** The person: the phone number when Meta gives it, and Meta's own id of them for this business. One of the two is always there. */
  phone: string | null
  userId: string | null
  name: string | null
  words: string
  /** A reaction or a notice of WhatsApp: nobody waits for an answer to it. */
  quiet: boolean
}
export interface WhatsAppPayload { sourceId: string; receivedAt: string; message: WhatsAppMessage }

type Row = Record<string, unknown>
const obj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {})
const list = (v: unknown): Row[] => (Array.isArray(v) ? v.map(obj) : [])
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : null)
const digits = (v: unknown): string | null => { const s = text(v)?.replace(/\D/g, '') ?? ''; return s.length >= 5 && s.length <= 20 ? s : null }

const OPEN = 'Open WhatsApp to see it.'
/** What a message says. Pictures and files stay with WhatsApp: Nexus names them, with the words written under them. */
function wordsOf(type: string, row: Row): { words: string; quiet?: boolean } | null {
  const body = obj(row[type])
  const under = (what: string) => ({ words: [`(${what}. ${OPEN})`, text(body.caption)].filter(Boolean).join('\n') })
  switch (type) {
    case 'text': return text(body.body) ? { words: text(body.body)! } : null
    case 'button': return { words: text(body.text) ?? text(body.payload) ?? `(A button was pressed. ${OPEN})` }
    case 'interactive': return { words: text(obj(body.button_reply).title) ?? text(obj(body.list_reply).title) ?? `(An answer to a list. ${OPEN})` }
    case 'image': return under('Photo')
    case 'video': return under('Video')
    case 'audio': case 'voice': return under('Voice message')
    case 'document': return under(text(body.filename) ? `File “${text(body.filename)}”` : 'File')
    case 'sticker': return { ...under('Sticker'), quiet: true }
    case 'location': return { words: [`(A place on the map. ${OPEN})`, text(body.name), text(body.address)].filter(Boolean).join('\n') }
    case 'contacts': return under('A contact card')
    case 'order': return under('An order from the WhatsApp catalogue')
    // A reaction that was taken back carries no sign: nothing to show.
    case 'reaction': return text(body.emoji) ? { words: `(They reacted: ${text(body.emoji)})`, quiet: true } : null
    case 'system': return { words: text(body.body) ?? '(A notice of WhatsApp.)', quiet: true }
    case 'revoke': return { words: `(A message was taken back. ${OPEN})`, quiet: true }
    case 'edit': return under('A message was changed')
    default: return under('A message that WhatsApp does not give to a program')
  }
}

/** Every message of one delivery. Null = the body is no WhatsApp delivery. States of our own messages ("delivered", "read") hold no words. */
export function whatsAppMessages(raw: unknown, now = new Date()): WhatsAppMessage[] | null {
  const delivery = obj(raw)
  if (delivery.object !== 'whatsapp_business_account' || !Array.isArray(delivery.entry)) return null
  const found: WhatsAppMessage[] = []
  for (const change of list(delivery.entry).flatMap((entry) => list(entry.changes))) {
    const out = change.field === 'smb_message_echoes'
    if (!out && change.field !== 'messages') continue
    const value = obj(change.value)
    const ours = obj(value.metadata)
    const numberId = text(ours.phone_number_id)
    const people = list(value.contacts)
    for (const row of list(out ? value.message_echoes : value.messages)) {
      const id = text(row.id)
      const type = text(row.type) ?? 'unknown'
      const said = wordsOf(type, row)
      if (!id || !numberId || !said) continue
      const phone = digits(out ? row.to : row.from)
      const userId = text(out ? row.to_user_id : row.from_user_id)
      const person = people.find((p) => (phone && digits(p.wa_id) === phone) || (userId && text(p.user_id) === userId)) ?? (people.length === 1 ? people[0] : {})
      const who = { phone: phone ?? digits(person.wa_id), userId: userId ?? text(person.user_id) }
      if (!who.phone && !who.userId) continue
      const seconds = Number(row.timestamp)
      const at = Number.isFinite(seconds) && seconds > 1_000_000_000 ? new Date(Math.min(seconds * 1000, now.getTime())) : now
      found.push({ id, direction: out ? 'OUT' : 'IN', at: at.toISOString(), numberId, number: text(ours.display_phone_number), ...who, name: text(obj(person.profile).name) ?? text(obj(person.profile).username), words: said.words, quiet: said.quiet === true })
    }
  }
  return found
}
