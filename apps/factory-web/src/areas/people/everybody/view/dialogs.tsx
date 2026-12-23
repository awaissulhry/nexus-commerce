'use client'

import type { ReactNode } from 'react'
import { AlertTriangle, Briefcase, Factory, Info, Printer } from 'lucide-react'
import { nameKey } from '@nexus/factory-domain/people/everybody/rules'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Checkbox, Input, Select, Spinner } from '@nexus/ui/primitives'
import { SelectableCard } from '@nexus/ui/components/SelectableCard/index'
import { DateField, Modal, Textarea } from '../../../../lib/i18n/ds-parts'
import { formatDate, formatTime } from '../../../../lib/i18n/format'
import { useDsLabels } from '../../../../lib/i18n/ds-labels'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useRoleWords } from '../../../admin/shared/view/parts'
import { CopyLink } from '../../../admin/users/view/CopyLink'
import { LANGUAGES, languageText } from '../../_shared/parts'
import { badgeless, nameIn, NS, readNames, staysAdded, type AddDraft } from '../model'
import type { Dialog, EverybodyModel, OnAction } from './model'

/** The windows of People › Everybody: each asks only what the app cannot know, says what happens, and has one button. */
export function Dialogs({ model, onAction }: { readonly model: EverybodyModel; readonly onAction: OnAction }) {
  const { dialog } = model
  if (!dialog) return null
  switch (dialog.kind) {
    case 'add':
      return <AddWindow dialog={dialog} model={model} onAction={onAction} />
    case 'badges':
      return <BadgesWindow dialog={dialog} model={model} onAction={onAction} />
    case 'leaves':
      return <LeavesWindow dialog={dialog} model={model} onAction={onAction} />
    default:
      return <SmallWindow dialog={dialog} model={model} onAction={onAction} />
  }
}

type Of<K extends Dialog['kind']> = { readonly dialog: Extract<Dialog, { kind: K }>; readonly model: EverybodyModel; readonly onAction: OnAction }

/** The frame every window here has: Cancel, the one button, what the server refused, and a sentence at the foot. */
function Window({ title, sub, act, icon, held = null, foot, size = 'sm', model, onAction, children }: { readonly title: string; readonly sub?: string | undefined; readonly act: string; readonly icon?: ReactNode; readonly held?: string | null; readonly foot?: ReactNode; readonly size?: 'sm' | 'md'; readonly model: EverybodyModel; readonly onAction: OnAction; readonly children?: ReactNode }) {
  const t = useT(NS)
  const close = () => (model.busy ? undefined : onAction({ type: 'dialog', dialog: null }))
  return (
    <Modal
      open
      onClose={close}
      size={size}
      sheet
      title={title}
      footer={
        <>
          {foot ? <span className="fw-ev-foot">{foot}</span> : null}
          <Button onClick={close}>{t('cancel')}</Button>
          <Button variant="primary" heldReason={model.busy ? t('busy') : held} onClick={() => onAction({ type: 'send' })}>
            {model.busy ? <Spinner size={14} /> : icon} {act}
          </Button>
        </>
      }
    >
      <div className="fw-ev-form">
        {sub ? <p className="fw-ev-hint">{sub}</p> : null}
        {model.dialogProblem ? <Banner tone="danger" title={t(model.dialogProblem)} /> : null}
        {children}
      </div>
    </Modal>
  )
}

const Note = ({ children }: { readonly children: ReactNode }) => (
  <p className="fw-ev-note">
    <Info size={16} aria-hidden /> <span>{children}</span>
  </p>
)

function LanguageSelect({ value, among, onChange, label }: { readonly value: string; readonly among: readonly string[]; readonly onChange: (locale: string) => void; readonly label: string }) {
  const words = useT('people')
  return (
    <Field label={label}>
      <Select value={value} onChange={(event) => onChange(event.target.value)}>
        {[...new Set([...among, value])].map((code) => (
          <option key={code} value={code}>
            {languageText(words, code)}
          </option>
        ))}
      </Select>
    </Field>
  )
}

function useFloorRole() {
  const t = useT(NS)
  return (role: { readonly key: string; readonly name: string }): string => {
    const word = t(`floorRole.${role.key}`)
    return word.startsWith('floorRole.') ? role.name : word
  }
}

// ---- "Add people…" --------------------------------------------------------------------------------------------------------------------

