/**
 * Returns — the notes to a buyer. The texts Nexus starts with, in five languages; a business may write its own (Rules › Texts for the
 * buyer). A note leaves ONLY through Messages (messages/send.service.ts): its checks, its 10 seconds of Undo and its locks. While
 * those are shut nothing is written and nothing is sent, and the answer says so.
 *
 * Amazon allows no note for a return. Etsy lets no tool write: the text is there to copy. A buyer who waits for an answer gets no
 * note: a person answers in the chat first, else their question would look answered.
 */
import { TEXT_KINDS, TEXT_LANGUAGES, type ReturnTextKind } from '@nexus/shared/returns'
import { languageName, languageOfPlace } from '@nexus/shared/message-language'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { loadPanelOrder } from '../../messages/order-panel.js'
import { routeIsLive, routeOf } from '../../messages/message-route.js'
import { MessageRefusal } from '../../messages/refusal.js'
import { composerFor, readThreadRow } from '../../messages/thread-read.js'
import type { Desk } from './facts.js'
import type { RuleBook } from './rules.js'

export type NoteLanguage = (typeof TEXT_LANGUAGES)[number]
export const START_TEXTS: Record<ReturnTextKind, Record<NoteLanguage, string>> = {
  yes: {
    it: 'Buongiorno {name}, può restituire l’articolo dell’ordine {order}. {label}Appena il pacco è da noi, lo controlliamo e Le rimborsiamo l’importo.', de: 'Guten Tag {name}, Sie können den Artikel der Bestellung {order} zurückschicken. {label}Sobald das Paket bei uns ist, prüfen wir es und erstatten den Betrag.',
    fr: 'Bonjour {name}, vous pouvez renvoyer l’article de la commande {order}. {label}Dès que nous recevons le colis, nous le contrôlons et vous remboursons.', es: 'Hola {name}, puede devolver el artículo del pedido {order}. {label}En cuanto recibamos el paquete, lo revisamos y le devolvemos el importe.', en: 'Hello {name}, you can send back the item of order {order}. {label}As soon as the parcel is here, we check it and pay you back.',
  },
  label: { it: 'Buongiorno {name}, ecco l’etichetta per il reso dell’ordine {order}: {label}', de: 'Guten Tag {name}, hier ist das Rücksendeetikett für die Bestellung {order}: {label}', fr: 'Bonjour {name}, voici l’étiquette de retour pour la commande {order} : {label}', es: 'Hola {name}, aquí tiene la etiqueta de devolución del pedido {order}: {label}', en: 'Hello {name}, here is the return label for order {order}: {label}' },
  here: { it: 'Buongiorno {name}, il Suo pacco dell’ordine {order} è arrivato. {money}', de: 'Guten Tag {name}, Ihr Paket zur Bestellung {order} ist angekommen. {money}', fr: 'Bonjour {name}, votre colis de la commande {order} est arrivé. {money}', es: 'Hola {name}, su paquete del pedido {order} ha llegado. {money}', en: 'Hello {name}, your parcel of order {order} is here. {money}' },
  paid: { it: 'Buongiorno {name}, abbiamo rimborsato {amount} per l’ordine {order}.', de: 'Guten Tag {name}, wir haben {amount} für die Bestellung {order} erstattet.', fr: 'Bonjour {name}, nous avons remboursé {amount} pour la commande {order}.', es: 'Hola {name}, hemos devuelto {amount} del pedido {order}.', en: 'Hello {name}, we paid back {amount} for order {order}.' },
  no: { it: 'Buongiorno {name}, purtroppo non possiamo accettare il reso dell’ordine {order}. {reason}', de: 'Guten Tag {name}, leider können wir die Rückgabe zur Bestellung {order} nicht annehmen. {reason}', fr: 'Bonjour {name}, nous ne pouvons malheureusement pas accepter le retour de la commande {order}. {reason}', es: 'Hola {name}, lamentablemente no podemos aceptar la devolución del pedido {order}. {reason}', en: 'Hello {name}, we are sorry, we cannot take back order {order}. {reason}' },
  swap: { it: 'Buongiorno {name}, abbiamo messo da parte la taglia {size} per Lei (ordine {order}). {label}Appena spedisce l’altra, partiamo con la nuova.', de: 'Guten Tag {name}, Größe {size} liegt für Sie bereit (Bestellung {order}). {label}Sobald Sie die andere abschicken, geht die neue los.', fr: 'Bonjour {name}, la taille {size} est réservée pour vous (commande {order}). {label}Dès que vous renvoyez l’autre, la nouvelle part.', es: 'Hola {name}, la talla {size} está reservada para usted (pedido {order}). {label}En cuanto envíe la otra, sale la nueva.', en: 'Hello {name}, size {size} is kept for you (order {order}). {label}As soon as you post the other one, the new one leaves.' },
  odd: { it: 'Buongiorno {name}, nel pacco dell’ordine {order} abbiamo trovato un altro articolo. Può essere uno scambio?', de: 'Guten Tag {name}, im Paket zur Bestellung {order} haben wir einen anderen Artikel gefunden. Kann es eine Verwechslung sein?', fr: 'Bonjour {name}, nous avons trouvé un autre article dans le colis de la commande {order}. S’agit-il d’une erreur ?', es: 'Hola {name}, en el paquete del pedido {order} encontramos otro artículo. ¿Puede ser una confusión?', en: 'Hello {name}, we found another item in the parcel of order {order}. Did you mix it up?' },
}
const MONEY_COMES: Record<NoteLanguage, [string, string]> = {
  it: ['Il rimborso è in arrivo.', 'Lo controlliamo e Le scriviamo.'], de: ['Das Geld ist unterwegs.', 'Wir prüfen es und melden uns.'], fr: ['Le remboursement est en route.', 'Nous le contrôlons et revenons vers vous.'], es: ['El dinero está en camino.', 'Lo revisamos y le escribimos.'], en: ['The money is on its way.', 'We check it and write to you.'],
}
const LABEL_LINE: Record<NoteLanguage, (url: string) => string> = { it: (u) => `Ecco l’etichetta: ${u} `, de: (u) => `Hier ist das Etikett: ${u} `, fr: (u) => `Voici l’étiquette : ${u} `, es: (u) => `Aquí tiene la etiqueta: ${u} `, en: (u) => `Here is the label: ${u} ` }
/** The fields a text may hold: an unknown one in a text a person wrote would reach the buyer as "{…}". */
export const TEXT_FIELDS: Record<ReturnTextKind, string[]> = { yes: ['name', 'order', 'label'], label: ['name', 'order', 'label'], here: ['name', 'order', 'money'], paid: ['name', 'order', 'amount'], no: ['name', 'order', 'reason'], swap: ['name', 'order', 'size', 'label'], odd: ['name', 'order'] }

