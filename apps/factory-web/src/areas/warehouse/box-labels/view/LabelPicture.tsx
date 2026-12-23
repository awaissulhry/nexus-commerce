'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { boxLink, fewMarks, type BoxSignIn } from '@nexus/factory-domain/shipping/cartons/marks'
import { StoreImage } from '../../../../lib/store-address/StoreImage'
import { createScopedTranslator, messagesFor } from '../../../../lib/i18n/messages'
import type { Translate } from '../../../../lib/i18n/messages'
import { CODE_PART, logoPart, type LabelBlock, type LabelForm, type LabelPart, type LabelPicture as Picture } from '../model'
import '../box-labels.css'
import { readsLists } from '../../../../lib/i18n/program-lists'

/**
 * The live label (design 2): 100 × 150 mm, black on white in light and in dark (it is paper), in the printer's order and sizes
 * (apps/factory-api platform/print/layouts/shipping-marks-layout.ts: the same 330 × 495 units). Each part is a button that chooses its row
 * in "On the label". As the printer does, the rows shrink to 70 % when they are too many; past that the page says it does not all fit.
 * With almost nothing on it (fewMarks, the printer's rule) the box number is very big, the pieces stand under it and the QR is bigger.
 */
export const NS = 'warehouse-box-labels'
readsLists(NS)

/** The printed words, in the label's language (never the page's). */
export function useLabelWords(language: string): Translate {
  const locale = language === 'it' ? 'it' : 'en'
  return useMemo(() => createScopedTranslator(locale, messagesFor(locale, [NS]), NS), [locale])
}

export interface LabelPictureProps {
  readonly form: LabelForm
  readonly picture: Picture
  readonly pictures: Readonly<Record<string, string>>
  readonly signIn: BoxSignIn | null
  readonly chosen: string | null
  /** What the group is called for a screen reader, and what each part's button says it does. */
  readonly label: string
  readonly partLabel: (text: string) => string
  readonly logoLabel: (at: number) => string
  readonly codeLabel: string
  readonly onChoose?: ((part: string) => void) | undefined
  /** Everything was drawn, or some of it is cut: said under the label. */
  readonly onFits?: ((fits: boolean) => void) | undefined
}

const SCALES = [1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7]
/** While there is room an address stands larger, in the printer's steps, as long as none of its lines breaks for it. */
const ADDRESS_STEPS = [1.4, 1.25, 1.1]

