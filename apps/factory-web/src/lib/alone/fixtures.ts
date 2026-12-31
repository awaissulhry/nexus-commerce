import { createElement } from 'react'
import { ALONE_LIST, doorsUpTo } from '@nexus/factory-domain/approvals/alone'
import { WithMessages } from '../../record-panels/i18n'
import { AloneSettingView, type AloneSettingModel } from './view/AloneSettingView'
import { AloneView, type AloneModel } from './view/AloneView'

const ONE = [{ id: 'worker-1', name: 'Lucia Prova', site: 'Laboratorio di prova', me: true }]
const COMPANY = 'Prova Pelletteria e Abbigliamento Tecnico S.r.l.'

/** The card of a person who is alone, for the design cases of the pages that show it. Made-up data only. */
export const designAlone = (model: Partial<AloneModel> = {}) =>
  createElement(WithMessages, { namespaces: ['alone'] }, createElement(AloneView, { model: { says: 'SWITCH', company: COMPANY, workers: ONE, opens: doorsUpTo(ALONE_LIST), busy: false, problem: null, code: { open: false, busy: false, problem: null }, ...model } }))

export const designAloneSetting = (model: Partial<AloneSettingModel> = {}) =>
  createElement(
    WithMessages,
    { namespaces: ['alone'] },
    createElement(AloneSettingView, { model: { on: null, offSince: null, others: false, busy: false, problem: false, ...model }, onOff: () => undefined, offer: model.others ? null : designAlone(model.on ? { on: true, opens: [] } : {}) }),
  )
