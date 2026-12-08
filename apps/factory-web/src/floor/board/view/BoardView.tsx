'use client'

import { useEffect, useRef, type CSSProperties } from 'react'
import { CircleAlert, Clock, Columns3, Kanban, Lock, Users, WifiOff } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass } from '../../../lib/department/model'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { PeoplePicture } from '../../../lib/people-picture/view/PeoplePicture'
import { basketTeamsOf } from '../../../lib/production/basket-teams'
import { BASKET_NS, BasketPic } from '../../basket/parts'
import { FloorState } from '../../frame/view/FloorState'
import { BasketSub, subLineOf, usePiecesWord, WorkerMark } from '../../basket/row-words'
import { DeptDisc, DeptIconDisc, FloorEmpty, LeadRow, rowToneOf, ToneChip, WorkChip } from '../../leader/view/parts'
import { TaskLine } from '../../tasks/shared/view/TaskParts'
import type { BoardScope, FloorBoard, FloorBoardCard } from '../api'
import { cardSubOf, chipsOf, columnsOf, listOf, lookOf, READY_CHIP, boardDeptOf } from '../model'
// owr-s5-17 (look row W-82 (4)): a basket's shown name is "B-0001J1" (the paper's), never its card code.
import { basketNameOf } from '../../basket/model'
import '../../leader/leader.css'
import '../board.css'
import { useDataLanguage } from '../../../lib/floor-words/data-words'

/**
 * owb-fl9 step 2, owb-fl-lm3a (look match: design § 5zf C, § 5zg C, § 5zl "the open tab is in view"; P/floor.js floorBoard, P/ui.js
 * boardHTML + basketCard, P/fsteps.js lbRow) — the team leader's Board:
 *   both      My team · Whole floor (the open one in the primary's tint)
 *   a phone   ONE row of big round department chips that scrolls inside itself (the icon in the department's disc, the name, the
 *             count; the open one in its tint), then the open chip's baskets as the leader's rows (the step on the right opens the
 *             Steps window)
 *   a PC      the office's columns: one per department in use and Ready to ship, a coloured head band (number, name, count), the
 *             basket cards inside (picture, B-number, the customer's CODE, team, state, problem, late, person)
 * The frame's room decides (container query, never the window). Nothing to tap under 48 px; no page wider than the phone.
 * owb-fl-lm7 (P/floor.js floorBoard: `tBadge(T)` · `ic('kanban')` = the bar's Board icon): "My team" wears the team's badge, "Whole
 * floor" the columns in a box, each on one line; an empty list says only "No basket here now".
 */

export interface FloorBoardModel {
  readonly leader: boolean
  readonly scope: BoardScope
  readonly chip: string | null
  readonly board: FloorBoard | null
  readonly state: 'loading' | 'ready' | 'failed'
  readonly online: boolean
  /** When the board was read (the pictures' addresses). */
  readonly readAt?: number
  /** owb-fl-lm7: the leader's team (its badge on "My team"); null: not known (the people icon). */
  readonly team?: { readonly id: string; readonly name: string } | null
}

export type FloorBoardAction =
  | { readonly type: 'scope'; readonly scope: BoardScope }
  | { readonly type: 'chip'; readonly key: string }
  | { readonly type: 'open'; readonly code: string }
  | { readonly type: 'step'; readonly code: string }
  | { readonly type: 'retry' }

/**
 * A basket card of a PC column (P/ui.js basketCard, the floor door): the customer's CODE, never the name. owb-fl-lm8 (G6): under the
 * number what the basket is (`.bt`: its label and pieces), then the customer's code (`.bs`); the person who holds it ("Mine").
 * owb-fl-lm11 (look row 26): the `.bs` line goes on with what the basket is made of ("SEED-C1 · Black").
 */
function BoardCard({ card, ready, now, locale, onOpen }: { readonly card: FloorBoardCard; readonly ready: boolean; readonly now: number; readonly locale: string; readonly onOpen: () => void }) {
  const t = useT('floor-board')
  const tb = useT(BASKET_NS)
  const look = lookOf(card, ready, locale)
  const what = subLineOf({ label: look.label ?? null, pieces: look.pieces ?? null }, usePiecesWord())
  return (
    <FloorButton className={`fw-fb-bcard ${departmentToneClass(rowToneOf(look))}`} data-problem={look.problem || undefined} onClick={onOpen}>
      <BasketPic id={card.bundleId} code={card.code} picture={look.picture} size="line" now={now} />
      <span className="fw-fb-bcard-text">
        <bdi className="fw-fb-bcard-id">{basketNameOf(card.code)}</bdi>
        {what ? <BasketSub sub={what} className="fw-fb-bcard-what" /> : null}
        <bdi className="fw-fb-bcard-sub">{cardSubOf(card, t('row.leatherNone'))}</bdi>
        <span className="fw-ld-chips fw-fb-bcard-meta">
          {/* owr-s5-f4 (look18 N11; P ui.js:105 basketTeamBadges): every team the basket is with — two teams together draw both marks */}
          {basketTeamsOf(card).map((team) => (
            <PeoplePicture key={team.id} source={{ name: team.name, who: 'team', kind: team.pictureKind ?? null, icon: team.pictureIcon ?? null, colour: team.pictureColour ?? null }} size="sm" />
          ))}
          {ready ? null : <WorkChip state={look.state} />}
          {look.problem ? (
            <ToneChip tone="red" icon={<CircleAlert />} className="is-small">
              {tb('flag.problem')}
            </ToneChip>
          ) : null}
          {card.flags?.late ? (
            <ToneChip tone="red" icon={<Clock />} className="is-small">
              {tb('flag.late')}
            </ToneChip>
          ) : null}
          {look.worker ? <WorkerMark name={look.worker} mine={look.mine} /> : null}
        </span>
      </span>
    </FloorButton>
  )
}

