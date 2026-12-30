'use client'

import type { ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Calendar, Camera, CameraOff, Check, CircleAlert, CircleCheck, CloudOff, FastForward, Hand, HeartHandshake, Hourglass, Image as ImageIcon, Layers, Lock, LockOpen, MapPin, Maximize2, MessageSquare, Package, Play, Printer, RotateCcw, Route, Ruler, ShieldCheck, Shirt, Tag, TriangleAlert, UserCheck, UserRoundCheck, Wrench } from 'lucide-react'
import { FloorButton, PinPad, type CameraScanner } from '@nexus/ui/floor'
import { ReadAloudButton } from '@nexus/ui/floor/ReadAloud/index'
import { Modal, useDsWords } from '../../../../lib/i18n/ds-parts'
import type { Translate } from '../../../../lib/i18n/messages'
import { useT } from '../../../../lib/i18n/provider'
import { TeamChip } from '../../../../lib/people-picture/view/TeamChip'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../../frame/view/FloorFrameView'
import { FloorState } from '../../../frame/view/FloorState'
import { floorDate } from '../../../format'
import { useFloorFormatLocale } from '../../../use-floor-locale'
import { HidePhoto } from '../../../tasks/cutting/view/HidePhoto'
import { teamPictureOf, type CountWaits as CountWaitsRow, type BasketOwnFact, type BasketRead, type ToMeasure } from '../../api'
import { BasketDock, DockChip, dockDraws, type BasketDockModel, type DockAction } from '../../dock/BasketDock'
import { QcCard, type QcAction, type QcCardModel } from '../../dock/QcCard'
import { AskCard, AskWindow, NotesTile, PhotoTile, PhotoWindow, ProblemCard } from '../../help'
import { AskedLine } from '../../help/view/AskedLine'
import { useFloorChatOn } from '../../../chat/store' // owr-s5-3
import { ChatTile } from '../../../chat/view/parts' // owr-s5-3
import { departmentToneClass } from '../../../../lib/department/model'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { garmentsHere, basketNameOf, readyOf, type BasketView, type StepBarModel, type StepBarStep } from '../../model'
import { BASKET_NS, BasketPic, RowFlags, StateFlag, StepName } from '../../parts'
import { WorkerMark } from '../../row-words'
import { LeaderRow, StepsWindow } from '../../steps'
import { StepBar } from './StepBar'
// owr-s5-6 (F2, F5): another team's basket — ONE "Help: take it"; the head's "Restricted" chip.
import { HelpsTeamLine } from '../../HelpsTeamLine'
import { helpTakeHeld, takesToHelp } from '../../help-take'
import { HoldFlag, RepairFlag, RestrictedFlag } from '../../hold-flags'
// owr-s5-15: "Ask the team leader" on a locked basket is ONE tap; the yellow "Asked" chip in its place.
import { lockFootOf } from '../../access'
import { DesignWindow } from '../../design/DesignWindow' // owr-s5-20 step 7: the design sheet
import { sinceWords } from '../../design/model'
// owr-s5-ov-c2a (C35): the team leader's override — the tablet's own pop-up (PIN and a reason), never a copy.
import { OverrideDialog, type OverrideAction, type OverrideModel } from '../../../tasks/scans/view/OverrideDialog'
// owr-s5-pr2a (C12, C13, C19, C20, C22): BASE's floor "Do it anyway" window, never a copy; its button's words (../../anyway.ts).
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { OverrideWarning } from '../../../../lib/window-shell/override'
import { FloorDoItAnyway } from '../../../tasks/shared/view/FloorDoItAnyway'
import { anywayActWords, type AnywayAct } from '../../anyway'
import type { PinProblem } from '../../../tasks/shared/view/TaskParts' // owr-a-ns5: the PIN step's problems
// The final check on this page: the points of a tile, "Not good", the signature, what a checked basket waits for.
import { AheadCard, CheckCard } from '../../check/CheckCard'
import { waitingCheckOf, waitsAheadOf } from '../../check/model'
import { LabelSheet, type LabelAction } from '../../check/LabelSheet'
import { NotGoodSheet, type NotGoodAction, type NotGoodModel } from '../../check/NotGoodSheet'
import { PointSheet, type PointSheetAction } from '../../check/PointSheet'
import { SignSheet, type SignAction, type SignSheetModel } from '../../check/SignSheet'
import { SizeChip } from '../../check/SizeChip'
import { CountWaits } from '../../counts/CountWaits'
import type { QualityStep } from '../../api'
import { MeasuresHere } from '../../measures/MeasuresHere'
import '../../team-take.css'
import '../../basket.css'

/**
 * owb-fl5 steps 2–4 — one basket on a phone (`/floor/basket/<code>`; design § 4.3–4.5, § 5zg C; P/floor.js floorBasket). ONE short page,
 * worker ≤ 1.8 screens at 390 × 800, in this order and nothing more:
 *   the head          the big picture · the B-number (in <bdi>) · Listen (a round speaker) · the state · Design page
 *   the step bar      "Step 3 / 6 · Change", the route in its colours, "3 Patch & print → 4 Stitching" (number discs)
 *   the facts         ONE card of chips: the customer's CODE (never a name, no price) · the team · label, leather · due (owb-fl-lm6: no size
 *                     and colour chips — the prototype's spec row has none; the label says what it is); owb-fl-lm11 (look row 4): the
 *                     leather chip always — what it is made of, or the open "Not decided yet" (dashed, warning tone) when it names none;
 *                     owb-fl-lm13 (look row 4; P/oplus.js custSays): the line's own columns — a short fact a chip in the warning tone
 *                     with a message mark ("Made to measure", "Remake", "Rider number: 19"), a comment ONE line under the chips
 *                     "The customer says: …" (the page stays short)
 *   what needs you    a hold's words · the changed design (See the design · Got it) · the ask and the problem (fl8's cards)
 *   the quality check at Quality while it is worked on (the points, the photos, send back)
 *   4 tiles           Problem (red) · Ask (purple) · Photo · Notes (fl8; Notes in Chat's place, pick C); owr-s5-3: Chat in Notes' place
 *                     while the site's floor chat is ON (P/floor.js:70; D13 — OFF: today's four)
 *   the leader's row  "Team leader" · Give to… · Do this first · Will be late (fl6)
 * owb-fl-lm2a (look match, P/floor.js floorBasket): a PC (the frame 900 px and wider) draws two columns — the head with the big picture
 * on the left, the rest on the right — on one screen. A worker in another department sees the basket's number only, "This basket is in
 * another department." and Take it here in the department's colour (P: `maySeeBasket`); a lock says why and "Ask the team leader".
 * The ONE next action is the dock in the frame's foot. View only.
 * owr-s5-17 (look row W-82 (3); P/fplus.js:117, P/floor.js:62 `modal sheet|…`): "See the design" (the yellow note) and "Design page"
 * (the head) open the design as a WINDOW over this page — the instructions screen for this basket at its step, drawn in the floor's
 * one window (640 px on a tablet or a PC, a sheet on a phone) with Close — never the instructions page. The taps stay one.
 * owr-s5-20 step 7 (look W-82 (3) c): the window's body is the basket's DESIGN SHEET (../../design), not the instructions screen.
 * owr-s5-40 step 2 (look S5-8 (2); P/floor.js:48 floorBasket FW): on an Urdu floor each word of the page is the Urdu word above its small
 * English word (lib/floor-words): the chips, Design page, a hold's and the changed design's titles, Got it, See the design, the facts'
 * words (Not decided yet, Photos, The customer says), a lock's and another department's title, Try again — and the parts it draws
 * (the four tiles, the ask and problem cards, the quality card's title). Names, codes, the office's words, a sentence with a value in it
 * and the screen reader's words stay one; the step bar stays one word (P stepBar FWt). Italian and English: one line, byte for byte.
 * owr-s5-ov-c2a (BLOCKS.md C35): a refused Done or Start a team leader may override — the dock's "Override (team leader)" opens the
 * tablet's override pop-up over the page (tasks/scans/view/OverrideDialog: the reason, the team leader's badge by the phone's camera,
 * their PIN); signed, the act goes through and the page goes on as after that act.
 * owr-s5-pr2a (BLOCKS.md C12, C13, C19, C20, C22): BASE's floor "Do it anyway" window over the page (its lines and button in the floor's
 * words: ../../anyway.ts), and "Passed: ‹reason›" — a pass given here — as a card at the hold card's place (P's "On hold" chip stays: the
 * hold is still ACTIVE for everything else).
 */

