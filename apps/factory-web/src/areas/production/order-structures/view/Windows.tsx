'use client'

import { useId, type ReactElement, type ReactNode } from 'react'
import { AlertTriangle, ArrowLeftRight, ArrowRight, Check, ChevronRight, Hand, Info, Layers, List, Lock, MoreHorizontal, Plus, Route, Search, SlidersVertical, X } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, RadioCard, Select, Tag } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { Note } from '../../../../lib/note/Note'
import { sourceOfPicture } from '../../../../lib/people-picture/schema'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { TeamChip } from '../../../../lib/people-picture/view/TeamChip'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { ApiPicture } from '../../../../lib/people-picture/schema'
import type { ReadPictures } from '../../../../lib/record-picture/cache'
import { RecordPicture } from '../../../../lib/record-picture/view/RecordPicture'
import type { Department } from '../../../../lib/department/model'
import type { OrderStructure, RulePreview, RuleRow, StructureRow } from '../api'
import {
  AS_PRODUCT,
  CATEGORIES,
  FROM_TONE,
  fromTagOf,
  fromWordsOf,
  lineGroupsOf,
  linesOf,
  ORDER_STRUCTURES_NS,
  ORDER_WHY_MAX,
  previewOf,
  routeChipOf,
  routeStepsOf,
  startedOf,
  RULE_NOTE_MAX,
  STRUCTURE_NAME_MAX,
  STRUCTURE_NOTE_MAX,
  teamsNoteOf,
  tryOf,
  type OrderDraft,
  type RouteDraft,
  type RuleDraft,
  type StructureDraft,
  type Words,
} from '../model'
import { categoryWordOf, deptNamesOf, Lead, RouteFlags, summaryWordsOf, whenWordsOf } from './OrderStructuresView'
import '../order-structures.css'
import { roleNames } from '../../../../lib/role-name/role-name'

/**
 * owb-ss8 (8.3 + 8.4; design § 5zj C; prototype rules.js planModal, ruleModal, oplanModal) — the windows of Order structures, on the
 * window shell: one STRUCTURE (its name, its team(s) — the first in charge when several work together —, its office people, a note; read
 * only for whoever may not change it), one RULE (the sentence as three choices; "It fits now: n open orders"; where a new rule goes; two
 * rules for the same orders are refused), and ANOTHER STRUCTURE FOR THIS ORDER (how the rules read it, then a structure or the normal way,
 * with why). They draw; they fetch nothing.
 */

const said = (t: (key: string, params?: Words['params']) => string, words: Words | null): string | null => (words ? t(words.key, words.params) : null)

// ── one structure ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface StructureWindowModel {
  readonly open: boolean
  readonly draft: StructureDraft | null
  /** The structure as read (null: a new one). */
  readonly row: StructureRow | null
  /** The open rules in their order ("Where it is used": the rules that point to it, by number). */
  readonly rules: readonly RuleRow[]
  /** The teams it may name (the board's); undefined: being read (nothing said yet); null: could not be read (owb-ss-lm4d). */
  readonly teams: readonly { readonly id: string; readonly name: string; readonly picture: ApiPicture }[] | null | undefined
  /** The office people it may name, each with its role word (owb-ss-lm4c: the office roles' names); undefined: being read; null: could not be read. */
  readonly people: readonly { readonly id: string; readonly name: string; readonly role?: string | undefined }[] | null | undefined
  readonly manage: boolean
  readonly write: boolean
  readonly held: Words | null
  readonly busy: boolean
  readonly problem: string | null
  /** owr-s3-5 (R6 B6): the open ready-made routes, each a chip of "1 · The route" (undefined: being read; null: could not be read). */
  readonly templates?: readonly { readonly id: string; readonly name: string; readonly steps: readonly { readonly departmentId: string; readonly minutes: string | null }[] }[] | null
  /** owr-s3-5: the factory's departments (the route's steps as chips). */
  readonly departments?: readonly Department[]
}

export interface StructureWindowActions {
  readonly onClose: () => void
  readonly onName: (text: string) => void
  readonly onNote: (text: string) => void
  readonly onTeam: (teamId: string) => void
  readonly onPerson: (userId: string) => void
  readonly onSave: () => void
  readonly onCloseStructure: () => void
  readonly onCopy: () => void
  readonly onNewRule: () => void
  /** owr-s3-5: a chip of "1 · The route" (as the product says, a ready-made route). */
  readonly onRoute?: (route: RouteDraft) => void
  /** owr-s3-5: "Build the route…" / "Its own route" — the route builder for the structure. */
  readonly onBuild?: () => void
}

