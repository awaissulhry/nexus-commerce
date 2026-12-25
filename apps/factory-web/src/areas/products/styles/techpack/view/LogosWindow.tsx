'use client'

import { useEffect, useState } from 'react'
import { Plus, Tag as TagIcon, Undo2, X } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Select, Tag } from '@nexus/ui/primitives'
import { ARTWORK_LIMITS, ARTWORK_METHODS } from '@nexus/factory-domain/product/techpack/artwork'
import { useT } from '../../../../../lib/i18n/provider'
import { PartReading, Quiet } from '../../../../../lib/record-sections/Kit'
import { WindowShell } from '../../../../../lib/window-shell/view/WindowShell'
import type { PictureView } from '../../record/gallery/api'
import { pictureSrc } from '../../record/gallery/gallery-model'
import { PinStage } from '../../record/gallery/view/PinStage'
import type { ArtworkPatchBody, ArtworkRow, ArtworkView } from '../api'
import { NS, type Read } from '../model'
import { usePlaceWords } from './Parts'

export interface LogosModel {
  read: Read<ArtworkView>
  busy: boolean
  /** The last thing the window says (a write's words, a refusal; the old value stays). */
  said: { key: string; params?: Record<string, string | number> } | null
}

export interface LogosActions {
  onAdd?: () => void
  onPatch?: (id: string, patch: Omit<ArtworkPatchBody, 'version'>) => void
  /** A size typed that is not a whole number from 1 to 2000: the window says so; nothing is sent. */
  onBadSize?: (letter: string, side: 'width' | 'height') => void
  onTakeOut?: (id: string) => void
  onPutBack?: (id: string) => void
  onRetry?: () => void
  onClose?: () => void
}

/** A size typed: '' clears it (null), a whole number from 1 to 2000 is kept, anything else is refused (undefined). */
export function mmOf(typed: string): number | null | undefined {
  const text = typed.trim()
  if (text === '') return null
  if (!/^\d{1,4}$/.test(text)) return undefined
  const value = Number(text)
  return value >= ARTWORK_LIMITS.mmMin && value <= ARTWORK_LIMITS.mmMax ? value : undefined
}

/**
 * "Logos and artwork" — EXACTLY round 38 (owr-s4-7; prototype techpack.js techLogoWin, q-tech.css .qt-logowin): left, the front and the back
 * small with each logo's letter at its place ("Left and right are the wearer’s left and right."); right, one card per logo — its letter,
 * "Logo A", "Not complete" while it lacks a name, a place or a size, × "Take logo A out" — and six fields: What · Where · Width, mm ·
 * Height, mm · How (Print · Patch · Embroidery) · Colour reference; "Add a logo" + its line; "Taken out, and kept" + Put back; foot Close.
 * Each change is saved at once (text on blur; the place, the way and a size on change). It draws one model and fetches nothing.
 * owr-s4-17 (BASE owr-b-18; prototype techpack.js:201 `modal wide` = 860 px, v2.css:408; the head's violet tag tile `micon t-violet`; the
 * foot :206 `btn({ label:'Close', kind:'primary' })` alone): THE window frame at the design's 860, its head tile, no way-out button —
 * Close is the act (Escape, the × and the backdrop still close it). The act first leaves the field being typed in (its blur saves it), so
 * ⌘ Enter loses no words, as a click on Close.
 */
export function LogosWindow({ model, code, name, pictures, actions }: { model: LogosModel; code: string; name: string; pictures: { front: PictureView | null; back: PictureView | null }; actions?: LogosActions }) {
  const t = useT(NS)
  const close = () => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    actions?.onClose?.()
  }
  return (
    <WindowShell
      open
      onClose={() => actions?.onClose?.()}
      width={860}
      icon={TagIcon}
      tone="violet"
      title={t('techpack.face.logos.title')}
      subtitle={t('techpack.face.logos.sub', { code, name })}
      leave={false}
      act={{ words: t('techpack.face.logos.close'), onAct: close }}
    >
      <LogosBody model={model} pictures={pictures} actions={actions} />
    </WindowShell>
  )
}

