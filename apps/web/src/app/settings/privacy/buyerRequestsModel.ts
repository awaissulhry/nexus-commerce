/** Requests of buyers: the words of the window. Pure. What is held and what may go comes from the server (api services/privacy). */
import { channelLabel } from '@nexus/shared/channel-label'
import { count } from '../../channels/_lib/words'

export type PlaceId = 'card' | 'addresses' | 'notes' | 'orders' | 'orderNotes' | 'parcels' | 'returns' | 'refunds' | 'papers' | 'chats' | 'reviews' | 'reviewMails' | 'mailStops' | 'consent' | 'amazonParcels' | 'requests' | 'history'
export interface Goes { chats: number; messages: number; files: number; consents: number; proof: string }
export interface Look { state: 'one'; names: string[]; emails: string[]; buyerId: string | null; places: Array<{ id: PlaceId; count: number }>; goes: Goes; later: number; keepUntil: { day: string; paper: boolean } | null }
export type LookAnswer = Look | { state: 'none' } | { state: 'choose'; orders: Array<{ id: string; number: string; channel: string; name: string | null; day: string }> }
export interface Forgotten { done: { chats: number; messages: number; files: number; consents: number }; failed: number; left: Goes; later: number }
export interface EbayRequest { id: string; at: string; waits: boolean; orderId: string | null; number: string | null }
export type Asked = { q: string } | { orderId: string }
export const DELETE_WORD = 'DELETE'

/** `goes`: the delete button takes the person out of it. Everything else stays, and why. */
export const PLACE_WORDS: Record<PlaceId, { label: string; goes?: true; words: string }> = {
  chats: { label: 'Chats', goes: true, words: 'Name, address, e-mail and files go. The words stay without the person' },
  consent: { label: 'Their answer to advertising', goes: true, words: 'Deleted' },
  orders: { label: 'Orders', words: 'The law wants them for years' },
  papers: { label: 'Invoices and credit notes', words: 'The law wants them for years' },
  returns: { label: 'Returns', words: 'Belong to the orders' },
  refunds: { label: 'Refunds', words: 'Belong to the orders' },
  parcels: { label: 'Parcels', words: 'Belong to the orders' },
  amazonParcels: { label: 'Parcels that Amazon sent', words: 'Belong to the orders' },
  card: { label: 'Their page in Buyers', words: 'Holds the orders together' },
  addresses: { label: 'Addresses', words: 'The same as on the orders' },
  notes: { label: 'Notes about them', words: 'Delete them by hand on their page in Buyers' },
  orderNotes: { label: 'Notes on the orders', words: 'Delete them by hand in the order' },
  reviews: { label: 'Reviews', words: 'They stand on the channel, for everybody' },
  reviewMails: { label: 'Mails that asked for a review', words: 'So nobody asks them twice' },
  mailStops: { label: '“No mails to me”', words: 'So nobody writes to them again' },
  requests: { label: 'Request that came from eBay', words: 'The proof that they asked' },
  history: { label: 'Change history', words: 'The database lets nobody delete a line of it' },
}
const ORDER = Object.keys(PLACE_WORDS) as PlaceId[]
/** What stands somewhere, what goes first. */
export const shownPlaces = (look: Look) => ORDER.flatMap((id) => {
  const n = look.places.find((one) => one.id === id)?.count ?? 0, { label, goes, words } = PLACE_WORDS[id]
  if (n === 0) return []
  // A chat that lost its person before is still a chat: nothing of it goes a second time.
  const clean = id === 'chats' ? n - look.goes.chats : 0
  return [{ id, n, label, goes: !!goes && clean < n, words: clean === n ? 'Clean already: the person is out of them' : clean > 0 ? `${words}. ${count(clean)} ${clean === 1 ? 'is' : 'are'} clean already` : words }]
})

const some = (n: number, one: string, many: string) => (n === 0 ? null : `${count(n)} ${n === 1 ? one : many}`)
/** "2 chats with 3 messages and 1 file, and 1 answer to advertising". Empty = nothing. */
export function goesWords({ chats, messages, files, consents }: Omit<Goes, 'proof'>): string {
  const inside = [some(messages, 'message', 'messages'), some(files, 'file', 'files')].filter(Boolean).join(' and ')
  return [chats > 0 && `${some(chats, 'chat', 'chats')}${inside && ` with ${inside}`}`, some(consents, 'answer to advertising', 'answers to advertising')].filter(Boolean).join(', and ')
}
/** The number on the button: the rows that change. */
export const rowsThatGo = (g: Goes) => g.messages + g.files + g.consents + g.chats
export const whoWords = (look: Look): string => [look.names[0] ?? 'A buyer without a name', ...look.emails].join(', ')
/** More than one name under one address: the shop's own address on orders typed by hand, a family, or a spelling. A person decides. */
export const namesWarning = (look: Look): string | null => (look.names.length > 1 ? `These orders carry ${look.names.length} names: ${look.names.slice(0, 6).join(', ')}${look.names.length > 6 ? ' …' : ''}.` : null)
export const keepWords = (keep: Look['keepUntil'], day: (at: Date) => string): string | null => keep && (keep.paper ? `The last order stays until ${day(new Date(keep.day))}: an invoice hangs on it.` : `The last order stays until ${day(new Date(keep.day))}.`)
export function doneWords(f: Forgotten): string {
  const what = goesWords(f.done)
  return what ? `Deleted: ${what}.` : 'Nothing was deleted.'
}
export const choiceWords = (o: { channel: string; name: string | null; day: string }, day: (at: Date) => string) => [channelLabel(o.channel), o.name, day(new Date(o.day))].filter(Boolean).join(', ')
