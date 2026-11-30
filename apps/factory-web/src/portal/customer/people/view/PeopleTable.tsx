'use client'

import { AlertCircle, UserPlus, Users } from 'lucide-react'
import { Card, EmptyState } from '@nexus/ui/components'
import { Button, Pill, Skeleton } from '@nexus/ui/primitives'
import { FaceTile } from '../../../../lib/chat-panel/profile/view/FaceTile'
import { useT } from '../../../../lib/i18n/provider'
import { STATUS_TONE } from '../../../shared/account/model'
import type { ColleaguesModel } from '../../../shared/account/view/ColleaguesSection'
import { lettersOf, roleToneOf, roleWordsOf, whatOf } from '../model'
import '../people.css'

/**
 * owr-s1-7 step 7.3 (R5 P17; design `portalTeam`, prototype portal.js:145-148; look row r34) — "People of your company" as the design draws
 * it: the card's head with its count; a table — the letters avatar 40 (the person's ONE colour, as in the chat) · Person · Role (a chip in
 * its group tone, "Buyer · Admin" for an admin on another role) · What this person does · "Change" (the admin's: every act and the wide
 * facts are in the Change window, nothing lost) — and, on a phone, one card per person (avatar 44 · name · "role · what"). A person not
 * active says so beside the name (Invited, Paused, Deactivated). Loading, the list failed (with Try again) and "Only you so far" as today.
 */

export type ColleagueLine = ColleaguesModel['rows'][number]

export interface PeopleTableModel {
  readonly colleagues: ColleaguesModel
  readonly slow: boolean
  readonly inviteHeld: string | null
}

export interface PeopleTableActions {
  readonly onChange?: (row: ColleagueLine) => void
  readonly onInvite?: () => void
  readonly onRetry?: () => void
}

export function PeopleTable({ model, actions = {} }: { readonly model: PeopleTableModel; readonly actions?: PeopleTableActions }) {
  const t = useT('portal-account')
  const roles = useT('portal')
  const { colleagues } = model
  const manage = colleagues.canManage && !colleagues.readOnly
  const roleOf = (row: ColleagueLine) => roleWordsOf(row, (key) => roles(`role.${key}`), t('users.admin'))
  const whatWords = (row: ColleagueLine) => {
    const what = whatOf(row)
    if (!what) return '—'
    return what.admin ? t('people.whatAdmin', { what: t(what.key) }) : t(what.key)
  }
  const ready = colleagues.state === 'ready'
  const onlyYou = ready && colleagues.rows.length === 1 && colleagues.rows[0]?.you === true
  const seats = colleagues.seats ? (colleagues.seats.max === null ? t('users.seatsOpen', { count: colleagues.seats.taken }) : t('users.seats', { taken: colleagues.seats.taken, max: colleagues.seats.max })) : null
  const description = !manage && colleagues.admins.length > 0 ? t('users.yourAdmin', { names: colleagues.admins.join(', ') }) : undefined
  const nameCell = (row: ColleagueLine) => (
    <span className="fw-ppeople-who">
      <span className="fw-ppeople-name">{row.name}</span>
      {row.you ? <Pill tone="info">{t('users.you')}</Pill> : null}
      {row.status !== 'ACTIVE' ? <Pill tone={STATUS_TONE[row.status]}>{t(`users.status.${row.status}`)}</Pill> : null}
    </span>
  )
  const face = (row: ColleagueLine, px: 40 | 44) => <FaceTile face={{ userId: row.id, hidden: false, letters: lettersOf(row.name) }} px={px} />

  return (
    <section id="people-ours" className="fw-pacc-section" aria-labelledby="people-ours-title">
      <Card
        header={
          <span className="fw-ppeople-head">
            <span id="people-ours-title">{t('people.ours')}</span>
            {ready ? <Pill tone="neutral">{colleagues.rows.length}</Pill> : null}
          </span>
        }
        headingLevel={2}
        description={description}
      >
        {colleagues.state === 'loading' ? (
          <div className="fw-pacc-loading" role="status" aria-label={t('state.loading')}>
            {[0, 1, 2].map((line) => (
              <Skeleton key={line} height={36} />
            ))}
            {model.slow ? <span className="fw-pacc-muted">{t('state.slow')}</span> : null}
          </div>
        ) : colleagues.state === 'error' ? (
          <div className="fw-pacc-failed" role="alert">
            <AlertCircle size={18} aria-hidden />
            <span>{t('users.failed')}</span>
            {actions.onRetry ? (
              <Button size="sm" onClick={actions.onRetry}>
                {t('state.retry')}
              </Button>
            ) : null}
          </div>
        ) : onlyYou ? (
          <EmptyState
            icon={<Users size={22} aria-hidden />}
            title={t('users.onlyYou')}
            description={manage ? t('users.onlyYouHint') : undefined}
            action={
              manage ? (
                <Button size="sm" variant="primary" heldReason={model.inviteHeld} onClick={() => actions.onInvite?.()}>
                  <UserPlus size={14} aria-hidden /> {t('people.invite')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <table className="fw-ppeople-table">
              <thead>
                <tr>
                  <th scope="col">
                    <span className="fw-ppeople-sr">{t('people.col.face')}</span>
                  </th>
                  <th scope="col">{t('people.col.person')}</th>
                  <th scope="col">{t('people.col.role')}</th>
                  <th scope="col">{t('people.col.what')}</th>
                  <th scope="col">
                    <span className="fw-ppeople-sr">{t('people.col.change')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {colleagues.rows.map((row) => (
                  <tr key={row.id}>
                    <td className="fw-ppeople-pc">{face(row, 40)}</td>
                    <td>{nameCell(row)}</td>
                    <td>
                      <span className={`fw-ppeople-role fw-ppeople-t-${roleToneOf(row.roleKey)}`}>{roleOf(row)}</span>
                    </td>
                    <td className="fw-ppeople-what">{whatWords(row)}</td>
                    <td className="fw-ppeople-act">
                      {manage ? (
                        <Button size="sm" variant="link" onClick={() => actions.onChange?.(row)} aria-label={t('people.changeOf', { name: row.name })}>
                          {t('people.change')}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="fw-ppeople-cards">
              {colleagues.rows.map((row) => (
                <li key={row.id} className="fw-ppeople-card">
                  {face(row, 44)}
                  <span className="fw-ppeople-text">
                    {nameCell(row)}
                    <span className="fw-pacc-muted">
                      {roleOf(row)} · {whatWords(row)}
                    </span>
                  </span>
                  {manage ? (
                    <Button size="sm" variant="link" onClick={() => actions.onChange?.(row)} aria-label={t('people.changeOf', { name: row.name })}>
                      {t('people.change')}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
            {seats ? <p className="fw-pacc-muted fw-ppeople-seats">{seats}</p> : null}
          </>
        )}
      </Card>
    </section>
  )
}
