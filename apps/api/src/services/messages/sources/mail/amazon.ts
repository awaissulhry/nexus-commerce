/**
 * Messages › mail — the mails Amazon sends a seller. Pure.
 *
 *   …@marketplace.amazon.<land>   a buyer wrote. The address is the buyer's masked one; Amazon puts its own frame around the
 *                                 words (order, a "message begins / ends" line or a "Message:" title, a footer).
 *   …@amazon.<land>               Amazon itself: an answer of ours it did not deliver, a buyer who wants no messages,
 *                                 returns, claims, refunds and everything else.
 *
 * The frame is not proven with real mails yet (Italian, German, French, Spanish, English). So the words are taken out of it
 * only where a clear sign stands; in every other case the whole mail is shown, with a line that says so. Nothing is dropped.
 */
import { AMAZON_ORDER, cutQuoted } from './mail-text.js'
import { NOT_CHECKED, notUnderstood, type MailInput, type ParsedMail } from './parsed-mail.js'

const LANDS: Record<string, string> = {
  it: 'IT', de: 'DE', fr: 'FR', es: 'ES', 'co.uk': 'UK', nl: 'NL', se: 'SE', pl: 'PL', 'com.be': 'BE', ie: 'IE', 'com.tr': 'TR', com: 'US', ca: 'CA', 'com.mx': 'MX', 'co.jp': 'JP', 'com.au': 'AU', ae: 'AE', sa: 'SA', eg: 'EG', in: 'IN', sg: 'SG', 'com.br': 'BR',
}
/** Is this domain Amazon's, and which country? "amazon.it.evil.example" and "myamazon.it" are not. */
export function amazonDomain(domain: string): { market: string; buyers: boolean } | null {
  const hit = /^((?:[a-z0-9-]+\.)*)amazon\.([a-z.]+)$/.exec(domain)
  const market = hit && LANDS[hit[2]]
  return market ? { market, buyers: /(?:^|\.)marketplace\.$/.test(hit[1]) } : null
}
/** The buyer's own part of a masked address: what stands behind "+" changes from mail to mail. */
export const maskedBuyer = (address: string) => address.replace(/\+[^@]*@/, '@')

const DASHES = '[\\s\\-–—=_*:.]*'
const BEGIN = new RegExp(`^${DASHES}(?:begin(?:ning)?(?: of)?(?: the)? message|message begins?|inizio(?: del)? messaggio|(?:anfang|beginn)(?: der)? nachricht|nachrichtenbeginn|début du message|(?:comienzo|inicio) del mensaje)${DASHES}$`, 'imu')
const END = new RegExp(`^${DASHES}(?:end(?: of)?(?: the)? message|message ends?|fine(?: del)? messaggio|ende(?: der)? nachricht|nachrichtenende|fin du message|fin del mensaje)${DASHES}$`, 'imu')
const TITLE = /^(?:message|messaggio|nachricht|mensaje)(?: from (?:the )?(?:buyer|customer)| (?:del|dell[’'])\s?(?:cliente|acquirente)| (?:des kunden|vom käufer)| (?:du client|de l[’']acheteur)| del (?:cliente|comprador))?\s?:\s*(.*)$/iu
/** Where Amazon's frame goes on after the words. */
const FRAME = /^(?:for your information|per tua informazione|zu ihrer information|pour votre information|para su información|was this e-?mail helpful|questa e-?mail (?:ti )?è stata utile|war diese e-?mail hilfreich|cet e-?mail (?:vous )?a-t-il été utile|¿?(?:le|te) ha (?:sido|resultado) útil|copyright\b|©|to respond to this message|per rispondere a questo messaggio|um auf diese nachricht zu antworten|pour répondre à ce message|para responder a este mensaje|(?:view|solve|report|mark)\b.{0,60}\b(?:case|message|activity)|\[?important\]?:)/iu

