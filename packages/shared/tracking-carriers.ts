/**
 * T8 (Outbound redesign, N2 / G9 / G23) — the tracking-carrier registry.
 *
 * One canonical key per carrier a parcel of this business really travels with (what Sendcloud and Amazon Buy
 * Shipping return, and what an operator types for a MANUAL shipment), and for each key the name each channel
 * accepts in its tracking upload:
 *   - Amazon: the CarrierCode of Amazon's carrier list (POST_ORDER_FULFILLMENT_DATA). A listed carrier keeps the
 *     Valid Tracking Rate whole; "Other" does not.
 *   - eBay: the shippingCarrierCode (eBay's ShippingCarrierCodeType value).
 *   - Shopify: the fulfillment's tracking company (Shopify's supported-company name; the tracking URL goes with it).
 *   - Etsy: createReceiptShipment's carrier_name.
 *
 * `Shipment.trackingCarrier` holds a key of this registry, or — for a carrier the registry does not know — the
 * carrier's own name as free text. `channelCarrierName` turns either into what a channel is sent.
 *
 * Every channel value below was checked against the channel's own published list on 2026-12-09
 * (docs/fulfillment-redesign/outbound/notes/T8-carrier-codes-check.md, each verdict with its URL). Where a channel does
 * not list a carrier its value is that channel's fallback: eBay `Other`, Etsy `other` (neither API has a separate
 * free-text carrier field). Shopify's `SDA` is not in Shopify's supported list: it is sent with an explicit tracking URL.
 *
 * Pure: no I/O. The API and (later) the web read it from `@nexus/shared/tracking-carriers`.
 */

export type TrackingChannel = 'AMAZON' | 'EBAY' | 'SHOPIFY' | 'ETSY'

export const TRACKING_CHANNELS: readonly TrackingChannel[] = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY']

export const OTHER_CARRIER_KEY = 'OTHER'

export interface TrackingCarrier {
  key: string
  label: string
  /** Amazon CarrierCode. */
  amazon: string
  /** eBay shippingCarrierCode. */
  ebay: string
  /** Shopify tracking company. */
  shopify: string
  /** Etsy carrier_name. */
  etsy: string
  /** Public tracking page; `{n}` is the tracking number. */
  trackingUrlTemplate: string | null
  /** Other spellings: Sendcloud `carrier.code`s, Buy Shipping `CarrierName`s, typed names (compared normalised). */
  aliases: readonly string[]
}

