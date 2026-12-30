'use client'

import { CheckPinLine } from '../../check/CheckPinLine'
import { useState, type ReactNode } from 'react'
import { ArrowRight, CheckCheck, ChevronLeft, ChevronRight, CircleAlert, CloudOff, Hand, Lock, MapPin, Package, Play, Route, RotateCcw, ScanLine, Smartphone } from 'lucide-react'
import { HelpsTeamLine } from '../../HelpsTeamLine'
import { FloorButton, ScanInput, type CameraScanner } from '@nexus/ui/floor'
import { departmentToneClass, departmentToneOf } from '../../../../lib/department/model'
import { departmentIconOf } from '../../../../lib/department/icons'
import type { HomeChain } from '../../../chains/model'
import type { Translate } from '../../../../lib/i18n/messages'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { useT } from '../../../../lib/i18n/provider'
import { ReleasedTodayPart } from '../../check/ReleasedToday'
import type { BasketRow, ForYouItem, ReleasedToday } from '../../api'
import { basketNameOf, deptOf, myNextOf, type DoneFlash, type HomeLists } from '../../model'
import { BASKET_NS, BasketPic, StepName } from '../../parts'
import { BasketSub, RowSize, subLineOf, usePiecesWord } from '../../row-words'
import { FloorFrameView, type FrameAction, type FrameModel } from '../../../frame/view/FloorFrameView'
import { FloorState } from '../../../frame/view/FloorState'
import { FloatLine, useFloatShown } from '../../../frame/view/FloatLine'
import type { Boxes, BoxRow } from '../../../tasks/pack/phone/api'
import { BoxesPart, BoxesWait } from '../../../tasks/pack/phone/view/BoxesPart'
import { BasketCard } from './BasketCard'
import { DepartmentButton, DepartmentPickWindow, type DepartmentPickAction, type DepartmentPickModel } from './DepartmentPick'
import { ForYouList } from './ForYouList'
import { HomeSection } from './HomeSection'
import '../../basket.css'
import './home.css'
import '../../../chains/chain-pictures.css'
import { ChainStepName } from '../../../chains/view/ChainStepName' // owr-s5-f2: the chain step in the floor's language

/**
 * owb-fl5 step 1 — the basket home of a PHONE (lead settle 9; design § 5zf B, § 5zg C; P/floor.js floorHome, fbRow, nextRows): in this
 * order, and nothing more —
 *   My basket      the one this person works on, or the first given to them: its card with one big button on it (Go on · Start)
 *   For you        ONE list, a line = one tap → its basket (what this device opened before is hidden: settle 12)
 *   Scan           a phone: the big "Scan a basket" button in the department's colour (→ the phone's Scan page); a tablet keeps the
 *                  scan field (its scanner reads anywhere; owr-s5-4: in the phone's frame too, `scanField`)
 *   Boxes to pack  at packing only: the boxes that wait to be packed, then the packed ones that wait for the driver (tasks/pack/phone)
 *   To check       for who checks: the baskets at the quality step and the checked ones whose release waits, then "Released today"
 *   In this department   the basket cards here ("Do this first" on top), or "No basket here now"; under them ONE neutral line when
 *                  baskets of another team wait here for hands: how many and "Help: take it", never which ones, whose or for whom. A tap
 *                  opens Scan: the card of the basket the worker sees opens it, and "Help: take it" stands there. The same for baskets
 *                  that only the people they were given to may open: how many, and that the team leader opens them (their card has the ask)
 *   Coming next    the baskets whose next step is here, read only
 *   Done today     how many this person reported today: one tap to correct a count
 *   Chains         the device's chain, when it stands on one (one tap → Chains)
 * owb-fl-lm1 (look match): the old "Other jobs" row is gone from the home — the prototype keeps a person's own things on Me, so Clock in
 * & out and Report an incident moved there (me/view/MeView.tsx); My day is Me's "My day" tiles. The department pick sits in the phone's
 * head on every page (frame/PhoneHeadHost.tsx); a tablet keeps its button in the top bar. An empty For you / Coming next is not
 * drawn. View only: the container reads and sends.
 * owr-s5-40 step 2 (look S5-8 (2); P/floor.js floorHome `FW('scan')`, `FW('here')`, `FW('nothingHere')`, `FW('next')`, linesCard `FW('lines')`):
 * on an Urdu floor the home's words are the Urdu word above its small English word (lib/floor-words) — Scan a basket, the headings, the
 * empty line, Try again, the Chains caption, and the rows' chips (parts.tsx). Names, codes, a sentence with a value in it, the lines that
 * say what is happening and the screen reader's words stay one. Italian and English: one line, byte for byte.
 */