/** Words with ONE part in bold: the text is said with a marker in `{slot}`, then the marker becomes `bold` (rule.place "It goes to **place 4**, …"). */
export function WithBold({ text, bold }: { text: (marker: string) => string; bold: ReactNode }): ReactElement {
  const marker = '\u0000'
  const [before, after = ''] = text(marker).split(marker)
  return (
    <>
      {before}
      <b>{bold}</b>
      {after}
    </>
  )
}

/**
 * owr-s3-5 step 3 (R6 B6; prototype rules.js planModal "1 · The route") — where the steps of the structure's orders come from: **As the
 * product says** · each open ready-made route · **Its own route** (pressed, when it has its own steps) · **Build the route…** (the route
 * builder, opened for the structure). Under it the steps as department chips in their order, or the words for "as the product says". Read
 * only (no production.structures.manage): the chosen one and its steps.
 */
function RoutePart({ model, draft, actions }: { model: StructureWindowModel; draft: StructureDraft; actions: StructureWindowActions }): ReactElement {
  const t = useT(ORDER_STRUCTURES_NS)
  const route = draft.route
  const chip = routeChipOf(route)
  const steps = routeStepsOf(route)
  // A ready-made route closed since it was chosen: it stays chosen (the list offers only the open ones).
  const keptName = route.kind === 'TEMPLATE' && !(model.templates ?? []).some((tpl) => tpl.id === route.templateId) ? route.name : null
  const pick = (on: boolean, key: string, words: string, onPress: () => void, title?: string) => (
    <Button key={key} size="sm" className="fw-ostr-pick" variant={on ? 'tonal' : 'secondary'} aria-pressed={on} title={title} disabled={model.busy} onClick={onPress}>
      {words}
    </Button>
  )
  return (
    <div className="fw-ostr-part">
      <span className="fw-ostr-label">{t('structure.steps')}</span>
      {model.manage ? (
        <div className="fw-ostr-pills" role="group" aria-label={t('structure.steps')}>
          {pick(chip === 'PRODUCT', 'product', t('structure.asProduct'), () => actions.onRoute?.(AS_PRODUCT))}
          {(model.templates ?? []).map((tpl) => pick(chip === `TEMPLATE:${tpl.id}`, tpl.id, tpl.name, () => actions.onRoute?.({ kind: 'TEMPLATE', templateId: tpl.id, name: tpl.name, steps: tpl.steps })))}
          {keptName !== null ? pick(true, 'kept', keptName, () => undefined) : null}
          {route.kind === 'OWN' ? pick(true, 'own', t('structure.ownRoute'), () => actions.onBuild?.(), t('structure.openBuilder')) : null}
          <Button size="sm" disabled={model.busy} onClick={() => actions.onBuild?.()}>
            <SlidersVertical size={14} aria-hidden />
            {t('structure.build')}
          </Button>
          {model.templates === null ? <span className="fw-ostr-sub">{t('structure.templatesUnread')}</span> : null}
        </div>
      ) : (
        <span className="fw-ostr-pills">
          <Tag tone="info" className="fw-ostr-chip fw-ostr-chosen">
            {route.kind === 'PRODUCT' ? t('structure.asProduct') : route.kind === 'TEMPLATE' ? route.name : t('structure.ownRoute')}
          </Tag>
        </span>
      )}
      <RouteFlags big steps={steps} departments={model.departments} empty={<span className="fw-ostr-sub">{t('structure.stepsHint')}</span>} />
    </div>
  )
}

