'use client'

import { forwardRef, useContext, useMemo, type ComponentPropsWithoutRef } from 'react'
import type { LucideIcon } from 'lucide-react'
import { useFocusStays } from './focus-stays'
import { useBackClosesWindow } from '../window-shell/back-closes'
import { WindowHelpContext } from '../window-shell/window-help'
import { windowIconOf } from '../window-shell/window-icons'
import { useWayBack } from './window-opener'
import { useStoreAddresses } from '../store-address/StoreImage' // PR-14 (OFF-08 fix 1)
import {
  ActionConfirm as DsActionConfirm,
  AsOf as DsAsOf,
  Combobox as DsCombobox,
  ConfirmPhraseField as DsConfirmPhraseField,
  Countdown as DsCountdown,
  DateRangePicker as DsDateRangePicker,
  FileDropzone as DsFileDropzone,
  FileRow as DsFileRow,
  JobProgress as DsJobProgress,
  MediaStrip as DsMediaStrip,
  Modal as DsModal,
  Timeline as DsTimeline,
} from '@nexus/ui/components'
import { comboKeys } from './combo-keys'
import {
  DetailModal as DsDetailModal,
  EditModeBar as DsEditModeBar,
  PreferencesModal as DsPreferencesModal,
  ReviewChangesModal as DsReviewChangesModal,
  ReviewChangesPanel as DsReviewChangesPanel,
  StepUpModal as DsStepUpModal,
} from '@nexus/ui/patterns'
import { ColorSwatchPicker as DsColorSwatchPicker, IconPicker as DsIconPicker, PasswordInput as DsPasswordInput, Textarea as DsTextarea } from '@nexus/ui/primitives'
import { CellSaveMark as DsCellSaveMark, GridDensityToggle as DsGridDensityToggle } from '@nexus/ui/grid'
// B-W2b-F41: the parts that spoke English only.
import { Listbox as DsListbox, ListboxPanel as DsListboxPanel, MultiSelect as DsMultiSelect, OrderedList as DsOrderedList } from '@nexus/ui/components'
import { Lightbox as DsLightbox, ReplyComposer as DsReplyComposer } from '@nexus/ui/patterns'
import { TagInput as DsTagInput } from '@nexus/ui/primitives'
import { ChangeValue as DsChangeValue } from '@nexus/ui/grid'
import { dsLabels, type DsLabels } from './ds-labels'
import { pageTimeZone } from './clock'
import { QUICK_CHOICES } from './picker-day'
import { DateField as TypedDateField, type TypedDateFieldProps } from '../date-field/DateField'
import { ZonedDateTimeField, type ZonedDateTimeFieldProps } from '../zoned-moment/DateTimeField'
import { useFloorLanguage } from '../floor-words/provider'
import { catalogueFor, createTranslator, URDU, type Reader } from './messages'
import type { Locale } from './locales'
import { useLocale, useReader } from './provider'
import { readsLists } from './program-lists'
import { classWithWidth, type WindowTone, type WindowWidth } from '../window-shell/model'
import { WindowTitle } from '../window-shell/view/WindowTitle'
// owr-b-11 (11.1): the design's window frame for every office and portal window (both shells load this module, so the rules are
// on the page for a DS window a screen opens itself too); the floor's windows are left out by the rules themselves.
import '../window-shell/window-frame.css'
// owr-b-18 (18.1): the design's window widths — inert until a window names its `width` (the Modal below adds the class).
import '../window-shell/window-width.css'

readsLists('ds-words')