export interface BasketHomeViewModel {
  readonly frame: FrameModel
  readonly pick: DepartmentPickModel
  /** A phone whose person said nowhere where they stand: that is asked first, and nothing of a department is shown. */
  readonly pickFirst?: boolean
  readonly state: 'loading' | 'ready' | 'offline' | 'unavailable'
  readonly lists: HomeLists | null
  /** The site writes the station, never a person: each check asks "I made none of these", and with it the PIN. */
  readonly checkAsksPin?: boolean
  /** Fix round 21 Dec (FR-5, R3 #12): the baskets whose own act is still kept on this phone — their card carries "Saved here". */
  readonly savedHere?: ReadonlySet<string> | null
  readonly locale: string
  /** When the lists were read (the pictures' address life). */
  readonly readAt: number
  /** The line after a Done, once (owr-s5-17: the short floating line at the top, 2.6 s; only a Done that left nothing on the Undo bar). */
  readonly flash: DoneFlash | null
  /** The device's chain (its line), as the home's Chains part draws it; null: none. owb-fl-lm8 (look row 31): its customers' code,
   * its first model's picture and "+n" more models (HomeChain). */
  readonly chain?: HomeChain | null
  /** A badge scanned here did not open this phone. */
  readonly badgeRefused?: boolean
  /** Nothing can be recorded on this phone: said first on the page. */
  readonly recordsNothing?: boolean
  /** The worker notice holds the scans: why, in words (the scan field says so, as Home's does); null: nothing holds them. */
  readonly scanHeld?: string | null
  /**
   * owr-s5-4 (R6 D8; design § 3 "a hand scanner on a PC or tablet … 'types' the number"): a tablet keeps its scan field in the phone's
   * frame (its hand scanner types into it); a PHONE has the big "Scan a basket" button.
   */
  readonly scanField?: boolean
  /** At packing: the boxes to pack and the packed ones that wait for the driver, first on the page; null: not at packing. */
  readonly boxes?: Boxes | null
  /** What waits for this person's yes (a new count): first on the page. */
  readonly waiting?: ReactNode
  readonly boxesReadAt?: number
  /** How many reports of today this person has; null or 0: no line. */
  readonly doneToday?: number | null
  /** Of those, the ones whose correction the team leader said no to. */
  readonly saidNo?: number
  /** A phone that did not say where it stands: the first boxes that wait to be packed, and how many. */
  readonly boxesWait?: Boxes | null
}

export type BasketHomeAction =
  | { readonly type: 'scan'; readonly code: string }
  | { readonly type: 'scanPage' }
  | { readonly type: 'chains' }
  | { readonly type: 'openBox'; readonly row: Pick<BoxRow, 'shipmentId'> }
  | { readonly type: 'allBoxes' }
  | { readonly type: 'open'; readonly code: string; readonly item?: ForYouItem }
  /** Start on the first card: its page opens and starts it. */
  | { readonly type: 'startNext'; readonly code: string }
  /** "Done today": the own reports of today, to correct a count. */
  | { readonly type: 'doneToday' }
  | { readonly type: 'retry' }
  /** "Stop helping" the other team. */
  | { readonly type: 'stopHelping' }
  /** Undo of a basket this person released today (the floor app's one Undo runs it). */
  | { readonly type: 'undoRelease'; readonly row: ReleasedToday }
  | DepartmentPickAction

