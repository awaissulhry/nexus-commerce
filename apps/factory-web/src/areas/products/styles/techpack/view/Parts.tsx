'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { AlertTriangle, ArrowRight, ChevronRight, Droplet, FileText, History, Image as ImageIcon, Info, Layers, ListChecks, Package, Pencil, Route, Ruler, Shield, Tag as TagIcon } from 'lucide-react'
import { Banner, KeyValue, SummaryTable } from '@nexus/ui/components'
import { Button, FilterChip } from '@nexus/ui/primitives'
import type { TechPackSection } from '@nexus/factory-domain/product/techpack/rules'
import { isOneSize, standardWord } from '@nexus/factory-domain/product/sheet/paper'
import { departmentByName, type Department } from '../../../../../lib/department/model'
import { DeptFlag } from '../../../../../lib/department/view/DeptFlag'
import { formatDate, formatDateTime } from '../../../../../lib/i18n/format'
import { historyDetail, historyRowsOf, historyWhat, historyWhen, historyWho } from '../../versions/history-model'
import { useProductWords } from '../../record/product-words'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { Quiet, Section, type SectionTone } from '../../../../../lib/record-sections/Kit'
import { isCertifiedPart } from '../../bom/materials-model'
import { pictureSrc } from '../../record/gallery/gallery-model'
import { PinStage } from '../../record/gallery/view/PinStage'
import type { TechPackView } from '../api'
import {
  bomLines,
  ceCertificateOf,
  isMadeToMeasure,
  isProtective,
  leathersOf,
  madeForWords,
  minutesOf,
  PART_EDIT,
  percentOf,
  pictureOfView,
  toleranceText,
  whoBringsWords,
  ZONE_PROPOSAL,
  ZONES_OF,
  type Go,
  type PartFacts,
  type TechFacts,
  type Words,
} from '../facts'
import { NS } from '../model'
import { goHref, mayGo, useWhereWords } from './doors'
import type { TechPackTabActions, TechPackTabModel } from './TechPackTabView'

/** Each part's mark (prototype TECH_PARTS): its icon and its tone; yellow when it has a gap. */
const MARK: Readonly<Record<TechPackSection, { icon: ReactNode; tone: SectionTone }>> = {
  COVER: { icon: <FileText />, tone: 'slate' },
  SKETCHES: { icon: <ImageIcon />, tone: 'pink' },
  ARTWORK: { icon: <TagIcon />, tone: 'violet' },
  BOM: { icon: <Layers />, tone: 'blue' },
  COLOURWAYS: { icon: <Droplet />, tone: 'orange' },
  SIZE_SPEC: { icon: <Ruler />, tone: 'blue' },
  CONSTRUCTION: { icon: <Route />, tone: 'orange' },
  PROTECTION: { icon: <Shield />, tone: 'emerald' },
  LABELS: { icon: <Package />, tone: 'yellow' },
  COMPLIANCE: { icon: <ListChecks />, tone: 'emerald' },
  REVISION_LOG: { icon: <History />, tone: 'slate' },
}

/** A gap's words: a logo row's gap names what it lacks ("no place and no size") in the page's language. */
export function useGapWords(): (words: Words) => string {
  const t = useT(NS)
  return (words) => {
    if (words.key.startsWith('techpack.face.gap.logo')) {
      const what = String(words.params?.['what'] ?? '')
        .split('+')
        .filter(Boolean)
        .map((entry) => t(`techpack.face.gap.what.${entry}`))
      return t(words.key, { ...words.params, what: what.join(t('techpack.face.gap.and')) })
    }
    return t(words.key, words.params)
  }
}

/**
 * owr-s4-14c (look round 2 TP-1 c; prototype techpack.js:94 `${qWord(r.q)} ${r.u}`) — a unit in the words the Materials tab says ("ft²",
 * "m²", "pcs": the `products` catalogue's `uom.*`), ONE formatter for both; a unit the catalogue does not know: its code in small letters.
 */
export function useProductUnit(): (uom: string | null | undefined) => string {
  const tp = useT('products')
  return (uom) => {
    if (!uom) return ''
    const key = `uom.${uom.toUpperCase()}`
    const words = tp(key)
    return words === key ? uom.toLowerCase() : words
  }
}

/**
 * owr-s4-14c (look round 2 TP-1 a, TP-4; prototype techpack.js:106 `{ t:deptWord(d), tone, icon }`, :136 `techCell` → `<span class="flag
 * t-<tone>">{icon}{short name}</span>`) — a step's department as the design's flag: the factory's department the copy names (by its name,
 * in the page's language) with its tone, icon and SHORT name ("Quality", never "Quality check"); a name no department has ("Outside"):
 * a slate flag with that name.
 */
