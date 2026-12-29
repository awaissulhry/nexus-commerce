/**
 * Returns — the notes to a buyer. The texts Nexus starts with, in five languages; a business may write its own (Rules › Texts for the
 * buyer). A note leaves ONLY through Messages (messages/send.service.ts): its checks, its 10 seconds of Undo and its locks. While
 * those are shut nothing is written and nothing is sent, and the answer says so.
 *
 * Amazon allows no note for a return. Etsy lets no tool write: the text is there to copy. A buyer who waits for an answer gets no
 * note: a person answers in the chat first, else their question would look answered.
 */
import { TEXT_KINDS, TEXT_LANGUAGES, type ReturnTextKind, type SwapLeaves } from '@nexus/shared/returns'
import { languageName, languageOfPlace } from '@nexus/shared/message-language'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { loadPanelOrder } from '../../messages/order-panel.js'
import { routeOf } from '../../messages/message-route.js'
import { readRouteState } from '../../messages/message-ways.js'
import { MessageRefusal } from '../../messages/refusal.js'
import { composerFor, readThreadRow } from '../../messages/thread-read.js'
import { firstNameOf } from '../../messages/automation/rule-text.js'
import { readNumberForBuyer } from '../../orders/number-for-buyer.js'
import type { LabelAddress } from './address.js'
import type { Desk } from './facts.js'
import { PAYS_WORDS } from './refusals.js'
import type { RuleBook } from './rules.js'