/**
 * The design system's speaking parts in the person's language, wired once (B-W2b-18). Each export here IS the DS part —
 * the same component, the same props (DateField: with a text field before the calendar) — with its `labels` filled from the ONE `ds-words` catalogue in the page's
 * language (B-W2b-04's `dsLabels`), so a screen imports `DateField` from here instead of `@nexus/ui/components` and never
 * shows the DS's English on an Italian page, and never forgets a part. Nothing else changes:
 *
 *   import { DateField, Modal } from '../../../lib/i18n/ds-parts'
 *   <DateField value={day} onChange={setDay} />          // weekday letters, month names, "Scegli una data" …
 *
 * - Words the screen passes still WIN: its own word props (`title`, `confirmLabel`, `placeholder` …) as before, and its
 *   own `labels` over the catalogue's, key by key.
 * - DateField / DateTimeField take the language's `locale` (month names) unless the screen gives one; the review's
 *   Done line counts under the catalogue's verb unless the screen gives `doneVerb`.
 * - The words come straight from the catalogue (no `WithMessages` needed): every view, the Office, the Floor and the
 *   links pages, reads them the same way. Times (AsOf) are written on the page's clock (clock.ts).
 *
 * New speaking DS parts: add the wiring here when a screen uses the part (its words are in ds-words.json already, by the
 * DS step's rule). The design labs keep passing `labels={ds.x}` explicitly: they show the mapping.
 */

const CACHE = new Map<string, DsLabels>()

/** Every DS part's words in this language (built once per language, reader and clock; fix-voi-2: outside, the portal's own words). */
export function dsWordsFor(locale: Locale, reader: Reader = 'office'): DsLabels {
  const id = `${locale}:${reader}:${pageTimeZone()}`
  let words = CACHE.get(id)
  if (!words) {
    words = dsLabels(createTranslator(locale, catalogueFor(locale, 'ds-words', reader)), locale)
    CACHE.set(id, words)
  }
  return words
}

/**
 * owr-a-gh-floor-words-2 (the Urdu walk W7 W8 W9): the DS words on the floor in Urdu — the floor's own Urdu for the DS parts the floor
 * shows (`floor-ds`, the same key paths as `ds-words`) over English, English's plural rules and numbers, and the "ago" ladder in Urdu.
 */
export function dsWordsForFloorUrdu(reader: Reader = 'office'): DsLabels {
  const id = `ur:${reader}:${pageTimeZone()}`
  let words = CACHE.get(id)
  if (!words) {
    words = dsLabels(createTranslator('en', { ...catalogueFor('en', 'ds-words', reader), ...(URDU['floor-ds'] ?? {}) }), 'en', pageTimeZone(), 'ur-PK')
    CACHE.set(id, words)
  }
  return words
}

/** The DS words of the page's language, as its reader reads them (no catalogue provider needed); on the floor in Urdu, Urdu. */
export function useDsWords(): DsLabels {
  const locale = useLocale()
  const reader = useReader()
  const floor = useFloorLanguage()
  return floor === 'ur' ? dsWordsForFloorUrdu(reader) : dsWordsFor(locale, reader)
}

/** The catalogue's words with the screen's own over them, key by key. */
function own<T extends object>(words: T, given: Partial<T> | undefined | null): T {
  return given ? { ...words, ...given } : words
}

/**
 * owr-b-10 (design `prototype/js/ui.js:285` modalShell; `prototype/css/v2.css:850` `.micon`): a window may name its `icon` (a lucide
 * icon) and its `tone` (one of the DS group tones, default slate) — the design's tinted icon tile then stands left of its name
 * (lib/window-shell/view/WindowTitle). Without `icon` the window draws as before. The floor's windows name none (the design's floor
 * windows have no tile).
 * owr-b-11 (design `prototype/css/v2.css:848-861`): in the office and the portal the window wears the design's frame (name 17 px, the
 * door's body size, the grey foot, the blurred scrim, the phone's bottom sheet with its buttons stacked) — lib/window-shell/window-frame.css,
 * by CSS alone: the props, `sheet` and `className` pass to the DS Modal untouched, so a floor window (`fw-floor-dialog`) draws as before.
 * owr-b-18 (18.1; design `prototype/css/base.css:219` + each window's `--mw`): a window may name one of the design's widths (`width`:
 * 520 · 760 · 780 · 860 · 880 · 980 · 1180, lib/window-shell/model WINDOW_WIDTHS) — its class goes after the window's own
 * (lib/window-shell/window-width.css, from 720 px; a phone keeps the bottom sheet). Without `width` the window's `className` passes
 * untouched, as before.
 */