export function BasketHomeView({ model, onAction, onFrame, camera }: { readonly model: BasketHomeViewModel; readonly onAction: (action: BasketHomeAction) => void; readonly onFrame?: (action: FrameAction) => void; readonly camera?: CameraScanner }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  const t = useT('floor')
  const tc = useT('floor-counts')
  const lists = model.lists
  const phone = Boolean(model.frame.phone)
  const department = model.pick.current
  const rtl = model.frame.locale === 'ur'
  const piecesWord = usePiecesWord()
  // The baskets the page knows, for a For you line's picture and a card's "New design".
  // Their own next basket stands first, with its button on it; it is not drawn a second time under it.
  const mine = lists ? myNextOf(lists) : null
  const others = (rows: readonly BasketRow[]) => (mine ? rows.filter((row) => row.bundleId !== mine.bundleId) : rows)
  const known = new Map<string, BasketRow>([...(lists?.given ?? []), ...(lists?.here ?? []), ...(lists?.toCheck?.rows ?? []), ...(lists?.next ?? [])].map((row) => [row.bundleId, row]))
  // No "0" over a line that says baskets stand here.
  const hereRows = lists ? others(lists.here) : []
  const hereCount = !lists || (hereRows.length === 0 && (lists.otherTeam || lists.onlyNamed)) ? null : hereRows.length
  const scanPage = phone && !model.scanField && !model.scanHeld ? () => onAction({ type: 'scanPage' }) : null
  const changed = new Set((lists?.forYou ?? []).filter((item) => item.kind === 'CHANGED_DESIGN' && item.bundleId).map((item) => item.bundleId!))
  return (
    <FloorFrameView frame={model.frame} onFrame={onFrame} lead={phone ? undefined : <DepartmentButton current={department} onPress={() => onAction({ type: 'pickOpen' })} />}>
      <div className="fw-bk-stack fw-home">
        {model.flash ? <FlashLine flash={model.flash} /> : null}
        {model.recordsNothing ? (
          <p className="fw-floor-notice" data-tone="warning">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <Smartphone />
            </span>
            {tb('homePage.recordsNothing')}
          </p>
        ) : null}
        {model.pickFirst ? (
          <FloorButton size="lg" variant="primary" block icon={<MapPin />} onClick={() => onAction({ type: 'pickOpen' })}>
            {fw('homePage.pickFirst')}
          </FloorButton>
        ) : null}
        {mine ? (
          <section className="fw-bk-mine" aria-label={tb('homePage.mine')}>
            <BasketCard row={mine} locale={model.locale} now={model.readAt} newDesign={changed.has(mine.bundleId)} savedHere={model.savedHere?.has(mine.bundleId) ?? false} rtl={rtl} onOpen={() => onAction({ type: 'open', code: mine.code })} />
            {mine.state === 'WORKING' ? (
              <FloorButton size="lg" variant="primary" block className={`fw-bk-dept-fill ${toneOf(mine, model.locale)}`} icon={<ArrowRight className="fw-bk-mirror" />} onClick={() => onAction({ type: 'open', code: mine.code })}>
                {fw('homePage.goOn')}
              </FloorButton>
            ) : (
              <FloorButton size="lg" variant="primary" block className={`fw-bk-dept-fill ${toneOf(mine, model.locale)}`} icon={<Play />} heldReason={model.scanHeld ?? null} onClick={() => onAction({ type: 'startNext', code: mine.code })}>
                {fw(mine.state === 'PAUSED' ? 'homePage.goOn' : 'dock.start')}
              </FloorButton>
            )}
          </section>
        ) : null}
        {lists ? (
          <ForYouList
            items={lists.forYou}
            rtl={rtl}
            locale={model.locale}
            onOpen={(item) => onAction({ type: 'open', code: item.code!, item })}
            pictureOf={(item) => {
              // owb-fl-lm8 (look row 1): the line's own picture (the read sends it), else the row's the page knows.
              const row = item.bundleId ? known.get(item.bundleId) : undefined
              const picture = item.picture ?? row?.picture ?? null
              return item.bundleId && picture ? <BasketPic id={item.bundleId} code={item.code ?? row?.code ?? ''} picture={picture} size="lineLarge" now={model.readAt} /> : null
            }}
          />
        ) : null}
        {phone && !model.scanField ? (
          <FloorButton size="lg" variant={model.pickFirst ? 'secondary' : 'primary'} className={`${model.pickFirst ? 'fw-scanbtn-second' : 'fw-scanbtn'} ${department ? departmentToneClass(department.tone) : ''}`} icon={<ScanLine />} heldReason={model.scanHeld ?? null} onClick={() => onAction({ type: 'scanPage' })}>
            {fw('homePage.scan')}
          </FloorButton>
        ) : (
          <ScanInput
            label={tb('homePage.scan')}
            hint={model.scanHeld ?? tb('homePage.scanHint')}
            scannedLabel={(code) => t('scan.read', { code })}
            keyboardLabel={t('scan.type')}
            disabled={Boolean(model.scanHeld)}
            camera={camera ? { scanner: camera, startLabel: t('scan.camera.start'), stopLabel: t('scan.camera.stop'), errorLabel: t('scan.camera.error') } : undefined}
            onScan={(code) => onAction({ type: 'scan', code })}
          />
        )}
        {phone && !model.scanField && model.scanHeld ? <p className="fw-floor-muted">{model.scanHeld}</p> : null}
        {model.badgeRefused ? (
          <p role="alert" className="fw-floor-notice" data-tone="danger">
            <span className="fw-floor-inline-icon" aria-hidden="true">
              <CircleAlert />
            </span>
            {t('home.badgeRefused')}
          </p>
        ) : null}
        {model.waiting ?? null}
        {model.boxesWait && !model.pickFirst ? <BoxesWait boxes={model.boxesWait} rtl={rtl} now={model.boxesReadAt ?? 0} onOpen={(shipmentId) => onAction({ type: 'openBox', row: { shipmentId } })} onAll={() => onAction({ type: 'allBoxes' })} /> : null}
        {model.boxes ? <BoxesPart boxes={model.boxes} tone={department?.tone ?? null} rtl={rtl} now={model.boxesReadAt ?? 0} onOpen={(row) => onAction({ type: 'openBox', row })} /> : null}
        {/* S5 N25 (owner round 2026-12-17): the baskets given to this person today come first (no count: never a number of one person) */}
        {lists && others(lists.given).length > 0 ? (
          <HomeSection id="fw-bk-given" words={fw('flag.givenToYou')} count={null} tone="violet">
            <BasketCards label={tb('flag.givenToYou')} rows={others(lists.given)} model={model} changed={changed} rtl={rtl} onAction={onAction} />
          </HomeSection>
        ) : null}
        {/* For who checks: the baskets to check as ONE list, a checked one whose release waits among them; the rest of the department under it. */}
        {lists?.toCheck ? (
          <HomeSection id="fw-bk-check" words={fw('check.toCheck')} count={lists.toCheck.rows.length} tone={department?.tone ?? null}>
            {model.checkAsksPin ? null : <CheckPinLine />}
            <BasketCards label={tb('check.toCheck')} rows={lists.toCheck.rows} model={model} changed={changed} rtl={rtl} onAction={onAction} />
          </HomeSection>
        ) : null}
        {(!lists?.toCheck && !model.pickFirst) || (lists && lists.here.length > 0) || lists?.otherTeam || lists?.onlyNamed || lists?.helpsTeam ? (
          <HomeSection id="fw-bk-here" words={fw('homePage.here')} count={hereCount} tone={department?.tone ?? null}>
            {lists?.helpsTeam ? <HelpsTeamLine team={lists.helpsTeam} held={model.frame.online ? null : tb('dock.needsNetwork')} onStop={() => onAction({ type: 'stopHelping' })} /> : null}
            <HereBody model={model} rows={hereRows} mine={mine !== null} changed={changed} rtl={rtl} onAction={onAction} />
            {lists?.otherTeam ? <OtherTeamLine count={lists.otherTeam} onScan={scanPage} /> : null}
            {lists?.onlyNamed ? <OnlyNamedLine count={lists.onlyNamed} onScan={scanPage} /> : null}
          </HomeSection>
        ) : null}
        {lists?.released ? <ReleasedTodayPart released={lists.released} online={model.frame.online} rtl={rtl} onUndo={(row) => onAction({ type: 'undoRelease', row })} /> : null}
        {lists && lists.next.length > 0 ? (
          <HomeSection id="fw-bk-next" words={fw('homePage.next')} count={lists.next.length} tone={deptOf(lists.next[0]!.step.department, model.locale)?.tone ?? null}>
            <ul className="fw-next" aria-label={tb('homePage.next')}>
              {lists.next.map((row) => {
                // owb-fl-lm8 (G6; P/floor.js nextRows `fLab(b)`): what the basket is, else its customer's code.
                const sub = subLineOf({ label: row.label ?? null, pieces: row.pieces ?? null }, piecesWord) ?? subLineOf({ code: row.customerCode, label: null, pieces: null }, piecesWord)
                return (
                <li key={row.bundleId} className="fw-next-row">
                  <BasketPic id={row.bundleId} code={row.code} picture={row.picture} size="line" now={model.readAt} />
                  <span className="fw-next-text">
                    <span className="fw-rw-codeline">
                      <bdi className="fw-bk-code">{basketNameOf(row.code)}</bdi>
                      <RowSize size={row.size} toMeasure={Boolean(row.toMeasure)} />
                    </span>
                    {sub ? <BasketSub sub={sub} className="fw-next-sub" /> : null}
                  </span>
                  <StepName dept={deptOf(row.step.department, model.locale)} name="" />
                </li>
                )
              })}
            </ul>
          </HomeSection>
        ) : null}
        {model.doneToday ? (
          <button type="button" className={`fw-fy ${departmentToneClass(model.saidNo ? 'orange' : 'slate')}`} onClick={() => onAction({ type: 'doneToday' })}>
            <span className="fw-fy-icon" aria-hidden="true">
              <CheckCheck />
            </span>
            <span className="fw-fy-text">
              <span className="fw-fy-title">{tc('correct.row', { count: model.doneToday })}</span>
              <span className="fw-fy-words">{model.saidNo ? tc('correct.rowSaidNo', { count: model.saidNo }) : tc('correct.rowHint')}</span>
            </span>
            <span className="fw-fy-go" aria-hidden="true">
              {rtl ? <ChevronLeft /> : <ChevronRight />}
            </span>
          </button>
        ) : null}
        {model.chain ? <ChainPart chain={model.chain} rtl={rtl} onOpen={() => onAction({ type: 'chains' })} /> : null}
      </div>
      {phone ? null : <DepartmentPickWindow model={model.pick} onAction={onAction} />}
    </FloorFrameView>
  )
}

