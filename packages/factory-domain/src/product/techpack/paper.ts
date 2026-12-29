import { formatDate, formatDateTime } from '../../documents/format'
import type { TechPackBomLine, TechPackPicture, TechPackView } from './contracts'
import { isPartnerAudience, stepNamesOnly, TECH_PACK_SECTIONS, type TechPackAudience, type TechPackLanguage, type TechPackSection } from './rules'
import { withoutMoney } from './view'
import { unitShort, withUnit } from '../units/words'
import { sizeShown } from '../sizes/shown'

/**
 * The tech pack PDF (B-W2b-230; PRD-131 tech pack PDF, PRD-133 per audience, PRD-138 a QR to the current version on every
 * page; design `style.tp.preview` "The PDF with version stamp, date, watermark and a QR file index"), composed here from the
 * audience's view and painted by the API (modules/product/techpack pdf.ts) on A4 with pdfkit: every word in the paper's
 * language, every number as the view says it. Pure and deterministic.
 *
 * A PDF never carries money (the view's costs are left out here whatever the audience): a paper travels. The audience's other
 * rules are already the view's (factory-domain product/techpack view.ts).
 *
 *   header      on EVERY page (owr-s4-7s, round 38 techPdfPages): "TECH PACK" · the name and the code (never on the customer's
 *               copy) · "Revision N (draft)" · "Version N.x" · "For: <reader>"; the QR to the newest version (the factory web's
 *               /tech-pack/<code>) with its code and "Scan for the / newest version" under it
 *   banner      a draft or obsolete revision, in words
 *   sections    the parts asked, numbered in the design's order of eleven, with the design's headings (Italian: the headings
 *               only, round 38 TECH_IT; the words a person typed stay as they are): facts, tables, notes, "Missing: …" lines and
 *               the FRONT / BACK pictures with their pins (red numbered circles) and logos (dark squares with the letter)
 *   footer      printed on, "No price and no cost on any page.", "Page n of m"
 */

export interface PaperColumn {
  readonly label: string
  /** Share of the table's width, per mille. */
  readonly width: number
  readonly align: 'left' | 'right' | 'center'
}

export interface PaperTable {
  readonly title: string | null
  readonly columns: readonly PaperColumn[]
  readonly rows: readonly (readonly string[])[]
  readonly empty: string
}

export interface PaperFact {
  readonly label: string
  readonly value: string
}

export interface PaperPicture {
  readonly fileId: string
  readonly caption: string
  readonly callouts: readonly { readonly n: number; readonly x: string; readonly y: string; readonly text: string }[]
  /** owr-s4-7s: the logos on this picture (FRONT or BACK): the letter at x, y (shares of the width and height, 0 to 1). */
  readonly marks: readonly { readonly letter: string; readonly x: number; readonly y: number }[]
}

export type PaperBlock =
  | { readonly kind: 'facts'; readonly facts: readonly PaperFact[] }
  | { readonly kind: 'table'; readonly table: PaperTable }
  | { readonly kind: 'notes'; readonly title: string | null; readonly notes: readonly string[] }
  | { readonly kind: 'pictures'; readonly pictures: readonly PaperPicture[]; readonly missing: string }

export interface PaperSection {
  readonly section: TechPackSection
  readonly title: string
  readonly blocks: readonly PaperBlock[]
}

export interface TechPackPaper {
  readonly language: TechPackLanguage
  readonly title: string
  /** "SEED-JKT-01 · Touring jacket" */
  readonly styleLine: string
  /** "Revision 2 · released 10 Nov 2026 · version 3" */
  readonly versionLine: string
  /** "Copy for the workshop SC-W1 Workshop Srl" */
  readonly audienceLine: string
  /** What the QR holds (the address) and the code printed under it, with the design's two lines ("Scan for the", "newest version"). */
  readonly qr: string
  readonly code: string
  readonly qrWords: readonly [string, string]
  readonly banner: string | null
  readonly sections: readonly PaperSection[]
  readonly footer: { readonly printed: string; readonly page: string; readonly continued: string; readonly scan: string; readonly promise: string }
  readonly meta: { readonly title: string; readonly subject: string; readonly createdAt: string }
}

export interface PaperMeta {
  readonly version: number
  /** owr-s4-7s: the design's version label "N.x" (pdfs.ts). */
  readonly label: string
  readonly printedAt: Date
  readonly timeZone: string
  /** The QR's address and the printed code (scan.ts techPackAddress, formatTechPackCode). */
  readonly qr: string
  readonly code: string
  /** The party the copy is for (printed on the cover), or null. */
  readonly party: { readonly code: string; readonly name: string } | null
}

// ---- words ---------------------------------------------------------------------------------------------------------------------

