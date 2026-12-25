'use client'

import Link from 'next/link'
import { AlertTriangle, ArrowRight, Download, Eye, FileText, Lock } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, FilterChip, Tag } from '@nexus/ui/primitives'
import type { Callout } from '@nexus/factory-domain/product/images/rules'
import { formatDateTime } from '../../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { AnswerLine, PartReading, Section } from '../../../../../lib/record-sections/Kit'
import { YellowLine } from '../../../../../lib/record-sections/YellowLine'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { HistoryModel } from '../../versions/history-model'
import type { Department } from '../../../../../lib/department/model'
import type { StyleView } from '../../api'
import type { StyleTab } from '../../model'
import type { PictureView } from '../../record/gallery/api'
import { PinsWindow } from '../../record/gallery/view/PinsWindow'
import type { StylePdf, StylePdfsView, TechPackView } from '../api'
import { pdfsNewestFirst, READERS, type Gap, type TechFacts } from '../facts'
import { NAMESPACES, NS, valueOf, type Read, type TechPackAudience, type TechPackCan, type Words } from '../model'
import { LogosWindow, type LogosActions, type LogosModel } from './LogosWindow'
import { MakePdfDialog, type MakeDialogActions, type MakeDialogModel } from './MakePdfDialog'
import { goHref, mayEdit, mayGo, mayMake, useWhereWords } from './doors'
import { Parts, useGapWords } from './Parts'
import '../techpack-face.css'

/** A line of what the tab (or the PDF window page) did. */
export interface TechPackNotice extends Words {
  readonly tone: 'success' | 'info' | 'warning' | 'danger'
  readonly versionId?: string
}

export interface TechPackTabModel {
  prefix: string
  styleId: string
  styleCode: string
  styleName: string
  archived: boolean
  revision: { id: string; revision: number; status: 'DRAFT' | 'RELEASED' | 'OBSOLETE' } | null
  can: TechPackCan
  /** The product tabs this person may open (a gap to a tab they cannot open is plain words). */
  tabs: readonly StyleTab[]
  reader: TechPackAudience
  view: Read<TechPackView> | null
  facts: TechFacts | null
  style: StyleView
  pdfs: Read<StylePdfsView> | null
  /** The newest PDF of the reader in view (the cover's "Last PDF"). */
  lastPdf: StylePdf | null
  /** What changed since the reader's newest PDF ("1 change since PDF 1.0"); null: none, or no PDF yet. */
  changes: { since: string; count: number } | null
  /** The product's pictures (the gallery's read): the FRONT and the BACK carry the pins. */
  pictures: readonly PictureView[]
  online: boolean
  make: MakeDialogModel | null
  logos: LogosModel | null
  pins: { pictureId: string | null; busy: boolean } | null
  /** owr-s4-14c (TP-1 a, TP-4): the factory's departments in the page's language — a step's department is drawn as its toned flag. */
  departments?: readonly Department[]
  /** owr-s4-14c (TP-1 b): the factory that makes the product (`maker.ts factoryNameOf`, as Compliance's "Made by") — the CE label. */
  factoryName?: string | null
  /**
   * owr-s4-15b (look round 3 TP-5 a; design techpack.js:128 part 11 = prodHist, the history Versions › What changed reads): the product's
   * history (GET /product/styles/:id/history, owr-s4-14b), read for the Factory reader — part 11 draws its lines (never a money line).
   */
  history?: HistoryModel['part'] | null
}

export interface TechPackTabActions {
  onReader?: (reader: TechPackAudience) => void
  onRetry?: () => void
  onMake?: () => void
  make?: MakeDialogActions
  onDownload?: (pdf: StylePdf) => void
  onLogos?: () => void
  logos?: LogosActions
  onPins?: (pictureId: string | null) => void
  pins?: { onPicture?: (pictureId: string) => void; onSend?: (pictureId: string, callouts: Callout[]) => void; onClose?: () => void }
}

/**
 * SCR-305 — Style › Tech pack, EXACTLY round 38 (owr-s4-7; prototype techpack.js prodTechTab, q-tech.css): the answer line ("The tech pack
 * of revision 1 · Complete: 11 of 11.") · Reader Factory · Workshop · Customer and ONE filled "Make the tech pack PDF…" (who makes PDFs;
 * else the lock line) · what this reader gets (the cut line) · "n changes since PDF v" (the yellow line) · the gaps, each a door to its
 * tab or window · "PDFs made" · the 11 parts. No price and no cost for any reader; no Contents, no audience select, no banner (not
 * drawn). The three windows: Pins… (the gallery's ONE editor), Logos…, Make the tech pack PDF. It draws one model and fetches nothing.
 */
