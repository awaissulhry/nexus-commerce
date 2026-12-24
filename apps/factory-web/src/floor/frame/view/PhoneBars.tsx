'use client'

import type { ReactNode } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Columns3, Layers, ListTodo, MapPin, MessageSquare, Package, Route, ScanLine, TriangleAlert, UserRound, Warehouse } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { departmentIconOf } from '../../../lib/department/icons'
import { departmentToneClass, type Department } from '../../../lib/department/model'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import type { FloorLocale } from '../../../lib/i18n/locales'
import { useT } from '../../../lib/i18n/provider'
import { PeoplePicture } from '../../../lib/people-picture/view/PeoplePicture'
import type { PhoneNav, PhonePage } from '../phone-nav'
import { ChatCount } from '../../chat/view/parts' // owr-s5-3: the Chat tab's number
import '../../../lib/department/department.css'
import '../../../lib/dept-solid/dept-solid.css'
import '../phone.css'

/**
 * owb-fl-lm1 (look match; P/floor.js floorApp, css v2 `.fl-top`, `.fl-nav`, `.fl-bottom`) — the phone's floor frame, views only:
 *
 *   PhoneHead     ONE bar in the department's colour: "‹ Back" (a page outside the bar) · the department pill (white number disc, icon,
 *                 short name, ▾: opens the department window) · the red Help · the person's letters with their team's badge
 *   PhoneTabs     a frame 760 px wide or more: the tab row under the head (Baskets · Baskets board · Scan · Chains · Me) — owr-s5-20
 *                 step 6: ONE row on a tablet (834), never wrapped (phone.css `.fw-ftabs`)
 *   PhoneBar      a phone-wide frame: the bottom bar (Baskets · Board · Scan · Me), Scan in the department's colour, the page open
 *                 tinted
 * Help stands on every page: a person in trouble never looks for a door. The language is chosen once, on Me. No title in the head (the
 * page's name stays the content's name). owr-s5-3: Chat (with the
 * device's unread, P/floor.js:120 `.nb`, the same red number as the Board's) only while the site's floor chat is ON (phone-nav.ts).
 * owr-s5-4 F1 (P/floor.js floorApp `.nb` on the Board tab, in the tab row AND the bottom bar): the open problems of the floor's baskets
 * as a red number on Board (none: no number); its words for a screen reader ("3 open problems").
 * owr-s5-40 step 2 (look S5-8 (2); P/floor.js:117–122 floorApp): on an Urdu floor the head's Back (`FW('back')`), the pill's "Department"
 * when none is picked, and the tab row (`FW(k)`) are the Urdu word above its small English word (lib/floor-words). The bottom bar keeps
 * ONE word, as P (`FWt(k)`); the department's name (data), the person's name, the language's own name and every aria-label stay one.
 */

const PAGE_ICON: Readonly<Record<PhonePage, ReactNode>> = { home: <Package />, board: <Columns3 />, scan: <ScanLine />, chains: <Route />, chat: <MessageSquare />, me: <UserRound /> }
const PAGE_WORD: Readonly<Record<PhonePage, string>> = { home: 'nav.baskets', board: 'nav.board', scan: 'nav.scan', chains: 'nav.chains', chat: 'nav.chat', me: 'nav.me' }

export interface PhoneHeadProps {
  readonly nav: PhoneNav
  readonly department: Department | null
  /** N27: a team leader's All departments is on — the pill says so (the list shows every basket of the team). */
  readonly all?: boolean
  /** The person is at the warehouse: the pill says so; it is no department and has no number. */
  readonly warehouse?: boolean
  readonly person: string
  readonly team: { readonly id: string; readonly name: string } | null
  readonly locale: FloorLocale
  readonly onBack: () => void
  readonly onDepartment: () => void
  /** The red Help: "What is wrong?". */
  readonly onHelp: () => void
}

