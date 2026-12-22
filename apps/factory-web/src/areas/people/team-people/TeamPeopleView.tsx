'use client'

import { Star, Users } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, Select, Skeleton } from '@nexus/ui/primitives'
import { Modal } from '../../../lib/i18n/ds-parts'
import { useT } from '../../../lib/i18n/provider'
import { heldOf, NS, shownChoices, toggled, type TeamPeopleChange, type TeamPeopleModel } from './model'
import './team-people.css'

/** The window "New team" / "Who comes into this team?": the people who exist, by name, several at once. View only. */
export function TeamPeopleView({ model, onChange, onSend, onClose, onNew }: { readonly model: TeamPeopleModel; readonly onChange: (change: TeamPeopleChange) => void; readonly onSend: () => void; readonly onClose: () => void; readonly onNew: (() => void) | null }) {
  const t = useT(NS)
  const held = heldOf(model)
  const { team, choices } = model
  const count = model.chosen.length
  const shown = choices ? shownChoices(choices, model.query) : []
  const press = () => (held ? undefined : onSend())
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      icon={Users}
      title={team ? t('bring.title', { team: team.name }) : t('new.title')}
      subtitle={t(team ? 'bring.sub' : 'new.sub')}
      footer={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button variant="primary" heldReason={held ? t(held) : null} onClick={press}>
            {team ? t('bring.go', { count }) : count > 0 ? t('new.go', { count }) : t('new.goEmpty')}
          </Button>
        </>
      }
    >
      <form
        className="fw-teampeople"
        onSubmit={(event) => {
          event.preventDefault()
          press()
        }}
      >
        {model.problem ? <Banner tone="danger" title={t(model.problem.key)}>{model.problem.words}</Banner> : null}
        {team ? null : (
          <div className="fw-teampeople-two">
            <Field label={t('new.name')} required>
              <Input value={model.name} maxLength={80} data-autofocus onChange={(event) => onChange({ name: event.target.value })} />
            </Field>
            {model.sites.length > 1 ? (
              <Field label={t('new.site')} required>
                <Select value={model.siteId} onChange={(event) => onChange({ siteId: event.target.value, chosen: [], leader: null })}>
                  <option value="">{t('new.pickSite')}</option>
                  {model.sites.map((site) => (
                    <option key={site.id} value={site.id}>
                      {site.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
          </div>
        )}
        {model.siteId === '' ? null : choices === null ? (
          <Skeleton height={160} />
        ) : choices.length === 0 ? (
          <p className="fw-teampeople-hint">{t('nobody')}</p>
        ) : (
          <fieldset className="fw-teampeople-people">
            <legend>{t('who')}</legend>
            {choices.length > 8 ? <Input type="search" value={model.query} placeholder={t('search')} aria-label={t('search')} onChange={(event) => onChange({ query: event.target.value })} /> : null}
            <ul className="fw-teampeople-list">
              {shown.map((choice) => {
                const on = model.chosen.includes(choice.key)
                const leads = model.leader === choice.key
                return (
                  <li key={choice.key} className="fw-teampeople-row" data-on={on}>
                    <Checkbox checked={on} disabled={choice.held !== null} onChange={() => onChange(toggled(model, choice.key))} label={choice.name} />
                    <span className="fw-teampeople-hint">{choice.held ? t(`why.${choice.held}`) : choice.now ? t(choice.now.leads ? 'nowLeads' : 'now', { team: choice.now.name }) : t('noTeam')}</span>
                    {on ? (
                      <Button size="sm" variant={leads ? 'primary' : 'secondary'} aria-pressed={leads} onClick={() => onChange({ leader: leads ? null : choice.key })}>
                        <Star size={14} aria-hidden /> {t(leads ? 'leads' : 'makeLead')}
                      </Button>
                    ) : null}
                  </li>
                )
              })}
            </ul>
            {shown.length === 0 ? <p className="fw-teampeople-hint">{t('noMatch', { text: model.query.trim() })}</p> : null}
          </fieldset>
        )}
        {onNew ? (
          <p className="fw-teampeople-hint">
            {t('notThere')}{' '}
            <Button size="sm" variant="link" onClick={onNew}>
              {t('addNew')}
            </Button>
          </p>
        ) : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