export interface BasketPageViewModel {
  readonly frame: FrameModel
  readonly state: 'loading' | 'ready' | 'refused' | 'offline' | 'unavailable'
  /** A refusal in words (the server's, or the page's "no basket with this code"). */
  readonly refusal: string | null
  readonly read: BasketRead | null
  readonly view: BasketView | null
  readonly bar: StepBarModel | null
  readonly readAt: number
  readonly speechLang: string
  readonly scanned: boolean
  readonly leader: boolean
  readonly stepsReady: boolean
  readonly helpReady: boolean
  /** The changed design's words (the office's, as written); null: none. */
  readonly designWords: string | null
  /** Not marked seen on this device yet. */
  readonly designPending: boolean
  /** In another department (the session's department is not the basket's). */
  readonly elsewhere: boolean
  readonly dock: BasketDockModel
  readonly qc: QcCardModel | null
  /** Its labels still to print, or to look at once they are sewn in (labels-owed); nothing to say draws nothing. */
  readonly labels?: ReactNode
  /** At Cutting: which material, how much, from which lot and shelf; nothing to say draws nothing. */
  readonly cutFrom?: ReactNode
  /** "Print without them": the garment label names no fibres for a textile part; null: this person prints no labels. */
  readonly fibresAct?: ReactNode
  /** Somebody said here why the label prints without them: it prints later, with the release. */
  readonly fibresSaid?: boolean
  readonly stepsOpen: boolean
  readonly askOpen: boolean
  /**
   * owr-s5-17 (look row W-82 (3)): the design window open over the page — the basket's code (owr-s5-20 step 7: its design sheet is read
   * by it); null or absent: closed.
   */
  readonly design?: { readonly code: string } | null
  /** The quality photo being taken (its step's code). */
  readonly photo: { readonly code: string; readonly words: string } | null
  /**
   * owr-s5-ov-c1 (BLOCKS.md C47): the Help: take it window — open when the take answered that the step's skill check only WARNS: the
   * warning, a reason field and "Take it anyway" (as Give to… asks its reason); the words typed so far. Null or absent: closed.
   */
  readonly takeAnyway?: boolean
  /**
   * owr-s5-ov-c2a (C35): the team leader's override pop-up over the page — what is signed (the basket's name, its step in words, the good
   * of a Done), what is overridden (in the floor's words), the reason, who signs. Null or absent: closed.
   */
  readonly override?: OverrideModel | null
  /** owr-s5-pr2a: the "Do it anyway" window — its lines (the floor's words), its button, busy while sent. Null or absent: closed. */
  readonly anyway?: { readonly warnings: readonly OverrideWarning[]; readonly act: AnywayAct; readonly busy: boolean } | null
  /**
   * owr-a-ns5 (no-stops S5): "No photo possible" — the step (its words), the basket's name, the floor's "Do it anyway…" window while the
   * reason is asked ('reason'), then the person's own PIN in its place ('stepUp'), busy while sent, the PIN's problem. Null or absent: closed.
   */
  readonly noPhoto?: { readonly stage: 'reason' | 'stepUp'; readonly step: string; readonly code: string; readonly warnings: readonly OverrideWarning[]; readonly busy: boolean; readonly pinProblem: PinProblem } | null
  /** owr-s5-pr2a: the passes given here, each the hold's kind and its reason in the reader's language ("Passed: ‹reason›"). */
  readonly passed?: readonly { readonly key: string; readonly kind: 'QUALITY_HOLD' | 'HOLD' | 'FIRST_PIECE'; readonly reason: string }[]
  readonly online: boolean
  readonly timeZone?: string
  /** owr-s5-15: this page sent the locked basket's one-tap ask (the "Asked" chip until the read says it too). */
  readonly accessAsked?: boolean
  /** owr-s5-19 step 11 (look row W-21 (2)): when that ask went (ms) — the short floating line "Asked. …"; null or absent: none. */
  readonly accessAskedAt?: number | null
  /** The tile whose points stand on the screen (Labels, Armour …); null or absent: closed. */
  readonly points?: QualityStep | null
  /** "Not good: what is wrong?"; null or absent: closed. */
  readonly notGood?: NotGoodModel | null
  /** The basket's photo window opened from "Not good" (a photo first). */
  readonly notGoodPhoto?: boolean
  /** The signature of the press (the statement, then the PIN); null or absent: closed. */
  readonly sign?: SignSheetModel | null
  /** No garment label can be printed for it: why it goes without one (null: not said), the window that asks it, the floor's language. */
  readonly label?: { readonly reason: string | null; readonly open: boolean; readonly language: string } | null
  /** This person signed the check a moment ago on this page (its release waits): the answer takes the first screen. */
  readonly justPassed?: boolean
  /** Sent back with "Not good": what is wrong, in the reader's language; null or absent: it was not. */
  readonly sentBack?: { readonly words: string | null } | null
  /** Its final inspection has a page of its own: it waits for it here, or it was brought past it. */
  readonly inspection?: 'WAITS' | 'SIGN' | 'NOT_CHECKED' | null
  /** Its new count waits for the team leader's yes. */
  readonly countWaits?: CountWaitsRow | null
  /** The answer was no. */
  readonly countRefused?: boolean
}