export function LabelPicture({ form, picture, pictures, signIn, chosen, label, partLabel, logoLabel, codeLabel, onChoose, onFits }: LabelPictureProps) {
  const t = useLabelWords(form.language)
  const body = useRef<HTMLDivElement>(null)
  const { marks, blocks } = picture
  const few = fewMarks(marks)

  // The printer's own rule: whole when it fits, else smaller in steps, never below 70 %.
  useLayoutEffect(() => {
    const box = body.current
    if (!box) return
    const fit = () => {
      // A very big box number wider than the label shrinks to it, as on paper.
      const tile = few ? box.querySelector<HTMLElement>('.fw-bxl-tile') : null
      const hero = tile?.closest<HTMLElement>('.fw-bxl-hero')
      box.style.setProperty('--fw-bxl-k', '1')
      box.style.setProperty('--fw-bxl-t', '1')
      if (tile && hero && tile.offsetWidth > hero.clientWidth) box.style.setProperty('--fw-bxl-t', String(hero.clientWidth / tile.offsetWidth))
      const whole = () => box.scrollHeight <= box.clientHeight + 1
      const lines = [...box.querySelectorAll<HTMLElement>('.fw-bxl-address [data-line] > span')]
      const rows = () => lines.reduce((sum, line) => sum + line.getClientRects().length, 0)
      box.style.setProperty('--fw-bxl-a', '1')
      let fits = false
      for (const scale of SCALES) {
        box.style.setProperty('--fw-bxl-k', String(scale))
        fits = whole()
        if (fits) break
      }
      if (fits && lines.length > 0 && box.style.getPropertyValue('--fw-bxl-k') === '1') {
        const plain = rows()
        const step = ADDRESS_STEPS.find((each) => {
          box.style.setProperty('--fw-bxl-a', String(each))
          return whole() && rows() === plain
        })
        if (step === undefined) box.style.setProperty('--fw-bxl-a', '1')
      }
      onFits?.(fits)
    }
    fit()
    // The label's own letters may load after it is drawn, and they are wider.
    let live = true
    void document.fonts?.ready.then(() => live && fit())
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
    watch?.observe(box)
    return () => {
      live = false
      watch?.disconnect()
    }
  }, [picture, few, onFits])

  const Part = ({ id, text, className, children }: { id: string; text: string; className?: string; children: ReactNode }) => (
    <button type="button" className={`fw-bxl-part${className ? ` ${className}` : ''}`} data-chosen={chosen === id || undefined} aria-pressed={chosen === id} aria-label={partLabel(text)} onClick={() => onChoose?.(id)}>
      {children}
    </button>
  )
  const named = (part: LabelPart): string => [part.label, part.text].filter(Boolean).join(': ')

  const draw = (block: LabelBlock, at: number): ReactNode => {
    switch (block.kind) {
      case 'hero':
        return (
          <div key={at} className="fw-bxl-hero">
            {block.box && Part({ id: block.box.id, text: named(block.box), children: <Tile word={block.box.label} number={marks.box.number} after={marks.box.count === null ? '' : `${t('label.of')} ${marks.box.count}`} /> })}
            {block.pieces && Part({ id: block.pieces.id, text: named(block.pieces), children: <Pieces count={marks.pieces} word={block.pieces.named ? block.pieces.label : t('label.pieces', { count: marks.pieces })} /> })}
          </div>
        )
      case 'big':
        return (
          <div key={at}>
            {Part({
              id: block.part.id,
              text: named(block.part),
              className: 'fw-bxl-big',
              children: (
                <>
                  {block.part.label && <i>{block.part.label}</i>}
                  <b>{block.part.text}</b>
                </>
              ),
            })}
          </div>
        )
      case 'address':
        return (
          <div key={at}>
            {Part({
              id: block.part.id,
              text: named(block.part),
              className: `fw-bxl-address${block.big ? ' fw-bxl-big' : ''}`,
              children: (
                <>
                  {(block.deliverTo || block.part.label) && <i>{block.deliverTo ? t('label.deliverTo') : block.part.label}</i>}
                  {block.lines.map((line, index) => (block.big && index === 0 ? <b key={line}>{line}</b> : <span key={`${index} ${line}`} data-line><span>{line}</span></span>))}
                </>
              ),
            })}
          </div>
        )
      case 'tables':
        return (
          <div key={at} className="fw-bxl-tables" data-chosen={chosen === block.sizes || undefined}>
            {block.title && <i>{block.title}</i>}
            {marks.groups.map((group) => (
              <div key={`${group.style} ${group.colour}`}>
                {(block.style || block.colour) && (
                  <div className="fw-bxl-head" data-big={block.bigHead || undefined}>
                    {block.style && Part({ id: block.style, text: group.style, children: group.style })}
                    {block.style && block.colour && ', '}
                    {block.colour && Part({ id: block.colour, text: group.colour, children: group.colour })}
                  </div>
                )}
                {Part({
                  id: block.sizes,
                  text: group.sizes.map((entry) => `${entry.size} ${entry.quantity}`).join(', '),
                  className: 'fw-bxl-cells',
                  children: group.sizes.map((entry) => (
                    <span key={entry.size} data-big={block.big || undefined}>
                      <i>{entry.size}</i>
                      <b>{entry.quantity}</b>
                    </span>
                  )),
                })}
              </div>
            ))}
          </div>
        )
      case 'facts':
        return (
          <div key={at} className="fw-bxl-facts" data-one={block.parts.length === 1 || undefined}>
            {block.parts.map((part) => (
              <div key={part.id}>
                {Part({
                  id: part.id,
                  text: named(part),
                  className: 'fw-bxl-fact',
                  children: (
                    <>
                      {part.label && <i>{part.label}</i>}
                      <span>{part.text}</span>
                    </>
                  ),
                })}
              </div>
            ))}
          </div>
        )
      case 'framed':
        return (
          <div key={at}>
            {Part({ id: block.part.id, text: named(block.part), className: `fw-bxl-framed${block.big ? ' fw-bxl-framed-big' : ''}`, children: named(block.part) })}
          </div>
        )
    }
  }

  const alone = blocks.length === 0
  return (
    <div className="fw-bxl-paper" role="group" aria-label={label}>
      <div className="fw-bxl-sheet" data-few={few || undefined}>
        {form.logos.length > 0 && (
          <div className="fw-bxl-logos">
            {form.logos.map((logo, at) => (
              <div key={logo.fileId}>
                {Part({ id: logoPart(at), text: logoLabel(at), children: <StoreImage src={pictures[logo.fileId]} alt="" fallback={<span>{logoLabel(at)}</span>} /> })}
              </div>
            ))}
          </div>
        )}
        <div ref={body} className="fw-bxl-body" style={{ '--fw-bxl-k': 1 } as CSSProperties}>
          {alone ? (
            <div className="fw-bxl-hero">
              <Tile word={t('label.box')} number={marks.box.number} after={marks.box.count === null ? '' : `${t('label.of')} ${marks.box.count}`} />
              <Pieces count={marks.pieces} word={t('label.pieces', { count: marks.pieces })} />
            </div>
          ) : (
            blocks.map(draw)
          )}
        </div>
        {marks.link !== null && (
          <div className="fw-bxl-foot">
            {Part({
              id: CODE_PART,
              text: codeLabel,
              children: (
                <>
                  <Code code={marks.code} signIn={signIn} />
                  <span>
                    <b>{marks.code}</b>
                    <span>{t('label.scan')}</span>
                  </span>
                </>
              ),
            })}
          </div>
        )}
      </div>
    </div>
  )
}

const Tile = ({ word, number, after }: { word: string; number: number; after: string }) => (
  <span className="fw-bxl-tile">
    <i>{word}</i>
    <b>{number}</b>
    <i>{after}</i>
  </span>
)
const Pieces = ({ count, word }: { count: number; word: string }) => (
  <span className="fw-bxl-pieces">
    <b>{count}</b> {word}
  </span>
)

/** The QR of the sample box's address, as a printed one has it, on this server; the encoder loads with the picture, not with the page. */
function Code({ code, signIn }: { code: string; signIn: BoxSignIn | null }) {
  const tenant = signIn?.tenant
  const company = signIn?.company
  const [drawn, setDrawn] = useState<{ path: string; side: number } | null>(null)
  useEffect(() => {
    let live = true
    void import('@nexus/ui/components/QrCode/qrCodeModel').then(({ qrMatrix, qrPath }) => {
      const matrix = qrMatrix(boxLink(window.location.origin, code, tenant && company ? { tenant, company } : null))
      if (live) setDrawn({ path: qrPath(matrix, 0), side: matrix.size })
    })
    return () => {
      live = false
    }
  }, [code, tenant, company])
  return (
    <svg className="fw-bxl-qr" viewBox={`0 0 ${drawn?.side ?? 1} ${drawn?.side ?? 1}`} shapeRendering="crispEdges" aria-hidden>
      {drawn && <path d={drawn.path} />}
    </svg>
  )
}
