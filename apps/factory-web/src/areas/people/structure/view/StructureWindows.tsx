'use client'

import type { ReactElement } from 'react'
import Link from 'next/link'
import { AlertTriangle, ArrowRight, ArrowRightLeft, Check, Flag, Info, Layers, Lock, Pause, Pencil, Play, Plus, Route, Search, User, UserCheck, Users, X } from 'lucide-react'
import { Banner, Field, KeyValue } from '@nexus/ui/components'
import { Button, Input, RadioCard, Select, Skeleton } from '@nexus/ui/primitives'
import { DateField } from '../../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { Note } from '../../../../lib/note/Note'
import { sourceOfPicture } from '../../../../lib/people-picture/schema'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { READY_MADE, type ReadyMade, type ReadyMadePreview, type UnitRecord } from '../api'
import {
  ABOUT_MAX,
  filterUnits,
  KIND_MAX,
  KIND_WORDS,
  mergeHeldOf,
  mergeIdsOf,
  NAME_MAX,
  PHONE_MAX,
  ROLE_MAX,
  SPEAKS,
  OWN_FACT_LIMIT,
  STRUCTURE_NS,
  type AddDraft,
  type Drag,
  type MergeDraft,
  type MoveAsk,
  type MoveChoice,
  type OwnFact,
  type PersonDraft,
  type Tree,
  type UnitDraft,
  type UnitNode,
  type Words,
} from '../model'
import { PicturePicker } from './PicturePicker'
import '../structure.css'
import { roleName } from '../../../../lib/role-name/role-name'

/**
 * owb-ss8 (8.2; design § 5zd "every window has the same build": a picture and a title on top, the body scrolls, Cancel and the main
 * button stay at the bottom, on a phone it comes from the bottom; prototype org.js orgModal) — the windows of People › Factory structure,
 * all on the window shell: Edit the profile / A new unit (two columns WHO IT IS · HOW IT WORKS, and YOUR OWN FACTS), Move (a search on
 * top, then it asks), Merge (tick ≥ 1, then which profile stays, the name, the leader; it says what moves), Close (what to move first),
 * Ready-made (3 choices + what changes), Edit the person, Add a person. No figure about one person's work. They draw; they fetch nothing.
 */

const said = (t: (key: string, params?: Words['params']) => string, words: Words | null): string | null => (words ? t(words.key, words.params) : null)

function Problem({ problem }: { problem: string | null }): ReactElement | null {
  const t = useT(STRUCTURE_NS)
  return problem ? <Banner tone="danger" title={t(problem)} /> : null
}

// ── Edit the profile · A new unit ────────────────────────────────────────────────────────────────────────────────────────────

export interface UnitWindowModel {
  readonly open: boolean
  readonly draft: UnitDraft | null
  /** The unit as read (its people for the leader and the stand-in, its own facts); null for a new unit. */
  readonly record: UnitRecord | null
  /** "Under …" of a new unit. */
  readonly parentName: string | null
  /** The customers "Works for" offers (null: not read). */
  readonly customers: readonly { readonly id: string; readonly name: string }[] | null
  /** owr-s3-10b: Admin › Fields & lists (an own fact is a field made there; fields.manage); absent: no door. */
  readonly factsHref?: string | null
  readonly held: Words | null
  readonly busy: boolean
  readonly problem: string | null
}

export interface UnitWindowActions {
  readonly onClose: () => void
  readonly onTeam: (team: boolean) => void
  readonly onName: (text: string) => void
  readonly onKind: (text: string) => void
  readonly onAbout: (text: string) => void
  readonly onLetters: () => void
  readonly onIcon: (icon: string) => void
  readonly onColour: (colour: string) => void
  readonly onLeader: (employeeId: string | null) => void
  readonly onStandIn: (employeeId: string | null) => void
  readonly onStandInUntil: (day: string) => void
  readonly onWorksFor: (partyId: string | null) => void
  readonly onMax: (text: string) => void
  readonly onTakesNew: (takes: boolean) => void
  readonly onSave: () => void
}