export function TechPackTabView({ model, actions }: { model: TechPackTabModel; actions?: TechPackTabActions }) {
  return (
    <WithMessages namespaces={[...NAMESPACES]}>
      <Body model={model} actions={actions} />
    </WithMessages>
  )
}

function Body({ model, actions }: { model: TechPackTabModel; actions?: TechPackTabActions }) {
  const t = useT(NS)
  const facts = model.facts
  const view = model.view
  if (!model.revision)
    return (
      <div className="fw-pt fw-tpface">
        <AnswerLine icon={<FileText size={16} />} tone="slate">
          {t('techpack.tab.noRevision.title')}
        </AnswerLine>
      </div>
    )
  const front = model.pictures.find((picture) => picture.view === 'FRONT') ?? null
  const back = model.pictures.find((picture) => picture.view === 'BACK') ?? null
  return (
    <div className="fw-pt fw-tpface">
      <AnswerLine icon={<FileText size={16} />} tone={facts && facts.gaps.length > 0 ? 'yellow' : 'emerald'}>
        <b>
          {t('techpack.tab.answerHead', { revision: model.revision.revision })}
          {model.revision.status === 'DRAFT' ? t('techpack.tab.answerDraft') : ''}
        </b>
        {facts ? (
          <>
            {' · '}
            {t('techpack.tab.answerComplete')} <b>{t('techpack.tab.answerOf', { done: facts.done, total: facts.total })}</b>.
          </>
        ) : null}
      </AnswerLine>
      <Top model={model} actions={actions} />
      <PdfsMade model={model} actions={actions} />
      {!view || view.status === 'loading' ? (
        <PartReading rows={6} />
      ) : view.status === 'error' ? (
        <Banner
          tone="danger"
          title={t(view.problem)}
          action={
            <Button size="sm" onClick={() => actions?.onRetry?.()}>
              {t('techpack.common.retry')}
            </Button>
          }
        />
      ) : facts ? (
        <Parts copy={view.value} facts={facts} model={model} actions={actions} />
      ) : null}
      {model.make && <MakePdfDialog model={model.make} can={model.can} online={model.online} actions={actions?.make} />}
      {model.logos && <LogosWindow model={model.logos} code={model.styleCode} name={model.styleName} pictures={{ front, back }} actions={actions?.logos} />}
      {model.pins && (
        <PinsWindow
          model={{ pictures: [front, back].filter((picture): picture is PictureView => picture !== null), pictureId: model.pins.pictureId ?? front?.id ?? back?.id ?? null, code: model.styleCode, name: model.styleName, held: mayEdit(model) ? null : t('techpack.face.pinsHeld'), busy: model.pins.busy }}
          actions={actions?.pins}
        />
      )}
    </div>
  )
}

