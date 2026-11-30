'use client'

import { useState, type ReactNode } from 'react'
import { ArrowRight, Check, CheckCheck, Expand, Factory, Hourglass, ImageIcon, List, Mail, Route, Truck, XCircle } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import type { OrderLine } from '../../api'
import type { LifeStep, LifeStepModel, OrderLife } from '../../overview/look'
import { useOrderWords } from '../../words'
import { Section, type SectionTone } from '../sections'
import './look.css'

/**
 * owb-po-lm3 (LOOK MATCH; design `rec.js orderBody('portal')` › where, `ui.js mockViewer()`, `lifeLine()`, `rec.js nextBox()`,
 * `whereTable()`) — "Where your order is", the Overview's wide lead section: its answer ("Confirmed. The factory prepares the work."),
 * LEFT the design of a line big with the strip of every line's picture, RIGHT the five steps, the NEXT STEP box (Pieces · Promised ·
 * Open points) and — outside production — PROGRESS BY LINE (each line with its picture and where it is) with "All lines".
 */

export interface WhereLookModel {
  readonly life: OrderLife
  readonly tone: SectionTone
  readonly head: string
  readonly line: string | null
  readonly cancelled: string | null
  readonly steps: readonly LifeStepModel[]
  readonly next: string
  readonly facts: { readonly pieces: number; readonly promised: string; readonly open: number }
  readonly lines: readonly OrderLine[]
  /** Each line's place ("The factory prepares it", "2 of 7 shipped" …); null: no PROGRESS BY LINE here (production draws its own card). */
  readonly where: ((line: OrderLine) => { readonly words: string; readonly tone: 'neutral' | 'info' | 'success' | 'warning' }) | null
  readonly linesHref: string
  readonly info: string
  /** The production read failed: said here with Try again (the rest of the tab works). */
  readonly failed: string | null
}

const STEP_ICON: Readonly<Record<LifeStep, ReactNode>> = {
  sent: <Mail size={16} aria-hidden />,
  confirmed: <Check size={16} aria-hidden />,
  production: <Factory size={16} aria-hidden />,
  shipped: <Truck size={16} aria-hidden />,
  delivered: <CheckCheck size={16} aria-hidden />,
}

/** owr-s2-19 step 2: "Open big" — the host opens the line's design file (its `mockup.fileId`) in the ONE file viewer; the stage is its door. */
export type OpenBig = (file: { readonly fileId: string; readonly name: string }, returnTo: HTMLElement | null) => void

export function WhereLook({ model, onPicture, onRetry, onOpenBig }: { model: WhereLookModel; onPicture?: () => void; onRetry?: () => void; onOpenBig?: OpenBig }): ReactNode {
  const { t } = useOrderWords()
  return (
    <Section
      id="where"
      title={t('look.where.title')}
      icon={<Route size={16} aria-hidden />}
      tone={model.tone}
      info={model.info}
      answer={
        <>
          <strong>{model.head}.</strong>
          {model.line ? ` ${model.line}` : ''}
        </>
      }
    >
      <div className="fw-plk-hero">
        <MockViewer lines={model.lines} onPicture={onPicture} onOpenBig={onOpenBig} />
        <div className="fw-plk-stack">
          {model.cancelled ? (
            <p className="fw-plk-stop">
              <XCircle size={16} aria-hidden /> {model.cancelled}
            </p>
          ) : (
            <LifeLine steps={model.steps} label={t('look.where.steps')} />
          )}
          {model.failed ? (
            <Banner
              tone="danger"
              title={model.failed}
              action={
                onRetry ? (
                  <Button size="sm" onClick={onRetry}>
                    {t('look.retry')}
                  </Button>
                ) : undefined
              }
            />
          ) : null}
          <NextBox model={model} />
          {model.where ? <WhereTable lines={model.lines} where={model.where} linesHref={model.linesHref} /> : null}
        </div>
      </div>
    </Section>
  )
}

/** The five steps: an icon dot each (done: a check), its word and its sub-line ("Done", "Now", "To come"). */
export function LifeLine({ steps, label }: { steps: readonly LifeStepModel[]; label: string }): ReactNode {
  return (
    <ol className="fw-plk-life" aria-label={label}>
      {steps.map((step) => (
        <li key={step.key} className={`is-${step.state}`} aria-current={step.state === 'now' ? 'step' : undefined}>
          <span className="fw-plk-dot">{step.state === 'done' ? <Check size={16} aria-hidden /> : STEP_ICON[step.key]}</span>
          <span className="fw-plk-lab">{step.label}</span>
          <span className="fw-plk-sub">{step.sub}</span>
        </li>
      ))}
    </ol>
  )
}