export type ModalProps = ComponentPropsWithoutRef<typeof DsModal> & { readonly icon?: LucideIcon | null; readonly tone?: WindowTone } & { readonly width?: WindowWidth } & {
    /** False: the app's own help (lib/window-shell/window-help) does not stand in this window's head — it is about help itself. */
    readonly help?: boolean
  }
export const Modal = ({ icon, tone, title, width, help = true, ...props }: ModalProps) => {
  const Help = useContext(WindowHelpContext)
  // owr-b-60 (FINISH row 3; P nav.js:7): with a window open, the browser's Back (a phone's swipe) closes it first
  useFocusStays(props.open)
  useBackClosesWindow(props.open, props.onClose)
  const wayBack = useWayBack(props.open)
  // owr-b-63 (FINISH row 5; P ui.js:282-285 round 36): a window that names no icon takes the one its title's words give (the design's
  // table, else info); `icon={null}` and a floor window (`fw-floor…`, the design's plain floor head) keep no tile
  const auto = icon === undefined && typeof title === 'string' && !/\bfw-floor/.test(props.className ?? '') ? windowIconOf(title) : null
  const tile = icon ?? auto?.icon ?? null
  return (
  <DsModal
    {...props}
    returnFocusTo={props.returnFocusTo ?? wayBack}
    className={classWithWidth(props.className, width)}
    {...(Help && help ? { headerActions: <>{props.headerActions}<Help close={props.onClose} /></> } : {})}
    title={tile && title != null ? (
      <WindowTitle icon={tile} tone={tone ?? auto?.tone}>
        {title}
      </WindowTitle>
    ) : (
      title
    )}
    labels={own(useDsWords().modal, props.labels)}
  />
  )
}
// owr-b-60 (FINISH row 3): every kind of window closes on the browser's Back first, not only Modal
export const DetailModal: typeof DsDetailModal = (props) => {
  useFocusStays(props.open)
  useBackClosesWindow(props.open, props.onClose)
  const wayBack = useWayBack(props.open)
  return <DsDetailModal {...props} returnFocusTo={props.returnFocusTo ?? wayBack} labels={own(useDsWords().detail, props.labels)} />
}
export const StepUpModal: typeof DsStepUpModal = (props) => {
  useFocusStays(props.open)
  useBackClosesWindow(props.open, props.onClose)
  return <DsStepUpModal {...props} labels={own(useDsWords().stepUp, props.labels)} />
}
export const ReviewChangesModal: typeof DsReviewChangesModal = (props) => {
  useFocusStays(props.open)
  useBackClosesWindow(props.open, props.onClose)
  const wayBack = useWayBack(props.open)
  const ds = useDsWords()
  return <DsReviewChangesModal {...props} returnFocusTo={props.returnFocusTo ?? wayBack} doneVerb={props.doneVerb ?? ds.reviewDoneVerb} labels={own(ds.review, props.labels)} />
}
export const ReviewChangesPanel: typeof DsReviewChangesPanel = (props) => <DsReviewChangesPanel {...props} labels={own(useDsWords().review, props.labels)} />
export const ActionConfirm: typeof DsActionConfirm = (props) => {
  useFocusStays(props.mode !== 'inline')
  useBackClosesWindow(props.mode !== 'inline', props.onCancel) // a window while it is shown (its modal mode)
  return <DsActionConfirm {...props} labels={own(useDsWords().actionConfirm, props.labels)} />
}
export const ConfirmPhraseField: typeof DsConfirmPhraseField = (props) => <DsConfirmPhraseField {...props} labels={own(useDsWords().confirmPhrase, props.labels)} />
export const EditModeBar: typeof DsEditModeBar = (props) => <DsEditModeBar {...props} labels={own(useDsWords().editModeBar, props.labels)} />
/** A day is typed, or picked in the design system's calendar behind its small button (lib/date-field): the same props. */
export const DateField = (props: Omit<TypedDateFieldProps, 'typed'>) => {
  const ds = useDsWords()
  return <TypedDateField {...props} locale={props.locale ?? ds.dateRange.locale} labels={own(ds.dateField, props.labels)} typed={ds.typedDate} />
}
/** The date and time field on the page's clock, never the reader's own (lib/zoned-moment). */
export const DateTimeField = (props: ZonedDateTimeFieldProps) => {
  const ds = useDsWords()
  return <ZonedDateTimeField {...props} locale={props.locale ?? ds.dateRange.locale} typedLabels={ds.typedDate} labels={own(ds.dateTimeField, props.labels)} listLabels={own(ds.listbox, props.listLabels)} />
}
/** The design system's quick choices, with our week: it begins on Monday, as the calendar beside them (ds-labels.ts, fromMonday). */
const CHOICES = QUICK_CHOICES.map(({ label, of }) => ({ label, get: () => of(new Date()) }))
export const DateRangePicker: typeof DsDateRangePicker = (props) => <DsDateRangePicker {...props} presets={props.presets ?? CHOICES} labels={own(useDsWords().dateRange, props.labels)} />
export const AsOf: typeof DsAsOf = (props) => <DsAsOf {...props} labels={own(useDsWords().asOf, props.labels)} />
/**
 * gh-b-24 (glitch hunt 2026-12-07, S2's look VS16) — a page band's freshness says what it is: "Updated now", "Updated 5 minutes ago"
 * (Italian "Aggiornato ora"), never a lone "now" at the top of a page. The same DS AsOf (its hover time, `now`, `via`, a missing
 * time's words); only the `ago` words carry "Updated". Where the page writes its own word before the time, AsOf stays.
 */
