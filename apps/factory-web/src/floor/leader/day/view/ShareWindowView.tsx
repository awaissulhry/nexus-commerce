'use client'

import { ChevronDown, CircleAlert, CloudOff, Hand, Info, Check } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentToneClass } from '../../../../lib/department/model'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { PeoplePicture } from '../../../../lib/people-picture/view/PeoplePicture'
import { basketNameOf, deptOf } from '../../../basket/model'
import { BASKET_NS, BasketPic } from '../../../basket/parts'
import { DAY_NS, dayWord, type SharePerson, type ShareRow } from '../model'
import '../../../basket/basket.css'
import '../../leader.css'
import './day.css'

/** The window of a share-out: a basket a row with the name it goes to; the names open under the row. "Give all n" stays at the foot. View only. */
export interface ShareWindowModel {
  readonly open: boolean
  readonly title: string
  readonly lead: string
  readonly rows: readonly ShareRow[]
  readonly people: readonly SharePerson[]
  /** The basket whose names are open; null: none. */
  readonly picking: string | null
  readonly count: number
  readonly busy: boolean
  readonly said: string | null
  readonly online: boolean
  readonly today: string
  readonly locale: string
  readonly readAt: number
  /** Who has a basket now (after a press that was stopped). */
  readonly holder: (bundleId: string) => string | null
  /** Whose basket it is (passed on from them); null: nobody's. */
  readonly of: (row: ShareRow) => string | null
}
export type ShareWindowAction = { readonly type: 'close' } | { readonly type: 'pick'; readonly bundleId: string } | { readonly type: 'person'; readonly bundleId: string; readonly key: string } | { readonly type: 'give' }

export function ShareWindowView({ model, onAction }: { readonly model: ShareWindowModel; readonly onAction: (action: ShareWindowAction) => void }) {
  const t = useT(DAY_NS)
  const tb = useT(BASKET_NS)
  return (
    <Modal
      open={model.open}
      onClose={() => onAction({ type: 'close' })}
      title={model.title}
      size="sm"
      sheet
      className="fw-floor-dialog fw-dy-share"
      closeHeld={model.busy ? tb('homePage.loading') : null}
      footer={
        <FloorButton size="lg" variant="primary" block icon={<Hand />} heldReason={model.busy ? tb('homePage.loading') : model.count === 0 ? t('share.pickSomebody') : null} onClick={() => onAction({ type: 'give' })}>
          {t('share.give', { count: model.count })}
        </FloorButton>
      }
    >
      <ShareBody model={model} onAction={onAction} />
    </Modal>
  )
}

/** The window's body (the DS Modal draws it in a portal on the client; the tests draw the body alone). */
export function ShareBody({ model, onAction }: { readonly model: ShareWindowModel; readonly onAction: (action: ShareWindowAction) => void }) {
  const t = useT(DAY_NS)
  return (
    <div className="fw-floor-dialog-body">
      <p className="fw-dy-lead">{model.lead}</p>
      {model.said ? (
        <p role="alert" className="fw-floor-notice" data-tone="danger">
          <span className="fw-floor-inline-icon" aria-hidden="true">
            <CircleAlert />
          </span>
          {model.said}
        </p>
      ) : null}
      {model.online ? null : (
        <p role="status" className="fw-floor-notice" data-tone="warning">
          <span className="fw-floor-inline-icon" aria-hidden="true">
            <CloudOff />
          </span>
          {t('share.offline')}
        </p>
      )}
      <ul className="fw-dy-rows">
        {model.rows.map((row) => (
          <Row key={row.bundleId} row={row} model={model} onAction={onAction} />
        ))}
      </ul>
      <p className="fw-dy-note">
        <Info aria-hidden="true" />
        <span>{t('share.note')}</span>
      </p>
    </div>
  )
}

function Row({ row, model, onAction }: { readonly row: ShareRow; readonly model: ShareWindowModel; readonly onAction: (action: ShareWindowAction) => void }) {
  const t = useT(DAY_NS)
  const { basket } = row
  const name = basketNameOf(basket.code)
  const day = dayWord(basket.due, model.today)
  const to = model.people.find((person) => person.key === row.to) ?? null
  const open = model.picking === row.bundleId
  // Taken by somebody else since: the line under it says who has it.
  const of = row.stopped?.stop === 'TAKEN' ? null : model.of(row)
  const dept = deptOf(basket.step.department, model.locale)?.shortName ?? null
  const holder = row.stopped ? model.holder(row.bundleId) : null
  return (
    <li className="fw-dy-row" data-stopped={row.stopped ? 'true' : undefined}>
      <span className="fw-dy-row-line">
        <BasketPic id={basket.bundleId} code={basket.code} label={basket.label ?? null} picture={basket.picture} size="line" now={model.readAt} />
        <span className="fw-dy-row-text">
          <bdi className="fw-bk-code">{name}</bdi>
          <span className="fw-dy-row-sub" data-late={day?.today || day?.over ? 'true' : undefined}>
            {basket.toMeasure ? t('toMeasure') : basket.size ? sizeWord(basket.size, t) : null}
            {day ? <> · {day.today ? t('today') : <bdi>{day.words}</bdi>}</> : null}
          </span>
          {of || dept ? (
            <span className="fw-dy-row-sub">
              {of ? <bdi>{t('share.of', { name: of })}</bdi> : null}
              {of && dept ? ' · ' : null}
              {dept}
            </span>
          ) : null}
        </span>
        <FloorButton size="md" variant="secondary" className="fw-dy-who" aria-expanded={open} aria-label={t('share.change', { code: name, name: to ? personWord(to, t) : t('share.nobody') })} onClick={() => onAction({ type: 'pick', bundleId: row.bundleId })}>
          {to ? <PeoplePicture source={{ name: to.name }} size="sm" nameBeside /> : null}
          <bdi className="fw-dy-who-name">{to ? personWord(to, t) : t('share.nobody')}</bdi>
          <ChevronDown aria-hidden="true" className="fw-dy-who-go" />
        </FloorButton>
      </span>
      {row.stopped ? <span className="fw-dy-row-stop">{row.stopped.stop === 'TAKEN' && holder ? t('stop.TAKEN_BY', { name: holder }) : t(`stop.${row.stopped.stop}`)}</span> : null}
      {row.to !== null && row.unfit === row.to ? <span className="fw-dy-row-ask">{t('share.unfit')}</span> : null}
      {open ? (
        <span className="fw-dy-people" role="group" aria-label={t('share.whom', { code: name })}>
          {model.people.map((person) => (
            <FloorButton key={person.key} size="md" variant="secondary" className={`fw-dy-person ${person.key === row.to ? departmentToneClass('blue') : ''}`} aria-pressed={person.key === row.to} onClick={() => onAction({ type: 'person', bundleId: row.bundleId, key: person.key })}>
              {person.key === row.to ? <Check aria-hidden="true" className="fw-dy-person-on" /> : <PeoplePicture source={{ name: person.name }} size="sm" nameBeside />}
              <span className="fw-dy-person-text">
                <bdi>{personWord(person, t)}</bdi>
                {person.here ? null : <small>{t('notHere')}</small>}
              </span>
            </FloorButton>
          ))}
        </span>
      ) : null}
    </li>
  )
}

/** "Size 52"; a size that is a word of its own ("One size") stands alone. */
const sizeWord = (size: string, t: (key: string, params?: Record<string, string>) => string): string => (/\s/.test(size) ? size : t('size', { size }))

const personWord = (person: SharePerson, t: (key: string) => string): string => (person.mine ? t('you') : person.label)
