import { z } from 'zod'
import { id, input, instant, output } from '../../core/contracts'
import { ARTWORK_METHODS, ARTWORK_VIEWS } from './artwork'
import { LEFT_OUT_KINDS, TECH_PACK_AUDIENCES, TECH_PACK_LANGUAGES, TECH_PACK_SECTIONS } from './rules'
import { SCAN_STATES } from './scan'

/**
 * The tech pack's contracts (B-W2b-230; PRD-130, PRD-131, PRD-133, PRD-134, PRD-136, PRD-138, PRD-147; design products.styles
 * `style.techpack`): what apps/factory-api's modules/product/techpack accepts and answers.
 *
 * The view is the same for every audience; what an audience never gets is ABSENT (optional keys left out by the server,
 * factory-domain product/techpack/view.ts), never blanked. owr-s4-7s: NO money for any reader, on the tab and in a PDF (round 38
 * TECH_CUT). Quantities and measures are decimal strings. The design's language is English first: `language` defaults to `en`.
 */

const audience = z.enum(TECH_PACK_AUDIENCES)
const language = z.enum(TECH_PACK_LANGUAGES)
const section = z.enum(TECH_PACK_SECTIONS)

/** Comma-separated sections in a query string ("BOM,SIZE_SPEC"); left out: every section the caller may see. */
const sectionList = z
  .string()
  .max(400)
  .transform((value) => value.split(',').map((entry) => entry.trim().toUpperCase()).filter((entry) => entry !== ''))
  .pipe(z.array(section).max(TECH_PACK_SECTIONS.length))

/** The live tech pack (GET): which audience's copy to preview, its language, its sections, and the company of a tenant-wide style. */
export const techPackQuery = input({
  audience: audience.default('INTERNAL'),
  language: language.default('en'),
  sections: sectionList.optional(),
  companyId: id().optional(),
})
export type TechPackQuery = z.output<typeof techPackQuery>

/**
 * Make tech pack PDF (design "Make the tech pack PDF…"; PRD-131, PRD-133): a new version of the revision's TECH_PACK document for
 * one reader and language (or the same version again when nothing it says changed). Left out: the reader's default parts
 * (rules.ts READER_SECTIONS). A partner copy may name its party (printed on the cover); owr-s4-7s: a private-label style's
 * Customer copy names its brand by itself (the design has no party pick). A tenant-wide style's copy is kept by a company:
 * `companyId` (default the screen's company).
 */
export const makePdfBody = input({
  audience,
  language: language.default('en'),
  sections: z.array(section).max(TECH_PACK_SECTIONS.length).optional(),
  partyId: id().optional(),
  companyId: id().optional(),
})
export type MakePdfBody = z.output<typeof makePdfBody>

/** The QR's code (PRD-138), typed or scanned: the 10 symbols, with or without hyphens, or the whole printed address. */
export const scanParams = input({ code: z.string().trim().min(1).max(200) })

// ---- the view -------------------------------------------------------------------------------------------------------------

const ref = output({ code: z.string(), name: z.string() })

/** A pin in place (a pin taken out is not a part of any copy: the pictures route keeps it, `out: true`). */
const callout = output({ n: z.number().int(), x: z.string(), y: z.string(), text: z.string() })
const picture = output({
  id: id(),
  kind: z.enum(['SKETCH', 'PHOTO', 'PAGE']),
  /** owr-s4-7s (BASE StyleImage.view): FRONT and BACK carry the pins of the design's two pictures; DETAIL, null: other pictures. */
  view: z.enum(['FRONT', 'BACK', 'DETAIL']).nullable(),
  /** True when it shows this revision only (else the style's, whatever the revision). */
  ofRevision: z.boolean(),
  colourway: ref.nullable(),
  caption: z.string().nullable(),
  isMain: z.boolean(),
  fileId: id(),
  callouts: z.array(callout),
})
const pattern = output({ id: id(), kind: z.enum(['PATTERN', 'MARKER', 'CAD', 'OTHER']), format: z.string().nullable(), sizes: z.array(z.string()), note: z.string().nullable(), fileId: id(), fileName: z.string() })

