/**
 * Messages — the ready answer of each step on the size card, in the buyer's language and in English for the team. Plain
 * texts for the write box: a person reads, changes and sends them. No name, no phone, no foreign link: they pass the rules of
 * every channel they are for (size-texts.vitest.test.ts asks message-check.ts). Pure.
 */
import type { SizeStep, SizeStepId, WayBack } from '@nexus/shared/size-steps'
import { PAYS_WORDS } from '../returns/desk/refusals.js'
import { untilWords } from './automation/rule-text.js'

type Lang = 'it' | 'de' | 'fr' | 'es' | 'en'
export interface StepTextInput {
  kind: 'RIGHT' | 'OTHER'
  channel: string
  ships: 'US' | 'AMAZON'
  shipped: boolean
  ordered: string
  wanted: string | null
  language: string
  /** The end of the wait, when the parcel waits. */
  until: Date | null
  timeZone: string
  /** The eBay page of the wanted size. */
  link: string | null
  /** Does this step cancel the order on eBay itself? */
  cancels: boolean
  /** Does Nexus change the order itself with this answer? If not, the text only says what comes. */
  changes: boolean
  /** What Returns › Rules says for this order (returns/desk/order-rule.ts). Nobody knows: the text promises nothing. */
  wayBack: WayBack
}
interface Words { size: (name: string) => string; anySize: string; thanks: string }
const WORDS: Record<Lang, Words> = {
  en: { size: (n) => `size ${n}`, anySize: 'the size you want', thanks: 'Hello, thank you for your answer.' },
  it: { size: (n) => `la taglia ${n}`, anySize: 'la taglia che desidera', thanks: 'Buongiorno, grazie per la risposta.' },
  de: { size: (n) => `Größe ${n}`, anySize: 'die gewünschte Größe', thanks: 'Guten Tag, vielen Dank für Ihre Antwort.' },
  fr: { size: (n) => `la taille ${n}`, anySize: 'la taille souhaitée', thanks: 'Bonjour, merci pour votre réponse.' },
  es: { size: (n) => `la talla ${n}`, anySize: 'la talla que desea', thanks: 'Hola, gracias por su respuesta.' },
}
type Fill = { o: string; w: string; until: string | null; link: string | null; back: WayBack }
type Texts = Record<Lang, (f: Fill) => string>

