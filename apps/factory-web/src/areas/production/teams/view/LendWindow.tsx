'use client'

import type { ReactElement } from 'react'
import { Calendar, Info, Undo2 } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives'
import { DateField } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { sourceOfPicture } from '../../../../lib/people-picture/schema'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { BoardTeam } from '../api'
import { BOARD_NS, LEND_REASON_MAX, LEND_UNTIL, type LendDraft, type LendUntil, type Words } from '../model'
import '../teams.css'

/**
 * owb-ss7 (7.2; design § 5za "a person helps another team: a loan with an end", § 5zd "Lend a person: until ANY day you choose, at most
 * 31 days, with a reason; Today · 3 days · a week stay one-press choices") — "Lend {name}" on the window shell. The home team stays. A
 * team with no line says "This team has no line: a loan needs a line for now" (L9). Draws one model; fetches nothing.
 * owb-ss-lm3c (look match; prototype lendModal): the person and the home team on top, the sentence, then the last day and Why side by
 * side, then "To which team": one row a team with its baskets in work and four one-press choices (Until that day · Today · 3 days ·
 * A week). A press lends; what waits (a team without a line) is said above. Foot: Close.
 * owr-s3-15 (D13; teams.js:106-107): "Why (not needed)" — a press lends with no reason too (the server keeps "No reason given",
 * owr-s3-4); the two fields are the design's 40 high.
 */

export interface LendWindowModel {
  readonly open: boolean
  readonly draft: LendDraft | null
  /** The home team's name; null for a shared worker (no home team). */
  readonly homeName: string | null
  /** The teams or the loan that runs could not be read. */
  readonly unread?: boolean
  /** They are being read. */
  readonly reading?: boolean
  /** owr-s3-fin2 (teams.js:105): the loan that runs (or is planned) — to which team, until which day; null: none. Absent: none. */
  readonly running?: { readonly to: string; readonly until: string } | null
  /** The teams a person may be lent to, each with its baskets in work (null: a small team, no figure). */
  readonly teams: readonly (BoardTeam & { readonly inWork?: number | null })[]
  /** Today and the last day a loan may reach (YYYY-MM-DD, the site's zone). */
  readonly today: string
  readonly maxDay: string
  /** Why the last press did not lend (said above the rows). */
  readonly held: Words | null
  readonly busy: boolean
  /** The loan's refusal or failure (a key of `teams-board`). */
  readonly problem: string | null
}

export interface LendWindowActions {
  readonly onClose: () => void
  readonly onPick: (day: string) => void
  readonly onReason: (text: string) => void
  /** One press: lend to this team until this choice. */
  readonly onPress: (teamId: string, until: LendUntil) => void
  /** owr-s3-fin2 (teams.js:109): "Back to the home team now". */
  readonly onBack?: () => void
  readonly onRetry?: () => void
}

/** The prototype's order: "Until that day" first, then the three short ones. */
const CHOICES: readonly LendUntil[] = ['DAY', ...LEND_UNTIL.filter((until) => until !== 'DAY')]

export function LendWindow({ model, actions }: { model: LendWindowModel; actions: LendWindowActions }): ReactElement | null {
  const t = useT(BOARD_NS)
  const draft = model.draft
  if (!draft) return null
  // owr-s3-fin2 (audit row 18; teams.js:109): "Back to the home team now" before Close, while a loan runs
  const backNow = model.running ? (
    <Button size="sm" disabled={model.busy} onClick={() => actions.onBack?.()}>
      <Undo2 size={14} aria-hidden />
      {t('lend.back')}
    </Button>
  ) : null
  return (
    <WindowShell open={model.open} onClose={actions.onClose} icon={Info} tone="slate" title={t('lend.title', { name: draft.name })} width={860} closeHeld={model.busy ? t('lend.busy') : null} before={backNow}>
      <div className="fw-tm-lend">
        {model.problem ? <Banner tone="danger" title={t(model.problem)} /> : null}
        {model.held ? <Banner tone="warning" title={t(model.held.key, model.held.params)} /> : null}
        <div className="fw-tm-lend-who">
          <PeoplePicture source={{ name: draft.name, who: 'person' }} size="lg" nameBeside />
          <span className="fw-tm-col-t">
            <b>{draft.name}</b>
            <span className="fw-tm-col-sub">
              {model.homeName ? t('lend.home', { team: model.homeName }) : draft.homeTeamId ? null : t('lend.homeNone')}
              {/* owr-s3-fin2 (audit row 18; teams.js:105): " · on loan to X until D" */}
              {model.running ? t('lend.onLoanTo', { team: model.running.to, date: model.running.until }) : null}
            </span>
          </span>
        </div>
        <p className="fw-tm-note">{t('lend.body')}</p>
        <div className="fw-tm-lend-grid">
          <label className="fw-tm-field">
            <span>{t('lend.pick')}</span>
            <DateField className="fw-tm-date" value={draft.picked || model.today} min={model.today} max={model.maxDay} onChange={actions.onPick} ariaLabel={t('lend.pick')} />
          </label>
          <label className="fw-tm-field">
            <span>{t('lend.reason')}</span>
            <Input size="sm" fieldClassName="fw-tm-inp" value={draft.reason} maxLength={LEND_REASON_MAX} placeholder={t('lend.reasonHint')} onChange={(event) => actions.onReason(event.target.value)} />
          </label>
        </div>
        <h3 className="fw-tm-h3">{t('lend.to')}</h3>
        {model.unread ? (
          <Banner
            tone="warning"
            title={t('lend.unread')}
            action={
              <Button size="sm" onClick={() => actions.onRetry?.()}>
                {t('lend.again')}
              </Button>
            }
          />
        ) : model.reading ? (
          <p className="fw-tm-quiet" role="status">
            {t('lend.reading')}
          </p>
        ) : model.teams.length === 0 ? (
          <p className="fw-tm-quiet">{t('lend.noOther')}</p>
        ) : (
          <ul className="fw-tm-lend-teams">
            {model.teams.map((team) => (
              <li key={team.id} className="fw-tm-lend-row">
                <PeoplePicture source={sourceOfPicture(team.name, team.picture, 'team')} size="sm" nameBeside />
                <span className="fw-tm-lend-t">
                  <b>{team.name}</b>
                  {team.inWork !== undefined && team.inWork !== null ? <small> · {t('lend.inWork', { count: team.inWork })}</small> : null}
                </span>
                <span className="fw-tm-lend-acts">
                  {CHOICES.map((until) => (
                    <Button key={until} size="sm" disabled={model.busy} onClick={() => actions.onPress(team.id, until)}>
                      {until === 'DAY' ? <Calendar size={14} aria-hidden /> : null}
                      {t(`lend.untilChoice.${until}`)}
                    </Button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </WindowShell>
  )
}