const bySize = output({ size: z.string(), qty: z.string().nullable(), gross: z.string().nullable() })
const alternateRef = output({ priority: z.number().int(), material: ref, allowedWhen: z.string() })
const bomLine = output({
  id: id(),
  seq: z.number().int(),
  depth: z.number().int(),
  section: z.string(),
  material: output({ code: z.string(), name: z.string(), kind: z.string(), approval: z.string().optional() }),
  placement: z.string().nullable(),
  qty: z.string(),
  uom: z.string(),
  wastagePct: z.string(),
  sizeDependent: z.boolean(),
  colourDependent: z.boolean(),
  bySize: z.array(bySize),
  colour: ref.nullable(),
  colourwayOnly: ref.nullable(),
  colours: z.array(output({ colourway: z.string(), colour: ref.nullable() })),
  option: z.string().nullable(),
  routingStep: output({ seq: z.number().int(), code: z.string() }).nullable(),
  subAssembly: output({ styleCode: z.string(), revision: z.number().int() }).nullable(),
  /** Sent by the customer (no cost, no purchase); the party only for the office. */
  customerSupplied: z.boolean(),
  customerParty: ref.nullable().optional(),
  /** Comes with the workshop's kit (the office and the subcontractor copy). */
  kit: z.boolean().optional(),
  properties: z.record(z.string(), z.union([z.string(), z.boolean()])).nullable(),
  note: z.string().nullable().optional(),
  supplierParty: ref.nullable().optional(),
  alternateMaterials: z.array(alternateRef).optional(),
  /**
   * owr-buildc-ce (the lead's point 4, decision 1 A): a certificate covers the material as a part — the BOM line view's `certifiedPart`,
   * the ONE rule of "Parts of the certificate". Every reader of the copy gets it: a yes / no only, never the certificate.
   */
  certifiedPart: z.boolean(),
})
const bomSection = output({ section: z.string(), lines: z.array(bomLine) })

const colourway = output({
  id: id(),
  code: z.string(),
  name: z.string(),
  status: z.string(),
  colour: output({ code: z.string(), name: z.string(), system: z.string().nullable(), reference: z.string().nullable() }).nullable(),
  description: z.string().nullable(),
  /** The colour each colour-dependent line takes in it (null colour: no colour; used false: not used in this colourway). */
  colours: z.array(output({ seq: z.number().int(), material: ref, colour: ref.nullable(), used: z.boolean() })),
})

const specValue = output({ size: z.string(), nominal: z.string(), minus: z.string(), plus: z.string(), words: z.string() })
const specPoint = output({ code: z.string(), name: z.string(), unit: z.string(), howTo: z.string().nullable(), values: z.array(specValue.nullable()) })
const sizeSpec = output({
  status: z.string(),
  approved: z.boolean(),
  approvedAt: instant().nullable(),
  baseSize: z.string(),
  gradeRule: z.string().nullable(),
  sizes: z.array(z.string()),
  points: z.array(specPoint),
  missing: z.number().int(),
  words: z.string(),
})

const setting = output({ seq: z.number().int(), machineClass: z.string().nullable(), stitchType: z.string().nullable(), needle: z.string().nullable(), thread: z.string().nullable(), stitchesPerCm: z.string().nullable(), tension: z.string().nullable(), foot: z.string().nullable(), notes: z.string().nullable(), line: z.string() })
const instructionStep = output({ code: z.string(), words: z.string(), safety: z.string().nullable(), critical: z.boolean(), required: z.boolean(), media: z.number().int() })
/** A step of the route. owr-s4-7s: the customer's copy keeps only `seq`, `name` and `department` (the names of the steps). */
const constructionStep = output({
  seq: z.number().int(),
  name: z.string(),
  /** The step's department in the copy's language (its own, else its kind's; a subcontracted step: "Outside"); null: unknown. */
  department: z.string().nullable(),
  code: z.string().optional(),
  workCentre: z.string().optional(),
  /** The step's own typed instructions (W1). */
  instructions: z.string().nullable().optional(),
  /** Which cells it is for, in words; null: every cell. */
  forCells: z.string().nullable().optional(),
  settings: z.array(setting).optional(),
  /** Its quality checkpoint, in words; null: none. */
  checkpoint: z.string().nullable().optional(),
  /** The work instruction in force for it (B-W2b-214); null: none published. */
  instruction: output({ number: z.string(), version: z.number().int(), steps: z.array(instructionStep) }).nullable().optional(),
  subcontracted: z.boolean().optional(),
  standardMinutes: z.string().optional(),
  workshopParty: ref.nullable().optional(),
})
const construction = output({ steps: z.array(constructionStep), pages: z.array(picture), patterns: z.array(pattern) })