function HereBody({ model, rows, mine, changed, rtl, onAction }: { readonly model: BasketHomeViewModel; readonly rows: readonly BasketRow[]; /** The person's own basket stands on the first card. */ readonly mine: boolean; readonly changed: ReadonlySet<string>; readonly rtl: boolean; readonly onAction: (action: BasketHomeAction) => void }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  if (model.state === 'loading') return <FloorState tone="info" icon={<Package />} title={tb('homePage.loading')} busy />
  if (model.state === 'offline') return <FloorState tone="warning" icon={<CloudOff />} title={tb('homePage.offline')} />
  if (model.state === 'unavailable' || !model.lists) {
    return (
      <FloorState tone="danger" icon={<CircleAlert />} title={tb('homePage.unavailable')} alert>
        <FloorButton size="md" variant="secondary" icon={<RotateCcw />} onClick={() => onAction({ type: 'retry' })}>
          {fw('homePage.retry')}
        </FloorButton>
      </FloorState>
    )
  }
  // A basket of another team, or one that only named people may open, stands here: "No basket here now" would not be true, and the line
  // under this says it.
  if (rows.length === 0 && (model.lists.otherTeam || model.lists.onlyNamed)) return null
  if (rows.length === 0) {
    return (
      <div className={`fw-hempty ${model.lists.next.length > 0 || model.lists.given.length > 0 || mine ? 'is-row' : ''}`}>
        <Package aria-hidden="true" />
        <span>{!model.pick.current ? fw('homePage.noDepartment') : fw(mine ? 'homePage.nothingElse' : 'homePage.nothingHere')}</span>
      </div>
    )
  }
  return <BasketCards label={tb('homePage.here')} rows={rows} model={model} changed={changed} rtl={rtl} onAction={onAction} />
}

