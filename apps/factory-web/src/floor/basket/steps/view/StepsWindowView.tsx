'use client'

import { Check, ChevronLeft, CircleAlert, Ellipsis, Lock, MapPin, Package, RotateCcw, Route, X } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass, type Department } from '../../../../lib/department/model'
import { DeptChip } from '../../../../lib/department/view/DeptChip'
import type { RowPicture } from '../../../../lib/record-picture/model'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { FloorWords, useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { useT } from '../../../../lib/i18n/provider'
import { BASKET_NS, StepDot, useFloorWindowLabels } from '../../parts'
import { RouteEditorFoot, RouteEditorView, type RouteEditorAction, type RouteEditorModel } from '../../route/view/RouteEditorView'
import { BACK_WHY, READY_KEY, type BackWhy, type Choice, type ManyRow, type StepRow } from '../model'
// owr-s5-17 (look row W-82 (4)): a basket's shown name is "B-0001J1" (the paper's), never its card code.
import { basketNameOf } from '../../model'
// owr-s5-19 step 6 (look row W-94 (1)): a Choose row says what the basket is and its pieces as every basket row does (row-words).
import { BasketSub, subLineOf, usePiecesWord } from '../../row-words'
import '../../basket.css'

/**
 * owb-fl6 step 1 (design § 5zg A "Change the step"; P/fsteps.js fstepsModal) — the Steps window, a centred window that is a sheet on a
 * phone: one row per step of the route and "Ready to ship"; a done step is ticked (and says Back), the step it is at says "It is here",
 * the next "Next". A tap on a step puts the basket there: no "Are you sure?". A move back asks one thing: why (Work again · Moved by
 * mistake · Other). A worker reads "Only the team leader moves a basket back." and "Only the team leader changes the route."; a team
 * leader has "Change the route" in the foot. Many baskets (Change all on an order): Which baskets? All · the ones at one step · Choose
 * (tick them), then a tap on a department. owb-fl-lm2b (look match, P/fsteps.js fstepsModal, sRow, fsHead): the basket's picture row
 * (label · customer · number) on top; each step a row with its number in a disc of its colour and its ONE name (done: a filled disc with
 * a tick and "Back"; where it is: the row in its colour, "It is here"; the next: "Next"); "Ready to ship" with a box; the foot's one
 * button or line. View only.
 */

/** The picture row on top (P fsHead): one basket (its picture, label, customer and number) or an order (its label and how many). */
export interface StepsHead {
  readonly id: string
  readonly code: string
  readonly label: string | null
  readonly customerCode: string | null
  readonly picture: RowPicture | null
  readonly held: { readonly url: string; readonly expiresAt: string } | null
  /** Many baskets: how many (no number then). */
  readonly count?: number
}

export interface StepsWindowModel {
  readonly open: boolean
  readonly title: string
  /** The picture row; absent: none (a read not there yet). */
  readonly head?: StepsHead | null
  readonly state: 'loading' | 'ready' | 'failed'
  readonly mode: 'steps' | 'why' | 'route' | 'done'
  /** One basket: its rows; off its route: said above them. */
  readonly one: { readonly rows: readonly StepRow[]; readonly offRoute: boolean } | null
  /** Many baskets: the rows (departments + Ready to ship), the baskets and the choice. */
  readonly many: {
    readonly rows: readonly ManyRow[]
    /**
     * owr-s5-19 step 6 (W-94 (1); P fwrow): each basket with what its Choose row draws — `label` what it is, `pieces` (null: one
     * garment), `picture` + `held` its picture (none: the picture part's shirt mark). Absent: none named.
     */
    readonly baskets: readonly {
      readonly bundleId: string
      readonly code: string
      readonly here: Department | null
      readonly chosen: boolean
      readonly label?: string | null
      readonly pieces?: number | null
      readonly picture?: RowPicture | null
      readonly held?: { readonly url: string; readonly expiresAt: string } | null
    }[]
    readonly choice: Choice
    readonly at: readonly { readonly id: string; readonly dept: Department | null; readonly count: number }[]
    readonly chosen: number
  } | null
  readonly leader: boolean
  /** Something is still to come: the leader may change the route. */
  readonly canRoute: boolean
  /** Where a move back goes (the why screen). */
  readonly whyTo: { readonly dept: Department | null; readonly ready: boolean; readonly name: string } | null
  readonly route: RouteEditorModel | null
  /** A refusal or a result, in words. */
  readonly said: string | null
  /** The result screen's lines (after a move of many with some staying, a route saved with a warning). */
  readonly done: readonly string[]
  readonly busy: boolean
  /**
   * owr-s5-n1 (look17b L17b-2 (1); P/fsteps.js:30 sNameL): on an Urdu floor, by department id, its English short name — a row's small
   * line under its Urdu name (basket/model deptEnglishOf). Absent, or a department not in it: one line, as before.
   */
  readonly english?: Readonly<Record<string, string>>
}

export type StepsWindowAction =
  | { readonly type: 'close' }
  | { readonly type: 'row'; readonly key: string }
  | { readonly type: 'why'; readonly why: BackWhy }
  | { readonly type: 'whyBack' }
  | { readonly type: 'choice'; readonly choice: Choice }
  | { readonly type: 'tick'; readonly bundleId: string }
  | { readonly type: 'route' }
  | { readonly type: 'retry' }
  | { readonly type: 'edit'; readonly action: RouteEditorAction }

export function StepsWindowView({ model, onAction }: { readonly model: StepsWindowModel; readonly onAction: (action: StepsWindowAction) => void }) {
  // owr-s5-n1 (look17b L17b-2 (2)): the window's x says the floor's Close in Urdu
  const labels = useFloorWindowLabels()
  return (
    <Modal open={model.open} onClose={() => onAction({ type: 'close' })} title={model.title} size="md" sheet className="fw-floor-dialog" labels={labels} footer={<StepsFoot model={model} onAction={onAction} />}>
      <StepsBody model={model} onAction={onAction} />
    </Modal>
  )
}

/** The window's foot (it never scrolls away): a leader's Change the route; a worker's words; the route editor's Back and Save. */
export function StepsFoot({ model, onAction }: { readonly model: StepsWindowModel; readonly onAction: (action: StepsWindowAction) => void }) {
  const tb = useT(BASKET_NS)
  if (model.state !== 'ready') return null
  if (model.mode === 'route' && model.route) return <RouteEditorFoot model={model.route} onAction={(action) => onAction({ type: 'edit', action })} />
  if (model.mode === 'done') {
    return (
      <div className="fw-bk-foot is-one">
        <FloorButton size="lg" variant="primary" icon={<Check />} onClick={() => onAction({ type: 'close' })}>
          {tb('steps.close')}
        </FloorButton>
      </div>
    )
  }
  if (model.mode !== 'steps') return null
  if (!model.leader) {
    return (
      <p className="fw-bk-steps-note">
        <Lock aria-hidden="true" />
        <span>{tb('steps.leaderRoute')}</span>
      </p>
    )
  }
  return model.canRoute ? (
    <div className="fw-bk-foot is-one">
      <FloorButton size="md" variant="secondary" className="fw-bk-inl" icon={<Route />} onClick={() => onAction({ type: 'route' })}>
        {tb('route.title')}
      </FloorButton>
    </div>
  ) : null
}

/** The window's body: the rows (one basket or many), the why of a move back, the route editor, a result. */
export function StepsBody({ model, onAction }: { readonly model: StepsWindowModel; readonly onAction: (action: StepsWindowAction) => void }) {
  const tb = useT(BASKET_NS)
  return (
    <div className="fw-bk-steps">
      {model.head && model.state === 'ready' ? <StepsHeadRow head={model.head} /> : null}
      {model.state === 'loading' ? (
        <p className="fw-bk-muted" aria-busy="true">
          {tb('steps.loading')}
        </p>
      ) : null}
      {model.state === 'failed' ? (
        <p role="alert" className="fw-floor-notice" data-tone="danger">
          {tb('steps.failed')}{' '}
          <FloorButton size="md" variant="secondary" onClick={() => onAction({ type: 'retry' })}>
            {tb('page.retry')}
          </FloorButton>
        </p>
      ) : null}
      {model.said ? (
        <p role="status" className="fw-floor-notice" data-tone="warning">
          <span className="fw-floor-inline-icon" aria-hidden="true">
            <CircleAlert />
          </span>
          <bdi>{model.said}</bdi>
        </p>
      ) : null}
      {model.state === 'ready' && model.mode === 'steps' && model.one ? <OneRows model={model} rows={model.one.rows} offRoute={model.one.offRoute} onAction={onAction} /> : null}
      {model.state === 'ready' && model.mode === 'steps' && model.many ? <ManyRows many={model.many} busy={model.busy} english={model.english} onAction={onAction} /> : null}
      {model.state === 'ready' && model.mode === 'why' && model.whyTo ? <WhyBack to={model.whyTo} busy={model.busy} onAction={onAction} /> : null}
      {model.state === 'ready' && model.mode === 'route' && model.route ? <RouteEditorView model={model.route} onAction={(action) => onAction({ type: 'edit', action })} /> : null}
      {model.mode === 'done'
        ? model.done.map((line) => (
            <p key={line} className="fw-floor-dialog-line">
              <bdi>{line}</bdi>
            </p>
          ))
        : null}
    </div>
  )
}

/** The picture row on top (P fsHead): the picture, the label in bold, "SEED-C1 · B-0405" (or "3 baskets"). */
function StepsHeadRow({ head }: { readonly head: StepsHead }) {
  const tb = useT(BASKET_NS)
  return (
    <div className="fw-bk-fs-h">
      <RecordPicture source="basket" recordId={head.id} number={head.code} picture={head.picture} held={head.held} size="lineLarge" />
      <span className="fw-bk-fs-t">
        <span className="fw-bk-fs-l">
          <bdi>{head.label ?? basketNameOf(head.code)}</bdi>
        </span>
        <span className="fw-bk-fs-parts">
          {head.customerCode ? (
            <>
              <bdi>{head.customerCode}</bdi>
              <span aria-hidden="true">·</span>
            </>
          ) : null}
          {head.count !== undefined ? <span>{tb('undo.baskets', { count: head.count })}</span> : <bdi className="fw-bk-code-sm">{basketNameOf(head.code)}</bdi>}
        </span>
      </span>
    </div>
  )
}

/**
 * A row's words: the department's ONE short name (its long name the hint), a step's own name, or "Ready to ship". owr-s5-n1 (look17b
 * L17b-2 (1); P/fsteps.js:30 sNameL: "a ROW or a TILE of a window says it in two languages"): on an Urdu floor the Urdu name over its small
 * English short name (`english`), "Ready to ship" over "Ready to ship" — the floor's two-line words; one line in Italian and English.
 */
function RowWords({ dept, name, ready, english }: { readonly dept: Department | null; readonly name: string; readonly ready: boolean; readonly english?: Readonly<Record<string, string>> }) {
  const fw = useFloorWords(BASKET_NS)
  return (
    <span className="fw-bk-sr-w">
      {ready ? (
        fw('state.READY')
      ) : dept ? (
        <span title={dept.name !== dept.shortName ? dept.name : undefined}>
          <FloorWords words={dept.shortName} english={dept.id ? english?.[dept.id] : null} />
        </span>
      ) : (
        <bdi>{name}</bdi>
      )}
    </span>
  )
}

/** The tone class of a row (its department's colour; Ready to ship emerald). */
const rowTone = (dept: Department | null, ready: boolean): string => departmentToneClass(ready ? 'emerald' : dept ? dept.tone : 'slate')

function OneRows({ model, rows, offRoute, onAction }: { readonly model: StepsWindowModel; readonly rows: readonly StepRow[]; readonly offRoute: boolean; readonly onAction: (action: StepsWindowAction) => void }) {
  const tb = useT(BASKET_NS)
  const english = model.english
  const held = model.busy ? tb('homePage.loading') : null
  return (
    <>
      {offRoute ? (
        <p className="fw-bk-warn">
          <CircleAlert aria-hidden="true" />
          <span>{tb('stepBar.offRoute')}</span>
        </p>
      ) : null}
      <p className="fw-bk-fs-n">{tb('steps.tapStep')}</p>
      <ul className="fw-bk-srows">
        {rows.map((row) => {
          const ready = row.key === READY_KEY
          if (row.state === 'here') {
            return (
              <li key={row.key} className={`fw-bk-srow is-now ${rowTone(row.dept, ready)}`} aria-current="step">
                <StepDot dept={row.dept} ready={ready} />
                <RowWords dept={row.dept} name={row.name} ready={ready} english={english} />
                <span className="fw-bk-chip">
                  <MapPin aria-hidden="true" />
                  {tb('steps.itIsHere')}
                </span>
              </li>
            )
          }
          return (
            <li key={row.key}>
              <button type="button" className={`fw-bk-srow ${rowTone(row.dept, ready)}`} data-state={row.state} aria-disabled={held ? true : undefined} aria-description={held ?? undefined} onClick={held ? undefined : () => onAction({ type: 'row', key: row.key })}>
                <StepDot dept={row.dept} ready={ready} done={row.state === 'done'} />
                <RowWords dept={row.dept} name={row.name} ready={ready} english={english} />
                {row.state === 'next' ? <span className="fw-bk-chip">{tb('steps.next')}</span> : null}
                {row.state === 'done' ? (
                  <span className="fw-bk-sr-b">
                    <RotateCcw className="fw-bk-mirror" aria-hidden="true" />
                    {tb('steps.goesBack')}
                  </span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

/**
 * Many baskets: Which baskets? · the Choose list · the steps. owr-s5-19 step 6 (look row W-94; P/fsteps.js fstepsModal `fwrow` +
 * `sRow({ state: ids.length && n === ids.length ? 'now' : 'later' })`): (1) a Choose row is the basket's picture (40 px; none: the shirt
 * mark), its NAME in bold and under it "label · n pieces", its step's chip and the tick; (2) the step where ALL the chosen baskets are is
 * filled in its department's colour with "n here" — it is where they are (no button: a tap there moves nothing), as one basket's
 * "It is here".
 */
function ManyRows({ many, busy, english, onAction }: { readonly many: NonNullable<StepsWindowModel['many']>; readonly busy: boolean; readonly english?: Readonly<Record<string, string>>; readonly onAction: (action: StepsWindowAction) => void }) {
  const tb = useT(BASKET_NS)
  const piecesWord = usePiecesWord()
  const held = busy ? tb('homePage.loading') : many.chosen === 0 ? tb('steps.pickFirst') : null
  const choice = many.choice
  return (
    <>
      <p className="fw-bk-fs-b">{tb('steps.whichBaskets')}</p>
      <div className="fw-bk-choice" role="group" aria-label={tb('steps.whichBaskets')}>
        <FloorButton size="md" variant="secondary" className="fw-bk-inl" aria-pressed={choice.mode === 'all'} onClick={() => onAction({ type: 'choice', choice: { mode: 'all' } })}>
          {tb('steps.all', { count: many.baskets.length })}
        </FloorButton>
        {many.at.length > 1
          ? many.at.map((at) => (
              <FloorButton key={at.id} size="md" variant="secondary" className="fw-bk-inl" aria-pressed={choice.mode === 'at' && choice.departmentId === at.id} onClick={() => onAction({ type: 'choice', choice: { mode: 'at', departmentId: at.id } })}>
                {/* owr-s5-16 (look W-94; P/fsteps.js "Molding 1"): the name, a space, the count */}
                {at.dept ? <span title={at.dept.name}>{at.dept.shortName}</span> : null}
                {at.dept ? ' ' : null}
                <bdi>{at.count}</bdi>
              </FloorButton>
            ))
          : null}
        <FloorButton size="md" variant="secondary" className="fw-bk-inl" aria-pressed={choice.mode === 'chosen'} icon={<Check />} onClick={() => onAction({ type: 'choice', choice: { mode: 'chosen', ids: choice.mode === 'chosen' ? choice.ids : [] } })}>
          {tb('steps.choose')}
        </FloorButton>
      </div>
      {choice.mode === 'chosen' ? (
        <div className="fw-bk-card fw-bk-who" role="group" aria-label={tb('steps.choose')}>
          {many.baskets.map((basket) => (
            <button key={basket.bundleId} type="button" className="fw-bk-wrow" aria-pressed={basket.chosen} onClick={() => onAction({ type: 'tick', bundleId: basket.bundleId })}>
              <span className="fw-bk-wrow-pic" aria-hidden="true">
                <RecordPicture source="basket" recordId={basket.bundleId} number={basketNameOf(basket.code)} picture={basket.picture ?? null} held={basket.held ?? null} size="line" />
              </span>
              <ChooseWords name={basketNameOf(basket.code)} label={basket.label ?? null} pieces={basket.pieces ?? null} piecesWord={piecesWord} />
              <span className={`fw-bk-chip ${rowTone(basket.here, basket.here === null)}`} data-tone="dept">
                {basket.here ? (
                  <>
                    <b>{basket.here.no}</b> {basket.here.shortName}
                  </>
                ) : (
                  tb('state.READY')
                )}
              </span>
              <span className="fw-bk-tk" aria-hidden="true">
                <Check />
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <p className="fw-bk-fs-n">{many.chosen > 0 ? tb('steps.tapStepMany') : tb('steps.pickFirst')}</p>
      <ul className="fw-bk-srows">
        {many.rows.map((row) => {
          const ready = row.key === READY_KEY
          if (many.chosen > 0 && row.here === many.chosen) {
            return (
              <li key={row.key} className={`fw-bk-srow is-now ${rowTone(row.dept, ready)}`} aria-current="step">
                <StepDot dept={row.dept} ready={ready} />
                <RowWords dept={row.dept} name={row.name} ready={ready} english={english} />
                <span className="fw-bk-chip" data-tone="dept">
                  {tb('steps.hereCount', { count: row.here })}
                </span>
              </li>
            )
          }
          return (
            <li key={row.key}>
              <button type="button" className={`fw-bk-srow ${rowTone(row.dept, ready)}`} aria-disabled={held ? true : undefined} aria-description={held ?? undefined} onClick={held ? undefined : () => onAction({ type: 'row', key: row.key })}>
                <StepDot dept={row.dept} ready={ready} />
                <RowWords dept={row.dept} name={row.name} ready={ready} english={english} />
                {row.here > 0 ? (
                  <span className="fw-bk-chip" data-tone="dept">
                    {tb('steps.hereCount', { count: row.here })}
                  </span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

/** owr-s5-19 step 6: a Choose row's words — the basket's name in bold over "Knee sliders · 40 pieces" (P fwrow `.fw-2`). */
function ChooseWords({ name, label, pieces, piecesWord }: { readonly name: string; readonly label: string | null; readonly pieces: number | null; readonly piecesWord: (count: number) => string }) {
  const sub = subLineOf({ label, pieces }, piecesWord)
  return (
    <span className="fw-bk-wrow-t">
      <bdi className="fw-bk-code">{name}</bdi>
      {sub ? <BasketSub sub={sub} /> : null}
    </span>
  )
}

/**
 * A move back asks one thing: why (P: the yellow line with where it goes, three tiles, Back). owr-s5-12 (look rows W-6 (3), W-93 (2);
 * P/fsteps.js:59 `.fnews.t-yellow` + `stageChip(to, { lg })`): the line in the DS yellow tone, its words bold, the step as the large
 * department chip (lib/department DeptChip: its number in a filled circle; Ready to ship: the box in the emerald circle).
 */
function WhyBack({ to, busy, onAction }: { readonly to: NonNullable<StepsWindowModel['whyTo']>; readonly busy: boolean; readonly onAction: (action: StepsWindowAction) => void }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  const held = busy ? tb('homePage.loading') : null
  const icon = { REDO: <RotateCcw className="fw-bk-mirror" />, MISTAKE: <X />, OTHER: <Ellipsis /> } as const
  return (
    <>
      <div className="fw-bk-news" data-tone="yellow">
        <RotateCcw className="fw-bk-mirror" aria-hidden="true" />
        <span className="fw-bk-news-t">{tb('steps.whyBack')}</span>
        {to.ready ? (
          <span className={`fw-dept-chip ${rowTone(null, true)}`}>
            <span className="fw-dept-dot" aria-hidden="true">
              <Package />
            </span>
            <span className="fw-dept-name">{tb('state.READY')}</span>
          </span>
        ) : to.dept ? (
          <DeptChip dept={to.dept} />
        ) : (
          <span className={`fw-dept-chip ${rowTone(null, false)}`}>
            <bdi className="fw-dept-name">{to.name}</bdi>
          </span>
        )}
      </div>
      <div className="fw-bk-tiles3" role="group" aria-label={tb('steps.whyBack')}>
        {BACK_WHY.map((why) => (
          <FloorButton key={why} size="md" variant="secondary" className="fw-bk-tile" icon={icon[why]} heldReason={held} onClick={() => onAction({ type: 'why', why })}>
            {fw(`steps.why.${why}`)}
          </FloorButton>
        ))}
      </div>
      <FloorButton size="md" variant="secondary" block className="fw-bk-inl" icon={<ChevronLeft className="fw-bk-mirror" />} onClick={() => onAction({ type: 'whyBack' })}>
        {tb('route.back')}
      </FloorButton>
    </>
  )
}
