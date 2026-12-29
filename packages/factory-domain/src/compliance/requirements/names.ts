/**
 * The Italian names of the requirements that the app itself brings with an English name alone. They are data: a company names its own, in both
 * languages. So one of these speaks only while the row has no Italian name AND still has the English one it came with: a requirement that somebody
 * renamed says what they wrote.
 */
const ITALIAN: Readonly<Record<string, { readonly en: string; readonly it: string }>> = {
  'DOC-LANGUAGE': { en: "The Declaration of Conformity is in the market's languages", it: 'La dichiarazione di conformità è nelle lingue del mercato' },
  'USER-INFO-LANGUAGE': { en: "The user information is in the market's languages", it: 'La nota informativa è nelle lingue del mercato' },
  'LABEL-LANGUAGE': { en: "The label prints in the market's languages from approved phrases", it: 'L’etichetta si stampa nelle lingue del mercato, con frasi approvate' },
  'EU-OPERATOR': { en: 'An economic operator established in the EU is named', it: 'È indicato un operatore economico che sta nell’UE' },
  'CRVI-EVIDENCE': { en: 'Cr VI evidence for the leather lots', it: 'Prova del cromo VI per i lotti di pelle' },
  'TEXTILE-SHARE-IT': { en: 'Textile labelling when the garment is 80 % or more textile', it: 'Etichetta di composizione quando il capo è tessile per l’80 % o più' },
  'CARE-LABEL-IT': { en: 'A care label with the ISO 3758 symbols', it: 'Un’etichetta di manutenzione con i simboli ISO 3758' },
  'MADE-IN-ITALY-IT': { en: 'The "Made in Italy" claim is allowed by where the garment is made', it: 'La scritta «Made in Italy» è permessa dal luogo in cui si fa il capo' },
  'IMPORTER-UK': { en: 'An importer established in the United Kingdom is named', it: 'È indicato un importatore che sta nel Regno Unito' },
  'GPSR-CONTACT': { en: 'The GPSR contact is on the product or its papers', it: 'Il contatto GPSR è sul prodotto o sulle sue carte' },
  'GLOVE-LEVELS': { en: 'The glove certificate gives its EN 13594 levels', it: 'Il certificato del guanto dà i suoi livelli EN 13594' },
  'CLAIM-EVIDENCE': { en: 'Every sustainability claim on a label is approved, with evidence that still holds', it: 'Ogni dichiarazione ambientale su un’etichetta è approvata, con prove ancora valide' },
}

/** The names of a requirement by language, as its row has them, with the Italian one the app knows where it is missing. */
export function requirementNames(row: { readonly code: string; readonly name: string; readonly nameI18n: Readonly<Record<string, string>> }): Record<string, string> {
  const own = Object.hasOwn(ITALIAN, row.code) ? ITALIAN[row.code]! : null
  return own && !row.nameI18n.it?.trim() && row.name === own.en ? { ...row.nameI18n, it: own.it } : { ...row.nameI18n }
}
