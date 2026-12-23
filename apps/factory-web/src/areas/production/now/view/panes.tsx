'use client'

import { useState, type ReactNode } from 'react'
import { Check, MessageSquare, Plus, RotateCcw, ShoppingCart } from 'lucide-react'
import { Field } from '@nexus/ui/components'
import { Button, FilterChip, Input, Tag } from '@nexus/ui/primitives'
import { MOVE_REASONS, ROUTE_REASONS, type MoveReason, type RouteReason } from '@nexus/factory-domain/production/baskets/moves'
import { HOLD_NOTE_MAX } from '@nexus/factory-domain/production/holds/kinds'
import { TITLE_MAX } from '@nexus/factory-domain/tasks/rules'
import { departmentIconOf } from '../../../../lib/department/icons'
import { departmentToneClass } from '../../../../lib/department/model'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { basketNameOf } from '../../../../lib/production/basket-name'
import type { Now, NowBasket, NowRow } from '../api'
import { addable, editsOf, ownRoute, PEOPLE_SHOWN, peopleFor, placesFor, pressAdd, pressLine, reasonOf, routeLines, teamsFor, wordsIn, workOf, type PersonChoice, type PlaceChoice } from '../model'
import type { NowActions, NowModel } from './NowView'
import type { Say } from './words'

/** What stands under the six buttons of the panel, one act at a time: whom, where, which way, why. One press on a person or a place is the act. */

interface PaneProps {
  readonly model: NowModel
  readonly ticked: readonly NowBasket[]
  readonly say: Say
  readonly actions: NowActions
}

function personLine({ person, free }: PersonChoice, say: Say): string {
  const { t } = say
  const department = person.departmentIds.map((id) => say.departments.get(id)?.shortName).find(Boolean) ?? person.teams[0] ?? null
  const doing = person.works.length > 0 ? t('give.worksOn', { code: basketNameOf(person.works[0]!) }) : person.elsewhere ? t('give.elsewhere') : free ? t('give.noBasket') : t('give.waiting', { count: person.given.length })
  return [department, doing].filter(Boolean).join(' · ')
}

export function GivePane({ model, now, row, ticked, say, actions }: PaneProps & { readonly now: Now; readonly row: NowRow }) {
  const { t } = say
  const [all, setAll] = useState(false)
  const people = model.rights.give && ticked.length > 0 ? peopleFor(now.people, ticked, model.siteId) : []
  const teams = model.rights.team && row.orderId ? teamsFor(now.teams, row, model.siteId) : []
  const shown = all ? people : people.slice(0, PEOPLE_SHOWN)
  // No team yet: the teams come first; else the people.
  const teamsFirst = row.reason === 'NO_TEAM'
  const teamList = (
    <div>
      {teams.length > 0 ? <h4>{t(row.teams.length > 0 ? 'give.otherTeam' : 'give.team')}</h4> : null}
      <ul className="fw-pn-choices">
        {teams.map((team) => (
          <li key={team.id}>
            <button type="button" className="fw-pn-choice" disabled={model.busy} onClick={() => actions.onGiveTeam(team)}>
              <PeoplePicture source={{ name: team.name, who: 'team' }} size="sm" nameBeside />
              <span className="fw-pn-what">
                <b>
                  <bdi>{team.name}</bdi>
                </b>
                <span className="fw-pn-muted">{[team.leader, t('give.wholeOrder')].filter(Boolean).join(' · ')}</span>
              </span>
              {team.takesNewOrders ? team.baskets === null ? null : <Tag tone="neutral">{t('give.has', { count: team.baskets })}</Tag> : <Tag tone="warning">{t('give.noNew')}</Tag>}
            </button>
          </li>
        ))}
      </ul>
      {teams.length > 0 && row.teams.length > 0 ? (
        <Button variant="link" size="sm" onClick={actions.onTeams}>
          {t('give.share')}
        </Button>
      ) : null}
    </div>
  )
  const peopleList = !model.rights.give ? null : now.people === null ? (
    <p className="fw-pn-muted">{t('give.noNames')}</p>
  ) : ticked.length === 0 ? null : (
    <div>
      <h4>{t('give.person')}</h4>
      {people.length === 0 ? <p className="fw-pn-muted">{t('give.nobody')}</p> : null}
      <ul className="fw-pn-choices">
        {shown.map((choice) => (
          <li key={choice.person.workerId}>
            <button type="button" className="fw-pn-choice" disabled={model.busy} onClick={() => actions.onGive(choice.person)}>
              <PeoplePicture source={{ name: choice.person.name }} size="sm" nameBeside />
              <span className="fw-pn-what">
                <b>
                  <bdi>{choice.person.name}</bdi>
                </b>
                <span className="fw-pn-muted">{personLine(choice, say)}</span>
              </span>
              {choice.free ? <Tag tone="success">{t('give.free')}</Tag> : null}
            </button>
          </li>
        ))}
      </ul>
      {people.length > shown.length ? (
        <Button variant="link" size="sm" onClick={() => setAll(true)}>
          {t('give.everybody', { count: people.length })}
        </Button>
      ) : null}
    </div>
  )
  return (
    <div className="fw-pn-pane">
      {teamsFirst ? teamList : peopleList}
      {teamsFirst ? peopleList : teamList}
    </div>
  )
}