function StepDept({ name, departments }: { name: string; departments: readonly Department[] }) {
  const dept = departmentByName(departments, name) ?? ({ no: 0, tone: 'slate', icon: '', name, shortName: name } satisfies Department)
  return <DeptFlag dept={dept} />
}

/** The 11 parts of the copy in the design's order (prototype techPartCard), each a section of the kit. */
export function Parts({ copy, facts, model, actions }: { copy: TechPackView; facts: TechFacts; model: TechPackTabModel; actions?: TechPackTabActions }) {
  return (
    <>
      {facts.parts.map((part, index) => (
        <Part key={part.section} index={index} part={part} copy={copy} model={model} actions={actions} />
      ))}
    </>
  )
}

function Part({ index, part, copy, model, actions }: { index: number; part: PartFacts; copy: TechPackView; model: TechPackTabModel; actions?: TechPackTabActions }) {
  const t = useT(NS)
  const gapWords = useGapWords()
  const where = useWhereWords()
  const mark = MARK[part.section]
  const title = t('techpack.face.part.title', { n: index + 1, title: t(`techpack.face.part.${part.section}`) })
  const id = `tp-part-${part.section.toLowerCase()}`
  if (part.held) return <Section id={id} icon={mark.icon} tone="slate" title={title} answer={t('techpack.face.held')}>{null}</Section>
  const edit = PART_EDIT[part.section]
  const button = <PartButton key="edit" go={edit} label={'window' in edit ? where(edit) : part.section === 'REVISION_LOG' ? where(edit) : t('techpack.face.editOn', { tab: where(edit) })} model={model} actions={actions} />
  const answer = part.answer ? `${t(part.answer.key, part.answer.params)}${part.zones ? ` ${t(part.zones.key, part.zones.params)}` : ''}` : undefined
  return (
    <Section id={id} icon={mark.icon} tone={part.miss.length > 0 ? 'yellow' : mark.tone} count={part.count} title={title} answer={answer} buttons={[button]}>
      <PartBody part={part} copy={copy} model={model} actions={actions} />
      {part.warn ? (
        <Banner tone="warning" title={t(part.warn.key, part.warn.params)} />
      ) : null}
      {part.miss.map((gap) => (
        <div key={`${gap.words.key}|${JSON.stringify(gap.words.params ?? {})}`} className="fw-tf-miss">
          <AlertTriangle size={15} aria-hidden />
          <span className="fw-tf-miss-w">
            <b>{t('techpack.face.missing')}</b> {gapWords(gap.words)}
          </span>
          <PartButton go={gap.go} label={where(gap.go)} model={model} actions={actions} quiet />
        </div>
      ))}
    </Section>
  )
}

/** A part's door: "Edit on {tab}" (a link to the tab; owr-s4-11 TP-1: its chevron AFTER the word, the design's sbtnEnd), Pins… /
 *  Logos… (its window), only for who may go there; else nothing. */
function PartButton({ go, label, model, actions, quiet }: { go: Go; label: string; model: TechPackTabModel; actions?: TechPackTabActions; quiet?: boolean }) {
  if (!mayGo(go, model)) return null
  const href = goHref(go, model)
  if (href)
    return (
      <Button size="sm" variant={quiet ? 'quiet' : 'secondary'} asChild>
        <Link href={href}>
          {label} <ChevronRight size={13} aria-hidden />
        </Link>
      </Button>
    )
  return (
    <Button size="sm" variant={quiet ? 'quiet' : 'secondary'} onClick={() => ('window' in go && go.window === 'pins' ? actions?.onPins?.(null) : actions?.onLogos?.())}>
      <Pencil size={13} aria-hidden /> {label}
    </Button>
  )
}

function PartBody({ part, copy, model }: { part: PartFacts; copy: TechPackView; model: TechPackTabModel; actions?: TechPackTabActions }) {
  switch (part.section) {
    case 'COVER':
      return <Cover copy={copy} model={model} />
    case 'SKETCHES':
      return <Pictures copy={copy} model={model} />
    case 'ARTWORK':
      return <Logos copy={copy} />
    case 'BOM':
      return <Materials copy={copy} />
    case 'COLOURWAYS':
      return <Colours copy={copy} model={model} />
    case 'SIZE_SPEC':
      return <Sizes copy={copy} model={model} />
    case 'CONSTRUCTION':
      return <HowMade copy={copy} model={model} />
    case 'PROTECTION':
      return <Protection copy={copy} model={model} />
    case 'LABELS':
      return <Labels copy={copy} model={model} />
    case 'COMPLIANCE':
      return <Compliance copy={copy} model={model} />
    case 'REVISION_LOG':
      return <Log copy={copy} model={model} />
  }
}