export const UpdatedAsOf: typeof DsAsOf = (props) => <DsAsOf {...props} labels={own(useDsWords().asOfUpdated, props.labels)} />
export const Countdown: typeof DsCountdown = (props) => <DsCountdown {...props} labels={own(useDsWords().countdown, props.labels)} />
export const Timeline: typeof DsTimeline = (props) => <DsTimeline {...props} labels={own(useDsWords().timeline, props.labels)} />
export const FileDropzone: typeof DsFileDropzone = (props) => <DsFileDropzone {...props} labels={own(useDsWords().fileDropzone, props.labels)} />
export const FileRow: typeof DsFileRow = (props) => <DsFileRow {...props} labels={own(useDsWords().fileRow, props.labels)} />
/** The search field with its keys (./combo-keys): the arrows and Enter pick, as in every other list of the program. The wrapper has no box of its own. */
export const Combobox: typeof DsCombobox = (props) => (
  <span style={{ display: 'contents' }} onKeyDown={comboKeys}>
    <DsCombobox {...props} labels={own(useDsWords().combobox, props.labels)} />
  </span>
)
export const MediaStrip: typeof DsMediaStrip = (props) => <DsMediaStrip {...props} labels={own(useDsWords().mediaStrip, props.labels)} />
export const JobProgress: typeof DsJobProgress = (props) => <DsJobProgress {...props} labels={own(useDsWords().jobProgress, props.labels)} />
export const PreferencesModal: typeof DsPreferencesModal = (props) => <DsPreferencesModal {...props} labels={own(useDsWords().preferences, props.labels)} />
export const IconPicker: typeof DsIconPicker = (props) => <DsIconPicker {...props} labels={own(useDsWords().iconPicker, props.labels)} />
export const ColorSwatchPicker: typeof DsColorSwatchPicker = (props) => <DsColorSwatchPicker {...props} labels={own(useDsWords().colorSwatch, props.labels)} />
export const CellSaveMark: typeof DsCellSaveMark = (props) => <DsCellSaveMark {...props} labels={own(useDsWords().cellSaveMark, props.labels)} />
export const GridDensityToggle = (props: ComponentPropsWithoutRef<typeof DsGridDensityToggle>) => <DsGridDensityToggle {...props} labels={own(useDsWords().density, props.labels)} />