export type NoteLanguage = (typeof TEXT_LANGUAGES)[number]
export const START_TEXTS: Record<ReturnTextKind, Record<NoteLanguage, string>> = {
  yes: {
    it: 'Buongiorno {name}, può restituire l’articolo dell’ordine {order}. {label}{to}{pays}Appena il pacco è da noi, lo controlliamo e le rimborsiamo l’importo.', de: 'Guten Tag {name}, Sie können den Artikel der Bestellung {order} zurückschicken. {label}{to}{pays}Sobald das Paket bei uns ist, prüfen wir es und erstatten Ihnen den Betrag.',
    fr: 'Bonjour {name}, vous pouvez renvoyer l’article de la commande {order}. {label}{to}{pays}Dès que nous recevons le colis, nous le contrôlons et vous remboursons.', es: 'Hola {name}, puede devolver el artículo del pedido {order}. {label}{to}{pays}En cuanto recibamos el paquete, lo revisamos y le reembolsamos el importe.', en: 'Hello {name}, you can send back the item of order {order}. {label}{to}{pays}As soon as the parcel is with us, we check it and pay you back.',
  },
  label: { it: 'Buongiorno {name}, ecco l’etichetta per il reso dell’ordine {order}: {label}', de: 'Guten Tag {name}, hier ist das Rücksendeetikett für die Bestellung {order}: {label}', fr: 'Bonjour {name}, voici l’étiquette de retour pour la commande {order} : {label}', es: 'Hola {name}, aquí tiene la etiqueta de devolución del pedido {order}: {label}', en: 'Hello {name}, here is the return label for order {order}: {label}' },
  // "Your parcel has arrived" would sound as if OUR parcel stood at their door.
  here: { it: 'Buongiorno {name}, il reso dell’ordine {order} è arrivato da noi. {money}', de: 'Guten Tag {name}, Ihre Rücksendung zur Bestellung {order} ist bei uns angekommen. {money}', fr: 'Bonjour {name}, votre retour de la commande {order} est bien arrivé chez nous. {money}', es: 'Hola {name}, hemos recibido su devolución del pedido {order}. {money}', en: 'Hello {name}, your return for order {order} has arrived with us. {money}' },
  paid: { it: 'Buongiorno {name}, le abbiamo rimborsato {amount} per l’ordine {order}.', de: 'Guten Tag {name}, wir haben Ihnen {amount} für die Bestellung {order} erstattet.', fr: 'Bonjour {name}, nous vous avons remboursé {amount} pour la commande {order}.', es: 'Hola {name}, le hemos reembolsado {amount} del pedido {order}.', en: 'Hello {name}, we have paid back {amount} for order {order}.' },
  no: { it: 'Buongiorno {name}, purtroppo non possiamo accettare il reso dell’ordine {order}. {reason}', de: 'Guten Tag {name}, leider können wir die Rückgabe zur Bestellung {order} nicht annehmen. {reason}', fr: 'Bonjour {name}, nous ne pouvons malheureusement pas accepter le retour de la commande {order}. {reason}', es: 'Hola {name}, lamentablemente no podemos aceptar la devolución del pedido {order}. {reason}', en: 'Hello {name}, we are sorry, we cannot take back order {order}. {reason}' },
  swap: { it: 'Buongiorno {name}, abbiamo messo da parte la taglia {size} per lei (ordine {order}). {label}{to}{pays}{leaves}', de: 'Guten Tag {name}, Größe {size} liegt für Sie bereit (Bestellung {order}). {label}{to}{pays}{leaves}', fr: 'Bonjour {name}, la taille {size} est réservée pour vous (commande {order}). {label}{to}{pays}{leaves}', es: 'Hola {name}, la talla {size} está reservada para usted (pedido {order}). {label}{to}{pays}{leaves}', en: 'Hello {name}, size {size} is kept for you (order {order}). {label}{to}{pays}{leaves}' },
  odd: { it: 'Buongiorno {name}, nel pacco dell’ordine {order} abbiamo trovato un altro articolo. È possibile che ci sia stato uno scambio?', de: 'Guten Tag {name}, im Paket zur Bestellung {order} haben wir einen anderen Artikel gefunden. Kann es eine Verwechslung sein?', fr: 'Bonjour {name}, nous avons trouvé un autre article dans le colis de la commande {order}. S’agit-il d’une erreur ?', es: 'Hola {name}, en el paquete del pedido {order} hemos encontrado otro artículo. ¿Puede ser una confusión?', en: 'Hello {name}, we found another item in the parcel of order {order}. Could it be a mix-up?' },
}
const MONEY_COMES: Record<NoteLanguage, [string, string]> = {
  it: ['Il rimborso è in arrivo.', 'Lo controlliamo e le scriviamo.'], de: ['Das Geld ist unterwegs.', 'Wir prüfen es und melden uns.'], fr: ['Le remboursement est en route.', 'Nous le contrôlons et nous vous écrivons.'], es: ['El dinero está en camino.', 'Lo revisamos y le escribimos.'], en: ['The money is on its way.', 'We check it and write to you.'],
}
const LABEL_LINE: Record<NoteLanguage, (url: string) => string> = { it: (u) => `Ecco l’etichetta: ${u} `, de: (u) => `Hier ist das Etikett: ${u} `, fr: (u) => `Voici l’étiquette : ${u} `, es: (u) => `Aquí tiene la etiqueta: ${u} `, en: (u) => `Here is the label: ${u} ` }
/** Where the parcel goes when no label says it. "The return" and not "it": in the text of a swap, "it" would be the new size. */
const TO_LINE: Record<NoteLanguage, (address: string) => string> = { it: (a) => `Spedisca il reso a: ${a}. `, de: (a) => `Bitte schicken Sie die Rücksendung an: ${a}. `, fr: (a) => `Merci d’envoyer le retour à cette adresse : ${a}. `, es: (a) => `Envíe la devolución a: ${a}. `, en: (a) => `Please send the return to: ${a}. ` }
/** When the new size leaves, as the rule says; nothing when nobody said it. */
const LEAVES: Record<NoteLanguage, Record<SwapLeaves, string>> = {
  it: { NOW: 'La nuova taglia parte subito.', POSTED: 'Appena spedisce l’altra, partiamo con la nuova.', HERE: 'Appena l’altra è da noi, partiamo con la nuova.' }, de: { NOW: 'Die neue Größe geht sofort raus.', POSTED: 'Sobald Sie die andere abschicken, versenden wir die neue.', HERE: 'Sobald die andere bei uns ist, versenden wir die neue.' },
  fr: { NOW: 'La nouvelle taille part tout de suite.', POSTED: 'Dès que vous renvoyez l’autre, nous expédions la nouvelle.', HERE: 'Dès que nous recevons l’autre, nous expédions la nouvelle.' }, es: { NOW: 'La nueva talla sale enseguida.', POSTED: 'En cuanto envíe la otra, sale la nueva.', HERE: 'En cuanto recibamos la otra, sale la nueva.' },
  en: { NOW: 'The new size leaves at once.', POSTED: 'As soon as you post the other one, the new one leaves.', HERE: 'As soon as the other one is with us, the new one leaves.' },
}
/** The fields a text may hold: an unknown one in a text a person wrote would reach the buyer as "{…}". */
export const TEXT_FIELDS: Record<ReturnTextKind, string[]> = { yes: ['name', 'order', 'label', 'to', 'pays'], label: ['name', 'order', 'label'], here: ['name', 'order', 'money'], paid: ['name', 'order', 'amount'], no: ['name', 'order', 'reason'], swap: ['name', 'order', 'size', 'label', 'to', 'pays', 'leaves'], odd: ['name', 'order'] }