// ---- 1 Cover ------------------------------------------------------------------------------------------------------------------

function Cover({ copy, model }: { copy: TechPackView; model: TechPackTabModel }) {
  const t = useT(NS)
  const tp = useT('products')
  const locale = useLocale()
  const style = model.style
  const front = model.pictures.find((picture) => picture.view === 'FRONT') ?? null
  const src = front ? pictureSrc(front) : null
  const madeFor = madeForWords(copy)
  // owr-s4-15b (look round 3 C4; design prod.js:243 "One size"): a one-size scale's code is said "One size" (factory-domain sheet/paper isOneSize).
  const sizes = isMadeToMeasure(style) ? t('techpack.face.cover.mtm') : style.sizes.length === 0 ? t('techpack.face.cover.notChosen') : style.sizes.length === 1 ? (isOneSize(style.sizes[0]!) ? tp('list.oneSize') : style.sizes[0]!) : t('techpack.face.cover.sizesRange', { from: style.sizes[0]!, to: style.sizes[style.sizes.length - 1]! })
  const leathers = leathersOf(copy)
  // owr-s4-15b (look round 3 TP-5 b / C4; design techpack.js:79 `p.leathers.join(' or ') || (prot ? 'Not chosen yet' : 'Fabric')`): the ONE
  // main material of the copy (the sheet's, the Overview's, the gate's); none: "Not chosen yet" for a protective product, else "Fabric".
  const material = leathers.length > 0 ? leathers.join(t('techpack.face.cover.or')) : isProtective(style) ? t('techpack.face.cover.notChosen') : t('techpack.face.cover.fabric')
  // owr-s4-14c (TP-1 d; prototype techpack.js:80 `['Name', p.name]`): the product's name — the band's, for every reader — never the
  // copy's text name of a language (the style texts' "name", the customer's name of it).
  const items = [
    { label: t('techpack.face.cover.name'), value: model.styleName },
    ...(copy.style.code ? [{ label: t('techpack.face.cover.code'), value: copy.style.code }] : []),
    // owr-s4-15b (C4): the type word of every place — the product type's name, else the kind (factory-domain sheet/paper typeWordOf).
    { label: t('techpack.face.cover.type'), value: copy.style.productTypeName?.trim() || tp(`productType.${copy.style.productType}`) },
    { label: t('techpack.face.cover.revision'), value: copy.revision.status === 'DRAFT' ? t('techpack.face.cover.revisionDraft', { revision: copy.revision.revision }) : String(copy.revision.revision) },
    { label: t('techpack.face.cover.madeFor'), value: t(madeFor.key, madeFor.params) },
    { label: t('techpack.face.cover.sizes'), value: sizes },
    { label: t('techpack.face.cover.material'), value: material },
    // owr-s4-15b (C4; design techpack.js:80 `${p.ce} · EN 17092`, prod.js:142 the sheet): the standard without its part and edition, as the sheet.
    ...(isProtective(style) ? [{ label: t('techpack.face.cover.ce'), value: style.ppeClass ? (standardWord(style.ppeStandard) ? t('techpack.face.cover.ceValue', { class: style.ppeClass, standard: standardWord(style.ppeStandard)! }) : style.ppeClass) : t('techpack.face.cover.notChosen') }] : []),
    { label: t('techpack.face.cover.lastPdf'), value: model.lastPdf ? t('techpack.face.cover.lastPdfValue', { label: model.lastPdf.label, time: formatDateTime(model.lastPdf.createdAt, { locale }) }) : t('techpack.face.cover.noPdf') },
  ]
  return (
    <div className="fw-tf-cover">
      <span className="fw-tf-cpic">{src ? <img src={src} alt={t('techpack.face.cover.picture', { name: model.styleName })} /> : null}</span>
      <KeyValue className="fw-tf-kv" items={items} />
    </div>
  )
}

// ---- 2 Pictures with pins -----------------------------------------------------------------------------------------------------

