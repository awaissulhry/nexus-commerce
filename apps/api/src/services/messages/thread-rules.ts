/**
 * Messages — the pure rules of a chat: its key, what it is about, its first words, when it is cleaned. No database here;
 * thread-store.ts and thread-read.ts ask these.
 */
import { createHash } from 'node:crypto'
import type { MessageTopic } from '@nexus/shared/messages'

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const DAY = 86_400_000

/** One chat, one row. Every key of a chat is built here and nowhere else. */
export const threadKeys = {
  /** A chat we started, before the channel gave it an id. */
  order: (orderId: string) => `order:${orderId}`,
  ebay: (connectionId: string, conversationId: string) => `ebay:${connectionId}:${conversationId}`,
  /** A mail names no chat: the source, the sender and the order it is about make one. The address itself is never in a key. */
  mail: (sourceId: string, sender: string, orderNumber?: string | null) => `mail:${sourceId}:${sha256(sender.trim().toLowerCase()).slice(0, 32)}:${orderNumber || '-'}`,
  meta: (conversationId: string) => `meta:${conversationId}`,
}

/** Finds "this buyer" again without keeping the name: business + channel + the name or address, hashed. */
export function buyerKeyOf(workspaceId: string, channel: string, nameOrAddress: string | null | undefined): string | null {
  const who = (nameOrAddress ?? '').trim().toLowerCase()
  return who ? sha256(`${workspaceId}\u0000${channel}\u0000${who}`) : null
}

/** A name the page may show: a channel's stand-in ("Amazon customer") or an e-mail address is none. */
export function shownName(name: string | null | undefined): string | null {
  const value = (name ?? '').trim()
  if (!value || value.includes('@') || /^(amazon customer|ebay buyer|etsy buyer|shopify customer|unknown|guest)$/i.test(value)) return null
  return value
}

/** The nickname eBay names the buyer by. */
export const ebayBuyerOf = (order: { ebayMetadata: unknown }): string | null => {
  const name = ((order.ebayMetadata ?? {}) as { buyer?: { username?: unknown } }).buyer?.username
  return typeof name === 'string' && name.trim() ? name.trim() : null
}

/** The buyer's own mail address: none that Nexus made up (".invalid") or that a channel lends for the chat (Amazon, eBay). */
export function ownEmail(email: string | null | undefined): string | null {
  const value = (email ?? '').trim()
  return value && !/@([\w-]+\.)*(marketplace\.amazon|members\.ebay)\.|\.invalid$/i.test(value) ? value : null
}

/** The first words of a message for the list: one line, at most 160 signs. */
export function firstWords(text: string | null | undefined): string | null {
  const line = (text ?? '').replace(/\s+/g, ' ').trim()
  if (!line) return null
  return line.length <= 160 ? line : `${line.slice(0, 159).trimEnd()}…`
}

const any = (list: string) => new RegExp(`(?<![\\p{L}])(?:${list})`, 'iu')
/**
 * What a message is about, by its words in Italian, German, French, Spanish and English; the first rule that hits wins, so
 * the ones that cost money stand first. null = no word says it (the page shows no mark then). A person can change it.
 */
const TOPIC_RULES: [MessageTopic, RegExp][] = [
  ['CANCEL', any('annull|cancell(?:are|ate|azione)|disdire|cancel|stornier|storno|bestellung (?:abbrechen|zurückziehen)|annuler|annulation|anular|cancelar')],
  ['RETURN', any('reso\\b|restitu|rimborso|rimborsa|return|refund|send (?:it )?back|money back|rücksend|zurücksend|zurückschick|retoure|rückgabe|erstatt|widerruf|retour(?:ner)?\\b|rembours|renvoyer|devolv|devoluci|reembols')],
  ['PROBLEM', any('rott[oa]|difett|dannegg|strappat|non funziona|manca\\b|sbagliat[oa] (?:articolo|prodotto|colore)|broken|damaged|defect|faulty|torn|does(?: not|n[’\']t) work|missing|kaputt|defekt|beschädigt|gerissen|funktioniert nicht|fehlt|cassée?|abîmée?|déchirée?|défectu|endommag|ne fonctionne pas|manque|rot[oa]\\b|dañad|defectuos|no funciona|falta\\b')],
  ['INVOICE', any('fattura|partita iva|p\\.? ?iva|codice (?:sdi|univoco|fiscale)|invoice|vat number|rechnung|umsatzsteuer|ust-?id|facture|tva\\b|factura')],
  ['ADDRESS', any('indirizzo|citofono|numero civico|address|adresse|anschrift|lieferadresse|hausnummer|dirección|domicilio')],
  ['SIZE', any('tagli[ae]|misur[ae]|veste\\b|vestibilità|calza\\b|size|fits?\\b|fitting|größe|groesse|passt\\b|fällt (?:groß|klein|normal)|taille|pointure|tallas?\\b')],
  ['DELIVERY', any('spedi|consegn|quando arriv|dove (?:è|sta|si trova)|pacco|corriere|tracking|deliver|shipp|dispatch|parcel|package|when will|where is|liefer|versand|versend|paket|sendung|wann kommt|wo (?:ist|bleibt)|livr|expédi|colis|suivi|où (?:est|en est)|envío|enviad|entrega|llega|paquete|cuándo sale|dónde está|seguimiento')],
]
const THANKS = /^(?:[^\p{L}]*(?:ok|okay|perfett[oa]|grazie(?: mille)?|tutto bene|va bene|bene|ricevuto|thanks?(?: you)?(?: (?:very|so) much)?|perfect|great|received|all good|danke(?: schön)?|vielen dank|super|passt|perfekt|alles gut|merci(?: beaucoup)?|parfait|bien reçu|gracias|muchas gracias|perfecto|recibido|de nada|molte|buona giornata|have a nice day|schönen tag|bonne journée|buen día)[^\p{L}]*){1,5}$/iu