function AddWindow({ dialog, model, onAction }: Of<'add'>) {
  const t = useT(NS)
  const ds = useDsLabels()
  const locale = useLocale()
  const floorRole = useFloorRole()
  const officeRole = useRoleWords()
  const { draft, read } = dialog
  const options = model.options
  const site = options?.sites.find((one) => one.id === draft.siteId) ?? null
  const mayAdd = model.all?.mayAdd
  const people = model.all?.people ?? []
  const change = (patch: Partial<AddDraft>) => {
    const next = { ...draft, ...patch }
    const at = options?.sites.find((one) => one.id === next.siteId)
    onAction({ type: 'dialog', dialog: { kind: 'add', draft: next, read: patch.names === undefined && patch.siteId === undefined ? read : readNames(next.names, people, at?.records ?? false) } })
  }
  const floor = draft.place === 'floor'
  const count = read.good.length
  const held = floor
    ? read.bad.length > 0
      ? t('add.heldBad')
      : count === 0
        ? t(read.before.length > 0 ? 'add.heldBefore' : 'add.heldNames')
        : !site
          ? t('add.heldSite')
          : null
    : draft.officeName.trim() === '' || !draft.email.includes('@')
      ? t('add.heldMail')
      : null
  const prints = site?.floor === true
  return (
    <Window
      model={model}
      onAction={onAction}
      size="md"
      title={t('add.title')}
      sub={floor ? t(prints ? 'add.subFloor' : 'add.subRecord') : t('add.subOffice')}
      icon={floor && prints ? <Printer size={14} aria-hidden /> : undefined}
      act={floor ? t(prints ? 'add.goPrint' : 'add.go', { count }) : t('add.goMail')}
      held={held}
      foot={floor && site?.records ? t('add.later') : undefined}
    >
      {(options?.sites.length ?? 0) > 0 && mayAdd?.office ? (
        <div className="fw-ev-places" role="radiogroup" aria-label={t('add.where')}>
          <SelectableCard labels={ds.selectableCard} role="radio" selected={floor} onSelect={() => change({ place: 'floor' })} title={<><Factory size={16} aria-hidden /> {t('add.floor')}</>}>
            {t('add.floorSub')}
          </SelectableCard>
          <SelectableCard labels={ds.selectableCard} role="radio" selected={!floor} onSelect={() => change({ place: 'office' })} title={<><Briefcase size={16} aria-hidden /> {t('add.office')}</>}>
            {t('add.officeSub')}
          </SelectableCard>
        </div>
      ) : null}
      {floor ? (
        <>
          <Field label={t('add.names')} error={read.bad.length > 0 ? read.bad.map((one) => t(`add.bad.${one.problem}`, { name: one.name })).join(' ') : undefined}>
            <Textarea rows={5} autoFocus value={draft.names} onChange={(event) => change({ names: event.target.value })} />
          </Field>
          <div className="fw-ev-fields">
            {(options?.sites.length ?? 0) > 1 ? (
              <Field label={t('add.site')}>
                <Select value={draft.siteId} onChange={(event) => change({ siteId: event.target.value, teamId: '', locale: options?.sites.find((one) => one.id === event.target.value)?.languages[0] ?? draft.locale })}>
                  {options!.sites.map((one) => (
                    <option key={one.id} value={one.id}>
                      {one.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {site?.records && (options?.departments.length ?? 0) > 0 ? (
              <Field label={t('add.department')}>
                <Select value={draft.departmentId} onChange={(event) => change({ departmentId: event.target.value })}>
                  <option value="">{t('add.laterChoice')}</option>
                  {options!.departments.map((one) => (
                    <option key={one.id} value={one.id}>
                      {nameIn(one, locale)}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {(site?.teams.length ?? 0) > 0 ? (
              <Field label={t('add.team')}>
                <Select value={draft.teamId} onChange={(event) => change({ teamId: event.target.value })}>
                  <option value="">{t('add.laterChoice')}</option>
                  {site!.teams.map((one) => (
                    <option key={one.id} value={one.id}>
                      {one.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {prints ? (
              <Field label={t('add.theyAre')}>
                <Select value={draft.floorRoleId} onChange={(event) => change({ floorRoleId: event.target.value })}>
                  {options!.floorRoles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {floorRole(role)}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <LanguageSelect label={t('add.language')} value={draft.locale} among={site?.languages ?? []} onChange={(next) => change({ locale: next })} />
          </div>
          {read.before.map(({ name, person }) => (
            <div key={person.key} className="fw-ev-known">
              <AlertTriangle size={18} aria-hidden />
              <span className="fw-ev-two">
                <strong>{t('add.before', { name })}</strong>
                <span className="fw-ev-hint">{person.leftOn ? t('last.left', { day: formatDate(`${person.leftOn}T12:00:00Z`, { locale, timeZone: model.timeZone }) }) : ''}</span>
              </span>
              <Button size="sm" onClick={() => onAction({ type: 'ask', ask: 'comeBack', person })}>
                {t('act.CAME_BACK')}
              </Button>
            </div>
          ))}
          {read.here.map(({ name, person }) => (
            <p key={person.key} className="fw-ev-hint">
              {t('add.here', { name })}
            </p>
          ))}
          {!prints && site ? <Note>{t('add.noBadges')}</Note> : null}
          {prints && !site?.records ? <Note>{t('add.noRecords')}</Note> : null}
        </>
      ) : (
        <div className="fw-ev-fields">
          <Field label={t('add.name')}>
            <Input autoFocus value={draft.officeName} onChange={(event) => change({ officeName: event.target.value })} />
          </Field>
          <Field label={t('add.mail')}>
            <Input type="email" value={draft.email} onChange={(event) => change({ email: event.target.value })} />
          </Field>
          <RoleSelect value={draft.roleId} model={model} nameOf={officeRole.name} onChange={(roleId) => change({ roleId })} />
        </div>
      )}
    </Window>
  )
}

function RoleSelect({ value, model, nameOf, onChange }: { readonly value: string; readonly model: EverybodyModel; readonly nameOf: (role: { key: string; name: string }) => string; readonly onChange: (roleId: string) => void }) {
  const t = useT(NS)
  return (
    <Field label={t('add.role')} hint={value === '' ? t('add.roleNone') : t('add.roleAll')}>
      <Select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{t('add.laterChoice')}</option>
        {(model.officeRoles ?? []).map((role) => (
          <option key={role.id} value={role.id}>
            {nameOf(role)}
          </option>
        ))}
      </Select>
    </Field>
  )
}

// ---- badges for several ----------------------------------------------------------------------------------------------------------------

function BadgesWindow({ dialog, model, onAction }: Of<'badges'>) {
  const t = useT(NS)
  const all = (model.all?.people ?? []).filter((person) => person.may.badge)
  const without = badgeless(all)
  const others = all.filter((person) => !without.includes(person))
  const toggle = (id: string) => onAction({ type: 'dialog', dialog: { kind: 'badges', chosen: dialog.chosen.includes(id) ? dialog.chosen.filter((one) => one !== id) : [...dialog.chosen, id] } })
  const stops = others.filter((person) => dialog.chosen.includes(person.floor!.workerId)).length
  const group = (title: string, people: typeof all) =>
    people.length === 0 ? null : (
      <fieldset className="fw-ev-ticks">
        <legend>{title}</legend>
        {people.map((person) => (
          <Checkbox key={person.key} checked={dialog.chosen.includes(person.floor!.workerId)} label={person.name} onChange={() => toggle(person.floor!.workerId)} />
        ))}
      </fieldset>
    )
  return (
    <Window
      model={model}
      onAction={onAction}
      size="md"
      title={t('badges.title')}
      sub={t('badges.sub')}
      icon={<Printer size={14} aria-hidden />}
      act={t('badges.go', { count: dialog.chosen.length })}
      held={dialog.chosen.length === 0 ? t('badges.held') : dialog.chosen.length > 100 ? t('badges.heldMany') : null}
      foot={stops > 0 ? `${t('badges.stops', { count: stops })} ${t('badges.pinStops', { count: stops })}` : undefined}
    >
      {all.length === 0 ? <p>{t('badges.nobody')}</p> : null}
      {group(t('badges.without'), without)}
      {group(t('badges.with'), others)}
    </Window>
  )
}

// ---- the last day -----------------------------------------------------------------------------------------------------------------------

function LeavesWindow({ dialog, model, onAction }: Of<'leaves'>) {
  const t = useT(NS)
  const { person, facts, lastDay } = dialog
  const today = model.all?.today ?? ''
  const said = facts?.consequences
  const twins = person.floor ? [] : (model.all?.people ?? []).filter((one) => one.employeeId === null && one.floor?.active === true && nameKey(one.name) === nameKey(person.name))
  const lines = [
    person.floor?.active ? t('leaves.badge') : null,
    person.team ? t('leaves.team') : null,
  ].filter((line): line is string => line !== null)
  const open = [
    said && said.shiftsAfter > 0 ? t('leaves.shifts', { count: said.shiftsAfter }) : null,
    said?.openBaskets ? t('leaves.baskets', { count: said.openBaskets }) : null,
    said && said.openTasks + said.openMaintenanceJobs > 0 ? t('leaves.tasks', { count: said.openTasks + said.openMaintenanceJobs }) : null,
    // Two halves of one person: the last day of this one stops nothing of the other.
    twins.length > 0 ? t('leaves.sameName', { names: twins.map((one) => one.name).join(', ') }) : null,
    person.office?.status === 'ACTIVE' ? t('leaves.office') : person.office?.status === 'INVITED' ? t('leaves.invitation') : null,
  ].filter((line): line is string => line !== null)
  return (
    <Window model={model} onAction={onAction} title={t('leaves.title', { name: person.name })} sub={t(lastDay >= today ? 'leaves.sub' : person.office && person.office.status !== 'DEACTIVATED' ? 'leaves.subPastOffice' : 'leaves.subPast')} act={t('leaves.go')} held={facts?.refusal ? t(`refusal.${facts.refusal.code}`) : lastDay === '' ? t('leaves.held') : null} foot={lastDay >= today ? t('leaves.foot') : t('leaves.footPast')}>
      <Field label={t('leaves.day')}>
        <DateField value={lastDay} onChange={(value) => onAction({ type: 'dialog', dialog: { ...dialog, lastDay: value, facts: null } })} />
      </Field>
      {lines.length > 0 ? (
        <Note>
          <strong>{t('leaves.app')}</strong> {lines.join(' · ')}
        </Note>
      ) : null}
      {open.map((line) => (
        <p key={line} className="fw-ev-warn">
          <AlertTriangle size={14} aria-hidden /> {line}
        </p>
      ))}
    </Window>
  )
}

// ---- the small ones -----------------------------------------------------------------------------------------------------------------------

function SmallWindow({ dialog, model, onAction }: { readonly dialog: Exclude<Dialog, { kind: 'add' | 'badges' | 'leaves' }>; readonly model: EverybodyModel; readonly onAction: OnAction }) {
  const t = useT(NS)
  const locale = useLocale()
  const floorRole = useFloorRole()
  const officeRole = useRoleWords()
  const set = (next: Dialog) => onAction({ type: 'dialog', dialog: next })
  const frame = { model, onAction }
  const day = (value: string) => formatDate(`${value}T12:00:00Z`, { locale, timeZone: model.timeZone })
  const site = (siteId: string | undefined) => model.options?.sites.find((one) => one.id === siteId) ?? null
  switch (dialog.kind) {
    case 'takeBack': {
      const stay = dialog.people.filter(staysAdded)
      const go = dialog.people.filter((person) => !staysAdded(person))
      return (
        <Window {...frame} title={t('takeBack.title', { count: dialog.people.length })} sub={t('takeBack.sub', { time: formatTime(dialog.at, { locale, timeZone: model.timeZone }) })} act={t(stay.length > 0 ? 'takeBack.goOthers' : 'takeBack.go', { count: go.length })} held={go.length === 0 ? t('takeBack.nobody') : null}>
          <p>{go.map((person) => person.name).join(', ')}</p>
          {stay.length > 0 ? <Note>{t('takeBack.stay', { names: stay.map((person) => person.name).join(', ') })}</Note> : null}
          <p className="fw-ev-hint">{t('takeBack.what')}</p>
        </Window>
      )
    }
    case 'badge':
      return (
        <Window {...frame} title={t('badge.title', { name: dialog.person.name })} icon={<Printer size={14} aria-hidden />} act={t('badge.go')}>
          <Note>{t(dialog.person.floor?.badge ? 'badge.stops' : 'badge.first')}</Note>
          <p className="fw-ev-hint">{t(dialog.person.floor?.signs ? 'badge.tellsPin' : 'badge.choosesPin')}</p>
        </Window>
      )
    case 'pin': {
      const badge = dialog.person.floor?.badge != null
      const signs = dialog.person.floor?.signs === true
      return (
        <Window {...frame} title={t('pin.title', { name: dialog.person.name })} act={t(badge && !signs ? 'pin.go' : 'pin.goOffice')}>
          <Note>{t(signs ? 'pin.signs' : badge ? 'pin.withBadge' : 'pin.withoutBadge')}</Note>
          {dialog.person.floor?.lockedUntil ? <p className="fw-ev-hint">{t('pin.locked')}</p> : null}
          {badge ? (
            <Button variant="link" size="sm" onClick={() => onAction({ type: 'officePin', person: dialog.person })}>
              {t('pin.byHand')}
            </Button>
          ) : null}
        </Window>
      )
    }
    case 'comeBack': {
      const { person } = dialog
      const teams = site(person.site?.id)?.teams ?? []
      const early = person.leftOn !== null && dialog.firstDay <= person.leftOn
      return (
        <Window
          {...frame}
          title={t('back.title', { name: person.name })}
          sub={t('back.sub')}
          icon={person.floor ? <Printer size={14} aria-hidden /> : undefined}
          act={t(person.floor && site(person.site?.id)?.floor ? 'back.goPrint' : 'back.go')}
          held={dialog.firstDay === '' ? t('back.held') : early ? t('back.early', { day: day(person.leftOn!) }) : null}
        >
          <div className="fw-ev-fields">
            <Field label={t('back.day')}>
              <DateField value={dialog.firstDay} onChange={(value) => set({ ...dialog, firstDay: value })} />
            </Field>
            {person.may.comeBack && teams.length > 0 ? (
              <Field label={t('add.team')}>
                <Select value={dialog.teamId} onChange={(event) => set({ ...dialog, teamId: event.target.value })}>
                  <option value="">{t('add.laterChoice')}</option>
                  {teams.map((one) => (
                    <option key={one.id} value={one.id}>
                      {one.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
          </div>
          <Note>{t(person.floor ? 'back.keeps' : 'back.keepsNoFloor')}</Note>
          {person.office?.status === 'DEACTIVATED' ? <p className="fw-ev-hint">{t('back.office')}</p> : null}
        </Window>
      )
    }
    case 'team': {
      const teams = site(dialog.person.site?.id)?.teams ?? []
      return (
        <Window {...frame} title={t('team.title', { name: dialog.person.name })} sub={t('team.sub')} act={t('save')} held={dialog.teamId === (dialog.person.team?.id ?? '') ? t('team.held') : null}>
          <Field label={t('add.team')}>
            <Select autoFocus value={dialog.teamId} onChange={(event) => set({ ...dialog, teamId: event.target.value })}>
              <option value="">{t('noTeam')}</option>
              {teams.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
            </Select>
          </Field>
          {dialog.person.isLead ? <p className="fw-ev-warn">{t('team.lead')}</p> : null}
        </Window>
      )
    }
    case 'departments':
      return (
        <Window {...frame} title={t('departments.title', { name: dialog.person.name })} sub={t('departments.sub')} act={t('save')}>
          <fieldset className="fw-ev-ticks">
            <legend>{t('side.departments')}</legend>
            {(model.options?.departments ?? []).map((one) => (
              <Checkbox
                key={one.id}
                label={nameIn(one, locale)}
                checked={dialog.chosen.includes(one.id)}
                onChange={() => set({ ...dialog, chosen: dialog.chosen.includes(one.id) ? dialog.chosen.filter((id) => id !== one.id) : [...dialog.chosen, one.id] })}
              />
            ))}
          </fieldset>
        </Window>
      )
    case 'language':
      return (
        <Window {...frame} title={t('language.title', { name: dialog.person.name })} sub={t('language.sub')} act={t('save')} held={dialog.locale === dialog.person.locale ? t('language.held') : null}>
          <LanguageSelect label={t('add.language')} value={dialog.locale} among={site(dialog.person.site?.id)?.languages ?? LANGUAGES} onChange={(next) => set({ ...dialog, locale: next })} />
        </Window>
      )
    case 'giveFloor':
      return (
        <Window {...frame} title={t('giveFloor.title', { name: dialog.person.name })} sub={t('giveFloor.sub')} icon={<Printer size={14} aria-hidden />} act={t('giveFloor.go')}>
          <Field label={t('add.theyAre')}>
            <Select value={dialog.floorRoleId} onChange={(event) => set({ ...dialog, floorRoleId: event.target.value })}>
              {(model.options?.floorRoles ?? []).map((role) => (
                <option key={role.id} value={role.id}>
                  {floorRole(role)}
                </option>
              ))}
            </Select>
          </Field>
        </Window>
      )
    case 'giveOffice':
      return (
        <Window {...frame} title={t('giveOffice.title', { name: dialog.person.name })} sub={t('add.subOffice')} act={t('add.goMail')} held={dialog.email.includes('@') ? null : t('add.heldMail')}>
          <div className="fw-ev-fields">
            <Field label={t('add.mail')}>
              <Input type="email" autoFocus value={dialog.email} onChange={(event) => set({ ...dialog, email: event.target.value })} />
            </Field>
            <RoleSelect value={dialog.roleId} model={model} nameOf={officeRole.name} onChange={(roleId) => set({ ...dialog, roleId })} />
          </div>
        </Window>
      )
    case 'record':
      return (
        <Window
          {...frame}
          title={t('record.title', { name: dialog.person.name })}
          sub={t(dialog.match ? 'record.subMatch' : 'record.sub')}
          act={t(dialog.match ? 'record.goLink' : 'record.go')}
          held={!dialog.match && (dialog.firstName.trim() === '' || dialog.lastName.trim() === '' || dialog.firstDay === '') ? t('record.held') : null}
        >
          {dialog.match ? (
            <Note>{t('record.match', { name: dialog.match.name })}</Note>
          ) : (
            <div className="fw-ev-fields">
              <Field label={t('record.first')}>
                <Input autoFocus value={dialog.firstName} onChange={(event) => set({ ...dialog, firstName: event.target.value })} />
              </Field>
              <Field label={t('record.last')}>
                <Input value={dialog.lastName} onChange={(event) => set({ ...dialog, lastName: event.target.value })} />
              </Field>
              <Field label={t('back.day')}>
                <DateField value={dialog.firstDay} onChange={(value) => set({ ...dialog, firstDay: value })} />
              </Field>
            </div>
          )}
          {dialog.match ? (
            <Button variant="link" size="sm" onClick={() => set({ ...dialog, match: null })}>
              {t('record.other')}
            </Button>
          ) : null}
        </Window>
      )
    case 'newPhone':
      return (
        <Window {...frame} title={t('phone.title', { name: dialog.person.name })} act={t('phone.go')}>
          <Note>{t('phone.note')}</Note>
          <p className="fw-ev-hint">{t('phone.final')}</p>
        </Window>
      )
    case 'openLogin':
      return (
        <Window {...frame} title={t('openLogin.title', { name: dialog.person.name })} act={t('openLogin.go')}>
          <Note>{t('openLogin.note')}</Note>
        </Window>
      )
    case 'link':
      return <Once title={t('link.title', { name: dialog.name })} onAction={onAction}>{dialog.link ? <><p>{t('link.body')}</p><CopyLink link={dialog.link} label={t('link.label')} /></> : <p>{t('link.gone')}</p>}</Once>
    case 'officePin':
      return (
        <Once title={dialog.pins.length === 1 ? t('officePin.title', { name: dialog.pins[0]!.name }) : t('officePin.titleMany', { count: dialog.pins.length })} onAction={onAction}>
          <p>{t(dialog.pins.every((one) => one.pin) ? 'officePin.body' : 'officePin.gone')}</p>
          {dialog.pins.map((one, index) =>
            one.pin ? (
              <p key={index} className="fw-ev-secret" dir="ltr">
                {dialog.pins.length > 1 ? <span className="fw-ev-hint">{one.name} </span> : null}
                {one.pin}
              </p>
            ) : null,
          )}
        </Once>
      )
    case 'phoneCode':
      return (
        <Once title={t('phoneCode.title', { name: dialog.name })} onAction={onAction}>
          <p>{t('phoneCode.body')}</p>
          <p className="fw-ev-secret" dir="ltr">
            {dialog.code}
          </p>
          <p className="fw-ev-hint">{t('phoneCode.why')}</p>
        </Once>
      )
  }
}

/** Something shown once: read it, then close. */
function Once({ title, onAction, children }: { readonly title: string; readonly onAction: OnAction; readonly children: ReactNode }) {
  const t = useT(NS)
  const close = () => onAction({ type: 'dialog', dialog: null })
  return (
    <Modal open onClose={close} size="sm" title={title} footer={<Button variant="primary" onClick={close}>{t('done')}</Button>}>
      <div className="fw-ev-form">{children}</div>
    </Modal>
  )
}