export function PhoneHead({ nav, department, all = false, warehouse = false, person, team, locale, onBack, onDepartment, onHelp }: PhoneHeadProps) {
  const t = useT('floor')
  const tb = useT('floor-basket')
  const fw = useFloorWords('floor')
  const fwb = useFloorWords('floor-basket')
  const tw = useT('floor-warehouse')
  const fww = useFloorWords('floor-warehouse')
  const rtl = locale === 'ur'
  const Icon = department ? departmentIconOf(department.icon) : null
  const face = (
    <span className="fw-fhead-who">
      <span className="fw-fhead-face">
        <PeoplePicture source={{ name: person, who: 'person' }} size="md" />
        {team ? (
          <span className="fw-fhead-team">
            <PeoplePicture source={{ name: team.name, who: 'team' }} size="sm" />
          </span>
        ) : null}
      </span>
      <span className="fw-fhead-word fw-fhead-name">
        <bdi>{person}</bdi>
      </span>
    </span>
  )
  return (
    <div className="fw-fhead">
      {nav.back ? (
        <FloorButton size="sm" variant="quiet" className="fw-fhead-btn" icon={rtl ? <ChevronRight /> : <ChevronLeft />} aria-label={t('nav.back')} onClick={onBack}>
          <span className="fw-fhead-word">{fw('nav.back')}</span>
        </FloorButton>
      ) : null}
      <FloorButton
        size="sm"
        variant="quiet"
        className="fw-fhead-dept"
        aria-haspopup="dialog"
        aria-label={warehouse ? tb('dept.button', { name: tw('name') }) : all ? tb('dept.button', { name: tb('dept.all') }) : department ? tb('dept.button', { name: department.name }) : tb('dept.none')}
        icon={warehouse ? <Warehouse /> : all ? <Layers /> : department ? undefined : <MapPin />}
        onClick={onDepartment}
      >
        {warehouse ? (
          <span className="fw-fhead-dname">{fww('name')}</span>
        ) : all ? (
          <span className="fw-fhead-dname">{fwb('dept.all')}</span>
        ) : department ? (
          <>
            <span className="fw-fhead-dn" aria-hidden="true">
              {department.no}
            </span>
            {Icon ? <Icon className="fw-fhead-dicon" aria-hidden="true" /> : null}
            <span className="fw-fhead-dname">{department.shortName}</span>
          </>
        ) : (
          <span className="fw-fhead-dname">{fwb('dept.title')}</span>
        )}
        <ChevronDown className="fw-fhead-chev" aria-hidden="true" />
      </FloorButton>
      <span className="fw-fhead-grow" />
      {/* One door for trouble, on every page: a page that knows more (a basket) answers it itself (frame/help-door.ts). */}
      <FloorButton size="sm" variant="secondary" className="fw-fhead-help" data-help="true" icon={<TriangleAlert />} onClick={onHelp}>
        {fw('frame.help')}
      </FloorButton>
      {face}
    </div>
  )
}

/** owr-s5-4 F1: the red count of open problems on the Board tab (a number above zero), its words for a screen reader. */
function ProblemsCount({ page, problems }: { readonly page: PhonePage; readonly problems: number | null | undefined }) {
  const t = useT('floor')
  if (page !== 'board' || !problems || problems <= 0) return null
  return (
    <>
      <span className={`fw-fnb ${departmentToneClass('red')}`} aria-hidden="true">
        {problems}
      </span>
      <span className="nds-vh">{t('nav.problems', { count: problems })}</span>
    </>
  )
}

/** The number of calls that wait for me, on Baskets: whatever page is open, one tap from it. */
function CallsCount({ page, calls }: { readonly page: PhonePage; readonly calls: number | undefined }) {
  const t = useT('floor-calls')
  if (page !== 'home' || !calls || calls <= 0) return null
  return (
    <>
      <span className={`fw-fnb ${departmentToneClass('red')}`} aria-hidden="true">
        {calls}
      </span>
      <span className="nds-vh">{t('tab', { count: calls })}</span>
    </>
  )
}

/** The PC tab row: every page of this person, the open one marked. */
export function PhoneTabs({ nav, onPage, problems, calls, warehouse = false }: { readonly nav: PhoneNav; readonly warehouse?: boolean; readonly onPage: (page: PhonePage) => void; readonly problems?: number | null; readonly calls?: number }) {
  const t = useT('floor')
  const fw = useFloorWords('floor')
  const fww = useFloorWords('floor-warehouse')
  return (
    <nav className="fw-ftabs" aria-label={t('nav.label')}>
      {nav.tabs.map((page) => (
        <FloorButton key={page} size="md" variant="secondary" className="fw-ftab" icon={warehouse && page === 'home' ? <ListTodo /> : PAGE_ICON[page]} aria-current={nav.current === page ? 'page' : undefined} onClick={() => onPage(page)}>
          {warehouse && page === 'home' ? fww('todo') : fw(page === 'board' ? 'nav.boardLong' : PAGE_WORD[page])}
          <CallsCount page={page} calls={calls} />
          <ProblemsCount page={page} problems={problems} />
          {page === 'chat' ? <ChatCount count={nav.chatUnread} /> : null}
        </FloorButton>
      ))}
    </nav>
  )
}

/** The phone's bottom bar: icon over word, Scan in the department's colour. */
export function PhoneBar({ nav, onPage, problems, calls, warehouse = false }: { readonly nav: PhoneNav; readonly warehouse?: boolean; readonly onPage: (page: PhonePage) => void; readonly problems?: number | null; readonly calls?: number }) {
  const t = useT('floor')
  const tw = useT('floor-warehouse')
  return (
    <nav className="fw-fbar" aria-label={t('nav.label')}>
      {nav.bar.map((page) => (
        <FloorButton key={page} size="sm" variant="quiet" className="fw-fbar-item" data-scan={page === 'scan' ? 'true' : undefined} icon={warehouse && page === 'home' ? <ListTodo /> : PAGE_ICON[page]} aria-current={nav.current === page ? 'page' : undefined} onClick={() => onPage(page)}>
          {warehouse && page === 'home' ? tw('todo') : t(PAGE_WORD[page])}
          <CallsCount page={page} calls={calls} />
          <ProblemsCount page={page} problems={problems} />
          {page === 'chat' ? <ChatCount count={nav.chatUnread} /> : null}
        </FloorButton>
      ))}
    </nav>
  )
}
