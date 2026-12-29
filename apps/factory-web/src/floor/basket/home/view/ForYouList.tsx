'use client'

import type { ReactNode } from 'react'
import { Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, History, Hourglass, Image as ImageIcon, MessageSquare, Play, TriangleAlert, UserCheck } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass, type DepartmentTone } from '../../../../lib/department/model'
import { useFloorWords } from '../../../../lib/floor-words/FloorWords'
import { useT } from '../../../../lib/i18n/provider'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import { Ticks, type TickState } from '../../../tasks/shared/view/TaskParts'
import type { ForYouItem, ForYouKind } from '../../api'
import { askerOf, forYouActsOf, forYouChipOf, forYouWordsOf, isCallCard, type ForYouChip } from '../../for-you'
import { HELP2_NAMESPACE } from '../../help/words'
import { basketNameOf, opensBasket } from '../../model'
import { BASKET_NS } from '../../parts'
import { floorDayTime } from '../../../format'
import { HomeSection } from './HomeSection'
import '../../help/help2.css'
import './home.css'

/**
 * owb-fl5/fl6 (design § 5zg C "For you: ONE list … A news line is ONE tap: it opens the basket") — the worker's and the team leader's
 * ONE list: a changed design, an answer, a solved problem, a handover note; for the leader also the problems and the asks that wait.
 * Not drawn when empty. View only.
 * owb-fl-lm1 (look match; P/fsteps.js forYou, css v2 `.fnews`): the heading with its yellow count, then each line as a card in its
 * meaning's colour — the basket's picture (or the line's icon), what it is in bold, the basket and the words under it, and "›" when it
 * opens the basket.
 * owb-fl-lm7 (P/fplus.js handCard 'new'): a handover note new for this leader is purple, its title carries when it was written
 * ("Handover note · 26/11 07:00"), and a green "✓ Seen" ends it: the tap hides it on THIS device only (settle 12; no read record).
 * owr-s5-14 (look/S5.md W-83, W-19, W-118, W-82): the words are the page's (the reason's words, never its code; a solved problem names
 * the basket only, as the prototype; a changed design's words without the note's prefix: ../../for-you.ts). For a person who answers calls (`onAnswer`), a problem that waits is the prototype's red
 * card (P/fplus.js fCallCards: the picture opens the basket · "B-0405 · Damaged piece" · Told · 0 min · On my way · Solved) and an ask
 * that waits its purple card (P/fsteps.js fAskCards: picture · "B-0405" over "Patch missing" · who asked, where the site names workers ·
 * Asked · I take it · Answered); the buttons send today's call steps (the container's queue), held while one waits on this phone.
 * owr-s5-40 step 2 (look S5-8 (2); P/fsteps.js:139 forYou `FW('forYou')`, P/fplus.js:109 news titles `FW(…)`, fCallCards / fAskCards `FL(kind)`,
 * `FW(wk)`, `FW('onMyWay')`, `FW('solved')`, `FW('takeIt')`, `FW('askDone')`): on an Urdu floor the heading, a line's title, a reason's
 * words, the state chip and the buttons are the Urdu word above its small English word (lib/floor-words); the office's words, the
 * basket's name, a time and the minutes stay one.
 */

const ITEM_LOOK: Readonly<Record<ForYouKind, { readonly tone: DepartmentTone; readonly icon: ReactNode }>> = {
  CHANGED_DESIGN: { tone: 'yellow', icon: <ImageIcon /> },
  ANSWER: { tone: 'emerald', icon: <MessageSquare /> },
  SOLVED: { tone: 'cyan', icon: <CircleCheck /> },
  HANDOVER: { tone: 'purple', icon: <History /> },
  PROBLEM: { tone: 'red', icon: <CircleAlert /> },
  ASK: { tone: 'purple', icon: <UserCheck /> },
}

/**
 * owr-s5-19 step 12 (a) (look rows W-82 (2), W-19 (3), W-21 (3); P/fplus.js:113 fNewsCards, fCallCards, P/fsteps.js fAskCards:
 * `basketPic(n.b, 56)` on every card) — a line's face: the basket's picture the host knows (56 px), else, for a line of a basket, the
 * picture part's no-picture face (the shirt mark, 56 px) — never a mark of its kind; a line of no basket (the handover note) keeps its
 * kind's icon (null here).
 */
function faceOf(item: ForYouItem, picture: ReactNode): ReactNode {
  if (picture) return picture
  if (!item.code) return null
  return <RecordPicture source="basket" recordId={item.bundleId ?? item.code} number={basketNameOf(item.code)} picture={null} size="lineLarge" />
}