const WORDS = {
  it: {
    title: 'SCHEDA TECNICA',
    revision: 'Versione',
    version: 'copia',
    head: { version: 'Copia', draft: 'bozza', for: 'Per', scanTop: 'Scansiona per la', scanBottom: 'versione più recente', promise: 'Nessun prezzo e nessun costo in nessuna pagina.' },
    readers: { INTERNAL: 'Fabbrica', SUBCONTRACTOR: 'Laboratorio', BRAND: 'Cliente' } as Record<TechPackAudience, string>,
    missing: 'Manca',
    logo: { logo: 'Logo', where: 'Dove', size: 'Dimensioni', how: 'Tecnica', colour: 'Riferimento colore', none: 'Nessun logo e nessuna grafica su questo prodotto.', noName: 'Ancora senza nome', noPlace: 'Ancora senza posizione', noSize: 'Ancora senza dimensioni' },
    methods: { PRINT: 'Stampa', PATCH: 'Toppa', EMBROIDERY: 'Ricamo' } as Record<string, string>,
    views: { FRONT: 'Davanti', BACK: 'Dietro', DETAIL: 'Dettaglio' } as Record<string, string>,
    zones: { title: 'Cosa richiede ogni zona', zone: 'Zona', where: 'Dove', needs: 'Cosa richiede' },
    department: 'Reparto',
    gaps: { bom: 'The material list is empty', spec: 'No size is chosen', route: 'The route has no steps', ce: 'No CE class is chosen' },
    status: { DRAFT: 'bozza', RELEASED: 'rilasciata', OBSOLETE: 'obsoleta' } as Record<string, string>,
    audience: { INTERNAL: 'Copia interna', SUBCONTRACTOR: 'Copia per il terzista', BRAND: 'Copia per il marchio' } as Record<TechPackAudience, string>,
    for: 'per',
    // owr-s4-7s: round 38 TECH_IT, the design's eleven headings.
    sections: {
      COVER: 'Copertina',
      SKETCHES: 'Immagini con note',
      ARTWORK: 'Loghi e grafiche',
      BOM: 'Materiali',
      COLOURWAYS: 'Colori',
      SIZE_SPEC: 'Taglie',
      CONSTRUCTION: 'Come si produce',
      PROTECTION: 'Pannelli e protezioni',
      LABELS: 'Etichette e imballaggio',
      COMPLIANCE: 'Conformità',
      REVISION_LOG: 'Modifiche',
    } as Record<TechPackSection, string>,
    // owr-s4-29 (F1): a type with no name of its own is said by its kind, as the tab (factory-web products productType.*).
    kinds: { JACKET: 'Giacca', TROUSERS: 'Pantaloni', SUIT: 'Tuta', GLOVES: 'Guanti', VEST: 'Gilet', OTHER: 'Altro' } as Record<string, string>,
    bomSections: { SHELL: 'Esterno', LINING: 'Fodera', INSULATION: 'Imbottitura e membrane', PROTECTION: 'Protezioni', TRIMS: 'Accessori', THREAD: 'Filati', LABELS: 'Etichette', PACKAGING: 'Imballo', OTHER: 'Altro' } as Record<string, string>,
    f: {
      style: 'Modello',
      name: 'Nome',
      description: 'Descrizione',
      season: 'Stagione',
      productType: 'Tipo di prodotto',
      brand: 'Marchio',
      sizes: 'Taglie',
      baseSize: 'Taglia base',
      revision: 'Versione',
      released: 'Rilasciata il',
      effective: 'In vigore dal',
      scope: 'Rilasciata per',
      completeness: 'Completezza',
      output: 'Produce',
      preparedFor: 'Preparata per',
      customs: 'Dogana (HS · origine)',
      gender: 'Genere',
      note: 'Nota di versione',
    },
    c: {
      seq: 'N.',
      material: 'Materiale',
      placement: 'Posizione',
      qty: 'Q.tà (base)',
      unit: 'U.m.',
      wastage: 'Sfrido %',
      colour: 'Colore',
      kit: 'Nel kit',
      note: 'Nota',
      supplier: 'Fornitore',
      line: 'Riga',
      code: 'Codice',
      main: 'Colore principale',
      details: 'Dettagli',
      point: 'Punto',
      unitShort: 'U.m.',
      operation: 'Operazione',
      centre: 'Reparto',
      machine: 'Macchina e punto',
      checkpoint: 'Controllo',
      minutes: 'Minuti',
      outside: 'Esterna',
      step: 'Passo',
      words: 'Istruzione',
      safety: 'Sicurezza',
      kind: 'Tipo',
      format: 'Formato',
      file: 'File',
      symbol: 'Simbolo',
      text: 'Testo',
      rule: 'Regola',
      quantity: 'Quantità',
      per: 'Per',
      pocket: 'Tasca',
      protector: 'Protezione',
      standard: 'Norma',
      level: 'Livello',
      where: 'Dove',
      certificate: 'Certificato',
      body: 'Organismo notificato',
      validity: 'Validità',
      covers: 'Copre',
      performance: 'Prestazioni',
      test: 'Prova',
      frequency: 'Frequenza',
      due: 'Scadenza',
      result: 'Esito',
      report: 'Rapporto',
      language: 'Lingua',
      state: 'Stato',
      from: 'Dal',
      to: 'Al',
      by: 'Rilasciata da',
      properties: 'Caratteristiche',
      for: 'Per',
    },
    yes: 'sì',
    no: '—',
    every: 'tutte',
    none: 'Niente da mostrare.',
    noPictures: 'Nessuna immagine.',
    pictureMissing: 'Immagine non disponibile nel PDF: aprire la scheda tecnica attuale.',
    noSpec: 'Nessuna tabella misure.',
    noTemplate: 'Nessun modello di etichetta collegato alla versione.',
    composition: 'Composizione',
    care: 'Manutenzione',
    animal: 'Contiene parti non tessili di origine animale.',
    labelLines: 'Etichette e imballo della distinta',
    packaging: 'Regole di confezionamento del marchio',
    placements: 'Protezioni per tasca',
    protectors: 'Protezioni della distinta',
    certificates: 'Certificati di esame UE del tipo',
    tests: 'Prove di controllo della produzione',
    documents: 'Dichiarazione e nota informativa',
    steps: 'Ciclo di lavoro',
    instruction: (number: string, version: number) => `Istruzione ${number}, versione ${version}`,
    pages: 'Pagine con richiami',
    patterns: 'File dei cartamodelli',
    bySize: 'Quantità per taglia',
    colourGrid: 'Colori per variante',
    notUsed: 'non usata',
    customer: 'dal cliente',
    customerSupplied: 'Fornita dal cliente',
    printed: 'Stampata il',
    page: 'Pagina {page} di {pages}',
    continued: 'segue',
    scan: 'Inquadrare il QR per sapere se questa è la versione attuale.',
    draft: (revision: number) => `La versione ${revision} è una bozza: può cambiare prima del rilascio.`,
    obsolete: (revision: number, inForce: number | null) => `La versione ${revision} è obsoleta${inForce === null ? '' : `: è in vigore la versione ${inForce}`}.`,
    everyCell: 'tutte le varianti e le taglie',
    everyColourway: 'tutte le varianti',
    sizesWord: 'taglie',
    specWords: (points: number, sizes: number, base: string, missing: number, status: string) => `${points} punti × ${sizes} taglie, taglia base ${base} · ${missing === 0 ? 'nessun valore mancante' : `${missing} valori mancanti`} · ${status}`,
    specStatus: { DRAFT: 'bozza', APPROVED: 'approvata', ARCHIVED: 'archiviata' } as Record<string, string>,
    notPpe: 'Non è un DPI: non servono certificato, dichiarazione di conformità né nota informativa.',
    notSaid: 'Non è ancora stato detto se protegge chi lo indossa.',
    category: { CATEGORY_I: 'DPI di categoria I', CATEGORY_II: 'DPI di categoria II', CATEGORY_III: 'DPI di categoria III' } as Record<string, string>,
    classWord: 'classe',
    noCertificate: 'Nessun certificato necessario.',
    noSku: 'Nessuno SKU attivo.',
    covered: (covered: number, all: number) => `Coperte dai certificati: ${covered} di ${all} combinazioni variante × taglia attive.`,
    documentKinds: { DECLARATION_OF_CONFORMITY: 'Dichiarazione UE di conformità', USER_INFORMATION: 'Nota informativa' } as Record<string, string>,
    documentStates: { CURRENT: 'attuale', OLDER_REVISION: 'di una versione precedente', MISSING: 'mancante' } as Record<string, string>,
  },
  en: {
    title: 'TECH PACK',
    revision: 'Version',
    version: 'copy',
    head: { version: 'Copy', draft: 'draft', for: 'For', scanTop: 'Scan for the', scanBottom: 'newest version', promise: 'No price and no cost on any page.' },
    readers: { INTERNAL: 'Factory', SUBCONTRACTOR: 'Workshop', BRAND: 'Customer' } as Record<TechPackAudience, string>,
    missing: 'Missing',
    logo: { logo: 'Logo', where: 'Where', size: 'Size', how: 'How', colour: 'Colour reference', none: 'No logo and no artwork on this product yet.', noName: 'No name yet', noPlace: 'No place yet', noSize: 'No size yet' },
    methods: { PRINT: 'Print', PATCH: 'Patch', EMBROIDERY: 'Embroidery' } as Record<string, string>,
    views: { FRONT: 'Front', BACK: 'Back', DETAIL: 'Detail' } as Record<string, string>,
    zones: { title: 'What each zone needs', zone: 'Zone', where: 'Where', needs: 'What it needs' },
    department: 'Department',
    gaps: { bom: 'The material list is empty', spec: 'No size is chosen', route: 'The route has no steps', ce: 'No CE class is chosen' },
    status: { DRAFT: 'draft', RELEASED: 'released', OBSOLETE: 'obsolete' } as Record<string, string>,
    audience: { INTERNAL: 'Internal copy', SUBCONTRACTOR: 'Copy for the workshop', BRAND: 'Copy for the brand' } as Record<TechPackAudience, string>,
    for: 'for',
    // owr-s4-7s: round 38 TECH_PARTS, the design's eleven headings.
    sections: {
      COVER: 'Cover',
      SKETCHES: 'Pictures with pins',
      ARTWORK: 'Logos and artwork',
      BOM: 'Materials',
      COLOURWAYS: 'Colours',
      SIZE_SPEC: 'Sizes',
      CONSTRUCTION: 'How it is made',
      PROTECTION: 'Panels and protection',
      LABELS: 'Labels and packing',
      COMPLIANCE: 'Compliance',
      REVISION_LOG: 'What changed',
    } as Record<TechPackSection, string>,
    kinds: { JACKET: 'Jacket', TROUSERS: 'Trousers', SUIT: 'Race suit', GLOVES: 'Gloves', VEST: 'Vest', OTHER: 'Other' } as Record<string, string>,
    bomSections: { SHELL: 'Shell', LINING: 'Lining', INSULATION: 'Insulation and membranes', PROTECTION: 'Protection', TRIMS: 'Trims', THREAD: 'Thread', LABELS: 'Labels', PACKAGING: 'Packaging', OTHER: 'Other' } as Record<string, string>,
    f: {
      style: 'Style',
      name: 'Name',
      description: 'Description',
      season: 'Season',
      productType: 'Product type',
      brand: 'Brand',
      sizes: 'Sizes',
      baseSize: 'Base size',
      revision: 'Version',
      released: 'Released on',
      effective: 'In force from',
      scope: 'Released for',
      completeness: 'Completeness',
      output: 'Makes',
      preparedFor: 'Prepared for',
      customs: 'Customs (HS · origin)',
      gender: 'Gender',
      note: 'Version note',
    },
    c: {
      seq: 'No.',
      material: 'Material',
      placement: 'Placement',
      qty: 'Qty (base)',
      unit: 'Unit',
      wastage: 'Wastage %',
      colour: 'Colour',
      kit: 'In kit',
      note: 'Note',
      supplier: 'Supplier',
      line: 'Line',
      code: 'Code',
      main: 'Main colour',
      details: 'Details',
      point: 'Point',
      unitShort: 'Unit',
      operation: 'Operation',
      centre: 'Work centre',
      machine: 'Machine and stitch',
      checkpoint: 'Check',
      minutes: 'Minutes',
      outside: 'Outside',
      step: 'Step',
      words: 'Instruction',
      safety: 'Safety',
      kind: 'Kind',
      format: 'Format',
      file: 'File',
      symbol: 'Symbol',
      text: 'Text',
      rule: 'Rule',
      quantity: 'Quantity',
      per: 'Per',
      pocket: 'Pocket',
      protector: 'Protector',
      standard: 'Standard',
      level: 'Level',
      where: 'Where',
      certificate: 'Certificate',
      body: 'Notified body',
      validity: 'Valid',
      covers: 'Covers',
      performance: 'Performance',
      test: 'Test',
      frequency: 'Frequency',
      due: 'Due',
      result: 'Result',
      report: 'Report',
      language: 'Language',
      state: 'State',
      from: 'From',
      to: 'To',
      by: 'Released by',
      properties: 'Properties',
      for: 'For',
    },
    yes: 'yes',
    no: '—',
    every: 'all',
    none: 'Nothing to show.',
    noPictures: 'No pictures.',
    pictureMissing: 'Picture not in the PDF: open the current tech pack.',
    noSpec: 'No measurement spec.',
    noTemplate: 'No label template on the version.',
    composition: 'Composition',
    care: 'Care',
    animal: 'Contains non-textile parts of animal origin.',
    labelLines: "The BOM's labels and packaging",
    packaging: "The brand's packing rules",
    placements: 'Protectors per pocket',
    protectors: "The BOM's protectors",
    certificates: 'EU type-examination certificates',
    tests: 'Production control tests',
    documents: 'Declaration and user information',
    steps: 'Operations',
    instruction: (number: string, version: number) => `Instruction ${number}, version ${version}`,
    pages: 'Pages with callouts',
    patterns: 'Pattern files',
    bySize: 'Quantities by size',
    colourGrid: 'Colours per colourway',
    notUsed: 'not used',
    customer: 'from the customer',
    customerSupplied: 'Supplied by the customer',
    printed: 'Printed on',
    page: 'Page {page} of {pages}',
    continued: 'continued',
    scan: 'Scan the QR to check that this is the current version.',
    draft: (revision: number) => `Version ${revision} is a draft: it can change before it is released.`,
    obsolete: (revision: number, inForce: number | null) => `Version ${revision} is obsolete${inForce === null ? '' : `: version ${inForce} is in force`}.`,
    everyCell: 'every colourway and size',
    everyColourway: 'every colourway',
    sizesWord: 'sizes',
    specWords: (points: number, sizes: number, base: string, missing: number, status: string) => `${points} points × ${sizes} sizes, base size ${base} · ${missing === 0 ? 'nothing missing' : `${missing} values missing`} · ${status}`,
    specStatus: { DRAFT: 'draft', APPROVED: 'approved', ARCHIVED: 'archived' } as Record<string, string>,
    notPpe: 'Not PPE: no certificate, declaration of conformity or user information is needed.',
    notSaid: 'It is not said yet if it protects its rider.',
    category: { CATEGORY_I: 'Category I PPE', CATEGORY_II: 'Category II PPE', CATEGORY_III: 'Category III PPE' } as Record<string, string>,
    classWord: 'class',
    noCertificate: 'No certificate is needed.',
    noSku: 'No SKU is switched on.',
    covered: (covered: number, all: number) => `Covered by certificates: ${covered} of ${all} switched-on colourway × size.`,
    documentKinds: { DECLARATION_OF_CONFORMITY: 'EU Declaration of Conformity', USER_INFORMATION: 'User information' } as Record<string, string>,
    documentStates: { CURRENT: 'current', OLDER_REVISION: 'of an older version', MISSING: 'missing' } as Record<string, string>,
  },
} as const

