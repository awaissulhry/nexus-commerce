'use client'

import type { ReactElement } from 'react'
import { ArrowRightLeft, Check, Info, Plus, Search, UserCheck, Users, X } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Input, Skeleton, Tag } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { Note } from '../../../../lib/note/Note'
import { NumberStepper } from '../../../../lib/number-field/NumberField'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { sourceOfPicture } from '../../../../lib/people-picture/schema'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { GIVE_WHY_MAX, giveHeldOf, mayTakeAllOut, modeNoteOf, ORDER_TEAMS_NS, splitHeldOf, sumLineOf, takeAllOutHeldOf, type Candidate, type GiveDraft, type RowFacts } from '../model'
import { TeamFactsLine } from './TeamFactsLine'
import '../../../people/structure/structure.css'
import '../teams.css'

/**
 * owb-ss7 (7.2; design § 5zd "The teams of an order": one ROW a team, as many as you want; Add a team · take a team off · Put in charge
 * (ONE) · They work together / They split the baskets; a split: a number per team with − and +, Share them evenly, the line "9 of 12
 * baskets are given"; § 5zd "every window has the same build": the window shell) — "Give to a team…". Draws one model; fetches nothing.
 * Save waits with words while the baskets do not add up, a share is 0, or nothing changed. After the first print the shares are read
 * only ("The baskets were shared at print"); teams that work together can still be added or taken off.
 * owr-s3-15 (D6, D12; prototype teams.js:85-100 teamModal): Save wears the design's check; the row of the team in charge is tinted with
 * one team too; the Why field is 40 high; and, for an order that has a team, the design's last line "This order with no team at all:
 * every worker sees its baskets." with "Take every team out" (the same PUT with no row).
 * owr-s3-17 (teams.js:90, :92 `class="btn sm" … aria-pressed`; v2.css:802; q-office.css:61): "They work together" / "They split the
 * baskets" and "In charge" / "Put in charge" wear the unit window's pill — the SAME class `fw-fs-pill` (people/structure/structure.css),
 * so the same ONE pressed rule: the primary's soft ground, line and words, 30 high, 40 on a phone. Their icons are the design's (users ·
 * swap · the person with a check). "Share them evenly" is 40 high on a phone too (`fw-fs-sbtn`, the same phone rule).
 * owr-s3-17 round 3 (look re-shoot 5, R5-2; teams.js:93, :96): the empty window says its line as the design's info NOTE with its icon
 * (the shared note part, lib/note); an "Add a team" card carries the team's name and facts only — the design draws no mark on it (the
 * team the window would choose still stands first in the list).
 */

export interface GiveWindowModel {
  readonly open: boolean
  readonly phase: 'reading' | 'ready' | 'failed'
  /** The read's failure (a key of `order-teams`). */
  readonly problem: string | null
  /** The order's number when the page knows it (the board's card); the part has only its id. */
  readonly orderNumber: string | null
  readonly draft: GiveDraft | null
  readonly facts: ReadonlyMap<string, RowFacts>
  readonly candidates: readonly Candidate[]
  /** The teams of the board could not be read: "Add a team" says so. */
  readonly boardFailed: boolean
  /** owr-b-44: the order names no site yet and the top bar has "All sites": the person chooses a site first. */
  readonly noSite?: boolean
  readonly query: string
  readonly busy: boolean
  /** The save's failure (a key of `order-teams`). */
  readonly saveProblem: string | null
}

export interface GiveWindowActions {
  readonly onClose: () => void
  readonly onRetry: () => void
  readonly onAdd: (teamId: string) => void
  readonly onRemove: (teamId: string) => void
  readonly onInCharge: (teamId: string) => void
  readonly onMode: (mode: 'TOGETHER' | 'SPLIT') => void
  readonly onShare: (teamId: string, value: number) => void
  readonly onEven: () => void
  readonly onWhy: (text: string) => void
  readonly onQuery: (text: string) => void
  readonly onSave: () => void
  /** owr-s3-15 (D12): "Take every team out" — the order with no team at all, saved at once. */
  readonly onTakeAllOut: () => void
}

/** More teams to add than this: the list gets a search field. */
const SEARCH_FROM = 6

