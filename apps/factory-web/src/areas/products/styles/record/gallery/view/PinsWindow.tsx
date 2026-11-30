'use client'

import { useRef, useState, type MutableRefObject } from 'react'
import { Hand, Lock, MapPin, Plus, Undo2, X } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Input, SegmentedControl } from '@nexus/ui/primitives'
import type { Callout } from '@nexus/factory-domain/product/images/rules'
import { useT } from '../../../../../../lib/i18n/provider'
import { SectionCount } from '../../../../../../lib/record-sections/Kit'
import { WindowShell } from '../../../../../../lib/window-shell/view/WindowShell'
import { WithMessages } from '../../../../../../record-panels/i18n'
import type { PictureView } from '../api'
import { pictureSrc } from '../gallery-model'
import { addPin, calloutsToSend, isUnsent, livePins, mergePins, movePin, outPins, PIN_WORDS_MAX, PINS_WARN, pinsOf, putBack, sameCallouts, setWords, settleWords, takeOut, type Pin } from '../pins-model'
import { PinStage, type StagePin } from './PinStage'
import '../gallery.css'

const NS = 'products-gallery'

/** The pictures the window switches between, which one is in view, the product, why the pins cannot change (in words), a write on its way. */
export interface PinsWindowModel {
  /** The FRONT then the BACK (the tech pack), or one picture (Gallery › Callouts…); empty → a quiet line. */
  pictures: readonly PictureView[]
  pictureId: string | null
  code: string
  name: string
  /** Already in words: why the pins cannot change; null: they can. */
  held: string | null
  busy: boolean
}

export interface PinsWindowActions {
  onPicture?: (pictureId: string) => void
  /** ONE PATCH of the picture's whole callout list (a place, a move, words, take out, put back). */
  onSend?: (pictureId: string, callouts: Callout[]) => void
  onClose?: () => void
}

type Said = { key: string; params?: Record<string, string | number> }

/**
 * owr-s4-7 — "Pins on the picture" (round 38 techPinWin; brief § 7.4): the ONE pins editor, opened from the tech pack's "Pins…" and
 * from the gallery's "Callouts…". Left: Front │ Back (two pictures), the picture with its red numbered pins (tap places one, a drag
 * or the arrow keys move it, Enter goes to its words) and the hint. Right: "Pins on the front" + count + "Add a pin", one row per pin
 * (its number, its words, × "Take pin n out"), more than 7 → a warning that does not stop, "Taken out, and kept" with "Put back".
 * The foot has Close only: each change is saved at once (one PATCH of the picture: place, move, take out, put back), the words when
 * the field is left and on Close (no key lost). A new pin is kept when it has words (the database keeps none without).
 * owr-s4-17 (BASE owr-b-18; prototype techpack.js:181 `modal wide` = 860 px, v2.css:408; the head's pink pin tile `micon t-pink`; the foot
 * :189 `btn({ label:'Close', kind:'primary' })` alone): THE window frame at the design's 860, its head tile, no way-out button — Close is
 * the act (Escape, the × and the backdrop still close it, and save the words being typed as Close does).
 */
export function PinsWindow({ model, actions }: { model: PinsWindowModel; actions?: PinsWindowActions }) {
  return (
    <WithMessages namespaces={[NS]}>
      <Window model={model} actions={actions} />
    </WithMessages>
  )
}

function Window({ model, actions }: { model: PinsWindowModel; actions?: PinsWindowActions }) {
  const t = useT(NS)
  const flush = useRef<(() => void) | null>(null)
  const close = () => {
    flush.current?.()
    actions?.onClose?.()
  }
  return (
    <WindowShell
      open
      onClose={close}
      width={860}
      icon={MapPin}
      tone="pink"
      title={t('pins.title')}
      subtitle={t('pins.subtitle', { code: model.code, name: model.name })}
      leave={false}
      act={{ words: t('pins.close'), onAct: close }}
    >
      <PinsPanel model={model} actions={actions} flushRef={flush} />
    </WindowShell>
  )
}