export function StructureWindow({ model, actions }: { model: StructureWindowModel; actions: StructureWindowActions }): ReactElement | null {
  const t = useT(ORDER_STRUCTURES_NS)
  const locale = useLocale()
  const draft = model.draft
  if (!draft) return null
  const row = model.row
  // owr-s3-16 (D4; prototype rules.js:155 `ends`, :167-168): an open structure's other doors. On a PC the foot reads
  // Close this structure · Copy ‖ New rule with it… · Cancel · Save the structure (the frame's `more` and its place `before`). On a phone
  // the design's foot holds Save and Cancel only, and the three stand at the END of the body in one row that wraps (`fw-ostr-mend`,
  // q-office.css:128). Both places are drawn; the stylesheet shows ONE of them (`fw-ostr-foot-pc` goes on a phone, `fw-ostr-mend` on a PC).
  const closeCopy = (place?: string) =>
    row && model.manage ? (
      <>
        <Button size="sm" className={place} onClick={actions.onCloseStructure}>
          <Lock size={14} aria-hidden />
          {t('structure.close')}
        </Button>
        <Button size="sm" className={place} onClick={actions.onCopy}>
          <Plus size={14} aria-hidden />
          {t('structure.copy')}
        </Button>
      </>
    ) : undefined
  const newRule = (place?: string) =>
    row && model.write ? (
      <Button size="sm" className={place} onClick={actions.onNewRule}>
        <List size={14} aria-hidden />
        {t('structure.newRule')}
      </Button>
    ) : undefined
  const teamsById = new Map((model.teams ?? []).map((team) => [team.id, team]))
  const using = row ? model.rules.filter((rule) => rule.structure.id === row.id) : []
  const ruleNo = (rule: RuleRow) => model.rules.indexOf(rule) + 1
  const dis = !model.manage
  return (
    <WindowShell
      open={model.open}
      onClose={actions.onClose}
      title={row ? t('structure.title', { name: row.name }) : t('structure.newTitle')}
      width={860} // owr-s3-13 (owr-b-18 18.1; prototype rules.js:141/157/190 modalShell `wide`, v2.css:408): the design's 860
      icon={SlidersVertical}
      tone="violet"
      act={model.manage ? { words: t(row ? 'structure.save' : 'structure.add'), onAct: actions.onSave, held: said(t, model.held), busy: model.busy, icon: <Check size={14} aria-hidden /> } : null}
      more={closeCopy('fw-ostr-foot-pc')}
      before={newRule('fw-ostr-foot-pc')}
    >
      {model.problem ? <Banner tone="danger" title={t(model.problem)} /> : null}
      {model.manage ? null : (
        // owr-s3-10 (owr-b-13 13.2; prototype rules.js:157 `.note.info`): the lock, "You read this structure." in bold, then the rest.
        <Note tone="info" icon={<Lock aria-hidden />}>
          <Lead text={t('structure.readOnly')} lead={t('structure.readOnlyLead')} />
        </Note>
      )}
      <Field label={t('structure.name')}>
        <Input size="sm" fieldClassName="fw-ostr-inp" value={draft.name} maxLength={STRUCTURE_NAME_MAX} placeholder={t('structure.nameHint')} disabled={dis} onChange={(event) => actions.onName(event.target.value)} />
      </Field>
      <RoutePart model={model} draft={draft} actions={actions} />
      <div className="fw-ostr-part">
        <span className="fw-ostr-label">{t('structure.teamsLabel')}</span>
        {model.manage ? (
          <div className="fw-ostr-pills" role="group" aria-label={t('structure.teamsLabel')}>
            {(model.teams ?? []).map((team) => {
              const on = draft.teamIds.includes(team.id)
              return (
                <Button key={team.id} size="sm" className="fw-ostr-pick" variant={on ? 'tonal' : 'secondary'} aria-pressed={on} onClick={() => actions.onTeam(team.id)}>
                  <PeoplePicture source={sourceOfPicture(team.name, team.picture, 'team')} size="sm" nameBeside />
                  {team.name}
                  {on && draft.teamIds[0] === team.id && draft.teamIds.length > 1 ? <small className="fw-ostr-pick-s">{t('structure.inCharge')}</small> : null}
                </Button>
              )
            })}
            {model.teams === null ? <span className="fw-ostr-sub">{t('structure.teamsUnread')}</span> : null}
          </div>
        ) : (
          <span className="fw-ostr-chips">
            {row?.teams.length ? row.teams.map((team) => <TeamChip key={team.id} team={sourceOfPicture(team.name, teamsById.get(team.id)?.picture ?? team.picture, 'team')} />) : <span className="fw-ostr-sub">{t('structures.noTeam')}</span>}
          </span>
        )}
        <span className="fw-ostr-sub">{t(teamsNoteOf(draft).key)}</span>
      </div>
      <div className="fw-ostr-part">
        <span className="fw-ostr-label">{t('structure.peopleLabel')}</span>
        {model.manage ? (
          <div className="fw-ostr-pills" role="group" aria-label={t('structure.peopleLabel')}>
            {(model.people ?? []).map((person) => {
              const on = draft.peopleIds.includes(person.id)
              return (
                <Button key={person.id} size="sm" className="fw-ostr-pick" variant={on ? 'tonal' : 'secondary'} aria-pressed={on} onClick={() => actions.onPerson(person.id)}>
                  <PeoplePicture source={sourceOfPicture(person.name, null, 'person')} size="sm" nameBeside />
                  {person.name}
                  {person.role ? <small className="fw-ostr-pick-s">{roleNames(person.role, locale)}</small> : null}
                </Button>
              )
            })}
            {model.people === null ? <span className="fw-ostr-sub">{t('structure.peopleUnread')}</span> : null}
          </div>
        ) : row?.people.length ? (
          <span className="fw-ostr-chips">
            {row.people.map((person) => (
              <Tag key={person.userId} tone="info" className="fw-ostr-chip">
                <PeoplePicture source={sourceOfPicture(person.name, null, 'person')} size="sm" nameBeside />
                {person.name}
                {person.role ? <small className="fw-ostr-pick-s">{roleNames(person.role, locale)}</small> : null}
              </Tag>
            ))}
          </span>
        ) : (
          <span className="fw-ostr-sub">{t('structure.noPeople')}</span>
        )}
        <span className="fw-ostr-sub">{t('structure.peopleHint')}</span>
      </div>
      <Field label={t('structure.note')}>
        <Input size="sm" fieldClassName="fw-ostr-inp" value={draft.note} maxLength={STRUCTURE_NOTE_MAX} placeholder={t('structure.noteHint')} disabled={dis} onChange={(event) => actions.onNote(event.target.value)} />
      </Field>
      {row ? (
        <div className="fw-ostr-box">
          <span className="fw-ostr-box-h">
            <Search size={15} aria-hidden />
            {t('structure.whereUsed')}
          </span>
          <p className="fw-ostr-box-p">
            {using.length ? t('structure.usedBy', { count: using.length, list: using.map((rule) => t('structure.usedRule', { n: ruleNo(rule), when: whenWordsOf(t, rule) })).join(', ') }) : t('structure.noRule')}
            {row.openOrders ? (
              <>
                {' '}
                {row.openOrders.count ? (
                  <WithBold text={(marker) => t('structure.follows', { count: row.openOrders!.count, what: marker, orders: row.openOrders!.orders.slice(0, 4).map((order) => order.number).join(', ') })} bold={t('rules.fits', { count: row.openOrders.count })} />
                ) : (
                  t('structure.noOrder')
                )}
              </>
            ) : null}
          </p>
          <span className="fw-ostr-lock fw-ostr-sub">
            <Lock size={13} aria-hidden />
            {t('structure.keptNote')}
          </span>
        </div>
      ) : null}
      {row && (model.manage || model.write) ? (
        <div className="fw-ostr-mend">
          {closeCopy()}
          {newRule()}
        </div>
      ) : null}
    </WindowShell>
  )
}

