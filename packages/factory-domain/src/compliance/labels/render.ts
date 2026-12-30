import { italianOf } from '../../core/words-it'
import { COMPONENT_WORDS, type Component, type LacksOnMaterial } from '../textile-rules/composition'
import { Decimal } from 'decimal.js'
import { inWords, type Issue, said as inIt } from '../../core/errors'
import type { BusinessDate } from '../../core/time'
import { classificationOf } from '../../product/compliance/rules'
import { careHeight, graphicWidth } from './geometry'
import { designationOf, MADE_TO_MEASURE_WORDS, personOnLabel, type PersonMeasures, type PersonOnLabel } from './person'
import {
  animalOriginText,
  CARE_CATEGORIES,
  CARE_SYMBOLS,
  contentProblems,
  hundredthsOf,
  LAYOUT_PRESETS,
  mmText,
  printedFields,
  styleProblems,
  styleWarnings,
  usualNumber,
  type LabelContent,
  type LabelField,
  type LabelStyle,
  type LabelTemplateStatus,
  type LayoutPreset,
} from './rules'
import { endOnLabel, fibresOnLabel, pointOnLabel } from './words'
import { sizeShown } from '../../product/sizes/shown'

/**
 * The garment label of one cell, rendered (B-W1-19; PRD-331; design 02 `lb-builder`: "every auto value shows where it
 * came from"), pure. The template gives what was typed once; the API reads the rest from the records:
 *
 *   ceMark          the style's PPE category (CE on PPE only; the notified-body number after it for category III, from
 *                   the template: art. 17(2))
 *   pictogram       the standard's pictogram with the class letters: the covering certificate's class when a certificate
 *                   covers the cell (it must equal the style's), else the style's (classificationOf)
 *   standard        the style's standard with its part and edition (classificationOf)
 *   model, class    the style (type or model, art. 8(5))
 *   colourway       the colourway (listed only)
 *   size            the size scale's label of the size, and its body measures (EN ISO 13688 size designation)
 *   batchOrSerial   the work order's batch number, or the garment's serial (art. 8(5)); a placeholder in a preview
 *   manufactureDate the batch's year and quarter (or month): the work order's release day; a placeholder in a preview
 *   maker, importer, composition, animalOrigin, care   the template
 *   level           W2b: the glove's EN 13594 level in words ("Livello / Level 2KP"), listed only, as the class
 *   gpsrContact     W2b: the GPSR contact typed in the template (Reg. (EU) 2023/988 art. 9(6); B-W2b-253)
 *   origin          B-W2b-GF2 (G032): the label's origin claim ("Made in Italy"): its phrase's approved words in each of the
 *                   label's languages (the phrase library, compliance/phrases), once per distinct text; a language with no
 *                   approved words stops the label (the claim is never printed half)
 *   qr              W2b: the QR to the public DoC page of the batch or the style (B-W2b-166, B-W2b-253): the address is the
 *                   block's `value`, the code printed under it its line; the painters draw the QR from `value` above the
 *                   line (no `graphic` entry: the W1 screens' parsers know four kinds; B-W2b-270 draws it from `value`).
 *                   A preview of a batch QR has no address yet (a placeholder box).
 *
 * Every block says where its value came from (`source`), and the label lists every problem that would stop a garment
 * label from printing (`problems`, `printable`): the template's own, the style's, the certificate gate's refusal, a
 * missing batch or serial, a language the buyer's market needs, and text that does not fit the label. A preview
 * (`sample`) shows placeholders and a SAMPLE banner; B-W1-44 renders with the real batch or serial at the final operation.
 *
 * Geometry is in hundredths of a millimetre (integers): the API's PDF and ./zpl.ts draw the same blocks.
 */

export const SOURCE_KINDS = ['TEMPLATE', 'STYLE', 'CERTIFICATE', 'SIZE_SCALE', 'MEASUREMENTS', 'COLOURWAY', 'WORK_ORDER', 'SERIAL', 'RULE', 'SAMPLE'] as const
export type SourceKind = (typeof SOURCE_KINDS)[number]

/** Where a printed value came from, in words for the person, with the record behind it. */
export interface LabelSource {
  readonly kind: SourceKind
  readonly words: string
  /** The same in Italian, where it is known. */
  readonly wordsIt?: string
  readonly recordType: string | null
  readonly recordId: string | null
}

export interface LabelLine {
  readonly text: string
  /** The language of a translated line (the animal-origin phrase, care texts); null for a value. */
  readonly language: string | null
}

export type LabelGraphic =
  | { readonly kind: 'CE'; readonly notifiedBodyNumber: string | null }
  | { readonly kind: 'PICTOGRAM'; readonly pictogram: 'MOTORCYCLIST' | 'GLOVE' | 'NONE'; readonly standardCode: string | null; readonly ppeClass: string | null }
  | { readonly kind: 'CARE'; readonly symbols: readonly { readonly code: string; readonly mark: string; readonly words: string }[] }
  /** The batch number or serial as Code 128 bars (B-W1-44: packing scans it); value null: a preview's empty bar row. */
  | { readonly kind: 'BARCODE'; readonly value: string | null }

export interface RenderedBlock {
  readonly field: LabelField
  /** The main value as one string (what the screen shows beside the source). */
  readonly value: string | null
  /** The text lines as printed, wrapped to the label's width. */
  readonly lines: readonly LabelLine[]
  /** A drawn element above the lines (the CE mark, the pictogram, the care symbols). */
  readonly graphic: LabelGraphic | null
  /** A preview's stand-in: the real value is filled at print. */
  readonly placeholder: boolean
  readonly source: LabelSource
  /** Its height on the label, hundredths of a millimetre. */
  readonly height: number
}

export interface LabelFit {
  readonly widthMm: string
  readonly heightMm: string
  /** Height the blocks need, and the height inside the margins, in millimetres ("62.30"). */
  readonly neededMm: string
  readonly availableMm: string
  readonly charsPerLine: number
  readonly fits: boolean
}

export interface RenderedLabel {
  readonly template: { readonly id: string; readonly code: string; readonly revision: number; readonly status: LabelTemplateStatus; readonly name: string }
  readonly sample: boolean
  /** The SAMPLE banner of a preview or a test print; empty on a garment label. */
  readonly banner: readonly string[]
  readonly preset: LayoutPreset
  readonly languages: readonly string[]
  readonly blocks: readonly RenderedBlock[]
  readonly fit: LabelFit | null
  /** What stops a garment label from printing with these values. */
  readonly problems: readonly Issue[]
  /** Worth a look; prints anyway. */
  readonly warnings: readonly Issue[]
  /** No problem: a garment label with these values may print. */
  readonly printable: boolean
  /** The languages the buyer needs and the label does not print. */
  readonly missingLanguages?: readonly string[]
  /** A label in use that is too short for its languages says its fibres and the body once, as before; the height (mm) a new version needs. */
  readonly saysOnce?: { readonly neededMm: string } | null
  /** The body measures of the size that say one end only. */
  readonly openMeasures?: readonly { readonly point: string; readonly missing: 'min' | 'max' }[]
  /** Made to measure: the person was measured again, when, and which measures differ (codes, never a number). */
  readonly measuredAgain?: PersonOnLabel['again']
  /** Made to measure: the measures the label needs and nobody wrote (codes). */
  readonly lacksMeasures?: readonly string[]
  /** The textile parts that neither the label nor their materials name fibres for. */
  readonly lacksFibres?: LabelLacksFibres | null
}