function Pictures({ copy, model }: { copy: TechPackView; model: TechPackTabModel }) {
  const t = useT(NS)
  return (
    <div className="fw-tf-pics">
      {(['FRONT', 'BACK'] as const).map((side) => {
        const picture = pictureOfView(copy, side)
        const look = model.pictures.find((entry) => entry.view === side) ?? null
        const pins = (picture?.callouts ?? []).map((pin) => ({ key: String(pin.n), n: pin.n, x: percentOf(pin.x), y: percentOf(pin.y), text: pin.text }))
        const marks = (copy.artwork ?? []).filter((row) => row.place?.view === side).map((row) => ({ letter: row.letter, x: row.place!.x, y: row.place!.y }))
        const word = t(`techpack.face.pics.${side}`)
        return (
          <div key={side} className="fw-tf-fig">
            <PinStage src={look ? pictureSrc(look) : null} alt={t('techpack.face.pics.alt', { side: word })} pins={pins} marks={marks} />
            <div className="fw-tf-figt">
              <div className="fw-tf-figh">
                <b>{word}</b>
                {/* owr-s4-11 (TP-1): the count stands also at 0, as the design's "Front 0" (the kit's SectionCount hides a 0). */}
                <span className="fw-sec-n">{pins.length}</span>
              </div>
              {!picture ? (
                <Quiet>{t(`techpack.face.pics.noPicture.${side}`)}</Quiet>
              ) : pins.length ? (
                <ol className="fw-tf-pinlist">
                  {pins.map((pin) => (
                    <li key={pin.key}>
                      <span className="fw-tf-no">{pin.n}</span>
                      <span className={pin.text.trim() ? undefined : 'fw-tf-muted'}>{pin.text.trim() || t('techpack.face.pics.noWords')}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <Quiet>{t(`techpack.face.pics.noPin.${side}`)}</Quiet>
              )}
              {marks.length ? (
                <p className="fw-tf-marks">
                  {marks.map((mark) => (
                    <span key={mark.letter} className="fw-tf-mk">
                      {mark.letter}
                    </span>
                  ))}{' '}
                  {t(marks.length === 1 ? 'techpack.face.pics.marksOne' : 'techpack.face.pics.marksMany')}
                </p>
              ) : null}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ---- 3 Logos and artwork ------------------------------------------------------------------------------------------------------

/** A logo place in the page's words (the server's place key), else the server's own words. */
export function usePlaceWords(): (place: { key: string; words: string } | null) => string | null {
  const t = useT(NS)
  return (place) => {
    if (!place) return null
    const key = `techpack.face.place.${place.key}`
    const words = t(key)
    return words === key ? place.words : words
  }
}

function Logos({ copy }: { copy: TechPackView }) {
  const t = useT(NS)
  const placeWords = usePlaceWords()
  const rows = copy.artwork ?? []
  if (rows.length === 0) return null
  return (
    <SummaryTable
      label={t('techpack.face.part.ARTWORK')}
      stackOnPhone
      columns={[t('techpack.face.logos.col.logo'), t('techpack.face.logos.col.where'), t('techpack.face.logos.col.size'), t('techpack.face.logos.col.how'), t('techpack.face.logos.col.colour')]}
      align={['left', 'left', 'left', 'left', 'left']}
      rows={rows.map((row) => ({
        id: row.letter,
        cells: [
          <b key="l">{`${row.letter} · ${row.name?.trim() || t('techpack.face.logos.noName')}`}</b>,
          placeWords(row.place) ?? t('techpack.face.logos.noPlace'),
          row.widthMm !== null && row.heightMm !== null ? t('techpack.face.logos.sizeValue', { w: row.widthMm, h: row.heightMm }) : t('techpack.face.logos.noSize'),
          t(`techpack.face.logos.method.${row.method}`),
          <span key="c" className="fw-tf-w">{row.colourRef?.trim() || '—'}</span>,
        ],
      }))}
    />
  )
}

// ---- 4 Materials --------------------------------------------------------------------------------------------------------------

function Materials({ copy }: { copy: TechPackView }) {
  const t = useT(NS)
  const unit = useProductUnit()
  const lines = bomLines(copy)
  if (lines.length === 0) return null
  const factory = copy.audience === 'INTERNAL'
  const part = (section: string) => {
    const key = `techpack.bomSection.${section}`
    const words = t(key)
    return words === key ? section : words
  }
  return (
    <SummaryTable
      label={t('techpack.face.part.BOM')}
      stackOnPhone
      columns={[t('techpack.face.mats.col.material'), t('techpack.face.mats.col.part'), t('techpack.face.mats.col.forOne'), ...(factory ? [t('techpack.face.mats.col.who')] : [])]}
      align={['left', 'left', 'left', 'left']}
      rows={lines.map((line) => {
        const who = whoBringsWords(line)
        return {
          id: line.id,
          // owr-s4-14c (TP-1 c; techpack.js:94 `${r.ce ? ' · CE part' : ''}`): "· CE part" after a material a certificate covers as a part
          // (owr-buildc-ce: THE mark, the line's certifiedPart — the Materials tab's and "Parts of the certificate"'s one rule).
          cells: [<b key="m">{isCertifiedPart(line) ? t('techpack.face.mats.cePart', { name: line.material.name }) : line.material.name}</b>, line.placement ?? part(line.section), `${line.qty} ${unit(line.uom)}`.trim(), ...(factory ? [<span key="w" className="fw-tf-w">{t(who.key, who.params)}</span>] : [])],
        }
      })}
    />
  )
}

// ---- 5 Colours ----------------------------------------------------------------------------------------------------------------

function Colours({ copy, model }: { copy: TechPackView; model: TechPackTabModel }) {
  const t = useT(NS)
  const colourways = (copy.colourways ?? []).filter((entry) => entry.status === 'ACTIVE')
  const [chosen, setChosen] = useState<string | null>(null)
  if (colourways.length === 0) return null
  const colourway = colourways.find((entry) => entry.code === chosen) ?? colourways[0]!
  // The colourway's own colour first (its shade from the product's read), then the colours its colour lines take (each once): Main ·
  // Second · Third colour. A line colour's shade is not in the copy: its tile says so (dashed), never a made-up colour.
  const own = model.style.colourways.find((entry) => entry.code === colourway.code)?.colour ?? null
  const swatches = [
    ...(colourway.colour ? [{ name: colourway.colour.name, reference: colourway.colour.reference ?? colourway.colour.code, hex: own?.hex ?? null }] : []),
    ...colourway.colours.filter((entry) => entry.used && entry.colour).map((entry) => ({ name: entry.colour!.name, reference: entry.colour!.code, hex: null as string | null })),
  ]
    .filter((entry, index, all) => all.findIndex((other) => other.reference === entry.reference) === index)
    .slice(0, 3)
  const labels = ['techpack.face.cols.main', 'techpack.face.cols.second', 'techpack.face.cols.third']
  return (
    <div className="fw-tf-cols">
      {colourways.length > 1 ? (
        <span className="fw-tf-pills" role="group" aria-label={t('techpack.face.cols.pick')}>
          {colourways.map((entry) => (
            <FilterChip key={entry.id} pressed={entry.id === colourway.id} onClick={() => setChosen(entry.code)}>
              {`${entry.code} · ${entry.name}`}
            </FilterChip>
          ))}
        </span>
      ) : null}
      {swatches.length ? (
        <div className="fw-tf-sws">
          {swatches.map((swatch, index) => (
            <span key={swatch.reference} className="fw-tf-sw">
              <i className={swatch.hex ? undefined : 'is-unknown'} style={swatch.hex ? { background: swatch.hex } : undefined} aria-hidden />
              <span>
                <b>{t(labels[index]!)}</b>
                <small>{`${swatch.name} · ${swatch.reference}`}</small>
              </span>
            </span>
          ))}
        </div>
      ) : colourways.length > 1 ? (
        // owr-buildc-f12 (W13): one colourway's empty state is the part's "Missing: No colour is named" line (facts.ts); with several,
        // the chosen one still says it has none.
        <Quiet>{t('techpack.face.cols.noColour')}</Quiet>
      ) : null}
    </div>
  )
}

// ---- 6 Sizes ------------------------------------------------------------------------------------------------------------------

function Sizes({ copy, model }: { copy: TechPackView; model: TechPackTabModel }) {
  const t = useT(NS)
  const spec = copy.sizeSpec
  // owr-buildc-f12 (W13): no size table is the part's "Missing: The size table is empty" line (facts.ts), never a quiet sentence beside it.
  if (!spec || spec.points.length === 0) return null
  if (isMadeToMeasure(model.style)) {
    return (
      <SummaryTable
        label={t('techpack.face.part.SIZE_SPEC')}
        stackOnPhone
        columns={[t('techpack.face.sizes.col.point'), t('techpack.face.sizes.col.howTo'), t('techpack.face.sizes.col.tolerance')]}
        align={['left', 'left', 'right']}
        rows={spec.points.map((point) => ({ id: point.code, cells: [<b key="p">{point.name}</b>, <span key="h" className="fw-tf-w">{point.howTo ?? '—'}</span>, toleranceUnit(toleranceText(point.values.find((value) => value !== null)), point.unit)] }))}
      />
    )
  }
  const baseIndex = spec.sizes.indexOf(spec.baseSize)
  return (
    <div className="fw-tf-c3">
      <SummaryTable
        label={t('techpack.face.part.SIZE_SPEC')}
        stackOnPhone
        columns={[t('techpack.face.sizes.col.point'), ...spec.sizes.map((size) => (size === spec.baseSize ? t('techpack.face.sizes.col.base', { size }) : size)), t('techpack.face.sizes.col.tolerance')]}
        align={['left', ...spec.sizes.map(() => 'right' as const), 'right']}
        rows={spec.points.map((point) => ({
          id: point.code,
          cells: [<b key="p">{point.name}</b>, ...point.values.map((value) => value?.nominal ?? '—'), toleranceText(point.values[baseIndex] ?? point.values.find((value) => value !== null))],
        }))}
      />
    </div>
  )
}

const toleranceUnit = (text: string, unit: string): string => (text === '—' ? text : `${text} ${unit.toLowerCase()}`)

// ---- 7 How it is made -------------------------------------------------------------------------------------------------------------

function HowMade({ copy, model }: { copy: TechPackView; model: TechPackTabModel }) {
  const t = useT(NS)
  const departments = model.departments ?? []
  const steps = copy.construction?.steps ?? []
  if (steps.length === 0) return null
  // owr-s4-14c (TP-4; techpack.js:151): the customer's copy — the step names as the departments' toned flags, an arrow between.
  if (copy.audience === 'BRAND')
    return (
      <div className="fw-tf-steps">
        {steps.map((step, index) => (
          <span key={step.seq} className="fw-tf-step">
            {index > 0 ? <ArrowRight size={13} aria-hidden /> : null}
            <StepDept name={step.department ?? step.name} departments={departments} />
          </span>
        ))}
      </div>
    )
  const minutes = minutesOf(copy)
  return (
    <>
      <div className="fw-tf-route">
        <SummaryTable
          label={t('techpack.face.part.CONSTRUCTION')}
          stackOnPhone
          columns={[t('techpack.face.route.col.step'), t('techpack.face.route.col.department'), t('techpack.face.route.col.what'), ...(minutes !== null ? [t('techpack.face.route.col.minutes')] : [])]}
          align={['left', 'left', 'left', 'right']}
          rows={steps.map((step, index) => ({
            id: String(step.seq),
            // owr-s4-14c (TP-1 a; techpack.js:107): the Department column is the department's toned flag (icon + short name), never a grey pill.
            cells: [<b key="s" className="fw-tf-nowrap">{t('techpack.face.route.stepN', { n: index + 1 })}</b>, step.department ? <StepDept key="d" name={step.department} departments={departments} /> : '—', <span key="w" className="fw-tf-w">{step.name}</span>, ...(minutes !== null ? [step.standardMinutes ?? '—'] : [])],
          }))}
        />
      </div>
      {copy.audience === 'INTERNAL' && minutes === null ? (
        <p className="fw-tf-note">
          <Info size={14} aria-hidden /> {t('techpack.face.route.noMinutes')}
        </p>
      ) : null}
    </>
  )
}

// ---- 8 Panels and protection ------------------------------------------------------------------------------------------------------

function Protection({ copy, model }: { copy: TechPackView; model: TechPackTabModel }) {
  const t = useT(NS)
  if (!isProtective(model.style)) return null
  const type = model.style.productType
  const placements = copy.protection?.placements ?? []
  const zones = ZONES_OF[type] ?? [...new Set(placements.map((entry) => entry.pocket))]
  const proposal = ZONE_PROPOSAL[type]
  return (
    <>
      <h3 className="fw-tf-cap">{t('techpack.face.prot.capPlaces')}</h3>
      <SummaryTable
        label={t('techpack.face.prot.capPlaces')}
        stackOnPhone
        columns={[t('techpack.face.prot.col.place'), t('techpack.face.prot.col.protector')]}
        align={['left', 'left']}
        rows={zones.map((zone) => {
          const placed = placements.filter((entry) => entry.pocket === zone)
          return { id: zone, cells: [<b key="z">{t(`techpack.face.prot.pocket.${zone}`)}</b>, placed.length ? placed.map((entry) => t('techpack.face.prot.protector', { name: entry.protector.name, level: entry.level })).join('; ') : t('techpack.face.prot.none')] }
        })}
      />
      {proposal ? (
        <>
          <h3 className="fw-tf-cap">{t('techpack.face.prot.capZones')}</h3>
          <SummaryTable
            label={t('techpack.face.prot.capZones')}
            stackOnPhone
            columns={[t('techpack.face.prot.col.zone'), t('techpack.face.prot.col.where'), t('techpack.face.prot.col.needs')]}
            align={['left', 'left', 'left']}
            rows={proposal.map(([zone, where, needs]) => ({ id: zone, cells: [<b key="z">{t(zone)}</b>, <span key="w" className="fw-tf-w">{t(where)}</span>, <span key="n" className="fw-tf-w">{t(needs)}</span>] }))}
          />
          <p className="fw-tf-note">
            <Info size={14} aria-hidden /> {t('techpack.face.prot.proposal')}
          </p>
        </>
      ) : null}
    </>
  )
}

// ---- 9 Labels and packing ---------------------------------------------------------------------------------------------------------

function Labels({ copy, model }: { copy: TechPackView; model: TechPackTabModel }) {
  const t = useT(NS)
  const tp = useT('products') // owr-s4-f11 (walk W10): "One size"
  const unit = useProductUnit()
  const style = model.style
  const leathers = leathersOf(copy)
  // owr-s4-f11 (walk W8; design techpack.js:79 `… || (prot ? 'Not chosen yet' : 'Fabric')`): a product that is not protective is "Fabric".
  const material = leathers.length ? leathers.join(t('techpack.face.cover.or')) : isProtective(style) ? null : t('techpack.face.cover.fabric')
  const packing = (copy.labels?.lines ?? bomLines(copy)).filter((line) => line.section === 'PACKAGING')
  const steps = copy.construction?.steps ?? []
  const last = steps[steps.length - 1]
  const lastDept = last?.department ? departmentByName(model.departments ?? [], last.department) : null
  const items = [
    { label: t('techpack.face.labels.size'), value: isMadeToMeasure(style) ? t('techpack.face.cover.mtm') : style.sizes.length === 1 && isOneSize(style.sizes[0]!) ? tp('list.oneSize') /* owr-s4-f11 (walk W10) */ : style.sizes.length ? t('techpack.face.labels.oneOf', { sizes: style.sizes.join(', ') }) : t('techpack.face.cover.notChosen') },
    { label: t('techpack.face.labels.care'), value: material ? t('techpack.face.labels.careValue', { material }) : t('techpack.face.labels.careNone') },
    ...(isProtective(style)
      ? // owr-s4-14c (TP-1 b; techpack.js:119 "EN 17092 · class AA · Seed Factory A · <name>"): the factory that makes it (maker.ts, as
        // Compliance's "Made by") and the product's name — never the label template's legal maker (the customer on a private label).
        [{ label: t('techpack.face.labels.ce'), value: style.ppeClass ? [style.ppeStandard, t('techpack.face.labels.ceClass', { class: style.ppeClass }), model.factoryName ?? null, model.styleName].filter(Boolean).join(' · ') : t('techpack.face.labels.ceWaits') }]
      : []),
    { label: t('techpack.face.labels.packing'), value: packing.length ? packing.map((line) => `${line.material.name} · ${line.qty} ${unit(line.uom)}`.trim()).join('; ') : t('techpack.face.labels.noPacking') },
    // owr-s4-14c (techpack.js:119 `deptWord(...)`): the last step's department by its SHORT name
    ...(last ? [{ label: t('techpack.face.labels.lastStep'), value: lastDept?.shortName ?? last.department ?? last.name }] : []),
  ]
  return <KeyValue className="fw-tf-kv" items={items} />
}

// ---- 10 Compliance ------------------------------------------------------------------------------------------------------------

function Compliance({ copy, model }: { copy: TechPackView; model: TechPackTabModel }) {
  const t = useT(NS)
  const tp = useT('products')
  const style = model.style
  if (!isProtective(style)) return null
  const documents = copy.compliance?.documents ?? []
  const state = (key: string, fallback: string) => {
    const words = t(key)
    return words === key ? fallback : words
  }
  // owr-buildc-f12 (walk W12; prototype techpack.js:124): P's four rows — Protection class · CE certificate · CE label · Parts of the
  // certificate — then the documents. owr-buildc-ce: the certificate row for every protective product, made to measure too (facts.ts
  // ceCertificateOf reads Compliance's certificateStates); left out only when Compliance is not in the copy.
  const certificate = ceCertificateOf(copy, style)
  const certificateWords =
    certificate === 'WAITS' ? t('techpack.face.comp.waits') : certificate === 'IN_ORDER' ? t('techpack.face.comp.certificateOk') : certificate === 'NONE' ? t('techpack.face.comp.certificateNone') : certificate ? tp(`certStatus.${certificate}`) : null
  const parts = copy.compliance?.certifiedParts
  return (
    <SummaryTable
      label={t('techpack.face.part.COMPLIANCE')}
      stackOnPhone
      columns={[t('techpack.face.comp.col.document'), t('techpack.face.comp.col.state')]}
      align={['left', 'left']}
      rows={[
        { id: 'class', cells: [<b key="c">{t('techpack.face.comp.class', { standard: style.ppeStandard ?? '—' })}</b>, style.ppeClass ? t('techpack.face.comp.classValue', { class: style.ppeClass }) : t('techpack.face.cover.notChosen')] },
        ...(certificateWords ? [{ id: 'certificate', cells: [<b key="c">{t('techpack.face.comp.certificate')}</b>, certificateWords] }] : []),
        { id: 'label', cells: [<b key="c">{t('techpack.face.comp.label')}</b>, style.ppeClass ? t('techpack.face.comp.labelReady') : t('techpack.face.comp.waits')] },
        ...(parts ? [{ id: 'parts', cells: [<b key="c">{t('techpack.face.comp.parts')}</b>, parts.length ? parts.join(', ') : t('techpack.face.comp.noParts')] }] : []),
        ...documents.map((document) => ({
          id: `${document.kind}:${document.language}`,
          cells: [<b key="d">{`${state(`techpack.docKind.${document.kind}`, document.kind)} · ${document.language.toUpperCase()}`}</b>, state(`techpack.docState.${document.state}`, document.words)],
        })),
      ]}
    />
  )
}

// ---- 11 What changed -------------------------------------------------------------------------------------------------------------

function Log({ copy, model }: { copy: TechPackView; model: TechPackTabModel }) {
  const t = useT(NS)
  const locale = useLocale()
  const { say } = useProductWords()
  // owr-s4-15b (look round 3 TP-5 a; design techpack.js:128 part 11 = prodHist without a money line or a PDF line, `when: fmtT(l.t)`): the
  // Factory reader reads the product's ONE history — the lines Versions › What changed draws (a revision released is one of them), the
  // same words and the same "17/10 08:00", the newest 6. A workshop and a customer keep their copy's revision lines (no office names).
  const history = copy.audience === 'INTERNAL' ? model.history : null
  if (history && history.status === 'ready') {
    const rows = historyRowsOf({ lines: history.value.lines.filter((line) => line.code !== 'TECH_PACK_PDF') })
    if (rows.length === 0) return null
    const shown = rows.slice(0, 6)
    return (
      <>
        <ul className="fw-tf-rows">
          {shown.map((row) => {
            const detail = historyDetail(row, locale)
            return (
              <li key={row.key} className="fw-tf-row">
                <History size={15} aria-hidden />
                <span className="fw-tf-row-t">
                  <span>
                    <b>{say(historyWhat(row))}</b>
                    {detail ? ` · ${detail.map(say).join(' → ')}` : null}
                  </span>
                  <small>{[say(historyWho(row)), historyWhen(row.at, locale)].join(' · ')}</small>
                </span>
              </li>
            )
          })}
        </ul>
        {rows.length > shown.length ? <p className="fw-tf-muted">{t('techpack.face.log.more', { count: rows.length - shown.length })}</p> : null}
      </>
    )
  }
  const lines = [...(copy.revisionLog ?? [])].sort((a, b) => b.revision - a.revision)
  if (lines.length === 0) return null
  const shown = lines.slice(0, 6)
  return (
    <>
      <ul className="fw-tf-rows">
        {shown.map((line) => {
          // owr-s4-15b (TP-5 a): the history's "17/10 08:00" (versions history-model historyWhen), never the long "17/10/2026, 08:00".
          const when = line.releasedAt ? historyWhen(line.releasedAt, locale) : line.effectiveFrom ? formatDate(`${line.effectiveFrom}T12:00:00Z`, { locale }) : null
          return (
            <li key={line.revision} className="fw-tf-row">
              <History size={15} aria-hidden />
              <span className="fw-tf-row-t">
                <span>{[t('techpack.face.log.revision', { revision: line.revision }), t(`techpack.revisionStatus.${line.status}`), line.changeNote ?? null].filter(Boolean).join(' · ')}</span>
                {when || line.releasedBy ? <small>{[line.releasedBy ?? null, when].filter(Boolean).join(' · ')}</small> : null}
              </span>
            </li>
          )
        })}
      </ul>
      {lines.length > shown.length ? <p className="fw-tf-muted">{t('techpack.face.log.more', { count: lines.length - shown.length })}</p> : null}
    </>
  )
}
