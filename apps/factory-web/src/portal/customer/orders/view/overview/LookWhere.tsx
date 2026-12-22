'use client'

import { StoreImage } from '../../../../../lib/store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { useState, type ReactNode } from 'react'
import { ArrowRight, Check, CheckCheck, Factory, Hourglass, ImageIcon, List, Mail, Route, Truck, XCircle } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import type { OrderLine } from '../../api'
import type { LifeStep, LifeStepModel, OrderLife } from '../../overview/look'
import { useOrderWords } from '../../words'
import { Section, type SectionTone } from '../sections'
import { DeptStrip, type DeptTile } from '../../../../../lib/department/view/DeptStrip' // owr-s2-where-tiles
import { FileTag, MockCap, MockSheet, MockStage, MockStrip, MockThumb, type MockupSheets } from '../../../../../lib/mockup-view/MockupView' // owr-s2-where: the ONE face of a design page
import './look.css'
import { LINES_IN_LEAD, linesLeftOut } from '../../../../../lib/mockup-view/where-lines'
import '../../../../../lib/mockup-view/small.css' // Owner round 2026-12-17: the design page small in the lead card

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
  /** owr-s2-where: the lines' design pages drawn (by `mockup.fileId`); absent or null: none drawn yet. */
  readonly sheets?: MockupSheets | null
  /** owr-s2-where-tiles: in production at + Progress, the order's departments with the pieces there (P/ui.js:70 deptStrip); null: none. */
  readonly tiles?: readonly DeptTile[] | null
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
      <div className="fw-plk-hero fw-mk-small">
        <MockViewer lines={model.lines} sheets={model.sheets ?? null} onPicture={onPicture} onOpenBig={onOpenBig} />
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
          {model.tiles && model.tiles.length > 0 ? <DeptStrip tiles={model.tiles} kind="pieces" /> : null}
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
      {url ? <StoreImage src={url} alt="" loading="lazy" /> : <ImageIcon size={Math.round(size / 2)} aria-hidden />}
    </span>
  )
}