const labelTemplate = output({
  code: z.string(),
  revision: z.number().int(),
  name: z.string(),
  status: z.string(),
  kind: z.string(),
  languages: z.array(z.string()),
  maker: z.string(),
  composition: z.array(output({ part: z.string(), fibres: z.array(output({ fibre: z.string(), percent: z.string() })) })),
  care: z.array(output({ symbol: z.string(), text: z.string() })),
  animalOriginPhrase: z.boolean(),
  qrTarget: z.string(),
  size: z.string(),
})
const packagingRule = output({ key: z.string(), text: z.string(), material: ref.nullable(), quantity: z.string().nullable(), per: z.string().nullable() })
const labels = output({
  template: labelTemplate.nullable(),
  lines: z.array(bomLine),
  branding: output({ code: z.string(), name: z.string(), brand: ref, logoFileIds: z.array(id()), artworkFileIds: z.array(id()), rules: z.array(packagingRule) }).nullable(),
})

const certificate = output({
  number: z.string(),
  standard: z.string(),
  ppeClass: z.string().nullable(),
  notifiedBody: z.string(),
  notifiedBodyNumber: z.string(),
  validFrom: z.string(),
  validTo: z.string(),
  status: z.string(),
  colourways: z.array(z.string()),
  sizes: z.array(z.string()),
  performanceLevels: z.record(z.string(), z.string()),
})
const controlTest = output({
  test: z.string(),
  name: z.string().nullable(),
  standardClause: z.string().nullable(),
  frequency: z.string(),
  dueOn: z.string(),
  result: z.string().nullable(),
  testedOn: z.string().nullable(),
  reportNumber: z.string().nullable(),
  hasReport: z.boolean(),
  resultNote: z.string().nullable(),
  testedBy: z.string().nullable().optional(),
})
const protection = output({
  classification: output({ category: z.string(), standard: z.string().nullable(), ppeClass: z.string().nullable(), words: z.string() }),
  placements: z.array(output({ seq: z.number().int(), pocket: z.string(), protector: ref, standard: z.string(), level: z.string(), sizes: z.array(z.string()), positionNote: z.string().nullable() })),
  protectors: z.array(bomLine),
  coverage: output({ required: z.boolean(), covered: z.number().int(), notCovered: z.number().int(), words: z.string() }),
  certificates: z.array(certificate),
  tests: z.array(controlTest),
})
const documentStatus = output({ kind: z.string(), language: z.string(), state: z.string(), words: z.string() })
const compliance = output({
  words: z.string(),
  classification: output({ category: z.string(), standard: z.string().nullable(), ppeClass: z.string().nullable() }),
  documentsRequired: z.boolean(),
  documents: z.array(documentStatus),
  blockers: z.array(z.string()),
  scope: z.string(),
  /**
   * owr-buildc-f12 (walk W12; prototype techpack.js:124 "Parts of the certificate"): the names of the revision's materials a certificate
   * covers as a part (an ACTIVE item coverage whose certificate is neither DRAFT nor WITHDRAWN), sorted, each once; empty: none is
   * marked. In the section, so behind its right (compliance.certificates.view); names only.
   */
  certifiedParts: z.array(z.string()),
  /**
   * owr-buildc-ce (the lead's point 1): the states of the certificates on the style's ACTIVE coverages (CertificateCoverage.styleId =
   * the style, any colourway or size — the rows the release gate reads), each once, sorted; empty: no certificate covers the style. So a
   * made-to-measure product (no size) or one without a colourway still has its CE certificate row. States only: no number, no body.
   */
  certificateStates: z.array(z.string()),
})
const revisionLog = output({
  revision: z.number().int(),
  status: z.string(),
  releasedAt: instant().nullable(),
  effectiveFrom: z.string().nullable(),
  effectiveTo: z.string().nullable(),
  changeNote: z.string().nullable().optional(),
  releasedBy: z.string().nullable().optional(),
})
/** owr-s4-7s: one logo row as every reader gets it (rows taken out are not in a copy). */
export const artworkPlace = output({ key: z.string(), words: z.string(), view: z.enum(ARTWORK_VIEWS), x: z.number(), y: z.number() })
const artworkRow = output({
  /** A, B … by the order of the rows in. */
  letter: z.string(),
  name: z.string().nullable(),
  place: artworkPlace.nullable(),
  widthMm: z.number().int().nullable(),
  heightMm: z.number().int().nullable(),
  method: z.enum(ARTWORK_METHODS),
  colourRef: z.string().nullable(),
  /** What the row lacks, in words ("Logo B (Number plate) has no place and no size"); empty: complete. */
  gaps: z.array(z.string()),
})