/** The template as the renderer reads it. `storedProblems`: what its stored JSON had wrong (unreadable layout…). */
export interface LabelTemplateFacts extends LabelContent {
  readonly id: string
  readonly code: string
  readonly revision: number
  readonly name: string
  readonly status: LabelTemplateStatus
  readonly styleId: string | null
  readonly companyId: string | null
  readonly storedProblems: readonly Issue[]
}

/** The certificate gate's answer for the cell (B-W1-12 certificateGateFor), as the label needs it. */
export interface CellCertificate {
  readonly outcome: 'covered' | 'not_required' | 'refused'
  readonly certificate: { readonly id: string; readonly number: string; readonly standard: string; readonly ppeClass: string | null; readonly validTo: BusinessDate } | null
  readonly reasons: readonly string[]
  /** The certificate covers the garment, and a change to the approved type that waits for its answer holds the label: `reasons` says so, and nothing says "no certificate". */
  readonly held?: boolean
  readonly date: BusinessDate
}

/** A size's body measures by measurement point (Size.bodyMeasures): decimal strings, either end may be open. */
export type LabelBodyMeasures = Readonly<Record<string, { readonly min: string | null; readonly max: string | null; readonly unit: string }>>

export interface LabelSize {
  readonly code: string
  /** How the scale shows it ("52 (L)"); null: the code. */
  readonly label: string | null
  readonly scaleId: string
  readonly scaleCode: string
  readonly bodyMeasures: LabelBodyMeasures | null
  /** Its body measures are the usual ones for men, and nobody of the maker said yet that they are right (product/sizes/usual). */
  readonly waitsForALook?: boolean
  /** No size: the garment is made to one person's measures (./person). */
  readonly toMeasure?: boolean
  /** Whose: the revision the garment was cut to, then the later ones of the same person, the newest first. Empty or left out: none is named. */
  readonly person?: readonly PersonMeasures[]
}

/** The batch number (a work order's) or the garment's serial; value null in a preview. */
export interface Identification {
  readonly kind: 'BATCH' | 'SERIAL'
  readonly value: string | null
  readonly recordType: string | null
  readonly recordId: string | null
  /** The record as a person names it ("WO-00012"). */
  readonly reference: string | null
}

/** Where the label's QR points (B-W2b-253 labelQrOf; the template's qrTarget), as the renderer prints it. */
export interface LabelQr {
  readonly kind: 'BATCH' | 'STYLE'
  /** The whole address the QR holds; null: the batch is not known yet (a preview of a batch QR). */
  readonly address: string | null
  /** The code printed under the QR ("7K3Q-M2XA"); null with the address. */
  readonly printed: string | null
  readonly recordType: string | null
  readonly recordId: string | null
  /** The record as a person names it ("WO-00012", the style code). */
  readonly reference: string | null
}

/** Textile parts without fibres, and their materials (none said to whoever may not read them). */
export interface LabelLacksFibres {
  readonly parts: readonly Component[]
  readonly materials: readonly LacksOnMaterial[]
}

export interface LabelValues {
  readonly style: LabelStyle
  readonly colourway: { readonly id: string; readonly code: string; readonly name: string } | null
  readonly size: LabelSize | null
  /** The gate for this colourway and size; null when not asked (no colourway or size). */
  readonly certificate: CellCertificate | null
  readonly identification: Identification
  /** When the batch was made (the work order's release day); null in a preview (today's date stands in). */
  readonly manufactured: { readonly date: BusinessDate; readonly recordType: string; readonly recordId: string; readonly reference: string } | null
  /** The day of the preview or print. */
  readonly date: BusinessDate
  /** A preview or test print: placeholders allowed, a banner, never a garment label. */
  readonly sample: boolean
  /** The languages the buyer's market needs (Party.language, the market's); empty: not known. */
  readonly marketLanguages: readonly string[]
  /** W2b: where the QR points, when the template has one (null or left out: no address known). */
  readonly qr?: LabelQr | null | undefined
  /**
   * B-W2b-GF2: the words of the template's origin claim per language of the label (the phrase library's approved texts;
   * text null: no approved words in that language). Left out or null while the template makes a claim: the phrase is not
   * in the library.
   */
  /** The parts without fibres; `without`: somebody who may print labels said, with a reason, that it prints without them. Left out: not asked. */
  readonly lacksFibres?: (LabelLacksFibres & { readonly without: boolean }) | null | undefined
  readonly originClaim?: { readonly key: string; readonly texts: readonly { readonly language: string; readonly text: string | null }[] } | null | undefined
}

export const SAMPLE_BANNER: readonly string[] = Object.freeze(['SAMPLE - NOT FOR GARMENTS', 'CAMPIONE - NON PER CAPI'])

const CLASS_WORDS: Readonly<Record<string, string>> = Object.freeze({ it: 'Classe', en: 'Class', de: 'Klasse', fr: 'Classe', es: 'Clase' })
const LEVEL_WORDS: Readonly<Record<string, string>> = Object.freeze({ it: 'Livello', en: 'Level', de: 'Stufe', fr: 'Niveau', es: 'Nivel' })

/** Text as a label holds it: no control characters, spaces collapsed. */
export const labelLine = (value: string): string => value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim()

/** Words wrapped to `max` characters a line; a word longer than a line is cut across lines. */
export function wrapText(value: string, max: number): string[] {
  const words = labelLine(value).split(' ').filter((word) => word !== '')
  const lines: string[] = []
  let current = ''
  for (let word of words) {
    while ([...word].length > max) {
      if (current !== '') {
        lines.push(current)
        current = ''
      }
      lines.push([...word].slice(0, max).join(''))
      word = [...word].slice(max).join('')
    }
    if (word === '') continue
    if (current === '') current = word
    else if ([...current].length + 1 + [...word].length <= max) current = `${current} ${word}`
    else {
      lines.push(current)
      current = word
    }
  }
  if (current !== '') lines.push(current)
  return lines
}

/** "2026-Q4" or "2026-10". */
export function manufactureText(date: BusinessDate, format: 'QUARTER' | 'MONTH'): string {
  const [year, month] = date.split('-')
  return format === 'MONTH' ? `${year}-${month}` : `${year}-Q${Math.floor((Number.parseInt(month!, 10) - 1) / 3) + 1}`
}

/** The body measures as printed: "chest 100-104 cm, height 176-182 cm" of a size, "chest 102 cm, height 179 cm" of one person. */
export function bodyMeasuresText(measures: LabelBodyMeasures | null, languages: readonly string[] | null = null): string | null {
  const entries = Object.entries(measures ?? {}).filter(([, range]) => range.min !== null || range.max !== null)
  const rangeText = (range: LabelBodyMeasures[string]): string =>
    range.min !== null && range.min === range.max ? range.min : range.min !== null && range.max !== null ? `${range.min}-${range.max}` : range.min !== null ? `${endOnLabel('from', languages ?? ['en'])} ${range.min}` : `${endOnLabel('upTo', languages ?? ['en'])} ${range.max}`
  return entries.length === 0 ? null : entries.map(([point, range]) => `${languages === null ? point : pointOnLabel(point, languages)} ${rangeText(range)} ${range.unit}`).join(', ')
}

/** A label can say which body the size is for: at least one measure says from where to where. */
export const hasWholeRange = (measures: LabelBodyMeasures | null): boolean => Object.values(measures ?? {}).some((range) => range.min !== null && range.max !== null)

/** The measures that say one end only, and which end is missing. */
export const openMeasures = (measures: LabelBodyMeasures | null): { readonly point: string; readonly missing: 'min' | 'max' }[] =>
  Object.entries(measures ?? {}).flatMap(([point, range]) => (range.min === null) === (range.max === null) ? [] : [{ point, missing: range.min === null ? ('min' as const) : ('max' as const) }])