export type BasketPageAction =
  | { readonly type: 'dock'; readonly action: DockAction }
  | { readonly type: 'qc'; readonly action: QcAction }
  | { readonly type: 'retry' }
  | { readonly type: 'designPage' }
  // owr-s5-17: the design window's Close.
  | { readonly type: 'closeDesign' }
  | { readonly type: 'closeSteps' }
  | { readonly type: 'closeAsk' }
  | { readonly type: 'photoTaken'; readonly photo: Blob }
  | { readonly type: 'photoCancel' }
  | { readonly type: 'changed' }
  // owr-s5-6 (F2): "Help: take it" on another team's basket.
  | { readonly type: 'helpTake' }
  // owr-s5-ov-c1 (C47): the Help: take it window — the reason typed, "Take it anyway" (the take again with it), Back.
  | { readonly type: 'takeAnyway'; readonly reason: string }
  /** "Help this team today", and "Stop helping". */
  | { readonly type: 'helpTeam'; readonly on: boolean }
  // Another team's basket, and no department said yet: the head's window "Which department?".
  | { readonly type: 'pickDepartment' }
  | { readonly type: 'takeAnywayClose' }
  // owr-s5-15: the ONE tap "Ask the team leader" on a locked basket (P/floor.js:53).
  | { readonly type: 'askAccess' }
  // owr-s5-ov-c2a (C35): a step of the team leader's override pop-up (its reason, the badge or name, the PIN's sign, Cancel).
  | { readonly type: 'override'; readonly action: OverrideAction }
  // owr-s5-pr2a: the "Do it anyway" window's own button (with the reason), and its Cancel.
  | { readonly type: 'anyway'; readonly override: OverrideInput }
  | { readonly type: 'anywayClose' }
  // owr-a-ns5 (no-stops S5): "No photo possible" — the window's Sign (with the reason), the PIN, and Cancel (sends nothing).
  | { readonly type: 'noPhotoSign'; readonly override: OverrideInput }
  | { readonly type: 'noPhotoPin'; readonly pin: string }
  | { readonly type: 'noPhotoClose' }
  // The final check: a tile's points, "Not good" with its word, the signature, a second person's Release.
  | PointSheetAction
  | NotGoodAction
  | { readonly type: 'notGoodPhotoClose' }
  | SignAction
  | LabelAction
  | { readonly type: 'releaseChecked' }

export function BasketPageView({
  model,
  onAction,
  onFrame,
  camera,
}: {
  readonly model: BasketPageViewModel
  readonly onAction: (action: BasketPageAction) => void
  readonly onFrame?: (action: FrameAction) => void
  /** owr-s5-ov-c2a: the phone's camera for the team leader's badge in the override pop-up. */
  readonly camera?: CameraScanner
}) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  const ready = model.state === 'ready'
  // A worker in another department sees its number and where it goes, nothing of it (P: maySeeBasket); Take it here is in that card.
  // owr-s5-f4 (look18 N5; P floor.js:50-53 `other = !lock && b.stage === UI.dept`): another team's basket gets that card too while it stands
  // in ANOTHER department ("This basket is in another department · ‹its department› · Take it here"); the other-team card ("Help: take
  // it") only when it is in mine. A restricted basket keeps its lock.
  const elsewhere = ready && model.view && model.read && model.read.restricted !== 'RESTRICTED' && model.elsewhere && !model.leader && !waitingCheckOf(model.view.check) ? model.view : null
  const actions = !elsewhere && dockDraws(model.dock) ? <BasketDock model={model.view?.basket.repair ? { ...model.dock, readyWords: tb('flag.repairDone') } : model.dock} onAction={(action) => onAction({ type: 'dock', action })} /> : undefined
  return (
    <FloorFrameView frame={model.frame} onFrame={onFrame} actions={actions}>
      {model.state === 'loading' ? <FloorState tone="info" icon={<Package />} title={tb('page.loading')} busy /> : null}
      {model.state === 'offline' ? <FloorState tone="warning" icon={<CloudOff />} title={tb('page.offline')} /> : null}
      {model.state === 'refused' || model.state === 'unavailable' ? (
        <FloorState tone="danger" icon={<CircleAlert />} title={model.refusal ?? tb('page.unavailable')} alert>
          {model.state === 'unavailable' ? (
            <FloorButton size="md" variant="secondary" icon={<RotateCcw />} onClick={() => onAction({ type: 'retry' })}>
              {fw('page.retry')}
            </FloorButton>
          ) : null}
        </FloorState>
      ) : null}
      {ready && model.read?.restricted && !elsewhere ? <Locked model={model} read={model.read} restricted={model.read.restricted} onAction={onAction} /> : null}
      {elsewhere ? <Elsewhere model={model} view={elsewhere} onAction={onAction} /> : null}
      {ready && model.view && model.read && !model.read.restricted && !elsewhere ? <Basket model={model} view={model.view} read={model.read} onAction={onAction} /> : null}
      {/* owr-s5-ov-c2a (C35): the lines come in the floor's words already (the page's refusal words) */}
      <OverrideDialog model={model.override ?? null} send={(action) => onAction({ type: 'override', action })} words={(_code, message) => message} {...(camera ? { camera } : {})} />
      {/* owr-s5-pr2a (C12, C13, C19, C20, C22): BASE's floor window; Cancel sends nothing */}
      <FloorDoItAnyway
        open={model.anyway != null}
        onClose={() => onAction({ type: 'anywayClose' })}
        warnings={model.anyway?.warnings ?? []}
        act={{ words: model.anyway ? anywayActWords(model.anyway.act, tb) : '', icon: anywayIcon(model.anyway?.act ?? 'start'), busy: model.anyway?.busy ?? false, run: (override) => onAction({ type: 'anyway', override }) }}
      />
      {/* owr-a-ns5 (no-stops S5): "No photo possible" — the reason in BASE's floor window, then the person's own PIN in its place */}
      <FloorDoItAnyway
        open={model.noPhoto?.stage === 'reason'}
        onClose={() => onAction({ type: 'noPhotoClose' })}
        warnings={model.noPhoto?.warnings ?? []}
        act={{ words: tb('anyway.act.noPhoto'), icon: <CameraOff />, busy: model.noPhoto?.busy ?? false, run: (override) => onAction({ type: 'noPhotoSign', override }) }}
      />
      <PointSheet step={model.points ?? null} onAction={onAction} />
      <NotGoodSheet model={model.notGood ?? null} onAction={onAction} />
      <LabelSheet open={model.label?.open ?? false} language={model.label?.language ?? 'en'} onAction={onAction} />
      <SignSheet model={model.sign ?? null} onAction={onAction} />
      <NoPhotoPin model={model.noPhoto?.stage === 'stepUp' ? model.noPhoto : null} onAction={onAction} />
    </FloorFrameView>
  )
}