type Words = (typeof WORDS)['it'] | (typeof WORDS)['en']

const col = (label: string, width: number, align: PaperColumn['align'] = 'left'): PaperColumn => ({ label, width, align })
/** "1 PCS", as the version keeps it, in the paper's words: "1 pcs". */
const outputText = (output: string, language: TechPackLanguage): string => {
  const [quantity = '', uom] = output.split(' ')
  return withUnit(quantity, uom, language)
}
const orDash = (value: string | null | undefined, w: Words): string => (value === null || value === undefined || value === '' ? w.no : value)
const refText = (value: { readonly code: string; readonly name?: string | undefined } | null | undefined, w: Words): string => (value ? (value.name && value.name !== value.code ? `${value.code} · ${value.name}` : value.code) : w.no)

/** What the release takes, in the paper's words. */
function scopeText(view: TechPackView, w: Words): string {
  const { scopeColourways, scopeSizes } = view.revision
  if (scopeColourways.length === 0 && scopeSizes.length === 0) return w.everyCell
  return `${scopeColourways.length === 0 ? w.everyColourway : scopeColourways.join(', ')} · ${w.sizesWord} ${scopeSizes.length === 0 ? w.every : sizeShown(scopeSizes.join(', '))}`
}

/** The PPE classification, in the paper's words. */
function classificationText(classification: { readonly category: string; readonly standard: string | null; readonly ppeClass: string | null }, w: Words): string {
  if (classification.category === 'NOT_SAID') return w.notSaid
  if (classification.category === 'NOT_PPE') return w.notPpe
  return [w.category[classification.category] ?? classification.category, classification.standard, classification.ppeClass ? `${w.classWord} ${classification.ppeClass}` : null].filter((part): part is string => part !== null).join(' · ')
}