export const lineName = (line: OrderLine, t: (key: string, params?: Readonly<Record<string, string | number>>) => string) =>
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
 * owr-s2-where (the Owner's picture of 2026-12-02; P/ui.js:207-238 mockPage / mockViewer, v2.css:689 + 718-732): the design's face, the
 * ONE face of both doors (lib/mockup-view) — the dotted stage holds the line's design PAGE itself (its own file drawn: `sheets`, the
 * page's read), white paper in its own shape, whole; the file row carries the file's type tile (PDF red, JPG / PNG blue); the strip holds
 * each line's page, 112 px. A line with no design file keeps its FRONT / BACK pair, else its one picture, laid on the paper.
 */
function MockViewer({ lines, sheets, onPicture, onOpenBig }: { lines: readonly OrderLine[]; sheets: MockupSheets | null; onPicture?: (() => void) | undefined; onOpenBig?: OpenBig | undefined }): ReactNode {
  const { t } = useOrderWords()
  const [at, setAt] = useState(0)
  const index = Math.max(0, Math.min(lines.length - 1, at))
  const line = lines[index] ?? null
  const shown = line !== null && (Boolean(line.mockup) || pairOf(line) !== null || Boolean(line.picture?.small?.url))
  const name = line ? lineName(line, t) : ''
  const big = onOpenBig && line?.mockup?.fileId ? { fileId: line.mockup.fileId, name: line.mockup.name } : null // owr-s2-19 step 2
  return (
    <div className="fw-plk-mock">
      <MockStage plain={!shown} {...(big && onOpenBig ? { open: (returnTo: HTMLElement) => onOpenBig(big, returnTo), openLabel: t('look.mock.bigAria'), openTitle: t('look.mock.bigTitle'), openShort: t('look.mock.big') } : {})}>
        {line && shown ? <LinePage line={line} sheets={sheets} name={name} /> : <ImageIcon size={40} aria-hidden />}
      </MockStage>
      {shown && line ? (
        <MockCap
          tile={line.mockup ? <FileTag name={line.mockup.name} /> : null}
          name={line.mockup ? line.mockup.name : name}
          sub={line.mockup ? t('look.mock.a4') : (line.material?.name ?? t('look.lines.noMaterial')) /* owr-b-83 (F16): the leather, never the colour */}
          end={lines.length > 1 ? <Pill tone="neutral">{t('look.mock.of', { at: index + 1, count: lines.length })}</Pill> : null}
        />
      ) : (
        <MockCap
          tile={null}
          name={t('look.mock.none')}
          sub={t('look.mock.noneHint')}
          end={
            onPicture ? (
              <Button size="sm" variant="secondary" onClick={onPicture}>
                <ImageIcon size={14} aria-hidden /> {t('look.mock.attach')}
              </Button>
            ) : null
          }
        />
      )}
      {lines.length > 1 && lines.some((entry) => entry.mockup || entry.picture?.small || pairOf(entry)) ? (
        <MockStrip label={t('look.mock.strip')}>
          {lines.map((entry, k) => (
            <MockThumb key={entry.id} pressed={k === index} label={lineName(entry, t)} onPick={() => setAt(k)}>
              <LinePage line={entry} sheets={sheets} name={lineName(entry, t)} small />
            </MockThumb>
          ))}
        </MockStrip>
      ) : null}
    </div>
  )
}

/**
 * owr-s2-where — one line's page on the paper: its design file drawn (its own shape; "The page is drawn…" while it draws), else its FRONT
 * and BACK side by side with their small caps words (P/ui.js mockPage `.mk-v`), else its one picture — on an A4 page across.
 * S2 review: a design file the browser could not draw (an .ai, a .psd, a failed read: 'failed') falls back to the pair or the one picture,
 * never an empty page; with neither, the page says it could not be drawn.
 */
export function LinePage({ line, sheets, name, small = false }: { line: OrderLine; sheets: MockupSheets | null; name: string; small?: boolean }): ReactNode {
  const { t } = useOrderWords()
  const fileId = line.mockup?.fileId ?? null
  const pair = pairOf(line)
  const url = line.picture?.small?.url ?? null
  const sheet = fileId ? (sheets?.get(fileId) ?? null) : null
  if (line.mockup && fileId && sheet !== 'failed') {
    return <MockSheet src={sheet?.src ?? null} width={sheet?.width ?? 297} height={sheet?.height ?? 210} waiting={small ? '' : t('look.mock.drawing')} alt={small ? '' : name} />
  }
  if (sheet === 'failed' && !pair && !url) return <MockSheet src={null} width={297} height={210} waiting={small ? '' : t('look.mock.failed')} />
  return (
    <MockSheet width={297} height={210} waiting="">
      {pair ? (
        <span className="fw-plk-pair">
          <figure className="fw-plk-side">
            {pair.front ? <StoreImage src={pair.front} alt={small ? '' : t('look.mock.frontOf', { line: name })} /> : <ImageIcon size={small ? 14 : 32} aria-hidden />}
            {small ? null : <figcaption>{t('look.mock.front')}</figcaption>}
          </figure>
          <figure className="fw-plk-side">
            {pair.back ? <StoreImage src={pair.back} alt={small ? '' : t('look.mock.backOf', { line: name })} /> : <ImageIcon size={small ? 14 : 32} aria-hidden />}
            {small ? null : <figcaption>{t('look.mock.back')}</figcaption>}
          </figure>
        </span>
      ) : url ? (
        <StoreImage className="fw-plk-one" src={url} alt={small ? '' : name} />
      ) : (
        <span className="fw-plk-one is-none">
          <ImageIcon size={small ? 14 : 32} aria-hidden />
        </span>
      )}
    </MockSheet>
  )
}

/**
 * PROGRESS BY LINE (outside production): each line with its picture, its pieces and where it is; "All lines" opens Lines. Owner round
 * 2026-12-17 (question 1 = A): the first LINES_IN_LEAD lines, the count and the button say the whole order ("All 12 lines").
 */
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
            <List size={14} aria-hidden /> {linesLeftOut(lines.length) ? t('look.progress.allCount', { count: lines.length }) : t('look.progress.all')}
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
          {lines.slice(0, LINES_IN_LEAD).map((line) => {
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