/**
 * "1 basket of another team waits here · Help: take it". A phone: one tap to Scan. A tablet has its scan field on this page (its scanner
 * reads anywhere), so there the line only says it.
 */
function OtherTeamLine({ count, onScan }: { readonly count: number; readonly onScan: (() => void) | null }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  return <CountLine icon={<Hand />} title={tb('homePage.otherTeam', { count })} words={fw('lock.helpTake')} onScan={onScan} />
}

/** "1 basket here is only for named people · Ask the team leader": its card, scanned, has the ask (one tap). */
function OnlyNamedLine({ count, onScan }: { readonly count: number; readonly onScan: (() => void) | null }) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  return <CountLine icon={<Lock />} title={tb('homePage.onlyNamed', { count })} words={fw('dock.askLeader')} onScan={onScan} />
}

function CountLine({ icon, title, words, onScan }: { readonly icon: ReactNode; readonly title: string; readonly words: ReactNode; readonly onScan: (() => void) | null }) {
  const body = (
    <>
      <span className="fw-fy-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="fw-fy-text">
        <span className="fw-fy-title">{title}</span>
        <span className="fw-fy-words">{words}</span>
      </span>
    </>
  )
  if (!onScan) return <div className={`fw-fy ${departmentToneClass('slate')}`}>{body}</div>
  return (
    <button type="button" className={`fw-fy ${departmentToneClass('slate')}`} onClick={onScan}>
      {body}
      <span className="fw-fy-go" aria-hidden="true">
        <ScanLine />
      </span>
    </button>
  )
}

/** The colour of a basket's step (its department's), for its own button. */
const toneOf = (row: BasketRow, locale: string): string => departmentToneClass(deptOf(row.step.department, locale)?.tone ?? 'slate')