// ── one rule ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface RuleWindowModel {
  readonly open: boolean
  readonly draft: RuleDraft | null
  readonly rule: RuleRow | null
  readonly ruleNo: number
  readonly structures: readonly StructureRow[]
  readonly customers: readonly { readonly id: string; readonly name: string }[] | null
  /** Where a new rule goes (1-based), how many open rules there are, and the rule it goes above (null: the last place). */
  readonly place: number
  readonly total: number
  readonly under: RuleRow | null
  /** "Open the structure ›" is offered (the page's door). */
  readonly openStructure: boolean
  readonly manageStructures: boolean
  readonly held: Words | null
  readonly busy: boolean
  readonly problem: string | null
  /** owr-s3-5 G5 (walk 122): what the rule as drafted does now — undefined: being read; null: could not be read (the old sentence stays). */
  readonly preview?: RulePreview | null
  /** owr-s3-5: the factory's departments (the chosen structure's route by its steps' names, as the prototype's planSum). */
  readonly departments?: readonly Department[] | undefined
}

export interface RuleWindowActions {
  readonly onClose: () => void
  readonly onParty: (partyId: string | null) => void
  readonly onCategory: (category: string | null) => void
  readonly onStructure: (structureId: string | null) => void
  readonly onNote: (text: string) => void
  readonly onSave: () => void
  readonly onCloseRule: () => void
  readonly onOpenStructure: (structureId: string) => void
}