/** Widths per mille that add up to 1000 (the last column takes what is left). */
function widths(columns: readonly PaperColumn[]): PaperColumn[] {
  const sum = columns.slice(0, -1).reduce((total, column) => total + column.width, 0)
  return columns.map((column, index) => (index === columns.length - 1 ? { ...column, width: Math.max(60, 1000 - sum) } : column))
}

const table = (title: string | null, columns: readonly PaperColumn[], rows: readonly (readonly string[])[], empty: string): PaperBlock => ({ kind: 'table', table: { title, columns: widths(columns), rows, empty } })

const pictureOf = (picture: TechPackPicture, view?: TechPackView, w?: Words): PaperPicture => ({
  fileId: picture.fileId,
  caption: [picture.view && w ? (w.views[picture.view] ?? null) : null, picture.caption, picture.colourway ? refText(picture.colourway, WORDS.en) : null].filter((part): part is string => part !== null && part !== '').join(' · '),
  callouts: picture.callouts.map((callout) => ({ ...callout })),
  // owr-s4-7s: the logo rows placed on this picture (FRONT or BACK), their letters (round 38: dark squares with the letter).
  marks:
    view && (picture.view === 'FRONT' || picture.view === 'BACK')
      ? (view.artwork ?? []).flatMap((row) => (row.place && row.place.view === picture.view ? [{ letter: row.letter, x: row.place.x / 100, y: row.place.y / 100 }] : []))
      : [],
})

/** The FRONT and BACK pictures first (the design's two pictures with pins), then the others in the gallery's order. */
const designOrder = (pictures: readonly TechPackPicture[]): TechPackPicture[] => {
  const rank = (picture: TechPackPicture) => (picture.view === 'FRONT' ? 0 : picture.view === 'BACK' ? 1 : 2)
  return pictures.map((picture, index) => ({ picture, index })).sort((a, b) => rank(a.picture) - rank(b.picture) || a.index - b.index).map((entry) => entry.picture)
}

/** "Missing: …" lines of a part (round 38: each part says what it lacks). */
const missingNotes = (w: Words, gaps: readonly string[]): PaperBlock[] => (gaps.length === 0 ? [] : [{ kind: 'notes', title: null, notes: gaps.map((gap) => `${w.missing}: ${gap}`) }])