const RIGHT: Texts = {
  en: (f) => `Your order ships in ${f.o}.`, it: (f) => `Il suo ordine parte con ${f.o}.`, de: (f) => `Ihre Bestellung wird in ${f.o} versendet.`, fr: (f) => `Votre commande partira avec ${f.o}.`, es: (f) => `Su pedido saldrá con ${f.o}.`,
}
const KEEP: Texts = {
  en: (f) => `We cannot change the size of this order. We ship ${f.o} as ordered. If it does not fit, you can send it back.`,
  it: (f) => `Non possiamo cambiare la taglia di questo ordine. Spediamo ${f.o} come da ordine. Se non va bene, può restituirla.`,
  de: (f) => `Wir können die Größe dieser Bestellung nicht ändern. Wir versenden ${f.o} wie bestellt. Wenn sie nicht passt, können Sie den Artikel zurücksenden.`,
  fr: (f) => `Nous ne pouvons pas changer la taille de cette commande. Nous expédions ${f.o}, comme prévu dans votre commande. Si elle ne convient pas, vous pouvez renvoyer l’article.`,
  es: (f) => `No podemos cambiar la talla de este pedido. Enviamos ${f.o} como la pidió. Si no le queda bien, puede devolverla.`,
}
const AMAZON_CANCEL: Texts = {
  en: (f) => `Amazon does not let us change the size of an order. Please cancel it in “Your Orders” and order ${f.w} again. The cancel costs you nothing.${f.until ? ` If you do not cancel by ${f.until}, we ship ${f.o} as ordered.` : ''}`,
  it: (f) => `Amazon non ci permette di cambiare la taglia di un ordine. Per favore lo annulli in “I miei ordini” e ordini di nuovo ${f.w}. L’annullamento non costa nulla.${f.until ? ` Se non annulla entro ${f.until}, spediamo ${f.o} come da ordine.` : ''}`,
  de: (f) => `Amazon erlaubt uns nicht, die Größe einer Bestellung zu ändern. Bitte stornieren Sie sie unter „Meine Bestellungen“ und bestellen Sie ${f.w} neu. Das Stornieren kostet Sie nichts.${f.until ? ` Wenn Sie nicht bis ${f.until} stornieren, versenden wir ${f.o} wie bestellt.` : ''}`,
  fr: (f) => `Amazon ne nous permet pas de changer la taille d’une commande. Merci de l’annuler dans « Vos commandes » et de commander à nouveau ${f.w}. L’annulation ne vous coûte rien.${f.until ? ` Sans annulation avant ${f.until}, nous expédions ${f.o}, comme prévu dans votre commande.` : ''}`,
  es: (f) => `Amazon no nos permite cambiar la talla de un pedido. Por favor, cancélelo en «Mis pedidos» y pida de nuevo ${f.w}. Cancelar no le cuesta nada.${f.until ? ` Si no lo cancela antes del ${f.until}, enviamos ${f.o} como la pidió.` : ''}`,
}
const EBAY_ASK: Texts = {
  en: (f) => `eBay does not let us change the size of an order. Please ask to cancel it on eBay, under your purchases: we accept, and you get your money back. Then you can buy ${f.w}${f.link ? ` here: ${f.link}` : ' again.'}`,
  it: (f) => `eBay non ci permette di cambiare la taglia di un ordine. Per favore chieda l’annullamento su eBay, tra i suoi acquisti: accettiamo e riceverà il rimborso. Poi può acquistare ${f.w}${f.link ? ` qui: ${f.link}` : ' di nuovo.'}`,
  de: (f) => `eBay erlaubt uns nicht, die Größe einer Bestellung zu ändern. Bitte beantragen Sie den Abbruch bei eBay unter Ihren Käufen: Wir nehmen an, und Sie bekommen Ihr Geld zurück. Dann können Sie ${f.w}${f.link ? ` hier kaufen: ${f.link}` : ' neu kaufen.'}`,
  fr: (f) => `eBay ne nous permet pas de changer la taille d’une commande. Merci de demander l’annulation sur eBay, dans vos achats : nous acceptons et vous êtes remboursé. Ensuite vous pouvez acheter ${f.w}${f.link ? ` ici : ${f.link}` : ' à nouveau.'}`,
  es: (f) => `eBay no nos permite cambiar la talla de un pedido. Por favor, solicite la cancelación en eBay, en sus compras: la aceptamos y recupera su dinero. Después puede comprar ${f.w}${f.link ? ` aquí: ${f.link}` : ' de nuevo.'}`,
}
const EBAY_CANCELLED: Texts = {
  en: (f) => `eBay does not let us change the size of an order, so we have cancelled it. You get your money back. You can buy ${f.w}${f.link ? ` here: ${f.link}` : ' again.'}`,
  it: (f) => `eBay non ci permette di cambiare la taglia di un ordine, quindi lo abbiamo annullato. Riceverà il rimborso. Può acquistare ${f.w}${f.link ? ` qui: ${f.link}` : ' di nuovo.'}`,
  de: (f) => `eBay erlaubt uns nicht, die Größe einer Bestellung zu ändern, deshalb haben wir sie storniert. Sie bekommen Ihr Geld zurück. Sie können ${f.w}${f.link ? ` hier kaufen: ${f.link}` : ' neu kaufen.'}`,
  fr: (f) => `eBay ne nous permet pas de changer la taille d’une commande, nous l’avons donc annulée. Vous êtes remboursé. Vous pouvez acheter ${f.w}${f.link ? ` ici : ${f.link}` : ' à nouveau.'}`,
  es: (f) => `eBay no nos permite cambiar la talla de un pedido, así que lo hemos cancelado. Recupera su dinero. Puede comprar ${f.w}${f.link ? ` aquí: ${f.link}` : ' de nuevo.'}`,
}
/** Amazon decides who pays the way back: the text does not say it. */
const RETURN_AMAZON: Texts = {
  en: (f) => `The size of this order can no longer be changed. You can send it back in “Your Orders” and order ${f.w}.`,
  it: (f) => `La taglia di questo ordine non si può più cambiare. Può richiedere il reso in “I miei ordini” e ordinare ${f.w}.`,
  de: (f) => `Die Größe dieser Bestellung kann nicht mehr geändert werden. Sie können sie unter „Meine Bestellungen“ zurücksenden und ${f.w} bestellen.`,
  fr: (f) => `La taille de cette commande ne peut plus être changée. Vous pouvez la renvoyer dans « Vos commandes » et commander ${f.w}.`,
  es: (f) => `La talla de este pedido ya no se puede cambiar. Puede devolverlo en «Mis pedidos» y pedir ${f.w}.`,
}
const DAYS: Record<Lang, (days: number) => string> = {
  en: (n) => ` within ${n} days of the delivery`, it: (n) => ` entro ${n} giorni dalla consegna`, de: (n) => ` innerhalb von ${n} Tagen nach der Zustellung`, fr: (n) => ` dans les ${n} jours suivant la livraison`, es: (n) => ` en un plazo de ${n} días desde la entrega`,
}
/** ` within 14 days of the delivery` and ` You pay the cost of the return.`; each is empty when no rule says it. */
const back = (lang: Lang, f: Fill) => ({ days: f.back.days ? DAYS[lang](f.back.days) : '', pays: f.back.pays ? ` ${PAYS_WORDS[lang][f.back.pays]}` : '' })
const RETURN: Texts = {
  en: (f) => { const b = back('en', f); return `The parcel has left already, so the size can no longer be changed. If it does not fit, you can send it back${b.days}.${b.pays} Then you can order ${f.w}.` },
  it: (f) => { const b = back('it', f); return `Il pacco è già partito, quindi la taglia non si può più cambiare. Se non va bene, può restituire l’articolo${b.days}.${b.pays} Poi può ordinare ${f.w}.` },
  de: (f) => { const b = back('de', f); return `Das Paket ist schon unterwegs, deshalb kann die Größe nicht mehr geändert werden. Wenn sie nicht passt, können Sie den Artikel${b.days} zurücksenden.${b.pays} Danach können Sie ${f.w} bestellen.` },
  fr: (f) => { const b = back('fr', f); return `Le colis est déjà parti, la taille ne peut donc plus être changée. Si elle ne convient pas, vous pouvez renvoyer l’article${b.days}.${b.pays} Ensuite vous pouvez commander ${f.w}.` },
  es: (f) => { const b = back('es', f); return `El paquete ya ha salido, así que la talla ya no se puede cambiar. Si no le queda bien, puede devolver el artículo${b.days}.${b.pays} Después puede pedir ${f.w}.` },
}
const SWAP: Texts = {
  en: (f) => `We have changed your order: you will get ${f.w}.`, it: (f) => `Abbiamo cambiato il suo ordine: riceverà ${f.w}.`, de: (f) => `Wir haben Ihre Bestellung geändert: Sie bekommen ${f.w}.`, fr: (f) => `Nous avons modifié votre commande : vous recevrez ${f.w}.`, es: (f) => `Hemos cambiado su pedido: recibirá ${f.w}.`,
}
/** Nexus cannot change the order of the shop yet: a person does it, so the text never says that it is done. */
const COMES: Texts = {
  en: (f) => `You will get ${f.w}.`, it: (f) => `Riceverà ${f.w}.`, de: (f) => `Sie bekommen ${f.w}.`, fr: (f) => `Vous recevrez ${f.w}.`, es: (f) => `Recibirá ${f.w}.`,
}
/** We send the other size, and the order on the channel keeps the old one: the buyer must not be surprised by its papers. */
const ANYWAY: Texts = {
  en: (f) => `We will send you ${f.w} instead of ${f.o}. Your order still shows ${f.o}, because it cannot be changed. The parcel contains ${f.w}.`,
  it: (f) => `Le spediremo ${f.w} al posto di ${f.o}. Nel suo ordine si legge ancora ${f.o}, perché non si può modificare. Nel pacco trova ${f.w}.`,
  de: (f) => `Wir senden Ihnen ${f.w} statt ${f.o}. In Ihrer Bestellung steht weiterhin ${f.o}, weil sie sich nicht ändern lässt. Im Paket ist ${f.w}.`,
  fr: (f) => `Nous vous envoyons ${f.w} au lieu de ${f.o}. Votre commande indique toujours ${f.o}, car elle ne peut pas être modifiée. Le colis contient ${f.w}.`,
  es: (f) => `Le enviaremos ${f.w} en lugar de ${f.o}. En su pedido sigue apareciendo ${f.o}, porque no se puede cambiar. El paquete contiene ${f.w}.`,
}
const ASK: Texts = {
  en: (f) => `Unfortunately ${f.w} is not in stock at the moment. Shall we ship ${f.o} as ordered, or would you rather cancel the order?`,
  it: (f) => `Purtroppo ${f.w} al momento non è disponibile. Spediamo ${f.o} come da ordine, oppure preferisce annullare l’ordine?`,
  de: (f) => `Leider ist ${f.w} im Moment nicht auf Lager. Sollen wir ${f.o} wie bestellt versenden, oder möchten Sie die Bestellung lieber stornieren?`,
  fr: (f) => `Malheureusement ${f.w} n’est pas en stock pour le moment. Devons-nous expédier ${f.o} comme prévu, ou préférez-vous annuler la commande ?`,
  es: (f) => `Lamentablemente ${f.w} no está disponible en este momento. ¿Enviamos ${f.o} como la pidió, o prefiere cancelar el pedido?`,
}
const ETSY: Texts = {
  en: (f) => `We can send you ${f.w} instead of ${f.o}. Is that right for you?`, it: (f) => `Possiamo spedirle ${f.w} al posto di ${f.o}. Va bene per lei?`, de: (f) => `Wir können Ihnen ${f.w} statt ${f.o} senden. Passt das für Sie?`,
  fr: (f) => `Nous pouvons vous envoyer ${f.w} au lieu de ${f.o}. Cela vous convient-il ?`, es: (f) => `Podemos enviarle ${f.w} en lugar de ${f.o}. ¿Le parece bien?`,
}