/** owr-s5-14: the state chip's mark (P/fplus.js probState, P/core.js ASK_STATE icons). */
const CHIP_MARK: Readonly<Record<ForYouChip['mark'], ReactNode>> = {
  hourglass: <Hourglass aria-hidden />,
  comes: <UserCheck aria-hidden />,
  office: <TriangleAlert aria-hidden />,
  play: <Play aria-hidden />,
}

/**
 * When a handover note was written, as the prototype says it ("26/11 07:00", P/core.js fmtT), in the floor's language; '' when
 * unreadable. owr-s5-4 step 1: the floor's formats (Urdu: ur-PK with Latin digits, 24 hours; the site's time zone).
 */
export const handoverTimeOf = (at: string, locale: string): string => (Number.isNaN(Date.parse(at)) ? '' : floorDayTime(at, { locale }))

/** owr-s5-14: an answer saved on this phone — its call, and the ticks that follow it. */
export interface ForYouPending {
  readonly callId: string
  readonly ticks: TickState
}

export function ForYouList({
  items,
  onOpen,
  pictureOf,
  rtl,
  onSeen,
  locale,
  chipsOf,
  onAnswer,
  pending,
  ofThePlace = false,
}: {
  readonly items: readonly ForYouItem[]
  /** The site writes the station, never a person: whoever stands here now may not have called, so nothing is "yours". */
  readonly ofThePlace?: boolean
  readonly onOpen: (item: ForYouItem) => void
  /** The basket's picture of a line, where the page knows it. */
  readonly pictureOf?: (item: ForYouItem) => ReactNode
  readonly rtl?: boolean
  /** A handover note's "Seen" (hidden on this device); none: no button. */
  readonly onSeen?: (item: ForYouItem) => void
  /** The page's language (a handover note's time). */
  readonly locale?: string
  /** owr-s5-6 (F3; P/fplus.js handCard 'new'): what a line shows under its title (the handover note's topic chips and Voice); none: nothing. */
  readonly chipsOf?: (item: ForYouItem) => ReactNode
  /** owr-s5-14: the person answers calls — a waiting problem or ask is its card with its buttons; none: plain lines. */
  readonly onAnswer?: (item: ForYouItem, step: 'ON_THE_WAY' | 'SOLVED') => void
  /** owr-s5-14: the answer saved on this phone (its line's buttons are held, its ticks under them); null: none. */
  readonly pending?: ForYouPending | null
}) {
  const tb = useT(BASKET_NS)
  const fw = useFloorWords(BASKET_NS)
  const fwh = useFloorWords(HELP2_NAMESPACE)
  if (items.length === 0) return null
  return (
    <HomeSection id="fw-bk-foryou" words={fw('homePage.forYou')} count={items.length} tone="yellow">
      <ul className="fw-fy-list" aria-label={tb('homePage.forYou')}>
        {items.map((item) => {
          const key = `${item.kind}:${item.bundleId ?? '-'}:${item.at}`
          if (onAnswer && isCallCard(item)) {
            return (
              <li key={key}>
                <CallCard item={item} picture={faceOf(item, pictureOf?.(item) ?? null)} onOpen={onOpen} onAnswer={onAnswer} pending={pending && pending.callId === item.call?.callId ? pending : null} />
              </li>
            )
          }
          const look = ITEM_LOOK[item.kind]
          const picture = faceOf(item, pictureOf?.(item) ?? null)
          const when = item.kind === 'HANDOVER' && locale ? handoverTimeOf(item.at, locale) : ''
          const seen = item.kind === 'HANDOVER' && onSeen ? onSeen : null
          const words = forYouWordsOf(item, fwh)
          const body = (
            <>
              {picture ? (
                <span className="fw-fy-pic">{picture}</span>
              ) : (
                <span className="fw-fy-icon" aria-hidden="true">
                  {look.icon}
                </span>
              )}
              <span className="fw-fy-text">
                <span className="fw-fy-title">
                  {fw(ofThePlace && (item.kind === 'SOLVED' || item.kind === 'ANSWER') ? `itemHere.${item.kind}` : `item.${item.kind}`)}
                  {when ? (
                    <>
                      {' · '}
                      <bdi>{when}</bdi>
                    </>
                  ) : null}
                </span>
                {chipsOf?.(item) ?? null}
                <span className="fw-fy-words">
                  {item.code ? <bdi className="fw-bk-code">{basketNameOf(item.code)}</bdi> : null}
                  {item.code && words ? ' · ' : null}
                  {words ? <bdi>{words}</bdi> : null}
                </span>
              </span>
            </>
          )
          return (
            <li key={key}>
              {opensBasket(item) ? (
                <button type="button" className={`fw-fy ${departmentToneClass(look.tone)}`} onClick={() => onOpen(item)}>
                  {body}
                  <span className="fw-fy-go" aria-hidden="true">
                    {rtl ? <ChevronLeft /> : <ChevronRight />}
                  </span>
                </button>
              ) : (
                <div className={`fw-fy ${departmentToneClass(look.tone)}`} data-wrap={seen ? 'true' : undefined}>
                  {body}
                  {seen ? (
                    <span className="fw-fy-acts">
                      <FloorButton size="md" variant="secondary" className={`fw-fy-seen ${departmentToneClass('emerald')}`} icon={<Check />} onClick={() => seen(item)}>
                        {fw('leader.seen')}
                      </FloorButton>
                    </span>
                  ) : null}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </HomeSection>
  )
}

/**
 * owr-s5-14 — a problem or an ask that waits for the team leader, as the prototype draws it on the leader's home:
 *   problem (P/fplus.js fCallCards `.fnews.t-red.fcall`)  the picture (a tap opens the basket) · "B-0405 · Damaged piece" in bold · the
 *                                                         state chip and its minutes · On my way (blue, while nobody comes) · Solved (green)
 *   ask (P/fsteps.js fAskCards `.fask.t-purple`)          the picture · "B-0405" (mono, bold) over what was asked · who asked (where the
 *                                                         site names workers) · the state chip · I take it (while asked) · Answered (green)
 */
function CallCard({ item, picture, onOpen, onAnswer, pending }: { readonly item: ForYouItem; readonly picture: ReactNode; readonly onOpen: (item: ForYouItem) => void; readonly onAnswer: (item: ForYouItem, step: 'ON_THE_WAY' | 'SOLVED') => void; readonly pending: ForYouPending | null }) {
  const tb = useT(BASKET_NS)
  const th = useT(HELP2_NAMESPACE)
  const fwh = useFloorWords(HELP2_NAMESPACE)
  const problem = item.kind === 'PROBLEM'
  const look = ITEM_LOOK[item.kind]
  const chip = forYouChipOf(item)
  const acts = forYouActsOf(item)
  const words = forYouWordsOf(item, fwh)
  const asker = problem ? null : askerOf(item)
  const held = pending ? th('card.pending') : null
  const face = picture ?? (
    <span className="fw-fy-icon" aria-hidden="true">
      {look.icon}
    </span>
  )
  return (
    <div className={`fw-fy fw-fy-call ${departmentToneClass(look.tone)}`} data-wrap="true" data-kind={item.kind}>
      {problem && item.code ? (
        <button type="button" className="fw-fy-pic fw-fy-picbtn" aria-label={tb('homePage.openBasket', { code: basketNameOf(item.code) })} onClick={() => onOpen(item)}>
          {face}
        </button>
      ) : (
        <span className="fw-fy-pic">{face}</span>
      )}
      <span className="fw-fy-text">
        {problem ? (
          <span className="fw-fy-title">
            {item.code ? <bdi>{basketNameOf(item.code)}</bdi> : null}
            {item.code && words ? ' · ' : null}
            {words ? <bdi>{words}</bdi> : null}
          </span>
        ) : (
          <>
            {item.code ? <bdi className="fw-fy-title fw-bk-code">{basketNameOf(item.code)}</bdi> : null}
            {words ? <bdi className="fw-fy-ask">{words}</bdi> : null}
          </>
        )}
        {problem && chip ? (
          <span className="fw-fy-chips">
            <span className="fw-h2-chip" data-tone={chip.tone}>
              {CHIP_MARK[chip.mark]}
              {fwh(chip.key)}
            </span>
            <span className="fw-h2-minutes">{th('card.minutes', { count: item.call?.minutes ?? 0 })}</span>
          </span>
        ) : null}
      </span>
      {asker ? (
        <span className="fw-fy-who">
          <PeoplePicture source={{ name: item.call?.by ?? asker }} size="md" nameBeside />
          <bdi className="fw-fy-who-name">{asker}</bdi>
        </span>
      ) : null}
      {!problem && chip ? (
        <span className="fw-h2-chip fw-fy-state" data-tone={chip.tone}>
          {CHIP_MARK[chip.mark]}
          {fwh(chip.key)}
        </span>
      ) : null}
      {acts.length > 0 ? (
        <span className="fw-fy-acts fw-fy-answer" role="group" aria-label={problem ? th('card.answer') : th('ask.answerGroup')}>
          {acts.map((act) => (
            <FloorButton
              key={act.word}
              variant="secondary"
              className="fw-h2-inl"
              data-tone={act.tone ?? undefined}
              icon={act.word === 'ask.takeIt' ? <Play /> : act.step === 'ON_THE_WAY' ? <UserCheck /> : <Check />}
              heldReason={held}
              onClick={() => onAnswer(item, act.step)}
            >
              {fwh(act.word)}
            </FloorButton>
          ))}
        </span>
      ) : null}
      {pending ? (
        <p className="fw-h2-ticks fw-fy-ticks">
          <Ticks state={pending.ticks} />
        </p>
      ) : null}
    </div>
  )
}