export function UnitWindow({ model, actions }: { model: UnitWindowModel; actions: UnitWindowActions }): ReactElement | null {
  const t = useT(STRUCTURE_NS)
  const draft = model.draft
  if (!draft) return null
  const isNew = draft.id === null
  const members = model.record?.members ?? []
  const standIns = members.filter((row) => row.employeeId !== draft.leaderId)
  // owr-s3-15 (D7; org.js:209 `factsLeft = !!E.id && E.team`): in a team's Edit the profile the short LEFT column takes "Your own facts"
  // (no hole under About); a new unit, and a unit that is no team, keep it at the end of the right column.
  const factsLeft = !isNew && draft.takesOrders
  // owr-s3-10b (R-78b; prototype org.js oe factsHTML): "Your own facts" on a new unit too — the design's line, the facts the unit has,
  // where a fact is made (Admin › Fields & lists: nothing keeps a free What + Value row), "Add your own fact" → that page
  const ownFacts = (
    <>
      <h3 className="fw-fs-h3">{t('unit.ownFacts')}</h3>
      <p className="fw-fs-quiet">{t('unit.ownFactsLine')}</p>
      {model.record && model.record.ownFacts.length > 0 ? <KeyValue dense labelCase="sentence" items={model.record.ownFacts.map((fact) => ({ label: fact.label || '—', value: fact.value || '—' }))} /> : null}
      <p className="fw-fs-quiet">{t('unit.ownFactsNote')}</p>
      {model.factsHref ? (
        <span className="fw-fs-acts">
          {/* owr-s3-16 (q-office.css:61 a phone: `.oemodal .mbody .btn.sm{min-height:40px}`): `fw-fs-sbtn` — 40 high on a phone, as the pills */}
          <Button size="sm" asChild className="fw-fs-sbtn">
            <Link href={model.factsHref}>
              <Plus size={14} aria-hidden />
              {t('person.addOwnFact')}
            </Link>
          </Button>
        </span>
      ) : null}
    </>
  )
  return (
    <WindowShell
      icon={isNew ? Plus : Pencil}
      tone="violet"
      open={model.open}
      onClose={actions.onClose}
      title={t(isNew ? 'unit.newTitle' : 'unit.editTitle')}
      subtitle={isNew ? t('unit.underName', { unit: model.parentName ?? t('glance.top') }) : draft.name}
      width={880} // owr-s3-13 (owr-b-18 18.1; prototype org.js:211/248 `.oemodal`, v2.css:1120): the design's 880
      // owr-s3-15 (D6; org.js:226 `icon:'check'`): Make it / Save wear the design's check, as the person's window
      act={{ words: t(isNew ? 'unit.make' : 'unit.save'), onAct: actions.onSave, held: said(t, model.held), busy: model.busy, icon: <Check size={14} aria-hidden /> }}
    >
      <Problem problem={model.problem} />
      {isNew ? (
        // owr-s3-10b (R-78b; prototype org.js oe kind: two plain buttons, the chosen one in the primary's soft ground and line — no box
        // around them, no solid fill)
        <div className="fw-fs-kinds" role="group" aria-label={t('unit.whatItIs')}>
          <Button size="sm" className="fw-fs-kind" aria-pressed={draft.takesOrders} onClick={() => actions.onTeam(true)}>
            <Flag size={14} aria-hidden />
            {t('unit.isTeam')}
          </Button>
          <Button size="sm" className="fw-fs-kind" aria-pressed={!draft.takesOrders} onClick={() => actions.onTeam(false)}>
            <Route size={14} aria-hidden />
            {t('unit.isUnit')}
          </Button>
        </div>
      ) : null}
      <div className="fw-fs-cols">
        <section className="fw-fs-col" aria-label={t('unit.whoItIs')}>
          <h3 className="fw-fs-h3">{t('unit.whoItIs')}</h3>
          {/* owr-s3-15 (D9; org.js:214-215 `.oe-top`): the name AND the kind stand beside the 72 px picture, one under the other */}
          <div className="fw-fs-who">
            <PeoplePicture source={{ name: draft.name.trim() || t('unit.newName'), who: 'team', kind: draft.picture.kind, icon: draft.picture.icon, colour: draft.picture.colour }} size="lg" nameBeside />
            <div className="fw-fs-who-f">
              <Field label={t('unit.name')}>
                <Input size="sm" fieldClassName="fw-fs-inp" value={draft.name} maxLength={NAME_MAX} placeholder={t(draft.takesOrders ? 'unit.nameTeamHint' : 'unit.nameUnitHint')} onChange={(event) => actions.onName(event.target.value)} />
              </Field>
              {draft.takesOrders ? null : (
                <Field label={t('unit.kind')}>
                  <Input size="sm" fieldClassName="fw-fs-inp" list="fw-fs-kinds" value={draft.kindWord} maxLength={KIND_MAX} onChange={(event) => actions.onKind(event.target.value)} />
                </Field>
              )}
            </div>
          </div>
          <datalist id="fw-fs-kinds">
            {KIND_WORDS.map((kind) => (
              <option key={kind} value={t(`kind.${kind}`)} />
            ))}
          </datalist>
          {/* owr-s3-16 (v2.css:35 `.b`; org.js:216, :221-225): the window's small headings are `fw-fs-b`, 13 px semibold; a field's label
              keeps the label class */}
          <span className="fw-fs-b">{t('unit.picture')}</span>
          <PicturePicker name={draft.name} picture={draft.picture} onLetters={actions.onLetters} onIcon={actions.onIcon} onColour={actions.onColour} />
          <Field label={t('unit.about')}>
            <Input size="sm" fieldClassName="fw-fs-inp" value={draft.about} maxLength={ABOUT_MAX} placeholder={t('unit.aboutHint')} onChange={(event) => actions.onAbout(event.target.value)} />
          </Field>
          {factsLeft ? ownFacts : null}
        </section>
        <section className="fw-fs-col" aria-label={t('unit.howItWorks')}>
          <h3 className="fw-fs-h3">{t('unit.howItWorks')}</h3>
          {isNew ? (
            <p className="fw-fs-quiet">{t('unit.leaderLater')}</p>
          ) : (
            <>
              <span className="fw-fs-b">{t('unit.leaderLabel')}</span>
              {/* owr-s3-15 (D8; org.js:221-225 `btn sm` + pFace(p, 20), v2.css:802): a pill is the design's small button with the person's
                  20 px face; pressed = the primary's soft ground, line and words (structure.css `fw-fs-pill`), never the solid fill */}
              <div className="fw-fs-pills" role="group" aria-label={t('unit.leaderLabel')}>
                {members.map((row) => (
                  <Button key={row.employeeId} size="sm" className="fw-fs-pill" aria-pressed={draft.leaderId === row.employeeId} onClick={() => actions.onLeader(row.employeeId)}>
                    <PeoplePicture source={{ name: row.name, who: 'person' }} size="sm" nameBeside />
                    {row.name}
                  </Button>
                ))}
                <Button size="sm" className="fw-fs-pill" aria-pressed={draft.leaderId === null} onClick={() => actions.onLeader(null)}>
                  {t('unit.nobody')}
                </Button>
              </div>
              {members.length === 0 ? <p className="fw-fs-quiet">{t('unit.addPeopleFirst')}</p> : null}
              <span className="fw-fs-b">{t('unit.standIn')}</span>
              <div className="fw-fs-pills" role="group" aria-label={t('unit.standIn')}>
                {standIns.map((row) => (
                  <Button key={row.employeeId} size="sm" className="fw-fs-pill" aria-pressed={draft.standInId === row.employeeId} onClick={() => actions.onStandIn(row.employeeId)}>
                    <PeoplePicture source={{ name: row.name, who: 'person' }} size="sm" nameBeside />
                    {row.name}
                  </Button>
                ))}
                {/* org.js:222: the leader's last pill says "Nobody yet", the stand-in's "Nobody" */}
                <Button size="sm" className="fw-fs-pill" aria-pressed={draft.standInId === null} onClick={() => actions.onStandIn(null)}>
                  {t('unit.nobodyStandIn')}
                </Button>
              </div>
              {draft.standInId ? (
                <div className="fw-fs-field">
                  <span className="fw-fs-label" aria-hidden>
                    {t('unit.standInUntil')}
                  </span>
                  <DateField className="fw-fs-date" value={draft.standInUntil} onChange={actions.onStandInUntil} ariaLabel={t('unit.standInUntil')} clearable />
                </div>
              ) : null}
            </>
          )}
          {draft.takesOrders || draft.worksFor.length > 0 ? (
            <>
              <span className="fw-fs-b">{t('unit.worksFor')}</span>
              <div className="fw-fs-pills" role="group" aria-label={t('unit.worksFor')}>
                <Button size="sm" className="fw-fs-pill" aria-pressed={draft.worksFor.length === 0} onClick={() => actions.onWorksFor(null)}>
                  {t('glance.allCustomers')}
                </Button>
                {(model.customers ?? []).map((party) => (
                  <Button key={party.id} size="sm" className="fw-fs-pill" aria-pressed={draft.worksFor.includes(party.id)} onClick={() => actions.onWorksFor(party.id)}>
                    {party.name}
                  </Button>
                ))}
              </div>
              <p className="fw-fs-quiet">{t('unit.worksForHint')}</p>
            </>
          ) : null}
          {draft.takesOrders ? (
            <>
              {/* owr-s3-15 (D8; org.js:224): the limit says "(empty = no limit)" in its label, the red mark in its line; a 40-high field */}
              <Field label={t('unit.max')} hint={t('unit.maxHint')}>
                <Input size="sm" fieldClassName="fw-fs-inp" inputMode="numeric" value={draft.maxBaskets} maxLength={3} placeholder={t('unit.noLimit')} onChange={(event) => actions.onMax(event.target.value)} />
              </Field>
              {/* owb-ss-lm3h (prototype oeSet paused|0 / paused|1): "New orders" as two buttons, the chosen one pressed */}
              <span className="fw-fs-b">{t('glance.newOrders')}</span>
              <span className="fw-fs-acts" role="group" aria-label={t('glance.newOrders')}>
                <Button size="sm" className="fw-fs-pill" aria-pressed={draft.takesNewOrders} onClick={() => actions.onTakesNew(true)}>
                  <Play size={14} aria-hidden />
                  {t('unit.takesNew')}
                </Button>
                <Button size="sm" className="fw-fs-pill" aria-pressed={!draft.takesNewOrders} onClick={() => actions.onTakesNew(false)}>
                  <Pause size={14} aria-hidden />
                  {t('unit.takesNoNew')}
                </Button>
              </span>
            </>
          ) : null}
          {factsLeft ? null : ownFacts}
        </section>
      </div>
    </WindowShell>
  )
}