function textsOf(step: SizeStepId, input: StepTextInput): Texts | null {
  if (input.kind === 'RIGHT') return RIGHT
  switch (step) {
    case 'ask': return ASK
    case 'keep': return KEEP
    case 'return': return input.channel === 'AMAZON' ? RETURN_AMAZON : RETURN
    case 'swap': return input.changes ? SWAP : COMES
    case 'anyway': return ANYWAY
    case 'cancel': return input.channel === 'AMAZON' ? AMAZON_CANCEL : input.channel === 'EBAY' ? (input.cancels ? EBAY_CANCELLED : EBAY_ASK) : input.channel === 'ETSY' ? ETSY : null
    default: return null
  }
}
/** The answer that belongs to a step; null = a person writes it. A buyer whose language we have no text for reads English. */
export function stepReply(step: Pick<SizeStep, 'id' | 'held'>, input: StepTextInput): { text: string; textEn: string } | null {
  const texts = step.held ? null : textsOf(step.id, input)
  if (!texts) return null
  const say = (lang: Lang) => {
    const w = WORDS[lang]
    return `${w.thanks} ${texts[lang]({ o: w.size(input.ordered), w: input.wanted ? w.size(input.wanted) : w.anySize, until: input.until ? untilWords(input.until, lang, input.timeZone) : null, link: input.link, back: input.wayBack })}`
  }
  const lang = (Object.keys(WORDS) as Lang[]).find((l) => l === input.language) ?? 'en'
  return { text: say(lang), textEn: say('en') }
}