export function MovePane({ model, ticked, say, actions }: PaneProps) {
  const { t } = say
  const [back, setBack] = useState<PlaceChoice | null>(null)
  const nameOf = (place: PlaceChoice): string => (place.departmentId ? (say.departments.get(place.departmentId)?.shortName ?? t('place.unknown')) : t('place.ready'))
  return (
    <div className="fw-pn-pane">
      <ul className="fw-pn-choices">
        {placesFor(ticked).map((place) => {
          const department = place.departmentId ? say.departments.get(place.departmentId) : null
          const Icon = departmentIconOf(place.departmentId ? department?.icon : 'package')
          const cannot = place.where === 'BACK' ? !model.rights.route : !model.rights.move
          return (
            <li key={place.departmentId ?? 'READY'}>
              <button type="button" className={`fw-pn-choice ${departmentToneClass(place.departmentId ? (department?.tone ?? 'slate') : 'emerald')}`} data-here={place.where === 'HERE' || undefined} aria-current={place.where === 'HERE' || undefined} aria-expanded={place.where === 'BACK' ? back?.departmentId === place.departmentId : undefined} disabled={model.busy || cannot || place.where === 'HERE'} onClick={() => (place.where === 'BACK' ? setBack(place) : actions.onMove(place, null))}>
                <span className="fw-pn-disc" aria-hidden>
                  {Icon ? <Icon size={13} /> : null}
                </span>
                <b className="fw-pn-what">
                  <bdi>{nameOf(place)}</bdi>
                </b>
                <span className="fw-pn-muted">{t(`move.${place.where}`)}</span>
              </button>
              {/* The question stands under the place that was pressed: at the foot of the list it opened below the screen. */}
              {back && back.departmentId === place.departmentId ? (
                <Reasons<MoveReason> label={t('move.why', { name: nameOf(back) })} codes={MOVE_REASONS} picked={null} words={(code) => say.board(`reason.${code}`)} busy={model.busy} onPick={(code) => actions.onMove(back, code)} />
              ) : null}
            </li>
          )
        })}
      </ul>
      {back ? null : model.rights.route ? (
        <p className="fw-pn-muted">{t('move.backAsks')}</p>
      ) : (
        <p className="fw-pn-muted">{t('move.whoBack')}</p>
      )}
    </div>
  )
}

