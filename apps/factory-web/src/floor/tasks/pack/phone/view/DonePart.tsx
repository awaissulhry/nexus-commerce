'use client'

import { Camera, Check, ChevronLeft, ChevronRight, CircleAlert, FileText, PackageCheck, Printer, RotateCcw, Scale, ScanLine, Trash2, Truck, Users } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { FloorButton } from '@nexus/ui/floor'
import type { Translate } from '../../../../../lib/i18n/messages'
import { floorNumber } from '../../../../format'
import { TaskLine } from '../../../shared/view/TaskParts'
import type { BenchCarton } from '../../carton/api'
import type { Box } from '../api'
import { oldLabelSays, samePerson, type LabelState } from '../model'
import './box.css'

/**
 * After "Close and print", and later when a packed box is opened from the list: what stands on the label and whether it printed, who prints
 * the delivery note and who sends the box (a packer does neither), the number on the courier's sticker, a photo — and the way back, "Open
 * the box again", with what it means for the label. View only.
 */
export interface DoneModel {
  readonly box: Box
  /** The closed boxes, the newest first, each with its label's state. */
  readonly boxes: readonly { readonly carton: BenchCarton; readonly label: LabelState; /** The label did not print: why, a key of `done.why`. */ readonly why?: string | null }[]
  /** Just closed: the head says so and shows the label to put on; else the head says that it waits. */
  readonly fresh: boolean
  readonly online: boolean
  readonly busy: string | null
  /** A press got no answer: the office may still be ending the packing, so nobody is asked to do it by hand yet. */
  readonly settling: boolean
  /** A closed box without a weight: it is weighed before the office can know that everything is packed. */
  readonly bare: number | null
  readonly rtl: boolean
  readonly locale: string
  /** Lines to read: a basket whose step stays open, a label problem, why it is not packed. */
  readonly notes: readonly string[]
}

export type DoneAction = { readonly type: 'weighBare' } | { readonly type: 'photoBack' } | { readonly type: 'printAgain'; readonly boxId: string } | { readonly type: 'pdf'; readonly boxId: string } | { readonly type: 'printNote' } | { readonly type: 'printCourier' } | { readonly type: 'markPacked' } | { readonly type: 'courier' } | { readonly type: 'photo' } | { readonly type: 'openAgain'; readonly boxId: string }

