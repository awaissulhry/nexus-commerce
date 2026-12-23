import type { Words } from '../../sales/portal-ordering/rules'

/**
 * The stops of a print in plain words and in both languages, for the windows that show the server's own words ("Do it anyway?" of "Make one
 * first" and of "Make the rest"). A stop that is not here, or that brings its own (`said`), keeps what it says. Pure.
 */
export interface StopNames {
  /** The materials that are short, by name ("Cowhide 1.2 mm, Black"). */
  readonly materials?: readonly string[] | undefined
  /** The product, by name. */
  readonly product?: string | undefined
}

const PLAIN: Readonly<Record<string, Words>> = Object.freeze({
  REVISION: { en: 'No version of the product is in use yet.', it: 'Nessuna versione del prodotto è ancora in uso.' },
  LABEL_TEMPLATE: { en: 'The label of the garment is missing or not in use.', it: 'L’etichetta del capo manca o non è in uso.' },
  LABEL_NUMBER: { en: 'Each garment carries its own number, and the label shows it. The product has no label yet.', it: 'Ogni capo porta il suo numero, e l’etichetta lo mostra. Il prodotto non ha ancora un’etichetta.' },
  WORK_CENTRES: { en: 'This factory has no work place for a step of the product.', it: 'Questa fabbrica non ha un posto di lavoro per una fase del prodotto.' },
  BOM: { en: 'The list of materials does not name every size or colour.', it: 'La distinta non nomina tutte le taglie o tutti i colori.' },
  BATCH_NUMBER: { en: 'There are no numbers for batches yet: an administrator makes them.', it: 'Non ci sono ancora numeri per i lotti: li crea un amministratore.' },
  CERTIFICATE: { en: 'No valid certificate covers it. Without the certificate the law does not let the work start.', it: 'Nessun certificato valido lo copre. Senza certificato la legge non fa partire il lavoro.' },
  COMPLIANCE_GATE: { en: 'A paper that the law asks is missing. Without it the work does not start.', it: 'Manca un documento che la legge chiede. Senza, il lavoro non parte.' },
  CREDIT_HOLD: { en: 'The customer’s credit is on hold: the work starts when the finance office lets it go on.', it: 'Il credito del cliente è bloccato: il lavoro parte quando l’amministrazione lo lascia passare.' },
  HOLDS: { en: 'It is on hold: Quality lets it go first.', it: 'È in sospeso: prima la Qualità lo libera.' },
  MATERIAL: { en: 'Some material is not here yet.', it: 'Del materiale non è ancora qui.' },
  CREDIT_WARN: { en: 'Somebody should look at the customer’s credit.', it: 'Qualcuno dovrebbe guardare il credito del cliente.' },
  BOM_GAP: { en: 'The list of materials does not name every size or colour.', it: 'La distinta non nomina tutte le taglie o tutti i colori.' },
  SIZE_RANGE: { en: 'A size is not one of the product’s sizes.', it: 'Una taglia non è tra quelle del prodotto.' },
  RELEASE_SCOPE: { en: 'Somebody kept a size or a colour back when the product went into use.', it: 'Qualcuno ha tenuto indietro una taglia o un colore quando il prodotto è andato in uso.' },
  MEASUREMENTS: { en: 'A made-to-measure piece has no checked measurements yet.', it: 'Un capo su misura non ha ancora le misure controllate.' },
  NO_LABEL: { en: 'The product has no label for the garment yet.', it: 'Il prodotto non ha ancora un’etichetta per il capo.' },
  REVISION_DRAFT: { en: 'The product is still a draft. The print puts it into use as it is.', it: 'Il prodotto è ancora una bozza. La stampa lo mette in uso così com’è.' },
  LABEL_RETIRED: { en: 'The label of the garment is not in use any more.', it: 'L’etichetta del capo non si usa più.' },
  NO_WORK_CENTRE: { en: 'This factory has no work place for a step of the product.', it: 'Questa fabbrica non ha un posto di lavoro per una fase del prodotto.' },
})

/** What a stop says; null: only its own (English) words. */
export function stopSaid(stop: { readonly code: string; readonly said?: Words | undefined }, names: StopNames = {}): Words | null {
  if (stop.said) return stop.said
  if (stop.code === 'MATERIAL' && names.materials && names.materials.length > 0) {
    const list = names.materials.join(', ')
    return { en: `Not here yet, or too little of it: ${list}.`, it: `Non è ancora qui, o è troppo poco: ${list}.` }
  }
  if (stop.code === 'NO_LABEL' && names.product) return { en: `${names.product} has no label for the garment yet.`, it: `${names.product} non ha ancora un’etichetta per il capo.` }
  return PLAIN[stop.code] ?? null
}