/**
 * The window's body (exported for the design cases and the tests: the DS Modal draws nothing on the server): the picture and its pins,
 * the rows, the pins taken out, the status line. `flushRef` lets the window's Close save the words of the field being typed in.
 */
export function PinsPanel({ model, actions, flushRef }: { model: PinsWindowModel; actions?: PinsWindowActions; flushRef?: MutableRefObject<(() => void) | null> }) {
  const t = useT(NS)
  const picture = model.pictures.find((entry) => entry.id === model.pictureId) ?? model.pictures[0] ?? null
  // The window's own list per picture, made from the picture as it was read (`base`); a new read of the picture (a PATCH answered, a
  // refusal read again) merges: the picture's pins, the drafts it does not know yet, the words of the field being typed in.
  const [local, setLocal] = useState<Record<string, { base: PictureView; pins: Pin[] }>>({})
  const [said, setSaid] = useState<Said | null>(null)
  const typing = useRef<string | null>(null)
  const fields = useRef(new Map<string, HTMLInputElement>())
  const editable = model.held === null

  const current = (entry: PictureView): Pin[] => {
    const kept = local[entry.id]
    const fresh = pinsOf(entry.callouts)
    if (!kept) return fresh
    return kept.base === entry ? kept.pins : mergePins(fresh, kept.pins, typing.current)
  }
  const update = (entry: PictureView, change: (pins: Pin[]) => Pin[]): Pin[] => {
    const next = change(current(entry))
    setLocal((all) => ({ ...all, [entry.id]: { base: entry, pins: next } }))
    return next
  }
  const send = (entry: PictureView, pins: readonly Pin[]) => {
    const callouts = calloutsToSend(pins)
    if (!sameCallouts(callouts, calloutsToSend(pinsOf(entry.callouts)))) actions?.onSend?.(entry.id, callouts)
  }
  const focusWords = (key: string) => setTimeout(() => fields.current.get(key)?.focus(), 30)
  /** The field being typed in is left (Close, the other picture): its words are saved. */
  const flush = () => {
    const key = typing.current
    typing.current = null
    if (!picture || !key || !editable) return
    send(picture, update(picture, (pins) => settleWords(pins, key)))
  }

  if (flushRef) flushRef.current = flush

  if (!picture) return <p className="fw-pins-quiet">{t('pins.noPicture')}</p>

  const pins = current(picture)
  const live = livePins(pins)
  const out = outPins(pins)
  const side = picture.view === 'FRONT' ? 'front' : picture.view === 'BACK' ? 'back' : 'picture'

  const place = (x: number, y: number) => {
    if (!editable) return
    const made = addPin(current(picture), x, y)
    if ('refused' in made) {
      setSaid({ key: made.refused })
      return
    }
    update(picture, () => made.pins)
    setSaid(livePins(made.pins).length === PINS_WARN + 1 ? { key: 'pins.say.eight' } : null)
    focusWords(made.added.key)
  }
  const move = (key: string, x: number, y: number) => {
    if (!editable) return
    const next = update(picture, (all) => movePin(all, key, x, y))
    const pin = next.find((entry) => entry.key === key)
    if (pin && !isUnsent(pin)) send(picture, next)
  }
  const out1 = (pin: Pin) => {
    if (!editable) return
    const next = update(picture, (all) => takeOut(all, pin.key, new Date().toISOString()))
    if (isUnsent(pin)) return
    send(picture, next)
    setSaid({ key: 'pins.say.out', params: { n: pin.n } })
  }
  const back = (pin: Pin) => {
    if (!editable) return
    const result = putBack(current(picture), pin.key)
    if ('refused' in result) {
      setSaid({ key: result.refused })
      return
    }
    update(picture, () => result.pins)
    send(picture, result.pins)
    setSaid(null)
  }
  const stagePins: StagePin[] = live.map((pin) => ({ key: pin.key, n: pin.n, x: pin.x, y: pin.y, text: pin.text }))

  return (
    <div className="fw-pins-body">
        <div className="fw-pins-page">
          {model.pictures.length > 1 ? (
            <SegmentedControl
              size="sm"
              ariaLabel={t('pins.which')}
              value={picture.id}
              onChange={(id) => {
                flush()
                actions?.onPicture?.(id)
              }}
              options={model.pictures.map((entry) => ({ value: entry.id, label: entry.view === 'FRONT' ? t('pins.front') : entry.view === 'BACK' ? t('pins.back') : (entry.caption ?? t('pins.picture')) }))}
            />
          ) : null}
          <PinStage
            src={pictureSrc(picture)}
            alt={picture.caption ?? picture.file.name}
            pins={stagePins}
            noWords={t('pins.noWords')}
            empty={t('pins.noLook')}
            edit={
              editable
                ? {
                    onPlace: place,
                    onMove: move,
                    onFocusWords: focusWords,
                    labelOf: (pin) => (pin.text.trim() ? t('pins.label', { n: pin.n, words: pin.text.trim() }) : t('pins.labelNone', { n: pin.n })),
                  }
                : undefined
            }
          />
          {editable ? (
            <p className="fw-pins-hint">
              <Hand size={14} aria-hidden /> {t('pins.hint')}
            </p>
          ) : (
            <p className="fw-pins-hint">
              <Lock size={14} aria-hidden /> {model.held}
            </p>
          )}
        </div>
        <div className="fw-pins-side" aria-busy={model.busy || undefined}>
          <div className="fw-pins-sideh">
            <b>{t(`pins.on.${side}`)}</b>
            <SectionCount count={live.length} />
            <span className="fw-pins-grow" />
            <Button size="sm" heldReason={model.held} onClick={() => place(50, 50)}>
              <Plus size={14} aria-hidden /> {t('pins.add')}
            </Button>
          </div>
          {live.length === 0 ? <p className="fw-pins-quiet">{t('pins.none')}</p> : null}
          {live.length > 0 ? (
            <ol className="fw-pins-rows">
              {live.map((pin) => (
                <li key={pin.key} className="fw-pins-row">
                  <span className="fw-pins-no" aria-hidden>
                    {pin.n}
                  </span>
                  <span className="fw-pins-field">
                    <Input
                      size="sm"
                      ref={(node: HTMLInputElement | null) => {
                        if (node) fields.current.set(pin.key, node)
                        else fields.current.delete(pin.key)
                      }}
                      value={pin.text}
                      maxLength={PIN_WORDS_MAX}
                      placeholder={t('pins.placeholder')}
                      aria-label={t('pins.wordsLabel', { n: pin.n })}
                      disabled={!editable}
                      onFocus={() => {
                        typing.current = pin.key
                      }}
                      onChange={(event) => update(picture, (all) => setWords(all, pin.key, event.target.value))}
                      onBlur={() => {
                        if (typing.current === pin.key) flush()
                      }}
                    />
                    {isUnsent(pin) ? <small className="fw-pins-quiet">{t('pins.draft')}</small> : null}
                  </span>
                  <Button size="sm" variant="quiet" heldReason={model.held} aria-label={t('pins.takeOut', { n: pin.n })} onClick={() => out1(pin)}>
                    <X size={14} aria-hidden />
                  </Button>
                </li>
              ))}
            </ol>
          ) : null}
          {live.length > PINS_WARN ? (
            <Banner
              tone="warning"
              title={
                <span>
                  <b>{t('pins.many')}</b> {t('pins.manyBody')}
                </span>
              }
            />
          ) : null}
          <p className="fw-pins-quiet">{t('pins.oneThing')}</p>
          {out.length > 0 ? (
            <div className="fw-pins-outs">
              <b className="fw-pins-small">{t('pins.outTitle')}</b>
              {out.map((pin) => (
                <div key={pin.key} className="fw-pins-out">
                  <span className="fw-pins-outtext">{pin.text || pin.stored}</span>
                  <Button size="sm" heldReason={model.held} onClick={() => back(pin)}>
                    <Undo2 size={14} aria-hidden /> {t('pins.putBack')}
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
          <p className="fw-pins-said" role="status">
            {said ? t(said.key, said.params) : ''}
          </p>
        </div>
    </div>
  )
}