const percentText = (percent: string): string => (/^\d{1,3}(?:\.\d{1,2})?$/.test(percent) ? new Decimal(percent).toString() : percent)

/** The width of a character of the preset's text (0.55 of its height, as the printers' font 0), hundredths of a millimetre. */
const charWidth = (preset: LayoutPreset): number => Math.ceil((LAYOUT_PRESETS[preset].text * 55) / 100)

/** Characters a line holds on a label this wide (hundredths), with the preset's margins; 40 when the width is unreadable. */
export function charsPerLine(widthHundredths: number | null, preset: LayoutPreset): number {
  if (widthHundredths === null) return 40
  return Math.max(1, Math.floor((widthHundredths - 2 * LAYOUT_PRESETS[preset].margin) / charWidth(preset)))
}

/** The narrowest label a preset accepts: 16 characters a line ("EN 17092-3:2020" on one line). */
export const MIN_CHARS_PER_LINE = 16

// ---- the blocks ---------------------------------------------------------------------------------------------------------------

interface Built {
  readonly blocks: RenderedBlock[]
  readonly problems: Issue[]
  readonly warnings: Issue[]
}

/**
 * The blocks this template prints for these values, with the problems the values themselves raise. `asTyped`: the fibres and the measures of the
 * body once, as they are on file (`builtFor` says when).
 */