/** "Logos and artwork": the table Logo · Where · Size · How · Colour reference, and the rows' gaps. */
function artworkOf(view: TechPackView, w: Words): PaperBlock[] {
  const rows = view.artwork ?? []
  if (rows.length === 0) return [{ kind: 'notes', title: null, notes: [w.logo.none] }]
  return [
    table(
      null,
      [col(w.logo.logo, 230), col(w.logo.where, 210), col(w.logo.size, 150), col(w.logo.how, 130), col(w.logo.colour, 280)],
      rows.map((row) => [
        `${row.letter} · ${row.name ?? w.logo.noName}`,
        row.place ? row.place.words : w.logo.noPlace,
        row.widthMm !== null && row.heightMm !== null ? `${row.widthMm} × ${row.heightMm} mm` : w.logo.noSize,
        w.methods[row.method] ?? row.method,
        row.colourRef ?? w.no,
      ]),
      w.none,
    ),
    ...missingNotes(w, rows.flatMap((row) => row.gaps)),
  ]
}

/** A proposal (round 38 TECH_ZONES; research R2: no public page for a leather suit was found): what each zone needs. */
const ZONES: Readonly<Partial<Record<string, readonly (readonly [string, string, string])[]>>> = Object.freeze({
  SUIT: [
    ['Zone 1', 'Shoulders, elbows, hips, knees', 'The strongest material. A protector pocket. Safety seams.'],
    ['Zone 2', 'Arms, back, seat, outer legs', 'Leather of full thickness. Safety seams.'],
    ['Zone 3', 'Chest, belly, inner arms, inner legs', 'Stretch panels and perforation can go here.'],
  ],
  JACKET: [
    ['Zone 1', 'Shoulders, elbows', 'The strongest material. A protector pocket. Safety seams.'],
    ['Zone 2', 'Arms, back', 'Leather of full thickness. Safety seams.'],
    ['Zone 3', 'Chest, belly, inner arms', 'Stretch panels and perforation can go here.'],
  ],
})
export const ZONES_PROPOSAL = 'A proposal: there is no known standard page for a leather suit.'

// ---- sections --------------------------------------------------------------------------------------------------------------------

/** owr-s4-29 (F1): the type's own name, else its kind in the paper's words (factory-domain sheet/paper typeWordOf, the tab's rule). */
function typeWordOf(style: Pick<TechPackView['style'], 'productType' | 'productTypeName'>, w: Words): string {
  return style.productTypeName?.trim() || w.kinds[style.productType] || style.productType
}

function coverOf(view: TechPackView, meta: PaperMeta, w: Words, language: TechPackLanguage): PaperBlock[] {
  const { style, revision } = view
  const facts: PaperFact[] = [
    // owr-s4-7s: the factory's code never on the customer's copy.
    ...(style.code !== undefined ? [{ label: w.f.style, value: style.code }] : []),
    // owr-s4-29 (F1; the tab's cover, owr-s4-14c TP-1 d / owr-s4-15b C4; prototype techpack.js:80 `['Name', p.name]`): the product's own
    // name (never the copy's text name of a language), and the type word of every place — the type's name, else its kind in words.
    { label: w.f.name, value: style.productName },
    { label: w.f.season, value: orDash(style.season, w) },
    { label: w.f.productType, value: typeWordOf(style, w) },
    { label: w.f.brand, value: refText(style.brand, w) },
    { label: w.f.sizes, value: style.sizes.map((size) => sizeShown(size.label, language)).join(', ') || w.no },
    { label: w.f.baseSize, value: orDash(sizeShown(style.baseSize, language), w) },
    { label: w.f.revision, value: `${revision.revision} · ${w.status[revision.status] ?? revision.status}` },
    { label: w.f.released, value: revision.releasedAt ? formatDateTime(new Date(revision.releasedAt), meta.timeZone, language) : w.no },
    { label: w.f.effective, value: revision.effectiveFrom ? formatDate(revision.effectiveFrom, language) : w.no },
    { label: w.f.scope, value: scopeText(view, w) },
    { label: w.f.output, value: outputText(revision.output, language) },
    { label: w.f.gender, value: orDash(style.gender, w) },
    { label: w.f.customs, value: [style.hsCode, style.originCountry].filter((part): part is string => part !== null).join(' · ') || w.no },
  ]
  if (revision.completenessPct !== null && !isPartnerAudience(view.audience)) facts.push({ label: w.f.completeness, value: `${revision.completenessPct} %` })
  if (meta.party) facts.push({ label: w.f.preparedFor, value: refText(meta.party, w) })
  const notes = [style.shortDescription, style.longDescription, revision.changeNote ? `${w.f.note}: ${revision.changeNote}` : null].filter((note): note is string => note !== null && note !== undefined && note !== '')
  return [{ kind: 'facts', facts }, ...(notes.length > 0 ? [{ kind: 'notes' as const, title: w.f.description, notes }] : [])]
}

function lineRow(line: TechPackBomLine, view: TechPackView, w: Words, language: TechPackLanguage): string[] {
  const colour = line.colourDependent ? line.colours.map((entry) => `${entry.colourway}: ${entry.colour ? refText(entry.colour, w) : w.notUsed}`).join('; ') : refText(line.colour, w)
  const extras = [
    line.option,
    line.colourwayOnly ? `${w.c.for} ${line.colourwayOnly.code}` : null,
    line.subAssembly ? `${line.subAssembly.styleCode} r${line.subAssembly.revision}` : null,
    line.customerSupplied ? w.customerSupplied + (line.customerParty ? ` (${line.customerParty.code})` : '') : null,
    line.note ?? null,
  ].filter((part): part is string => part !== null && part !== undefined && part !== '')
  const cells = [
    `${'  '.repeat(line.depth)}${line.seq}`,
    refText(line.material, w),
    orDash(line.placement, w),
    line.qty,
    unitShort(line.uom, language, line.qty),
    line.wastagePct,
    colour,
  ]
  if (view.audience !== 'BRAND') cells.push(line.kit ? w.yes : w.no)
  cells.push(extras.join(' · ') || w.no)
  if (!isPartnerAudience(view.audience)) cells.push(refText(line.supplierParty ?? null, w))
  return cells
}

