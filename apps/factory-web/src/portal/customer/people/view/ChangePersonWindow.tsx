'use client'

import { KeyValue } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { FaceTile } from '../../../../lib/chat-panel/profile/view/FaceTile'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { STATUS_TONE, TEAM_ACTS, teamActHeld, type TeamAct, type TeamFacts } from '../../../shared/account/model'
import type { ColleaguesModel } from '../../../shared/account/view/ColleaguesSection'
import { lettersOf, roleToneOf, roleWordsOf, whatOf } from '../model'
import type { ColleagueLine } from './PeopleTable'
import '../people.css'

/**
 * owr-s1-7 step 7.3 — "Change" opens this centred window for one person: what the old wide table showed (the e-mail, sees prices, the
 * last sign-in, the status with an invitation's end, the reader's projects the person is in) and every act of the old row ⋯, in its order
 * (Change role · Send the invitation again · Withdraw the invitation · Pause · Give access back · Add to a project · Deactivate), each held
 * with why — never hidden. An act closes the window and opens today's pop-up for it (PeopleDialogs: each behind the e-mail code as now).
 */

export interface ChangePersonModel {
  /** The person whose window is open; null: closed. */
  readonly row: ColleagueLine | null
  readonly colleagues: ColleaguesModel
}

export interface ChangePersonActions {
  readonly onClose?: () => void
  readonly onAct?: (act: TeamAct, row: ColleagueLine) => void
}

export function ChangePersonWindow({ model, actions = {} }: { readonly model: ChangePersonModel; readonly actions?: ChangePersonActions }) {
  const t = useT('portal-account')
  const { row } = model
  if (!row) return null
  return (
    <Modal
      open
      onClose={() => actions.onClose?.()}
      title={row.name}
      size="md"
      footer={
        <>
          <span className="grow" />
          <Button onClick={() => actions.onClose?.()}>{t('people.close')}</Button>
        </>
      }
    >
      <ChangePersonBody row={row} colleagues={model.colleagues} {...(actions.onAct ? { onAct: actions.onAct } : {})} />
    </Modal>
  )
}

/** The window's content (its own part: the DS window draws nothing on the server, so the tests render this). */
export function ChangePersonBody({ row, colleagues, onAct }: { readonly row: ColleagueLine; readonly colleagues: ColleaguesModel; readonly onAct?: (act: TeamAct, row: ColleagueLine) => void }) {
  const t = useT('portal-account')
  const roles = useT('portal')
  const facts: TeamFacts = { customer: colleagues.customer ?? false, seatsFull: colleagues.seatsFull ?? false, projects: colleagues.projectCount ?? 0, readOnly: colleagues.readOnly }
  const label: Readonly<Record<TeamAct, string>> = {
    role: t('users.changeRole'),
    resend: t('team.act.resend'),
    revoke: t('team.act.revoke'),
    pause: t('team.act.pause'),
    giveBack: t('team.act.giveBack'),
    addToProject: t('team.act.addToProject'),
    deactivate: t('users.deactivate'),
  }
  const what = whatOf(row)
  const projects = colleagues.projects ?? null
  const items = [
    ...(row.email ? [{ label: t('users.col.email'), value: row.email }] : []),
    { label: t('users.col.prices'), value: t(row.seesPrices ? 'users.prices.yes' : 'users.prices.no') },
    { label: t('users.col.lastSignIn'), value: row.lastSignIn ?? t('users.never') },
    {
      label: t('users.col.status'),
      value: <Pill tone={STATUS_TONE[row.status]}>{t(`users.status.${row.status}`)}</Pill>,
      ...(row.status === 'INVITED' && row.invitationEnds ? { hint: t('users.invitationEnds', { date: row.invitationEnds }) } : {}),
    },
    ...(projects ? [{ label: t('team.col.projects'), value: (projects[row.id] ?? []).join(', ') || '—' }] : []),
  ]
  return (
    <div className="fw-ppeople-change">
      <div className="fw-ppeople-change-head">
        <FaceTile face={{ userId: row.id, hidden: false, letters: lettersOf(row.name), you: row.you === true }} px={44} />
        <span className="fw-ppeople-text">
          <span className={`fw-ppeople-role fw-ppeople-t-${roleToneOf(row.roleKey)}`}>{roleWordsOf(row, (key) => roles(`role.${key}`), t('users.admin'), roles('access.noRole'))}</span>
          {what ? <span className="fw-pacc-muted">{what.admin ? t('people.whatAdmin', { what: t(what.key) }) : t(what.key)}</span> : null}
        </span>
      </div>
      <KeyValue items={items} labelCase="sentence" dense />
      <h3 className="fw-ppeople-acts-h">{t('people.acts')}</h3>
      <div className="fw-ppeople-acts">
        {TEAM_ACTS.map((act) => {
          const held = teamActHeld(act, row, facts)
          const words = held ? (held === 'team.seatsFull' ? t(held, { max: colleagues.seats?.max ?? 0 }) : t(held)) : null
          return (
            <Button key={act} size="sm" variant={act === 'deactivate' ? 'danger-outline' : 'secondary'} heldReason={words} onClick={() => onAct?.(act, row)}>
              {label[act]}
            </Button>
          )
        })}
      </div>
    </div>
  )
}