const techPackVersion = output({
  id: id(),
  version: z.number().int(),
  audience: audience.nullable(),
  language: z.string(),
  code: z.string(),
  createdAt: instant(),
  createdBy: z.string().nullable().optional(),
})

/** A section: whether the caller may see it (its permission; why not, in words) and whether this copy includes it. */
const sectionView = output({ section, title: z.string(), allowed: z.boolean(), included: z.boolean(), why: z.string().nullable() })

export const techPackView = output({
  audience,
  language,
  sections: z.array(sectionView),
  leftOut: z.array(output({ kind: z.enum(LEFT_OUT_KINDS), words: z.string() })),
  style: output({
    id: id(),
    /** The factory's code; absent on the customer's copy (round 38: "no factory code"). */
    code: z.string().optional(),
    /** The copy's text name in its language (style texts), else the product's own name. */
    name: z.string(),
    /**
     * owr-s4-29 (F1): the product's own name — the band's, the tab's cover (prototype techpack.js:80 `['Name', p.name]`) — which the PDF
     * prints on its cover and on every page (never the copy's text name of a language).
     */
    productName: z.string(),
    shortDescription: z.string().nullable(),
    longDescription: z.string().nullable(),
    textLanguage: z.string(),
    season: z.string().nullable(),
    productType: z.string(),
    productTypeName: z.string().nullable(),
    /**
     * owr-s4-15b (look round 3 TP-5 b / C4: the cover named "Seed cowhide 1.2 mm" while the Overview and the sheet said "Not chosen yet"):
     * the revision's main material by name — the ONE rule (factory-domain product/sheet/paper mainMaterialNamesOf) the sheet, the
     * Overview and the release gate read. Names only, for every reader (round 38's cover "Material" is the customer's too).
     */
    mainMaterial: z.array(z.string()).optional(),
    /** A workshop reads the brand as its code only (no name). */
    brand: output({ code: z.string(), name: z.string().optional() }).nullable(),
    privateLabel: z.boolean(),
    sizes: z.array(output({ code: z.string(), label: z.string() })),
    baseSize: z.string().nullable(),
    lifecycle: z.string(),
    gender: z.string().nullable(),
    hsCode: z.string().nullable(),
    originCountry: z.string().nullable(),
  }),
  revision: output({
    id: id(),
    revision: z.number().int(),
    status: z.string(),
    releasedAt: instant().nullable(),
    effectiveFrom: z.string().nullable(),
    scope: z.string(),
    /** What the release takes (B-W2b-231): colourway codes and sizes; empty: every one. */
    scopeColourways: z.array(z.string()),
    scopeSizes: z.array(z.string()),
    completenessPct: z.string().nullable(),
    output: z.string(),
    changeNote: z.string().nullable().optional(),
  }),
  /** The style's revision in force (RELEASED), when another than this one. */
  inForce: output({ id: id(), revision: z.number().int() }).nullable(),
  /** Why a reader of this copy should look again (a draft revision, an obsolete one), or null. */
  banner: z.string().nullable(),
  sketches: z.array(picture).nullable(),
  /** owr-s4-7s: "Logos and artwork" — the live rows (letters A, B …); null when the part is not in this copy. */
  artwork: z.array(artworkRow).nullable(),
  bom: output({ sections: z.array(bomSection), lines: z.number().int() }).nullable(),
  colourways: z.array(colourway).nullable(),
  sizeSpec: sizeSpec.nullable(),
  construction: construction.nullable(),
  labels: labels.nullable(),
  protection: protection.nullable(),
  compliance: compliance.nullable(),
  revisionLog: z.array(revisionLog).nullable(),
  versions: z.array(techPackVersion),
})
export type TechPackView = z.output<typeof techPackView>
export type TechPackBomLine = z.output<typeof bomLine>
export type TechPackPicture = z.output<typeof picture>

/** One stored version (Make tech pack PDF's answer, the list). */
export const techPackPdfView = output({
  version: techPackVersion,
  /** owr-s4-7s: the design's version label "N.x" (the revision, then the PDFs of that revision before it, from 0). */
  label: z.string(),
  /** How many pages the PDF has (the toast says it); null: not known (a PDF made before owr-s4-7s). */
  pages: z.number().int().nullable(),
  made: z.boolean(),
  fileId: id(),
  /** What the QR on every page holds, and the code printed under it. */
  address: z.string(),
})
export type TechPackPdfView = z.output<typeof techPackPdfView>