/** The top of the tab (prototype qt-top): the reader and the ONE filled button, the cut line, the lock line, the yellow line, the gaps. */
function Top({ model, actions }: { model: TechPackTabModel; actions?: TechPackTabActions }) {
  const t = useT(NS)
  const gapWords = useGapWords()
  const maker = mayMake(model)
  const gaps = model.facts?.gaps ?? []
  return (
    <div className="fw-tpface-top">
      <div className="fw-tpface-bar">
        <div className="fw-tpface-reader">
          <span className="fw-tpface-lab" id="fw-tpface-reader">
            {t('techpack.reader.label')}
          </span>
          <span className="fw-tpface-pills" role="group" aria-labelledby="fw-tpface-reader">
            {READERS.map((reader) => (
              <FilterChip key={reader} pressed={model.reader === reader} onClick={() => actions?.onReader?.(reader)}>
                {t(`techpack.reader.${reader}`)}
              </FilterChip>
            ))}
          </span>
        </div>
        {maker ? (
          <Button variant="primary" className="fw-tpface-make" onClick={() => actions?.onMake?.()}>
            <Download size={15} aria-hidden /> {t('techpack.face.make')}
          </Button>
        ) : null}
      </div>
      <p className="fw-tpface-cut">
        <Eye size={14} aria-hidden /> {t(`techpack.cut.${model.reader}`)}
      </p>
      {!maker ? (
        <p className="fw-tpface-cut">
          <Lock size={14} aria-hidden /> {t(model.archived ? 'techpack.face.lockArchived' : 'techpack.face.lockMake')}
        </p>
      ) : null}
      {model.changes && model.changes.count > 0 ? (
        <YellowLine>
          <b>{t('techpack.face.changes', { count: model.changes.count, label: model.changes.since })}</b> {t(maker ? 'techpack.face.changesMake' : 'techpack.face.changesAsk')}
        </YellowLine>
      ) : null}
      {gaps.length > 0 ? (
        <div className="fw-tpface-gaps">
          {gaps.map((gap) => (
            <GapRow key={`${gap.words.key}|${JSON.stringify(gap.words.params ?? {})}`} gap={gap} words={gapWords(gap.words)} model={model} actions={actions} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function GapRow({ gap, words, model, actions }: { gap: Gap; words: string; model: TechPackTabModel; actions?: TechPackTabActions }) {
  const where = useWhereWords()
  const inner = (
    <>
      <AlertTriangle size={15} aria-hidden className="fw-tpface-gap-i" />
      <b className="fw-tpface-gap-w">{words}</b>
      <span className="fw-tpface-to">
        <ArrowRight size={13} aria-hidden /> {where(gap.go)}
      </span>
    </>
  )
  if (!mayGo(gap.go, model)) return <div className="fw-tpface-gap">{inner}</div>
  const href = goHref(gap.go, model)
  if (href)
    return (
      <Link className="fw-tpface-gap is-door" href={href}>
        {inner}
      </Link>
    )
  return (
    <button type="button" className="fw-tpface-gap is-door" onClick={() => ('window' in gap.go && gap.go.window === 'pins' ? actions?.onPins?.(null) : actions?.onLogos?.())}>
      {inner}
    </button>
  )
}

/** "PDFs made" (prototype made + techPdfRow): every PDF of the product, newest first, its reader, language, parts, who and when. */
function PdfsMade({ model, actions }: { model: TechPackTabModel; actions?: TechPackTabActions }) {
  const t = useT(NS)
  const locale = useLocale()
  const read = model.pdfs
  const rows = pdfsNewestFirst(valueOf(read)?.pdfs ?? [])
  return (
    <Section id="tp-made" icon={<Download />} tone="blue" count={rows.length || null} title={t('techpack.face.made.title')} answer={read?.status === 'ready' && rows.length === 0 ? t('techpack.face.made.none') : undefined} info={<p>{t('techpack.face.made.info')}</p>}>
      {!read || read.status === 'loading' ? (
        <PartReading rows={2} />
      ) : read.status === 'error' ? (
        <Banner tone="danger" title={t(read.problem)} />
      ) : rows.length > 0 ? (
        <ul className="fw-tpface-rows">
          {rows.map((pdf) => (
            <li key={pdf.id} className="fw-tpface-row">
              <FileText size={15} aria-hidden />
              <span className="fw-tpface-row-t">
                <span>
                  <b>{t('techpack.face.made.pdf', { label: pdf.label })}</b>
                  {[pdf.audience ? t(`techpack.reader.${pdf.audience}`) : null, t(`techpack.language.${pdf.language}`), pdf.parts === null ? null : t('techpack.face.made.parts', { count: pdf.parts })]
                    .filter(Boolean)
                    .map((part) => ` · ${part}`)
                    .join('')}
                </span>
                <small>{[pdf.createdBy ?? null, formatDateTime(pdf.createdAt, { locale })].filter(Boolean).join(' · ')}</small>
              </span>
              {pdf.draft ? <Tag tone="neutral">{t('techpack.face.made.draft')}</Tag> : null}
              {pdf.superseded ? <Tag tone="neutral">{t('techpack.face.made.superseded')}</Tag> : <Tag tone="success">{t('techpack.face.made.newest')}</Tag>}
              <Button size="sm" onClick={() => actions?.onDownload?.(pdf)} aria-label={t('techpack.face.made.downloadOne', { label: pdf.label })}>
                <Download size={14} aria-hidden /> {t('techpack.face.made.download')}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  )
}