export function GiveTeamsWindow({ model, actions }: { model: GiveWindowModel; actions: GiveWindowActions }): ReactElement {
  const t = useT(ORDER_TEAMS_NS)
  const draft = model.draft
  const held = draft ? giveHeldOf(draft) : null
  const subtitle = draft ? [model.orderNumber, t('give.planned', { count: draft.planned })].filter(Boolean).join(' · ') : (model.orderNumber ?? undefined)
  return (
    <WindowShell
      open={model.open}
      onClose={actions.onClose}
      icon={Users}
      tone="violet"
      title={t('give.title')}
      subtitle={subtitle}
      width={780} // owr-s3-13 (owr-b-18 18.1; prototype teams.js:91 `.tmmodal`, v2.css:1115): the design's 780
      act={draft && model.phase === 'ready' ? { words: t('give.act'), onAct: actions.onSave, held: held ? t(held.key, held.params) : null, busy: model.busy, icon: <Check size={14} aria-hidden /> } : null}
    >
      {model.phase === 'reading' ? (
        <div className="fw-tm-skel" aria-busy="true">
          <Skeleton height={44} />
          <Skeleton height={44} />
        </div>
      ) : model.phase === 'failed' || !draft ? (
        <Banner
          tone="danger"
          title={t(model.problem ?? 'error.read')}
          action={
            <Button size="sm" onClick={actions.onRetry}>
              {t('common.retry')}
            </Button>
          }
        />
      ) : (
        <GiveBody model={model} draft={draft} actions={actions} />
      )}
    </WindowShell>
  )
}