function NextBox({ model }: { model: WhereLookModel }): ReactNode {
  const { t } = useOrderWords()
  return (
    <div className="fw-plk-next">
      <div className="fw-plk-next-row">
        <span className={`fw-pord-sec-tile fw-pord-tone-${model.tone}`} aria-hidden="true">
          <ArrowRight size={16} aria-hidden />
        </span>
        <div>
          <div className="fw-plk-k">{t('look.next.title')}</div>
          <div className="fw-plk-v">{model.next}</div>
        </div>
      </div>
      <div className="fw-plk-facts">
        {(
          [
            [t('look.facts.pieces'), String(model.facts.pieces)],
            [t('look.facts.promised'), model.facts.promised],
            [t('look.facts.open'), String(model.facts.open)],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <div className="fw-plk-k">{label}</div>
            <div className="fw-plk-v">{value}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** A line's picture (its design), or a quiet garment tile. */
export function LinePicture({ line, size = 34 }: { line: Pick<OrderLine, 'picture'> & { readonly style: OrderLine['style'] }; size?: number }): ReactNode {
  const url = line.picture?.small?.url ?? null
  return (
    <span className="fw-plk-pic" style={{ width: size, height: size }}>
      {url ? <img src={url} alt="" loading="lazy" /> : <ImageIcon size={Math.round(size / 2)} aria-hidden />}
    </span>
  )
}

const lineName = (line: OrderLine, t: (key: string, params?: Readonly<Record<string, string | number>>) => string) =>
  t('look.lines.lineName', { seq: line.seq, product: line.style ? line.style.name.trim() || line.style.code : line.description?.trim() || t('look.lines.inWords') })

/**
 * owr-s2-6 (P11 c, D3 a; P/ui.js mockPage: "FRONT" and "BACK" side by side on the page, in the line's colour): the line's front + back
 * pair (owr-s2-1's `pictures`), else null — the viewer keeps the line's one picture.
 */
export function pairOf(line: Pick<OrderLine, 'pictures'> | null): { readonly front: string | null; readonly back: string | null } | null {
  const front = line?.pictures?.front?.small?.url ?? null
  const back = line?.pictures?.back?.small?.url ?? null
  return front || back ? { front, back } : null
}

/**
 * LEFT: the design of one line big, its name and "1 of 3", the strip of every line's picture (no picture: "No picture yet").
 * owr-s2-6 (P11; P/ui.js mockViewer): a line with its design file says the file's NAME and "A4 page · front and back on one page"; the
 * page shows the line's FRONT and BACK in its colour when they are marked (D3 a), else its one picture.
 * owr-s2-19 step 2 (P/ui.js:231 `mk-stage` "Open it big" + `mk-zoom` "⤢ Open big"): a line whose design file the customer may open
 * (`mockup.fileId`, owr-s2-9c) makes the whole stage a door — "Open the mockup big" — to that file in the ONE file viewer; the pill
 * "Open big" shows on hover and focus (always on a touch screen). No file: the stage stays a picture.
 */
function MockViewer({ lines, onPicture, onOpenBig }: { lines: readonly OrderLine[]; onPicture?: () => void; onOpenBig?: OpenBig | undefined }): ReactNode {
  const { t } = useOrderWords()
  const [at, setAt] = useState(0)
  const index = Math.max(0, Math.min(lines.length - 1, at))
  const line = lines[index] ?? null
  const url = line?.picture?.small?.url ?? null
  const pair = pairOf(line)
  const name = line ? lineName(line, t) : ''
  const shown = pair !== null || url !== null
  const big = onOpenBig && line?.mockup?.fileId ? { fileId: line.mockup.fileId, name: line.mockup.name } : null // owr-s2-19 step 2
  return (
    <div className="fw-plk-mock">
      <div className={`fw-plk-stage${shown ? '' : ' is-plain'}${pair ? ' is-pair' : ''}${big ? ' is-big' : ''}`}>
        {pair ? (
          <>
            <figure className="fw-plk-side">
              {pair.front ? <img src={pair.front} alt={t('look.mock.frontOf', { line: name })} /> : <ImageIcon size={32} aria-hidden />}
              <figcaption>{t('look.mock.front')}</figcaption>
            </figure>
            <figure className="fw-plk-side">
              {pair.back ? <img src={pair.back} alt={t('look.mock.backOf', { line: name })} /> : <ImageIcon size={32} aria-hidden />}
              <figcaption>{t('look.mock.back')}</figcaption>
            </figure>
          </>
        ) : url ? (
          <img src={url} alt={name} />
        ) : (
          <ImageIcon size={40} aria-hidden />
        )}
        {big && onOpenBig ? (
          // owr-s2-19 step 2: the stage's door over the whole page (a button holds no figure: it lies over the stage, the pill at its corner).
          <button type="button" className="fw-plk-big" aria-label={t('look.mock.bigAria')} title={t('look.mock.bigTitle')} onClick={(event) => onOpenBig(big, event.currentTarget)}>
            <span className="fw-plk-zoom">
              <Expand size={13} aria-hidden />
              <span>{t('look.mock.big')}</span>
            </span>
          </button>
        ) : null}
      </div>
      <div className="fw-plk-cap">
        {shown && line ? (
          <>
            <span className="fw-plk-fn">
              <strong>{line.mockup ? line.mockup.name : name}</strong>
              <span className="fw-plk-sub">{line.mockup ? t('look.mock.a4') : (line.colourway?.name ?? t('look.lines.noMaterial'))}</span>
            </span>
            {lines.length > 1 ? <Pill tone="neutral">{t('look.mock.of', { at: index + 1, count: lines.length })}</Pill> : null}
          </>
        ) : (
          <>
            <span className="fw-plk-fn">
              <strong>{t('look.mock.none')}</strong>
              <span className="fw-plk-sub">{t('look.mock.noneHint')}</span>
            </span>
            {onPicture ? (
              <Button size="sm" variant="secondary" onClick={onPicture}>
                <ImageIcon size={14} aria-hidden /> {t('look.mock.attach')}
              </Button>
            ) : null}
          </>
        )}
      </div>
      {lines.length > 1 && lines.some((entry) => entry.picture?.small || pairOf(entry)) ? (
        <div className="fw-plk-strip" role="group" aria-label={t('look.mock.strip')}>
          {lines.map((entry, k) => (
            <button key={entry.id} type="button" className="fw-plk-th" aria-pressed={k === index} aria-label={lineName(entry, t)} onClick={() => setAt(k)}>
              {/* owr-s2-6 (P11): the thumb in the line's colour — its front when marked, else its one picture. */}
              <LinePicture line={pairOf(entry)?.front ? { style: entry.style, picture: entry.pictures?.front ?? null } : entry} size={56} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** PROGRESS BY LINE (outside production): each line with its picture, its pieces and where it is; "All lines" opens Lines. */
function WhereTable({ lines, where, linesHref }: { lines: readonly OrderLine[]; where: NonNullable<WhereLookModel['where']>; linesHref: string }): ReactNode {
  const { t } = useOrderWords()
  return (
    <div className="fw-plk-where">
      {/* owb-po-lm6: the small caps are the label's only — "All lines" keeps its own case (the design's button). */}
      <div className="fw-plk-where-h">
        <span className="fw-pord-rows-h">
          {t('look.progress.title')}
          <span className="fw-pord-sec-n">{lines.length}</span>
        </span>
        <Button asChild size="sm" variant="secondary">
          <a href={linesHref}>
            <List size={14} aria-hidden /> {t('look.progress.all')}
          </a>
        </Button>
      </div>
      <table className="fw-plk-table">
        <thead>
          <tr>
            <th aria-label={t('look.progress.picture')} />
            <th>{t('look.progress.piece')}</th>
            <th>{t('look.progress.whereItIs')}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const place = where(line)
            return (
              <tr key={line.id}>
                <td className="fw-plk-pc">
                  <LinePicture line={line} />
                </td>
                <td>
                  {lineName(line, t)} <span className="fw-plk-sub">· {t('look.lines.pieces', { count: line.quantity })}</span>
                </td>
                <td data-label={t('look.progress.whereItIs')}>
                  <Pill tone={place.tone}>
                    {place.tone === 'neutral' ? <Hourglass size={12} aria-hidden /> : null} {place.words}
                  </Pill>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