/** The DS Textarea (its counter's words); the ref reaches the text box. */
export const Textarea = forwardRef<HTMLTextAreaElement, ComponentPropsWithoutRef<typeof DsTextarea>>(function Textarea(props, ref) {
  return <DsTextarea ref={ref} {...props} labels={own(useDsWords().textarea, props.labels)} />
})

/**
 * ds-controls PR-E (2026-12-19) — the DS PasswordInput (the design's "Password (show/hide)"), its eye named in the page's
 * language ("Mostra password"). Every Factory password field is this one: sign-in, new password, invitation, My profile,
 * the approval mail's sign-in, a file link's password, the password an office sets on a link. The ref reaches the
 * password box (a form's focus rules); `name`, `autoComplete` and the rest pass to it untouched.
 */
export const PasswordInput = forwardRef<HTMLInputElement, ComponentPropsWithoutRef<typeof DsPasswordInput>>(function PasswordInput(props, ref) {
  return <DsPasswordInput ref={ref} {...props} labels={own(useDsWords().passwordInput, props.labels)} />
})

// B-W2b-F41 — the parts that spoke English only (the Office shell's AppRail and WorkspaceSubheader take their words in
// the shell itself, which imports nothing from here). Lightbox's dialog and ReplyComposer's text field speak too.
export const MultiSelect: typeof DsMultiSelect = (props) => <DsMultiSelect {...props} labels={own(useDsWords().multiSelect, props.labels)} />
export const Listbox: typeof DsListbox = (props) => <DsListbox {...props} labels={own(useDsWords().listbox, props.labels)} />
export const ListboxPanel: typeof DsListboxPanel = (props) => <DsListboxPanel {...props} labels={own(useDsWords().listbox, props.labels)} />
export const OrderedList: typeof DsOrderedList = (props) => <DsOrderedList {...props} labels={own(useDsWords().orderedList, props.labels)} />
export const TagInput: typeof DsTagInput = (props) => <DsTagInput {...props} labels={own(useDsWords().tagInput, props.labels)} />
// PR-14 (OFF-08 fix 1): a photo whose signed address expired before the lightbox drew it is drawn with a fresh one (lib/store-address).
// PR-19: until the fresh one is read the photo is never drawn with the dead one (the DS loading state, not "could not be previewed"),
// and a photo that fails anyway asks a fresh address once, like StoreImage; the page's own onError hears only a final failure.
export const Lightbox: typeof DsLightbox = (props) => {
  const { onError } = props
  const words = useDsWords()
  const { urls, waiting, failed } = useStoreAddresses(props.items.map((item) => item.url), props.open, props.index)
  const items = useMemo(
    () => props.items.map((item, at) => ({ fallback: words.photo.notShown, ...item, ...(urls[at] === item.url && !waiting[at] ? {} : { url: urls[at]!, ...(waiting[at] ? { loading: true } : {}) }) })),
    [props.items, urls, waiting, words.photo.notShown],
  )
  return (
    <DsLightbox
      {...props}
      items={items}
      onError={(at) => {
        if (!failed(at)) onError?.(at)
      }}
      labels={own(words.lightbox, props.labels)}
    />
  )
}
export const ReplyComposer: typeof DsReplyComposer = (props) => <DsReplyComposer {...props} labels={own(useDsWords().replyComposer, props.labels)} />
export const ChangeValue = (props: ComponentPropsWithoutRef<typeof DsChangeValue>) => <DsChangeValue {...props} labels={own(useDsWords().changeValue, props.labels)} />