/** The window's body (its own part so it can be read without the window frame: the DS Modal draws on the client only). */
export function LogosBody({ model, pictures, actions }: { model: LogosModel; pictures: { front: PictureView | null; back: PictureView | null }; actions?: LogosActions }) {
  const t = useT(NS)
  const read = model.read
  const view = read.status === 'ready' ? read.value : null
  const editable = view?.mayEdit ?? false
  return (
      <div className="fw-tpface-win fw-tpface-logobody">
        <div className="fw-tpface-logopics">
          {(['FRONT', 'BACK'] as const).map((side) => {
            const picture = side === 'FRONT' ? pictures.front : pictures.back
            const marks = (view?.rows ?? []).filter((row) => row.place?.view === side).map((row) => ({ letter: row.letter, x: row.place!.x, y: row.place!.y }))
            const word = t(`techpack.face.pics.${side}`)
            return (
              <div key={side} className="fw-tpface-mini">
                <PinStage src={picture ? pictureSrc(picture) : null} alt={t('techpack.face.pics.alt', { side: word })} pins={[]} marks={marks} className="mini" />
                <b className="fw-tpface-small">{word}</b>
              </div>
            )
          })}
          <p className="fw-tpface-small fw-tpface-span">{t('techpack.face.logos.picsNote')}</p>
        </div>
        <div className="fw-tpface-logolist">
          {read.status === 'loading' ? (
            <PartReading rows={3} />
          ) : read.status === 'error' ? (
            <Banner
              tone="danger"
              title={t(read.problem)}
              action={
                <Button size="sm" onClick={() => actions?.onRetry?.()}>
                  {t('techpack.common.retry')}
                </Button>
              }
            />
          ) : view ? (
            <>
              {!editable && view.held ? <Quiet>{view.held}</Quiet> : null}
              {view.rows.length ? view.rows.map((row) => <LogoCard key={row.id} row={row} view={view} editable={editable} actions={actions} />) : <Quiet>{t('techpack.face.logos.none')}</Quiet>}
              {editable ? (
                <div className="fw-tpface-logoadd">
                  <Button size="sm" heldReason={model.busy ? t('techpack.held.busy') : null} onClick={() => actions?.onAdd?.()}>
                    <Plus size={14} aria-hidden /> {t('techpack.face.logos.add')}
                  </Button>
                  <span className="fw-tpface-small">{t('techpack.face.logos.addNote')}</span>
                </div>
              ) : null}
              {view.out.length ? (
                <div className="fw-tpface-outs">
                  <b className="fw-tpface-small">{t('techpack.face.logos.outs')}</b>
                  {view.out.map((row) => (
                    <div key={row.id} className="fw-tpface-outrow">
                      <span>{row.name?.trim() || t('techpack.face.logos.outNoName')}</span>
                      {editable ? (
                        <Button size="sm" onClick={() => actions?.onPutBack?.(row.id)}>
                          <Undo2 size={14} aria-hidden /> {t('techpack.face.logos.putBack')}
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </>
          ) : null}
          {model.said ? (
            <p className="fw-tpface-said" role="status">
              {t(model.said.key, model.said.params)}
            </p>
          ) : null}
        </div>
      </div>
  )
}

/** One logo row: its letter, "Logo A", "Not complete" while it has a gap, × and its six fields. */
function LogoCard({ row, view, editable, actions }: { row: ArtworkRow; view: ArtworkView; editable: boolean; actions?: LogosActions }) {
  const t = useT(NS)
  const placeWords = usePlaceWords()
  const [nameText, setName] = useState(row.name ?? '')
  const [colourText, setColour] = useState(row.colourRef ?? '')
  const [width, setWidth] = useState(row.widthMm === null ? '' : String(row.widthMm))
  const [height, setHeight] = useState(row.heightMm === null ? '' : String(row.heightMm))
  // A new answer (another write, a refusal read again) takes over what is shown: the old value stays when a write is refused.
  useEffect(() => {
    setName(row.name ?? '')
    setColour(row.colourRef ?? '')
    setWidth(row.widthMm === null ? '' : String(row.widthMm))
    setHeight(row.heightMm === null ? '' : String(row.heightMm))
  }, [row.version, row.name, row.colourRef, row.widthMm, row.heightMm])
  const gap = !row.name?.trim() || row.place === null || row.widthMm === null || row.heightMm === null
  const letter = row.letter
  const size = (side: 'width' | 'height', typed: string) => {
    const value = mmOf(typed)
    const was = side === 'width' ? row.widthMm : row.heightMm
    if (value === undefined) {
      actions?.onBadSize?.(letter, side)
      if (side === 'width') setWidth(was === null ? '' : String(was))
      else setHeight(was === null ? '' : String(was))
      return
    }
    if (value !== was) actions?.onPatch?.(row.id, side === 'width' ? { widthMm: value } : { heightMm: value })
  }
  return (
    <div className={`fw-tpface-logo${gap ? ' is-gap' : ''}`}>
      <div className="fw-tpface-logoh">
        <span className="fw-tpface-mk">{letter}</span>
        <b>{t('techpack.face.logos.logo', { letter })}</b>
        {gap ? <Tag tone="warning">{t('techpack.face.logos.notComplete')}</Tag> : null}
        <span className="fw-tpface-grow" />
        {editable ? (
          <Button size="sm" variant="quiet" aria-label={t('techpack.face.logos.takeOut', { letter })} onClick={() => actions?.onTakeOut?.(row.id)}>
            <X size={15} aria-hidden />
          </Button>
        ) : null}
      </div>
      <div className="fw-tpface-logof">
        <div className="fw-tpface-f2">
          <Field label={t('techpack.face.logos.what')}>
            <Input value={nameText} maxLength={ARTWORK_LIMITS.name} placeholder={t('techpack.face.logos.whatPh')} aria-label={t('techpack.face.logos.whatAria', { letter })} disabled={!editable} onChange={(event) => setName(event.target.value)} onBlur={() => nameText.trim() !== (row.name ?? '') && actions?.onPatch?.(row.id, { name: nameText.trim() || null })} />
          </Field>
        </div>
        <div className="fw-tpface-f2">
          <Field label={t('techpack.face.logos.where')}>
            <Select value={row.place?.key ?? ''} aria-label={t('techpack.face.logos.whereAria', { letter })} disabled={!editable} onChange={(event) => actions?.onPatch?.(row.id, { place: event.target.value || null })}>
              <option value="">{t('techpack.face.logos.wherePh')}</option>
              {view.places.map((place) => (
                <option key={place.key} value={place.key}>
                  {t('techpack.face.logos.placeOption', { place: placeWords(place) ?? place.words, view: t(`techpack.face.logos.view.${place.view}`) })}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={t('techpack.face.logos.width')}>
          <Input value={width} inputMode="numeric" maxLength={5} placeholder="80" aria-label={t('techpack.face.logos.widthAria', { letter })} disabled={!editable} onChange={(event) => setWidth(event.target.value)} onBlur={() => size('width', width)} />
        </Field>
        <Field label={t('techpack.face.logos.height')}>
          <Input value={height} inputMode="numeric" maxLength={5} placeholder="40" aria-label={t('techpack.face.logos.heightAria', { letter })} disabled={!editable} onChange={(event) => setHeight(event.target.value)} onBlur={() => size('height', height)} />
        </Field>
        <Field label={t('techpack.face.logos.how')}>
          <Select value={row.method} aria-label={t('techpack.face.logos.howAria', { letter })} disabled={!editable} onChange={(event) => actions?.onPatch?.(row.id, { method: event.target.value as (typeof ARTWORK_METHODS)[number] })}>
            {ARTWORK_METHODS.map((method) => (
              <option key={method} value={method}>
                {t(`techpack.face.logos.method.${method}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('techpack.face.logos.colour')}>
          <Input value={colourText} maxLength={ARTWORK_LIMITS.colour} placeholder="Pantone 186 C" aria-label={t('techpack.face.logos.colourAria', { letter })} disabled={!editable} onChange={(event) => setColour(event.target.value)} onBlur={() => colourText.trim() !== (row.colourRef ?? '') && actions?.onPatch?.(row.id, { colourRef: colourText.trim() || null })} />
        </Field>
      </div>
    </div>
  )
}