export function RuleWindow({ model, actions }: { model: RuleWindowModel; actions: RuleWindowActions }): ReactElement | null {
  const t = useT(ORDER_STRUCTURES_NS)
  const draft = model.draft
  if (!draft) return null
  const open = model.structures.filter((row) => !row.closed)
  const chosen = model.structures.find((row) => row.id === draft.structureId) ?? null
  const customers = model.customers ?? []
  const known = draft.partyId === null || customers.some((party) => party.id === draft.partyId)
  const same = model.held?.key === 'rule.held.same' ? Number(model.held.params?.n ?? 0) : 0
  // owr-s3-17 (prototype rules.js:148-149): an open rule's other door, "Close this rule". On a PC it stands at the foot's left (the
  // frame's `more`); on a phone the design's foot holds Save and Cancel only and the door stands at the END of the body (`qo-mend`). The
  // SAME two classes as the structure window (owr-s3-16): both places are drawn, the stylesheet shows ONE of them.
  const closeRule = (place?: string) =>
    model.rule ? (
      <Button size="sm" className={place} onClick={actions.onCloseRule}>
        <Lock size={14} aria-hidden />
        {t('rule.close')}
      </Button>
    ) : undefined
  return (
    <WindowShell
      open={model.open}
      onClose={actions.onClose}
      title={model.rule ? t('rule.title', { n: model.ruleNo }) : t('rule.newTitle')}
      width={860} // owr-s3-13 (owr-b-18 18.1; prototype rules.js:141/157/190 modalShell `wide`, v2.css:408): the design's 860
      icon={SlidersVertical}
      tone="violet"
      act={{ words: t(model.rule ? 'rule.save' : 'rule.add'), onAct: actions.onSave, held: said(t, model.held), busy: model.busy, icon: <Check size={14} aria-hidden /> }}
      more={closeRule('fw-ostr-foot-pc')}
    >
      {model.problem ? <Banner tone="danger" title={t(model.problem)} /> : null}
      <div className="fw-ostr-sentence">
        <div className="fw-ostr-sentence-r">
          <span>{t('rule.whenCustomer')}</span>
          <Select size="sm" value={draft.partyId ?? ''} aria-label={t('rule.customerLabel')} onChange={(event) => actions.onParty(event.target.value || null)}>
            <option value="">{t('rule.anyCustomer')}</option>
            {known ? null : <option value={draft.partyId ?? ''}>{model.rule?.party?.name ?? t('rule.thisCustomer')}</option>}
            {customers.map((party) => (
              <option key={party.id} value={party.id}>
                {party.name}
              </option>
            ))}
          </Select>
          <span>{t('rule.andIsCategory')}</span>
          <Select size="sm" value={draft.category ?? ''} aria-label={t('rule.categoryLabel')} onChange={(event) => actions.onCategory(event.target.value || null)}>
            <option value="">{t('rule.anyCategoryChip')}</option>
            {CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {categoryWordOf(t, category)}
              </option>
            ))}
          </Select>
        </div>
        <div className="fw-ostr-sentence-r">
          <span className="fw-ostr-to">
            <ArrowRight size={16} aria-hidden />
            {t('rule.handleAs')}
          </span>
          <Select size="sm" value={draft.structureId ?? ''} aria-label={t('rule.structureLabel')} onChange={(event) => actions.onStructure(event.target.value || null)}>
            {chosen ? null : <option value="">{t('rule.pickStructure')}</option>}
            {open.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {chosen ? (
        <div className="fw-ostr-res is-violet">
          <Layers size={18} aria-hidden />
          <span>
            <b>{chosen.name}</b>
            <small>{summaryWordsOf(t, chosen, deptNamesOf(model.departments))}</small>
          </span>
          {model.openStructure ? (
            <Button size="sm" onClick={() => actions.onOpenStructure(chosen.id)}>
              {t('rule.openStructure')}
              <ChevronRight size={14} aria-hidden />
            </Button>
          ) : null}
        </div>
      ) : (
        // owr-s3-10 (owr-b-13 13.2; prototype rules.js:142 `.note.warn`): the alert, "Choose a structure." in bold, then the rest.
        <Note tone="warn" icon={<AlertTriangle aria-hidden />} lead={t('rule.chooseStructure')}>
          {t(model.manageStructures ? 'rule.makeOneFirst' : 'rule.managerMakes')}
        </Note>
      )}
      {same ? (
        // rules.js:143 (`dup`): the same warn note.
        <Note tone="warn" icon={<AlertTriangle aria-hidden />} lead={t('rule.sameTitle', { n: same })}>
          {t('rule.sameBody')}
        </Note>
      ) : null}
      {chosen && !same ? <DoesNow model={model} /> : null}
      <Field label={t('rule.note')}>
        <Input size="sm" fieldClassName="fw-ostr-inp" value={draft.note} maxLength={RULE_NOTE_MAX} placeholder={t('rule.noteHint')} onChange={(event) => actions.onNote(event.target.value)} />
      </Field>
      {model.rule ? <div className="fw-ostr-mend">{closeRule()}</div> : null}
    </WindowShell>
  )
}

