import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { WithMessages } from '../../../../record-panels/i18n'
import { inShell } from '../../../parties/_shared/fixtures'
import type { Look, Ready } from './api'
import { blankDraft, draftProblems, NS, type LinkToGive, type NewBrandDraft, type RulesMissing } from './model'
import { LinkWindowView } from './view/LinkWindowView'
import { NewBrandView, type NewBrandModel } from './view/NewBrandView'

/** The design cases of "New brand" and of the link's window: made-up names, example.com addresses, a link nobody holds. */

const FACTORY = { id: '0190f0e2-1640-7000-8000-000000000001', name: 'Seed Factory A' }
export const READY: Ready = { company: FACTORY, rulesPublished: true, mayPublish: false, ask: null, mayInvite: true, everyCompany: true, codeUntil: null, mailReady: false, me: 'Sam Sales' }
export const DRAFT: NewBrandDraft = { ...blankDraft(), name: 'Seed Moto', person: { name: 'Paolo Prova', email: 'paolo@seed-moto.example.com', phone: '+39 333 555 0100', language: 'it' } }

/** The missing portal rules as a window says them. */
export const rulesOf = (mayPublish: boolean, ask: Ready['ask'] = null, over: Partial<RulesMissing> = {}): RulesMissing => ({ companyId: FACTORY.id, mayPublish, ask, asked: 'no', href: `/w/DEMO/admin/privacy?company=${FACTORY.id}&write=PORTAL_TERMS`, ...over })

export const newBrandModel = (over: Partial<NewBrandModel> = {}): NewBrandModel => {
  const draft = over.draft ?? DRAFT
  const ready = over.ready === undefined ? READY : over.ready
  const look: Look | null = over.look ?? null
  return {
    open: true,
    draft,
    ready,
    look,
    problems: draftProblems(draft, look, ready),
    tried: false,
    refused: null,
    code: '',
    codeProblem: null,
    busy: false,
    companies: [FACTORY],
    rules: ready && !ready.rulesPublished ? rulesOf(ready.mayPublish, ready.ask) : null,
    hrefOf: (partyId) => `/w/DEMO/sales/customers/${partyId}`,
    ...over,
  }
}

export const GIVE: LinkToGive = {
  partyId: 'p1',
  brand: 'Seed Moto',
  userId: 'u1',
  version: 1,
  name: 'Paolo Prova',
  email: 'paolo@seed-moto.example.com',
  phone: '+39 333 555 0100',
  language: 'it',
  expiresAt: '2026-12-29T10:00:00.000Z',
  link: 'https://factory.example.com/p/welcome#token=made-up',
  delivery: 'link',
  first: true,
}

type NewBrandCase = { readonly window: NewBrandModel } | { readonly give: LinkToGive; readonly problem?: string }

function NewBrandDesign({ model }: { model: NewBrandCase }) {
  const view = 'give' in model ? createElement(LinkWindowView, { model: { give: model.give, message: 'Buongiorno Paolo', stopping: false, problem: model.problem ?? null } }) : createElement(NewBrandView, { model: model.window })
  return inShell('/sales/customers', createElement(WithMessages, { namespaces: [NS, 'parties', 'portal-access'] }, view))
}

const window = (over: Partial<NewBrandModel> = {}): NewBrandCase => ({ window: newBrandModel(over) })

export const designScreen = defineDesignScreen<NewBrandCase>({
  screen: 'SCR-032-new-brand',
  title: 'New brand',
  view: NewBrandDesign,
  cases: [
    { id: 'blank', label: 'Opened: nothing typed yet', model: window({ draft: blankDraft() }) },
    { id: 'filled', label: 'The brand, the person, the login, the code', model: window({ code: '481926' }), note: 'One press sends the code and the form.' },
    { id: 'fresh-code', label: 'The last code is younger than 5 minutes: none is asked', model: window({ ready: { ...READY, codeUntil: '2100-01-01T00:00:00.000Z', mailReady: true } }) },
    { id: 'rules-ask', label: 'The portal rules are not published: ask the Owner', model: window({ ready: { ...READY, rulesPublished: false, ask: { id: 'o1', name: 'Otto Owner' } } }) },
    { id: 'rules-publish', label: 'The portal rules are not published: the Owner reads and publishes', model: window({ ready: { ...READY, rulesPublished: false, mayPublish: true } }) },
    { id: 'rules-asked', label: 'The portal rules are not published: the Owner has the task', model: window({ ready: { ...READY, rulesPublished: false, ask: { id: 'o1', name: 'Otto Owner' } }, rules: rulesOf(false, { id: 'o1', name: 'Otto Owner' }, { asked: 'yes' }) }) },
    { id: 'known', label: 'The brand and the address are known', model: window({ draft: { ...DRAFT, name: 'Volta Rider', person: { ...DRAFT.person, email: 'bianca@seed-racing.example.com' } }, look: { parties: [{ id: 'p2', code: 'VOLTA-RIDERS', name: 'Volta Riders', country: 'IT', customer: true }], address: 'OTHER_CUSTOMER' } }) },
    { id: 'no-login', label: 'Without a login', model: window({ draft: { ...DRAFT, login: false } }) },
    { id: 'no-right', label: 'A person who may not give logins', model: window({ ready: { ...READY, mayInvite: false } }) },
    { id: 'rider', label: 'One rider', model: window({ draft: { ...DRAFT, type: 'RIDER', name: 'Rita Esempio', person: { ...DRAFT.person, name: '' } } }) },
    { id: 'wrong-code', label: 'The code is wrong', model: window({ codeProblem: 'That code is wrong or was already used. Type the next one.' }) },
    { id: 'tried', label: 'Pressed with fields missing', model: window({ draft: blankDraft(), tried: true }) },
    { id: 'link', label: 'Done: the link, mail not connected', model: { give: GIVE } },
    { id: 'link-mail', label: 'Done: the same link went by mail', model: { give: { ...GIVE, delivery: 'sent' } } },
    { id: 'link-new', label: 'A new link for a person who is there', model: { give: { ...GIVE, first: false } } },
    { id: 'link-gone', label: 'The link was shown before', model: { give: { ...GIVE, link: null, delivery: 'link_given' } } },
  ],
})