export function DonePart({ model, t, onAction }: { readonly model: DoneModel; readonly t: Translate; readonly onAction: (action: DoneAction) => void }) {
  const { box, boxes } = model
  const [newest] = boxes
  const several = boxes.length > 1
  const held = model.online ? model.busy : t('wrong.offline.title')
  // The window that closed gives its place back to what was pressed before it, far down the page: the packer reads "closed" and the label first.
  const top = useRef<HTMLElement | null>(null)
  const closedNow = model.fresh && newest ? newest.carton.id : null
  useEffect(() => {
    if (closedNow === null) return
    const show = window.setTimeout(() => top.current?.scrollIntoView({ block: 'center' }), 80)
    return () => window.clearTimeout(show)
  }, [closedNow])
  return (
    <>
      {model.fresh && newest ? (
        <section ref={top} className="fw-px-ok" aria-label={t('done.title')}>
          <div className="fw-px-ok-head">
            <span className="fw-px-tick" data-state="in" aria-hidden="true">
              <Check />
            </span>
            <span>
              <strong>{several ? t('done.closedNo', { box: newest.carton.seq }) : t('done.title')}</strong>
              <span className="fw-px-sub">
                {newest.carton.grossWeightKg ? <bdi>{`${floorNumber(Number.parseFloat(newest.carton.grossWeightKg), model.locale)} kg. `}</bdi> : null}
                {/* No label came out: there is none to put on it, and the red row says what to do. */}
                {newest.label === 'failed' || newest.label === 'old' ? null : t('done.put')}
              </span>
            </span>
          </div>
          {/* What the printed label says, so the right one goes on the right box: its number first. The weight is not on it unless somebody chose it. */}
          <div className="fw-px-label" dir="ltr">
            <strong>{t('done.boxOf', { box: newest.carton.cartonNumber ?? newest.carton.seq, boxes: newest.carton.cartonCount ?? boxes.length })}</strong>
            <span>
              <bdi>{t('home.pieces', { count: newest.carton.garments })}</bdi>
            </span>
            <bdi>{`${box.number}-${newest.carton.seq}`}</bdi>
          </div>
        </section>
      ) : null}
      {model.notes.map((note) => (
        <TaskLine key={note} tone="warning" icon={<CircleAlert />}>
          {note}
        </TaskLine>
      ))}
      {box.status === 'DRAFT' && box.waits === null && !model.settling ? (
        <section className="fw-px-stop" data-tone="plain" aria-label={t('done.tell')}>
          <span className="fw-px-stop-icon" aria-hidden="true">
            <PackageCheck />
          </span>
          <div>
            <strong>{model.bare === null ? t('done.tell') : t('done.bare', { box: model.bare })}</strong>
            <p>{t(model.bare === null ? 'done.tellHow' : 'done.bareHow')}</p>
            <FloorButton size="lg" variant="primary" block icon={model.bare === null ? <PackageCheck /> : <Scale />} heldReason={held} onClick={() => onAction({ type: model.bare === null ? 'markPacked' : 'weighBare' })}>
              {model.bare === null ? t('done.tellDo') : t('done.bareDo', { box: model.bare })}
            </FloorButton>
          </div>
        </section>
      ) : null}
      <ul className="fw-px-rows">
        {boxes.map(({ carton, label, why }) => (
          <Row
            key={carton.id}
            icon={label === 'failed' || label === 'old' || label === 'slow' ? <CircleAlert /> : label === 'printed' ? <Check /> : <Printer />}
            tone={label === 'failed' || label === 'old' ? 'bad' : label === 'slow' || label === 'madePdf' ? 'ask' : label === 'printed' ? 'good' : 'plain'}
            title={several ? t('done.labelNo', { box: carton.seq }) : t('done.label')}
            note={`${label === 'failed' && why ? t(`done.why.${why}`) : t(`done.${label}`)}${carton.oldLabelMayCome ? ` ${t(oldLabelSays(label, carton.oldLabelFirst))}` : ''}`}
            end={
              <>
                {/* A label on its way or waiting at the printer comes out by itself: one more press would make two of it. */}
                {label === 'printing' || label === 'slow' ? null : (
                  <FloorButton size="md" variant="secondary" icon={label === 'madePdf' ? <FileText /> : <Printer />} heldReason={held} onClick={() => onAction({ type: label === 'madePdf' ? 'pdf' : 'printAgain', boxId: carton.id })}>
                    {t(label === 'failed' || label === 'old' ? 'done.print' : 'done.again')}
                  </FloorButton>
                )}
                {label === 'failed' || label === 'old' || label === 'slow' ? (
                  <FloorButton size="md" variant="secondary" icon={<FileText />} heldReason={held} onClick={() => onAction({ type: 'pdf', boxId: carton.id })}>
                    {t('done.pdf')}
                  </FloorButton>
                ) : null}
              </>
            }
          />
        ))}
        <NoteRow box={box} t={t} held={held} onPrint={() => onAction({ type: 'printNote' })} />
        {box.courierLabels ? (
          <Row
            icon={<Truck />}
            tone="plain"
            title={box.courier ? t('done.courierLabel', { courier: box.courier }) : t('done.courierLabelPlain')}
            note={box.courierLabels.test ? t('done.courierTest') : t('done.courierPut', { count: box.courierLabels.boxes })}
            end={
              box.courierLabels.printable ? (
                <FloorButton size="md" variant="secondary" icon={<Printer />} heldReason={held} onClick={() => onAction({ type: 'printCourier' })}>
                  {t('done.print')}
                </FloorButton>
              ) : null
            }
          />
        ) : null}
        {box.courierNumber.scannable || box.courierNumber.value ? (
          <Row
            icon={box.courierNumber.value ? <Check /> : <Truck />}
            tone={box.courierNumber.value ? 'good' : 'ask'}
            title={box.courier ? t('done.number', { courier: box.courier }) : t('done.numberPlain')}
            note={box.courierNumber.value ? <bdi>{box.courierNumber.value}</bdi> : t('done.numberHint')}
            end={
              box.courierNumber.scannable ? (
                <FloorButton size="md" variant="secondary" icon={<ScanLine />} heldReason={held} onClick={() => onAction({ type: 'courier' })}>
                  {t(box.courierNumber.value ? 'done.again' : 'done.scanIt')}
                </FloorButton>
              ) : null
            }
          />
        ) : null}
      </ul>
      <button type="button" className="fw-px-line" onClick={() => onAction({ type: 'photo' })}>
        <Camera aria-hidden="true" />
        <span>
          <strong>{t('done.photo')}</strong>
          <span className="fw-px-sub">{box.photos > 0 ? t('done.photos', { count: box.photos }) : t('done.photoHint')}</span>
        </span>
        {model.rtl ? <ChevronLeft aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
      </button>
      {box.lastPhoto ? (
        <button type="button" className="fw-px-line" aria-disabled={held ? true : undefined} onClick={() => (held ? undefined : onAction({ type: 'photoBack' }))}>
          <Trash2 aria-hidden="true" />
          <span>
            <strong>{t('done.photoBack')}</strong>
            <span className="fw-px-sub">{held ?? t('done.photoBackHint')}</span>
          </span>
        </button>
      ) : null}
      {box.openAgain === null ? (
        boxes.map(({ carton }) => (
          <button key={carton.id} type="button" className="fw-px-line" aria-disabled={held ? true : undefined} onClick={() => (held ? undefined : onAction({ type: 'openAgain', boxId: carton.id }))}>
            <RotateCcw aria-hidden="true" />
            <span>
              <strong>{several ? t('done.openAgainNo', { box: carton.seq }) : t('done.openAgain')}</strong>
              <span className="fw-px-sub">{held ?? t('done.openAgainHint')}</span>
            </span>
          </button>
        ))
      ) : box.openAgain === 'NOT_CLOSED' ? null : (
        <p className="fw-floor-muted">{t(`done.held.${box.openAgain}`)}</p>
      )}
    </>
  )
}

function Row({ icon, tone, title, note, end }: { readonly icon: ReactNode; readonly tone: 'good' | 'bad' | 'ask' | 'plain'; readonly title: string; readonly note: ReactNode; readonly end: ReactNode }) {
  return (
    <li className="fw-px-row" data-tone={tone}>
      <span className="fw-px-row-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="fw-px-row-text">
        <strong>{title}</strong>
        <span className="fw-px-sub">{note}</span>
      </span>
      {end ? <span className="fw-px-row-end">{end}</span> : null}
    </li>
  )
}

/** The delivery note is the office's: the phone says who prints it and who sends the box; a note that is made prints here too. */
function NoteRow({ box, t, held, onPrint }: { readonly box: Box; readonly t: Translate; readonly held: string | null; readonly onPrint: () => void }) {
  const { note, sends } = box
  const words = note.number
    ? t('done.noteNo', { number: note.number })
    : !note.needed
      ? sends
        ? t('done.noteNone', { name: sends.name })
        : t('done.noteOffice')
      : note.who && sends
        ? samePerson(note.who, sends) || note.who.name === sends.name
          ? t('done.noteBoth', { name: note.who.name })
          : t('done.noteTwo', { prints: note.who.name, sends: sends.name })
        : t('done.noteOffice')
  return (
    <Row
      icon={note.number ? <Check /> : <Users />}
      tone={note.number ? 'good' : 'plain'}
      title={t('done.note')}
      note={words}
      end={
        note.printable ? (
          <FloorButton size="md" variant="secondary" icon={<Printer />} heldReason={held} onClick={onPrint}>
            {t('done.print')}
          </FloorButton>
        ) : null
      }
    />
  )
}