export function buildBlocks(template: LabelTemplateFacts, values: LabelValues, asTyped = false): Built {
  const said = asTyped ? null : template.languages
  const { style } = values
  const classification = classificationOf(style)
  const preset = LAYOUT_PRESETS[template.layout.preset]
  const inner = innerWidth(template)
  const width = charsPerLine(hundredthsOf(template.widthMm), template.layout.preset)
  const wrap = (text: string, language: string | null = null): LabelLine[] => wrapText(text, width).map((line) => ({ text: line, language }))
  const problems: Issue[] = []
  const warnings: Issue[] = []
  const blocks: RenderedBlock[] = []
  const styleRecord = { recordType: 'Style', recordId: style.id }
  const textHeight = (lines: number) => lines * preset.line
  const cell = values.colourway && values.size ? `${values.colourway.code} ${sizeShown(values.size.code)}` : 'this cell'

  const covered = values.certificate?.outcome === 'covered' ? values.certificate.certificate : null
  const styleClass = classification.ppeClass ?? classification.partClass
  const ppeClass = covered?.ppeClass ?? styleClass
  if (covered && covered.ppeClass !== null && styleClass !== null && covered.ppeClass !== styleClass) {
    problems.push({
      path: 'pictogram',
      ...inWords(`Certificate ${covered.number} covering ${cell} grants class ${covered.ppeClass}; style ${style.code} says ${styleClass}: the label prints what the certificate grants, so correct the style or the certificate first.`, `Il certificato ${covered.number} che copre ${cell} dà la classe ${covered.ppeClass}; il modello ${style.code} dice ${styleClass}: prima correggi il modello o il certificato.`),
    })
  }

  for (const field of printedFields(template, classification.isPpe && classification.said)) {
    const add = (block: Omit<RenderedBlock, 'field'>) => blocks.push({ field, ...block, source: { ...block.source, ...italianOf(block.source.words) } })
    switch (field) {
      case 'ceMark': {
        const nb = template.layout.notifiedBodyNumber
        const category = style.ppeCategory === 'CATEGORY_III' ? 'category III' : style.ppeCategory === 'CATEGORY_II' ? 'category II' : 'category I'
        add({
          value: nb ? `CE ${nb}` : 'CE',
          lines: [],
          graphic: { kind: 'CE', notifiedBodyNumber: nb },
          placeholder: false,
          source: {
            kind: 'RULE',
            words: nb
              ? inIt(`Style ${style.code} is ${category} PPE: the CE marking, followed by notified body ${nb} as typed in the label (Reg. (EU) 2016/425 art. 17(2)).`, `Il modello ${style.code} è un DPI di ${category.replace('category', 'categoria')}: la marcatura CE, seguita dall’organismo notificato ${nb} come scritto nell’etichetta (Reg. (EU) 2016/425 art. 17(2)).`)
              : inIt(`Style ${style.code} is ${category} PPE: the CE marking, with no notified-body number after it (Reg. (EU) 2016/425 art. 17).`, `Il modello ${style.code} è un DPI di ${category.replace('category', 'categoria')}: la marcatura CE, senza il numero di un organismo notificato dopo (Reg. (EU) 2016/425 art. 17).`),
            ...styleRecord,
          },
          height: preset.ce,
        })
        break
      }
      case 'pictogram': {
        const pictogram = classification.standardCode === 'EN 17092' ? 'MOTORCYCLIST' : classification.standardCode === 'EN 13594' ? 'GLOVE' : 'NONE'
        const refused = values.certificate?.outcome === 'refused'
        add({
          value: ppeClass,
          lines: [],
          graphic: { kind: 'PICTOGRAM', pictogram, standardCode: classification.standardCode, ppeClass },
          placeholder: false,
          source: covered
            ? { kind: 'CERTIFICATE', words: inIt(`From certificate ${covered.number}: class ${ppeClass ?? 'none'}${covered.validTo ? `, valid until ${covered.validTo}` : ''}.`, `Dal certificato ${covered.number}: classe ${ppeClass ?? 'nessuna'}${covered.validTo ? `, valido fino al ${covered.validTo}` : ''}.`), recordType: 'Certificate', recordId: covered.id }
            : {
                kind: 'STYLE',
                words: inIt(`From style ${style.code}: class ${ppeClass ?? 'none'}${refused ? `; no valid certificate covers ${cell} on ${values.certificate!.date}` : values.certificate === null ? '; no cell was checked against a certificate' : ''}.`, `Dal modello ${style.code}: classe ${ppeClass ?? 'nessuna'}${refused ? `; nessun certificato valido copre ${cell} il ${values.certificate!.date}` : values.certificate === null ? '; nessuna taglia è stata confrontata con un certificato' : ''}.`),
                ...styleRecord,
              },
          height: preset.pictogram,
        })
        break
      }
      case 'class': {
        const words = [...new Set(template.languages.map((language) => CLASS_WORDS[language] ?? 'Class'))].join(' / ')
        add({ value: ppeClass, lines: ppeClass ? wrap(`${words} ${ppeClass}`) : [], graphic: null, placeholder: false, source: { kind: covered ? 'CERTIFICATE' : 'STYLE', words: covered ? inIt(`From certificate ${covered.number}.`, `Dal certificato ${covered.number}.`) : inIt(`From style ${style.code}.`, `Dal modello ${style.code}.`), recordType: covered ? 'Certificate' : 'Style', recordId: covered ? covered.id : style.id }, height: 0 })
        break
      }
      case 'standard': {
        const words = classification.standardCode
          ? inIt(`From style ${style.code}: ${classification.standardCode}${classification.part ? ` part ${classification.part}` : ''}${classification.edition ? `, edition ${classification.edition}` : ''}.`, `Dal modello ${style.code}: ${classification.standardCode}${classification.part ? ` parte ${classification.part}` : ''}${classification.edition ? `, edizione ${classification.edition}` : ''}.`)
          : inIt(`Style ${style.code} names no standard.`, `Il modello ${style.code} non indica nessuna norma.`)
        add({ value: style.ppeStandard, lines: style.ppeStandard ? wrap(style.ppeStandard) : [], graphic: null, placeholder: false, source: { kind: 'STYLE', words, ...styleRecord }, height: 0 })
        break
      }
      case 'model':
        add({ value: style.code, lines: wrap(`${style.code} ${style.name}`), graphic: null, placeholder: false, source: { kind: 'STYLE', words: inIt(`From style ${style.code} (the type or model, Reg. (EU) 2016/425 art. 8(5)).`, `Dal modello ${style.code} (il tipo o modello, Reg. (EU) 2016/425 art. 8(5)).`), ...styleRecord }, height: 0 })
        break
      case 'colourway':
        add(
          values.colourway
            ? { value: values.colourway.code, lines: wrap(`${values.colourway.code} ${values.colourway.name}`), graphic: null, placeholder: false, source: { kind: 'COLOURWAY', words: inIt(`From colourway ${values.colourway.code} of style ${style.code}.`, `Dal colore ${values.colourway.code} del modello ${style.code}.`), recordType: 'Colourway', recordId: values.colourway.id }, height: 0 }
            : { value: null, lines: wrap('---'), graphic: null, placeholder: true, source: { kind: 'SAMPLE', words: inIt('The colourway of the garment fills it at print.', 'Lo riempie alla stampa il colore del capo.'), recordType: null, recordId: null }, height: 0 },
        )
        break
      case 'size': {
        const size = values.size
        if (size?.toMeasure) {
          const words = [...new Set(template.languages.map((language) => MADE_TO_MEASURE_WORDS[language] ?? MADE_TO_MEASURE_WORDS.en!))].join(' / ')
          add({ value: size.code, lines: wrap(words), graphic: null, placeholder: false, source: { kind: 'MEASUREMENTS', words: inIt("The garment is made to one person's measures: it has no size.", 'Il capo è fatto sulle misure di una persona: non ha taglia.'), recordType: null, recordId: null }, height: 0 })
          break
        }
        add(
          size
            ? { value: size.code, lines: wrap(size.label ?? sizeShown(size.code)), graphic: null, placeholder: false, source: { kind: 'SIZE_SCALE', words: inIt(`From size scale ${size.scaleCode}: size ${sizeShown(size.code)}.`, `Dalla scala taglie ${size.scaleCode}: taglia ${sizeShown(size.code)}.`), recordType: 'SizeScale', recordId: size.scaleId }, height: 0 }
            : { value: null, lines: wrap('--'), graphic: null, placeholder: true, source: { kind: 'SAMPLE', words: inIt('The size of the garment fills it at print.', 'Lo riempie alla stampa la taglia del capo.'), recordType: null, recordId: null }, height: 0 },
        )
        break
      }
      case 'bodyMeasures': {
        const size = values.size
        if (size?.toMeasure) {
          // Only a protective garment says the body it is made for: on any other one these would be a person's measures for nothing.
          if (!classification.isPpe) break
          const person = personOnLabel(classification.standardCode, size.person ?? [])
          if (!values.sample && person.state === 'TO_CHECK') problems.push({ path: 'personMeasuresToCheck', ...inWords('The garment is made to measure, and nobody confirmed those measures yet: the label waits (EN ISO 13688 size designation).', 'Il capo è su misura e nessuno ha ancora confermato le misure: l’etichetta aspetta.') })
          if (!values.sample && person.state === 'CHANGED') problems.push({ path: 'personMeasuresChanged', ...inWords('The person was measured again, and not the same: somebody says which measures this garment is cut to before its label says a body (EN ISO 13688 size designation).', 'La persona è stata misurata di nuovo, con misure diverse: prima indica con quali misure si taglia questo capo.') })
          if (!values.sample && person.state === 'NO_POINT') problems.push({ path: 'personMeasuresNoPoint', ...inWords(`The garment is made to measure, and the PPE label shows the ${person.lacks.join(' and the ')} it is made for (EN ISO 13688 size designation): the list its measures are written from has no such point.`, 'Il capo è su misura, e all’etichetta DPI serve una misura del corpo che nella lista delle misure non c’è.') })
          if (!values.sample && person.state === 'MISSING') {
            problems.push({
              path: 'personMeasures',
              ...inWords(person.profileId === null
                  ? 'The garment is made to measure, and its order names no record of measures: the PPE label shows the body it is made for (EN ISO 13688 size designation).'
                  : 'The garment is made to measure, and the record of measures lacks one that the PPE label shows: the height and the chest or waist, of gloves the hand, of boots the foot (EN ISO 13688 size designation).', person.profileId === null ? 'Il capo è su misura, e l’ordine non indica le misure: l’etichetta DPI mostra il corpo per cui è fatto.' : 'Il capo è su misura, e manca una misura per l’etichetta DPI: l’altezza e il torace o la vita, per i guanti la mano, per gli stivali il piede.'),
            })
          }
          const text = person.state === 'READY' ? bodyMeasuresText(person.measures, said) : null
          const blank = designationOf(classification.standardCode).needs.map((points) => `${said === null ? points[0] : pointOnLabel(points[0]!, said)} --- cm`)
          add({ value: text, lines: wrap(text ?? blank.join(', ')), graphic: null, placeholder: text === null, source: { kind: 'MEASUREMENTS', words: inIt('From the record of measures the garment is made to.', 'Dalla scheda delle misure su cui è fatto il capo.'), recordType: 'MeasurementProfile', recordId: person.profileId }, height: 0 })
          break
        }
        const text = size ? bodyMeasuresText(size.bodyMeasures, said) : null
        const open = openMeasures(size?.bodyMeasures ?? null)
        if (size && classification.isPpe && size.waitsForALook) {
          problems.push({ path: 'bodyMeasuresToCheck', ...inWords(`The body measures of size ${sizeShown(size.code)} in size scale ${size.scaleCode} are the usual ones for men, and nobody of the maker said yet that they are right: the label waits (EN ISO 13688 size designation).`, `Le misure del corpo della taglia ${sizeShown(size.code)} (scala ${size.scaleCode}) sono quelle usuali da uomo, e nessuno ha ancora detto che sono giuste: l’etichetta aspetta.`) })
        }
        if (size && classification.isPpe && !hasWholeRange(size.bodyMeasures)) {
          problems.push({
            path: 'bodyMeasures',
            ...inWords(open.length > 0
                ? `Size ${sizeShown(size.code)} in size scale ${size.scaleCode} gives one end only: ${open.map(({ point, missing }) => `${point} has no ${missing === 'min' ? 'smallest' : 'largest'} value`).join(', ')}. The PPE label shows from which body measure to which the size is for (EN ISO 13688 size designation).`
                : `Size ${sizeShown(size.code)} has no body measures in size scale ${size.scaleCode}: the PPE label shows the body measures the size is for (EN ISO 13688 size designation).`, open.length > 0 ? `La taglia ${sizeShown(size.code)} (scala ${size.scaleCode}) ha misure del corpo scritte solo a metà (${open.map(({ point }) => point).join(', ')}): l’etichetta DPI mostra da quale misura a quale va la taglia.` : `La taglia ${sizeShown(size.code)} non ha misure del corpo nella scala ${size.scaleCode}: l’etichetta DPI le deve mostrare.`),
          })
        }
        add({
          value: text,
          lines: text ? wrap(text) : [],
          graphic: null,
          placeholder: size === null,
          source: size ? { kind: 'SIZE_SCALE', words: inIt(`From size scale ${size.scaleCode}: the body measures of size ${sizeShown(size.code)}.`, `Dalla scala taglie ${size.scaleCode}: le misure del corpo della taglia ${sizeShown(size.code)}.`), recordType: 'SizeScale', recordId: size.scaleId } : { kind: 'SAMPLE', words: inIt('The size of the garment fills it at print.', 'Lo riempie alla stampa la taglia del capo.'), recordType: null, recordId: null },
          height: 0,
        })
        break
      }
      case 'batchOrSerial': {
        const id = values.identification
        const prefix = id.kind === 'SERIAL' ? 'SN' : 'LOT'
        // A serial is a SERIAL scan id (`SN-…`): printed once, never "SN SN-…".
        const printed = (value: string): string => (value.startsWith(`${prefix}-`) ? value : `${prefix} ${value}`)
        // The bars carry the value as it is (Code 128 set B: printable ASCII); the row is kept in a preview too, so a
        // template's fit check counts it.
        const bars: LabelGraphic = { kind: 'BARCODE', value: id.value !== null && /^[\x20-\x7E]+$/.test(id.value) ? id.value : null }
        if (id.value === null && !values.sample) {
          problems.push({ path: 'batchOrSerial', ...inWords(`A PPE garment carries its ${id.kind === 'SERIAL' ? 'serial' : 'batch'} number (Reg. (EU) 2016/425 art. 8(5)): none is given for this label yet.`, `Un DPI ha ${id.kind === 'SERIAL' ? 'la sua matricola' : 'il suo numero di lotto'}: per questa etichetta manca ancora.`) })
        }
        add(
          id.value !== null
            ? {
                value: id.value,
                lines: wrap(printed(id.value)),
                graphic: bars,
                placeholder: false,
                source: {
                  kind: id.kind === 'SERIAL' ? 'SERIAL' : 'WORK_ORDER',
                  words:
                    id.kind === 'SERIAL'
                      ? inIt(`The garment's serial ${id.value}${id.reference ? ` (work order ${id.reference})` : ''}.`, `La matricola del capo ${id.value}${id.reference ? ` (ordine di lavoro ${id.reference})` : ''}.`)
                      : inIt(`From ${id.reference ? `work order ${id.reference}` : 'the work order'}: batch ${id.value}, given at its release.`, `Dall’ordine di lavoro${id.reference ? ` ${id.reference}` : ''}: lotto ${id.value}, dato al rilascio.`),
                  recordType: id.recordType,
                  recordId: id.recordId,
                },
                height: preset.barcode,
              }
            : {
                value: null,
                lines: wrap(`${prefix} ________`),
                graphic: bars,
                placeholder: true,
                source: { kind: 'SAMPLE', words: id.kind === 'SERIAL' ? inIt("The garment's serial fills it at print (B-W1-44).", 'Lo riempie alla stampa la matricola del capo.') : inIt("The work order's batch number, given at its release, fills it at print (B-W1-44).", 'Lo riempie alla stampa il numero di lotto dell’ordine di lavoro, dato al rilascio.'), recordType: null, recordId: null },
                height: preset.barcode,
              },
        )
        break
      }
      case 'manufactureDate': {
        const format = template.layout.manufactureDate === 'MONTH' ? 'MONTH' : 'QUARTER'
        const made = values.manufactured
        add(
          made
            ? { value: manufactureText(made.date, format), lines: wrap(manufactureText(made.date, format)), graphic: null, placeholder: false, source: { kind: 'WORK_ORDER', words: inIt(`From work order ${made.reference}: released ${made.date}.`, `Dall’ordine di lavoro ${made.reference}: rilasciato il ${made.date}.`), recordType: made.recordType, recordId: made.recordId }, height: 0 }
            : { value: manufactureText(values.date, format), lines: wrap(manufactureText(values.date, format)), graphic: null, placeholder: true, source: { kind: 'SAMPLE', words: inIt(`The batch's ${format === 'MONTH' ? 'month' : 'quarter'} of manufacture fills it at print; shown with ${values.date}.`, `Lo riempie alla stampa il ${format === 'MONTH' ? 'mese' : 'trimestre'} di fabbricazione del lotto; qui è mostrato con ${values.date}.`), recordType: null, recordId: null }, height: 0 },
        )
        break
      }
      case 'maker': {
        const who = template.makerPartyId === null ? 'our company' : template.makerPartyId === style.brandPartyId ? "the style's brand" : 'a party'
        add({
          value: template.makerName,
          lines: [...wrap(template.makerName), ...wrap(template.makerAddress)],
          graphic: null,
          placeholder: false,
          source: { kind: 'TEMPLATE', words: inIt(`Typed in the label: ${who}, the legal maker, with its postal address (Reg. (EU) 2016/425 art. 8(6)).`, `Scritto nell’etichetta: ${who}, il fabbricante, con il suo indirizzo postale (Reg. (EU) 2016/425 art. 8(6)).`), recordType: template.makerPartyId ? 'Party' : 'LabelTemplate', recordId: template.makerPartyId ?? template.id },
          height: 0,
        })
        break
      }
      case 'importer':
        add({
          value: template.importerName,
          lines: [...wrap(template.importerName ?? ''), ...wrap(template.importerAddress ?? '')],
          graphic: null,
          placeholder: false,
          source: { kind: 'TEMPLATE', words: inIt('Typed in the label: the importer (Reg. (EU) 2016/425 art. 10(3)).', 'Scritto nell’etichetta: l’importatore (Reg. (EU) 2016/425 art. 10(3)).'), recordType: 'LabelTemplate', recordId: template.id },
          height: 0,
        })
        break
      case 'composition': {
        const { lines: parts, unnamed, byHand } = fibresOnLabel(template.composition, said, percentText)
        for (const { language, fibres } of unnamed) {
          warnings.push({
            path: `composition/${language}`,
            ...inWords(`The fibres are not on the label in ${language.toUpperCase()}: the official name of ${fibres.join(', ')} in that language is not on file here. A country asks for its own language (Reg. (EU) 1007/2011 art. 16(3)): type the part and its fibres by hand in it too${byHand.length > 0 ? ', if no part typed by hand says it already' : ''}.`, `Le fibre non sono sull’etichetta in ${language.toUpperCase()}: qui manca il nome ufficiale di ${fibres.join(', ')} in quella lingua. Un paese chiede la sua lingua (Reg. (UE) 1007/2011 art. 16(3)): scrivi a mano la parte e le sue fibre anche in quella lingua${byHand.length > 0 ? ', se nessuna parte scritta a mano la dice già' : ''}.`),
          })
        }
        if (byHand.length > 0) {
          warnings.push({
            path: 'composition',
            ...inWords(`These parts stand on the label as they were typed: ${byHand.join(', ')}. Look yourself that they say their fibres in ${template.languages.map((language) => language.toUpperCase()).join(', ')} (Reg. (EU) 1007/2011 art. 16(3)).`, `Queste parti stanno sull’etichetta come sono state scritte: ${byHand.join(', ')}. Controlla tu che dicano le fibre in ${template.languages.map((language) => language.toUpperCase()).join(', ')} (Reg. (UE) 1007/2011 art. 16(3)).`),
          })
        }
        add({
          value: parts.join('; '),
          lines: parts.flatMap((part) => wrap(part)),
          graphic: null,
          placeholder: false,
          source: { kind: 'TEMPLATE', words: inIt('Typed in the label: the fibre composition per part (Reg. (EU) 1007/2011 arts. 9, 16); computed from the BOM in W2b.', 'Scritto nell’etichetta: la composizione fibrosa di ogni parte (Reg. (EU) 1007/2011 arts. 9, 16).'), recordType: 'LabelTemplate', recordId: template.id },
          height: 0,
        })
        break
      }
      case 'animalOrigin': {
        const texts = template.languages.flatMap((language) => {
          const text = animalOriginText(template.layout, language)
          return text ? [{ language, ...text }] : []
        })
        const typed = texts.filter((text) => text.typed).map((text) => text.language)
        const official = texts.filter((text) => !text.typed).map((text) => text.language)
        add({
          value: texts[0]?.text ?? null,
          lines: texts.flatMap((text) => wrap(text.text, text.language)),
          graphic: null,
          placeholder: false,
          source: typed.length === 0
            ? { kind: 'RULE', words: inIt(`Reg. (EU) 1007/2011 art. 12, in the regulation's own words (${official.join(', ')}): the garment has non-textile parts of animal origin, as the label says.`, `Reg. (EU) 1007/2011 art. 12, con le parole del regolamento (${official.join(', ')}): il capo ha parti non tessili di origine animale, come dice l’etichetta.`), recordType: 'LabelTemplate', recordId: template.id }
            : { kind: 'TEMPLATE', words: inIt(`Reg. (EU) 1007/2011 art. 12: typed in the label for ${typed.join(', ')}${official.length > 0 ? `; the regulation's own words for ${official.join(', ')}` : ''}.`, `Reg. (EU) 1007/2011 art. 12: scritto nell’etichetta per ${typed.join(', ')}${official.length > 0 ? `; con le parole del regolamento per ${official.join(', ')}` : ''}.`), recordType: 'LabelTemplate', recordId: template.id },
          height: 0,
        })
        break
      }
      case 'level': {
        // EN 13594: the level 1 or 2, with KP for knuckle protection (the pictogram prints it too).
        const level = classification.standardCode === 'EN 13594' ? ppeClass : null
        const words = [...new Set(template.languages.map((language) => LEVEL_WORDS[language] ?? 'Level'))].join(' / ')
        add({
          value: level,
          lines: level ? wrap(`${words} ${level.replace(/KP$/, ' KP')}`) : [],
          graphic: null,
          placeholder: false,
          source: { kind: covered ? 'CERTIFICATE' : 'STYLE', words: covered ? inIt(`From certificate ${covered.number}: EN 13594 level ${level ?? 'none'}.`, `Dal certificato ${covered.number}: livello EN 13594 ${level ?? 'nessuno'}.`) : inIt(`From style ${style.code}: EN 13594 level ${level ?? 'none'}.`, `Dal modello ${style.code}: livello EN 13594 ${level ?? 'nessuno'}.`), recordType: covered ? 'Certificate' : 'Style', recordId: covered ? covered.id : style.id },
          height: 0,
        })
        break
      }
      case 'origin': {
        // B-W2b-GF2 (G032): the claim's approved words, once per distinct text, in the label's languages.
        const key = template.originClaimKey ?? ''
        const claim = values.originClaim ?? null
        if (claim === null || claim.key !== key) {
          problems.push({ path: 'originClaimKey', ...inWords(`Label ${template.code} r${template.revision} claims an origin with the phrase ${key}, which the phrase library does not hold (Compliance › Phrases): the claim is not printed without its words.`, `L’etichetta ${template.code} r${template.revision} dichiara un’origine con la frase ${key}, che non è nella libreria (Conformità › Frasi): senza le parole non si stampa.`) })
        }
        const missing = template.languages.filter((language) => !claim?.texts.some((entry) => entry.language === language && entry.text))
        if (claim !== null && missing.length > 0) {
          problems.push({ path: `phrases/${key}`, ...inWords(`The origin claim ${key} has no approved words in ${missing.join(', ')}: approve its translation first (Compliance › Phrases).`, `La dichiarazione di origine ${key} non ha parole approvate in ${missing.join(', ')}: prima approva la traduzione (Conformità › Frasi).`) })
        }
        const texts: [string, string][] = []
        for (const entry of claim?.texts ?? []) if (entry.text && !texts.some(([text]) => text === labelLine(entry.text!))) texts.push([labelLine(entry.text), entry.language])
        add({
          value: texts[0]?.[0] ?? null,
          lines: texts.flatMap(([text, language]) => wrap(text, language)),
          graphic: null,
          placeholder: false,
          source: { kind: 'TEMPLATE', words: inIt(`The label's origin claim, the phrase ${key} in its approved words (checked against the routing by the Made in Italy check: D.L. 135/2009 art. 16; L. 350/2003 art. 4(49)).`, `L’origine dichiarata sull’etichetta, la frase ${key} con le parole approvate (il controllo “Made in Italy” la confronta con il ciclo: D.L. 135/2009 art. 16; L. 350/2003 art. 4(49)).`), recordType: 'LabelTemplate', recordId: template.id },
          height: 0,
        })
        break
      }
      case 'gpsrContact': {
        const typed = (template.gpsrContact ?? '').split(/\r?\n/).map((line) => labelLine(line)).filter((line) => line !== '')
        add({
          value: typed.join(', '),
          lines: typed.flatMap((line) => wrap(line)),
          graphic: null,
          placeholder: false,
          source: { kind: 'TEMPLATE', words: inIt('Typed in the label: the GPSR contact, the name with the postal and the electronic address (Reg. (EU) 2023/988 art. 9(6)).', 'Scritto nell’etichetta: il contatto GPSR, il nome con l’indirizzo postale e quello elettronico (Reg. (EU) 2023/988 art. 9(6)).'), recordType: 'LabelTemplate', recordId: template.id },
          height: 0,
        })
        break
      }
      case 'qr': {
        const qr = values.qr ?? null
        if (!values.sample && (qr === null || qr.address === null)) {
          problems.push({ path: 'qr', ...inWords(`Label ${template.code} r${template.revision} carries a QR to the public DoC page, but no address is known for this label: it is not printed without one.`, `L’etichetta ${template.code} r${template.revision} ha un QR verso la pagina pubblica, ma l’indirizzo non è noto: senza non si stampa.`) })
        }
        add(
          qr !== null && qr.address !== null
            ? {
                value: qr.address,
                lines: wrap(qr.printed ?? ''),
                graphic: null,
                placeholder: false,
                source: {
                  kind: qr.kind === 'BATCH' ? 'WORK_ORDER' : 'STYLE',
                  words: qr.kind === 'BATCH' ? inIt(`The public DoC page of ${qr.reference ? `work order ${qr.reference}'s` : 'the'} batch: ${qr.address}.`, `La pagina pubblica della dichiarazione del lotto${qr.reference ? ` dell’ordine di lavoro ${qr.reference}` : ''}: ${qr.address}.`) : inIt(`The public DoC page of style ${qr.reference ?? style.code}: ${qr.address}.`, `La pagina pubblica della dichiarazione del modello ${qr.reference ?? style.code}: ${qr.address}.`),
                  recordType: qr.recordType,
                  recordId: qr.recordId,
                },
                height: preset.qr,
              }
            : { value: null, lines: wrap('____-____'), graphic: null, placeholder: true, source: { kind: 'SAMPLE', words: inIt("The batch's public DoC address fills the QR at print (B-W2b-166).", 'Il QR lo riempie alla stampa l’indirizzo pubblico della dichiarazione del lotto.'), recordType: null, recordId: null }, height: preset.qr },
        )
        break
      }
      case 'care': {
        const order = new Map(CARE_CATEGORIES.map((category, index) => [category, index]))
        const known = template.care.filter((entry) => CARE_SYMBOLS[entry.symbol] !== undefined)
        const symbols = [...known]
          .sort((a, b) => order.get(CARE_SYMBOLS[a.symbol]!.category)! - order.get(CARE_SYMBOLS[b.symbol]!.category)!)
          .map((entry) => ({ code: entry.symbol, mark: CARE_SYMBOLS[entry.symbol]!.mark, words: CARE_SYMBOLS[entry.symbol]!.words }))
        const lines = template.languages.flatMap((language) => {
          const texts = known.map((entry) => entry.text?.[language]?.trim() ?? '').filter((text) => text !== '')
          return texts.length > 0 ? wrap(texts.join('; '), language) : []
        })
        add({
          value: symbols.map((symbol) => symbol.code).join(' '),
          lines,
          graphic: { kind: 'CARE', symbols },
          placeholder: false,
          source: { kind: 'TEMPLATE', words: inIt('Typed in the label: the ISO 3758 care symbols (drawn as stand-ins until the licensed artwork, W2b).', 'Scritto nell’etichetta: i simboli di manutenzione ISO 3758 (disegni provvisori, fino a quelli con licenza).'), recordType: 'LabelTemplate', recordId: template.id },
          height: careHeight(symbols.length, inner, preset),
        })
        break
      }
    }
  }
  const sized = blocks.map((block) => ({ ...block, height: block.height + textHeight(block.lines.length) }))
  return { blocks: sized, problems, warnings }
}

/** The width between the margins; that of a 50 mm label where the width is not readable. */
const innerWidth = (template: Pick<LabelContent, 'widthMm' | 'layout'>): number => (hundredthsOf(template.widthMm) ?? 5000) - 2 * LAYOUT_PRESETS[template.layout.preset].margin

const WIDE_WORDS: Readonly<Partial<Record<LabelField, string>>> = { ceMark: 'The CE mark with its number', pictogram: 'The pictogram', qr: 'The QR code', care: 'A care symbol' }

/**
 * How the blocks fit the label: their height (with the gaps) against the height inside the margins, the width of each drawn thing against the width
 * inside them, and the width of a line.
 */
export function fitOf(template: Pick<LabelContent, 'widthMm' | 'heightMm' | 'layout'>, blocks: readonly Pick<RenderedBlock, 'height' | 'field' | 'graphic'>[]): { readonly fit: LabelFit | null; readonly problems: Issue[] } {
  const width = hundredthsOf(template.widthMm)
  const height = hundredthsOf(template.heightMm)
  if (width === null || height === null) return { fit: null, problems: [] }
  const preset = LAYOUT_PRESETS[template.layout.preset]
  const needed = blocks.reduce((sum, block) => sum + block.height, 0) + Math.max(0, blocks.length - 1) * preset.gap
  const available = Math.max(0, height - 2 * preset.margin)
  const chars = charsPerLine(width, template.layout.preset)
  const problems: Issue[] = []
  if (chars < MIN_CHARS_PER_LINE) {
    problems.push({ path: 'widthMm', ...inWords(`At ${mmText(width)} mm wide a line holds ${chars} characters in the ${template.layout.preset.toLowerCase()} layout: make the label at least wide enough for ${MIN_CHARS_PER_LINE}.`, `Larga ${mmText(width)} mm, una riga tiene ${chars} caratteri: allarga l’etichetta, ne servono almeno ${MIN_CHARS_PER_LINE}.`) })
  }
  const inner = innerWidth(template)
  const widest = blocks.map((block) => ({ block, wide: graphicWidth(block, preset, inner) })).filter(({ wide }) => wide > inner).sort((a, b) => b.wide - a.wide)[0]
  if (widest) {
    const { block, wide } = widest
    const what = block.graphic?.kind === 'BARCODE' ? `The bars of ${block.graphic.value}, as narrow as a scanner reads them` : (WIDE_WORDS[block.field] ?? 'The widest part')
    problems.push({ path: 'widthMm', ...inWords(`${what}: ${mmText(wide)} mm wide, and the label has ${mmText(inner)} mm inside its margins. Make the label wider${template.layout.preset === 'COMPACT' ? '' : ', or choose the compact layout'}.`, `${what}: largo ${mmText(wide)} mm, e dentro i margini l’etichetta ha ${mmText(inner)} mm. Allarga l’etichetta${template.layout.preset === 'COMPACT' ? '' : ', o scegli la disposizione compatta'}.`) })
  }
  if (needed > available) {
    problems.push({
      path: 'heightMm',
      ...inWords(`The text is too long for the layout: the label needs ${mmText(needed)} mm of height and has ${mmText(available)} mm inside its margins. Make it taller, choose the compact layout or shorten the texts.`, `Il testo è troppo lungo: servono ${mmText(needed)} mm di altezza e dentro i margini ce ne sono ${mmText(available)}. Alza l’etichetta, scegli la disposizione compatta o accorcia i testi.`),
    })
  }
  return { fit: { widthMm: mmText(width), heightMm: mmText(height), neededMm: mmText(needed), availableMm: mmText(available), charsPerLine: chars, fits: problems.length === 0 }, problems }
}

/** The height a label needs for these blocks, its margins too. */
const heightFor = (template: LabelTemplateFacts, fit: ReturnType<typeof fitOf>): string => mmText(hundredthsOf(fit.fit!.neededMm)! + 2 * LAYOUT_PRESETS[template.layout.preset].margin)
const tooShort = (template: LabelTemplateFacts, neededMm: string): Issue => ({
  path: 'heightMm',
  ...inWords(`This label is too short to say its fibres and the measures of the body in each language (${template.languages.join(', ')}): it says them once, as before. A country asks for its own language (Reg. (EU) 1007/2011 art. 16(3)): make a new version, at least ${neededMm} mm high.`, `Questa etichetta è troppo bassa per dire le fibre e le misure del corpo in ogni lingua (${template.languages.join(', ')}): le dice una volta sola, come prima. Un paese chiede la sua lingua (Reg. (UE) 1007/2011 art. 16(3)): fai una nuova versione, alta almeno ${neededMm} mm.`),
})

/**
 * The blocks and how they fit. A label that is in use since before each language said its fibres may be too short for the longer lines: it keeps
 * printing as it did, so that no work stops, and says what is to be done. A new one, or a new version, is only taken into use when all of it fits.
 */
function builtFor(template: LabelTemplateFacts, values: LabelValues): { readonly built: Built; readonly fit: ReturnType<typeof fitOf>; readonly saysOnce: { readonly neededMm: string } | null } {
  const built = buildBlocks(template, values)
  const fit = fitOf(template, built.blocks)
  const short = ({ problems }: ReturnType<typeof fitOf>): boolean => problems.some(({ path }) => path === 'heightMm')
  if (template.status !== 'ACTIVE' || !short(fit)) return { built, fit, saysOnce: null }
  const before = buildBlocks(template, values, true)
  const fits = fitOf(template, before.blocks)
  if (short(fits)) return { built, fit, saysOnce: null }
  const neededMm = heightFor(template, fit)
  return { built: { ...before, warnings: [...before.warnings, tooShort(template, neededMm)] }, fit: fits, saysOnce: { neededMm } }
}

/** The label of one cell: the blocks, where each value came from, and every problem that stops a garment label. */
export function renderLabel(template: LabelTemplateFacts, values: LabelValues): RenderedLabel {
  const { built, fit, saysOnce } = builtFor(template, values)
  const problems: Issue[] = [...template.storedProblems, ...contentProblems(template), ...styleProblems(template, values.style)]
  const warnings: Issue[] = [...styleWarnings(template, values.style), ...built.warnings]
  if (template.styleId !== null && template.styleId !== values.style.id) {
    problems.push({ path: 'styleId', ...inWords(`Label ${template.code} r${template.revision} is another style's label, not style ${values.style.code}'s.`, `L’etichetta ${template.code} r${template.revision} è di un altro modello, non di ${values.style.code}.`) })
  }
  if (values.certificate?.outcome === 'refused') {
    const cell = values.colourway && values.size ? `${values.colourway.code} ${sizeShown(values.size.code)}` : 'this cell'
    problems.push({
      path: 'certificate',
      message: values.certificate.held ? `The garment label of ${cell} of style ${values.style.code} is not printed yet: ${values.certificate.reasons.join(' ')}` : `No valid certificate covers ${cell} of style ${values.style.code} on ${values.certificate.date}: its garment label is not printed (Reg. (EU) 2016/425 art. 17). ${values.certificate.reasons.join(' ')}`.trim(),
    })
  }
  if (template.status !== 'ACTIVE') {
    const message = `Label ${template.code} r${template.revision} is ${template.status}: garment labels print only from an ACTIVE label.`
    if (values.sample) warnings.push({ path: 'status', message })
    else problems.push({ path: 'status', message })
  }
  const missing = [...new Set(values.marketLanguages)].filter((language) => !template.languages.includes(language))
  if (missing.length > 0) {
    problems.push({
      path: 'languages',
      ...inWords(`The buyer's market needs ${missing.join(', ')}; the label prints ${template.languages.join(', ') || 'no language'}: add ${missing.length === 1 ? 'it' : 'them'} (Reg. (EU) 1007/2011 art. 16(3); Reg. (EU) 2016/425 art. 8(7)).`, `Il mercato del cliente vuole ${missing.join(', ')}; l’etichetta stampa ${template.languages.join(', ') || 'nessuna lingua'}: aggiungi ${missing.length === 1 ? 'la lingua che manca' : 'le lingue che mancano'}.`),
    })
  }
  const bare = values.lacksFibres && values.lacksFibres.parts.length > 0 ? { parts: values.lacksFibres.parts, materials: values.lacksFibres.materials } : null
  if (bare && !values.lacksFibres!.without) {
    problems.push({ path: 'fibres', ...inWords(`The label names no fibres for: ${bare.parts.map((part) => COMPONENT_WORDS[part].en).join(', ')}. The law asks for them on textile parts (Reg. (EU) 1007/2011).`, 'Per alcune parti in tessuto l’etichetta non indica le fibre: la legge le chiede.') })
  }
  problems.push(...built.problems, ...fit.problems)
  return {
    template: { id: template.id, code: template.code, revision: template.revision, status: template.status, name: template.name },
    sample: values.sample,
    banner: values.sample ? SAMPLE_BANNER : [],
    preset: template.layout.preset,
    languages: template.languages,
    blocks: built.blocks,
    fit: fit.fit,
    problems,
    warnings,
    printable: problems.length === 0,
    missingLanguages: missing,
    saysOnce,
    openMeasures: openMeasures(values.size?.bodyMeasures ?? null),
    lacksFibres: bare,
    ...(({ again, lacks }) => ({ measuredAgain: again, lacksMeasures: lacks }))(values.size?.toMeasure ? personOnLabel(classificationOf(values.style).standardCode, values.size.person ?? []) : { again: null, lacks: [] }),
  }
}

// ---- activation ---------------------------------------------------------------------------------------------------------------

/** A stand-in style for a shared template's checks: PPE category II, EN 17092-3, so the probe prints every PPE field. */
const PROBE_STYLE = (template: LabelTemplateFacts): LabelStyle => ({
  id: '00000000-0000-4000-8000-000000000000',
  code: 'XXXXXXXXXXXXXXXXXXXXXXXX',
  name: 'Xxxxxxxxxxxxxxxxxxxxxxxx',
  productType: 'JACKET',
  ppeCategory: template.layout.notifiedBodyNumber ? 'CATEGORY_III' : 'CATEGORY_II',
  ppeStandard: 'EN 17092-3:2020',
  ppeClass: 'AA',
  brandPartyId: template.makerPartyId,
  companyId: template.companyId,
})

/** All that a size says of the body on a garment label: a label with room for these has room for every size. */
export const EVERY_MEASURE: LabelBodyMeasures = Object.freeze({
  chest: { min: '100', max: '104', unit: 'cm' },
  height: { min: '176', max: '182', unit: 'cm' },
  waist: { min: '100', max: '104', unit: 'cm' },
})

/** Values of typical length for the fit check when no cell is given: what a garment label of the style would print. */
export function probeValues(style: LabelStyle, date: BusinessDate): LabelValues {
  return {
    style,
    colourway: { id: style.id, code: 'XXX', name: 'Xxxxxxxxxx' },
    size: { code: '52', label: '52 (L)', scaleId: style.id, scaleCode: 'XXXXXXXX', bodyMeasures: EVERY_MEASURE },
    certificate: null,
    identification: { kind: style.tracking ?? 'BATCH', value: usualNumber(style), recordType: null, recordId: null, reference: null },
    manufactured: { date, recordType: 'WorkOrder', recordId: style.id, reference: 'XX-00000' },
    date,
    sample: true,
    marketLanguages: [],
  }
}

/**
 * Every problem that keeps the template from ACTIVE: its stored data, its content, the style it is for (a shared
 * template: the checks a style needs are made when a style revision names it), and whether its content fits the label
 * with values of typical length: the number as the garments of the style get it, so that no label is active that can never print one (`numberLike`:
 * of a shared template, whose style nobody knows yet).
 */
export function activationProblems(template: LabelTemplateFacts, style: LabelStyle | null, date: BusinessDate, numberLike?: string): Issue[] {
  const { fit } = builtFor(template, usualLabel(template, style, date, numberLike))
  return [...template.storedProblems, ...contentProblems(template), ...(style ? styleProblems(template, style) : []), ...fit.problems]
}

/**
 * A label in use that has no room for all it should say in each of its languages, whatever garment it is printed for: said on its own page and in
 * the list, so that the office hears it whoever prints. Null: it has room, it is not in use (then activation asks), or it is too short for its old
 * words too: then it prints nothing, and its problem says so.
 */
export function roomWarning(template: LabelTemplateFacts, style: LabelStyle | null, date: BusinessDate): Issue | null {
  if (template.status !== 'ACTIVE' || activationProblems(template, style, date).some(({ path }) => path === 'heightMm')) return null
  const draft = { ...template, status: 'DRAFT' as const }
  const { fit } = builtFor(draft, usualLabel(draft, style, date))
  return fit.problems.some(({ path }) => path === 'heightMm') ? tooShort(template, heightFor(template, fit)) : null
}

/** What a label usually prints for this style: values of typical length. */
function usualLabel(template: LabelTemplateFacts, style: LabelStyle | null, date: BusinessDate, numberLike?: string): LabelValues {
  const usual = probeValues(style ?? { ...PROBE_STYLE(template), ...(numberLike === undefined ? {} : { numberLike }) }, date)
  // A label in use was taken into use when only two were asked: it is not called broken today for the third (`roomWarning` says it).
  const values: LabelValues = template.status === 'ACTIVE' && usual.size ? { ...usual, size: { ...usual.size, bodyMeasures: { chest: EVERY_MEASURE.chest!, height: EVERY_MEASURE.height! } } } : usual
  // B-W2b-GF2: an origin claim of typical length ("Made in Italy" and a translation) takes its room in the fit check.
  return template.originClaimKey ? { ...values, originClaim: { key: template.originClaimKey, texts: template.languages.slice(0, 2).map((language, index) => ({ language, text: index === 0 ? 'Xxxx xx Xxxxx' : 'Xxxxxxxxx xx Xxxxxx' })) } } : values
}