export const TRACKING_CARRIERS: readonly TrackingCarrier[] = [
  { key: 'POSTE_ITALIANE', label: 'Poste Italiane', amazon: 'Poste Italiane', ebay: 'PosteItaliane', shopify: 'Poste Italiane', etsy: 'poste-italiane',
    trackingUrlTemplate: 'https://www.poste.it/cerca/index.html#/risultati-spedizioni/{n}', aliases: ['poste', 'poste_italiane', 'posteitaliane', 'poste_delivery', 'poste_delivery_business', 'crono', 'pt_crono'] },
  { key: 'BRT', label: 'BRT (Bartolini)', amazon: 'BRT', ebay: 'Bartolini', shopify: 'BRT', etsy: 'other',
    trackingUrlTemplate: 'https://www.brt.it/it/myBRT/Home/SpedizioniInArrivo?numericSearch={n}', aliases: ['bartolini', 'brt_it', 'brt_bartolini'] },
  { key: 'GLS', label: 'GLS', amazon: 'GLS', ebay: 'GLS', shopify: 'GLS', etsy: 'gls',
    trackingUrlTemplate: 'https://gls-group.com/track/{n}', aliases: ['gls_it', 'gls_italy', 'gls_de', 'gls_nl', 'gls_fr', 'gls_es', 'gls_eu', 'gls_group'] },
  { key: 'SDA', label: 'SDA', amazon: 'SDA', ebay: 'SDA', shopify: 'SDA', etsy: 'italy-sda',
    trackingUrlTemplate: 'https://www.sda.it/wps/portal/Servizi_online/RicercaSpedizioni?locale=it&tracing.letteraVettura={n}', aliases: ['sda_it', 'sda_italy'] },
  { key: 'TNT', label: 'TNT', amazon: 'TNT', ebay: 'Other', shopify: 'TNT', etsy: 'tnt',
    trackingUrlTemplate: 'https://www.tnt.com/express/it_it/site/shipping-tools/tracking.html?searchType=con&cons={n}', aliases: ['tnt_it', 'tnt_express'] },
  { key: 'DHL', label: 'DHL', amazon: 'DHL', ebay: 'DHL', shopify: 'DHL Express', etsy: 'dhl',
    trackingUrlTemplate: 'https://www.dhl.com/it-it/home/tracking.html?submit=1&tracking-id={n}', aliases: ['dhl_express', 'dhl_de', 'dhl_parcel', 'dhl_paket', 'dhl_ecommerce', 'dhlexpress'] },
  { key: 'UPS', label: 'UPS', amazon: 'UPS', ebay: 'UPS', shopify: 'UPS', etsy: 'ups',
    trackingUrlTemplate: 'https://www.ups.com/track?tracknum={n}', aliases: ['ups_it', 'ups_de', 'ups_standard'] },
  { key: 'FEDEX', label: 'FedEx', amazon: 'FedEx', ebay: 'FedEx', shopify: 'FedEx', etsy: 'fedex',
    trackingUrlTemplate: 'https://www.fedex.com/fedextrack/?trknbr={n}', aliases: ['fedex_it', 'federal_express'] },
  { key: 'DPD', label: 'DPD', amazon: 'DPD', ebay: 'DPD', shopify: 'DPD', etsy: 'dpd',
    trackingUrlTemplate: 'https://tracking.dpd.de/parcelstatus?query={n}', aliases: ['dpd_de', 'dpd_it', 'dpd_nl', 'dpd_fr', 'dpd_uk', 'dpd_local'] },
  { key: 'HERMES', label: 'Hermes (DE)', amazon: 'Hermes', ebay: 'Hermes', shopify: 'Hermes', etsy: 'hermes-de',
    trackingUrlTemplate: 'https://www.myhermes.de/empfangen/sendungsverfolgung/sendungsinformation/#{n}', aliases: ['hermes_de', 'hermes_germany'] },
  { key: 'EVRI', label: 'Evri (Hermes UK)', amazon: 'Evri', ebay: 'Other', shopify: 'Evri', etsy: 'other',
    trackingUrlTemplate: 'https://www.evri.com/track/parcel/{n}', aliases: ['hermes_uk', 'myhermes', 'myhermes_uk'] },
  { key: 'ROYAL_MAIL', label: 'Royal Mail', amazon: 'Royal Mail', ebay: 'RoyalMail', shopify: 'Royal Mail', etsy: 'royal-mail',
    trackingUrlTemplate: 'https://www.royalmail.com/track-your-item#/tracking-results/{n}', aliases: ['royalmail', 'royal_mail_v2'] },
  { key: 'CORREOS', label: 'Correos', amazon: 'Correos', ebay: 'Correos', shopify: 'Correos', etsy: 'spain-correos-es',
    trackingUrlTemplate: 'https://www.correos.es/es/es/herramientas/localizador/envios/detalle?tracking-number={n}', aliases: ['correos_es', 'correos_spain'] },
  { key: 'COLISSIMO', label: 'Colissimo', amazon: 'Colissimo', ebay: 'Colissimo', shopify: 'Colissimo', etsy: 'colissimo',
    trackingUrlTemplate: 'https://www.laposte.fr/outils/suivre-vos-envois?code={n}', aliases: ['la_poste', 'laposte', 'la_poste_colissimo'] },
  { key: 'CHRONOPOST', label: 'Chronopost', amazon: 'Chronopost', ebay: 'Chronopost', shopify: 'Chronopost', etsy: 'chronopost-france',
    trackingUrlTemplate: 'https://www.chronopost.fr/fr/chrono-tracing/suivi-colis?listeNumeros={n}', aliases: ['chronopost_fr'] },
  { key: 'POSTNL', label: 'PostNL', amazon: 'PostNL', ebay: 'PostNL', shopify: 'PostNL', etsy: 'postnl',
    trackingUrlTemplate: 'https://jouw.postnl.nl/track-and-trace/{n}', aliases: ['post_nl', 'postnl_international'] },
  { key: 'INPOST', label: 'InPost', amazon: 'InPost', ebay: 'Other', shopify: 'Inpost', etsy: 'other',
    trackingUrlTemplate: 'https://inpost.it/trova-il-tuo-pacco?number={n}', aliases: ['inpost_it', 'inpost_pl', 'inpost_uk', 'inpost_es', 'paczkomaty'] },
  { key: 'SEUR', label: 'SEUR', amazon: 'Seur', ebay: 'Other', shopify: 'SEUR', etsy: 'spanish-seur',
    trackingUrlTemplate: null, aliases: ['seur_es'] },
  { key: 'MONDIAL_RELAY', label: 'Mondial Relay', amazon: 'Mondial Relay', ebay: 'MondialRelay', shopify: 'Mondial Relay', etsy: 'mondialrelay',
    trackingUrlTemplate: null, aliases: ['mondialrelay', 'mondial_relay_fr'] },
]

const BY_KEY = new Map(TRACKING_CARRIERS.map((c) => [c.key, c]))

/** Lower case, letters and digits only: "Poste Italiane", "poste_italiane" and "POSTE-ITALIANE" are one. */
function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '')
}

const BY_NAME = new Map<string, string>()
for (const c of TRACKING_CARRIERS) {
  for (const n of [c.key, c.label, c.amazon, c.ebay, c.shopify, c.etsy, ...c.aliases]) {
    if (norm(n) === 'other') continue
    if (!BY_NAME.has(norm(n))) BY_NAME.set(norm(n), c.key)
  }
}