// ── Move ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface MoveWindowModel {
  readonly open: boolean
  readonly drag: Drag | null
  /** The unit's or the person's name. */
  readonly name: string
  /** The confirm step (a pick or a drop asks first); null: the pick list. */
  readonly ask: MoveAsk | null
  /** A drop the rules refuse (a unit under a team, under itself…): said, nothing moves. */
  readonly refusal: Words | null
  readonly targets: { readonly top: boolean; readonly units: readonly UnitNode[] }
  /** owb-ss-lm3h: every unit, the ones it may not go to with the reason (absent: only the targets are listed). */
  readonly choices?: readonly MoveChoice[]
  readonly query: string
  readonly busy: boolean
  readonly problem: string | null
}

export interface MoveWindowActions {
  readonly onClose: () => void
  readonly onQuery: (text: string) => void
  readonly onPick: (targetId: string | null) => void
  readonly onBack: () => void
  readonly onMove: () => void
}

export function MoveWindow({ model, actions }: { model: MoveWindowModel; actions: MoveWindowActions }): ReactElement | null {
  const t = useT(STRUCTURE_NS)
  if (!model.drag) return null
  const ask = model.ask
  const choices = model.choices ?? model.targets.units.map((node) => ({ node, refusal: null }))
  const found = new Set(filterUnits(choices.map((choice) => choice.node), model.query).map((node) => node.unit.id))
  const shown = choices.filter((choice) => found.has(choice.node.unit.id))
  return (
    <WindowShell
      icon={ArrowRightLeft}
      tone="blue"
      open={model.open}
      onClose={actions.onClose}
      title={t(ask ? 'move.askTitle' : 'move.title', { name: model.name })}
      subtitle={ask ? undefined : t(model.drag.kind === 'unit' ? 'move.pickUnit' : 'move.pickPerson')}
      act={ask ? { words: t('move.act'), onAct: actions.onMove, busy: model.busy } : null}
      more={ask ? <Button size="sm" variant="quiet" onClick={actions.onBack}>{t('move.otherPlace')}</Button> : undefined}
    >
      <Problem problem={model.problem} />
      {model.refusal ? <Banner tone="warning" title={said(t, model.refusal)} /> : null}
      {ask ? (
        <p className="fw-fs-ask">
          {ask.kind === 'unit'
            ? t('move.askUnit', { name: model.name, to: ask.to ?? t('glance.top'), count: ask.people })
            : [t(ask.from ? 'move.askPersonFrom' : 'move.askPerson', { name: model.name, from: ask.from ?? '', to: ask.to }), ask.leaves && ask.from ? t('move.leavesLeader', { unit: ask.from }) : null].filter(Boolean).join(' ')}
        </p>
      ) : (
        <>
          <Input size="sm" leadingIcon={<Search size={14} aria-hidden />} value={model.query} onChange={(event) => actions.onQuery(event.target.value)} placeholder={t('move.find')} aria-label={t('move.find')} />
          <ul className="fw-fs-picks">
            {model.targets.top && !model.query.trim() ? (
              <li>
                <button type="button" className="fw-fs-pick" onClick={() => actions.onPick(null)}>
                  <ArrowRightLeft size={16} aria-hidden />
                  <span className="fw-fs-card-name">{t('move.top')}</span>
                </button>
              </li>
            ) : null}
            {shown.map(({ node, refusal }) => {
              const indent = { paddingInlineStart: `calc(var(--nds-space-10) + ${node.depth} * var(--nds-space-16))` }
              const inner = (
                <>
                  <PeoplePicture source={sourceOfPicture(node.unit.name, node.unit.picture, 'team')} size="sm" nameBeside />
                  <span className="fw-fs-card-t">
                    <span className="fw-fs-card-name">{node.unit.name}</span>
                    <span className="fw-fs-card-sub">{refusal ? [node.unit.takesOrders ? t('unit.team') : node.unit.kindWord, said(t, refusal)].filter(Boolean).join(' · ') : [node.unit.takesOrders ? t('unit.team') : node.unit.kindWord, node.unit.leader?.name ?? t('unit.noLeaderLower'), t('head.people', { count: node.total })].filter(Boolean).join(' · ')}</span>
                  </span>
                </>
              )
              return (
                <li key={node.unit.id}>
                  {refusal ? (
                    <div className="fw-fs-pick is-off" style={indent} aria-disabled="true">
                      {inner}
                    </div>
                  ) : (
                    <button type="button" className="fw-fs-pick" style={indent} onClick={() => actions.onPick(node.unit.id)}>
                      {inner}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
          {shown.length === 0 ? <p className="fw-fs-quiet">{t('move.none')}</p> : null}
        </>
      )}
    </WindowShell>
  )
}

// ── Merge ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface MergeWindowModel {
  readonly open: boolean
  readonly draft: MergeDraft | null
  readonly tree: Tree | null
  readonly candidates: readonly UnitNode[]
  readonly leaders: readonly { readonly employeeId: string; readonly name: string }[]
  readonly moves: { readonly people: number; readonly units: number }
  readonly query: string
  readonly busy: boolean
  readonly problem: string | null
}

export interface MergeWindowActions {
  readonly onClose: () => void
  readonly onQuery: (text: string) => void
  readonly onTick: (unitId: string) => void
  readonly onNext: () => void
  readonly onBack: () => void
  readonly onKeep: (unitId: string) => void
  readonly onName: (text: string) => void
  readonly onLeader: (employeeId: string | null) => void
  readonly onMerge: () => void
}

export function MergeWindow({ model, actions }: { model: MergeWindowModel; actions: MergeWindowActions }): ReactElement | null {
  const t = useT(STRUCTURE_NS)
  const draft = model.draft
  const base = draft ? model.tree?.byId.get(draft.baseId) : null
  if (!draft || !base) return null
  const team = base.unit.takesOrders
  const held = mergeHeldOf(draft)
  const ids = mergeIdsOf(draft)
  if (draft.step === 'pick') {
    // owb-ss-lm3h (prototype unitPickList for a merger): every unit in the order of the tree, the ones it may not merge with greyed
    // (their kind only); a unit it may merge with is a button that ticks (a check at its right), "Team · leader · n people".
    const may = new Set(model.candidates.map((node) => node.unit.id))
    const all = model.tree ? model.tree.order : model.candidates
    const found = new Set(filterUnits(all, model.query).map((node) => node.unit.id))
    const shown = all.filter((node) => found.has(node.unit.id))
    return (
      <WindowShell
        icon={Layers}
        tone="violet"
        open={model.open}
        onClose={actions.onClose}
        title={t('merge.title', { name: base.unit.name })}
        subtitle={t(team ? 'merge.pickTeams' : 'merge.pickUnits')}
        act={{ words: t('merge.next'), onAct: actions.onNext, held: said(t, held), icon: <ArrowRight size={14} aria-hidden /> }}
        more={<span className="fw-fs-card-sub">{draft.picked.length ? t(team ? 'merge.tickedTeams' : 'merge.tickedUnits', { count: draft.picked.length }) : t('merge.nothingTicked')}</span>}
      >
        <Input size="sm" leadingIcon={<Search size={14} aria-hidden />} value={model.query} onChange={(event) => actions.onQuery(event.target.value)} placeholder={t('move.find')} aria-label={t('move.find')} />
        <ul className="fw-fs-picks">
          {shown.map((node) => {
            const indent = { paddingInlineStart: `calc(var(--nds-space-10) + ${node.depth} * var(--nds-space-16))` }
            const kind = node.unit.takesOrders ? t('unit.team') : node.unit.kindWord
            if (!may.has(node.unit.id))
              return (
                <li key={node.unit.id}>
                  <div className="fw-fs-pick is-off" style={indent} aria-disabled="true">
                    <PeoplePicture source={sourceOfPicture(node.unit.name, node.unit.picture, 'team')} size="sm" nameBeside />
                    <span className="fw-fs-card-t">
                      <span className="fw-fs-card-name">{node.unit.name}</span>
                      {kind ? <span className="fw-fs-card-sub">{kind}</span> : null}
                    </span>
                  </div>
                </li>
              )
            const on = draft.picked.includes(node.unit.id)
            return (
              <li key={node.unit.id}>
                <button type="button" className={`fw-fs-pick${on ? ' is-on' : ''}`} style={indent} aria-pressed={on} onClick={() => actions.onTick(node.unit.id)}>
                  <PeoplePicture source={sourceOfPicture(node.unit.name, node.unit.picture, 'team')} size="sm" nameBeside />
                  <span className="fw-fs-card-t">
                    <span className="fw-fs-card-name">{node.unit.name}</span>
                    <span className="fw-fs-card-sub">{[kind, node.unit.leader?.name ?? t('unit.noLeaderLower'), t('head.people', { count: node.total })].filter(Boolean).join(' · ')}</span>
                  </span>
                  {on ? <Check size={16} aria-hidden /> : null}
                </button>
              </li>
            )
          })}
        </ul>
        {model.candidates.length === 0 ? <p className="fw-fs-quiet">{t('merge.none')}</p> : null}
      </WindowShell>
    )
  }
  return (
    <WindowShell
      icon={Layers}
      tone="violet"
      open={model.open}
      onClose={actions.onClose}
      // owr-s3-26 (look Merge; prototype org.js:236-242 oconf): "2 teams become one" for teams; the foot Cancel · Merge with its layers
      // icon (the design's foot has no Back: Cancel leaves the merger)
      title={t(team ? 'merge.confirmTitleTeams' : 'merge.confirmTitle', { count: ids.length })}
      subtitle={ids.map((id) => model.tree?.byId.get(id)?.unit.name ?? '').join(' + ')}
      act={{ words: t('merge.act'), onAct: actions.onMerge, held: said(t, held), busy: model.busy, icon: <Layers size={14} aria-hidden /> }}
    >
      <Problem problem={model.problem} />
      <fieldset className="fw-fs-fieldset">
        <legend className="fw-fs-b">{t('merge.keep')}</legend>
        {ids.map((id) => {
          const node = model.tree?.byId.get(id)
          if (!node) return null
          return (
            // owr-s3-26 (look Merge; prototype org.js:237 `one` — `.choice` with uPic(x, 40), <b>name</b>, <small>who leads · n people</small>,
            // the chosen one's check at its right; v2.css:856 no radio dot): the order window's choice card (owr-s3-15) with the unit's picture
            <RadioCard
              key={id}
              name="fw-fs-keep"
              value={id}
              checked={draft.keepId === id}
              selected={draft.keepId === id}
              onChange={() => actions.onKeep(id)}
              className="fw-fs-mchoice"
              title={
                <span className="fw-fs-mchoice-r">
                  <PeoplePicture source={sourceOfPicture(node.unit.name, node.unit.picture, 'team')} size="lg" nameBeside />
                  <span className="fw-fs-mchoice-t">
                    <b>{node.unit.name}</b>
                    <small>{[node.unit.leader ? t('unit.leads', { name: node.unit.leader.name }) : t('merge.noLeader'), t('head.people', { count: node.total })].join(' · ')}</small>
                  </span>
                  {draft.keepId === id ? <Check size={16} aria-hidden /> : null}
                </span>
              }
            />
          )
        })}
      </fieldset>
      <Field label={t(team ? 'merge.nameTeam' : 'merge.nameUnit')}>
        <Input size="sm" fieldClassName="fw-fs-inp" value={draft.name} maxLength={NAME_MAX} onChange={(event) => actions.onName(event.target.value)} />
      </Field>
      <span className="fw-fs-b">{t('merge.leader')}</span>
      {/* owr-s3-16 (org.js:241 `btn sm` + pFace(p, 20), v2.css:802): "Who leads it" wears the unit window's pill — the SAME pressed rule
          (structure.css `fw-fs-pill`: the primary's soft ground, line and words, 30 high, 40 on a phone) and the person's 20 px face */}
      <div className="fw-fs-pills" role="group" aria-label={t('merge.leader')}>
        {model.leaders.map((leader) => (
          <Button key={leader.employeeId} size="sm" className="fw-fs-pill" aria-pressed={draft.leaderId === leader.employeeId} onClick={() => actions.onLeader(leader.employeeId)}>
            <PeoplePicture source={{ name: leader.name, who: 'person' }} size="sm" nameBeside />
            {leader.name}
          </Button>
        ))}
        <Button size="sm" className="fw-fs-pill" aria-pressed={draft.leaderId === null} onClick={() => actions.onLeader(null)}>
          {t('unit.nobody')}
        </Button>
      </div>
      {/* owr-s3-26 (look Merge; prototype org.js:240 `.note.info`: ONE paragraph, the bold count first): the design's note (lib/note) */}
      <Note icon={<Info size={18} aria-hidden />} lead={t(team ? 'merge.movesTeam' : 'merge.movesUnit', { count: model.moves.people })}>
        {t(team ? 'merge.closedNoteTeam' : 'merge.closedNoteUnit', { count: model.moves.units })}
      </Note>
    </WindowShell>
  )
}

// ── Close ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface CloseWindowModel {
  readonly open: boolean
  readonly node: UnitNode | null
  readonly reading: boolean
  readonly blockers: readonly Words[]
  readonly busy: boolean
  readonly problem: string | null
}

export function CloseWindow({ model, onClose, onMerge, onConfirm }: { model: CloseWindowModel; onClose: () => void; onMerge: () => void; onConfirm: () => void }): ReactElement | null {
  const t = useT(STRUCTURE_NS)
  const node = model.node
  if (!node) return null
  const blocked = model.blockers.length > 0
  return (
    <WindowShell
      icon={Lock}
      tone={blocked ? 'yellow' : 'red'}
      open={model.open}
      onClose={onClose}
      title={t(blocked ? 'close.blockedTitle' : 'close.title', { name: node.unit.name })}
      act={
        model.reading
          ? null
          : blocked
            ? node.unit.parentId !== null
              ? { words: t('profile.merge'), onAct: onMerge, icon: <Layers size={14} aria-hidden /> }
              : null
            : { words: t('close.act'), onAct: onConfirm, danger: true, busy: model.busy }
      }
    >
      <Problem problem={model.problem} />
      {model.reading ? (
        <Skeleton height={48} />
      ) : blocked ? (
        <>
          <p className="fw-fs-ask">{t('close.first')}</p>
          {/* owb-ss-lm3h (prototype uclose): each thing to do first a row with the warning mark; Merge… is the window's act */}
          <ul className="fw-fs-blockers">
            {model.blockers.map((blocker) => (
              <li key={blocker.key} className="fw-fs-blocker">
                <AlertTriangle size={16} aria-hidden />
                <span>{t(blocker.key, blocker.params)}</span>
              </li>
            ))}
          </ul>
          <p className="fw-fs-quiet">{t('close.orMerge')}</p>
        </>
      ) : (
        <p className="fw-fs-ask">{t('close.kept')}</p>
      )}
    </WindowShell>
  )
}

// ── Ready-made ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ReadyMadeWindowModel {
  readonly open: boolean
  /** owb-ss-lm3h: the ready-made structure the factory has now (its preview changes nothing); null: none of the three / not known. */
  readonly inUse?: ReadyMade | null
  /** The bar says "All sites" and there are several: whose levels are set is asked first. Absent or null: the site is known. */
  readonly site?: { readonly id: string | null; readonly sites: readonly { readonly id: string; readonly name: string }[] } | null
  readonly pick: ReadyMade | null
  readonly preview: ReadyMadePreview | null
  readonly reading: boolean
  readonly busy: boolean
  readonly problem: string | null
}

const READY_ICONS: Readonly<Record<ReadyMade, typeof User>> = { OWNER_TEAMS: User, SUPERVISORS: Users, GENERAL_MANAGER: Route }

export function ReadyMadeWindow({ model, onClose, onSite, onPick, onApply }: { model: ReadyMadeWindowModel; onClose: () => void; onSite?: (id: string | null) => void; onPick: (kind: ReadyMade) => void; onApply: () => void }): ReactElement {
  const t = useT(STRUCTURE_NS)
  const locale = useLocale()
  const changes = model.preview?.rows ?? []
  const ready = model.pick !== null && model.preview !== null && !model.reading
  return (
    <WindowShell
      icon={Layers}
      tone="violet"
      open={model.open}
      onClose={onClose}
      title={t('ready.title')}
      subtitle={t('ready.subtitle')}
      act={ready && changes.length > 0 ? { words: t('ready.act'), onAct: onApply, busy: model.busy } : null}
    >
      <Problem problem={model.problem} />
      {/* owb-ss-lm3h (prototype orgtpl): each choice its icon tile (user · users · route), its words, "in use" on the one the factory has */}
      {model.site ? (
        <Field label={t('ready.site')}>
          <Select value={model.site.id ?? ''} onChange={(event) => onSite?.(event.target.value || null)}>
            <option value="">{t('ready.siteFirst')}</option>
            {model.site.sites.map((site) => (
              <option key={site.id} value={site.id}>
                {site.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {model.site?.id === null ? null : (
        <ul className="fw-fs-picks" aria-label={t('ready.choose')}>
          {READY_MADE.map((kind) => {
            const Icon = READY_ICONS[kind]
            return (
              <li key={kind}>
                <button type="button" className={`fw-fs-choice${model.pick === kind ? ' is-on' : ''}`} aria-pressed={model.pick === kind} onClick={() => onPick(kind)}>
                  <span className="fw-fs-choice-i" aria-hidden>
                    <Icon size={18} />
                  </span>
                  <span className="fw-fs-card-t">
                    <span className="fw-fs-card-name">{t(`ready.${kind}.name`)}</span>
                    <span className="fw-fs-card-sub">{t(`ready.${kind}.does`)}</span>
                  </span>
                  {model.inUse === kind ? <span className="fw-fs-ptag">{t('ready.inUse')}</span> : null}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {model.pick === null || model.problem ? null : model.reading ? (
        <Skeleton height={48} />
      ) : changes.length === 0 ? (
        // owr-s3-10 (owr-b-13 13.2; prototype org.js:266): "Nothing changes" is the design's info note with its check, not a success bar.
        <Note tone="info" icon={<Check aria-hidden />}>
          {t('ready.nothing')}
        </Note>
      ) : (
        // owr-s3-10 (org.js:266 `.note.warn`): the alert, the bold line, then the units that change.
        <Note tone="warn" icon={<AlertTriangle aria-hidden />} lead={t('ready.changes', { count: changes.length })}>
          <ul className="fw-fs-blockers">
            {changes.map((row, index) => (
              <li key={`${row.name}-${index}`}>
                <b>{row.name}</b>: {(locale === 'it' && row.wordsIt) || row.words}
              </li>
            ))}
          </ul>
        </Note>
      )}
      <p className="fw-fs-quiet">{t('ready.note')}</p>
    </WindowShell>
  )
}

// ── Edit the person · Add a person ───────────────────────────────────────────────────────────────────────────────────────────

export interface PersonWindowModel {
  readonly open: boolean
  /** owr-s3-5 step 4 (R6 B8; prototype org.js pedit "Your own facts"): the person's own text facts, typed here; absent: none read. */
  readonly ownFacts?: readonly OwnFact[]
  /** owr-s3-10: Admin › Fields & lists (a new own fact is a field made there; fields.manage); absent: no door. */
  readonly factsHref?: string | null
  /** What is typed for each own fact (by field code). */
  readonly ownTyped?: Readonly<Record<string, string>>
  /** The own facts may be written (people.employees.manage and the read's canEdit). */
  readonly ownEdit?: boolean
  /** owb-ss-lm3h: the office's role names to pick from (GET /auth/roles, roles.view); absent / empty: the role is typed. */
  readonly roles?: readonly string[] | null
  readonly name: string
  readonly draft: PersonDraft | null
  /** The phone field (the personal right). */
  readonly phone: boolean
  readonly held: Words | null
  readonly busy: boolean
  readonly problem: string | null
}

export interface PersonWindowActions {
  readonly onClose: () => void
  readonly onRole: (text: string) => void
  readonly onPhone: (text: string) => void
  readonly onSpeaks: (locale: string) => void
  readonly onSince: (day: string) => void
  readonly onSave: () => void
  /** owr-s3-5: an own fact typed (field code, words). */
  readonly onOwnFact?: (code: string, text: string) => void
}

export function PersonWindow({ model, actions }: { model: PersonWindowModel; actions: PersonWindowActions }): ReactElement | null {
  const t = useT(STRUCTURE_NS)
  const locale = useLocale()
  const draft = model.draft
  if (!draft) return null
  const speaks: readonly string[] = (SPEAKS as readonly string[]).includes(draft.locale) ? SPEAKS : [...SPEAKS, draft.locale]
  return (
    <WindowShell open={model.open} onClose={actions.onClose} icon={Pencil} tone="blue" title={t('person.editTitle')} subtitle={model.name} width={880} act={{ words: t('unit.save'), onAct: actions.onSave, held: said(t, model.held), busy: model.busy, icon: <Check size={14} aria-hidden /> }}>
      <Problem problem={model.problem} />
      <div className="fw-fs-cols">
        <section className="fw-fs-col" aria-label={t('unit.whoItIs')}>
          <h3 className="fw-fs-h3">{t('unit.whoItIs')}</h3>
          {/* owb-ss-lm3h (prototype pedit): the person's letters beside the name (the name is changed in People › Employees) */}
          {/* owr-s3-15 (D9; org.js:249-250 `.oe-top`): the name AND the role stand beside the 72 px picture, one under the other */}
          <div className="fw-fs-who">
            <span className="fw-fs-bigface">
              <PeoplePicture source={{ name: model.name, who: 'person' }} size="lg" nameBeside />
            </span>
            <div className="fw-fs-who-f">
              <span className="fw-fs-card-t">
                <span className="fw-fs-label">{t('person.name')}</span>
                <b>{model.name}</b>
              </span>
              {model.roles && model.roles.length > 0 ? (
                // owb-ss-lm3h (prototype org.js:249 "The role"): the office's roles to pick from; a role of the person's own that is not in
                // the list stays chosen. owr-s3-fin3 (finish audit row 8): "A new role…" is the profile's Role section (org.js:175), not here.
                <div className="fw-fs-field">
                  <label className="fw-fs-field">
                    <span className="fw-fs-label">{t('person.role')}</span>
                    <Select size="sm" className="fw-fs-sel" value={draft.role} onChange={(event) => actions.onRole(event.target.value)}>
                      <option value="">{t('person.noRole')}</option>
                      {[...new Set([...(draft.role && !model.roles.includes(draft.role) ? [draft.role] : []), ...model.roles])].map((name) => (
                        <option key={name} value={name}>
                          {roleName({ name }, locale)}
                        </option>
                      ))}
                    </Select>
                  </label>
                </div>
              ) : (
                <Field label={t('person.role')} hint={t('person.roleHint')}>
                  <Input size="sm" fieldClassName="fw-fs-inp" value={draft.role} maxLength={ROLE_MAX} onChange={(event) => actions.onRole(event.target.value)} />
                </Field>
              )}
            </div>
          </div>
          {model.phone ? (
            <Field label={t('person.phoneOptional')} hint={t('person.phoneHint')}>
              <Input size="sm" fieldClassName="fw-fs-inp" type="tel" inputMode="tel" value={draft.phone} maxLength={PHONE_MAX} onChange={(event) => actions.onPhone(event.target.value)} />
            </Field>
          ) : null}
        </section>
        <section className="fw-fs-col" aria-label={t('person.howWorks')}>
          <h3 className="fw-fs-h3">{t('person.howWorks')}</h3>
          {/* owr-s3-16 (org.js:252 `<div class="b">Reads and speaks</div>`) */}
          <span className="fw-fs-b">{t('facts.speaks')}</span>
          <span className="fw-fs-acts" role="group" aria-label={t('facts.speaks')}>
            {speaks.map((code) => (
              <Button key={code} size="sm" className="fw-fs-pchip" aria-pressed={draft.locale === code} onClick={() => actions.onSpeaks(code)}>
                {t(`speaks.${code}`) === `speaks.${code}` ? code.toUpperCase() : t(`speaks.${code}`)}
              </Button>
            ))}
          </span>
          <p className="fw-fs-quiet">{t('person.speaksHint')}</p>
          <div className="fw-fs-field">
            <span className="fw-fs-label" aria-hidden>
              {t('person.sinceOptional')}
            </span>
            <DateField className="fw-fs-date" value={draft.since} onChange={actions.onSince} ariaLabel={t('facts.since')} />
          </div>
        </section>
      </div>
      {model.ownFacts ? (
        // owr-s3-5 step 4 (prototype org.js pedit "Your own facts" + the line under it): the text fields Admin › Fields keeps for a
        // person, typed here (never a number: no figure about one person's work).
        // owr-s3-10 (W2-9b): the part is always there, as the design's — with no field yet it says where a fact is made, and "Add your
        // own fact" opens Admin › Fields & lists (a fact is a field there: nothing keeps a free What + Value row).
        <section className="fw-fs-own" aria-label={t('person.ownFacts')}>
          <h3 className="fw-fs-h3">{t('person.ownFacts')}</h3>
          <p className="fw-fs-quiet">{t('person.ownFactsNote')}</p>
          {model.ownFacts.length === 0 ? <p className="fw-fs-quiet">{t('person.ownFactsNone')}</p> : null}
          {model.ownFacts.map((fact) =>
            model.ownEdit ? (
              <Field key={fact.code} label={fact.label || '—'}>
                <Input size="sm" fieldClassName="fw-fs-inp" value={model.ownTyped?.[fact.code] ?? fact.value} maxLength={OWN_FACT_LIMIT} onChange={(event) => actions.onOwnFact?.(fact.code, event.target.value)} />
              </Field>
            ) : (
              <div key={fact.code} className="fw-fs-field">
                <span className="fw-fs-label">{fact.label || '—'}</span>
                <span>{fact.value || '—'}</span>
              </div>
            ),
          )}
          {model.factsHref ? (
            <span className="fw-fs-acts">
              <Button size="sm" asChild className="fw-fs-sbtn">
                <Link href={model.factsHref}>
                  <Plus size={14} aria-hidden />
                  {t('person.addOwnFact')}
                </Link>
              </Button>
            </span>
          ) : null}
        </section>
      ) : (
        <p className="fw-fs-quiet">{t('person.privacy')}</p>
      )}
    </WindowShell>
  )
}

export interface AddPersonWindowModel {
  /** People › Everybody with its window open: the person, their sign-in and their badge in one act. */
  readonly floorHref: string
  readonly open: boolean
  /** owb-ss-lm3h: the office's role names (roles.view); absent / empty: the role is typed. */
  readonly roles?: readonly string[] | null
  readonly draft: AddDraft | null
  readonly units: readonly { readonly id: string; readonly name: string; readonly depth: number }[]
  readonly held: Words | null
  readonly busy: boolean
  readonly problem: string | null
}

export interface AddPersonWindowActions {
  readonly onClose: () => void
  readonly onFirst: (text: string) => void
  readonly onLast: (text: string) => void
  readonly onRole: (text: string) => void
  readonly onUnit: (unitId: string) => void
  readonly onStart: (day: string) => void
  readonly onAdd: () => void
}

export function AddPersonWindow({ model, actions }: { model: AddPersonWindowModel; actions: AddPersonWindowActions }): ReactElement | null {
  const t = useT(STRUCTURE_NS)
  const locale = useLocale()
  const draft = model.draft
  if (!draft) return null
  return (
    <WindowShell open={model.open} onClose={actions.onClose} icon={UserCheck} tone="emerald" title={t('add.title')} subtitle={t('add.subtitle')} act={{ words: t('add.act'), onAct: actions.onAdd, held: said(t, model.held), busy: model.busy, icon: <Check size={14} aria-hidden /> }}>
      <Problem problem={model.problem} />
      {/* Who works on the floor needs a sign-in and a badge: the window that makes all of it. */}
      <p className="fw-fs-say">
        {t('add.floor')} <Link href={model.floorHref}>{t('add.floorGo')}</Link>
      </p>
      <div className="fw-fs-two">
        <Field label={t('add.first')}>
          <Input size="sm" fieldClassName="fw-fs-inp" value={draft.firstName} maxLength={NAME_MAX} onChange={(event) => actions.onFirst(event.target.value)} />
        </Field>
        <Field label={t('add.last')}>
          <Input size="sm" fieldClassName="fw-fs-inp" value={draft.lastName} maxLength={NAME_MAX} onChange={(event) => actions.onLast(event.target.value)} />
        </Field>
      </div>
      {model.roles && model.roles.length > 0 ? (
        // owb-ss-lm3h (prototype padd): the role from the office's roles, or your own word below (not needed)
        <>
          <label className="fw-fs-field">
            <span className="fw-fs-label">{t('person.role')}</span>
            <Select size="sm" className="fw-fs-sel" value={model.roles.includes(draft.role) ? draft.role : ''} onChange={(event) => actions.onRole(event.target.value)}>
              <option value="">{t('person.noRole')}</option>
              {model.roles.map((name) => (
                <option key={name} value={name}>
                  {roleName({ name }, locale)}
                </option>
              ))}
            </Select>
          </label>
          <Field label={t('add.ownRole')}>
            <Input size="sm" fieldClassName="fw-fs-inp" value={model.roles.includes(draft.role) ? '' : draft.role} maxLength={ROLE_MAX} placeholder={t('person.roleExample')} onChange={(event) => actions.onRole(event.target.value)} />
          </Field>
        </>
      ) : (
        <Field label={t('person.role')} hint={t('person.roleHint')}>
          <Input size="sm" fieldClassName="fw-fs-inp" value={draft.role} maxLength={ROLE_MAX} onChange={(event) => actions.onRole(event.target.value)} />
        </Field>
      )}
      <label className="fw-fs-field">
        <span className="fw-fs-label">{t('add.unit')}</span>
        <Select size="sm" className="fw-fs-sel" value={draft.unitId ?? ''} onChange={(event) => actions.onUnit(event.target.value)}>
          <option value="">{t('add.pickUnit')}</option>
          {model.units.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {`${'– '.repeat(unit.depth)}${unit.name}`}
            </option>
          ))}
        </Select>
      </label>
      <div className="fw-fs-field">
        <span className="fw-fs-label" aria-hidden>
          {t('facts.since')}
        </span>
        <DateField className="fw-fs-date" value={draft.startDate} onChange={actions.onStart} ariaLabel={t('facts.since')} />
      </div>
    </WindowShell>
  )
}

// ── owb-ss-lm3e → owr-s3-5 step 4: Take the person out (prototype org.js personBand "Take the person out…" / premove) ─────────────

export interface TakeOutWindowModel {
  readonly open: boolean
  readonly name: string
  /** The last working day (YYYY-MM-DD; today by default): the leaver steps need it (a design gap: the design's window has no day). */
  readonly lastDay: string
  readonly held: Words | null
  readonly busy: boolean
  readonly problem: string | null
}

export interface TakeOutWindowActions {
  readonly onClose: () => void
  readonly onLastDay: (day: string) => void
  readonly onTakeOut: () => void
}

/**
 * owr-s3-5 step 4 (R6 B7; prototype org.js `premove`): "Take <name> out?" — "The person leaves the factory. The history stays: who did what
 * is never erased. A unit that this person leads has no leader then." Take out starts TODAY's leaver steps (`POST /people/employees/:id/
 * leaving`, people.leavers.manage; law: ending employment has its own steps — the membership ends with them). Cancel · Take out (danger).
 */
export function TakeOutWindow({ model, actions }: { model: TakeOutWindowModel; actions: TakeOutWindowActions }): ReactElement {
  const t = useT(STRUCTURE_NS)
  return (
    <WindowShell open={model.open} onClose={actions.onClose} icon={X} tone="red" title={t('takeOut.title', { name: model.name })} act={{ words: t('takeOut.act'), onAct: actions.onTakeOut, held: said(t, model.held), danger: true, busy: model.busy, icon: <X size={14} aria-hidden /> }}>
      <Problem problem={model.problem} />
      <p className="fw-fs-say">{t('takeOut.body')}</p>
      <div className="fw-fs-field">
        <span className="fw-fs-label" aria-hidden>
          {t('takeOut.lastDay')}
        </span>
        <DateField className="fw-fs-date" value={model.lastDay} onChange={actions.onLastDay} ariaLabel={t('takeOut.lastDay')} />
      </div>
      <p className="fw-fs-quiet">{t('takeOut.steps')}</p>
    </WindowShell>
  )
}