function Basket({ model, view, read, onAction }: { readonly model: BasketPageViewModel; readonly view: BasketView; readonly read: BasketRead; readonly onAction: (action: BasketPageAction) => void }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  const ds = useDsWords()
  const chatOn = useFloorChatOn() // owr-s5-3: the 4th tile is Chat while the site's floor chat is ON
  const changed = () => onAction({ type: 'changed' })
  const ready = readyOf(view.route.steps)
  const bar = model.bar
  // owr-s5-43 step 1: Listen says the chip the head shows ("On hold" for a basket whose work order is on hold).
  const stateWord = view.basket.onHold === true && !ready ? tb('flag.onHold') : ready && view.basket.repair ? tb('flag.repairDone') : tb(`state.${ready ? 'READY' : view.work.state}`)
  const stepWords = bar && bar.at !== null && bar.now ? `${tb('page.readStep', { at: bar.at, total: bar.total, now: stepWord(bar.now) })}${bar.next ? ` ${tb('page.readNext', { next: stepWord(bar.next) })}` : ''}` : ''
  // owr-s5-17 (look row W-82 (4)): the basket's NAME ("B-0001J1", the paper's) in the head and in what Listen says, never the card code.
  const name = basketNameOf(view.basket.code)
  const formatLocale = useFloorFormatLocale()
  const readText = () => tb('page.readAloud', { code: name, state: stateWord, step: stepWords })
  // Only the product's own picture is there: no design of this order, and the button does not promise one.
  const ofProduct = read.picture?.of === 'PRODUCT'
  const designWord = tb(ofProduct ? 'page.productPicture' : 'page.designPage')
  // owr-s5-19 step 13 (a) (look row W-82 (3); P/office.js:172 floor "Design page · Race suit 1"): the design window names what the basket
  // is (the product's name, and the part it carries when it carries one); none known: "Design page" alone.
  const waiting = waitingCheckOf(view.check)
  const ahead = waitsAheadOf(view.check)
  // Not where the label can not be printed at all: the page says that already, and what to do.
  const printsLater = model.fibresSaid === true && ![...ahead, ...(waiting?.waits ?? [])].some((wait) => wait.label)
  const designTitle = view.basket.words.label ? tb(ofProduct ? 'page.productTitle' : 'page.designTitle', { name: view.basket.words.label }) : designWord

  return (
    <div className="fw-bk-page">
      <header className="fw-bk-head">
        <span className="fw-bk-head-pic">
          <BasketPic id={view.basket.id} code={view.basket.code} label={view.basket.words.label} picture={read.picture} size="board" now={model.readAt} />
        </span>
        <div className="fw-bk-head-text">
          <div className="fw-bk-head-top">
            <h2 className="fw-bk-id" data-long={name.length > 8 || undefined}>
              <bdi>{name}</bdi>
            </h2>
            {/* Listen: the round speaker of P (its words stay for the screen reader). */}
            <span className="fw-bk-listen">
              <ReadAloudButton text={readText} lang={model.speechLang} size="md" showVoice={false} labels={ds.readAloud} />
            </span>
          </div>
          {view.basket.words.size ? (
            <span className="fw-ck-sizeline">
              <SizeChip size={view.basket.words.size} toMeasure={Boolean(view.basket.toMeasure)} />
              {/* what is in it now: a garment counted bad is none to work on */}
              <span>{tb('facts.pieces', { count: garmentsHere(view.basket) })}</span>
            </span>
          ) : null}
          <span className="fw-bk-flags fw-bk-head-flags">
            <RowFlags first={view.flags.first} />
            {view.basket.repair && !ready ? <RepairFlag /> : null}
            {view.basket.restricted ? <RestrictedFlag /> : null}
            {/* owr-s5-43 step 1 (look F5; P/floor.js:14 fState → fHold): its work order on hold — ONE "On hold" chip in the place of the state */}
            {view.basket.onHold === true && !ready ? <HoldFlag /> : ready && view.basket.repair ? <RepairFlag done /> : <StateFlag state={ready ? 'READY' : view.work.state} />}
            {/* owb-fl-lm6 row 12 (P fState): no Problem chip in the head — the red problem card says it */}
            <RowFlags rush={view.basket.rush} late={view.flags.late !== null} />
          </span>
          {read.designPageHref ? (
            // owb-fl-lm6 row 4: a long word ("Pagina del disegno") stays on one line beside the picture (smaller, as a long code is)
            <FloorButton size="md" variant="secondary" className="fw-bk-design" data-long={designWord.length > DESIGN_LONG || undefined} icon={<Maximize2 />} onClick={() => onAction({ type: 'designPage' })}>
              {fw(ofProduct ? 'page.productPicture' : 'page.designPage')}
            </FloorButton>
          ) : null}
        </div>
      </header>
      <div className="fw-bk-stack">
        {/* Checked, and its release waits: the first thing the page says (after the PIN: its answer) */}
        {waiting ? <CheckCard standing={waiting} busy={model.dock.busy} fresh={model.justPassed ?? false} labelReason={model.label?.reason ?? null} language={model.label?.language ?? 'en'} onRelease={() => onAction({ type: 'releaseChecked' })} onWithoutLabel={() => onAction({ type: 'labelOpen' })} fibresAct={model.fibresAct} /> : null}
        {/* Not checked yet, and a paper is missing: said before the check, with who adds it */}
        {ahead.length > 0 ? <AheadCard waits={ahead} labelReason={model.label?.reason ?? null} language={model.label?.language ?? 'en'} onWithoutLabel={() => onAction({ type: 'labelOpen' })} fibresAct={model.fibresAct} /> : null}
        {printsLater ? (
          <div className="fw-bk-needs" data-tone="info" role="status">
            <Printer aria-hidden="true" />
            <div className="fw-bk-needs-text">
              <span>{fw('check.withoutFibresSaid')}</span>
            </div>
          </div>
        ) : null}
        {view.helpsTeam && view.basket.team ? <HelpsTeamLine team={view.basket.team.name} held={model.dock.busy ? tb('homePage.loading') : model.online ? null : tb('dock.needsNetwork')} onStop={() => onAction({ type: 'helpTeam', on: false })} /> : null}
        {model.inspection === 'WAITS' || model.inspection === 'NOT_CHECKED' ? (
          <div className="fw-bk-needs" data-tone={model.inspection === 'WAITS' ? 'info' : 'danger'} role="status">
            <ShieldCheck aria-hidden="true" />
            <div className="fw-bk-needs-text">
              <span className="fw-bk-needs-title">{fw(model.inspection === 'WAITS' ? 'check.waitsInspection' : 'check.notChecked')}</span>
              {tb(model.inspection === 'WAITS' ? 'check.waitsInspectionLine' : 'check.notCheckedLine')}
              {/* The way back: the Steps window, where Quality is one press. */}
              {model.inspection === 'NOT_CHECKED' && model.stepsReady && view.can.moveBack ? (
                <FloorButton size="lg" variant="primary" block icon={<RotateCcw />} onClick={() => onAction({ type: 'dock', action: 'changeStep' })}>
                  {fw('check.bringBack')}
                </FloorButton>
              ) : null}
            </div>
          </div>
        ) : null}
        {/* Something in it is bad since it came back: the new count waits for the team leader's yes, given here */}
        {model.countWaits ? <CountWaits waits={model.countWaits} problem={view.flags?.problem ?? null} onChanged={changed} /> : null}
        {model.countRefused ? (
          <div className="fw-bk-needs" data-tone="warning" role="status">
            <Hand aria-hidden="true" />
            <div className="fw-bk-needs-text">
              <span className="fw-bk-needs-title">{fw('check.countNo')}</span>
              {tb('check.countNoLine')}
            </div>
          </div>
        ) : null}
        {/* It came back: what is wrong stands first, before the step and the facts */}
        {model.sentBack && !model.countWaits ? (
          <div className="fw-bk-needs" data-tone="warning" role="status">
            <RotateCcw aria-hidden="true" />
            <div className="fw-bk-needs-text">
              <span className="fw-bk-needs-title">{fw(model.sentBack.words ? 'check.sentBack' : 'check.cameBack')}</span>
              {model.sentBack.words ? <bdi>{model.sentBack.words}</bdi> : null}
            </div>
          </div>
        ) : null}
        {/* A problem that was told: who has it, on the first screen */}
        <ProblemCard read={view} onChanged={changed} />
        {view.basket.toMeasure ? <MeasureLine toMeasure={view.basket.toMeasure} base={view.basket.words.size} bundleId={view.basket.id} leftOut={view.basket.toMeasure.nameLeftOut === true && !(view.basket.ownColumns ?? []).some((fact) => fact.nameLeftOut)} /> : null}
        {/* owr-s5-19 step 2: the step bar's hint "Change the step of B-0001J2" names the basket, never its card code */}
        {bar ? <StepBar bar={bar} code={name} {...(view.basket.repair ? { readyWords: tb('flag.repairDone') } : {})} onChange={model.stepsReady ? () => onAction({ type: 'dock', action: 'changeStep' }) : null} /> : null}
        {model.elsewhere && model.scanned && model.dock.dock.kind !== 'workThere' && bar ? <ElsewhereLine view={view} now={bar.now} next={bar.next} /> : null}
        <Facts view={view} timeZone={model.timeZone} />
        {model.cutFrom}
        {/* owr-s5-f4 (look18 N8; P fplus.js:94 fHold): a work order on hold is the head's ONE "On hold" chip (and the dock's held acts with
            the floor's words) — no card; a quality hold or a first piece says its kind in the floor's words. Never the server's English
            sentence (it names the office's work order number and reason). */}
        {view.hold && !(view.hold.kind === 'HOLD' && view.basket.onHold === true) ? (
          <div className="fw-bk-needs" data-tone="danger" role="status">
            <TriangleAlert aria-hidden="true" />
            <div className="fw-bk-needs-text">
              <span className="fw-bk-needs-title">{fw(`needs.hold.${view.hold.kind}`)}</span>
            </div>
          </div>
        ) : null}
        {/* owr-s5-pr2a (C12, C13, C19): a hold passed for this basket — "Passed: ‹reason›" at the hold card's place */}
        {(model.passed ?? []).map((pass) => (
          <div key={pass.key} className="fw-bk-needs" data-tone="warning" role="status">
            <LockOpen aria-hidden="true" />
            <div className="fw-bk-needs-text">
              <span className="fw-bk-needs-title">{fw(`needs.hold.${pass.kind}`)}</span>
              <bdi>{tb('needs.passed', { reason: pass.reason })}</bdi>
            </div>
          </div>
        ))}
        {model.designWords ? (
          <div className="fw-bk-needs" data-tone="warning">
            <ImageIcon aria-hidden="true" />
            <div className="fw-bk-needs-text">
              <span className="fw-bk-needs-title">{fw('needs.changed')}</span>
              <bdi>{model.designWords}</bdi>
            </div>
            <span className="fw-bk-needs-acts">
              {model.designPending ? null : (
                <span className="fw-bk-flag" data-tone="success">
                  <Check aria-hidden="true" />
                  {fw('needs.gotIt')}
                </span>
              )}
              {read.designPageHref ? (
                <FloorButton size="md" variant="secondary" icon={<Maximize2 />} onClick={() => onAction({ type: 'designPage' })}>
                  {fw('needs.seeDesign')}
                </FloorButton>
              ) : null}
              {model.designPending ? (
                <FloorButton size="md" variant="secondary" className="fw-bk-got" icon={<Check />} onClick={() => onAction({ type: 'dock', action: 'sawDesign' })}>
                  {fw('needs.gotIt')}
                </FloorButton>
              ) : null}
            </span>
          </div>
        ) : null}
        {/* Another design than the one on its paper: since when, and one tap to it (the office's own words of a change stand in the note above). */}
        {!model.designWords && read.picture?.since ? (
          <div className="fw-bk-needs" data-tone="warning" role="status">
            <ImageIcon aria-hidden="true" />
            <div className="fw-bk-needs-text">
              <span className="fw-bk-needs-title">{tb('design.newSince', { time: sinceWords(read.picture.since, formatLocale) })}</span>
            </div>
            {read.designPageHref ? (
              <span className="fw-bk-needs-acts">
                <FloorButton size="md" variant="secondary" icon={<Maximize2 />} onClick={() => onAction({ type: 'designPage' })}>
                  {fw('needs.seeDesign')}
                </FloorButton>
              </span>
            ) : null}
          </div>
        ) : null}
        <AskCard read={view} onChanged={changed} />
        {model.helpReady ? <AskWindow open={model.askOpen} onClose={() => onAction({ type: 'closeAsk' })} read={view} onChanged={changed} /> : null}
        {model.qc ? <QcCard model={model.qc} onAction={(action) => onAction({ type: 'qc', action })} /> : null}
        {model.labels ?? null}
        {model.helpReady ? (
          <div className="fw-bk-tiles">
            <PhotoTile read={view} onChanged={changed} />
            {chatOn ? <ChatTile basketId={view.basket.id} /> : <NotesTile read={view} onChanged={changed} />}
          </div>
        ) : null}
        {model.leader ? <LeaderRow view={view} leader={model.leader} onChanged={changed} /> : null}
      </div>
      {model.stepsReady && model.stepsOpen ? <StepsWindow open onClose={() => onAction({ type: 'closeSteps' })} view={view} leader={model.leader} onChanged={changed} /> : null}
      {/* owr-s5-17 (look row W-82 (3); P/fplus.js:117 + P/floor.js:62 → `modal sheet|…`, P/office.js:172 "Design page · …" + Close):
          "See the design" and "Design page" open the design as the floor's window over this page. owr-s5-20 step 7 (W-82 (3) c;
          P/ui.js:297 designSheetHTML): its body is the DESIGN SHEET (Front · Back, Measurements (cm), Details), no longer the instructions. */}
      {model.design ? <DesignWindow code={model.design.code} title={designTitle} onClose={() => onAction({ type: 'closeDesign' })} /> : null}
      {/* "Not good", a photo first: the basket's own photo window; closed, the words stand again */}
      {model.notGoodPhoto ? <PhotoWindow open onClose={() => onAction({ type: 'notGoodPhotoClose' })} read={view} onChanged={() => undefined} /> : null}
      <Modal open={model.photo !== null} onClose={() => onAction({ type: 'photoCancel' })} title={model.photo ? tb('qc.photo', { words: model.photo.words }) : tb('qc.title')} size="md" sheet className="fw-floor-dialog">
        {model.photo ? <HidePhoto label={tb('qc.take')} heldReason={model.online ? null : tb('qc.photoOffline')} onCapture={(photo) => onAction({ type: 'photoTaken', photo: photo.photo })} onCancel={() => onAction({ type: 'photoCancel' })} /> : null}
      </Modal>
    </div>
  )
}