/**
 * owr-s3-5 step 3 — "What this rule does now" (walk 122, PL-walks G5; prototype rules.js ruleModal): "It fits **3 open orders** (4 lines):
 * SO-…." (or "No open order fits it now. It waits for the next order."), a NEW rule's place ("It goes to **place 2**, above …"), then the
 * lines that change their structure ("SO-… · line: The normal way → **Club jackets**", five, "and n more") or "No open order changes its
 * structure.", and the lock line. Before the read answers (or when it failed), the rule's own count as before.
 */
function DoesNow({ model }: { model: RuleWindowModel }): ReactElement {
  const t = useT(ORDER_STRUCTURES_NS)
  const said = previewOf(model.preview)
  const nameOf = (side: { readonly name: string | null }) => side.name ?? t('rules.normalWay')
  const fits = said ? (
    said.fits ? (
      <WithBold text={(marker) => t('rule.fitsLines', { what: marker, lines: t('rule.lines', { count: said.lines }), orders: said.orders.join(', ') + (said.moreOrders ? '…' : '') })} bold={t('rules.fits', { count: said.fits })} />
    ) : (
      t('rule.fitsNone')
    )
  ) : model.rule ? (
    model.rule.fitsNow.count ? (
      <WithBold text={(marker) => t('rule.fitsWhat', { what: marker, orders: model.rule!.fitsNow.orders.slice(0, 4).map((order) => order.number).join(', ') })} bold={t('rules.fits', { count: model.rule.fitsNow.count })} />
    ) : (
      t('rule.fitsNone')
    )
  ) : model.preview === undefined ? (
    t('rule.reading')
  ) : null
  const place = model.rule ? null : model.under ? (
    <WithBold text={(marker) => t('rule.place', { place: marker, when: whenWordsOf(t, model.under!) })} bold={t('rule.placeN', { n: model.place })} />
  ) : (
    <WithBold text={(marker) => t('rule.placeLast', { place: marker })} bold={t('rule.placeN', { n: model.place })} />
  )
  return (
    <div className="fw-ostr-box">
      <span className="fw-ostr-box-h">
        <Search size={15} aria-hidden />
        {t('rule.doesNow')}
      </span>
      <p className="fw-ostr-box-p">
        {fits}
        {fits && place ? ' ' : null}
        {place}
      </p>
      {said ? (
        said.changes.length > 0 ? (
          <div className="fw-ostr-diff">
            {said.changes.map((change) => (
              <div key={`${change.orderId}-${change.lineId}`} className="fw-ostr-diff-r">
                <ArrowLeftRight size={14} aria-hidden />
                <span>
                  <b>{change.orderNumber}</b> · {change.label}: {nameOf(change.from)} → <b>{nameOf(change.to)}</b>
                </span>
              </div>
            ))}
            {said.moreChanges > 0 ? <span className="fw-ostr-sub">{t('rule.moreChanges', { count: said.moreChanges })}</span> : null}
          </div>
        ) : (
          <p className="fw-ostr-sub fw-ostr-nochange">{t('rule.noChange')}</p>
        )
      ) : null}
      <span className="fw-ostr-lock fw-ostr-sub">
        <Lock size={13} aria-hidden />
        {t('rule.keptNote')}
      </span>
    </div>
  )
}

// ── another structure for this order ─────────────────────────────────────────────────────────────────────────────────────────

export interface OrderWindowModel {
  readonly open: boolean
  readonly read: OrderStructure | null
  readonly draft: OrderDraft | null
  readonly structures: readonly StructureRow[] | null
  /** The open rules in their order (each line's rule number and its "when"). */
  readonly rules: readonly RuleRow[]
  /** With the right and before the first print: choose another structure; else the window only reads ("How the rules read this order"). */
  readonly may: boolean
  /** "Make a rule for <customer>…" is offered (the owner and sales: they write rules). */
  readonly makeRule: boolean
  readonly held: Words | null
  readonly busy: boolean
  readonly problem: string | null
  /** The order's picture (owb-ss-lm4e: the base's batch read, lib/record-picture); none: its placeholder. */
  readonly readPictures?: ReadPictures | null
}