/** The basket cards of a section (Given to you · In this department). */
function BasketCards({ label, rows, model, changed, rtl, onAction }: { readonly label: string; readonly rows: readonly BasketRow[]; readonly model: BasketHomeViewModel; readonly changed: ReadonlySet<string>; readonly rtl: boolean; readonly onAction: (action: BasketHomeAction) => void }) {
  return (
    <ul className="fw-bkc-list" aria-label={label}>
      {rows.map((row) => (
        <li key={row.bundleId}>
          <BasketCard row={row} locale={model.locale} now={model.readAt} newDesign={changed.has(row.bundleId)} savedHere={model.savedHere?.has(row.bundleId) ?? false} rtl={rtl} onOpen={() => onAction({ type: 'open', code: row.code })} />
        </li>
      ))}
    </ul>
  )
}

/**
 * The device's chain: its own small caption and a lower card, so it never reads as a basket of this department (P/floor.js linesCard).
 * owb-fl-lm7: this device's step as a chip in its department's colour (its icon, its name cut with "…") and that step's "done/all" as a
 * chip of its own (never cut); with no step of its own, a cyan chip "steps done/steps".
 */
function ChainPart({ chain, rtl, onOpen }: { readonly chain: HomeChain; readonly rtl: boolean; readonly onOpen: () => void }) {
  const fw = useFloorWords('floor')
  const step = chain.step
  const tone = step ? departmentToneOf(step.department?.tone) : 'cyan'
  const StepIcon = step ? (departmentIconOf(step.department?.icon) ?? Route) : Route
  return (
    <section className="fw-hchain" aria-labelledby="fw-bk-chain">
      <h2 id="fw-bk-chain" className="fw-hchain-cap">
        <Route aria-hidden="true" />
        {fw('nav.chains')}
      </h2>
      <button type="button" className={`fw-bkc fw-bkc-chain ${departmentToneClass('cyan')}`} data-picture={chain.picture ? true : undefined} onClick={onOpen}>
        {chain.picture ? (
          <span className="fw-bkc-pic fw-hchain-pic">
            <BasketPic id={chain.picture.fileId} code={chain.name} picture={chain.picture} size="lineLarge" now={0} />
            {chain.more ? <span className="fw-hchain-more">{`+${chain.more}`}</span> : null}
          </span>
        ) : null}
        <span className="fw-bkc-text">
          <bdi className="fw-bkc-sub fw-hchain-name">{chain.customer ? `${chain.customer} · ${chain.name}` : chain.name}</bdi>
          {step ? (
            <span className={`fw-bkc-chips ${departmentToneClass(tone)}`}>
              <span className="fw-hchain-count fw-hchain-op">
                <StepIcon aria-hidden="true" />
                <bdi className="fw-hchain-op-name">
                  <ChainStepName step={step} oneLine />
                </bdi>
              </span>
              <span className="fw-hchain-count">
                <bdi>{`${step.done}/${step.total}`}</bdi>
              </span>
            </span>
          ) : chain.steps > 0 ? (
            <span className="fw-bkc-chips">
              <span className="fw-hchain-count">
                <Route aria-hidden="true" />
                <bdi>{`${chain.stepsDone}/${chain.steps}`}</bdi>
              </span>
            </span>
          ) : null}
        </span>
        <span className="fw-bkc-go" aria-hidden="true">
          {rtl ? <ChevronLeft /> : <ChevronRight />}
        </span>
      </button>
    </section>
  )
}

/**
 * owr-s5-17 (look row W-14 (2); P/app.js:194 done → toast "B-0405 → Stitching", 2.6 s): the line after a Done is the floor's short
 * floating line at the top (frame/view/FloatLine), never a block in the page — the basket's name → the department's short name. The
 * Undo bar's own line says a Done that left an entry on it; this one says only a Done that left none (BasketPage done()).
 */
export function doneFloatWords(flash: DoneFlash, tb: Translate): string {
  const code = basketNameOf(flash.code)
  if (flash.saved) return tb('homePage.flash.saved', { code })
  if (flash.to === null) return tb('homePage.flash.ready', { code })
  return tb(flash.moved ? 'homePage.flash.moved' : 'homePage.flash.done', { code, dept: flash.to.shortName })
}

function FlashLine({ flash }: { readonly flash: DoneFlash }) {
  const tb = useT(BASKET_NS)
  // It stands 2.6 s from when the home opened with it.
  const [at] = useState(() => Date.now())
  const shown = useFloatShown(at)
  return shown ? <FloatLine words={doneFloatWords(flash, tb)} /> : null
}