function GiveBody({ model, draft, actions }: { model: GiveWindowModel; draft: GiveDraft; actions: GiveWindowActions }): ReactElement {
  const t = useT(ORDER_TEAMS_NS)
  const many = draft.rows.length > 1
  const split = draft.mode === 'SPLIT' && many
  const splitHeld = splitHeldOf(draft)
  const sum = sumLineOf(draft)
  const note = modeNoteOf(draft)
  const offHeld = takeAllOutHeldOf(draft)
  return (
    <div className="fw-tm-give">
      {model.saveProblem ? <Banner tone="danger" title={t(model.saveProblem)} /> : null}
      <div className="fw-tm-give-head">
        <span className="fw-tm-give-count">{draft.rows.length > 0 ? t('give.count', { count: draft.rows.length }) : t('give.countNone')}</span>
        {many ? (
          <span className="fw-tm-modes" role="group" aria-label={t('give.mode.label')}>
            <Button size="sm" className="fw-fs-pill" aria-pressed={!split} onClick={() => actions.onMode('TOGETHER')} heldReason={draft.printed && split ? t('give.held.sharedAtPrint') : null}>
              <Users size={14} aria-hidden />
              {t('give.mode.TOGETHER')}
            </Button>
            <Button size="sm" className="fw-fs-pill" aria-pressed={split} onClick={() => actions.onMode('SPLIT')} heldReason={split ? null : splitHeld ? t(splitHeld.key, splitHeld.params) : null}>
              <ArrowRightLeft size={14} aria-hidden />
              {t('give.mode.SPLIT')}
            </Button>
          </span>
        ) : null}
      </div>

      {draft.rows.length > 0 ? (
        <ul className="fw-tm-rows">
          {draft.rows.map((row) => {
            const facts = model.facts.get(row.teamId)
            const name = facts?.face.name ?? row.teamId
            const boss = draft.inCharge === row.teamId
            return (
              // owb-ss-lm3e (prototype tm-row): a row whose only act is × keeps it at its right in a narrow window; a row with a
              // stepper or "Put in charge" moves its acts under the team there.
              // owr-s3-15 (D12; teams.js:88 `tm-row ${boss ? 'boss' : ''}`): the team in charge is tinted with ONE team too.
              <li key={row.teamId} className={`fw-tm-row${boss ? ' is-boss' : ''}${row.locked || many || split || (draft.printed && draft.mode === 'SPLIT') ? ' is-wide' : ''}`}>
                <PeoplePicture source={sourceOfPicture(name, facts?.face.picture, 'team')} nameBeside />
                <span className="fw-tm-row-t">
                  <span className="fw-tm-row-name">{name}</span>
                  {facts ? <TeamFactsLine facts={facts} /> : null}
                </span>
                <span className="fw-tm-row-acts">
                  {row.locked ? (
                    <span className="fw-tm-locked">
                      <Tag tone="neutral">{t('give.locked')}</Tag>
                      <span className="fw-tm-share-n">{t('part.share', { count: row.share ?? 0 })}</span>
                    </span>
                  ) : split && !draft.printed ? (
                    <NumberStepper
                      emptied="zero"
                      size="sm"
                      value={row.share ?? 0}
                      min={0}
                      max={draft.planned}
                      onChange={(next) => actions.onShare(row.teamId, next)}
                      decrementLabel={t('give.less', { team: name })}
                      incrementLabel={t('give.more', { team: name })}
                      aria-label={t('give.shareLabel', { team: name })}
                    />
                  ) : draft.printed && draft.mode === 'SPLIT' ? (
                    <Tag tone="info">{t('give.together')}</Tag>
                  ) : null}
                  {many ? (
                    <Button size="sm" className="fw-fs-pill" aria-pressed={boss} title={t('give.inChargeHint')} onClick={() => actions.onInCharge(row.teamId)}>
                      <UserCheck size={14} aria-hidden />
                      {boss ? t('give.inCharge') : t('give.putInCharge')}
                    </Button>
                  ) : null}
                  {row.locked ? null : (
                    <Button size="sm" variant="quiet" className="icon" aria-label={t('give.remove', { team: name })} title={t('give.remove', { team: name })} onClick={() => actions.onRemove(row.teamId)}>
                      <X size={16} aria-hidden />
                    </Button>
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      ) : (
        // owr-s3-16 (teams.js:93, :139): with no row the window says the design's ONE line, whatever the order had — Save refuses there
        // (model giveHeldOf), so it never promises "this order will have no team"
        // owr-s3-17 (teams.js:93 `<div class="note info">${ic('info')}<div class="body">…`): as the design's info note with its icon
        <Note tone="info" icon={<Info aria-hidden />}>
          {t(draft.restricted ? 'give.emptyNamed' : 'give.empty')}
        </Note>
      )}

      {sum ? (
        <div className={`fw-tm-sum is-${sum.state}`} role="status">
          <span className="fw-tm-grow">{t(sum.words.key, sum.words.params)}</span>
          <Button size="sm" className="fw-fs-sbtn" onClick={actions.onEven}>
            {t('give.even')}
          </Button>
        </div>
      ) : null}
      {note ? <p className="fw-tm-note">{t(note.key, note.params)}</p> : null}

      <section className="fw-tm-add" aria-label={t('give.add')}>
        <h3 className="fw-tm-h3">{t('give.add')}</h3>
        {/* owb-ss-lm3c (look match): the prototype lists the teams to add with no search; a long list (more than 6) keeps one. */}
        {model.candidates.length > SEARCH_FROM || model.query.trim() ? (
          <Input size="sm" leadingIcon={<Search size={14} aria-hidden />} value={model.query} onChange={(event) => actions.onQuery(event.target.value)} placeholder={t('give.search')} aria-label={t('give.search')} />
        ) : null}
        {model.noSite ? (
          <p className="fw-tm-quiet">{t('give.noSite')}</p>
        ) : model.boardFailed ? (
          <p className="fw-tm-quiet">{t('give.noBoard')}</p>
        ) : model.candidates.length === 0 ? (
          <p className="fw-tm-quiet">{model.query.trim() ? t('give.noMatch', { query: model.query.trim() }) : t('give.noMore')}</p>
        ) : (
          <ul className="fw-tm-cands">
            {model.candidates.map((candidate) => (
              <li key={candidate.facts.face.id}>
                <button type="button" className="fw-tm-cand" aria-label={t('give.addOne', { team: candidate.facts.face.name })} onClick={() => actions.onAdd(candidate.facts.face.id)}>
                  <PeoplePicture source={sourceOfPicture(candidate.facts.face.name, candidate.facts.face.picture, 'team')} nameBeside />
                  <span className="fw-tm-row-t">
                    <span className="fw-tm-row-name">{candidate.facts.face.name}</span>
                    <TeamFactsLine facts={candidate.facts} />
                  </span>
                  <Plus size={16} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <label className="fw-tm-field">
        <span>{t('give.why')}</span>
        <Input size="sm" fieldClassName="fw-tm-inp" value={draft.why} maxLength={GIVE_WHY_MAX} placeholder={t('give.whyHint')} onChange={(event) => actions.onWhy(event.target.value)} />
      </label>

      {/* owr-s3-15 (D12; teams.js:98 `.qo-tmoff`, q-office.css:56): for an order that has a team — the line and "Take every team out" */}
      {mayTakeAllOut(draft) ? (
        <div className="fw-tm-off">
          <span className="fw-tm-quiet">{t(draft.restricted ? 'give.off.lineNamed' : 'give.off.line')}</span>
          <Button size="sm" className="fw-tm-off-act" disabled={model.busy} heldReason={offHeld ? t(offHeld.key, offHeld.params) : null} onClick={actions.onTakeAllOut}>
            <X size={14} aria-hidden />
            {t('give.off.act')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
