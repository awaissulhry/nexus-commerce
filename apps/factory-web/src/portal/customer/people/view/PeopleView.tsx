'use client'

import { Lock, Users } from 'lucide-react'
import { Banner, Card } from '@nexus/ui/components'
import { Button, Pill } from '@nexus/ui/primitives'
import { FaceTile } from '../../../../lib/chat-panel/profile/view/FaceTile'
import { useT } from '../../../../lib/i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import type { TeamAct } from '../../../shared/account/model'
import { DESIGNERS_NS } from '../../designers/model'
import { DesignerSharesCard, type DesignerSharesCardActions, type DesignerSharesCardModel } from '../../designers/view/DesignerSharesCard'
import type { ColleaguesActions, ColleaguesModel } from '../../../shared/account/view/ColleaguesSection'
import { PeopleDialogs, type PeopleDialog, type PeopleDialogActions } from '../../../shared/account/view/PeopleDialogs'
import { lettersOf, type FactoryPersonRow } from '../model'
import { ChangePersonWindow } from './ChangePersonWindow'
import { FootWaits } from '../../../shell/FootWaits'
import { PeopleTable, type ColleagueLine } from './PeopleTable'
import '../../../shared/account/account.css'
import '../people.css'

/**
 * SCR-188-people — People › Your people (owb-po4.3 → owr-s1-7 step 7.3, R5 P17; design `portalTeam`, prototype portal.js:145-152; look row
 * r34): "People of your company" with its count — the design's table (avatar · Person · Role chip · What this person does · Change) and,
 * on a phone, cards; "Change" opens the person's window (the wide facts and every admin act, each behind the e-mail code as now) —
 * "Factory people for your brand" with its count (cards: avatar · name · role; "The factory gave nobody to your brand yet."; the lock
 * line), and the tinted note "Your people see only your own orders, designs and prices. Nobody of another customer sees them." The frame
 * draws the band (Your people, Invite a person). The shared ColleaguesSection stays as it is (the supplier's profile draws it).
 * N22 (owner round 2026-12-17, session 6; picture n22-people-pc): above the lists, "What designers see" (customer/designers).
 */

export interface PeopleViewModel {
  /** Still loading after about a second: the cards say so. */
  slow: boolean
  /** One of its cards is still read; absent: the colleagues are all there is. */
  reading?: boolean
  colleagues: ColleaguesModel
  /** Why "Invite a person" waits (seats, a preview, not the admin), or null. */
  inviteHeld: string | null
  /** The factory's people for the brand; null: no card (the read is not built yet, or it failed). */
  factory: readonly FactoryPersonRow[] | null
  /** What just happened, in words ("We e-mailed an invitation to …"). */
  receipt: { tone: 'success' | 'warning'; text: string } | null
  dialog: PeopleDialog | null
  /** owr-s1-7: the person whose Change window is open (their id), or null. */
  change?: string | null
  /** N22: what the designers see; absent or null: no card (its read is not offered). */
  designers?: DesignerSharesCardModel | null
}

export interface PeopleActions {
  colleagues?: ColleaguesActions
  dialogs?: PeopleDialogActions
  onHideReceipt?: () => void
  /** owr-s1-7: open / close a person's Change window. */
  onChange?: (row: ColleagueLine) => void
  onCloseChange?: () => void
  /** N22: the switches "Always share". */
  designers?: DesignerSharesCardActions
}

export function PeopleView({ model, actions }: { model: PeopleViewModel; actions?: PeopleActions }) {
  return (
    <WithMessages namespaces={['portal', 'portal-account', 'lists', DESIGNERS_NS]}>
      <PeopleBody model={model} actions={actions} />
    </WithMessages>
  )
}

/** An act of the Change window: the window closes, today's pop-up for that act opens (the same handlers as the old row ⋯). */
function runAct(act: TeamAct, row: ColleagueLine, colleagues: ColleaguesActions | undefined): void {
  if (act === 'role') colleagues?.onChangeRole?.(row)
  else if (act === 'resend') colleagues?.onResend?.(row)
  else if (act === 'revoke') colleagues?.onRevoke?.(row)
  else if (act === 'pause') colleagues?.onPause?.([row])
  else if (act === 'giveBack') colleagues?.onGiveBack?.([row])
  else if (act === 'addToProject') colleagues?.onAddToProject?.([row])
  else colleagues?.onDeactivate?.([row])
}

function PeopleBody({ model, actions }: { model: PeopleViewModel; actions?: PeopleActions | undefined }) {
  const t = useT('portal-account')
  const changing = model.change ? (model.colleagues.rows.find((row) => row.id === model.change) ?? null) : null
  return (
    <div className="fw-pacc fw-ppeople">
      {(model.reading ?? model.colleagues.state === 'loading') ? <FootWaits /> : null}
      {model.receipt ? (
        <div role="status">
          <Banner
            tone={model.receipt.tone}
            action={
              <Button size="sm" variant="quiet" onClick={() => actions?.onHideReceipt?.()}>
                {t('receipt.hide')}
              </Button>
            }
          >
            {model.receipt.text}
          </Banner>
        </div>
      ) : null}
      {model.designers ? <DesignerSharesCard model={model.designers} {...(actions?.designers ? { actions: actions.designers } : {})} /> : null}
      <PeopleTable
        model={{ colleagues: model.colleagues, slow: model.slow, inviteHeld: model.inviteHeld }}
        actions={{
          ...(actions?.onChange ? { onChange: actions.onChange } : {}),
          ...(actions?.colleagues?.onInvite ? { onInvite: actions.colleagues.onInvite } : {}),
          ...(actions?.colleagues?.onRetry ? { onRetry: actions.colleagues.onRetry } : {}),
        }}
      />
      {model.factory ? (
        <section id="factory-people" className="fw-pacc-section" aria-labelledby="factory-people-title">
          <Card
            header={
              <span className="fw-ppeople-head">
                <span id="factory-people-title">{t('people.factory.title')}</span>
                <Pill tone="neutral">{model.factory.length}</Pill>
              </span>
            }
            headingLevel={2}
          >
            {model.factory.length > 0 ? (
              <ul className="fw-ppeople-folk">
                {model.factory.map((person) => (
                  <li key={person.id} className="fw-ppeople-card is-bordered">
                    <FaceTile face={{ userId: person.id, hidden: false, letters: person.picture.letters || lettersOf(person.name) }} px={44} />
                    <span className="fw-ppeople-text">
                      <span className="fw-ppeople-name is-plain">{person.name}</span>
                      <span className="fw-pacc-muted">{person.role}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="fw-ppeople-none">
                <Users size={22} aria-hidden />
                <span>{t('people.factory.none')}</span>
              </div>
            )}
            <p className="fw-ppeople-lock">
              <Lock size={13} aria-hidden /> <span>{t('people.factory.lock')}</span>
            </p>
          </Card>
        </section>
      ) : null}
      <p className="fw-ppeople-wall" role="note">
        <Lock size={18} aria-hidden />
        <span>{t('people.wall')}</span>
      </p>
      <ChangePersonWindow
        model={{ row: changing, colleagues: model.colleagues }}
        actions={{
          onClose: () => actions?.onCloseChange?.(),
          onAct: (act, row) => {
            actions?.onCloseChange?.()
            runAct(act, row, actions?.colleagues)
          },
        }}
      />
      <PeopleDialogs dialog={model.dialog} actions={actions?.dialogs} />
    </div>
  )
}