export interface NoteFacts { amount?: string | null; reason?: string | null; size?: string | null; labelUrl?: string | null; moneyComes?: boolean }
export const noteLanguage = (desk: Pick<Desk, 'row' | 'country'>): NoteLanguage => { const code = languageOfPlace(desk.row.market, desk.country); return (TEXT_LANGUAGES as readonly string[]).includes(code) ? code as NoteLanguage : 'en' }

export function noteText(kind: ReturnTextKind, language: NoteLanguage, book: Pick<RuleBook, 'texts'>, desk: Pick<Desk, 'row'>, facts: NoteFacts): string {
  const text = book.texts[kind]?.[language]?.trim() || START_TEXTS[kind][language]
  const bare = kind === 'label'
  const values: Record<string, string> = {
    // eBay's name is a nickname: "Buongiorno kurvenblick_88" is right there. No name at all: the greeting stands alone.
    name: desk.row.channel === 'EBAY' ? desk.row.buyer ?? '' : desk.row.buyer?.split(' ')[0] ?? '', order: desk.row.order?.number ?? '', amount: facts.amount ?? '', size: facts.size ?? '',
    reason: facts.reason?.trim() ?? '', label: facts.labelUrl ? (bare ? facts.labelUrl : LABEL_LINE[language](facts.labelUrl)) : '', money: MONEY_COMES[language][facts.moneyComes ? 0 : 1],
  }
  return text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? '').replace(/ +([,.!?])/g, '$1').replace(/ {2,}/g, ' ').trim()
}

const OFF = 'Sending messages is off here. Nothing goes to the buyer.'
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
  if (!routeIsLive(routeOf({ channel, replyTo: null, lastInAt: null }))) return { mode: 'NONE', held: OFF, language, words: OFF, threadId: thread?.id ?? null }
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

/** Sends one note through Messages. `sendKey`: the same press never sends two. Never throws: the money and the stock are done already. */
export async function sendNote(desk: Desk, text: string, language: NoteLanguage, sendKey: string, actor: string | null): Promise<{ ok: boolean; words: string; undoUntil: string | null; messageId: string | null }> {
  const no = (words: string) => ({ ok: false, words, undoUntil: null, messageId: null })
  try {
    const state = await noteState(desk)
    if (state.mode !== 'SEND') return no(state.words)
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