/** "Design page" longer than this many letters draws smaller, on one line (owb-fl-lm6 row 4). */
const DESIGN_LONG = 14

/** Made to measure: where the measurements are (on the paper; here only for who lays the garment out or cuts it), and what to do when the paper is not there. */
function MeasureLine({ toMeasure, base, bundleId, leftOut }: { readonly toMeasure: ToMeasure; readonly base: string | null; readonly bundleId: string; /** A name stood in the office's words on this page. */ readonly leftOut: boolean }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  return (
    <div className="fw-bk-needs fw-bmeas-card" data-tone={toMeasure.paper ? 'info' : 'warning'} role="note">
      <Ruler aria-hidden="true" />
      <div className="fw-bk-needs-text">
        <span className="fw-bk-needs-title">{fw(toMeasure.paper ? 'measure.paper' : 'measure.noPaper')}</span>
        {base ? <span>{tb('measure.base', { size: base })}</span> : null}
        {leftOut ? <small>{fw('measure.nameLeftOut')}</small> : null}
        {toMeasure.measures === 'START_FIRST' ? <span>{fw('measure.startFirst')}</span> : null}
        {toMeasure.measures === 'OPEN' ? <MeasuresHere key={bundleId} bundleId={bundleId} /> : null}
      </div>
    </div>
  )
}