export function RoutePane({ model, ticked, say, actions }: PaneProps) {
  const { t } = say
  const [reason, setReason] = useState<RouteReason>('NOT_NEEDED')
  const [adding, setAdding] = useState(false)
  const lines = routeLines(ticked)
  const others = addable(say.departments, lines)
  const draft = model.route
  const edits = editsOf(draft)
  const added = others.filter((department) => draft.add.includes(department.id!))
  return (
    <div className="fw-pn-pane">
      <ul className="fw-pn-choices">
        {lines.map((line) => {
          const department = say.departments.get(line.departmentId)
          const Icon = departmentIconOf(department?.icon)
          const turned = draft.out.includes(line.departmentId) || draft.back.includes(line.departmentId)
          const out = line.state === 'OUT' ? !turned : line.state === 'IN' ? turned : false
          const press = line.state === 'IN' || line.state === 'OUT'
          return (
            <li key={line.departmentId}>
              <button type="button" className={`fw-pn-choice ${departmentToneClass(department?.tone ?? 'slate')}`} data-here={line.state === 'HERE' || undefined} data-out={out || undefined} aria-pressed={press ? !out : undefined} disabled={!press || model.busy} onClick={() => actions.onRoute(pressLine(draft, line))}>
                <span className="fw-pn-disc" aria-hidden>
                  {Icon ? <Icon size={13} /> : null}
                </span>
                <b className="fw-pn-what">
                  <bdi>{department?.shortName ?? t('place.unknown')}</bdi>
                </b>
                <span className="fw-pn-muted">{press ? t(out ? 'route.putBack' : line.some ? 'route.outOfSome' : 'route.leaveOut') : t(`route.${line.state}`)}</span>
              </button>
            </li>
          )
        })}
        {added.map((department) => (
          <li key={department.id}>
            <button type="button" className={`fw-pn-choice ${departmentToneClass(department.tone)}`} aria-pressed onClick={() => actions.onRoute(pressAdd(draft, department.id!))}>
              <b className="fw-pn-what">
                <bdi>{department.shortName}</bdi>
              </b>
              <span className="fw-pn-muted">{t('route.added')}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="fw-pn-buttons">
        {others.length > added.length ? (
          <Button size="sm" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            <Plus size={14} aria-hidden /> {t('route.add')}
          </Button>
        ) : null}
        {ownRoute(ticked) ? (
          <Button size="sm" disabled={model.busy} onClick={actions.onNormalRoute}>
            <RotateCcw size={14} aria-hidden /> {t('route.normal')}
          </Button>
        ) : null}
      </div>
      {adding ? (
        <div className="fw-pn-chips">
          {others
            .filter((department) => !draft.add.includes(department.id!))
            .map((department) => (
              <FilterChip
                key={department.id}
                onClick={() => {
                  actions.onRoute(pressAdd(draft, department.id!))
                  setAdding(false)
                }}
              >
                {department.shortName}
              </FilterChip>
            ))}
        </div>
      ) : null}
      {edits.length > 0 ? (
        <>
          <Reasons<RouteReason> label={t('why.label')} codes={ROUTE_REASONS} picked={reason} words={(code) => t(`route.reason.${code}`)} busy={model.busy} onPick={setReason} />
          <Foot>
            <Button variant="primary" disabled={model.busy} onClick={() => actions.onSaveRoute(reason)}>
              {t('route.save')}
            </Button>
          </Foot>
        </>
      ) : (
        <p className="fw-pn-muted">{t('route.hint')}</p>
      )}
    </div>
  )
}

export function HoldPane({ model, now, row, ticked, say, actions }: PaneProps & { readonly now: Now; readonly row: NowRow }) {
  const { t, locale } = say
  const draft = model.hold
  const { rights } = model
  const reasons = draft.whole ? now.holdReasons.order : now.holdReasons.basket
  const reason = reasonOf(reasons, draft.reason)
  const shared = row.workOrders.some((work) => work.shared && !work.held)
  const held = (!draft.whole && ticked.length === 0 && t('panel.tickHint')) || (reason === null && t('hold.pickWhy')) || (reason?.needsNote && draft.note.trim().length < 3 && t('hold.writeWhy')) || null
  const partial = !workOf(row, model.ticks).whole
  const way = (whole: boolean, title: string, line: string) => (
    <button type="button" className="fw-pn-choice" aria-pressed={draft.whole === whole} onClick={() => actions.onHold({ ...draft, whole, reason: null })}>
      <span className="fw-pn-what">
        <b>{title}</b>
        <span className="fw-pn-muted">{line}</span>
      </span>
    </button>
  )
  return (
    <div className="fw-pn-pane">
      <div className="fw-pn-choices">
        {rights.holdBasket ? way(false, t('hold.these', { count: Math.max(1, ticked.length) }), t('hold.theseLine')) : null}
        {rights.hold ? way(true, t('hold.whole'), shared ? t('hold.shared') : t('hold.wholeLine')) : null}
      </div>
      {!rights.holdBasket && partial ? <p className="fw-pn-muted">{t('hold.onlyWhole')}</p> : null}
      <Reasons label={t('why.label')} codes={reasons.map((one) => one.code)} picked={draft.reason} words={(code) => wordsIn(reasonOf(reasons, code)!.words, locale)} busy={model.busy} onPick={(code) => actions.onHold({ ...draft, reason: code })} />
      {reason ? (
        <Field label={t(reason.needsNote ? 'hold.note' : 'hold.noteFree')}>
          <Textarea rows={2} maxLength={HOLD_NOTE_MAX} value={draft.note} onChange={(event) => actions.onHold({ ...draft, note: event.target.value })} />
        </Field>
      ) : null}
      <Foot>
        <Button variant="primary" heldReason={held} disabled={model.busy} onClick={actions.onPutOnHold}>
          {t('hold.act')}
        </Button>
        <span className="fw-pn-muted">{t(draft.whole ? 'hold.after' : 'hold.afterBasket')}</span>
      </Foot>
    </div>
  )
}

export function AskPane({ model, say, actions }: Omit<PaneProps, 'ticked'>) {
  const { t } = say
  return (
    <div className="fw-pn-pane">
      {/* who may answer for Sales asks nobody there */}
      {model.rights.ask && !model.rights.promise ? (
        <>
          <Field label={t('ask.words')} hint={t('ask.hint')}>
            <Input value={model.askText} maxLength={TITLE_MAX} onChange={(event) => actions.onAskText(event.target.value)} />
          </Field>
          <div className="fw-pn-buttons">
            <Button variant="primary" heldReason={model.askText.trim().length < 3 ? t('ask.write') : null} disabled={model.busy} onClick={actions.onAskSales}>
              <Check size={14} aria-hidden /> {t('ask.send')}
            </Button>
          </div>
        </>
      ) : null}
      <div className="fw-pn-buttons">
        {model.canChat ? (
          <Button size="sm" onClick={actions.onChat}>
            <MessageSquare size={14} aria-hidden /> {t('ask.chat')}
          </Button>
        ) : null}
        {model.canBuy ? (
          <Button size="sm" onClick={actions.onBuy}>
            <ShoppingCart size={14} aria-hidden /> {t('ask.buy')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/** One tap says why. */
function Reasons<Code extends string>({ label, codes, picked, words, busy, onPick }: { readonly label: string; readonly codes: readonly Code[]; readonly picked: Code | null; readonly words: (code: Code) => string; readonly busy: boolean; readonly onPick: (code: Code) => void }) {
  return (
    <div role="group" aria-label={label}>
      <h4>{label}</h4>
      <div className="fw-pn-chips">
        {codes.map((code) => (
          <FilterChip key={code} pressed={picked === code} disabled={busy} onClick={() => onPick(code)}>
            {words(code)}
          </FilterChip>
        ))}
      </div>
    </div>
  )
}

/** The foot of a pane: its one button stays in sight. */
const Foot = ({ children }: { readonly children: ReactNode }) => <div className="fw-pn-foot">{children}</div>