export const versionsView = output({ versions: z.array(techPackVersion.extend({ fileId: id() })) })

/** A scanned or typed QR (PRD-138): which version the page is, and whether a newer one exists. */
export const scanView = output({
  code: z.string(),
  state: z.enum(SCAN_STATES),
  words: z.string(),
  printed: output({
    styleId: id(),
    styleCode: z.string(),
    revisionId: id(),
    revision: z.number().int(),
    revisionStatus: z.string(),
    version: z.number().int(),
    audience: audience.nullable(),
    language: z.string(),
    createdAt: instant(),
  }),
  newer: output({ revisionId: id(), revision: z.number().int(), version: z.number().int().nullable(), createdAt: instant().nullable() }).nullable(),
})
export type ScanView = z.output<typeof scanView>

// ---- owr-s4-7s: every PDF of a style, and what changed since each reader's newest one -------------------------------------------

export const stylePdfsParams = input({ styleId: id() })

/** One PDF of the style (round 38 "PDFs made"): every revision, newest first. */
export const stylePdf = output({
  id: id(),
  revisionId: id(),
  revision: z.number().int(),
  version: z.number().int(),
  /** "1.0", "1.1" … (pdfs.ts versionLabels). */
  label: z.string(),
  audience: audience.nullable(),
  language: z.string(),
  /** How many parts it has (the make's audit row); null: not known. */
  parts: z.number().int().nullable(),
  createdAt: instant(),
  /** Who made it (an office person's name); null: not known. */
  createdBy: z.string().nullable().optional(),
  /** Made while its revision was still a draft. */
  draft: z.boolean(),
  /** A newer PDF of the same reader and language of this style exists. */
  superseded: z.boolean(),
})

/** What changed since a reader's newest PDF (round 38 "n changes since PDF 1.0"): the product's history after it, never a cost. */
export const pdfChanges = output({
  audience,
  /** The label of that reader's newest PDF. */
  since: z.string(),
  count: z.number().int(),
  lines: z.array(output({ text: z.string(), at: instant(), by: z.string().nullable().optional() })),
})

export const stylePdfsView = output({ pdfs: z.array(stylePdf), changes: z.array(pdfChanges) })
export type StylePdfsView = z.output<typeof stylePdfsView>

// ---- owr-s4-7s: the logo rows ("Logos and artwork") ------------------------------------------------------------------------

export const artworkParams = input({ styleId: id() })
export const artworkRowParams = input({ styleId: id(), artworkId: id() })

// owr-s4-29 (F1, named by owr-f1-s4): a text's own limit (the name 60, the colour reference 40) is the command's check too, in the
// logo's words (./artwork.ts artworkChangeProblems, after the trim), as the width's below; a bound at the limit here answered "The
// request is not valid." first. The contract keeps only a wall against a huge body.
const TEXT_WALL = 2000
const typed = () => z.string().max(TEXT_WALL)
// A number only: whole and 1 to 2000 is the command's own check, in the logo's words (./artwork.ts artworkChangeProblems); a bound
// here would answer "The request is not valid." first (owr-f1-s4).
const mm = () => z.number().nullable()

/** A change of one row: only the fields sent change; '' or null clears a text (name, colour reference); null clears a place or a size. */
export const artworkPatchBody = input({
  version: z.number().int().min(1),
  name: typed().nullable().optional(),
  place: z.string().max(20).nullable().optional(),
  widthMm: mm().optional(),
  heightMm: mm().optional(),
  method: z.enum(ARTWORK_METHODS).optional(),
  colourRef: typed().nullable().optional(),
})
export type ArtworkPatchBody = z.output<typeof artworkPatchBody>

export const artworkVersionBody = input({ version: z.number().int().min(1) })
export const artworkAddBody = input({})

/** One live row of the style, as the logo window edits it. */
export const artworkRowView = artworkRow.extend({ id: id(), version: z.number().int() })
export const artworkView = output({
  rows: z.array(artworkRowView),
  /** Rows taken out, and kept ("Put back"). */
  out: z.array(output({ id: id(), version: z.number().int(), name: z.string().nullable() })),
  /** The places of the product's type (round 38 TECH_PLACES). */
  places: z.array(output({ key: z.string(), words: z.string(), view: z.enum(ARTWORK_VIEWS) })),
  mayEdit: z.boolean(),
  /** Why not, in words; null when the person may change the rows. */
  held: z.string().nullable(),
})
export type ArtworkView = z.output<typeof artworkView>
export const artworkOneView = output({ row: artworkRowView })