export function topicOf(text: string): MessageTopic | null {
  if (THANKS.test(text.trim()) && text.length < 120) return 'THANKS'
  const hit = TOPIC_RULES.find(([, words]) => words.test(text))
  return hit ? hit[0] : /[?¿]/.test(text) ? 'QUESTION' : null
}

export interface PurgeInput {
  channel: string
  lastAt: Date
  /** The first message that came after an earlier clean; null = never cleaned. */
  purgedAt: Date | null
  lastInAt: Date | null
  order: { deliveredAt: Date | null; shippedAt: Date | null } | null
  keepMonths: number
}
/**
 * When the person goes out of the chat. Amazon: 30 days after the delivery (no delivery date: 40 days after the parcel
 * left); a chat with no order, or a mail after an earlier clean: 30 days after the last message. An Amazon order that has
 * not left yet has no date (null): the nightly job asks again. Every other channel: the last message + `keepMonths`.
 */
export function purgeTimeOf(input: PurgeInput): Date | null {
  if (input.channel !== 'AMAZON') {
    const at = new Date(input.lastAt)
    at.setUTCMonth(at.getUTCMonth() + Math.max(1, input.keepMonths))
    return at
  }
  const again = input.purgedAt && input.lastInAt && input.lastInAt > input.purgedAt ? new Date(input.lastInAt.getTime() + 30 * DAY) : null
  if (again) return again
  if (!input.order) return new Date(input.lastAt.getTime() + 30 * DAY)
  if (input.order.deliveredAt) return new Date(input.order.deliveredAt.getTime() + 30 * DAY)
  if (input.order.shippedAt) return new Date(input.order.shippedAt.getTime() + 40 * DAY)
  return null
}

/** The two-letter market of a chat for its mark ("EBAY-GLOBAL" says none). */
export function marketOf(marketplace: string | null | undefined): string | null {
  const parts = (marketplace ?? '').toUpperCase().split(/[^A-Z]+/).filter((part) => part.length === 2)
  const code = parts.pop() ?? null
  return code === 'GB' ? 'UK' : code
}

const PLACES: Record<string, [string, string]> = {
  IT: ['Italy', 'Europe/Rome'], DE: ['Germany', 'Europe/Berlin'], FR: ['France', 'Europe/Paris'], ES: ['Spain', 'Europe/Madrid'], UK: ['the United Kingdom', 'Europe/London'],
  NL: ['the Netherlands', 'Europe/Amsterdam'], BE: ['Belgium', 'Europe/Brussels'], PL: ['Poland', 'Europe/Warsaw'], SE: ['Sweden', 'Europe/Stockholm'], AT: ['Austria', 'Europe/Vienna'],
  CH: ['Switzerland', 'Europe/Zurich'], IE: ['Ireland', 'Europe/Dublin'], PT: ['Portugal', 'Europe/Lisbon'], US: ['the United States', 'America/New_York'],
}
/** "Italy" and its clock, from the market or the country of the parcel; null = not known. Never the buyer's town. */
export function placeOf(market: string | null, country: string | null): { words: string; timeZone: string } | null {
  const hit = PLACES[market ?? ''] ?? PLACES[country === 'GB' ? 'UK' : country ?? '']
  return hit ? { words: hit[0], timeZone: hit[1] } : null
}