function lineColumns(view: TechPackView, w: Words): PaperColumn[] {
  return [
    col(w.c.seq, 55),
    col(w.c.material, 200),
    col(w.c.placement, 110),
    col(w.c.qty, 70, 'right'),
    col(w.c.unit, 50),
    col(w.c.wastage, 60, 'right'),
    col(w.c.colour, 130),
    ...(view.audience !== 'BRAND' ? [col(w.c.kit, 50, 'center')] : []),
    col(w.c.note, 150),
    ...(isPartnerAudience(view.audience) ? [] : [col(w.c.supplier, 125)]),
  ]
}

function bomOf(view: TechPackView, w: Words, language: TechPackLanguage): PaperBlock[] {
  if (!view.bom) return []
  const blocks: PaperBlock[] = view.bom.sections.map((section) => table(w.bomSections[section.section] ?? section.section, lineColumns(view, w), section.lines.map((line) => lineRow(line, view, w, language)), w.none))
  if (view.bom.sections.length === 0) blocks.push({ kind: 'notes', title: null, notes: [w.none] }, ...missingNotes(w, [w.gaps.bom]))
  const sized = view.bom.sections.flatMap((section) => section.lines).filter((line) => line.sizeDependent)
  if (sized.length > 0) {
    const sizes = view.style.sizes
    const share = Math.floor(720 / Math.max(1, sizes.length))
    blocks.push(
      table(
        w.bySize,
        [col(w.c.line, 280), ...sizes.map((size) => col(sizeShown(size.label, language), share, 'right'))],
        sized.map((line) => [`${line.seq} ${line.material.code} (${unitShort(line.uom, language)})`, ...sizes.map((size) => line.bySize.find((entry) => entry.size === size.code)?.qty ?? w.no)]),
        w.none,
      ),
    )
  }
  return blocks
}

function colourwaysOf(view: TechPackView, w: Words): PaperBlock[] {
  const colourways = view.colourways ?? []
  const blocks: PaperBlock[] = [
    table(
      null,
      [col(w.c.code, 120), col(w.f.name, 220), col(w.c.main, 280), col(w.c.details, 380)],
      colourways.map((colourway) => [
        colourway.code,
        colourway.name,
        colourway.colour ? [refText(colourway.colour, w), colourway.colour.system && colourway.colour.reference ? `${colourway.colour.system} ${colourway.colour.reference}` : null].filter((part): part is string => part !== null).join(' · ') : w.no,
        orDash(colourway.description, w),
      ]),
      w.none,
    ),
  ]
  const lines = [...new Map(colourways.flatMap((colourway) => colourway.colours.map((entry) => [entry.seq, entry.material] as const))).entries()].sort((a, b) => a[0] - b[0])
  if (lines.length > 0 && colourways.length > 0) {
    const share = Math.floor(700 / colourways.length)
    blocks.push(
      table(
        w.colourGrid,
        [col(w.c.line, 300), ...colourways.map((colourway) => col(colourway.code, share))],
        lines.map(([seq, material]) => [
          `${seq} ${refText(material, w)}`,
          ...colourways.map((colourway) => {
            const cell = colourway.colours.find((entry) => entry.seq === seq)
            return !cell || !cell.used ? w.notUsed : refText(cell.colour, w)
          }),
        ]),
        w.none,
      ),
    )
  }
  return blocks
}

function sizeSpecOf(view: TechPackView, w: Words, language: TechPackLanguage): PaperBlock[] {
  const spec = view.sizeSpec
  if (!spec) return [{ kind: 'notes', title: null, notes: [w.noSpec] }, ...missingNotes(w, [w.gaps.spec])]
  const share = Math.floor(640 / Math.max(1, spec.sizes.length))
  return [
    { kind: 'notes', title: null, notes: [w.specWords(spec.points.length, spec.sizes.length, sizeShown(spec.baseSize, language), spec.missing, w.specStatus[spec.status] ?? spec.status)] },
    table(
      null,
      [col(w.c.point, 140), col(w.f.name, 160), col(w.c.unitShort, 60), ...spec.sizes.map((size) => col(sizeShown(size, language), share, 'right'))],
      spec.points.map((point) => [point.code, point.name, point.unit, ...point.values.map((value) => (value ? value.words.replace(/\s*(cm|mm)$/i, '') : w.no))]),
      w.noSpec,
    ),
  ]
}

function constructionOf(view: TechPackView, w: Words, language: TechPackLanguage): PaperBlock[] {
  const construction = view.construction
  if (!construction) return []
  const gaps = missingNotes(w, construction.steps.length < 2 ? [w.gaps.route] : [])
  // owr-s4-7s: the customer reads of the route only the names of the steps, with their department.
  if (stepNamesOnly(view.audience)) return [table(w.steps, [col(w.c.step, 120), col(w.f.name, 480), col(w.department, 400)], construction.steps.map((step, index) => [String(index + 1), step.name, orDash(step.department, w)]), w.none), ...gaps]
  const internal = !isPartnerAudience(view.audience)
  const blocks: PaperBlock[] = [
    table(
      w.steps,
      [
        col(w.c.seq, 50),
        col(w.c.operation, 190),
        col(w.department, 120),
        col(w.c.machine, 290),
        col(w.c.checkpoint, 150),
        ...(internal ? [col(w.c.minutes, 70, 'right')] : []),
        col(w.c.outside, 130),
      ],
      construction.steps.map((step) => [
        String(step.seq),
        [`${step.code ?? ''} · ${step.name}`, step.forCells ?? null].filter((part): part is string => part !== null).join('\n'),
        orDash(step.department ?? step.workCentre ?? null, w),
        (step.settings ?? []).map((setting) => setting.line).join('\n') || w.no,
        orDash(step.checkpoint ?? null, w),
        ...(internal ? [step.standardMinutes ?? w.no] : []),
        step.subcontracted ? (internal && step.workshopParty ? refText(step.workshopParty, w) : w.yes) : w.no,
      ]),
      w.none,
    ),
    ...gaps,
  ]
  for (const step of construction.steps) {
    if (step.instruction) {
      blocks.push(
        table(
          `${step.seq} ${step.code ?? ''} · ${w.instruction(step.instruction.number, step.instruction.version)}`,
          [col(w.c.step, 140), col(w.c.words, 560), col(w.c.safety, 300)],
          step.instruction.steps.map((entry) => [`${entry.code}${entry.critical ? ' !' : ''}`, entry.words, orDash(entry.safety, w)]),
          w.none,
        ),
      )
    } else if (step.instructions) {
      blocks.push({ kind: 'notes', title: `${step.seq} ${step.code ?? ''}`, notes: [step.instructions] })
    }
  }
  if (construction.pages.length > 0) blocks.push({ kind: 'notes', title: w.pages, notes: [] }, { kind: 'pictures', pictures: construction.pages.map((picture) => pictureOf(picture)), missing: w.pictureMissing })
  if (construction.patterns.length > 0) {
    blocks.push(
      table(
        w.patterns,
        [col(w.c.kind, 140), col(w.c.format, 140), col(w.f.sizes, 200), col(w.c.file, 260), col(w.c.note, 260)],
        construction.patterns.map((entry) => [entry.kind, orDash(entry.format, w), entry.sizes.length === 0 ? w.every : sizeShown(entry.sizes.join(', '), language), entry.fileName, orDash(entry.note, w)]),
        w.none,
      ),
    )
  }
  return blocks
}

