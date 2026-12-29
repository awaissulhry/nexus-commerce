import type { Locale } from './rules'

/**
 * What the one button of a mail says: what the reader does behind it, never only "Open the page". By the mail's template key, or by the paper it is
 * about (`paper.…`, for the mails of a record's thread). Italian writes to a company with "voi"; the measurements go to a person ("lei").
 */
const DOORS: Readonly<Record<string, Readonly<Record<Locale, string>>>> = Object.freeze({
  'paper.quote': { it: "Guardate l'offerta", en: 'See the quote' },
  'paper.purchase_order': { it: "Rispondete all'ordine", en: 'Answer the order' },
  'paper.payment': { it: 'Guardate come pagare', en: 'See how to pay' },
  'paper.shipment_documents': { it: 'Aprite i documenti', en: 'Open the papers' },
  'links.files': { it: 'Aprite i file', en: 'Open the files' },
  'links.files_renewed': { it: 'Aprite i file', en: 'Open the files' },
  'sales.measure_link': { it: 'Inserisca le misure', en: 'Enter your measurements' },
  'sales.claim_link': { it: 'Segnalate il problema', en: 'Report the problem' },
  'purchasing.questionnaire_link': { it: 'Aprite il questionario', en: 'Open the questionnaire' },
  'purchasing.job_link': { it: 'Guardate la lavorazione', en: 'See the job' },
  'shipping.broker_pack_link': { it: 'Aprite i documenti', en: 'Open the papers' },
  'shipping.return_label_link': { it: "Preparate l'etichetta", en: 'Make the label' },
  'shipping.tracking_link': { it: 'Seguite la spedizione', en: 'Track the delivery' },
  'shipping.customer_notice': { it: 'Seguite il pacco', en: 'Track the parcel' },
  'people.payroll_link': { it: 'Scaricate il file', en: 'Download the file' },
})

/** The words of the button; undefined: this mail has none of its own ("Open the page"). */
export const doorWords = (key: string, locale: Locale): string | undefined => DOORS[key]?.[locale]