/** `pays`, `to` and `leaves`: only what the rule or the person said. Left out, the text says nothing about it. */
export interface NoteFacts { /** The order's number as the buyer knows it (`numberInNote`). */ order?: string | null; amount?: string | null; reason?: string | null; size?: string | null; labelUrl?: string | null; moneyComes?: boolean; pays?: 'US' | 'BUYER' | null; to?: LabelAddress | null; leaves?: SwapLeaves | null }
const addressLine = (a: LabelAddress, language: NoteLanguage): string => [a.name, a.address, a.address2, `${a.postalCode} ${a.city}`, new Intl.DisplayNames([language], { type: 'region' }).of(a.country)].filter(Boolean).join(', ')
export const noteLanguage = (desk: Pick<Desk, 'row' | 'country'>): NoteLanguage => { const code = languageOfPlace(desk.row.market, desk.country); return (TEXT_LANGUAGES as readonly string[]).includes(code) ? code as NoteLanguage : 'en' }

/** Shopify's buyer knows "#1499", not the inner number that Nexus stores. */
export const numberInNote = async (desk: Pick<Desk, 'row'>): Promise<string | null> => (desk.row.order ? readNumberForBuyer({ id: desk.row.order.id, channel: desk.row.channel, channelOrderId: desk.row.order.number }) : null)

export function noteText(kind: ReturnTextKind, language: NoteLanguage, book: Pick<RuleBook, 'texts'>, desk: Pick<Desk, 'row'>, facts: NoteFacts): string {
  const text = book.texts[kind]?.[language]?.trim() || START_TEXTS[kind][language]
  const bare = kind === 'label'
  const values: Record<string, string> = {
    // eBay's name is a nickname: "Buongiorno kurvenblick_88" is right there. No name at all: the greeting stands alone.
    name: desk.row.channel === 'EBAY' ? desk.row.buyer ?? '' : firstNameOf(desk.row.buyer), order: facts.order ?? desk.row.order?.number ?? '', amount: facts.amount ?? '', size: facts.size ?? '',
    reason: facts.reason?.trim() ?? '', label: facts.labelUrl ? (bare ? facts.labelUrl : LABEL_LINE[language](facts.labelUrl)) : '', money: MONEY_COMES[language][facts.moneyComes ? 0 : 1],
    pays: facts.pays ? `${PAYS_WORDS[language][facts.pays]} ` : '', leaves: facts.leaves ? LEAVES[language][facts.leaves] : '',
    // eBay shows the buyer the address of the return itself.
    to: facts.to && !facts.labelUrl && desk.row.channel !== 'EBAY' ? TO_LINE[language](addressLine(facts.to, language)) : '',
  }
  return text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '').replace(/ +([,.!?])/g, '$1').replace(/ {2,}/g, ' ').trim()
}