export function FloorBoardView({ model, onAction }: { model: FloorBoardModel; onAction: (action: FloorBoardAction) => void }) {
  const t = useT('floor-board')
  const tb = useT(BASKET_NS)
  const locale = useLocale()
  // owr-a-gh-floor-data-labels: the departments in the floor's language (Urdu: the office's own, else the fixed nine's).
  const lang = useDataLanguage()
  const chipsRef = useRef<HTMLDivElement>(null)
  const chips = model.board ? chipsOf(model.board) : []
  const picked = model.chip ?? chips[0]?.key ?? READY_CHIP
  const now = model.readAt ?? 0

  // The picked chip is in view when the page opens (a long row of departments on a phone).
  useEffect(() => {
    chipsRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [picked, model.state])

  if (!model.leader) return <FloorState tone="info" icon={<Lock />} title={t('leaderOnly')} />

  const list = model.board ? listOf(model.board, picked) : []
  return (
    <div className="fw-floor-stack fw-fb">
      <div className="fw-fb-scope" role="group" aria-label={t('scope.label')}>
        <FloorButton
          className="fw-fb-scope-btn"
          icon={model.team ? <PeoplePicture source={{ name: model.team.name, who: 'team' }} size="sm" nameBeside /> : <Users />}
          aria-pressed={model.scope === 'team'}
          onClick={() => onAction({ type: 'scope', scope: 'team' })}
        >
          {t('scope.team')}
        </FloorButton>
        <FloorButton className="fw-fb-scope-btn" icon={<Columns3 />} aria-pressed={model.scope === 'floor'} onClick={() => onAction({ type: 'scope', scope: 'floor' })}>
          {t('scope.floor')}
        </FloorButton>
      </div>
      {!model.online ? (
        <TaskLine tone="warning" icon={<WifiOff />}>
          {t('offline')}
        </TaskLine>
      ) : null}
      {model.state === 'loading' ? <FloorState tone="info" icon={<Kanban />} title={t('loading')} busy /> : null}
      {model.state === 'failed' ? (
        <FloorState tone="warning" icon={<WifiOff />} title={t('failed')}>
          <FloorButton variant="secondary" onClick={() => onAction({ type: 'retry' })}>
            {t('retry')}
          </FloorButton>
        </FloorState>
      ) : null}
      {model.state === 'ready' && model.board ? (
        <>
          <div className="fw-fb-phone">
            <div className="fw-fb-chips" ref={chipsRef} role="group" aria-label={t('chips.label')}>
              {chips.map((chip) => {
                const dept = chip.department ? boardDeptOf(chip.department, lang) : null
                return (
                  <FloorButton key={chip.key} className={`fw-fb-dchip ${departmentToneClass(dept ? dept.tone : 'emerald')}`} aria-pressed={chip.key === picked} onClick={() => onAction({ type: 'chip', key: chip.key })}>
                    <DeptIconDisc dept={dept} />
                    <span className="fw-fb-dchip-name">{dept ? dept.shortName : t('chips.ready')}</span>
                    <span className="fw-fb-dchip-count">{chip.count}</span>
                  </FloorButton>
                )
              })}
            </div>
            {list.length === 0 ? (
              <FloorEmpty title={t('empty')} />
            ) : (
              <div className="fw-fb-list" role="list" aria-label={t('list.label')}>
                {list.map((card) => {
                  const look = lookOf(card, picked === READY_CHIP, locale)
                  return (
                    <div key={card.bundleId} role="listitem">
                      <LeadRow look={look} now={now} stepLabel={tb('stepBar.changeLabel', { code: basketNameOf(card.code) })} readyWord={tb('state.READY')} onOpen={() => onAction({ type: 'open', code: card.code })} onStep={() => onAction({ type: 'step', code: card.code })} />
                    </div>
                  )
                })}
              </div>
            )}
          </div>
          <div className="fw-fb-pc">
            <div className="fw-fb-board" style={{ '--fw-fb-cols': chips.length } as CSSProperties}>
              {/* owr-a-gh-floor-data-3: the PC's columns name the departments in the floor's language too (as the phone's chips) */}
              {columnsOf(model.board, lang).map((column) => (
                <section key={column.key} className={`fw-fb-col ${departmentToneClass(column.dept ? column.dept.tone : 'emerald')}`} aria-label={column.dept ? column.dept.name : t('chips.ready')}>
                  <h2 className="fw-fb-col-head">
                    <DeptDisc dept={column.dept} />
                    <span className="fw-fb-col-name">{column.dept ? column.dept.shortName : t('chips.ready')}</span>
                    <span className="fw-fb-col-count">{column.cards.length}</span>
                  </h2>
                  <div className="fw-fb-col-body">
                    {column.cards.length === 0 ? (
                      <span className="fw-fb-none" aria-label={t('empty')}>
                        —
                      </span>
                    ) : (
                      column.cards.map((card) => <BoardCard key={card.bundleId} card={card} ready={column.key === READY_CHIP} now={now} locale={locale} onOpen={() => onAction({ type: 'open', code: card.code })} />)
                    )}
                  </div>
                </section>
              ))}
            </div>
          </div>
        </>
      ) : null}
    </div>
  )
}
