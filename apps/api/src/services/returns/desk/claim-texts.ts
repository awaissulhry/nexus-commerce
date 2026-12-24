/**
 * Returns › Claims — the text of a claim, in the language of the market and in English. Only facts that Nexus holds: the order, the
 * piece, the days, the grade. A person reads it, copies it and sends it. PURE.
 */
import type { ReturnClaim } from '@prisma/client'

export type ClaimLanguage = 'it' | 'de' | 'fr' | 'es' | 'en'
export type ClaimCause = 'WORN' | 'WRONG_ITEM' | 'NOTHING_INSIDE' | 'NEVER_CAME' | 'BROKEN_AT_AMAZON' | 'LOST' | 'CRUSHED' | 'AS_DESCRIBED' | 'BY_HAND'
export interface ClaimFacts { order: string; sku: string; product: string; quantity: number; came: string | null; money: string | null; note: string | null; photos: number; tracking: string | null; scan: string | null }

/** `{…}` is filled with a fact; a sentence whose fact is missing is left out. */
type Lines = Record<ClaimLanguage, string[]>
const START: Lines = {
  en: ['Order {order}, {quantity} × {product} ({sku}).'], it: ['Ordine {order}, {quantity} × {product} ({sku}).'], de: ['Bestellung {order}, {quantity} × {product} ({sku}).'], fr: ['Commande {order}, {quantity} × {product} ({sku}).'], es: ['Pedido {order}, {quantity} × {product} ({sku}).'],
}
const BODY: Record<ClaimCause, Lines> = {
  WORN: {
    en: ['The buyer sent the goods back used or damaged. They were new before shipping.', 'The parcel arrived on {came}.', 'What we found: {note}.'],
    it: ['L’acquirente ha restituito la merce usata o danneggiata. Prima della spedizione era nuova.', 'Il pacco è arrivato il {came}.', 'Cosa abbiamo trovato: {note}.'],
    de: ['Der Käufer hat die Ware gebraucht oder beschädigt zurückgeschickt. Vor dem Versand war sie neu.', 'Das Paket kam am {came} an.', 'Was wir gefunden haben: {note}.'],
    fr: ['L’acheteur a renvoyé la marchandise utilisée ou endommagée. Elle était neuve avant l’expédition.', 'Le colis est arrivé le {came}.', 'Ce que nous avons constaté : {note}.'],
    es: ['El comprador devolvió la mercancía usada o dañada. Antes del envío era nueva.', 'El paquete llegó el {came}.', 'Lo que encontramos: {note}.'],
  },
  WRONG_ITEM: {
    en: ['The parcel did not hold the item we sold, but another one.', 'The parcel arrived on {came}.', 'What we found: {note}.'],
    it: ['Nel pacco non c’era l’articolo venduto da noi, ma un altro.', 'Il pacco è arrivato il {came}.', 'Cosa abbiamo trovato: {note}.'],
    de: ['Im Paket war nicht der von uns verkaufte Artikel, sondern ein anderer.', 'Das Paket kam am {came} an.', 'Was wir gefunden haben: {note}.'],
    fr: ['Le colis ne contenait pas l’article que nous avons vendu, mais un autre.', 'Le colis est arrivé le {came}.', 'Ce que nous avons constaté : {note}.'],
    es: ['El paquete no contenía el artículo que vendimos, sino otro.', 'El paquete llegó el {came}.', 'Lo que encontramos: {note}.'],
  },
  NOTHING_INSIDE: {
    en: ['The parcel came back empty, or a part was missing.', 'The parcel arrived on {came}.', 'What we found: {note}.'],
    it: ['Il pacco è tornato vuoto, o mancava una parte.', 'Il pacco è arrivato il {came}.', 'Cosa abbiamo trovato: {note}.'],
    de: ['Das Paket kam leer zurück, oder ein Teil fehlte.', 'Das Paket kam am {came} an.', 'Was wir gefunden haben: {note}.'],
    fr: ['Le colis est revenu vide, ou il manquait une partie.', 'Le colis est arrivé le {came}.', 'Ce que nous avons constaté : {note}.'],
    es: ['El paquete volvió vacío, o faltaba una parte.', 'El paquete llegó el {came}.', 'Lo que encontramos: {note}.'],
  },
  NEVER_CAME: {
    en: ['The buyer got the money back, but the goods never came back into our stock at Amazon, and we got no money for them.'], it: ['L’acquirente è stato rimborsato, ma la merce non è mai tornata nel nostro stock presso Amazon e non abbiamo ricevuto alcun rimborso.'],
    de: ['Der Käufer hat sein Geld zurück, aber die Ware kam nie in unseren Bestand bei Amazon zurück, und wir haben keine Erstattung erhalten.'], fr: ['L’acheteur a été remboursé, mais la marchandise n’est jamais revenue dans notre stock chez Amazon et nous n’avons reçu aucun remboursement.'],
    es: ['El comprador recibió el reembolso, pero la mercancía nunca volvió a nuestro stock en Amazon y no hemos recibido ningún reembolso.'],
  },
  BROKEN_AT_AMAZON: {
    en: ['Your report says that the goods were damaged in the care of Amazon or its carrier. We got no money for them.'], it: ['Il vostro report indica che la merce è stata danneggiata presso Amazon o dal suo corriere. Non abbiamo ricevuto alcun rimborso.'],
    de: ['Laut Ihrem Bericht wurde die Ware bei Amazon oder beim Transporteur beschädigt. Wir haben keine Erstattung erhalten.'], fr: ['Votre rapport indique que la marchandise a été endommagée chez Amazon ou par son transporteur. Nous n’avons reçu aucun remboursement.'],
    es: ['Su informe indica que la mercancía se dañó en Amazon o con su transportista. No hemos recibido ningún reembolso.'],
  },
  LOST: {
    en: ['The parcel is lost on the way back to us.', 'Tracking: {tracking}.', 'The last scan was on {scan}.'], it: ['Il pacco è andato perso durante il ritorno.', 'Tracking: {tracking}.', 'L’ultima scansione è del {scan}.'],
    de: ['Das Paket ist auf dem Rückweg zu uns verloren gegangen.', 'Sendungsnummer: {tracking}.', 'Der letzte Scan war am {scan}.'], fr: ['Le colis a été perdu pendant le retour.', 'Suivi : {tracking}.', 'Le dernier scan date du {scan}.'],
    es: ['El paquete se perdió en el camino de vuelta.', 'Seguimiento: {tracking}.', 'El último escaneo fue el {scan}.'],
  },
  CRUSHED: {
    en: ['The parcel arrived damaged.', 'Tracking: {tracking}.', 'It arrived on {came}.', 'What we found: {note}.'], it: ['Il pacco è arrivato danneggiato.', 'Tracking: {tracking}.', 'È arrivato il {came}.', 'Cosa abbiamo trovato: {note}.'],
    de: ['Das Paket kam beschädigt an.', 'Sendungsnummer: {tracking}.', 'Es kam am {came} an.', 'Was wir gefunden haben: {note}.'], fr: ['Le colis est arrivé endommagé.', 'Suivi : {tracking}.', 'Il est arrivé le {came}.', 'Ce que nous avons constaté : {note}.'],
    es: ['El paquete llegó dañado.', 'Seguimiento: {tracking}.', 'Llegó el {came}.', 'Lo que encontramos: {note}.'],
  },
  AS_DESCRIBED: {
    en: ['The buyer said “not as described”, but the item came back exactly as described and without a fault.', 'We checked it on {came}.'], it: ['L’acquirente ha dichiarato “non conforme alla descrizione”, ma l’articolo è tornato esattamente come descritto e senza difetti.', 'Lo abbiamo controllato il {came}.'],
    de: ['Der Käufer hat „nicht wie beschrieben“ gemeldet, aber der Artikel kam genau wie beschrieben und ohne Mangel zurück.', 'Wir haben ihn am {came} geprüft.'], fr: ['L’acheteur a déclaré « non conforme à la description », mais l’article est revenu exactement comme décrit et sans défaut.', 'Nous l’avons contrôlé le {came}.'],
    es: ['El comprador indicó “no coincide con la descripción”, pero el artículo volvió exactamente como se describe y sin defectos.', 'Lo revisamos el {came}.'],
  },
  BY_HAND: { en: ['What happened: {note}.'], it: ['Cosa è successo: {note}.'], de: ['Was passiert ist: {note}.'], fr: ['Ce qui s’est passé : {note}.'], es: ['Lo que pasó: {note}.'] },
}
const END: Lines = {
  en: ['{photos} photos show it.', 'We ask for {money}.'], it: ['Le foto ({photos}) lo mostrano.', 'Chiediamo il rimborso di {money}.'], de: ['{photos} Fotos zeigen es.', 'Wir bitten um Erstattung von {money}.'], fr: ['{photos} photos le montrent.', 'Nous demandons le remboursement de {money}.'], es: ['{photos} fotos lo muestran.', 'Pedimos el reembolso de {money}.'],
}
export function claimText(cause: ClaimCause, language: ClaimLanguage, facts: ClaimFacts): string {
  const value: Record<string, string | null> = { ...facts, quantity: String(facts.quantity), photos: facts.photos > 1 ? String(facts.photos) : null, note: facts.note?.trim().replace(/[.\s]+$/, '') || null }
  return [...START[language], ...BODY[cause][language], ...END[language]].flatMap((line) => {
    let whole = true
    const out = line.replace(/\{(\w+)\}/g, (_, key: string) => { if (!value[key]) whole = false; return value[key] ?? '' })
    return whole ? [out] : []
  }).join(' ')
}

const TITLES: Record<ClaimCause, string> = {
  WORN: 'It came back worn or broken', WRONG_ITEM: 'Another item in the box', NOTHING_INSIDE: 'Empty, or a part is missing', NEVER_CAME: 'Money went back, goods never came', BROKEN_AT_AMAZON: 'Broken in the warehouse of Amazon', LOST: 'Lost on the way back', CRUSHED: 'The parcel arrived broken', AS_DESCRIBED: '“Not as described”, but it is as described', BY_HAND: 'A claim you made',
}
export const claimTitle = (cause: ReturnClaim['cause']): string => TITLES[cause as ClaimCause] ?? 'A claim'