export interface OrderWindowActions {
  readonly onClose: () => void
  readonly onPick: (structureId: string | null) => void
  readonly onWhy: (text: string) => void
  readonly onSave: () => void
  /** "Make a rule for <customer>…": the rule window, with the customer, the one category and the chosen structure. */
  readonly onMakeRule: (preset: { readonly partyId: string; readonly category: string | null; readonly structureId: string | null }) => void
}

export function OrderStructureWindow({ model, actions }: { model: OrderWindowModel; actions: OrderWindowActions }): ReactElement | null {
  const t = useT(ORDER_STRUCTURES_NS)
  // Every hook before the first return (owb-ss-lm4d: a hook after it broke the page as the window opened — React #310).
  const to = useT('orders')
  const handId = useId()
  const read = model.read
  const draft = model.draft
  if (!read || !draft) return null
  const started = startedOf(read)
  const lines = linesOf(read)
  const open = (model.structures ?? []).filter((row) => !row.closed)
  const groups = lineGroupsOf(read)
  const byHand = read.byHand
  const handName = byHand ? (byHand.structureId ? ((model.structures ?? []).find((row) => row.id === byHand.structureId)?.name ?? read.lines.find((line) => line.structure?.id === byHand.structureId)?.structure?.name ?? '') : t('rules.normalWay')) : ''
  const choice = (id: string | null, name: string, sub: string) => (
    <RadioCard
      key={id ?? 'normal'}
      name="fw-os-order"
      value={id ?? ''}
      checked={draft.structureId === id}
      selected={draft.structureId === id}
      onChange={() => actions.onPick(id)}
      className="fw-ostr-ochoice"
      title={
        // owr-s3-10 (R-125; prototype rules.js oplan choices): the icon tile at the left of both lines — the name, the line under it.
        // owr-s3-15 (D5; rules.js:189 opt, v2.css:856-858 `.choice`, `.ch-i`): the tile's 17 px icon; the chosen one says so with a check.
        <span className="fw-ostr-choice">
          <span className="fw-ostr-choice-i">{id ? <Layers size={17} aria-hidden /> : <Route size={17} aria-hidden />}</span>
          <span className="fw-ostr-choice-t">
            <b>{name}</b>
            <small>{sub}</small>
          </span>
          {draft.structureId === id ? <Check size={16} aria-hidden /> : null}
        </span>
      }
    />
  )
  return (
    <WindowShell
      open={model.open}
      onClose={actions.onClose}
      title={t(model.may ? 'order.windowTitle' : 'order.readTitle')}
      width={860} // owr-s3-13 (owr-b-18 18.1; prototype rules.js:141/157/190 modalShell `wide`, v2.css:408): the design's 860
      icon={SlidersVertical}
      tone="violet"
      act={model.may ? { words: t('order.use'), onAct: actions.onSave, held: said(t, model.held), busy: model.busy, icon: <Check size={14} aria-hidden /> } : null}
    >
      {model.problem ? <Banner tone="danger" title={t(model.problem)} /> : null}
      {read.order ? (
        <div className="fw-ostr-ohead">
          <RecordPicture source="order" recordId={read.orderId} number={read.order.number} size="lineLarge" read={model.readPictures ?? null} />
          <span className="fw-ostr-ohead-t">
            <b>{read.order.subject ? `${read.order.number} · ${read.order.subject}` : read.order.number}</b>
            <span className="fw-ostr-sub">
              {read.order.party.name} · {to(`status.${read.order.status}`)}
            </span>
          </span>
        </div>
      ) : null}
      <span className="fw-ostr-olabel">{t(started ? 'order.startedWith' : 'order.howRead')}</span>
      {groups && read.order ? (
        groups.map((group) => {
          const answer = tryOf(model.rules, { partyId: read.order!.party.id, category: group.category })
          const first = group.lines[0]!
          return (
            <div key={group.category ?? 'none'} className="fw-ostr-group">
              <span className="fw-ostr-group-h">
                {/* owb-ss-lm4g: a held address needs its picture row, or the part stays in its "reading" face and never draws it */}
                <RecordPicture source="order" recordId={`${read.orderId}:${first.salesOrderLineId}`} number={first.label} size="log" picture={first.picture ? { styleId: '', styleCode: '', styleName: first.label, fileId: null, small: true } : null} held={first.picture ?? null} read={null} />
                <b>{group.category ? categoryWordOf(t, group.category) : t('order.noCategory')}</b>
                <span className="fw-ostr-sub">{group.lines.length === 1 ? first.label : t('order.lines', { count: group.lines.length })}</span>
              </span>
              {started ? (
                <div className="fw-ostr-res">
                  <Lock size={18} aria-hidden />
                  <span>
                    <b>{first.structure?.name ?? t('rules.normalWay')}</b>
                    <small>{t(first.kept ? 'order.keptSince' : 'order.startedBefore')}</small>
                  </span>
                </div>
              ) : (
                <ul className="fw-ostr-trace">
                  {answer.rows.map(({ rule, reason }, index) => (
                    <li key={rule.id} className={reason === 'wins' ? 'is-hit' : undefined}>
                      {reason === 'wins' ? <Check size={14} aria-hidden /> : <X size={14} aria-hidden />}
                      <span className="fw-ostr-no">{index + 1}</span>
                      <span className="fw-ostr-grow">{whenWordsOf(t, rule)}</span>
                      <small>{reason === 'wins' ? t('order.fitsTo', { name: rule.structure.name }) : t(`try.why.${reason}`)}</small>
                    </li>
                  ))}
                  {answer.winner ? null : (
                    <li className="is-hit">
                      <Check size={14} aria-hidden />
                      <span className="fw-ostr-no">
                        <MoreHorizontal size={12} aria-hidden />
                      </span>
                      <span className="fw-ostr-grow">{t('rules.everythingElse')}</span>
                      <small>{t('order.toNormal')}</small>
                    </li>
                  )}
                </ul>
              )}
            </div>
          )
        })
      ) : (
        <ul className="fw-ostr-lines is-boxed">
          {lines.map((line) => {
            const rule = line.rule ? (model.rules.find((each) => each.id === line.rule!.id) ?? null) : null
            const from = fromWordsOf(line, rule ? model.rules.indexOf(rule) + 1 : 0, rule ? whenWordsOf(t, rule) : null)
            return (
              <li key={line.salesOrderLineId}>
                <span className="fw-ostr-grow">
                  <b className="fw-ostr-line-l">{line.label}</b>
                  <small className="fw-ostr-sub">
                    {line.structure?.name ?? t('rules.normalWay')} — {t(from.key, from.params)}
                  </small>
                </span>
                <Tag tone={FROM_TONE[line.from]}>{t(fromTagOf(line))}</Tag>
              </li>
            )
          })}
        </ul>
      )}
      {byHand && !started ? (
        <Banner tone="warning" icon={<Hand size={16} aria-hidden />}>
          <b>{t('order.notRules')}</b> {t(byHand.why ? 'order.choseWhy' : 'order.chose', { by: byHand.by, name: handName, why: byHand.why })}
        </Banner>
      ) : null}
      {model.may ? (
        <>
          {/* owr-s3-17 (look re-shoot 4, R4-1; prototype rules.js:193 `<div class="b" style="margin:14px 0 6px">` then `<div class="choices">`):
              the heading is a part of the body of its own, as the design's — it starts at the body's left edge and keeps the design's
              space to the first card. The group of choices is named by it. */}
          <span id={handId} className="fw-ostr-olabel is-hand">
            {t('order.byHand')}
          </span>
          <fieldset className="fw-ostr-fieldset" aria-labelledby={handId}>
            {open.map((row) => choice(row.id, row.name, summaryWordsOf(t, row)))}
            {choice(null, t('rules.normalWay'), t('rules.normalWayShort'))}
          </fieldset>
          <Field label={t('order.why')} className="fw-ostr-why">
            <Input size="sm" fieldClassName="fw-ostr-inp" value={draft.why} maxLength={ORDER_WHY_MAX} placeholder={t('order.whyHint')} onChange={(event) => actions.onWhy(event.target.value)} />
          </Field>
          {model.makeRule && read.order ? (
            <span className="fw-ostr-lock fw-ostr-sub fw-ostr-always">
              <Info size={13} aria-hidden />
              {t('order.always')}
              <Button size="sm" onClick={() => actions.onMakeRule({ partyId: read.order!.party.id, category: groups && groups.length === 1 ? groups[0]!.category : null, structureId: draft.structureId ?? null })}>
                <List size={14} aria-hidden />
                {t('order.makeRule', { name: read.order.party.name })}
              </Button>
            </span>
          ) : null}
        </>
      ) : started ? null : (
        <span className="fw-ostr-lock fw-ostr-sub fw-ostr-who">
          <Lock size={13} aria-hidden />
          {t('order.whoChooses')}
        </span>
      )}
    </WindowShell>
  )
}
