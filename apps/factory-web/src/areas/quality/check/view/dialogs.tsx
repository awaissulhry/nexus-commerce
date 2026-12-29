'use client'

import { Banner, Field } from '@nexus/ui/components'
import { Button, FilterChip, Input, Radio, Select } from '@nexus/ui/primitives'
import { FAULT_WORDS } from '@nexus/factory-domain/quality/final/tiles'
import { departmentOfAnswer } from '../../../../lib/department/model'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { basketNameOf } from '../../../../lib/production/basket-name'
import { backMoves, backStepsOf, CHECK_NS, faulted, onePerOrder, pointsOf } from '../model'
import { usePointWords } from './CheckPane'
import type { OnAction, QualityCheckModel } from './model'
import { sized } from '../../../../lib/size'

/**
 * "Not good…" on a group: which piece (when several are chosen) and which point. A small point may then pass with a few words, written in
 * the pane; a point the law asks, or one of the step's own, cannot: the only way from here is back to who mends it.
 */
export function NotGoodDialog({ model, onAction }: { readonly model: QualityCheckModel; readonly onAction: OnAction }) {
  const t = useT(CHECK_NS)
  const wordsOf = usePointWords()
  const state = model.notGood
  const baskets = model.baskets.value ?? []
  const rows = (model.checks.value?.waiting ?? []).filter((row) => model.chosen.includes(row.bundleId))
  const points = pointsOf(baskets).filter((point) => point.group === state?.group)
  const point = points.find((member) => member.key === state?.key) ?? null
  const row = rows.find((member) => member.bundleId === state?.bundleId) ?? null
  const mayPass = point?.soft === true && baskets.every((basket) => basket.check?.rights?.mayOverFault === true)
  const pick = !row ? t('held.pickPiece') : !point ? t('held.pickPoint') : null
  const close = () => onAction({ type: 'notGood', state: null })
  return (
    <Modal
      open={state !== null}
      onClose={close}
      size="sm"
      sheet
      title={state ? t('notGoodTitle', { group: t(`group.${state.group}`) }) : ''}
      footer={
        <>
          <Button onClick={close}>{t('cancel')}</Button>
          <Button heldReason={pick} onClick={() => row && point && onAction({ type: 'back', state: { bundleIds: [row.bundleId], word: null, note: t('notGoodNote', { group: t(`group.${point.group}`), point: wordsOf(point) }), step: null } })}>
            {t('sendBack')}
          </Button>
          {point && !mayPass ? null : (
            <Button variant="primary" heldReason={pick} onClick={() => row && point && onAction({ type: 'draft', draft: faulted(model.draft, row.bundleId, point.key, '') })}>
              {t('passWithWord')}
            </Button>
          )}
        </>
      }
    >
      {state ? (
        <div className="fw-qc-form">
          {rows.length > 1 ? (
            <fieldset>
              <legend>{t('whichPiece')}</legend>
              {rows.map((member) => (
                <Radio key={member.bundleId} name="fw-qc-piece" label={`${basketNameOf(member.code)} · ${sized(member.size)}`} checked={state.bundleId === member.bundleId} onChange={() => onAction({ type: 'notGood', state: { ...state, bundleId: member.bundleId } })} />
              ))}
            </fieldset>
          ) : null}
          <fieldset>
            <legend>{t('whichPoint')}</legend>
            {points.map((member) => (
              <Radio key={member.key} name="fw-qc-point" label={wordsOf(member)} checked={state.key === member.key} onChange={() => onAction({ type: 'notGood', state: { ...state, key: member.key } })} />
            ))}
          </fieldset>
          {point ? <p role="status">{t(mayPass ? 'mayPass' : point.soft ? 'mayPassOther' : 'mustBeGood')}</p> : null}
        </div>
      ) : null}
    </Modal>
  )
}

/** "Not good: send back…": one word (or a few of one's own), and the department it goes to: the one just before, unless another is picked. */
export function SendBackDialog({ model, onAction }: { readonly model: QualityCheckModel; readonly onAction: OnAction }) {
  const t = useT(CHECK_NS)
  const locale = useLocale()
  const state = model.back
  const rows = (model.checks.value?.waiting ?? []).filter((row) => state?.bundleIds.includes(row.bundleId))
  const orders = new Set(rows.map((row) => row.workOrderId))
  const baskets = onePerOrder((model.baskets.value ?? []).filter((basket) => orders.has(basket.basket.workOrderId)))
  const steps = baskets.length === 1 ? backStepsOf(baskets[0]!) : []
  const nameOf = (step: (typeof steps)[number]) => (step.department ? departmentOfAnswer(step.department, locale).name : step.name)
  const word = state?.word !== null || (state?.note.trim().length ?? 0) > 0
  const held = model.busy ? t('held.busy') : backMoves(rows, baskets, state?.step ?? null).length === 0 ? t('held.noStep') : word ? null : t('held.word')
  const close = () => (model.busy ? undefined : onAction({ type: 'back', state: null }))
  return (
    <Modal
      open={state !== null}
      onClose={close}
      size="sm"
      sheet
      title={t('sendBackTitle')}
      closeHeld={model.busy ? t('held.busy') : null}
      footer={
        <>
          <Button onClick={close}>{t('cancel')}</Button>
          <Button variant="primary" heldReason={held} onClick={() => onAction({ type: 'sendBack' })}>
            {t('sendBackDo')}
          </Button>
        </>
      }
    >
      {state ? (
        <div className="fw-qc-form">
          {model.notice?.tone === 'danger' ? <Banner tone="danger" title={t(model.notice.key, model.notice.params)} /> : null}
          <p>{t('sendBackWhat', { count: rows.length, pieces: rows.map((row) => basketNameOf(row.code)).join(', ') })}</p>
          <div className="fw-qc-words" role="group" aria-label={t('whatIsWrong')}>
            {FAULT_WORDS.map((fault) => (
              <FilterChip key={fault.code} size="md" pressed={state.word === fault.words.en} onClick={() => onAction({ type: 'back', state: { ...state, word: state.word === fault.words.en ? null : fault.words.en } })}>
                {fault.words[locale === 'it' ? 'it' : 'en']}
              </FilterChip>
            ))}
          </div>
          <Field label={t('ownWords')} hint={t('ownWordsHint')}>
            <Input value={state.note} maxLength={400} onChange={(event) => onAction({ type: 'back', state: { ...state, note: event.target.value } })} />
          </Field>
          {steps.length > 0 ? (
            <Field label={t('toWhom')}>
              <Select value={state.step ?? steps[0]!.operationId} onChange={(event) => onAction({ type: 'back', state: { ...state, step: event.target.value } })}>
                {steps.map((step) => (
                  <option key={step.operationId} value={step.operationId}>
                    {nameOf(step)}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <p className="fw-q-hint">{t('eachBefore')}</p>
          )}
        </div>
      ) : null}
    </Modal>
  )
}
