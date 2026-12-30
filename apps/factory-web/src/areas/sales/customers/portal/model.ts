import type { LiveState } from '../../../../shell/live/use-live'
import type { StepUpModel } from '../../../admin/shared/model'
import type { Askable, PartnerPerson, PartnerRequest, PortalAccess } from '../../../admin/users/partners/api'
import type { PartnerCan, PartnerInviteDraft, PersonDraft, RowAction, SettingsDraft } from '../../../admin/users/partners/model'
import type { LimitsActions, LimitsModel } from './limits/model' // F-PR-07
import type { WaitsModel } from './waits' // owr-s2-19 step 1 (O9)
import type { Translate } from '../../../../lib/i18n/messages'
import type { RulesMissing } from '../new-brand/model'

/**
 * Customer › Portal access and Supplier › Portal access (B-W2b-180; design sales.customers rec:Customer/customer.portal,
 * purchasing.suppliers rec:Supplier/portal, the new tab customers.portalPreview, the live line "portal user signed in"):
 * the ONE tab both sides of the party record draw (areas/parties/_shared's `portal` slot). Its view model and dialogs; the
 * rules are the partners' (areas/admin/users/partners/model.ts). Words: catalogue `portal-access`.
 */

export type PortalSide = 'customers' | 'suppliers'

export type PortalDialog =
  // F-SA-274: "Invite to the portal…" from a contact (People & addresses) fills in its e-mail and name.
  | { kind: 'invite'; email?: string; name?: string }
  | { kind: 'person'; userId: string }
  | { kind: 'confirm'; action: RowAction; userIds: readonly string[] }
  | { kind: 'ask' }
  | { kind: 'cancelRequest'; requestIds: readonly string[] }

export interface PortalNotice {
  key: string
  tone: 'success' | 'warning' | 'danger' | 'info'
  params?: Record<string, string | number>
  /** A run over many people: who was refused, with the problem (a key). */
  refused?: ReadonlyArray<{ name: string; problem: string }>
  /**
   * Glitch hunt C1: the portal sign-in links answered ONCE while no mail can go, each with Copy, to give by hand. Kept only in
   * this notice (Dismiss forgets them).
   */
  links?: ReadonlyArray<{ name: string; link: string }>
}

/** A request with where its record opens in the office (the container's: record-links). */
export type RequestRow = PartnerRequest & { href: string }

export interface RequestsModel {
  items: readonly RequestRow[] | null
  problem: string | null
  selected: readonly string[]
}

export interface PortalAccessModel {
  side: PortalSide
  /** `/w/<company>` */
  prefix: string
  /** The party's name from its record (the tab's words before its own read). */
  partyName: string
  access: PortalAccess | null
  /** The read failed (a key); the rest of the record stays usable. */
  problem: string | null
  can: PartnerCan
  /** The portal rules an invitation waits for; absent or null: nothing to say. */
  rules?: RulesMissing | null
  /** Today in the site's zone (YYYY-MM-DD) and now (ISO): the end of access, "ends soon". */
  today: string
  now: string
  asOf: string | null
  live: LiveState
  /** The live line: the last portal person who signed in while the tab was open. */
  signedIn: { name: string; at: string; first: boolean } | null
  /** Show the people who left (deactivated). */
  showLeft: boolean
  selected: readonly string[]
  dialog: PortalDialog | null
  busy: boolean
  dialogProblem: string | null
  notice: PortalNotice | null
  stepUp: StepUpModel
  requests: RequestsModel
  /** A preview is being opened (the new tab waits for the portal's cookie). */
  previewing: boolean
  /** F-PR-07: the production limits card of a customer (null / absent: not drawn — a supplier, a workshop, an adviser). */
  limits?: LimitsModel | null
  /**
   * owr-s2-19 step 1 (O9; prototype rec.js:252): what waits on the customer, per open order (owr-s2-9c's read) — the design face's
   * "Asks that wait for the customer" card. Absent: not read (the classic face, People & addresses).
   */
  waits?: WaitsModel | null
  /** owr-s4-f3 (PRODUCTS row 14; design rec.js:249): the customer's agreed-price offers waiting for its yes — price holders only (null /
   *  absent: no row, never 0). */
  offers?: number | null
  /** Design cases: the drafts a dialog or the settings card starts with. */
  inviteDraft?: PartnerInviteDraft
  personDraft?: PersonDraft
  settingsDraft?: SettingsDraft
}

export interface PortalAccessActions {
  /** "Ask <name>" to publish the portal rules: a task, in the words the banner has. */
  onAskRules?: (words: Translate) => void
  onRetry?: () => void
  onDialog?: (dialog: PortalDialog | null) => void
  onSelected?: (ids: string[]) => void
  onShowLeft?: (show: boolean) => void
  /** Each write resolves true when done (its dialog then closes). */
  onSaveSettings?: (draft: SettingsDraft) => Promise<boolean>
  onInvite?: (draft: PartnerInviteDraft) => Promise<boolean>
  onChangePerson?: (person: PartnerPerson, draft: PersonDraft) => Promise<boolean>
  onRows?: (action: RowAction, people: readonly PartnerPerson[], reason: string) => Promise<boolean>
  /** Glitch hunt C1: a sign-in link by hand for a person who joined, while no mail can go (a fresh code first). */
  onSignInLink?: (person: PartnerPerson) => Promise<boolean>
  onPreview?: () => void
  onAsk?: (kind: Askable, due: string) => Promise<boolean>
  onCancelRequests?: (requests: readonly PartnerRequest[]) => Promise<boolean>
  onSelectedRequests?: (ids: string[]) => void
  onRetryRequests?: () => void
  /** owr-s2-19 step 1: the customer waits' read again, after it failed. */
  onRetryWaits?: () => void
  onStepUp?: (code: string) => void
  onStepUpClose?: () => void
  onDismissNotice?: () => void
  onHelp?: () => void
  /** F-PR-07: the limits card's own (Apply, the freeze dialog, Open My production as …). */
  limits?: LimitsActions
}

/** The person a dialog is about. */
export const personOf = (model: Pick<PortalAccessModel, 'access'>, userId: string): PartnerPerson | null => model.access?.people.find((person) => person.id === userId) ?? null

/** Suppliers and workshops never see a price (Owner answer C2): their tab has no prices column, one line says so. */
export const showsPrices = (access: Pick<PortalAccess, 'kinds'>) => access.kinds.includes('CUSTOMER') || access.kinds.includes('GUEST')

// ---- F-CA-fx5 (customer People & addresses, walk W-11): the address `?invite=<e-mail>&inviteName=` is read ONCE on arrival — with the
// right to invite it opens the invitation, without it nothing — and then the address leaves it (as People's `&add=`): a reload or a
// copied address never asks again.
export const INVITE_PARAMS = ['invite', 'inviteName'] as const

/** The query without `invite` and `inviteName`; null: it holds neither (the address asks nothing). */
export function queryWithoutInvite(query: string): string | null {
  const next = new URLSearchParams(query)
  if (!INVITE_PARAMS.some((name) => next.has(name))) return null
  for (const name of INVITE_PARAMS) next.delete(name)
  return next.toString()
}
// ---- end F-CA-fx5