/**
 * A basket this person may not open (R23, R44; P/floor.js `flock`): a big lock, its number, why, and "Ask the team leader" (fl8).
 * owr-s5-6 (F2; R44 (a); P/floor.js floorBasket `other`): ANOTHER TEAM's basket (amber, the route mark) — its number, "This basket is with
 * another team.", the basket's team chip, then ONE big button in this department's colour: the hand, "Help: take it" and the department's
 * pill. A RESTRICTED basket stays as it was (the lock and "Ask the team leader": need to know).
 * owr-s5-15 (P/floor.js:53; P/core.js:388): on a RESTRICTED basket "Ask the team leader" is ONE tap — it sends the ask "Let me work on
 * this basket" to the team leader (no window, no pick: 3 taps → 1), and the button's place shows the yellow "Asked" chip while it waits;
 * the team leader's Answered gives the basket, and it opens. A site with no such ask (or switched off) opens the Ask window as before.
 */
function Locked({ model, read, restricted, onAction }: { readonly model: BasketPageViewModel; readonly read: BasketRead; readonly restricted: 'RESTRICTED' | 'OTHER_TEAM'; readonly onAction: (action: BasketPageAction) => void }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  // fl8's ask names the basket: only when the read names it (a lock may come with nothing of it).
  const help = read.basket && read.flags ? { ...read, basket: read.basket, flags: read.flags } : null
  const other = restricted === 'OTHER_TEAM'
  const team = read.basket?.team ?? null
  const here = model.dock.here
  const heldWhy = helpTakeHeld({ busy: model.dock.busy, online: model.online, departmentId: read.here?.departmentId ?? null })
  const held = heldWhy === 'busy' ? tb('homePage.loading') : heldWhy === 'offline' ? tb('dock.needsNetwork') : heldWhy === 'noDepartment' ? tb('lock.pickDepartment') : null
  // owr-s5-15: what a RESTRICTED lock's foot draws — the "Asked" chip, the one-tap button, or (no such ask at the site) the Ask window.
  const foot = lockFootOf(read, model.accessAsked === true)
  return (
    <section className="fw-bk-card fw-bk-lock" data-tone={restricted === 'OTHER_TEAM' ? 'warning' : undefined} role="status">
      {restricted === 'OTHER_TEAM' ? <Route className="fw-bk-lock-icon" aria-hidden="true" /> : <Lock className="fw-bk-lock-icon" aria-hidden="true" />}
      {read.basket ? (
        <p className="fw-bk-lock-id">
          <bdi>{basketNameOf(read.basket.code)}</bdi>
        </p>
      ) : null}
      <h2 className="fw-bk-lock-title">{fw(`lock.${restricted}`)}</h2>
      {other && team ? (
        <span className="fw-bk-lock-teams">
          <TeamChip team={{ name: team.name, ...teamPictureOf(team) }} />
        </span>
      ) : null}
      {/* No department said yet: the two buttons would only say no, so the one thing to do first stands in their place. A tablet that stands nowhere has
          no such window: there nobody takes another team's basket, and nothing is offered. */}
      {other && takesToHelp(read) && heldWhy === 'noDepartment' && model.frame.phone ? (
        <>
          <p className="fw-bk-lock-first">{held}</p>
          <FloorButton size="lg" variant="primary" className="fw-bk-big" icon={<MapPin />} onClick={() => onAction({ type: 'pickDepartment' })}>
            {fw('dept.none')}
          </FloorButton>
        </>
      ) : null}
      {other && takesToHelp(read) && heldWhy !== 'noDepartment' ? (
        <FloorButton size="lg" variant="primary" className={`fw-bk-big fw-bk-dept-fill ${here ? departmentToneClass(here.tone) : ''}`} icon={<Hand />} heldReason={held} onClick={() => onAction({ type: 'helpTake' })}>
          {fw('lock.helpTake')}
          {here ? <DockChip dept={here} /> : null}
        </FloorButton>
      ) : null}
      {other && takesToHelp(read) && heldWhy !== 'noDepartment' ? (
        <FloorButton size="lg" variant="secondary" className="fw-bk-big" icon={<HeartHandshake />} heldReason={held} onClick={() => onAction({ type: 'helpTeam', on: true })}>
          {fw('lock.helpTeam')}
        </FloorButton>
      ) : null}
      {other && model.dock.problem && !model.takeAnyway ? (
        <p role="alert" className="fw-bk-dock-note" data-tone="danger">
          {model.dock.problem}
        </p>
      ) : null}
      {other ? (
        <FloorDoItAnyway
          open={model.takeAnyway === true}
          onClose={() => onAction({ type: 'takeAnywayClose' })}
          title={tb('lock.takeAnyway.title')}
          warnings={[{ code: 'OVERRIDE_REASON_NEEDED', words: tb('lock.takeAnyway.warning') }]}
          problem={model.dock.problem}
          act={{ words: tb('lock.takeAnyway.send'), icon: <Hand />, busy: model.dock.busy, run: (override) => onAction({ type: 'takeAnyway', reason: override.reason }) }}
        />
      ) : null}
      {foot === 'asked' ? (
        <span className={`fw-bk-flag fw-bk-flag-tone fw-bk-asked ${departmentToneClass('yellow')}`}>
          <span aria-hidden="true">
            <Hourglass />
          </span>
          {fw('lock.asked')}
        </span>
      ) : null}
      {foot === 'oneTap' && help ? (
        <FloorButton size="lg" variant="primary" className={`fw-bk-big fw-bk-ask ${departmentToneClass('purple')}`} icon={<UserCheck />} heldReason={model.dock.busy ? tb('homePage.loading') : null} onClick={() => onAction({ type: 'askAccess' })}>
          {fw('lock.askLeader')}
        </FloorButton>
      ) : null}
      {foot === 'window' && model.helpReady && help ? (
        <FloorButton size="lg" variant="primary" className={`fw-bk-big fw-bk-ask ${departmentToneClass('purple')}`} icon={<UserCheck />} onClick={() => onAction({ type: 'dock', action: 'askLeader' })}>
          {fw('lock.askLeader')}
        </FloorButton>
      ) : null}
      {foot !== null && model.dock.problem ? (
        <p role="alert" className="fw-bk-dock-note" data-tone="danger">
          {model.dock.problem}
        </p>
      ) : null}
      {foot === 'window' && model.helpReady && help ? <AskWindow open={model.askOpen} onClose={() => onAction({ type: 'closeAsk' })} read={help} onChanged={() => onAction({ type: 'changed' })} /> : null}
      {/* owr-s5-19 step 11 (W-21 (2); P/app.js:220 fask): after the one-tap ask, the short floating line "Asked. You see here when it is done." */}
      <AskedLine at={model.accessAskedAt ?? null} />
    </section>
  )
}