/** The buyer's words inside Amazon's frame, and the frame alone; null = no clear sign of where they stand. */
export function buyerWords(plain: string): { words: string; frame: string } | null {
  const lines = plain.split('\n')
  const begin = lines.findIndex((line) => BEGIN.test(line))
  if (begin >= 0) {
    let end = lines.length - 1
    while (end > begin && !END.test(lines[end])) end--
    if (end > begin) return cut(lines, begin + 1, end, '')
  }
  const title = lines.findIndex((line) => TITLE.test(line))
  if (title < 0) return null
  let end = lines.findIndex((line, i) => i > title && FRAME.test(line))
  if (end < 0) end = lines.length
  return cut(lines, title + 1, end, TITLE.exec(lines[title])![1])
}
function cut(lines: string[], from: number, to: number, first: string): { words: string; frame: string } | null {
  const words = cutQuoted([first, ...lines.slice(from, to)].join('\n').trim())
  return words ? { words, frame: [...lines.slice(0, from), ...lines.slice(to)].join('\n') } : null
}

const MESSAGE = '(?:e-?mail|message|messaggio|nachricht|mensaje|correo|courriel)'
const NOT_DELIVERED = "(?:could not be (?:delivered|sent)|(?:was|were) not (?:delivered|sent)|undeliverable|delivery (?:has )?failed|not (?:been )?delivered|non (?:è stat[oa]|può essere) (?:recapitat|consegnat|inviat)[oa]|(?:konnte|wurde) nicht (?:zugestellt|gesendet|übermittelt)|n[’']a pas (?:pu être|été) (?:remis|livré|envoyé|distribué)|no se (?:ha podido|pudo) (?:entregar|enviar))"
const REFUSED = new RegExp(`${MESSAGE}[^\\n]{0,120}${NOT_DELIVERED}|${NOT_DELIVERED}[^\\n]{0,60}${MESSAGE}`, 'iu')
const PARCEL = /\b(?:parcel|package|shipment|pacco|spedizione|paket|sendung|colis|paquete|envío)\b/iu
const OPTED_OUT = /opt(?:ed)?[- ]?out|does not (?:want|wish) to receive|non desidera ricevere|möchte keine (?:unaufgeforderten )?nachrichten|ne souhaite (?:pas|plus) recevoir|no desea recibir/iu

export function parseAmazon({ mail, from, proof, plain }: MailInput): ParsedMail {
  const amazon = amazonDomain(from.domain)
  const base = { channel: 'AMAZON' as const, marketplace: amazon?.market ?? null, notes: [] as string[], replyTo: null, orderNumber: null, buyerName: null }
  // The mail says it is Amazon and is not, or it says nothing of the kind: this address is only for Amazon.
  if (!amazon || proof === 'failed') return { ...base, kind: 'SPAM', body: plain, sender: `spam:${from.address}`, buyerName: from.name }
  const checked = proof === 'proven' ? [] : [NOT_CHECKED]
  const order = (text: string) => AMAZON_ORDER.exec(text)?.[0] ?? null

  if (amazon.buyers) {
    const inside = buyerWords(plain)
    return {
      ...base, kind: 'BUYER', body: inside?.words ?? plain, sender: maskedBuyer(from.address), replyTo: from.address, notes: [...checked, ...(inside ? [] : [notUnderstood('Amazon')])],
      buyerName: from.name?.replace(/\s*[-–(]?\s*(?:via\s+)?amazon(?:\.[a-z.]+)?(?:\s+marketplace)?\)?\s*$/iu, '').trim() || null,
      // Only from the subject and Amazon's frame: a number the buyer typed may be anybody's order.
      orderNumber: order(mail.subject) ?? order(inside?.frame ?? ''),
    }
  }
  const head = `${mail.subject}\n${plain.slice(0, 600)}`
  const refused = proof === 'proven' && REFUSED.test(head) && !PARCEL.test(mail.subject) ? plain.slice(0, 500) : undefined
  return { ...base, kind: 'SYSTEM', body: plain, sender: `notice:${from.address}`, orderNumber: order(mail.subject) ?? order(plain), notes: OPTED_OUT.test(head) ? [...checked, 'This buyer wants no messages from the shop. Amazon delivers only what the order needs.'] : checked, ...(refused ? { refused } : {}) }
}