function labelsOf(view: TechPackView, w: Words, language: TechPackLanguage): PaperBlock[] {
  const labels = view.labels
  if (!labels) return []
  const blocks: PaperBlock[] = []
  const template = labels.template
  if (template) {
    blocks.push({
      kind: 'facts',
      facts: [
        { label: w.c.code, value: `${template.code} r${template.revision} · ${template.name}` },
        { label: w.c.kind, value: template.kind },
        { label: w.c.state, value: template.status },
        { label: w.c.language, value: template.languages.join(', ') || w.no },
        { label: w.f.brand, value: template.maker },
        { label: w.c.format, value: template.size },
      ],
    })
    const composition = template.composition.map((part) => `${part.part}: ${part.fibres.map((fibre) => `${fibre.percent}% ${fibre.fibre}`).join(', ')}`)
    if (template.animalOriginPhrase) composition.push(w.animal)
    if (composition.length > 0) blocks.push({ kind: 'notes', title: w.composition, notes: composition })
    if (template.care.length > 0) blocks.push(table(w.care, [col(w.c.symbol, 300), col(w.c.text, 700)], template.care.map((entry) => [entry.symbol, entry.text]), w.none))
  } else {
    blocks.push({ kind: 'notes', title: null, notes: [w.noTemplate] })
  }
  blocks.push(table(w.labelLines, lineColumns(view, w), labels.lines.map((line) => lineRow(line, view, w, language)), w.none))
  if (labels.branding) {
    blocks.push(
      table(
        `${w.packaging}: ${labels.branding.code} · ${labels.branding.name}`,
        [col(w.c.rule, 160), col(w.c.text, 460), col(w.c.material, 200), col(w.c.quantity, 90, 'right'), col(w.c.per, 90)],
        labels.branding.rules.map((rule) => [rule.key, rule.text, refText(rule.material, w), orDash(rule.quantity, w), orDash(rule.per, w)]),
        w.none,
      ),
    )
  }
  return blocks
}

function protectionOf(view: TechPackView, w: Words, language: TechPackLanguage): PaperBlock[] {
  const protection = view.protection
  if (!protection) return []
  const day = (value: string | null) => (value ? formatDate(value, language) : w.no)
  // owr-s4-7s (round 38 TECH_ZONES): a suit and a jacket say what each zone needs — a proposal, said so.
  const zones = ZONES[view.style.productType]
  const ppe = !['NOT_PPE', 'NOT_SAID'].includes(protection.classification.category)
  const extra: PaperBlock[] = [
    ...(zones ? [table(w.zones.title, [col(w.zones.zone, 140), col(w.zones.where, 400), col(w.zones.needs, 460)], zones.map((row) => [...row]), w.none), { kind: 'notes' as const, title: null, notes: [ZONES_PROPOSAL] }] : []),
    ...missingNotes(w, ppe && protection.classification.ppeClass === null ? [w.gaps.ce] : []),
  ]
  return [
    ...extra,
    {
      kind: 'notes',
      title: null,
      notes: [
        classificationText(protection.classification, w),
        !protection.coverage.required ? w.noCertificate : protection.coverage.covered + protection.coverage.notCovered === 0 ? w.noSku : w.covered(protection.coverage.covered, protection.coverage.covered + protection.coverage.notCovered),
      ],
    },
    table(
      w.placements,
      [col(w.c.pocket, 120), col(w.c.protector, 260), col(w.c.standard, 160), col(w.c.level, 70, 'center'), col(w.f.sizes, 150), col(w.c.where, 240)],
      protection.placements.map((entry) => [entry.pocket, refText(entry.protector, w), entry.standard, entry.level, entry.sizes.length === 0 ? w.every : sizeShown(entry.sizes.join(', '), language), orDash(entry.positionNote, w)]),
      w.none,
    ),
    table(
      w.protectors,
      [col(w.c.seq, 60), col(w.c.material, 280), col(w.c.placement, 180), col(w.c.qty, 80, 'right'), col(w.c.properties, 400)],
      protection.protectors.map((line) => [
        String(line.seq),
        refText(line.material, w),
        orDash(line.placement, w),
        withUnit(line.qty, line.uom, language),
        line.properties ? Object.entries(line.properties).map(([key, value]) => `${key}: ${String(value)}`).join(' · ') : w.no,
      ]),
      w.none,
    ),
    table(
      w.certificates,
      [col(w.c.certificate, 170), col(w.c.standard, 150), col(w.c.body, 190), col(w.c.validity, 170), col(w.c.covers, 170), col(w.c.performance, 150)],
      protection.certificates.map((entry) => [
        `${entry.number}${entry.ppeClass ? ` · ${entry.ppeClass}` : ''}`,
        entry.standard,
        `${entry.notifiedBody} (${entry.notifiedBodyNumber})`,
        `${day(entry.validFrom)} – ${day(entry.validTo)} · ${entry.status}`,
        `${entry.colourways.length === 0 ? w.every : entry.colourways.join(', ')} / ${entry.sizes.length === 0 ? w.every : sizeShown(entry.sizes.join(', '), language)}`,
        Object.entries(entry.performanceLevels).map(([key, value]) => `${key} ${value}`).join(', ') || w.no,
      ]),
      w.none,
    ),
    table(
      w.tests,
      [col(w.c.test, 220), col(w.c.standard, 140), col(w.c.frequency, 120), col(w.c.due, 110), col(w.c.result, 130), col(w.c.report, 280)],
      protection.tests.map((entry) => [
        [entry.test, entry.name].filter((part): part is string => part !== null).join(' · '),
        orDash(entry.standardClause, w),
        entry.frequency,
        day(entry.dueOn),
        entry.result ? `${entry.result}${entry.testedOn ? ` · ${day(entry.testedOn)}` : ''}` : w.no,
        [entry.reportNumber, entry.resultNote].filter((part): part is string => part !== null && part !== '').join(' · ') || w.no,
      ]),
      w.none,
    ),
  ]
}

