'use client'

import { Check, Download, FileText, ScanLine, TriangleAlert } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, FilterChip } from '@nexus/ui/primitives'
import { TECH_PACK_SECTIONS } from '@nexus/factory-domain/product/techpack/rules'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import { Note } from '../../../../../lib/note/Note'
import { READER_LOSES, READERS } from '../facts'
import { LANGUAGES, makeHeld, NS, withSection, type MakeDraft, type TechPackCan } from '../model'
import '../techpack-face.css'
import '../../../../../lib/record-sections/record-sections.css'

export interface MakeDialogModel {
  styleCode: string
  styleName: string
  revision: { revision: number; status: 'DRAFT' | 'RELEASED' | 'OBSOLETE' } | null
  /** "it will be version 1.1" (null: not known here). */
  nextLabel: string | null
  /** "Complete: 7 of 11" and how many things are missing (null: not known here). */
  complete: { done: number; total: number; gaps: number } | null
  archived: boolean
  draft: MakeDraft
  busy: boolean
  /** Why it was not made (a key of the catalogue), or null. */
  problem: string | null
}

export interface MakeDialogActions {
  onDraft?: (patch: Partial<MakeDraft>) => void
  onSubmit?: () => void
  onClose?: () => void
}

/**
 * "Make the tech pack PDF" — EXACTLY round 38 (owr-s4-7; prototype techpack.js techPdfWin, q-tech.css .qt-pdfwin): the sub "{code} · {name} ·
 * revision n (draft) · it will be version N.x"; Reader Factory · Workshop · Customer with what that reader gets; Language English · Italian ·
 * Urdu (drawn, disabled: a right-to-left page is new work; the office has no `ur`); "Parts for this reader n of 11" — eleven ticks, two a
 * row (one in a narrow window), each with what this reader loses; the gaps ("Complete: 7 of 11. … You can make the PDF now: it says what
 * is missing."); the scan code line; foot Cancel · Make the PDF. No party pick, no Contents (the design draws none).
 */
export function MakePdfDialog({ model, can, online, actions }: { model: MakeDialogModel; can: Pick<TechPackCan, 'make'>; online: boolean; actions?: MakeDialogActions }) {
  const t = useT(NS)
  const held = makeHeld({ can, online, busy: model.busy, revision: model.revision !== null, archived: model.archived })
  const revision = model.revision
  const sub = [
    model.styleCode,
    model.styleName,
    revision ? `${t('techpack.face.pdf.revision', { revision: revision.revision })}${revision.status === 'DRAFT' ? t('techpack.tab.answerDraft') : ''}` : null,
    model.nextLabel ? t('techpack.face.pdf.next', { label: model.nextLabel }) : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <Modal
      open
      onClose={() => actions?.onClose?.()}
      size="md"
      title={
        <span className="fw-tpface-wtitle">
          <span className="fw-sec-tile fw-sec-tone-blue" aria-hidden="true">
            <FileText />
          </span>
          {t('techpack.face.pdf.title')}
        </span>
      }
      subtitle={sub}
      footer={
        <>
          <Button onClick={() => actions?.onClose?.()}>{t('techpack.face.pdf.cancel')}</Button>
          <Button variant="primary" heldReason={held ? t(held) : null} onClick={() => actions?.onSubmit?.()}>
            <Download size={15} aria-hidden /> {t('techpack.face.pdf.go')}
          </Button>
        </>
      }
    >
      <MakePdfBody model={model} actions={actions} />
    </Modal>
  )
}

/** The window's body (its own part so it can be read without the window frame: the DS Modal draws on the client only). */
export function MakePdfBody({ model, actions }: { model: MakeDialogModel; actions?: MakeDialogActions }) {
  const t = useT(NS)
  const { draft } = model
  return (
      <div className="fw-tpface-win fw-tf-pdfwin">
        <div className="fw-tpface-field">
          <span className="fw-tpface-lab" id="fw-tf-pdf-reader">
            {t('techpack.reader.label')}
          </span>
          <span className="fw-tpface-pills" role="group" aria-labelledby="fw-tf-pdf-reader">
            {READERS.map((reader) => (
              <FilterChip key={reader} pressed={draft.audience === reader} onClick={() => actions?.onDraft?.({ audience: reader })}>
                {t(`techpack.reader.${reader}`)}
              </FilterChip>
            ))}
          </span>
          <small className="fw-tpface-small">{t(`techpack.cut.${draft.audience}`)}</small>
        </div>
        <div className="fw-tpface-field">
          <span className="fw-tpface-lab" id="fw-tf-pdf-lang">
            {t('techpack.face.pdf.language')}
          </span>
          <span className="fw-tpface-pills" role="group" aria-labelledby="fw-tf-pdf-lang">
            {LANGUAGES.map((language) => (
              <FilterChip key={language} pressed={draft.language === language} onClick={() => actions?.onDraft?.({ language })}>
                {t(`techpack.language.${language}`)}
              </FilterChip>
            ))}
            <FilterChip disabled aria-disabled="true" pressed={false}>
              {t('techpack.face.pdf.urdu')}
            </FilterChip>
          </span>
          <small className="fw-tpface-small">
            {t('techpack.face.pdf.urduNote')}
            {draft.language === 'it' ? t('techpack.face.pdf.italianNote') : ''}
          </small>
        </div>
        <div className="fw-tpface-field">
          <span className="fw-tpface-lab">
            {t('techpack.face.pdf.parts')} <span className="fw-sec-n">{t('techpack.face.pdf.partsCount', { count: draft.sections.length, total: TECH_PACK_SECTIONS.length })}</span>
          </span>
          <div className="fw-tpface-ticks">
            {TECH_PACK_SECTIONS.map((section, index) => {
              const on = draft.sections.includes(section)
              const loses = draft.audience === 'INTERNAL' ? null : (READER_LOSES[section]?.[draft.audience] ?? null)
              return (
                <button key={section} type="button" className="fw-tpface-tick" aria-pressed={on} onClick={() => actions?.onDraft?.({ sections: withSection(draft.sections, section, !on) })}>
                  <span className="fw-tpface-box" aria-hidden="true">
                    {on ? <Check size={12} /> : null}
                  </span>
                  <span className="fw-tpface-tick-t">
                    <b>{t('techpack.face.part.title', { n: index + 1, title: t(`techpack.face.part.${section}`) })}</b>
                    {loses ? <small>{t(loses)}</small> : null}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
        {/* owr-s4-13 (look S4 K1): the design's two notes (lib/note; prototype js/techpack.js:216 warn, :217 info) */}
        {model.complete && model.complete.gaps > 0 ? (
          <Note tone="warn" icon={<TriangleAlert />} lead={t('techpack.face.pdf.complete', { done: model.complete.done, total: model.complete.total })}>
            {t('techpack.face.pdf.missing', { count: model.complete.gaps })}
          </Note>
        ) : null}
        <Note tone="info" icon={<ScanLine />}>
          {t('techpack.face.pdf.scan')}
        </Note>
        {model.problem ? <Banner tone="danger" title={t(model.problem)} /> : null}
      </div>
  )
}