/** A step in words for Listen ("4 Stitching"). */
const stepWord = (step: StepBarStep): string => (step.dept ? `${step.dept.no} ${step.dept.shortName}` : step.name)

/**
 * A worker's basket in another department (P/floor.js `flock felse`): the amber card — the route mark, its number, "This basket is in
 * another department.", where it is, and the ONE action in this department's colour: Take it here (on its route, settle 8), else "Not on
 * its route. Its next step is 4 Stitching." and Ask your team leader.
 */
function Elsewhere({ model, view, onAction }: { readonly model: BasketPageViewModel; readonly view: BasketView; readonly onAction: (action: BasketPageAction) => void }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  const bar = model.bar
  const { dock } = model.dock
  const held = model.dock.busy ? tb('homePage.loading') : null
  const here = model.dock.here
  const offRoute = !view.here.onRoute
  const step = bar ? (bar.next ?? bar.now) : null
  const changed = () => onAction({ type: 'changed' })
  return (
    <div className="fw-bk-stack">
      {/* A call for this basket goes out from here too: who has it, and who comes, is seen here. */}
      <ProblemCard read={view} onChanged={changed} />
      <AskCard read={view} onChanged={changed} />
      <section className="fw-bk-card fw-bk-lock" data-tone="warning" role="status">
        <Route className="fw-bk-lock-icon" aria-hidden="true" />
        <p className="fw-bk-lock-id">
          <bdi>{basketNameOf(view.basket.code)}</bdi>
        </p>
        <h2 className="fw-bk-lock-title">{offRoute ? (step ? tb('elsewhere.offRoute', { step: stepWord(step) }) : fw('elsewhere.offRouteNoNext')) : fw('elsewhere.title')}</h2>
        {!offRoute && bar?.now ? <StepName dept={bar.now.dept} name={bar.now.name} /> : null}
        {/* Nobody checked it: it is not taken here, and goes to Quality. */}
        {model.inspection === 'NOT_CHECKED' ? (
          <p className="fw-bk-dock-note" data-tone="danger">
            <strong>{fw('check.notChecked')}</strong>
            <br />
            {tb('check.notCheckedLine')}
          </p>
        ) : null}
        {dock.kind === 'takeHere' ? (
          <FloorButton size="lg" variant="primary" className={`fw-bk-big fw-bk-dept-fill ${here ? departmentToneClass(here.tone) : ''}`} icon={<ArrowRight className="fw-bk-mirror" />} heldReason={held} onClick={() => onAction({ type: 'dock', action: 'takeHere' })}>
            {fw('dock.takeHere')}
            {here ? <DockChip dept={here} /> : null}
          </FloorButton>
        ) : null}
        {dock.kind === 'offRoute' && model.dock.canAsk ? (
          <FloorButton size="lg" variant="primary" className={`fw-bk-big fw-bk-ask ${departmentToneClass('purple')}`} icon={<UserCheck />} heldReason={held} onClick={() => onAction({ type: 'dock', action: 'askLeader' })}>
            {fw('dock.askLeader')}
          </FloorButton>
        ) : null}
        {model.dock.problem ? (
          <p role="alert" className="fw-bk-dock-note" data-tone="danger">
            {model.dock.problem}
          </p>
        ) : null}
        {model.helpReady ? <AskWindow open={model.askOpen} onClose={() => onAction({ type: 'closeAsk' })} read={view} onChanged={changed} /> : null}
      </section>
    </div>
  )
}

/** A team leader who scanned it in another department: the line under the step bar (P/fsteps.js stepBar's `fwarn`). */
function ElsewhereLine({ view, now, next }: { readonly view: BasketView; readonly now: StepBarStep | null; readonly next: StepBarStep | null }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  const step = next ?? now
  return (
    <div className="fw-bk-else" role="status">
      <TriangleAlert aria-hidden="true" />
      <p className="fw-bk-else-title">{view.here.onRoute ? fw('elsewhere.title') : step ? tb('elsewhere.offRoute', { step: stepWord(step) }) : fw('elsewhere.offRouteNoNext')}</p>
    </div>
  )
}

/**
 * owb-fl-lm13 (look row 4; P/oplus.js custSays): a short own fact as its chip says it — a Yes the column's name ("Remake"), a choice
 * the choice ("Made to measure"), a number or a day "name: value" (the day in the phone's language; a number as its text, never money).
 */
function ownFactWords(fact: BasketOwnFact, locale: string, tb: Translate): string {
  if (fact.kind === 'YES_NO') return fact.name
  if (fact.kind === 'CHOICE') return fact.value
  const value = fact.kind === 'DATE' ? floorDate(`${fact.value}T12:00:00Z`, { locale, timeZone: 'UTC' }) : fact.value
  return tb('facts.own', { name: fact.name, value })
}