function complianceOf(view: TechPackView, w: Words): PaperBlock[] {
  const compliance = view.compliance
  if (!compliance) return []
  // The office's open blockers stay on screen (the live tech pack): the paper says what the garment is and its documents.
  return [
    { kind: 'notes', title: null, notes: [classificationText(compliance.classification, w), `${w.f.scope}: ${scopeText(view, w)}`] },
    table(
      w.documents,
      [col(w.c.kind, 420), col(w.c.language, 200), col(w.c.state, 380)],
      compliance.documents.map((entry) => [w.documentKinds[entry.kind] ?? entry.kind, entry.language, w.documentStates[entry.state] ?? entry.state]),
      w.none,
    ),
  ]
}

function revisionLogOf(view: TechPackView, meta: PaperMeta, w: Words, language: TechPackLanguage): PaperBlock[] {
  const log = view.revisionLog ?? []
  const internal = !isPartnerAudience(view.audience)
  const brand = view.audience === 'BRAND'
  return [
    table(
      null,
      [col(w.c.seq, 80), col(w.c.state, 120), col(w.f.released, 200), col(w.c.from, 120), col(w.c.to, 120), ...(brand ? [] : [col(w.c.note, internal ? 210 : 360)]), ...(internal ? [col(w.c.by, 150)] : [])],
      log.map((entry) => [
        String(entry.revision),
        w.status[entry.status] ?? entry.status,
        entry.releasedAt ? formatDateTime(new Date(entry.releasedAt), meta.timeZone, language) : w.no,
        entry.effectiveFrom ? formatDate(entry.effectiveFrom, language) : w.no,
        entry.effectiveTo ? formatDate(entry.effectiveTo, language) : w.no,
        ...(brand ? [] : [orDash(entry.changeNote ?? null, w)]),
        ...(internal ? [orDash(entry.releasedBy ?? null, w)] : []),
      ]),
      w.none,
    ),
  ]
}

/** The paper of one PDF version: the audience's view (its rules already applied), its words, the QR on every page. */
export function techPackPaper(source: TechPackView, meta: PaperMeta): TechPackPaper {
  // A paper travels: no money in it, whatever the audience.
  const view = withoutMoney(source)
  const language = view.language
  const w: Words = WORDS[language]
  const status = w.status[view.revision.status] ?? view.revision.status
  const sections: PaperSection[] = []
  // owr-s4-7s: each part keeps its number of the design's eleven ("3 · Logos and artwork"), whichever parts are ticked.
  const add = (section: TechPackSection, blocks: PaperBlock[]) => sections.push({ section, title: `${TECH_PACK_SECTIONS.indexOf(section) + 1} · ${w.sections[section]}`, blocks })
  const included = new Set(view.sections.filter((entry) => entry.included).map((entry) => entry.section))
  const shown = (section: TechPackSection): boolean => included.has(section)
  if (shown('COVER')) add('COVER', coverOf(view, meta, w, language))
  if (shown('SKETCHES')) add('SKETCHES', view.sketches && view.sketches.length > 0 ? [{ kind: 'pictures', pictures: designOrder(view.sketches).map((picture) => pictureOf(picture, view, w)), missing: w.pictureMissing }] : [{ kind: 'notes', title: null, notes: [w.noPictures] }])
  if (shown('ARTWORK')) add('ARTWORK', artworkOf(view, w))
  if (shown('BOM')) add('BOM', bomOf(view, w, language))
  if (shown('COLOURWAYS')) add('COLOURWAYS', colourwaysOf(view, w))
  if (shown('SIZE_SPEC')) add('SIZE_SPEC', sizeSpecOf(view, w, language))
  if (shown('CONSTRUCTION')) add('CONSTRUCTION', constructionOf(view, w, language))
  if (shown('PROTECTION')) add('PROTECTION', protectionOf(view, w, language))
  if (shown('LABELS')) add('LABELS', labelsOf(view, w, language))
  if (shown('COMPLIANCE')) add('COMPLIANCE', complianceOf(view, w))
  if (shown('REVISION_LOG')) add('REVISION_LOG', revisionLogOf(view, meta, w, language))

  // owr-s4-7s (round 38): "Revision N (draft)" · "Version N.x" · "For: <reader>"; the name, then the code (never the customer's).
  const versionLine = `${w.revision} ${view.revision.revision}${view.revision.status === 'DRAFT' ? ` (${w.head.draft})` : view.revision.status === 'OBSOLETE' ? ` (${status})` : ''} · ${w.head.version} ${meta.label}`
  const audienceLine = `${w.head.for}: ${w.readers[view.audience]}${meta.party ? ` · ${refText(meta.party, w)}` : ''}`
  // owr-s4-29 (F1): ONE name for the product on every page, the cover's (its own name, as the tab).
  const named = view.style.code !== undefined ? `${view.style.productName} · ${view.style.code}` : view.style.productName
  const title = `${w.title} ${view.style.code ?? view.style.productName} ${meta.label}`
  return {
    language,
    title: w.title,
    styleLine: named,
    versionLine,
    audienceLine,
    qr: meta.qr,
    code: meta.code,
    qrWords: [w.head.scanTop, w.head.scanBottom],
    banner: view.revision.status === 'DRAFT' ? w.draft(view.revision.revision) : view.revision.status === 'OBSOLETE' ? w.obsolete(view.revision.revision, view.inForce?.revision ?? null) : null,
    sections,
    footer: { printed: `${w.printed} ${formatDateTime(meta.printedAt, meta.timeZone, language)}`, page: w.page, continued: w.continued, scan: `${w.head.scanTop} ${w.head.scanBottom}`, promise: w.head.promise },
    meta: { title, subject: named, createdAt: meta.printedAt.toISOString() },
  }
}