const OFF = 'Answers from Nexus are off for this channel (Messages › Settings). Nothing goes to the buyer.'
const BEFORE = 'The note was not sent: it was written before answers were switched on. Write in the chat.'
export interface NoteState { mode: 'SEND' | 'COPY' | 'NONE'; held: string | null; language: NoteLanguage; words: string; threadId: string | null }
/** Can a note go to this buyer now? Opens nothing and writes nothing. */
export async function noteState(desk: Desk): Promise<NoteState> {
  const language = noteLanguage(desk)
  const none = (words: string): NoteState => ({ mode: 'NONE', held: words, language, words, threadId: null })
  const { channel, order, ships } = desk.row
  if (channel === 'AMAZON') return none(ships === 'AMAZON' ? 'Amazon tells the buyer.' : 'Amazon tells the buyer. It allows no note for this.')
  if (!order) return none('There is no order, so nobody to write to.')
  const thread = await prisma.buyerThread.findFirst({ where: { orderId: order.id, deletedAt: null, kind: 'BUYER' }, orderBy: [{ lastAt: 'desc' }, { id: 'desc' }], select: { id: true, state: true } })
  if (channel === 'ETSY') return { mode: 'COPY', held: null, language, words: 'Etsy lets no tool write. Copy the text.', threadId: thread?.id ?? null }
  // The locks of Messages first: a note that cannot leave is not offered.
  if (!(await readRouteState(routeOf({ channel, replyTo: null, lastInAt: null }))).open) return { mode: 'NONE', held: OFF, language, words: OFF, threadId: thread?.id ?? null }
  if (!thread) return { mode: 'SEND', held: null, language, words: `In ${languageName(language)}`, threadId: null }
  if (thread.state === 'TO_ANSWER') return { mode: 'NONE', held: 'The buyer wrote and waits for an answer. Answer in the chat.', language, words: 'The buyer wrote and waits for an answer. Answer in the chat.', threadId: thread.id }
  const held = await composerHeld(thread.id)
  return { mode: held ? 'NONE' : 'SEND', held, language, words: held ?? `In ${languageName(language)}`, threadId: thread.id }
}
async function composerHeld(threadId: string): Promise<string | null> {
  const row = await readThreadRow(threadId)
  if (!row) return 'This chat is not here any more.'
  const composer = await composerFor(row, await loadPanelOrder(row.orderId), new Date())
  return composer.live ? null : composer.held ?? OFF
}

/**
 * Sends one note through Messages. `sendKey`: the same press never sends two. Never throws: the money and the stock are done already.
 * `writtenAt` = when somebody asked for it: a note from before a person switched the channel's answers on never leaves.
 */
export async function sendNote(desk: Desk, text: string, language: NoteLanguage, sendKey: string, actor: string | null, writtenAt: Date | null = null): Promise<{ ok: boolean; words: string; undoUntil: string | null; messageId: string | null }> {
  const no = (words: string) => ({ ok: false, words, undoUntil: null, messageId: null })
  try {
    const state = await noteState(desk)
    if (state.mode !== 'SEND') return no(state.words)
    const { since } = await readRouteState(routeOf({ channel: desk.row.channel, replyTo: null, lastInAt: null }))
    if (writtenAt && since && writtenAt < since) return no(BEFORE)
    const { ensureThreadForOrder } = await import('../../messages/thread-store.js')
    const threadId = state.threadId ?? await ensureThreadForOrder(desk.row.order!.id)
    if (!threadId) return no('Nexus could not open a chat for this order.')
    if (!state.threadId) { const held = await composerHeld(threadId); if (held) return no(held) }
    const { queueSend } = await import('../../messages/send.service.js')
    const newest = await prisma.buyerMessage.findFirst({ where: { threadId, direction: 'IN', deletedAt: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } })
    const sent = await queueSend(threadId, { text, language, seenMessageId: newest?.id ?? null }, { actor, sendKey, via: 'app' })
    return sent.status === 'QUEUED' || sent.status === 'SENT' ? { ok: true, words: `The note goes to ${desk.row.buyer ?? 'the buyer'} in 10 seconds.`, undoUntil: sent.undoUntil, messageId: sent.messageId } : no('The note was not sent: sending messages is off.')
  } catch (error) {
    if (error instanceof MessageRefusal) return no(`The note was not sent: ${error.message}`)
    logger.error('returns: a note could not be sent', { returnId: desk.row.id, error: error instanceof Error ? error.message : String(error) })
    return no('The note was not sent. Write in the chat.')
  }
}
export const textName = (kind: ReturnTextKind) => TEXT_KINDS[kind].name