/** The registry entry of a key, or null (OTHER and free text have none). */
export function trackingCarrierByKey(key: string | null | undefined): TrackingCarrier | null {
  return key ? BY_KEY.get(key.toUpperCase()) ?? null : null
}

/**
 * The registry key for a carrier as some source names it — a Sendcloud `carrier.code` (`poste_italiane`, `gls_it`),
 * a Buy Shipping `CarrierName` ("Poste Italiane"), a key, or a typed name. A whole-name match first; then the first
 * word ("BRT 0–2kg Standard" → BRT, "GLS Business Parcel" → GLS). Null when unknown.
 */
export function resolveTrackingCarrierKey(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  const whole = BY_NAME.get(norm(raw))
  if (whole) return whole
  const words = raw.trim().split(/[\s_\-/–]+/)
  if (words.length > 2) {
    const byTwo = BY_NAME.get(norm(words.slice(0, 2).join('')))
    if (byTwo) return byTwo
  }
  const first = words[0] ?? ''
  if (first.length >= 2) {
    const byFirst = BY_NAME.get(norm(first))
    if (byFirst) return byFirst
  }
  return null
}

export interface ChannelCarrier {
  /** The value the channel is sent as its carrier (Amazon CarrierCode, eBay shippingCarrierCode, Shopify company, Etsy carrier_name). */
  name: string
  /** The registry key, or OTHER for a carrier the registry does not list. */
  key: string
  /** True for a carrier the registry does not list (free text). */
  freeText: boolean
  /** The carrier's human name. Amazon: sent as <CarrierName> after <CarrierCode>Other</CarrierCode> (never alone). */
  carrierName: string
}

/**
 * What a channel is sent for a stored `trackingCarrier` (a key or free text). Null when there is nothing to send
 * (empty, or OTHER with no name): the caller keeps its old behaviour.
 *
 *   key        → the channel's name for it
 *   free text  → Amazon <CarrierCode>Other</CarrierCode><CarrierName>text</CarrierName> · eBay "Other" · Shopify the
 *                text (with the tracking URL) · Etsy "other"
 */
export function channelCarrierName(channel: TrackingChannel, stored: string | null | undefined, otherName?: string | null): ChannelCarrier | null {
  const value = typeof stored === 'string' ? stored.trim() : ''
  if (!value) return null
  const known = trackingCarrierByKey(value) ?? trackingCarrierByKey(resolveTrackingCarrierKey(value))
  if (known) {
    const name = channel === 'AMAZON' ? known.amazon : channel === 'EBAY' ? known.ebay : channel === 'SHOPIFY' ? known.shopify : known.etsy
    return { name, key: known.key, freeText: false, carrierName: known.label }
  }
  const text = value.toUpperCase() === OTHER_CARRIER_KEY ? (otherName ?? '').trim() : value
  if (!text) return null
  const name = channel === 'AMAZON' ? 'Other' : channel === 'EBAY' ? 'Other' : channel === 'ETSY' ? 'other' : text
  return { name, key: OTHER_CARRIER_KEY, freeText: true, carrierName: text }
}

/** The public tracking page of a carrier for a tracking number, or null. */
export function trackingUrlFor(stored: string | null | undefined, trackingNumber: string): string | null {
  const c = trackingCarrierByKey(stored) ?? trackingCarrierByKey(resolveTrackingCarrierKey(stored))
  return c?.trackingUrlTemplate ? c.trackingUrlTemplate.replace('{n}', encodeURIComponent(trackingNumber)) : null
}

export function isTrackingChannel(channel: unknown): channel is TrackingChannel {
  return typeof channel === 'string' && (TRACKING_CHANNELS as readonly string[]).includes(channel)
}

export interface TrackingCarrierOption {
  key: string
  label: string
  channelName: string
  trackingUrlTemplate: string | null
}

/**
 * The carriers an operator may pick for a channel's order: every registry carrier with the channel's name, then
 * OTHER (a free-text name; Amazon counts it against the Valid Tracking Rate).
 */
export function trackingCarrierOptions(channel: TrackingChannel): TrackingCarrierOption[] {
  const list = TRACKING_CARRIERS.map((c) => ({
    key: c.key,
    label: c.label,
    channelName: channel === 'AMAZON' ? c.amazon : channel === 'EBAY' ? c.ebay : channel === 'SHOPIFY' ? c.shopify : c.etsy,
    trackingUrlTemplate: c.trackingUrlTemplate,
  }))
  list.push({ key: OTHER_CARRIER_KEY, label: 'Other (type the name)', channelName: channel === 'ETSY' ? 'other' : channel === 'SHOPIFY' ? '(the name typed)' : 'Other', trackingUrlTemplate: null })
  return list
}