/** The facts as ONE card of chips (P/floor.js floorBasket `spec`): the customer's code, the team, the label, the leather, the day. */
function Facts({ view, timeZone }: { readonly view: BasketView; readonly timeZone?: string | undefined }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  // owr-s5-4 step 1: the day in the floor's language (Urdu: ur-PK, Latin digits).
  const locale = useFloorFormatLocale()
  const { basket } = view
  const words = basket.words
  const due = basket.due ? floorDate(basket.due, { locale, ...(timeZone ? { timeZone } : {}) }) : null
  // owb-fl-lm13 (look row 4; P/oplus.js custSays): the short facts are chips among the facts; a comment is ONE line under them.
  const own = basket.ownColumns ?? []
  const says = own.filter((fact) => fact.kind === 'TEXT')
  return (
    <div className="fw-bk-card">
      {/* A garment that came back: what is wrong with it and what to do, before anything of its order. */}
      {(['problem', 'workWanted'] as const).map((key) =>
        basket.repair?.[key] ? (
          <p key={key} className="fw-bk-says">
            <Wrench aria-hidden="true" />
            <span>
              <b>{fw(`facts.repair.${key}`)}</b> <bdi>{basket.repair[key]}</bdi>
            </span>
          </p>
        ) : null,
      )}
      <ul className="fw-bk-facts" aria-label={tb('facts.label')}>
        {/* (None on a garment made to one person's measures whose customer is a private person.) */}
        {basket.customerCode ? (
          <li className="fw-bk-fact">
            <Tag aria-hidden="true" />
            <span className="nds-vh">{tb('facts.customer', { code: basket.customerCode })}</span>
            <bdi aria-hidden="true">{basket.customerCode}</bdi>
          </li>
        ) : null}
        {basket.team ? (
          <li className="fw-bk-fact">
            <TeamChip team={{ name: basket.team.name, ...teamPictureOf(basket.team) }} />
          </li>
        ) : null}
        {words.label ? (
          <li className="fw-bk-fact">
            <Shirt aria-hidden="true" />
            <bdi>{words.label}</bdi>
          </li>
        ) : null}
        {/* owb-fl-lm11 (look row 4; P/floor.js floorBasket `spec`: `.sp.open` with "Not decided yet" when no leather is named). */}
        {words.leather?.trim() ? (
          <li className="fw-bk-fact">
            <Layers aria-hidden="true" />
            <bdi>{words.leather.trim()}</bdi>
          </li>
        ) : (
          <li className="fw-bk-fact" data-open="">
            <Layers aria-hidden="true" />
            {fw('facts.notDecided')}
          </li>
        )}
        {due ? (
          <li className="fw-bk-fact">
            <Calendar aria-hidden="true" />
            <span className="nds-vh">{tb('facts.due', { date: due })}</span>
            <bdi aria-hidden="true">{due}</bdi>
          </li>
        ) : null}
        {/* owb-fl-lm8 (look G6; P/floor.js floorBasket `spec`): who holds it now ("Mine" for the reader's own), only where the site names workers. */}
        {basket.worker ? (
          <li className="fw-bk-fact">
            <WorkerMark name={basket.worker.name} mine={basket.worker.mine} full />
          </li>
        ) : null}
        {/* owr-s5-6 (F4; P/floor.js floorBasket `spec` nPh): the floor's photos of this basket, only when there are any. */}
        {basket.photos ? (
          <li className="fw-bk-fact">
            <Camera aria-hidden="true" />
            {fw('facts.photos')} <bdi>{basket.photos}</bdi>
          </li>
        ) : null}
        {basket.smallParts || basket.quantity > 1 ? (
          <li className="fw-bk-fact">
            <Package aria-hidden="true" />
            <bdi>{tb('facts.pieces', { count: garmentsHere(basket) })}</bdi>
          </li>
        ) : null}
        {own
          .filter((fact) => fact.kind !== 'TEXT')
          .map((fact) => (
            <li key={fact.columnId} className="fw-bk-fact" data-cust="">
              <MessageSquare aria-hidden="true" />
              <span className="nds-vh">{tb('facts.says')} </span>
              <bdi>{ownFactWords(fact, locale, tb)}</bdi>
              {fact.nameLeftOut ? <small>{fw('measure.nameLeftOut')}</small> : null}
            </li>
          ))}
      </ul>
      {says.map((fact) => (
        <p key={fact.columnId} className="fw-bk-says">
          <MessageSquare aria-hidden="true" />
          <span>
            <b>{fw('facts.says')}</b> <bdi>{fact.value}</bdi> {fact.nameLeftOut ? <small>{fw('measure.nameLeftOut')}</small> : null}
          </span>
        </p>
      ))}
    </div>
  )
}

/**
 * owr-a-ns5 (no-stops S5): the person's own PIN after the reason (the API's 403 `stepUp`) — the floor's dialog in the "Do it anyway…"
 * window's place (never a sheet over a sheet): what it signs, the PIN pad (the floor's PIN words), Cancel. The PIN goes only to the page.
 */
function NoPhotoPin({ model, onAction }: { readonly model: NonNullable<BasketPageViewModel['noPhoto']> | null; readonly onAction: (action: BasketPageAction) => void }) {
  const tb = useT(BASKET_NS)
  const shared = useT('floor-tasks')
  const problem = model?.pinProblem ?? null
  return (
    <Modal open={model !== null} onClose={() => (model?.busy ? undefined : onAction({ type: 'noPhotoClose' }))} title={tb('noPhoto.pinTitle')} size="xl" sheet className="fw-floor-dialog" icon={null}>
      {model ? (
        <div className="fw-floor-dialog-body">
          <p className="fw-floor-dialog-line">{tb('noPhoto.pinMeaning', { step: model.step, code: basketNameOf(model.code) })}</p>
          <PinPad
            label={shared('pin.label')}
            enteredLabel={(entered, total) => shared('pin.entered', { entered, total })}
            clearLabel={shared('pin.clear')}
            backLabel={shared('pin.back')}
            busy={model.busy}
            locked={problem === 'locked' || problem === 'offline'}
            message={problem ? shared(`pin.problem.${problem}`) : model.busy ? shared('pin.busy') : undefined}
            messageTone={problem === 'wrong' || problem === 'locked' ? 'danger' : problem ? 'warning' : 'info'}
            onSubmit={(pin) => onAction({ type: 'noPhotoPin', pin })}
            autoFocus
          />
          <FloorButton size="lg" variant="secondary" icon={<ArrowLeft />} heldReason={model.busy ? shared('pin.busy') : null} onClick={() => onAction({ type: 'noPhotoClose' })}>
            {tb('noPhoto.cancel')}
          </FloorButton>
        </div>
      ) : null}
    </Modal>
  )
}

/** owr-s5-pr2a: the window button's icon (Start and Run on play; a take over the team leader's; the pass the open lock). */
function anywayIcon(act: AnywayAct) {
  // owr-a-gh-walk2-floor (E32): a Done sent again with the reason has the dock's own Done tick.
  return act === 'start' ? <Play /> : act === 'done' ? <CircleCheck /> : act === 'runOn' ? <FastForward /> : act === 'pass' ? <LockOpen /> : <UserRoundCheck />
}
