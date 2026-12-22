import type { StepUpModel } from '../../../admin/shared/model'
import type { AddOptions, BadgePaper, Everybody, LeavingFacts, Person, PinToTell } from '../api'
import type { AddDraft, NamesRead, Show } from '../model'

/** The ONE view model of People › Everybody and what it reports. The page loads, sends and says; the view fetches nothing. */

export interface OfficeRole {
  readonly id: string
  readonly key: string
  readonly name: string
}

export type Dialog =
  | { readonly kind: 'add'; readonly draft: AddDraft; readonly read: NamesRead }
  | { readonly kind: 'badge'; readonly person: Person }
  | { readonly kind: 'pin'; readonly person: Person }
  | { readonly kind: 'badges'; readonly chosen: readonly string[] }
  /** The people of one press, to be taken back. */
  | { readonly kind: 'takeBack'; readonly at: string; readonly people: readonly Person[] }
  | { readonly kind: 'leaves'; readonly person: Person; readonly lastDay: string; readonly facts: LeavingFacts | null }
  | { readonly kind: 'comeBack'; readonly person: Person; readonly firstDay: string; readonly teamId: string }
  | { readonly kind: 'team'; readonly person: Person; readonly teamId: string }
  | { readonly kind: 'departments'; readonly person: Person; readonly chosen: readonly string[] }
  | { readonly kind: 'language'; readonly person: Person; readonly locale: string }
  | { readonly kind: 'giveFloor'; readonly person: Person; readonly floorRoleId: string }
  | { readonly kind: 'giveOffice'; readonly person: Person; readonly email: string; readonly roleId: string }
  | { readonly kind: 'record'; readonly person: Person; readonly firstName: string; readonly lastName: string; readonly firstDay: string; readonly match: Person | null }
  | { readonly kind: 'newPhone'; readonly person: Person }
  | { readonly kind: 'openLogin'; readonly person: Person }
  /** A link that no mail can carry: to give by hand, once. */
  | { readonly kind: 'link'; readonly name: string; readonly link: string | null }
  /** A PIN of the office (a worker without a badge): shown once. */
  | { readonly kind: 'officePin'; readonly pins: readonly PinToTell[] }
  /** A mailed link of a new phone opens only with this code: the office tells it. */
  | { readonly kind: 'phoneCode'; readonly name: string; readonly code: string }

export interface EverybodyModel {
  readonly prefix: string
  readonly all: Everybody | null
  readonly problem: string | null
  readonly people: readonly Person[]
  readonly show: Show
  readonly query: string
  readonly openKey: string | null
  readonly dialog: Dialog | null
  readonly busy: boolean
  /** Why the server said no, as a key of the page's own words. */
  readonly dialogProblem: string | null
  readonly options: AddOptions | null
  readonly officeRoles: readonly OfficeRole[] | null
  /** `signs`: the workers whose paper sends them to the office for the PIN; the badge chooses none for them. */
  readonly papers: { readonly badges: readonly BadgePaper[]; readonly locale: string; readonly signs: readonly string[] } | null
  readonly stepUp: StepUpModel
  readonly timeZone: string
  /** Which of the register's other tabs the reader has. */
  readonly byCustomer: boolean
  readonly register: boolean
}

export type EverybodyAction =
  | { readonly type: 'show'; readonly show: Show }
  | { readonly type: 'query'; readonly text: string }
  | { readonly type: 'open'; readonly key: string | null }
  | { readonly type: 'dialog'; readonly dialog: Dialog | null }
  | { readonly type: 'start'; readonly start: 'add' | 'badges' }
  | { readonly type: 'ask'; readonly ask: 'badge' | 'pin' | 'leaves' | 'comeBack' | 'team' | 'departments' | 'language' | 'giveFloor' | 'giveOffice' | 'record' | 'newPhone'; readonly person: Person }
  /** The window's own button: the page sends what stands in the window. */
  | { readonly type: 'send' }
  /** Acts of one press. */
  | { readonly type: 'now'; readonly now: 'stays' | 'pauseFloor' | 'pauseOffice' | 'closeOffice' | 'openFloor' | 'openOffice' | 'sendAgain' | 'undoComeBack'; readonly person: Person }
  | { readonly type: 'officePin'; readonly person: Person }
  | { readonly type: 'closePapers' }
  | { readonly type: 'retry' }
  | { readonly type: 'code'; readonly code: string }
  | { readonly type: 'cancelCode' }

export type OnAction = (action: EverybodyAction) => void
