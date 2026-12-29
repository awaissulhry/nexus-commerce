## a-sum-in-a-number-field — 2026-12-28

No new prop; nothing to change in a feature.
- **FormulaCellEditor** (number cells of a column without formulas): a sum ("=10*2", "10+5") saves nothing. The field keeps its value and says
  that it does not calculate. Before, only the sign was left out: "=10*2" became 102, and Tab saved it. Taking something away makes it a
  number again. New in `grid/editors`: `startsSum`, `NO_SUMS_MESSAGE`.

## five-small-repairs — 2026-12-27

No new prop; nothing to change in a feature.
- **GridCardList**: "Select" keeps the height of the bar, so the cards stay under the finger. Its one line stands at the top.
- **Button `heldReason`**: a pressed button that turns held keeps the keyboard focus; before, the next Tab began at the top of the page.
- **Actions column of a grid**: when it shrinks to its buttons, the `flex` columns take the room at once, not only after a resize of the window.
- **FormulaComposer**: "This replaces the formula with a value." only on a field that holds a formula.
- **FormulaCellEditor**: Enter or Tab on a wrong formula shows the whole "Not saved …"; before, its end stood behind the line with the keys.

## a-number-that-reads-two-ways — 2026-12-27

- **FormulaCellEditor, `coerceTyped`, `commitValue`** (number cells): "1.200" and "1,200" stay the text they are; before, they became 1.2.
  The column decides: a price refuses them and asks "1200 or 1,2?", a weight reads 1.2. A number column of your own reads the text in its
  setter (`parseScalarValue` does). "1.200,00", "1200" and "1,2" are numbers, as before.
- **`nds-grid-sheets-grow`** (class on a panel that scrolls): on a phone its sheets grow with a notice or a long foot, and the rows keep
  their room. The product studio wrote this rule in its own stylesheet; a page does not style the grid.

## words-keep-their-place, second part — rows, phones and speed — 2026-12-26

No new prop; nothing to change in a feature.
- **NexusGrid, cells**: a change in one cell restyles that cell and no other. A rule `cell:not(:has(…)) > *` made the browser work out the
  whole page at each change (Products: 2.2 s of work at opening, now 1.5). Held by `apps/web/src/app/_shared/has-rules.vitest.test.ts`.
- **a11y.css**: under "less motion" a transition is 0 s, never 0.01 ms: with 0.01 ms every element got one and a page with a grid stood still.
- **NexusGrid `autoHeight`, DataGrid**: rows of several lines never lie on each other while the grid measures them.
- **Grid on a phone**: the search box, the bar and the foot of a sheet are whole; the pages of a list stand under its words.
- **SheetToolbar**: Export and Import come back when the ticks are gone. A count and its word stay on one line.
- **Popover**: never runs out of the screen: it scrolls inside and opens where there is more room.
- **Modal**: words of the foot, the head with a long view name, the close button and a big sheet on a phone keep their place.
- **Tooltip box of a held button**: the button keeps its width. **Toggle** among filters stands in its box. **Customise**: a reason has a line
  of its own, a long column name breaks. **StageBar**, **progress card**, **section strip**, **card list**: words break between words.
- **Pill, Tag, FilterChip, Button in a cell of a grid or a table**: no cap any more: the column takes its width from the words, and the cap cut them.
- **No slow `:has()`** (guard `check-css-has-ratchet`): the body says that a window is open (`data-nds-has-window`, `data-nds-has-detail`, lib/bodyHolds.ts), so a
  message stands beside it; a card whose state stands alone beside its title has the class `aside-alone`.
- **Modal foot**: an empty gap takes no line of its own.
- **Button `sm` with `wrap` on a phone**: 44 px high, as every other button.
- **Workspace head on a phone**: the button of the side menu stands in the line of the title and takes no column.
- **PerformanceGraph**: the line stands at once; before, it showed a wrong sum for 1.5 seconds.
- **DataGrid `maxHeight`**: no empty line at the foot where scrollbars float.

## words-keep-their-place — text and controls stay inside their box after a press — 2026-12-25

Found by pressing every button of the Commerce pages with long names, long errors and a phone's width. No new prop; nothing to change
in a feature. With normal words in a 700 px place 68 of 69 parts are the same to the half pixel; one moves by 4 px.
- **Banner, Card head, NextStepHero, FileRow, RadioCard, StageBar**: a button beside a text no longer presses the text to one word or
  one letter per line; the button goes under it when the words cannot keep their room.
- **Tabs, SegmentedControl, Pagination, Stepper, EmptyState, DetailHeader, Field, Checkbox, Radio**: what does not fit goes on in the next
  line, nothing stands outside or on its neighbour.
- **Tag, Pill, FilterChip, TokenChip, Button (words alone)**: wider than their whole container they end in "…"; beside other things they
  keep all their words, as before.
- **Tooltip**: a hint takes no room at rest. It made a scrolling box wider than itself, so the content slid sideways. No fade in any more.
- **Toast**: the whole width of a phone; over an open window it lies on no field and no button. The same words stand once, and a success
  takes the failure of the try before away.
- **Popover, Menu**: a panel opens inside the window; a long word breaks in it. **Listbox**: never wider than its place.
- **IdentityCell**: a name or a line under it that is plain text ends in "…" and tells the rest. **Card list**: the title keeps its room.
- **FilterBar on a phone**: the number on a chosen chip can be read. **StageBar `headOnly`**: the line goes on in a second line.

## eight-small-repairs — typed numbers, cut letters, keys and small messages — 2026-12-24

Found by pressing every key and button of the rebuilt Commerce pages. No new prop; nothing to change in a feature.
- **numberEntry** (sheet cells): "1.234,56" and "1,234.56" are 1234.56, "1.234.567" is 1234567. Before, "1.234,56" was saved as
  1.23456. One separator alone stays the decimal one, as before ("1.234" is 1.234).
- **NumberStepper**: a text field with a number keypad. "12,5" stays "12,5" and is refused where only whole numbers count;
  a browser's number field made 125 of it.
- **MeasureEditor**: Escape in the unit list closes without saving. It saved what was typed so far.
- **Modal**: a small message ("Undo") over an open window takes a press and is read by a screen reader.
- **NexusGrid**: where scrollbars float over the page, their strip is see-through, so the last button of a row is not cut. Rows
  that a column measures are not reset by hand (AG warned about it).
- **DetailHeader low band**: scrolling tabs keep the height of the band, and the focus ring stays inside it.
- **components.css**: the tails of g, p and y are whole in small buttons and in the button of a listbox.
- **SheetToolbar, GridSheetNote, sheetWriter**: plain words in the notes of a sheet, and a held button says why it is held.
## A window and an open list stay where they are — 2026-12-25

What a person pressed stays under their hand. At rest nothing looks different: until the first press, key or pasted word
inside of the window or the list, nothing is written on it.
- **Modal** (`components/keepTop.ts`): it opens in the middle; after the first press or key in it, it keeps its upper edge
  when its content gets longer or shorter. Before, it moved by half of the difference. It goes up only when its foot would
  leave the screen, comes back after that, and stands in the middle again when the width of the screen changes. The keyboard
  of a phone changes only the height, so it does not move the window while a person types. Sheets and dialogs at a cell are
  as before.
- **Listbox, MultiSelect** (`usePopoverPosition` `hold`): while a person types in the search field of an open
  list, the panel keeps its width, the room of its scroll bar and, above its button, its height. It still grows for options
  that come later and for bigger letters.

## The slow `:has()` rules are gone from the grid and the page root — 2026-12-24

A table of 100 rows by 51 columns froze its page for half a minute, most of it "which style does each box get": about twenty
`:has()` selectors made the browser ask the whole table, and in dark mode the whole page, after every small change. Nothing
looks different; the same facts reach the rules as attributes.
- **Grid**: every NexusGrid writes on its cells what they hold (`grid/cellMarks.ts`, `hooks/useCellMarks.ts`):
  `data-nds-plain`, `data-nds-tip`, and around them `data-nds-ticks`, `data-nds-sticky-name`, `data-nds-skeleton`. They mean
  what `:not(:has(*))`, `:has(.nds-tooltip)` … meant, for any renderer, also after a cell changes. A page's stylesheet may
  read them; it never writes them.
- **Ask AI button**: `lib/fabOnPage.ts` — the launcher's `ref` says `data-nds-fab-on-page` on `<html>` while it is on the page.
  Rules that keep clear of the button read `:root[data-nds-fab-on-page]`, not `:root:has([data-nds-fab])`. The button's own
  `data-nds-fab` stays, so an old rule still works; it only stays slow.
- **Body**: `lib/bodyHolds.ts` — the app's shell calls `useBodyHolds()`, and `<body>` says whether the page holds a light-pinned
  shell (`data-nds-has-h10-shell`), a section that follows the theme (`data-nds-has-theme-responsive`) or an area with a
  phone bottom bar (`data-nds-has-bottombar`: the Ask AI button rides above it). The generated dark
  tokens read `.dark body[data-nds-has-theme-responsive]`, not `.dark body:has(.nds-theme-responsive)`: an app that uses
  `.nds-theme-responsive` must call the hook.
- **PageHeader**: the block of eyebrow, title and subtitle has a class, `nds-pagehdr-words`; the phone rule for icon actions
  names it instead of `> div:first-child` (a bare `div` after a `:has()` put every div of the page in question).
- **Guard**: `scripts/check-css-has-ratchet.mjs` — no new `:has()` on the page root, in the grid's stylesheets, or about any
  element at all (`*`, `:not()`).

## ads-frame — the filter panel grows a little: option groups, a head control, a count in words — 2026-12-24

For the advertising pages' "Where" bar (channels and markets): its lists grow with every market. Each part is opt-in; without
it everything renders as before.
- **OptionList / MultiSelect option `group`** (the grid's set filter takes it too): a heading per group, where the group first
  appears, with how many options it holds and one tick for all of them (ticked, dash, empty). Options without a group stay plain
  rows. A search shows one flat list. With `minSelected` the heading has no tick, as "Select all" is not offered there. The
  heading's own words name the tick, so `labels` has no new word. Pure helpers: `nextGroupSelection`, `optionSections`.
- **FilterPanel / FilterBar (`layout="panel"`) `headEnd`**: a control that stays in the head, open or closed, before Show / Hide.
- **FilterBarOption `count`** may be words: an amount in its own currency ("€1,240").
- Catalog: `#filter-groups-example` (apps/web design-system › FilterGroupsExample).

## sale-price-comma — SaleCellEditor: "139,90" is 139.90, never 13990 — 2026-12-24

- **SaleCellEditor**: the price is a text field with a decimal keypad, as MeasureEditor. A browser's number field drops a
  decimal comma, so a typed "139,90" was saved as 13990. A text that is no clear price ("1.050") keeps the price from before
  the typing, and the hint line says why. An empty field still ends the sale. Nothing else changes.

## dot-says-why — ScopeBar `detail`: room for the words, and a card with the reason and one action — 2026-12-24

The Product Edit Studio's dot said "Blocked" and never why. The Owner approved the picture (a wider button, the channel's name
never cut, a card with "Show the row").
- **ScopeBar `readiness.detail`** (opt-in, `variant="menu"` only): a headline, the first few things with their reason and
  picture, notes, and ONE action. The card opens under the trigger on hover and on keyboard focus, and stands beside the open
  list for the row under the pointer or the cursor (under the list on a phone). Keys: → or Tab from the list steps into the
  action, ← or Shift+Tab goes back, Esc closes. A bar that has it is as wide as its words need (at most 600 px) and draws no
  native tooltip over the card. Without it the menu and the chips render byte-for-byte as before.

## low-band — DetailHeader `tabs`: title, pages and buttons in one 48 px row — 2026-12-24

The rebuild's areas (Messages, Orders, Pricing, Insights, Content, Channels) show their pages as tabs in the page band itself.
- **DetailHeader `tabs`** (opt-in, `dense` only): a DS `Tabs` strip between the title and the state, touching the band's bottom
  line. In a `WorkspaceSubheader` at ≤ 760 px the title and the buttons keep the first row and the tabs take the second, scrolling
  sideways with 44 px targets. Without it both forms render as before.

## vid PR-19 — a picture that fails to load is told: Thumbnail, MediaPreview and Lightbox `onError`; a `loading` stage — 2026-12-21

The Factory draws stored files with signed addresses that live a minute; a picture that loaded after its address died (a lazy
thumbnail scrolled to later) failed for good, and a lightbox drew a dead address before a fresh one came ("This file could not be
previewed"). Each option is opt-in; without it a part renders as before.
- **Thumbnail `onError`**: told when the picture fails (the box has swapped to the placeholder). The failure now belongs to its
  `src`: a NEW src is tried again (it stayed the placeholder for good — also in a grid cell drawn again for another row).
- **MediaPreview `loading`**: the stage holds its place (a skeleton, `aria-busy`) and asks nothing, no "Open original" link.
  **`onError`**: told when the file fails (the image, the audio or video, or every one of its sources).
- **Lightbox `onError(index)`** (the stage or a strip thumbnail failed) and **`LightboxItem.loading`** (the stage's loading
  state; the strip keeps its thumbnail).

## ds-look-end-2 — SegmentedControl `touch` — 2026-12-19

The re-look of ds-controls (`design/ds-controls-2026-12-19/LOOK-END-2.md`, N2).
- **SegmentedControl `touch`** (opt-in): each option a 44 px tall target, as `Button touch`, `Input touch` and `Tabs touch`.
  The Factory portal's first visit puts it beside its touch name field (the switch was 25.8 px beside a 46 px field at 1440).
  Without it the switch renders byte-for-byte as before: Commerce does not change.

## ds-look-end — the code boxes: one height with the main button, 44 px in a phone-touch area — 2026-12-19

The end look of ds-controls (`design/ds-controls-2026-12-19/LOOK-END.md` rows 2.5 and 4.3).
- **CodeInput**: a box is as tall as the tier's main action (`--nds-density-control-h-primary`), no longer × 1.1: on the
  comfortable tier (portal, links) the boxes and the 48 px main button under them are one height (they were 52.8 px over 48).
  The console (30 px tier) keeps its 40 px floor: Commerce's step-up boxes are unchanged.
- **Phone touch** (`.nds-phone-touch`, ≤ 760 px): the code boxes are at least 44 px tall (width 0.86 of that), as the buttons
  under them — the Factory office's code page and My profile drew 32 × 40 px boxes on a phone. Outside a phone-touch area,
  and on a desktop, nothing changes.

## ds-controls PR-D — five opt-in options the Factory composed by hand — 2026-12-19

Owner 2026-12-19: "make sure it is all fixed" (plan `design/ds-controls-2026-12-19/plan.md`; the five OPEN lines PR-C filed in
`.claude/DS-GAPS.md`). Each option is opt-in: without it a part renders byte-for-byte what it rendered before.
- **`RadioCard leading` + `markAt="end"`**: an icon tile (or picture) at the card's start and the radio at its end, both on the
  card's middle — the Factory design's choice card (tile, words, radio on the right). The radio is placed by the markup, not
  by CSS `order`, so the reading order is the visual one; its size, edge, dot, focus ring and keys are unchanged.
- **`FilterChip checked`**: a tick drawn as a chip — `role="checkbox"` + `aria-checked` instead of `aria-pressed`, the engaged
  look keyed on `aria-checked` too (hover included). Still a `<button>`: Space and Enter press it.
- **`ToolbarButton size="lg"`**: 36 × 36 with the 8 px corner, for a top bar of 36 px buttons (the Factory portal's bell and eye).
- **`Toggle size="floor"`**: a 56 × 32 track with a 26 px knob, a 48 px target and the density's focus ring — the Factory
  design's "Toggle (floor size, D1)" for gloved hands. Put its words beside it in a `<label>`.
- **`IconPicker icons`** (+ `noneIcon`, type `IconPickerIcon`): an app's own icon set (ids, drawings, names in the person's
  language) instead of the tag glyphs; the value is still the id or null. That set has one Tab stop, the arrows and
  Home / End move and pick. The tag set keeps its keys as before (DS-GAPS).
- Catalog: `#control-options-example` (apps/web design-system › controls/ControlOptionsExample).

## ds-controls PR-A — one tick box, the code in six boxes, a password reveal, 16 px fields on a phone — 2026-12-19

Owner 2026-12-19: "the checkbox is still some weird shape and not aligning with the Nexus design system … make sure it is all
fixed." Measured on the portal first visit, the approval and claim links (research H-A/H-B/H-C, `design/ds-controls-2026-12-19`).
- **Checkbox, Radio, RadioCard / CheckboxCard** (and the MultiSelect, Preferences and TraceTree boxes): the DS draws the box
  in EVERY state — unticked, ticked, mixed, disabled — so the shape never jumps on a click (before, ticked was the browser's
  own square). Ticked: the accent fill with a `--nds-text-inverse` tick or dash (a Checkbox `tone` fills with its tone);
  a chosen radio: the accent edge and a dot. The box is never squeezed by a label that wraps (`flex: none`; it narrowed to
  10.7×15 px, radios to 7×15 px), has no browser margin (4 px in, a 12 px gap instead of 9 px), sits on the label's FIRST
  line (it was centred on two lines), follows the page density (15 px console, 18 px comfortable, 25 px floor; the label at
  `--nds-density-font-body`, 13 px on the console as before), draws the DS focus ring and a danger edge when
  `aria-invalid`. Forced colours: the browser's own control. The AG grid's tick is unchanged (its own 16 px token).
  A page's `accent-color` on a DS box no longer tints it: use the Checkbox `tone`.
- **Phone touch, SignBlock and the card list's bar**: a tick's 44 px target is padding, so a one-line label stays centred
  and one that wraps keeps its box on the first line.
- **StepUpModal** ("Confirm it's you"): the code is the DS `CodeInput` (six boxes, paste fills them, the sixth digit sends
  the code once); Cancel and Confirm are held (never `disabled`) while the code is checked, Confirm with the code's hint
  until six digits are in; the API's refusal shows under the boxes. Props and words unchanged.
- **`PasswordInput`** (new, primitives barrel, `'use client'`): `Input` with a show/hide toggle inside its border
  (`aria-pressed`, "Show password", `PASSWORD_INPUT_LABELS`), every Input prop and size, 44 px on touch. **`Input trailing`**
  (new): an action inside the border after the text, unshaded (unlike `suffix`).
- **Phone field text**: under 760 px, in a phone-touch area or on a comfortable page, Input, Select, Textarea, TagInput and
  the combobox search type at 16 px (iPhone Safari zoomed into the 13 px fields). Desktop unchanged.
- Not done, filed in DS-GAPS: Button, Input, Field, Banner, SegmentedControl and ToolbarButton do not read the comfortable
  tier (their size on portal and link pages).

## Returns sheet — the Lightbox's own words and keys — 2026-12-17

- **`Lightbox keys`**: the host's own place of the key hints (one information icon) instead of the line "← → move · Esc close".
- **`LightboxItem.fallback` / `MediaPreview fallback`**: the host's own words where a photo cannot be shown, in the person's
  language; with them no "Open original" link is drawn (a presigned address ends). All left out: nothing changes. Tested.

## Factory N33 — the filter bar speaks the person's language — 2026-12-17

- **`FilterBar labels`** (`layout="panel"` and `"inline"`) and **`FilterPanel labels`**: the bar's own words ("Filters",
  "Show", "Clear", "All", "3 selected", "Done", the phone button, the days, the names of the date and range boxes) come from
  the host. English `FILTER_BAR_LABELS` beside it, `mergeLabels`; left out, every word and every byte is as before (tested).
  `layout="chips"` keeps its own sentences.
- **`MultiSelect onSearch`** and the bar's multiselect `onSearch`: the host reads a long list itself while the person types;
  no "Select all" row then. **Range `format` / `inputClassName`**: a bound said as an amount, a class on the two boxes.

## ISR v2 — Runway labels stay inside the chart — 2026-12-15

- **`RunwayChart`**: at every measured width no words leave the plot (they move in from the left or right edge) and none
  cover others: tags, the target words and the zone words share the one placing rule (`runwayTagLayout`, which until now
  ran at a phone width only). Wider than a phone a word moves only when it would sit on another. A target or quarter day
  that would touch another axis day is left out. The server draw is the same as before. Tested.

## ISR v2 D8 — a name for an area's frame — 2026-12-15

- **`AreaFrame name`**: the value of the root's `data-area-frame`, so an app stylesheet can reach one area's pages (the
  fulfillment pages draw their success `Pill` green). Left out: the empty value, as before. The `Pill` itself, its
  tokens and every other page do not change.

## ISR v2 FW-4 — supply page badges on the rail — 2026-12-15

- **`AppRail` `RailNavItem.badgeTone`** (board X14 "Page badges"): `'warning'` draws the count amber (the yellow tone's
  ground and text), `'danger'` or none keeps the rail's red, byte for byte. The rail's Inbound / Replenishment counts
  use it: red when an Out SKU is inside, amber otherwise.

## FBA v3 FW-2 — Supply story timeline — 2026-12-15

- **`Timeline` step `when` / `tag`**: `when` says the time in the host's own words in place of the "2 min ago" words
  (board X02: "16:05", "~30 Dec", "Fri 18 Dec"); with `at: null` the step keeps its hollow "not yet" ring and says these
  words instead. `tag` is a small tag after the time (the page that did it). Both left out: nothing changes.
- **`SupplyStoryTimeline`** (`viz/supply`, lane F, boards X02–X04): the Supply story tab's timeline — what is ahead
  (hollow rings on a dashed line), then each day newest first under its heading (today's on the info tint), one DS
  `Timeline` step an event with its time words, its page tag (`.nds-supply-tl-pg`) and a "New" tag for an event the
  live refresh brought. Each day group is a list named by its heading. Catalog: `isr/SupplyPartsExample`. Tested.

## ISR v2 area needs, round 3 (isr2/w0-8-area-needs-3) — 2026-12-14

- **`GridCardList beforeHeader` / `cardMeta`** (lane R, board R16): `beforeHeader` is a slot between the search bar and
  the count/sort line (urgency chips, the "Numbers" fold). `cardMeta(row)` draws a card's meta at the right end of its
  head line: one line, at most 60 %, the title shrinks beside it, never wraps under it at 390. Left out, nothing changes.
- **`RunwayChart` phone tag spacing** (boards R04 / R16WindowPhone): when the plot is 480 px wide or less (measured), the
  words on the plot keep 6 px apart; a tag that would touch another moves by whole lines; one with no free line is for a
  screen reader only (the page says it under the chart, as R16WindowPhone). Model `runwayTagLayout`, tested. 1440 and
  the server render unchanged.
- **`MilestoneTracker hideStateWords`** (boards I12 / I12b): leaves out the visible Done · Now · To come line; the step's
  note takes that line; a screen reader still hears the state. Default unchanged; no effect in compact.
- **`DetailModal` ↑ / ↓** move between records like K / J, with the same guards; the arrows stay with a grid, list,
  menu, tab row, radio group, slider, spin box, tree, toolbar or a popover inside. Hints say "(K / ↑)", "(J / ↓)".
  `detailNavKey` takes an options argument (arrows off by default, so the page's RecordNav keeps letters only).
- **`AreaFrame` phone bar** (K, st-5 at 390): the bar starts after the app rail (`--rail-reserve`, else
  `--nds-rail-collapsed`) and the Ask AI button rides just above it while an area bar is on the page.

## FBA v3 FW-1 — supply status parts — 2026-12-14

- **`viz/supply`** (new, own entry `viz/supply`, lane F): the ONE supply ladder (Out · Critical · Low · OK · Over,
  `@nexus/shared/supply-status`) drawn the same on every page (board X01). `SupplyLevelPill` — the word in its tone, Out
  solid red so Out and Critical differ by more than colour, Low amber, OK green, Over blue. `SupplyCell` (S) — two lines
  ≤ 240 px: level · where (Own/FBA/Both) · cover days; five pipeline dots (an image with words) · the next step as the
  cell's ONE link to the page that acts (amber when late) · that page; `compact` for list columns, `note`, `neutral`
  (New / Shared), `loading`. `SupplyCard` (M) — both lanes with their nodes and links, one next step, ONE button, the
  read-only ads line, "Supply story" link; stacks under 560 px (container query) or `layout="phone"`. `SupplyLadderBar`
  — a share `StageBar` with the ladder's parts (toggles = the list's filter, or links). Model `supplyModel.ts`, sample
  statuses `supplySamples.ts` (built through the shared rules), tested. Read only: nothing changes a quantity.

## ISR v2 area needs, round 2 (isr2/w0-7-area-needs-2) — 2026-12-14

- **`FilterBar more`** (`layout="chips"`): the less used filters folded behind ONE "More filters" chip (Inbound I01–I04,
  density rule). It opens the fields in a dialog (Clear these · Done); pressed with a count while any is set ("More
  filters: 2"), Backspace clears them; `heldReason` draws it held with a lock (opens nothing). On a phone the folded
  fields join the Filters sheet. Words `moreChipWords`, tested.
- **`GridSearchSlot compact`**: the board's 230 px search slot that may shrink to 200 px and never grows, so a toolbar
  with many chips stays on one line at 1440.
- **`NexusGrid rowTone`**: `(row) => 'group' | 'dim' | null` — a group's header row on the sunken ground (a family over
  its sizes, R01), a row whose decision is taken in muted ink (on a draft PO). Joins the page's own `getRowClass`.
- **`SummaryTable` row `tone`**: `total` (sunken ground, a rule above) and `muted` (sunken ground, quieter ink) — S03
  "Own stock" total and the read-only Amazon FBA / mirror rows.

## ISR v2 area menu needs (isr2/w0-6-area-needs) — 2026-12-14

- **`WorkspaceNavItem description`**: a smaller line under a menu row's label, inside its link (Stock S00: "Read only",
  "Stockouts · slow movers · write-off"). Absent: the row is drawn as before.
- **`WorkspaceNavGroup content`**: a block under a group's rows; a group with `content` is drawn even with no rows.
  **`SecondaryNavCard`** (new, patterns barrel): the small card for it — title, words, one action (Replenishment R00
  "Send to FBA" → Outbound › FBA).
- **`WorkspaceSubheader footer`**: a note under the last group, inside the menu (S00 "Old pages now live here …").
- **`BottomBar onMore`**: More opens the host's own menu (an area drawer) instead of the More sheet; More is always drawn,
  never becomes a fifth tab (`bottomBarLayout` option `keepMore`), and is current when no tab owns the address (S00P).
- **`AreaFrame bottomBar`**: the area's phone bar after the page; under 720 px the frame keeps 64 px + the safe area clear.


## ISR v2 W0 — `LiveNote` and `CameraScan` — 2026-12-14

- **`LiveNote`** (new, `patterns/LiveNote`, in the patterns barrel): the "Updated 10:42 · live" note + a Refresh icon
  button drawn on every ISR list board (I01–I07, S01–S19, R01–R19; DESIGN-BRIEF Addendum 1). Props `updatedAt` (ms ·
  Date · ISO · null), `live`, `failed`, `offline`, `reading`, `onRefresh`, `now`, `pollSeconds` (30), `staleMs` (2 min),
  `touch` (44 px button), `labels`. States, first match: reading / "Not read yet" (no time) · "· offline" (I48) ·
  "· refresh failed" (R02) · stale "· 30 min old" / "2 h old" / "3 d old" (S14) · "· live" (green dot) · polling
  "· checking every 30 s" (S14 "Live updates lost"); amber dot for all but live. Times Europe/Rome HH:MM, with the date
  ("14 Dec 10:42") on another Rome day. The button stays in every state; reading holds it ("Reading…", `aria-busy`, the
  icon turns). The clock ticks every 15 s, and is null until mount so the server and first render agree. Model
  `liveNoteModel.ts`, tested.
- **`CameraScan`** (new, `floor/CameraScan`, in the floor barrel): the camera barcode reader (boards I28, I47,
  S07PPhoneCount; states I33ReceiveStates), lifted from the web's two copies (`BarcodeScanInput` over ZXing, the phone
  receive page over `BarcodeDetector`; neither caller moved yet). Open → "Camera scan" card with Close, the rear camera
  and its aim box; a read calls `onScan(code)` and closes, or with `stayOpen` keeps reading ("Stays open between scans",
  "Read: CODE", a green ring per read). The same code within 1.5 s counts once. Reader: `nativeBarcodeScanner()`
  (`BarcodeDetector`, no dependency; also fits `ScanInput camera`) or the host's `scanner` (ZXing). When the camera
  cannot be used, one banner says why: blocked for this site (warning), this browser cannot read barcodes (info), no
  camera (warning), did not start (danger + Try again); `typed` adds the floor `ScanInput` under it. `trigger`
  `button` · `icon` · `none`, controlled `open` / `onOpenChange`, `heldReason`, `labels`. Every button ≥ 44 px. Model
  `cameraScanModel.ts`, tested.

## ISR v2 W0 — BucketSplit + EquationStrip — 2026-12-14

- **`BucketSplit`** (new, own entry `floor/BucketSplit`): one received quantity split into Pass / On hold / Failed /
  Scrapped (boards I21, I22, I27, I29, I30). Controlled (`total`, `value`, `onChange`), `buckets` picks and orders the
  buckets shown, `rest` makes one bucket "the rest" (I21: "Good is the rest", drawn without steppers). Sums checked: a
  status line says "2 left to place" / "3 over" in words; `bucketHeldReason` holds the host's save with the same words.
  Each bucket: −10 − [number] + +10 (`bigStep={null}` = ±1 only, as the boards draw it), 44 px targets, a + stops at
  the room left; the number is a spin button (↑ ↓, Page ↑ ↓ ten, Home / End). Four across, two, or one per row (name
  left, steppers right) by its own width; tone stripe on top. Words: `BucketSplitLabels.ts` (English from I21). Model
  `bucketSplitModel.ts`, tested.
- **`EquationStrip`** (new, own entry `components/EquationStrip`): the "why this number" line — terms with operators
  (+ − × ÷) and an emphasised result, "On hand 13 − reserved 3 − buffer 1 = 9 to sell" (look of S03 / S03b / S03P
  `st-calc`), an optional note ("· drift Shopify −1", `noteTone`). Wraps between whole terms on a phone; a screen
  reader hears one sentence with the operators in words (`labels`); not known = "—". No hook. Model
  `equationStripModel.ts`, tested.

## ISR v2 W0 — DayBars marker + signed, OfflineBanner phone, DetailModal list label (isr2/w0-ds3) — 2026-12-14

- **`DayBars marker`** (boards R05 forecast tab, S15): `marker={{ at, label, forecastLabel? }}` draws a thin dashed
  line in the track BEFORE the day `at`; that day and the later ones are the forecast, drawn as a light outline
  (`--nds-primary-soft` + a 1 px `--nds-primary` inset), so actual vs forecast is never colour alone. `aria-hidden`, not
  a Tab stop: ← → walk across it. An `at` that names no day draws nothing. Model `forecastStart`, tested.
- **`DayBars signed`** (board R12 cash flow): a zero baseline; days above zero grow up, days below grow down in
  `--nds-viz-bad`, on one scale. Plain bars only: `keys` / `parts` are ignored with `signed`. Model
  `dayBarsSignedView`, tested. Both are additive: without them the markup is unchanged.
- **`OfflineBanner`** (board I48): `description` (a sentence under the title, or the server's refusal sentence) and
  `countPlacement="below"` (the waiting count on its own line, the queue button under it, for a phone column). Without
  them the markup is unchanged. Markup test.
- **`DetailModal`** (Addendum 1, boards I12, S03, R04): `nav.listLabel` names the list before the counter:
  "Receiving · 1 of 3". New optional word `listPosition(list, counter)` (a host's own full word set stays valid).
  Model `detailPosition`, tested.


## Outbound order window (ov2v/w3-order-window, Layout B) — 2026-12-14

- **`NextStepHero`** (new, own entry `components/NextStepHero`): a record's ONE next step at the top of its detail — one
  sentence, why, a due line (a DueCell bar) and ONE action; tones neutral · info · success · warning · danger on the
  `--nds-<tone>-soft` surfaces with a hairline all round (no left accent bar, unlike `Banner`); an icon per tone (or
  `alert` / `pause` / `go` / `ok`); `aria-live="polite"`; `loading` = spinner, "Reading…", skeleton action, the due line
  kept. Phone (≤ 760 px): the action on its own line, full width, 44 px. Model `nextStepHeroModel.ts`, tested.
- **`DetailModal lead`**: a block fixed under the header, above the tabs, on every tab (the order window's hero).
- **`DetailModal fixedHeight`**: always min(880 px, the viewport) tall (`.nds-modal.detail.is-fixed`); the body scrolls,
  nothing jumps between tabs or rows. A phone keeps the full sheet.
- **`Tabs` `flag`**: a node drawn after the count (`.nds-tab-flag`), for a tab that holds a blocker ("⚠ On hold").

## Outbound fix batch V (F9, leftovers) — 2026-12-14

- **`PageHeader phoneCompact`**: on a phone (≤ 760 px) the header is the title (one line, ellipsis, its words in a
  `title`) and ONE actions row that scrolls sideways; the eyebrow and the subtitle are not drawn. Desktop unchanged. The
  Outbound shell sets it (a pinned header took 330–400 of 844 px at 390).
- **`FloorTile hint`**: takes a node as well as words (the Pack phone tile draws the oldest-wait `AgeBar`, board O15a).
- **`EndState`**: in a narrow column (a phone) every button is a 44 px target, the reference's copy button 44 × 44 (R-V5).
- **`InfoTip`**: its icon carries `nds-infotip`: the standard 2 px focus ring (was the browser's 1 px) and, under
  `phoneTouch`, a 44 px hit area centred on it.

## Outbound fix batch V (F1) — 2026-12-14

- **`StageBar`**: share percents give equal counts equal percents (2 and 2 are never "16 %" and "15 %"; the sum may stay a
  point or two under 100 then). Phone share chips (two to a row) wrap a long label at a space instead of cutting it ("In
  progress"). `phone="scroll"` flow nodes are 44 px tall (label over number; the sub line stays in the name only).
- **`FilterBar`**: the phone button always reads "Filters (n)", 44 px; the phone sheet draws short multiselect / listbox
  fields as pressable chips (`sheetUsesChips`); a multiselect's `allLabel` names its first row ("All channels"); option
  counts sit at the row's right end.
- **Touch inputs**: `Input touch` and fields under `phoneTouch` make the input itself 44 px. `SuggestField touch`.
- **`PageHeader`**: icon-only actions stay on the title's row on a phone.
- **`WorkspaceSubheader rowSize="roomy"`**: menu rows on a 46 px pitch (Outbound board O01).
- **`AreaFrame inset="tight"`**: a `page` frame keeps the 16 px inset at every width (Outbound R-V6).
- **`GridCardList`**: the search shares the bar with the tools and Select on a phone (basis 6rem).
- **`AgeBar words`**: the age in the host's own units ("2 d").
- **`DayBars`**: on touch the whole track is the hit area (a finger names the day under it, slides along the days,
  lifting picks it with `onPick`); the idle line reads `idleTouch` ("Tap or slide …") on a touch screen.
- **`RunwayChart`**: on a phone the target tick is left out when it would run into an end ("Day 51Day 65"); the "Now"
  words right of their line wrap within the plot instead of running off it.
- **`Tabs` overflow="scroll"**: follows the strip's own width too, and a reveal that would stop short of an end by less
  than the fade goes to the end, so the active last tab is never left under the end arrow (FBA "Run log" on a phone).
- **`Waterfall` step `tone`**: `info` (blue) and `good` (green) override the tone the sign gives (boards F01 / F04).

## Shipments visuals — 2026-12-14

- **`MilestoneTracker` compact, `stepOf`** (default true): `stepOf={false}` drops "Step 3 of 6" after the step's name (a
  grid row; the dots say it, the screen-reader list keeps every step). When every step is done, compact now names the
  last step with its `since` ("Delivered · 2 days") instead of nothing. Outbound Shipments' "Where it is" column
  (boards O18–O20).
- **`DueCell` bar, `lateInHours` and `title`**: late words stay in hours ("51 h", never "2d late") for an age against an
  hour limit; `title` puts the whole words in a tip. Shipments' Problem cell ("No pickup" / "No carrier scan", board O20).
- **`Tabs`**: when no tab is active (a page shows a view outside the bar), the first enabled tab is the bar's one Tab stop,
  so the bar stays reachable by keyboard. Shipments' Trash moved from a tab to a toolbar chip (board O21).
- **`GridCardList` `meta`**: a slot beside the count, before the sort, outside the count's live region (Shipments' phone
  "Trash 4" chip, board O18LabelToBuyPhone).

## `StageBar` flow — a node not counted keeps its line — 2026-12-14

- **`StageBar` flow**: a node whose value is null on a read that answered (`status="ready"`) now shows its `sub` line under
  the "—" ("Held stock — not logged yet", "Rule — 2 rules on"); a loading or failed read still shows none. Outbound visual
  pass, Warehouse routing "How a warehouse is chosen" (boards O32 / O32b).

## `BarList` — a row with no value says why — 2026-12-14

- **`BarList`**: a row whose `value` is null prints its own `valueText` when given ("not counted"), else the list's "—" as
  before, and draws its track as a dashed outline (a place on the scale that is not counted, never a zero bar). Outbound
  visual pass, Shipping rules waterfall: the last row "Default carrier — everything else · not counted" (board O30).
## Pick lists and Pack visuals — 2026-12-14

- **`StageBar` share, 44 px chips on a phone** (Owner rule 12-14: phone touch targets ≥ 44 px; kit VIZ.md): under 760 px
  of window every pressable share chip is at least 44 px tall, with or without an AreaFrame `phoneTouch` host. A
  read-only legend chip (a span) keeps its size. The Ship queue's Due bar gets it too; with `phone="scroll"` the chips
  stay one sideways row. The `touch` prop is no longer needed (deprecated; it still compiles and adds `is-touch`).
- **`AgeBar`** (`components/DueCell`, new; model `ageBar`): how long something has waited, as a bar against the list's
  oldest wait, with its words ("2 h 10", "40 min"); amber from `warnMinutes` (default 120). The Pack home's Waiting
  column and its "Oldest wait" bar (board O15a) use it. Read as an image with its words; no colour alone.

## Ship queue Due / Today bars — 2026-12-14

- **`StageBar` share, several picks**: `selected` may be a list (a multi-select filter, the Ship queue's Due chip); each
  listed chip is pressed and a press sends that chip's id for the host to toggle; Esc still sends null (board O02).
- **`StageBar` share, `phone="scroll"`**: under 480 px the chips stay one row that scrolls sideways (board
  O02ShipQueuePhone's Due bar); default (`grid`) unchanged.
- **`StageBar` share, `headOnly` + `summaryTitle`**: the head row alone, its summary cut with "…" and its full words in the
  title (the phone's one-line Today bar). `summaryTitle` works on every share and meter head.
- **`StageBar` flow node width** (fix, lead 12-14): a node is never narrower than its words (`minmax(min-content, 1fr)`),
  so "2 orders · 2 parcels" stays whole at 1440; under 1100 px of its own width the nodes are equal again and the second
  line wraps to two lines (the strip stays one row).
## `Card pressLabel` + `tone="warning"`, `StageBar percent` — 2026-12-14

- **`Card` `pressLabel`** (with `onClick`, no `header`): the card stays a `<div>` and ONE stretched `<button
  class="nds-card-press">` named by `pressLabel` covers it (`aria-pressed` from `pressed`), so the card may hold its own
  focusable parts — an InfoTip, a link — which sit above the press. Pressed outlines the card as `.nds-card.btn` does.
  Without `pressLabel`, `onClick` still makes the whole card the button. **`tone="warning"`**: a warning edge (a channel
  in dry run or off); the words inside say it too. Outbound visual pass, Tracking channel cards (board O23).
- **`StageBar` `percent={false}`** (share): a counts-only legend, no "17 %" per chip (Tracking channel cards). Default
  unchanged.
## `StageBar` meter `gap` parts + `bare` axis — 2026-12-14

- **Meter segment `gap: true`**: track before the next part, left out of the words — a window's place in a day (End of
  day pickup lanes, 08:00–20:00, board O34). A marker with empty words draws no marks row (a plain "now" tick).
- **Meter `bare`**: only the markers' words, no bar and no words, `aria-hidden` — one shared time axis under a list of
  lanes.

## Outbound pipeline strip in the band — 2026-12-14

- **`WorkspaceSubheader` tabs slot + `StageBar` flow** (`styles/patterns.css`): a flow StageBar placed in the band's
  `tabs` slot takes the page header's side room and 10 px under it (board V01PipelineStrip; the Outbound shell draws it).
- **`StageBar` flow, phone scroll** (fix): the red edge dot is measured again when a red node appears or the status
  changes; before, a strip that loaded with "…" never showed the dot once the counts arrived (board V01PipelineStripPhone).
- **`StageBar` flow, phone scroll** (fix): the page's node is really scrolled into the middle on load (it was measured
  with `offsetLeft`, which is 0 inside its positioned `<li>`, so the row never moved).
- **`FilterBar` chips, listbox** (fix): options that carry their own `''` row ("All", the inline bar's form) get no second
  "any" row (two "All" rows and a duplicate React key before).

## `RunwayChart` — days of FBA stock, hand-drawn — 2026-12-14

- **`RunwayChart`** (`charts/runway`, its own entry, `'use client'`; Outbound visual pass D5; markup and CSS = the
  approved boards' kit `viz.css` Part B §4, board V00VizParts). A stretched-viewBox SVG for the marks and HTML for every
  word (no chart library, renders on the server): the now line (drawdown by speed, steps at each inbound), the
  after-send line (dashed and labelled), the send as the area between them, a capped send hatched with its reason, out of
  stock on the baseline ("Out 4 d before the send lands"), the target rule. **Bands are props** — no 14 / 28-day
  thresholds are assumed. The plot is one Tab stop (← → a day, Shift seven, Home / End) with an aria-live day line and a
  hidden table twin; `size="row"` (40 px list row, send number only, no Tab stop); `speed` 0 = the reason, no line. Its
  model's need matches `@nexus/shared` `fbaNeed`.

## `CountMeter` — "3 of 5" as cells, dots or a ring — 2026-12-14

- **`CountMeter`** (`charts/count-meter`, its own entry, no hooks; Outbound visual pass D4; markup and CSS = the
  approved boards' kit `viz.css` Part B §3, board V00VizParts). `shape="cells"` (one per unit: done / wrong / todo, a
  wrong unit is a red cell with × and the words say it), `"dots"` (tracking tries, an `after` slot for a Countdown),
  `"ring"` (an SVG arc, the number in the middle; sm 28 / md 40 / lg 160 px). Display only: `role="meter"` with
  `aria-valuetext` ("3 of 5 scanned"); over max says "6 of 5 · 1 too many" in danger words. Replaces the page spec's
  ProgressRing (plan §2 ruling).

## `StageBar` — stages with counts: share · meter · flow — 2026-12-14

- **`StageBar`** (`charts/stage-bar`, its own entry; Outbound visual pass D2; markup and CSS = the approved boards' kit
  `viz.css` Part B §2, board V00VizParts). `variant="share"`: one bar cut into proportional parts (2 px gap) and a chip
  per part — the chips are the controls (`onSelect` toggles with `aria-pressed`, a segment `href` makes a link chip,
  neither = a read-only legend); whole percents that add to 100; a part with nothing is held (no sliver, its chip
  `aria-disabled` + why in a Tooltip); all zero = one line; `status` loading ("…") / failed ("—", never 0).
  `variant="meter"`: parts against `max` (rest = track), goal / limit `markers`, over max in danger words, `role="img"`.
  `variant="flow"`: the pipeline strip — nodes joined by chevrons, branch nodes after a divider, red `late` words,
  `aria-current` node, a `bracket` under main nodes, an `end` slot; `phone="scroll"` = one sideways row on a phone with a
  red edge dot while a red node is off screen (lead ruling V3). One Tab stop, ← → / Home / End, Esc clears a pick.
  Replaces the page spec's FlowStrip (plan §2 ruling).
## Viz extensions (D3): MetricStrip `trend`, DayBars stacked + pick, MilestoneTracker `since` / `late` / `yourTurn`, LimitMeter `lg`, DueCell `bar`, FilterBar `chips` — 2026-12-14

All additive (Outbound visual pass, plan §2 D3 + P1 N3 / N7 + ruling V4; the approved boards V00VizParts and
V02FilterChips, kit `viz.css` Part B §5–§6). A caller that passes none of the new props renders as before.
- **`MetricStrip` `trend`** `{ values, label, shape?, format? }` on a tile: a fluid `Sparkline` (`line` by default) in
  `.nds-metric-body`, secondary text tone; fewer than two readings draw nothing (`metricTrendShown`).
- **`DayBars` `keys` + each day's `parts`**: stacked in fixed key order with a key in words; a `bad` part is hatched
  (`dayBarsParts`, shares sum to 100). **`onPick` / `active`**: bars become toggle `<button aria-pressed>` (press again
  clears, `pickNext`), the rest dim; still one Tab stop (the picked day).
- **`MilestoneTracker`** per step `since` ("51 h in this step"), `late` (`true` or words: danger mark with a warning icon,
  the words, a red connector; in `compact` a red ringed dot and the words beside the step) and `yourTurn` (a "Your turn"
  tag). The screen-reader line says them (`MilestoneView.line`). Labels `late`, `yourTurn`.
- **`LimitMeter` `size="lg"`**: the pack station weight gauge — a 44 px bar, bigger value, a scale of words under the bar
  (`limitScaleWords`, or the host's `scale`).
- **`DueCell` `variant="bar"`** + `now`, `capHours` (72), `windowHours` (24): short words ("21h late", "4d late",
  "Today, 3h left", "Tomorrow, 21h") and a 48 px bar — red with the hours past the due instant (full + end tick at 72 h),
  amber as the due time nears; no date = words only (`dueBar`, `dueBarWords`). Labels `lateHours`, `lateDays`,
  `todayLeft`, `tomorrowIn`.
- **`FilterBar` `layout="chips"`** (place it in a `GridToolbar`): one field chip per filter ("Channel", pressed
  "Channel: Amazon, eBay", more than two "Market: 3"), a `sort` chip ("Sort: Ship by ↑"), Clear held while nothing is set
  ("No filter is set"). Click / Enter / Space / ↓ opens the DS MultiSelect panel (ticks, one pick, or the date / range
  fields); Esc closes; Backspace / Delete clears a pressed chip. ≤ 760 px: one "Filters (n)" button and the full-screen
  sheet (with a Sort field). New dimension kind **`dateRange`** (one from–to window: one chip "Created: 1–9 Dec", two date
  boxes in the panel, inline row and sheet); `FilterBarOption.short`. Words: `filterChipsModel.ts`.

Catalog: `VizExtensionsExample.tsx` (every extension, light and dark, 1440 and 390).

## Data-viz palette `--nds-viz-*`; Heatmap steps + `cellTone`; theme-aware chart inks — 2026-12-14

- **`--nds-viz-*` tokens** (Outbound visual pass D1; values = the approved boards' kit `viz.css` Part B §1, light and
  `.dark`): `cat-1 … cat-6` categorical (fixed order, a 7th series is "Other" = `neutral`), `seq-1 … seq-5` one blue
  ramp, `good / warn / bad / neutral` status marks, chrome `track / grid / axis / target / gap`. TS twin `viz` in
  `tokens/colors.ts`. Every categorical, seq-3…5 and status mark clears 3:1 on surface and sunken in both themes
  (`tokens/viz.vitest.test.ts`). Pinned light in `shared-shell.css`. `data-tone="cat-N | seq-N | good | warn | bad |
  neutral"` sets `--nds-viz-c` on any element (`components.css`) for the new chart parts.
- **`Heatmap`**: 5 steps of `--nds-viz-seq-*` through a class (`.s1 … .s5`, `heatStep` in `heatmapModel.ts`; was one
  fixed blue at an opacity, `heatAlpha` removed), so dark mode swaps the ramp; **`cellTone`** paints a measured cell
  `good / warn / bad / neutral`; `'use client'` (hooks in the `components` barrel).
- **`BurnDownChart`, `PerformanceGraph`**: inks and chrome are `var(--nds-viz-*)` / `var(--nds-text-3)` strings, so they
  follow `.dark` (were light literals). `chart` in `tokens/colors.ts` is deprecated and keeps only `actual`, `cap`,
  `reference` for app callers; `positive / neutral / negative` moved to `var(--nds-viz-good | neutral | bad)`.
- **`BarList`**: series tones `cat-1 … cat-6` for "by carrier / by channel" (status tones stay for status).

## One sheet footer; an area's phone touch sizes; one focus ring for crumbs, selects and dialog links — 2026-12-11

- **`GridSheetFooter`** (`grid/toolbars`, Outbound v2 round 2, lead ruling L2): the ONE footer of a docked sheet page —
  the count words (the live region), then the pages with "Rows per page" only when there is more than one page (one page
  size: no size control), then the round `?` with the keys. `touch` (a phone): 44 px page buttons, no key hint. Replaces
  the three forms the Outbound pages drew (a `?` strip, a pager with an info glyph, a bare count row).
- **`GridCard dock`** runs edge to edge with square corners and no side rule (it kept the card's rounded corner at the
  viewport's edge); its footer stays at the card's bottom edge when the body is short (an empty state).
- **`AreaFrame phoneTouch`** + **`lib/phoneTouch`** (`PhoneTouchProvider`, `usePhoneTouch`, `phoneTouchClass`,
  `PHONE_TOUCH_CLASS`; exported from `patterns`), L3 / R9: an area turns the phone touch sizes on ONCE. At ≤ 760 px every
  DS control in the frame is a 44 px target whatever its tier — buttons (not `inline`), fields, selects, Listbox and
  MultiSelect triggers and their options, tabs and the strip's arrows, segments, filter chips, steppers, page buttons,
  menu items, Close, a tick's label; switches, crumbs and the "+n more" trigger get a 44 px hit area without moving
  their line.
  Modal, Drawer, Menu, Listbox and MultiSelect put the class on their portal root inside such an area. Desktop and every
  other area are unchanged.
- **`GridCardList`**: `touch` left out inside an `AreaFrame phoneTouch` on a phone-width screen is on. "Show n more" is a
  full-width, 44 px card button (board O33OrdersListPhone), as the foot's.
- **Focus ring**: crumbs, Select, Listbox and MultiSelect triggers, and links in a dialog draw one ring — 2 px of the DS
  blue (`--nds-primary`); the MultiSelect trigger had none (the browser's 1 px auto ring).

## Thumbnail `icon`; a SKU in a phone card stays whole — 2026-12-11

- **`Thumbnail icon`**: the empty box (no `src`, or the picture failed) draws this icon instead of the image icon — a
  parcel uses `Package` (board O35OrderDetail). With `alt=""` the box is decorative (`aria-hidden`), not "No image".
  Left out, nothing changes.
- **`GridCardList` cards**: a grid cell's sub-line (`.nds-cell-sub`) wraps inside a card and its `.nds-cell-sku` keeps
  every character (a SKU wider than the card breaks between characters); the grid row keeps its ellipsis
  (boards O33OrdersListPhone, O18LabelToBuyPhone: "MOSS-BOOT-BRN-43 × 1", not "MOSS-BOO…").

## GridCard can dock under a sheet page's pinned band (Outbound v2 sweep) — 2026-12-11

- **`GridCard dock`**: on a sheet page (`AreaFrame kind="sheet"`, whose band stays pinned while the head above the card
  scrolls away) the card is exactly the viewport below the band — it reads the frame's measured `--nds-grid-sheet-dock`,
  as `GridSheet` does — with the sheet's floor (`--nds-grid-sheet-min`). The grid inside is `fill` (not `autoHeight`), so
  once the page is scrolled to the card its toolbar and column headers sit under the band and the rows scroll inside it
  (Owner D16). A wrapper the page needs around the grid passes the room on with `nds-grid-card-fill`. Off by default:
  every other GridCard is unchanged. On paper (`@media print`) the card grows with its rows.
- **`useSheetDockEnd(band, enabled)`** and **`sheetDockStyle(dock, end?)`**: the room the viewport keeps under the app's
  scroll container (the shell's Ask AI strip, R11: `#main-content` ends 72 px above the window's edge), stamped by
  `AreaFrame kind="sheet"` as `--nds-grid-sheet-dock-end` and read by `GridCard dock`, so the card ends where the page's
  scroll area ends. `GridSheet`'s own height is unchanged.

## Code128 to scale; Select touch; GridCardList sort and card link 44 px; detail tabs 44 px on a phone — 2026-12-11

- **`Code128 modulePx`**: to scale — the symbol is (modules + 20) × `modulePx` CSS px wide, never stretched to its
  container; each bar a rect of whole modules in pure black. Left out, it fills the container's width as before. The
  encoder moved to `@nexus/shared/barcode` (re-exported here), so the preview, the label PDF and the ZPL draw the same
  modules (FNSKU labels plan §3.1).
- **`snapModulePx({ moduleMm, pxPerMm, pixelRatio, totalModules, maxPx })`**: one module in CSS px such that every bar is
  a whole number of device pixels (round, or round down when the symbol would pass `maxPx`; never under one device px),
  so equal bars draw equal and nothing shimmers on a resize. Exported from `components/LabelPreview`.
- **`Select touch`**: at least 44 px tall whatever the size tier, as `Button touch` and `Input touch`.
- **`GridCardList touch`**: the sort select is `Select touch` (44 px, was 28); the card's title link gets a 44 px tall
  hit area (a box of its own, centred on its line), so a thumb finds it and the card does not move (R9).
- **`GridCardList` header box**: its visible words are "n selected" again, the name (`labels.selectAll`, e.g. "Select
  all shown") for a screen reader only (board O18ShipmentsPhone; Outbound Shipments had made the name visible).
- **`DetailModal`** on a phone (≤ 760 px): every tab of its tab row is a 44 px tall target; a link tab centres its words.

## Touch sizes, FloorButton links, focus rings on Close and a tab panel; the shell's one blue — 2026-12-11

- **`Button touch`** and **`Input touch`**: at least 44 px tall (an icon button 44 px wide) whatever the size tier — the
  same `touch` flag as Tabs, Menu, GridCardList and GridPager. For phone banner actions and a station's fields.
- **`FloorButton`** `href` + `linkAs`: the same look and size as an `<a>` that navigates (the host passes its workspace
  `Link`; default Next's). Held, it stays a button and does not navigate.
- **`FloorTile.icon`** is optional: without it no icon slot is drawn (word + number tiles, board O15aPackHomePhone).
- **`.nds-btn.inline` beats `.xs`**: the `xs` rule moved above `.inline`, so an `xs inline` button keeps no padding
  and the sentence's font (it kept 4px/9px and 11.5px).
- **Focus rings**: `.nds-modal-x:focus-visible` and `.nds-detail-body[role=tabpanel]:focus-visible` draw a 2 px
  primary outline (they had none; the Outbound order popup patched it with `:has()`).
- **Detail popup title wraps on a phone** (≤ 760 px), long ids break anywhere; it was cut with an ellipsis. The title asks
  for its own width (`flex: 1 1 auto`) beside Close; Prev / Next take the next line (`order: 1`) when both do not fit.
  Close's ring sits inside its box (`outline-offset: -2px`), so the phone header never clips it.
- **`GridCardList` Select** is a bordered `secondary` button at the list's size (board O18ShipmentsPhone); it was `quiet`.
- **Shell (R11)**: the rail's current item, the brand mark and the avatar draw `--nds-text-inverse` on the primary
  (white light, navy dark) — the app shell no longer sets a blue-600 `--nds-primary` of its own. Phone controls of the
  area navigation (`WorkspaceSubheader` toggle, its drawer buttons, links and chevrons) are 44 px (were 40).
- **Rail keyboard (R11)**: the collapsed rail's chevrons, header (pin, workspace) and footer (recent, user) are visually
  hidden but stay in the Tab order (out of flow, `opacity: 0`, no pointer) instead of `display: none`, which dropped the
  focus to `<body>` after every parent row. Every rail control draws a 2 px `--nds-rail-current-fg` ring.

## GridCardList `sortChoices`; a field may step aside in select mode — 2026-12-11

- **`GridCardList`** `sortChoices` (`[{ sort: CardSort | null, label }]`): the sort control shows only these choices, in this
  order, with these words ("Newest first / Oldest first", board O18ShipmentsPhone). Left out: the list order, then every
  sortable field up and down, as before.
- **`CardFieldOverride.hideWhileSelecting`**: the field is not drawn while select mode is on, so a card's own buttons step
  aside for the ticks (board `showAct`). Replaces Outbound Shipments' `:has(.nds-cardlist-all)` CSS rule. Off by default.

## Header tick says what it selects; DS grid words survive a page's localeText — 2026-12-11

- **`NexusGrid`** names the header tick from `rowSelection.selectAll`: `currentPage` (the `gridSelection()` default)
  "Select all rows on this page", `filtered` "Select all shown rows", `all` (AG's default) "Select all rows"; its
  keyboard hint says the same reach. Row hints: "Space selects this row" / "Space clears this row".
- **`NexusGrid`** merges a page's `localeText` over the DS words: the page overrides only the keys it names (before,
  it replaced the whole table — the products page lost every DS word).
- **Density reach, said plainly:** a grid's loading skeleton (`GridLoadingOverlay`) now follows the grid's `density`
  prop; `DataGrid` cells read its `size` tier (a Thumbnail in a cozy DataGrid is 40 px); a grid nested in another
  grid's cell without its own prop follows the outer grid, on purpose.

## NexusGrid `density` reaches the cells; selection ticks named — 2026-12-11

- **`NexusGrid`** `density` now reaches the grid's own cells: the grid wraps its subtree in a `GridDensityProvider`
  with the density it settled on. Precedence: the prop > the nearest outer `GridDensityProvider` > Spacious. Before,
  the prop sized the rows only, and a `Thumbnail` (or the loading skeleton) in a compact grid read Spacious — a 56 px
  photo in a compact row (Outbound v2 ship queue wrapped itself in a provider). A grid without the prop is unchanged.
  `DataGrid` passes its `size` tier, so a `Thumbnail` in a DataGrid cell now follows the DataGrid's rows.
- **Grid locale**: the selection column's ticks are named in the DataGrid's words — header "Select all rows" (AG:
  "Column with Header Selection"), row "Select row" (AG: "Press Space to toggle row selection"), a locked row
  "Selection unavailable". AG adds the checked state itself.

## Touch size; GridCardList select mode follows an emptied selection — 2026-12-11

- **`touch`** on `GridCardList`, `Tabs`, `GridPager` and `Menu` (Outbound v2 ship queue on a phone, board
  O02ShipQueuePhone; the Owner's floor rule): 44 px targets — the card list's buttons and tick boxes (a card's tick a
  22 px box centred in its 44 px label), each tab, the page buttons, the menu's trigger and items. Left out, nothing
  changes.
- **`GridCardList`** select mode ends when the page empties the selection itself (its bulk run, its Clear:
  `cardSelectModeEnds`), and Select takes the focus the bulk bar took with it. A box unticked on the list keeps select
  mode. `cardSortChoices` never offers a `footer` column.

## GridCardList `footer` field — 2026-12-11

- **`GridCardList`** a column placed `footer` (`fields: { action: { role: 'footer' } }`; Outbound v2 ship queue, board
  O02ShipQueuePhone) is drawn under the card's label: value lines as `.nds-cardlist-foot`: the card's own buttons, the
  card's width, 44 px for a thumb. Before, a card's buttons could only sit in a subtitle line, above the fields. No other
  role moves.

## GridViewsMenu `heldReason` — 2026-12-11

- **`GridViewsMenu`** `heldReason` (Outbound v2 ship queue, board O02c Views menu): when the person may not save views
  (the API's `/api/saved-views` writes need 'Edit products'), every writing verb (New view…, Save as view…, Update,
  Rename…, Duplicate…, defaults, sharing, Delete…) stays in the menu, held with the reason as its second line; the views
  still apply. `heldViewVerbs(items, reason)` is the pure step. Left out, nothing changes.

## DayBars — 2026-12-11

- **`DayBars`** (`charts/day-bars`, its own entry point; Outbound v2 analytics, board O29Analytics "Shipments per day"):
  a count per day as vertical bars on the busiest day's scale (an empty day keeps a 2 % stub), the axis words under the
  first and last bar, and a line naming the day pointed at (aria-live). One Tab stop; ← → move a day, Home / End the
  ends. Each day brings its own words; `labels.idle` is the line's resting text. Tokens only; 90 days fit a phone.

## RadioCard `aside` — 2026-12-10

- **`RadioCard`** `aside` (Outbound v2 order popup, board O08 rates): content at the card's end, centred on its height —
  the price each rate is compared by. Left out, nothing changes.

## AreaFrame keeps the Ask AI button's room on a phone — 2026-12-10

- **`AreaFrame`** (styles/patterns.css, Outbound v2 shell-phone-fix): below 720 px, while the floating Ask AI button is
  on screen (`[data-nds-fab]`), the page (`sheet` and `page` kinds) ends with the button's footprint of room
  (`--nds-fab-reserve-block`), so the last row of controls scrolls clear of it — the rule the older app shell
  (`.h10-main`) already follows. Desktop unchanged.

## DetailModal `loadingBody` — 2026-12-10

- **`DetailModal`** `loadingBody` (Outbound v2 order popup, board O10a): what the body shows while `loading`, instead of
  the one "Reading…" line — a skeleton of the record's own layout with its own words ("Reading the order…"). The dialog
  stays `aria-busy`; left out, nothing changes.

## GridPager `hidePageSize`; GridKeyHint pager Esc — 2026-12-10

- **`GridPager`** `hidePageSize` (Outbound v2 pick lists, board O11): the page buttons alone, no "Rows per page".
- **`GridKeyHint`** `placement="pager"`: Esc hides the keys while the glyph keeps focus (WCAG 1.4.13); the next hover or
  focus shows them again. Markup: the glyph now sits in one plain `<span>`.

## SuggestField — 2026-12-10

- **`SuggestField`** (`components`, Outbound v2 scan box, boards O01/O02): a search box (DS `Input size="sm"`, a leading
  icon) whose matches open below it in the DS menu panel (portaled, `usePopoverPosition` align end). ARIA combobox:
  focus stays in the box, ↑/↓ move the highlight (`aria-activedescendant` / `aria-selected`), Enter opens it (nothing
  highlighted: `onEnter`, a scanner's Enter), Esc closes the list, a second Esc empties the box; a click outside closes
  it. Items: `{ id, name, desc?, href?, onSelect? }` — a link is a real `<a>` (`onNavigate` for client routing); `note`
  is a heading row after them ("No order or SKU matches yet"). App-free: the caller reads (debounce, abort). Pure
  `suggestListShown`. CSS: `.nds-suggest`, `.nds-suggest-field`, `.nds-suggest-list`; `.nds-menu` now also draws
  `a[role=option]` rows and the highlighted option (`[aria-selected=true]`) like a menu item on hover.

## GridPager `count` — 2026-12-10

- **`GridPager`** `count` (Outbound v2 tracking, board O23): words between the grow and the page buttons ("5 uploads"),
  muted small (`.nds-grid-pager-count`, the board's `kit-muted`). Left out, nothing is drawn; other pagers unchanged.

## A Tag that explains itself: `.nds-tag-tip` — 2026-12-10

- **`.nds-tag-tip`** (styles/primitives.css): the focusable host around a `Tag` that carries an explanation (Outbound v2
  OrderTags: Prime, Business, Gift). Tab reaches it, the DS focus ring draws around the pill, and the `InfoTip` it sits
  in opens on focus as on hover. CSS only; no component changed.

## FilterBar `date` kind — 2026-12-10

- **`FilterBar`** dimension `kind: 'date'` (Outbound v2 tracking, board O23): one day, ISO `yyyy-mm-dd` ('' = no filter),
  drawn as the board's small DS field with a native date box (`Input size="sm" type="date"`), named by its label.
  `min` / `max` keep a window in order; a from–to window is two fields ("Queued from", "to"), as drawn. Counted by
  `filtersOn`, summarised by `filterSummary` ("Queued from: 1 Dec 2026", pure `dateWords`). Other kinds unchanged.

## Outbound v2 grid parts: select all matching, bulk result, key hint, large thumbnail — 2026-12-10

- **`SelectAllMatching`** (`grid/toolbars`) for `GridToolbar`'s count while rows are ticked: "Selected 3 of 50 on this
  page", the offer "Select all 64 matching" when the whole page is ticked and more match, "All 64 matching orders are
  selected". Pure `selectionWords`, `offerAll`, `selectAllWords`, `chunkIds` (calls of at most `BULK_IDS_PER_CALL` = 200).
- **`BulkResultModal`** (`patterns`): what a bulk action did. `list="failed"` (O02d) lists the failed rows with the API's
  reason, Close + primary Retry; `list="all"` (O19b) tags every row Done / Failed, Retry secondary with its price and the
  page's `extra` actions. Retry sends only the failed ids; `heldReason` holds it. Pure `bulkResultWords`, `failedIds`.
  `SelectAllMatching` takes `labels` (`SELECT_ALL_MATCHING_LABELS`).
- **`GridKeyHint`** (`grid/toolbars`, ruling R-7): the ONE key hint of a grid page — `placement="sheet"` is the round `?`
  of the footer strip (hover / focus shows the keys, a click pins them, Esc or a second click closes them until the next
  hover or focus), `placement="pager"` the InfoTip glyph for `GridPager`'s `left`. Words from `keyHintWords`: "Keys: /
  Search · j Next row · …"; a held (disabled) key is left out.
- **`InfoTip`** `shown`: when given, the host alone decides when the tip shows. Left out, unchanged.
- **`Thumbnail`** `size`: `grid` (default, the density's box, unchanged) or `lg` (48 px, a phone card's order line).
  Pure `thumbnailBox`. Catalog: Outbound grid parts example.

## An area page's frame, with the sheet dock (Stock UI PR 0) — 2026-12-09

- **`AreaFrame`** (`kind="page" | "sheet"`, `subheader`): the area's band, then the page — moved from Bulk operations'
  frame with the same markup and CSS (`.nds-area-frame`, `-content`, `-sheet`, `-band`; root `[data-area-frame]`). `sheet`
  pins the band at the top of the app's scroll container and docks the DS sheet under it. App-free: the app passes the
  subheader (its `chrome` and plain-click navigation come from the web's `useAreaChrome` / `useAreaNavigate`).
- **`useSheetDock(band, enabled)`** (the band's measured bottom) and pure **`sheetDockStyle(dock)`** (stamps
  `--nds-grid-sheet-dock`). Bulk operations renders `AreaFrame`; its screens are unchanged. Catalog: AreaFrame example.

## ⌘Z puts a reset back (Bulk operations BULK-1d) — 2026-12-09

- **`useSheetUndo().operation.recordReset`** (`SheetOperation`, `SheetResetRecord`): a reset made inside the undo's
  operation is ONE ⌘Z step. "Before" is the cell's own value, "after" the inheritance: ⌘Z puts the own value back through
  the grid (a typed edit), ⌘⇧Z resets again through the scope's `resetCell` and shows what the cell followed when the
  reset was undone. A reset the server did not store leaves the history. The studio's `useSheetControl.reset` (cell menu,
  Delete → Reset, the bulk page's "Use base price") records each plain reset; a formula cell and a whole list stay out.

## OrderedList can hold its end buttons with a reason (Bulk operations AUTO-2) — 2026-12-09

- **`OrderedList`** `holdEnds`: the first item's Move up and the last item's Move down stay focusable and held with their
  reason (`firstHeld` "It is first already" / `lastHeld` "It is last already", optional words), never greyed out — the
  automation rule editor's ordered "Then" steps. Off by default: every list is unchanged. Catalog: OrderedList example.
- **`.nds-ordered-list`** has one column that may shrink (`minmax(0, 1fr)`): a wide item no longer pushes the row past its
  box, so the trailing buttons stay on screen at phone width.

## A sheet can dock under a pinned page header (Bulk operations PAGE-2d) — 2026-12-09

- **`--nds-grid-sheet-dock`** on `.nds-grid-sheet` (`GridSheet`, `SheetSurface`): when a page sets it (inherited) to the bottom
  of its pinned header, the box is exactly the viewport below that header, with no gutter — the page scrolls its head away
  and the sheet's toolbar and column headers then sit under the pinned header (Owner D16). Unset, every sheet keeps today's
  height (viewport − its own top − gutter).

## The sheet's lowest height is a variable (Bulk operations PAGE-2c) — 2026-12-08

- **`--nds-grid-sheet-min`** on `.nds-grid-sheet` (`GridSheet`, `SheetSurface`): the box's floor, 360 px by default, so every
  page is unchanged. A page whose head is tall on a phone (the bulk sheet's tiles and filters) sets more, so its rows keep
  room and the page scrolls (board Grid-phone: the sheet card 620 px under the tiles).

## JobProgress has a compact size for a grid cell (Bulk operations HIST-1) — 2026-12-08

- **`JobProgress`** `size="compact"`: a running job in a grid cell (board History-runs): the label (which then carries the
  count, "215 of 480") and the elapsed time on one line over a thin 5 px bar, 4 px apart; no count line and no note. The
  default (`md`, for a dialog) is unchanged. Catalog: JobProgress example.

## Find and replace in the product sheet's titles; the review marks changed words and keeps over-limit titles out (Bulk operations DS-5) — 2026-12-08

- **`FindReplacePanel`** (+ `SheetSurfaceModel.findReplace`): ⋯ → "Find and replace…" opens a panel under the sheet's bar
  (board "Find and replace in titles"): Find · Replace with · Match case · Whole word (both on) · In ("Title · IT", "All
  languages on screen") · Rows (the ticked rows, or every row on screen) · "41 titles match" · Review (held until there is
  something to find). Esc closes it. The surface reads the cells from the grid; a match in a cell that cannot be written
  is held, never changed. A host that opens it from its own button controls `open` / `onOpenChange`.
- The review is `ReviewChangesModal`: Now → New with the changed words marked, a note per line ("62 characters"), and a new
  title over a channel's limit kept out unless the person ticks "Include them — eBay cuts each title at 80 characters";
  Save reads "Replace in 38 titles". Replace hands the host ONE set of changes (`SheetCellChange[]`): the studio writes
  them through the grid inside its undo `operation` — one save, one ⌘Z. Rules and words: `findReplaceModel.ts`.
- **`ChangedWords`** + `.nds-changed-out` / `.nds-changed-in`: the words a change takes out and puts in, marked inside a value.
- **`ReviewChangesModal`**: `warnings` (passed to the panel, which always had them) — a keep-out choice is a `Checkbox`
  inside a warning.
- No key for it: a single key on a cell starts typing (`useGridShortcuts` takes single keys only), and ⌘F / ⌘H belong to
  the browser and the system.

## The product sheet pages by family, searches the server and opens or closes every family (Bulk operations DS-4) — 2026-12-08

New powers of the product sheet, opt-in, so the studio's one-family sheet is unchanged (its markup test passes as it was).
- **`SheetFamilyPager`** + `SheetSurfaceModel.pager`: pages of whole families (a family is never split), 10 · 25 · 50 · 100
  per page, 25 by default (`FAMILY_PAGE_SIZES`, `DEFAULT_FAMILY_PAGE_SIZE`); "1–25 of 340 products" (`familyRangeLabel`) and
  "Families per page". Its own bar between the grid and the status strip, as the board draws it. Held — never disabled —
  while a save is on its way ("Wait for the save to finish", read from the sheet's save status store).
- **`GridPager`**: `unit="families"` (a kind: picks "Families per page") and `heldReason` (page buttons and other sizes
  held). **`Pagination`**: `heldReason`. Without them both draw exactly as before (checked: the same HTML).
- **`SheetToolbar`**: `searchMode="server"` (a kind: "Find on every page"; calls `onSearch` once typing stops, 400 ms, or on
  Enter — each search is a new read) and `families` (the surface fills it from the root rows on screen: the count reads
  "25 families · 186 rows", and ⋯ offers **Open all families · Close all families** only while more than one is on screen;
  `familyRootCount`, `familyExpansionItems`).
- Catalog: the family pager (with a save in flight) and the sheet surface example with a pager and the server search.

## The product sheet's undo, header paste, operation batching, save status, row keys and field stamps move into the design system (Bulk operations DS-2) — 2026-12-08

The rest of the sheet's generic machinery moves from `apps/web/…/_studio/sheet/` into `grid/sheet/`, exported from `grid`,
so Bulk operations composes the same undo, paste and save path as the studio. No change in behaviour.
- **`sheetUndo`** (`SheetUndoHistory`, `undoShortcut`, `writeHistoryValues`, the edit-prior notes …) and **`useSheetUndo`**.
- **`headerPaste`** (`useHeaderPaste`, `planHeaderPaste`, `HEADER_PASTE_COPY` …).
- **`sheetOperation`** (was the batching core of the studio's `bulkOperation.ts`): `runBulkOperation` (one request per
  round, chunks within the server's bounds, the known-rollback retry), `postWithBusyRetry`, `newOperationId`,
  `nothingSaved`, `operationFence`, `bulkAnswer`. `runBulkOperation` now takes its sender as a required `post`: the app
  keeps `postBulkSave` and `directBulkSend` (they know the API's address and the keyed-command door).
- **`useSheetSaveStatus`**, **`sheetRows`** (was `productSheetRows`: `productSheetRowKey`, `productSheetRowPath`,
  `filterProductSheetRows`), **`sheetStamps`** (the field stamps a save carries) and **`optionLabel`** (how a closed-list
  code is shown).
- The studio imports the narrow files (`@/design-system/grid/sheet/<file>`), so a module that was light stays light.

## Breadcrumbs in the design system; the rail says the current page on every row; a PageHeader in a subheader band (Bulk operations SHELL-1) — 2026-12-08

The shell parts the Bulk operations area needs before its pages (DS gaps of its design, `DS-GAPS-FOUND.md`).
- **`Breadcrumbs`** (new, `patterns/shell/Breadcrumbs.tsx` + `breadcrumbsModel.ts`, exported from `patterns/shell` and
  `patterns`): the trail above a page's title, for the `PageHeader` eyebrow. `items` (`{ label, href, current? }`,
  outermost first), the app's `LinkComponent` (default a plain `<a>`), `labels.navigation` (default "Breadcrumb"). It
  draws the markup of the two hand copies it replaces — `<nav aria-label="Breadcrumb">`, a `<span>` per crumb, a hidden
  " › " before all but the first — and marks at most ONE crumb `aria-current="page"` (the deepest the host marks). New
  class `.nds-breadcrumbs`: its links take the eyebrow's colour, no underline (what the web's reset already drew). Reviews
  uses it (`reviews-crumbs.tsx`): the same DOM plus the class, the same pixels. Listings' `ScopeCrumbs` stays a hand copy.
- **AppRail**: every current row's link carries `aria-current="page"` — a sub-row ("Bulk Operations" under Products), a
  channel row and a market row too (before: only a top-level row). A parent tinted `.section` (one of its rows is the
  page) carries `aria-current="true"`: the collapsed rail hides its rows, so the parent's icon was the only row a screen
  reader could reach and it said nothing. `RailLinkProps['aria-current']` widens to `'page' | 'true'`. No new words.
- **Rail current sub-row colour**: new role `--nds-rail-current-fg` (light rail #134da3 7.21:1, dark rail #98bbf0
  7.76:1) and chrome token `--nds-chrome-current-fg` (#98bbf0: 7.76:1 light chrome, 6.71:1 dark chrome, 6.63:1 on the
  row hover). `.h10-subitem.on`, `.h10-subparent.on .subname` and `.h10-subsubitem.on` read it instead of the page's
  `--nds-primary` (blue-600 on the chrome rail: 3.18:1). The web's chrome pin maps it (`shared-shell.css`,
  `check-shell-pin-fresh.mjs` CHROME_PIN). In dark the web draws the same colour as before; the factory's rails have no
  sub-rows.
- **PageHeader in a subheader band**: `.nds-workspace-subheader-main > .nds-pagehdr` has no outer margin and its own
  room (`--nds-space-14` / `--nds-space-16`), for a page that puts its PageHeader in the band of a subheader that is NOT
  pinned (the toggle right before the title, board Kit-BulkNav). No page did before, so none changes.
- Catalog: "Breadcrumbs · the trail above a page title" (`BreadcrumbsExample`).

## The product sheet moves into the design system: `SheetSurface`, its toolbar, its states and its filter chips (Bulk operations DS-1) — 2026-12-08

The product studio's Information sheet renderer and its parts move from `apps/web/…/_studio/sheet/` into `grid/sheet/`, so
the studio and the coming Bulk operations page render the same component. Exported from `grid` (`@/design-system/grid`).
No change on screen: a markup test of the studio surface (Shared product, a channel, loading, held, failed) was saved
before the move and passes after it, byte for byte.
- **`SheetSurface`** (was the studio's `ProductSheetSurface`) with **`SheetSurfaceModel<Row, Page>`** (contract C1; was
  `ProductSheetModel`). The surface no longer reads the studio's contexts: the host fills four model fields — `chips`
  (`{ list, activeId, onToggle }`, the Rows ▾ filters), `languagesView` (the language filters lead Rows ▾), `drawer`
  (a node or `null`; the channel scope draws it beside the grid) and `footerNote` (a node; the studio passes its
  `SheetFooterNote`). `columns` is typed by **`SheetSurfaceColumns<Page>`**, what the surface reads from the host's column
  state (the studio's `useSheetColumns` fills it).
- **`SheetToolbar`** (+ `AbsentControl`), **`SheetLoadError`**, **`SHEET_STATE_OVERLAYS`** / **`sheetEmptyState`**,
  **`createSheetSaveStatusStore`** / `sameStatus`, the **`ViewChip`** shapes and helpers (`isViewChipVisible`,
  `viewChipCountLabel`, `viewChipSummary`, `viewChipIsAlarm`, …) and **`languageChips`** / `orderLanguageChips` — moved
  unchanged.
- CSS: `grid/sheet/sheet-surface.css` holds the held-languages rule (`.nds-sheet-hold`) and the channel body
  (`.cs-sheet-body`, the class name kept so the markup stays the same). The studio keeps its dialog rules.
- The factory does not use these parts.

## The last kit faults — a bar's name in two lines, a card number kept whole, a wide board that says it scrolls, one focus ring on the code, the grid's tick boxes (glitch hunt gh-b-44) — 2026-12-08

Five faults of the factory's visual review fixed in the shared parts (rows V12-P04#3, V12-P16#1, V12-P16#2, V13-P40#1 and
plan line gh-b-28). No prop, no export and no token changes; a part that had no fault draws as before.
- **BarList** (V12-P04#3): a name takes up to two lines (`-webkit-line-clamp: 2`), the drill-down button too, and the name's
  `title` says it whole. At 390 one line cut "SEED-LEA-110 · no colour" to "SEED-LEA-110 · no c…" beside its bar; a name
  that fits draws exactly as before (row height and button width measured equal at 1440). Commerce draws no BarList.
- **BoardView card number** (V12-P16#1): it breaks only at its spaces — each run (`labelRuns` in `boardViewModel.ts`, not
  exported from the folder) is one inline box (`.nds-bv-card-run`), broken inside only when wider than the whole card, and a
  lone mark ("·", "–", "/") stays with the word before it. "SEED-ASN-0001 · SEED-PO-0001" read "… SEED-PO-" / "0001"; now
  "SEED-ASN-0001 ·" / "SEED-PO-0001". The words and the card's name for a screen reader are unchanged.
- **BoardView wider than its room** (V12-P16#2): the lanes sit in `.nds-bv-frame`; while lanes lie beyond an edge it carries
  `data-more-start` / `data-more-end` (`stripEdges`, the tab strip's and the grid's rule; read before the first paint, on
  scroll and on a size change, set only on a change), the lanes fade out at that edge and an arrow there scrolls that way
  (`stripStep`) — the Tabs and SegmentedControl overflow marker (clear under the 28px arrow, fading over the next 28px). The
  arrows are for a pointer: no focus, hidden from screen readers, drawn only while marked, so a board that fits and the server
  render carry the same markup as before (plus the frame). `scroll-padding-inline: 56px` brings a card the keyboard moves
  to into view clear of the fade. The receipts' 7-day board was cut at Saturday's "S" with no sign of more. Commerce draws
  a board only on its design-system catalog.
- **CodeInput** (V13-P40#1): one focus ring. The keyboard ring (the density's `--nds-density-focus-w`, `--nds-text`) sits on
  the box the next digit goes into, with its blue edge — the way a DS field draws its focus — instead of round all six boxes
  beside the blue box (two rings at once on the portal sign-in). Commerce draws no CodeInput.
- **NexusGrid tick boxes** (gh-b-28, left by gh-b-20's VS8): the theme binds AG's row and select-all boxes to the DS's tick-box
  roles — unchecked `--nds-check-bg` / `--nds-check-edge` (edge 5.91:1 light, 5.94:1 dark on the row; was Quartz's 1.87:1 /
  3.26:1), a partial pick in `--nds-grid-accent` with its dash, as a checked box and the DS Checkbox's own indeterminate box
  (was a filled grey square, 2.25:1 on the dark header, which read as switched off). `workspace.css`'s in-cell boxes read the
  same AG variables and follow. Commerce sees it in every grid with row selection, in light too: the unchecked edge is the
  darker grey every DS Checkbox already draws, and a partly picked select-all is blue (its light pages pin the two roles).
- Not changed (checked, not in these rows): a BoardView card's own keyboard focus is the 12 % focus-ring glow
  (`.nds-bv-card-face:focus-visible`, check-focus-visible, red on main before this change).

## Small kit faults — a segmented strip that scrolls, the size grid's number padding, a fixed axis with no point (glitch hunt gh-b-42) — 2026-12-08

Three faults of the factory's visual review fixed in the shared parts (rows V01-P13#2, V10-P14#1, V09-P13#2). One new optional
prop; nothing else in an API changes, and a page that passes nothing new renders as before except where the fault was.
- **`SegmentedControl overflow="scroll"`** (new, optional): options wider than their room scroll sideways inside it, and each
  edge with more beyond it fades out and shows an arrow that scrolls that way — the Tabs strip's overflow marker (its rules
  `stripEdges`, `revealDelta`, `stripStep` from `components/tabsScroll.ts`, marked before the first paint;
  `.nds-seg-scroller` / `.nds-seg-more` in `primitives.css`). The chosen option is brought wholly into view (on load, when it
  changes, when a size changes); no scrollbar (a toolbar keeps its height); the track is a scroll box only while marked, so a
  track that fits draws exactly as before (pixel-equal at 1440), and while it scrolls the keyboard ring sits inside it; the
  arrows take no focus and are hidden from screen readers. Asked by /admin/documents, whose five views ran past a phone's
  edge ("Required d…" cut, no sign of more). Without the prop: the same markup as before. `Tabs` is not touched.
- **SizeGridView** (read view): the numbers' padding (`--nds-space-4` / `--nds-space-8`) is set under the table
  (`.nds-size-grid-table .nds-size-grid-num`), so it beats the cells' `padding: 0`; the numbers sat on the cell's right border.
  The edit view keeps its own padding. Commerce shows the size grid only on its design-system page.
- **PerformanceGraph**: a series' fixed axis (`domain`, `ticks`) keeps its scale when no value is drawn on it — Recharts 3 drops
  a fixed domain then unless `allowDataOverflow` is on, and the axis showed nothing ("On time (%)" with no week measured).
  `axisScale(series, values)` turns it on for that case only (no value, nothing to overflow); with values, data outside the
  domain still widens it, as before. Commerce's rating axes (Reviews) keep their scale on a period with no rating too.

## Fields: a long choice ends in "…", a switched-off Select or date looks switched off (glitch hunt gh-b-41) — 2026-12-08

Two CSS fixes in the shared fields (V02-P31 · V13-P23 of the factory's visual review); no prop, no markup, no token changes.
- **Select**: a choice wider than the box ends in "…" before the chevron (`text-overflow: ellipsis`, one line), as the Listbox
  trigger already did. It was cut mid-letter ("Seed Buyer One · buyer.p1@exa") with no sign that it goes on.
- **Switched off**, a Select and the Listbox / DateField trigger draw the sunken ground of a switched-off Input or Textarea
  (`--nds-surface-sunken`). They drew a white ground (the Select under the browser's 70 % fade, the trigger faded whole to
  55 %), so in one form the off Inputs were grey and the off Selects and dates beside them looked live. The words keep their
  fade (the trigger's 55 % now on its words and mark, not its ground). The ground sits at low weight (`:where`): a page's or a
  token's own ground still wins. In dark the sunken ground is close to the card, so dark looks as before.
- Not changed (checked, not a fault): the calendar mark of a native date-time Input in dark draws light (#fff on the dark field,
  measured on the factory's jobs page, 12-07 and 12-08) — the apps set `color-scheme: dark` on `html.dark`.

## CalendarGrid: one view switch, a day's words read whole, the year's numbers clear of the patterns (glitch hunt gh-b-40) — 2026-12-08

Fixes in the calendar part (V06-P02 · V07-P08 · V09-P15 · V09-P16 of the factory's visual review). One new optional prop; a
page that passes nothing new keeps its switches. Commerce draws the part only on the design-system catalog, which gets the
two drawing fixes and nothing else.
- **`layoutSwitch?: boolean`** (default true): false draws no Calendar | List switch, for a page that owns the layout (its
  own Month · List switch beside the calendar, or a fixed `layout`). The list below `listBelow` still applies. With one
  view and no layout switch the bar carries no empty switch box. The factory's Plant calendar and Preventive pages (their
  own Month · List) and the plant calendar print (always the grid) pass it.
- **A day's kind, reason and detail take up to two lines** (`-webkit-line-clamp: 2`, breaking inside a word only when one
  is wider than the day) instead of one line cut with "…": "Immacolata Concezione" and "From Seed A (company)" read whole
  in a 1440 month. Longer words still end in "…" and say themselves whole in a `title` (the day's name says them too). A
  week with such a day grows (≈ 15 px for two two-line words) and its days keep one height (`.nds-cal-cell` 1px floor,
  `.nds-cal-day` 100%).
- **The year view's small day** keeps the month's room round its number on the solid chip (2px above and below, 4px at the
  sides; was 0 and 2px), so the hatch and cross lines stop clear of the digits — the rule this stylesheet states.


## Dark mode controls you can read — the chosen segment, the empty box, the chart's ink (glitch hunt gh-b-20) — 2026-12-07

Fixes in the shared parts, no new prop and no markup change apart from one class (VS3 · VS8 · VS14 of the factory's visual review).
Light renders as before except the unchecked box's edge (the DS's slate grey-600 for the browser's #767676).
- **SegmentedControl** in dark: the chosen option had the track's own colour (1.04:1). It now takes `--nds-seg-on-bg` (dark: the
  tonal ground) and a `--nds-seg-on-ring-width` ring in `--nds-primary` (dark 1px, 8.06:1 on the track; light 0, the white pill).
- **Unchecked tick boxes and radios** the DS draws (Checkbox, Radio, RadioCard / CheckboxCard, MultiSelect / OptionList, the
  Preferences modal, TraceTree): an empty box with a `--nds-check-edge` edge on `--nds-check-bg` (light 5.22–5.91, dark
  5.24–6.21 on every ground) instead of the browser's filled grey square in dark. Checked and indeterminate stay native.
- **PerformanceGraph** carries `nds-perfgraph`; its axis numbers, grid lines, axis line and cursor follow the theme through CSS
  (dark axis text 7.80:1 on the card, was 1.87:1). Light keeps the same values.

## NexusGrid: a table fits its card — it says it scrolls, and a cut cell ends in "…" and shows its words (gh-b-19) — 2026-12-07

A fix in the engine, for every NexusGrid (glitch hunt 2026-12-07, S2's visual review, shared rows VS1 + VS2); no prop, no
export and no token changes.
- **VS1 — a table wider than its card says so.** The wrapper carries `data-more-start` / `data-more-end` while columns lie
  beyond that edge (`grid/hooks/useScrollEdges.ts`, the scrolling tab strip's `stripEdges`); `grid.css` fades the columns out
  at that edge of the scrolling part (the pinned part's edge, else the viewport's; the grid's own ground, light and dark) and
  lifts a pinned part with columns under it (`--nds-grid-pinned-shadow`, mirrored on the right). Both go at the end of the
  scroll. NexusGrid publishes `--nds-grid-pinned-right` beside `--nds-grid-pinned-left`. On a phone (≤ 760 px) the pinned
  parts scroll with the rest, so the edges are the viewport's.
- **VS2 — a cell's words end in "…"** instead of a hard cut: a plain value written into the cell is a block again (AG's own
  ellipsis), a renderer's root may shrink to its cell, a box of plain words (the root, or a line of a two-line root) ends in
  "…" at zero specificity, and a DS Pill / Tag of plain words ends in "…" inside its capsule (as its own `truncate`).
- **The whole words** (`grid/hooks/useCutCells.tsx`, rules in `grid/cutCells.ts`): a `title` under the pointer and the DS
  tooltip's bubble on keyboard focus — never where the column has its own tooltip, the cell has a `title` or a DS tooltip, or
  on a control. No column width moves: the grid has no rule that gives one column's room to another, and none is added.

## The order workflow's colours and the × slot — `badgeTone`, `renderTrailing`, tone solids, indigo · brown · lime (owr-b-7) — 2026-11-30

Additive only (D8, the Owner's yes on the factory's plan, 2026-11-29: "ADD only …; change nothing that exists"): every new prop
is optional and every new token is a new name; a page that passes nothing new renders exactly what it rendered before, and no
existing token changes its value. Asked by the factory; Commerce passes nothing new. No catalog entry here: the catalog lives in
the web app, which this change does not edit.
- **`WorkspaceNavItem.badgeTone`** (and `AreaNavItem.badgeTone`, carried by `areaSubNavGroups` when the count is drawn): a
  sub-sidebar count in one of the design's five colours, `NAV_BADGE_TONES` = blue · yellow · emerald · slate · red
  (`patterns/navBadgeTone.ts`). The same Tag with one more class, `nds-nav-count-<tone>`: the tone's ground and text
  (`--nds-grid-tone-<tone>-bg|fg`, light and dark; `patterns.css`). No tone: today's neutral Tag, the same markup (a test holds
  it). The main sidebar's count is not touched.
- **`OrderedList.renderTrailing(item, index)`**: a slot at the end of each row, after ↑ ↓ — the design's × that takes a route
  step out (the caller passes its own `ToolbarButton`). Drawn on every row, a list of one item and the keyboard grip included;
  a button in it never starts a live drag (`useSortableDrag` skips the row's own buttons). Absent: the same markup as before.
- **Tone solids + indigo** (`tokens/toneSteps.ts`, generated into `tokens.css` / `tokens-global.css`): every tone's SOLID step
  `--nds-grid-tone-<tone>-solid` — the design's `--t-solid` (colour-700, slate 600), the same in light and dark (restated in
  the dark block), white words on it at AA or more — and a new tone `indigo` with all four steps (`-bg`, `-fg`, `-rule`,
  `-solid`) on the ten's recipe, AAA like them. `EXTRA_TONES`, `TONE_SOLIDS`, `TONE_NAMES`, `ToneName`. The ten column-group
  tones and `GROUP_TONES` (the product sheet's ten) are untouched; nothing existing changes value.
- **Department tones `indigo` · `brown` · `lime`** beside the ten (`NEW_DEPARTMENT_TONES`; the design's departments 7 · 8 · 9 —
  design, molding, assembly): `brown` and `lime` join `EXTRA_TONES` with all four steps (`--nds-grid-tone-brown-*`,
  `--nds-grid-tone-lime-*`; brown's dark ground at 55 %, as the design draws it), AAA like the ten. The factory's department
  list and its database rule take the names; nothing in Commerce reads them.

## MetricStrip: a compact size and a tile's tip in words — `size?: 'sm'`, `Metric.title?` (cq-band) — 2026-11-23

Additive only: both are optional; a strip that passes neither renders exactly what it rendered before (the same root class
`nds-metrics`, no `title` attribute on any tile; `metricStripClass(undefined, className)` is today's class string, held by a
test). Asked by the factory (Owner, 2026-11-23: the customer page's bands must look like Sales › Orders, "compact design-system
tiles, the band about as high as today"); Commerce passes nothing new.
- **`size="sm"`** → root `nds-metrics sm`: the SAME card (surface, `--nds-border-subtle`, radius 2xl, hover, focus outline,
  pressed ring of a filter tile), tighter — padding 8/12, `--nds-metrics-gap` 8, label `--nds-font-size-xs` (600, muted) with
  4 px under it, number `--nds-font-size-lg` (800), tiles from 112 px when `minTileWidth` is not given (a given one still wins,
  inline). The subgrid stays (a row's numbers on one line whatever label wraps); a phone still shows two per row. A one-line
  tile is about 55 px high (the default ≈ 80); a label that wraps adds one line (≈ 13 px).
- **`Metric.title`** → the tile's `title` (the button, the link or the plain card): the tip said in words, e.g. "Show the 3 in
  “To answer” · waits on us". `MetricLinkComponent` takes an optional `title` beside `href` / `className` / `children`.
- Catalog: the Metric strip specimen shows "Compact — a band of doors" (filter tiles, a pressed one, a plain one, a dot with
  its words in the tip). CSS beside the metric rules in `components.css` (tokens only).

## DS words for the parts that spoke English only — a `labels` prop on 11 parts (B-W2b-F41) — 2026-11-13

Additive only: every new prop is optional and defaults to today's English, so a page that passes none renders exactly what
it rendered before (checked by rendering 252 cases of the touched parts and rules with default props from main's source and
from this one: the same static markup and the same strings; React's hydration markup differs in one place only — AppRail's
"See all N markets" is now one text node, the same text). The B-W2b-04 rule: `labels?: Partial<XLabels>`, English `X_LABELS`
in a `*Labels.ts` beside the part, one `mergeLabels`; the word props that existed (`placeholder`, `searchPlaceholder`,
`emptyLabel`, `actionsLabel`, `title`, `label`) still win. Asked by the factory (Owner answer 2026-11-13: Italian for every
string); Commerce passes no `labels`.
- **Words:** `WorkspaceSubheader` (Expand / Collapse / Close + the navigation, a parent row's Show / Hide, its list's name,
  "the current page is in …", the default rows noun; `SecondaryNavRow` takes the same words), `AppRail` (the landmark name,
  "N pending", "(opens in a new tab)", Expand / Collapse, the markets' chevrons, "See all N markets", Connect), `ChangeValue`
  / `ChangeCell` (removed, unchanged, no value, "+N more", "N changes" and the screen reader's sentence), `MultiSelect` +
  `OptionList` (All, "N selected", Select all, No matches, the search box's name and text, "At least N must stay selected"),
  `Listbox` + `ListboxPanel` (Select…, Search…, the search box's name, No matches, `Use "…"`, Actions), `OrderedList` (Move up /
  down, the grip's name, the positions said while moving), `TagInput` (Add value…, Remove …), `Lightbox` (title, counter,
  Previous / Next and why they are held, the strip, the thumbnails' names, the keys line, and its dialog's close button),
  `ReplyComposer` (its headings and placeholder defaults, Templates, Draft with AI, the waits, Sent, the field's name, the
  English-line note, the held reasons, the counter, and its text field's words).
- **Rules that write words** take them as an optional last argument, English by default: `navToggleLabel`,
  `navChildrenGroupLabel`, `navCurrentInsideText`, `childrenNoun` (secondaryNavTree), `changeAccessibleText` (changeValue;
  `changeLineText`, `changeLineArrowText`, the tooltip and CSV text keep their signatures and their English),
  `lightboxCounter`, `lightboxHeld`, `lightboxThumbLabel`, `replyHeldReason`, `replyLengthWords`.
- Barrels: components (`OPTION_LIST_LABELS`, `MULTI_SELECT_LABELS`, `LISTBOX_LABELS`, `ORDERED_LIST_LABELS`), patterns
  (`WORKSPACE_SUBHEADER_LABELS`, `LIGHTBOX_LABELS`, `REPLY_COMPOSER_LABELS`; `APP_RAIL_LABELS` via `patterns/shell`), grid
  (`CHANGE_VALUE_LABELS`), primitives (`TAG_INPUT_LABELS`), with their types. Test `lib/englishOnlyPartsLabels.vitest.test.ts`.
- Not changed: `Spinner`'s "Loading" and `Banner`'s "Dismiss" (no prop yet: hundreds of call sites), `SectionLayout`'s width
  words, `Builder`'s overlay Close, `Thumbnail`'s "No image" (its `alt` names it), the grid's own words (AG's locale text,
  the column menu, the set filter's `OptionList`, the select editors' `ListboxPanel`, `ChangeValue`'s tooltip and CSV text)
  and `photoAlt`.

## Product parts — VersionCompare, RuleBuilder, SizeColumns (with SizeFill), GarmentZoneMap (B-W2b-207) — 2026-11-09

Additive only: four new parts in new folders, each its own entry point with its stylesheet imported by the part (none in a
barrel the web pulls into its pages); no existing part, token, barrel or generated stylesheet changed, so Commerce renders
as before. Every part speaks through `labels?: Partial<XLabels>` (English `X_LABELS` beside it, `mergeLabels`); numbers,
amounts and names come written from the app. Data in, events out: none reads an API.
- **`VersionCompare`** (`patterns/VersionCompare/`): two versions of a structured record side by side — lines added,
  removed and changed (a word and a mark each, never colour alone), the changed fields before and after in two columns
  ("Not in Rev 3" for a side a line does not have), the quantities per size that moved (from → to and the exact
  difference), the totals before → after, unchanged lines counted and shown on request, and "Use as change note", which
  hands the same facts in plain words to the page (held when nothing changed, or with the page's reason). Quantities are
  compared as exact decimals (`quantityOf`, `quantityDelta`); `versionLineViews`, `versionSummary`, `versionChangeNote`.
- **`RuleBuilder`** (`patterns/RuleBuilder/`): condition rows (what, how it compares, the value: a number with its unit,
  text, one choice or several, yes / no) joined by AND or OR, the whole rule in plain words with the page's lead and
  outcome, Apply held while a row is incomplete naming the first ("Condition 2: enter a value") or with the page's reason
  (offline), a field the person may not use listed with its reason, read only drawn as words. Add / Remove move the focus.
  `ruleRowProblem`, `ruleHeldReason`, `rulePreview`, `withRuleField`, `withRuleOperator`.
- **`sizeColumns` / `sizeColumnGroup`** (`grid/size-columns/`): the column kind for a decimal per size — one AG column
  per size sharing the grid's width, the base size marked by its header words ("M · base") and a tone, a missing value
  "— missing" in the error tone (never 0), a value typed by hand among graded ones marked, written in the page's language;
  typed in a decimal text field (`SizeValueEditor`: "62,5" or "62.5", no grouping), pasted through the same rule, a word
  refused with the value kept (`onRefused`), one `onChange(row, size, value)` per changed cell (the column never changes
  the row). Values are decimal strings and the arithmetic is exact (`addSizeValues`, `fillFromBase`, `sizeTotals`).
  **`SizeFill`**: "Fill from the base size" — the increment per size step, values typed by hand kept, the preview of each
  change, Fill held with the reason (no base value, not a number, a size at 0 or below, nothing to change, the page's).
- **`GarmentZoneMap`** (`components/GarmentZoneMap/`, moved from the factory's quality area, where B-W2a-67 built it): the
  rider jacket's front and back and the trousers' front, each zone a pressable region with ONE Tab stop and the arrows,
  the pick by outline, pin and words, the zones off the sketch as chips, the list as the keyboard and screen-reader way;
  new: `marks` (a heat map's counts, a risk assessment's hazards) drawn in four steps with the number on the sketch and a
  table of the marked zones; `shapes` / `figures` for another sketch. The zones and their words are the app's (`zones`).

## Portal and link parts — EndState, CodeInput, RefPair, MilestoneTracker, PaymentPanel, ActionList, PartnerThread, LineResponseList, PortalActionBar, the Modal phone sheet (R1), the stacked SizeGridEditor, branding for pop-ups (D24) (B-W2b-155) — 2026-11-07

Additive only: nine new parts in new folders, each its own entry point with its stylesheet imported by the part (none in a
barrel the web pulls into its pages), and three changes to existing parts that are OFF unless a screen asks, so Commerce
renders as before: `Modal` `sheet` (default false), `SizeGridEditor` `layout` (default `table`; markup identical to
before, held by a parity check against the previous source and a committed test), and `brandPortals` / the dark-surface
branding rules (they act only inside a `[data-brand]` subtree; nothing in Commerce calls `brandPortals`). Every part
speaks through `labels?: Partial<XLabels>` (English `X_LABELS` beside it, `mergeLabels`); dates, times and amounts come
written from the app. Data in, events out: none reads an API, none holds card data.
- **`EndState`** (`components/EndState/`): the one end of a link or portal task and every link state — icon by tone, the
  headline (a heading that takes the focus when the end appears), what happened, what happens next (steps in order), the
  receipt, the reference (copy), your copy (download), actions ("Ask for a new link": pressed once, held with its `done`
  words), the page's extra (the deposit's bank details, a PaymentPanel) and whom to contact (mailto / tel).
- **`CodeInput`** (`components/CodeInput/`): a one-time code — ONE input (`autocomplete="one-time-code"`, numeric) under
  boxes drawn from its value, a pasted sentence gives its run of 6 digits, the last digit submits (`onComplete`), tries
  left in words, held whole with the reason on screen (`heldReason`, `busy`), resend after a `Countdown`.
- **`RefPair`** (`components/RefPair/`): the partner's reference first, ours second; each copyable ("Copied" said in a
  polite region); a search match marked (case and accents ignored); inline or stacked. `useCopyText` (shared with EndState).
- **`MilestoneTracker`** (`components/MilestoneTracker/`): customer-word steps with a date each (done / partly / now /
  to come / skipped as a word and a mark), the current step `aria-current="step"`, estimates as "Usually by …", the promise
  date with its from → to history and reasons; across from 40rem of its own width, down below; `compact` dots for a row.
- **`PaymentPanel`** (`components/PaymentPanel/`): the payment provider's own fields (`fields`, or `mountFields` for its
  script) inside a DS frame: amount, what it pays, the method (RadioCards), starting / paying / waiting ("don't close this
  page") / failed (in our words, Try again) / succeeded; it never draws an input for card or bank data.
- **`ActionList`** (`patterns/ActionList/`): what waits for a partner, grouped by kind, due as a `Countdown` (today, soon),
  overdue with its date, the one verb inline (runs in place, then done + Undo), a signing verb opens the page's dialog
  (`aria-haspopup`), a link verb is a real link; `actionListCounts` is the one model for the list and the rail badges.
- **`PartnerThread`** (`patterns/PartnerThread/`): the partner side of a record's thread — shared messages only (there is
  no internal-note kind), the body as plain text (never mail HTML), attachments as links, a composer with the record's
  shared files, Send held while empty, "You can also answer our e-mails", the reason instead of the box when the person
  may only read; earlier messages, loading and error states.
- **`LineResponseList`** (`patterns/LineResponseList/`, lifted from W1's `links/po-confirm`): answer a request line by
  line — "All as asked" in one tap, or per line another date or quantity, two deliveries, cannot, a substitute, another
  change, each with its reason, the asked value beside the answer, the summary before sending; the line editor is a Modal
  phone sheet; the model (`lineDraftProblems`, `lineResponseSummary`, `lineResponseOutcome`) lets the page hold its Send by
  the same rules.
- **`PortalActionBar`** (`patterns/PortalActionBar/`): on a phone (under 720 px) the band's primary action in a bar fixed
  just above the BottomBar (and the safe area), with a measured spacer in the page's flow; held with its reason as a line
  in the bar; nothing drawn from 720 px; `inline` in the flow.
- **`Modal` `sheet`** (DS-GAPS R1; `components/modalSheet.css`): under 720 px a bottom sheet — full width, rounded top
  corners, a grab handle (pulled past 72 px it closes, a held close stays held), safe-area padding, a 44 px Close, the
  footer's buttons sharing the row. Ignored for `detail` and `full`. From 720 px nothing changes.
- **`SizeGridEditor` `layout="stacked"`** (or `auto`: stacked under 760 px): one colourway at a time (tabs with swatch and
  pieces), sizes as rows with − / + (held at 0 and at the max, with words), `left` counts beside each size, the totals in
  words; same model, cell names, keys turned to the screen (↑ / ↓, Enter) and paste (`stackedPasteText`: a single column
  lands down the sizes). New `SizeGridCopy` words (`colourPicker` … `stackTotals`), English by default.
- **Branding for pop-ups** (D24, `tokens/branding.ts`, generated `styles/branding.css`): `brandPortals(branding)` puts the
  subtree's `data-brand` and `--nds-brand-*` properties on `<body>` while a branded screen is shown (and returns the undo),
  so every portalled surface (Modal, sheet, menu, tooltip, toast) draws the brand; a `.dark` surface inside a branded
  subtree takes the dark roles again (a dark pop-up re-declares the design system's dark tokens on itself). `tokens.css`
  and `tokens-global.css` unchanged.

## Quality and floor parts — GateExplainer, SignOffPanel, LimitMeter (with ToleranceCell), FloorChecklist (B-W2b-78) — 2026-11-07

Additive only: four new parts in new folders, each its own entry point with its stylesheet imported by the part (none in
a barrel the web pulls into its pages, so no Commerce page carries their code or CSS). No existing part, token or
barrel changed. Every part speaks through `labels?: Partial<XLabels>` (English `X_LABELS` beside it, `mergeLabels`);
numbers, times and names come written from the app. Data in, events out: none reads an API. Sized by `--nds-density-*`
(the console's sizes at standard, tablet and glove sizes inside `data-density="floor"`).
- **`GateExplainer`** (`components/GateExplainer/`): a gate's answer in plain sentences — each check with ✓ / ✕ / ? / –
  AND a word (or the gate's own, `stateLabel`: Covered / Not covered), the value now ("now: PENDING"), the reason, and
  while not met who can clear it, how and its fix (a link, or a button held with its reason); a LawRef chip per check;
  the override path while it holds (`override`, or `{ none }` when the law allows none); a frozen answer (`asOf`).
  Forms: `full`, `compact` (one line), `popover` (the line as a button opening the full answer in a `DetailPopover`),
  `list` (only what blocks, each with who and its fix). Blocked when a check is not met, held too when one is unknown,
  blocked when nothing is listed (`gateVerdict`, `gateHeldReason` for a held button, `gateLine`). The verdict sits in a
  polite live region.
- **`SignOffPanel`** (`components/SignOffPanel/`): ordered sign-off steps — number, what, role, state (icon + word);
  signed: by whom, how (PIN / code / typed name + the app's detail), when, the fingerprint; waiting: who may sign;
  rejected: by whom and why — with separation-of-duties rules per step (maker check from scans, four-eyes,
  author-cannot-approve, the app's own; met / not met / not known, in sentences). The step's action is held with the
  first reason that applies (an earlier step, the step's own, a broken or unknown rule), on screen too; `sign` draws the
  app's sign block (PinSignBlock on the floor) under the current step. The summary is a polite live region.
- **`LimitMeter`** and **`ToleranceCell`** (`components/LimitMeter/`): a value against a limit (`rule` below / atMost /
  atLeast / above; below by default, so at the limit fails) with the limit of quantification (`loq`) and a below-detection
  state that passes a maximum only when the LOQ is within the limit, else "Not conclusive"; or against nominal ±
  tolerance (or − / +) with "over by" / "under by" the deviation. A bar (limit line, dashed LOQ, hatched zone under the
  LOQ, the tolerance band) hidden from screen readers, and the words ("1.2 mg/kg · limit 3 · ✓ Pass"). `variant="cell"`
  for a grid or list cell ("1.2 / 3 mg/kg ✓", "53.3 ✕ over by 1.3 cm"); `LimitMeterCellRenderer` takes AG params
  structurally (no AG import). Never colour alone; no value is "Not measured", no limit is "No limit set".
- **`FloorChecklist`** (`floor/FloorChecklist/`): grouped pass / fail checks on a floor tablet — a group strip (name,
  state icon AND word), one group's checks at a time with icon or example photo, hint, the answer in words (who and
  when), Pass and Fail (`aria-pressed`); "Group passes" passes what is not answered (never a failed or held check) and
  opens the next group not done; Fail asks the reason (`ReasonGrid` tiles of the check, group or checklist) then a photo
  when asked (`photo`, or a reason marked `photoNeeded`; the app's camera in `renderPhoto`) before `onFail`; the main
  action held until every required check is answered, with what is left on screen (`checklistHeld`); `heldReason` holds
  every button with the reason on screen. Each tap said once in a polite region.

## Floor and people parts — FloorCard, FloorElapsed, FloorNamePicker, FloorList updates slot, PinSignBlock (D22), display tier (D26), read-aloud (D27), LawRef, LegalGate, PrivacyNote, ProtectedValue, DayStrip, DueCell, DocumentSeal (B-W2b-28) — 2026-10-31

Additive only: thirteen new parts in new folders, each its own entry point with its stylesheet imported by the part
(none in a barrel the web pulls into its pages), one optional prop on a part Commerce's catalog draws (`FloorList`
`updates`: without it the same HTML as before, held by a test), and a fourth density tier in its own block after the
floor block (`[data-density='display']`: nothing reads it unless a screen sets the attribute; `DENSITIES`,
`DensityName` and `isDensityName` keep their three tiers). Every part speaks through `labels?: Partial<XLabels>` (the
B-W2b-04 rule: English `X_LABELS` beside it, `mergeLabels`); times and dates come written from the app (or a
`formatTime` / `formatDate` / `locale` / `timeZone`). Data in, events out: none reads an API.
- **`FloorCard`** (`floor/FloorCard/`; A2 G5): the typed card of a scanned thing at floor size — type icon, kind and code
  as the heading, a title line, the status as a word in a tinted capsule, at most 8 big facts (a fact without a value
  is left out; a fact's tone colours its value, which is the word), flags with icon + word, "Saved on this tablet · as
  of 10:42" for a card from the cache.
- **`FloorElapsed`** (`floor/FloorElapsed/`): a count-up (`since`, `carriedMs`, `paused`) or count-down (`until`; past zero
  it counts the time over, "Over", danger) at 1.6 × the numeral size, `minutes` precision ("7 h 42 min"); tones rise with
  `warnAfterMs` / `dangerAfterMs` with an icon change; ONE shared second-ticker for the page (stopped while hidden); a
  screen reader hears minute-level words in a polite region, never every second.
- **`FloorNamePicker`** (`floor/FloorNamePicker/`): name tiles with initials (no photos), recent people first then A–Z
  by the page language (accents ignored; other scripts keep their letter), a letter strip that always shows A–Z (a
  letter with no names is held and says so), arrows between tiles by where they are drawn; held whole with the reason
  (offline), a person held alone, an empty state.
- **FloorList updates slot** (`floor/FloorListUpdates/`, the floor form of D11): `FloorListUpdates` — a big "List
  changed · Show" button, sticky above the rows, one polite sentence when the list first changes — and
  `useFloorListUpdates(rows, { key, version })`, which keeps the rows on screen until Show (first rows and rows into an
  empty list go in at once). `FloorList` takes it as `updates`.
- **`ReadAloudButton`** (D27, `floor/ReadAloud/`): the browser's own speech (Web Speech, on the device) in the person's
  language, sentence by sentence; the voice named under the button; no voice for the language → no button (and none on
  the server); Stop, one voice at a time on the page, stops when the screen goes.
- **`PinSignBlock`** (D22, `components/PinSignBlock/`): SignBlock's PIN variant — what is signed, what signing means,
  "Signing as …" with "Not you?", what is recorded, then `PinPad`; `heldReason` / `locked` / `busy` hold every key with
  the reason on screen; `done` replaces the pad. The PIN goes to `onSign` only; the app records who, when, the device and
  the fingerprint.
- **Display tier** (D26, `tokens/density.ts`): `DISPLAY_DENSITY`, `displayDensityAttrs()`, `displayDensityTokens`,
  `displayDensityCss` — body 32 px, labels 24, numerals 96, icons 48, controls 56 / 64 / 80; never smaller than the floor
  tier. Generated into `tokens.css` and `tokens-global.css` after the floor block (`npm run tokens:gen`).
- **`LawRef`** (`components/LawRef/`): a chip naming a law that opens its plain words and the official link (a
  `DetailPopover` toggletip: click, keyboard, touch or a resting pointer); `lawRefText()` for prints and held reasons.
- **`LegalGate`** (`components/LegalGate/`): legal preconditions with state (icon + word), law, who recorded it and when,
  a link to record it; the switch (`action`) held with the missing conditions in words, on screen too
  (`legalGateHeld`); folds to one line when on with every condition met; on with a condition no longer met says so.
- **`PrivacyNote`** (`components/PrivacyNote/`): what level of personal data a view shows (line, team, one person,
  protected), who may see more, the law, "Opening this is recorded" — a band pill or a panel, every word on screen,
  `role="note"`.
- **`ProtectedValue`** (`components/ProtectedValue/`): special-category data — "Restricted" and who may see it, or Show
  ("Opening it is recorded") → the app reads the value (the server logs the view) → the value with "View recorded · 10:42"
  and Hide; held while opening; a failed read says so with Try again.
- **`DayStrip`** (`components/DayStrip/`): a day bar — shift outline, spans by kind (breaks hatched, idle dashed),
  clock events as marks (flagged ones as diamonds), overlay rows, anomaly marks, hour ticks in the site's zone, a key —
  and the same day as an ordered list of sentences (screen reader only, or on screen with `showText`).
- **`DueCell`** (`components/DueCell/`): a due date as tone and words (Overdue by 3 days / Needed / Due today / Due in 12
  days / Valid until … / Done …); `DueCellRenderer` for a grid column (no AG import: params taken structurally) and
  `dueComparator` sorting by urgency; calendar days only, `today` = the site's date.
- **`DocumentSeal`** (`components/DocumentSeal/`): version, the SHA-256 fingerprint (whole in groups of 8, short, Copy),
  when and by which clock, who sealed it, the signers with dates ("1 of 2 signed"), and Verify a file: the SHA-256 of a
  file the person picks, computed on the device (Web Crypto), "matches" or "does NOT match" with the file's name.

## Shared parts the W2a screens composed — grid card list (D3), RecordNav (D13), SaveStatus (D6), CheckList, TraceTree, MarginMeter, Waterfall, BarList, print view, FileRow actions, SelectableCard; AreaNavItem `target` (B-W2b-09) — 2026-10-31

Additive only: nine new parts in new folders, each its own entry point with its stylesheet imported by the part (none
in a barrel the web pulls into its pages, so no Commerce page carries their code or CSS), plus two optional props on
parts Commerce draws — a page that passes none renders the same HTML as before (checked by rendering the touched parts
with default props from main's source and from this one). Every part speaks through `labels?: Partial<XLabels>` (the
B-W2b-04 rule: English `X_LABELS` beside it, `mergeLabels`); numbers and money come in through the app's `format`.
Data in, events out: none reads an API.
- **`GridCardList`** (D3, `grid/card-list/`): a list's rows as cards below 720 px (`useCardList()`), drawn from the
  list's OWN `ColDef`s (`cardFieldsOf`: the first shown column is the title — a real link with `hrefOf` —, a column with
  no header the actions, the rest label: value lines through the column's renderer; `fields` moves or redraws a column).
  The list's search, tools and sort (`onSortChange`) are passed in; Select mode with Select all (mixed), held boxes from
  `isRowSelectable` with the reason, the bulk actions while rows are selected, `x` on a card, Done; skeletons while
  reading, the list's state in place of the cards, Show more. No AG module needed.
- **`RecordNav`** (D13, `patterns/record-nav/`): Previous / Next record on a record page — real links (`hrefOf`,
  `linkAs`), "53 of 56", J / K (not while typing, in a grid or a list, or under a dialog), held at the ends with the
  reason, never wraps. The same words as `DetailModal`'s nav (`recordNavView` reuses its rules).
- **`SaveStatus`** (D6, `components/SaveStatus/`): the band's save words — saved (time), saving, failed + Retry (held
  with a reason when asked), unsaved (form, count when known), offline (changes waiting) — icon, tone and words, one
  polite live region mounted from the first render.
- **`CheckList`** (`patterns/checklist/`; the design's CheckList and ReadinessChecklist are this one part): checks with
  pass / warning / fail / checking / skipped / unknown, each with an icon AND a word, the reason, a Fix link or button;
  `checkListHeld` / `checkListButton` feed the action's held primary ("Release · 2 checks open"); fail, checking and
  unknown hold unless a check says `blocks`; the summary is a live region.
- **`TraceTree`** (`patterns/trace-tree/`): a genealogy tree (WAI-ARIA tree: ↑ ↓ → ← Home End, Enter follows the node's
  link, Space ticks), the counts per level with "may hold it" apart (`traceLevels`), tickable branches for the reach of a
  hold or recall (a tick reaches everything under it that may be ticked; mixed parents; held nodes say why), the keys in
  one information icon under it.
- **`MarginMeter`** (`charts/margin-meter/`): margin % against the floor and the target — bar with a solid floor mark
  and a dashed target mark, tone AND words ("18.2 % — under the 20 % floor"), `role="meter"`; renders nothing without
  the margin grain (`allowed`); "Margin not known", never 0; a `mini` form for grid cells.
- **`Waterfall`** (`charts/waterfall/`): signed steps from a start to a result on one scale with 0 — price or cost
  (`good`: which way is good) — each step a real link (`href`) or a `DetailPopover` (`detail`); signed amounts written;
  totals checked against their steps (`mismatchWords`); `heldReason` in place of the chart without the grain.
- **`BarList`** (`charts/bar-list/`): labelled bars on one scale (a loss left of 0), the value written, stacked parts with
  a legend and alternating patterns (ageing buckets), a drill-down button (`onPick`, `aria-pressed`) or link; drawn as a
  table (caption, name and value columns), so a screen reader reads rows and parts.
- **Print view** (`patterns/print-view/`: `PrintView`, `PrintSection`): on screen a strip with Print (held while reading)
  and the way back; on paper and screen the title, meta lines, "Printed by … on …" and the filters line ("Filters: … " or
  "No filters: every row"); light while open and for the print itself; `[data-print-hide]` (and `printHide`) kept off
  paper; sections never split; page numbers in the sheet's margin.
- **`SelectableCard`** (`components/SelectableCard/`): a whole card that is one control — picked by a frame, a tick and
  a word; held with its reason, never disabled; `SelectableCardGroup` as a radio group (one Tab stop, arrows move and
  pick, held cards skipped) or a set of toggles.
- **`FileRow` actions slot** (`actions`): the app's Download / Open / ⋯ drawn first, before Replace and Remove (`disabled`
  does not lock them); such a row carries `has-actions` and may wrap — the cluster moves under the name on a phone (three
  new `.nds-filerow.has-actions` rules in `styles/components.css`; no row without the slot matches them); `labels` for
  "Replace file" / "Remove file" (`FILE_ROW_LABELS`, components barrel).
- **`AreaNavItem.target`** / **`WorkspaceNavItem.target`** (`_blank`, + `targetLabel`): a nav row that opens its page in a
  new tab (a window page; B-W2a-83's gap): `target` + `rel` on the link, a new-tab mark and the words for a screen reader,
  the host's `onNavigate` not called for it. A row without it renders exactly as before.

## DS words in the person's language — a `labels` prop on 24 parts, Textarea rows (B-W2b-04) — 2026-10-31

Additive only: every new prop is optional and defaults to today's English, so a page that passes none renders exactly
what it rendered before (checked by rendering 125 cases of every touched part with default props from main's source and
from this one: byte-identical HTML). Each part takes `labels?: Partial<XLabels>`; its English words are the exported
`X_LABELS` in a `*Labels.ts` beside it (one merge, `lib/labels.ts`: a word left out, or `undefined`, stays English). A
word with a number or a name in it is a function (`unsaved: (count) => …`, `previous: (noun) => …`). The props that
already carried words (`placeholder`, `clearLabel`, `applyLabel`, `confirmLabel`, `title`, `listLabel`, `ariaLabel`,
`label`, `doneLabel`, `emptyLabel`, `counterLabel`, `nav.noun`…) still win over `labels`.
- **Words:** `Modal` (close button), `EditModeBar`, `ReviewChangesModal` + `ReviewChangesPanel` (one `ReviewChangesLabels`:
  title, buttons, held reasons, columns, the Done line, conflicts), `DetailModal` (Prev / Next, "3 of 12", held
  reasons, "Reading…", Try again, Sections), `StepUpModal`, `ActionConfirm` (+ `useActionConfirm(labels)`; headings,
  columns, the reversal sentence, and its `AsOf` / `ConfirmPhraseField` words), `CellSaveMark`, `DateField` (weekday
  letters, month buttons, empty and clear words), `DateTimeField` (+ the date part's words), `DateRangePicker`
  (`locale`, weekday letters, month buttons, preset names), `Timeline` (tone words, "not yet", its `AsOf`), `AsOf`
  (empty words, and the `ago` / `when` writers a host passes for its language), `Countdown` ("in …", "now", unit
  letters), `PreferencesModal` + `usePreferencesPanes` (every word of the plain, tabbed and grouped layouts),
  `GridDensityToggle`, `JobProgress`, `IconPicker` and `ColorSwatchPicker` (group, "No icon", each name by id / English
  name), `FileDropzone` (prompt, default hints, refusals), `MediaStrip`, `Combobox`, `ConfirmPhraseField`, `Textarea`
  (the counter's words).
- **Rules that write words** take them as an optional last argument, English by default: `reviewTitle`, `saveWords`,
  `ackWords`, `saveHeldReason`, `saveButtonWords`, `reviewNote`, `resultWords`, `doneSummary` (reviewChangesModel),
  `detailPosition`, `detailNavLabel`, `detailNavHeld` (detailModalModel), `reversalSentence` (+ `REVERSAL_WORDS`),
  `textareaCount` (`tooLong`). `countdownWords` says the ticker's unit letters in the given words.
- **`Textarea honourRows`** (default false): `rows` sets the height (the 168 px floor gives way). Without it every
  field keeps the floor whatever `rows` says, as before — Commerce passes `rows` on ~30 fields and none changes.
- Barrels: each area's barrel exports its parts' `*_LABELS` and `*Labels` types (components, patterns, primitives,
  grid/renderers, grid/toolbars; `REVERSAL_WORDS` from grid). Not changed: month and day names still come from `Intl`
  in `locale`, the calendars still start on Sunday, and `SectionLayout`, `FileRow`, `ReplyComposer`, `OptionList` /
  `MultiSelect` and `GridViewsMenu` still speak English (DS-GAPS).

## Board view, calendar grid, reason grid, photo capture (factory gaps D19 D20 D21 + CalendarGrid) — 2026-10-30

Four new parts in new files; nothing existing changes (no barrel, component, token, style or grid file is edited), and
no Commerce page carries their code or CSS. Every word comes in as a prop (English defaults; month and weekday names
from `Intl` in `locale`). None is in a barrel the web pulls into its pages: each folder is an entry point of its own,
with its stylesheet imported by the component — `grid/views/board`, `components/CalendarGrid`, `floor/ReasonGrid`,
`components/PhotoCapture` (`@/design-system/<folder>` in the web, `@nexus/ui/<folder>/index` by package path). Data
in, events out: none calls an API or uploads anything.
- **`BoardView`** (D19, `grid/views/board/`): a list's rows as a board by status — one lane per status with its count
  (the server's `total` when given, "Showing 2 of 6" + Show more) and the app's line ("Oldest 12 days"), cards in the
  list's sort with the number, title, the list's fields, marks, an aside (a due countdown) and a footer (a "decided"
  bar). Moves by drag (`@dnd-kit/core`: mouse, long press on touch), by keyboard (one Tab stop for the board; arrows
  move the focus; Space or M picks up, ← → choose the lane, Enter or Space drops, Escape cancels) and by the card's
  Move to… menu (every other lane, the held ones with their reason). Refusals in order, in words: the board's
  `heldReason` (read-only, offline; said at rest), the card's own `held`, the same lane, the lane's `held`, the app's
  `moveHeld(card, lane)`. A move under way outlines the target lane and draws a ghost ("Drop here" / "Cannot drop here:
  …"). `onMove` saves — or opens the app's dialog first (a drop on Closed asks for the signature) — and may return
  `false` (or a promise of it): "was not moved". Never optimistic; the focus follows the card. Below `listBelow` px
  (640) of its own width the lanes stack. Not an AG Grid view: it needs no grid module.
- **`CalendarGrid`** (`components/CalendarGrid/`): a month (Monday first by default) or a year (twelve small months)
  of ISO days on UTC midnights. Each day takes its own entry (`days`: kind, reason, detail), else the weekly pattern
  (`weekKinds`), else it is not known (never guessed as working). Kinds carry a tone AND a pattern (hatch for a day off,
  cross, dots, an edge bar, a dashed frame) — never colour alone; exceptions show their kind and reason in words; today
  has its word; every day's name says its date, kind, reason, detail, today and selection; a key with the count of
  each kind. Click or Enter: `onDayOpen(date, anchor)`; a drag (mouse, pen) or Shift + arrows then Enter:
  `onRangeSelect({ from, to })`, Escape clears. One Tab stop; arrows by day and week, Home / End, Page Up / Down by
  month; every step said in one live region. Read-only (`heldReason`): days still open, a selection refused with the
  reason. `loading`: the given days first, skeletons for the rest. The list twin (`layout="list"`, a Calendar / List
  switch, always below `listBelow` px (560)): the days that differ from the weekly pattern, grouped by month.
- **`ReasonGrid`** (D20, `floor/ReasonGrid/`): the floor's icon reason grid — big tiles with an icon or an example
  photo, a colour and a word. `pick` (a radio group: one Tab stop, arrows move and pick, ↑ ↓ by row; the picked tile has
  a primary border, a thick bar, a tint and a tick) or `count` (each tap adds one, the count big on the tile, a − on the
  tile takes one off, never under 0 or over `max`; the total written). Nine a page (three a row on a tablet, two on a
  phone, by its own width), More reasons / Back, the focus to the new page's first tile, a picked reason opens its
  page. A held reason stays in view, focusable, says why; a reason that needs a photo carries a camera and the words.
  Sized by `--nds-density-*` (tablet-and-glove sized on the floor tier). Each change said in one live region.
- **`PhotoCapture`** (D21, `components/PhotoCapture/`): a photo from the camera (`getUserMedia`, the rear camera,
  started on a press or `autoStart`; every track stops after the shot, on Retake, Cancel and unmount) or a file (always
  offered), with an outline guide (`frame` / `silhouette` / `none`) and "Keep faces out of the picture"; a blocked,
  missing, busy or failed camera said in words with Try again. Markup: Arrow or Circle by drag or tap; by keyboard a
  crosshair (arrows, Shift further, Enter sets start then end, Escape cancels); Undo mark (⌘Z) and Clear held with
  their reason when empty; each mark numbered and listed in words ("Arrow 1 from top left to centre"). Use photo gives
  `onCapture({ photo, marks, marked, width, height, source })`: a JPEG at most `maxSize` (2048) on the long edge
  (re-encoded, so a file's metadata is gone), the marks as data (0..1) and a copy with the marks drawn in. The app's
  `heldReason` / `useHeldReason` (a string or a rule on the marks) hold with the reason on screen. Uses `FloorButton`
  (the density-aware button), so it is sized by the tier and brings `floor/floor.css`.
- Rules in `boardViewModel.ts`, `calendarGridModel.ts`, `reasonGridModel.ts`, `photoCaptureModel.ts` (pure); tests
  `boardView`, `calendarGrid`, `reasonGrid`, `photoCapture` (`*.vitest.test.ts`; each also holds that no barrel
  re-exports its folder and no shared stylesheet carries its rules). Catalog: "Board view", "Calendar grid", "Reason
  grid", "Photo capture" (`apps/web/src/app/design-system/_catalog/{board-view,calendar,floor,photo}/`).

## Planning board and load bar (factory gap D18) — 2026-10-30

New part in new files; nothing existing changes (one comment line in the patterns barrel), and no Commerce page
carries its code or CSS. Every word comes in as
a prop (English defaults). It is NOT in the patterns barrel (the web pulls it into its pages): `patterns/planning-board`
is an entry point of its own (`@/design-system/patterns/planning-board` in the web, `@nexus/ui/patterns/planning-board/index`
by package path); its stylesheet `planning-board.css` comes with the components. Data in, events out: it calls nothing.
- **`PlanningBoard`**: resource lanes (lines, work centres, subcontractors) × time buckets (days, weeks), cards in
  standard minutes that may span buckets (packed into tracks), a tray ("Not on the board") that takes drops, today and
  closed buckets marked in words, held lanes with their reason, late cards striped with a "Late" tag, pins, marks and a
  note in words. Layouts: `time` (lanes are rows) and `columns` (lanes are columns: the allocation board, the tray
  first); either becomes a list with a Move dialog per card (lane, bucket, the load after the move) below `listBelow`
  px (640) of its own width. Moves: drag (mouse; a long press on touch; `@dnd-kit/core`), keyboard (Space or M picks
  up, arrows choose a lane and a bucket — the tray after the last lane —, Enter or Space drops, Escape cancels; arrows
  move the focus between cards otherwise, one tab stop), the list's dialog, Undo / Redo (buttons, ⌘Z / ⌘⇧Z) only while
  the card is where the move put it. While a move is under way the target cells show the load after the drop and a
  ghost of the card. Checks with their reason: read-only (`heldReason`, said at rest and on the first attempt), pinned,
  held lane, closed cell, the app's `dropHeld`, over capacity with `overload: 'block'`. Every step is said in one
  always-mounted live region. `onMove(move)` carries from, to, how, the landing cells' load after and `over`; return
  `false` when it did not happen. Each load cell opens a popover (how the capacity is made, the cards in it with their
  minutes and share, Show on board).
- **`LoadBar`**: booked against available standard minutes per lane and bucket — the percent written, "+640 min over"
  in words and a hatched part past the capacity line (never colour alone), "—" when unknown, "No working time set" /
  "No working time", a preview (`after`) marked and said with both loads; `sm` (a board cell) and `md` (a line); with
  `detail` it is a `DetailPopover` button.
- Rules in `planningBoardModel.ts` and `loadBarModel.ts` (pure); tests `planningBoard.vitest.test.ts`,
  `loadBar.vitest.test.ts` (including: the patterns barrel does not re-export the folder; no shared stylesheet carries
  its rules). Catalog: "Planning board" (`apps/web/src/app/design-system/_catalog/planning/`).

## Floor counts, label preview, sign and accept (factory gaps G6 G11 G12) — 2026-10-28

New parts, new files only; nothing existing changes, and no Commerce page carries their code or CSS. Every word comes in
as a prop. They are NOT in the components barrel (the web pulls it into every page's first load): `LabelPreview` and
`SignBlock` are entry points of their own (`components/LabelPreview`, `components/SignBlock`; by package path
`@nexus/ui/components/LabelPreview/index`), and the count parts are only behind the floor entry point (`floor/`).
- **Counts (G6, `floor/`)**: `QuantityPad` — a big number as a spin button, − and + the PIN keys' size, the PIN pad's own
  digit keys (no `<input>`, so no keyboard opens), quick values, an optional Confirm; the default is replaced by the first
  digit (2, 2 → 22, not 2422), a digit past `max` is refused with an amber flash + buzz and the range in words, under
  `min` may be typed on the way and holds Confirm; `decimals` with the app's separator; side by side from 40 rem of its
  own width. `qtyHeldReason` holds an action-bar Confirm by the same rule (`quantityPadModel.ts`). `SizeButtons` — a
  radio group of big size buttons with what is left per size (done = tick + word, held = focusable with its reason).
  `AqlCounter` — single sampling: inspected / n with a bar, defects per class against Ac / Re, verdict open, accepted
  (whole sample within Ac) or rejected (any class at Re, at once) (`aqlModel.ts`).
- **Labels (G11, `components/LabelPreview/`)**: `LabelPreview` draws a label layout given as data (mm size; title, text,
  fields, Code 128, QR, pictogram marks, rows, rule, fill) to scale by container units, paper and ink in both themes;
  QR and marks are render props (no dependency); print state QUEUED / SENT / PRINTED / FAILED as icon + word + detail,
  Retry on a failed job, an `actions` slot. `Code128` + `code128Model.ts`: a pure Code 128 encoder (sets B and C with the
  usual switching, mod-103 check), verified by ZXing's reader; a value it cannot carry draws no bars.
- **Sign (G12, `components/SignBlock/`)**: `SignBlock` — summary and legal slots, required ticks, the typed name matched
  loosely (case, accents, punctuation, order, a middle name), an optional email check, Decline / Accept, busy, done and
  held states; errors after a field is left or Accept pressed, focus to the first problem (`signBlockModel.ts`).
- **Density**: all three read `--nds-density-*` (floor for the counts, comfortable for link pages); their buttons are
  `FloorButton`, so they are console-sized at standard.
- Tests: `quantityPadModel`, `aqlModel`, `sizeButtonsModel`, `countParts`, `code128Model`, `labelPreview`, `signBlock`
  (`*.vitest.test.ts`). Catalog: "Floor counts", "Label preview", "Sign and accept"
  (`apps/web/src/app/design-system/_catalog/{quantity,labels,sign}/`).

## Phone bottom bar, PDF viewer, QR code and tenant branding — 2026-10-28

Four parts the factory's W0 screens need (gaps G14, G18, G7 QR, G20). Commerce does not use them, and no Commerce page
carries their code or CSS: they are NOT in the components barrel (the web pulls that barrel into every page's first
load); each folder is its own entry point (`components/BottomBar`, `components/PdfViewer`, `components/QrCode`), and the
branding rules are a stylesheet of their own. The token files every page loads are unchanged.
- **`BottomBar` + `MoreSheet`** (`components/BottomBar`): the phone's main navigation, read from the view's `AreaNav`
  (filtered with `areaNavForPerson`). The areas and rows marked `phone: 'tab'` are the tabs (4 at most); every other area
  and the rows marked `phone: 'more'` are in the More sheet (the DS `Modal`, a bottom sheet under 720 px); a More with one
  entry becomes a fifth tab; a manifest that marks none uses its first areas. One current slot (`findAreaNavPlace`):
  `aria-current="page"` on a tab, or More says the current page is inside it. Props: `nav`, `pathname`,
  `LinkComponent` (the app's link, as `AppRail`), `href`, `count`, `maxTabs`, `labels`, `inline`. Fixed to the bottom
  under 720 px with the safe-area inset; `inline` draws it in the flow (previews, frames). `bottomBarLayout` is the model.
- **`PdfViewer`** (`components/PdfViewer`): a PDF's pages with page steps, zoom (50–300 %), fit to width, the page count
  (a live region) and a download. pdf.js is **injected**: `loadPdfJs` or `PdfJsProvider` with a loader the app owns
  (`PdfJsLike`, a slice of pdf.js 5 that the real `pdfjs-dist` module satisfies); `@nexus/ui` never imports `pdfjs-dist`.
  Without a loader: says the page preview is not available and shows the browser's own view where
  `navigator.pdfViewerEnabled` (not Android Chrome), else the download. Props: `src` (address or bytes), `title`,
  `onDownload`, `fileName`, `loadPdfJs`, `labels`, `height`. States: opening, error (Try again, Download), a page that
  failed to draw. Keys in the page area: PageUp / PageDown / Home / End, + / - / 0. `PdfViewerView` draws a state.
- **`QrCode`** (`components/QrCode`): a QR code as SVG (`role="img"` named by `label`), dark on a light plate in both
  themes, with its text form (`code`, default the value) and a Copy button. Props: `value`, `label`, `size`, `code`,
  `level`, `labels`. The encoder (`qrcode`, now a peer dependency; the web already depends on it) loads lazily.
- **Tenant branding** (`tokens/branding.ts`, in the tokens barrel): `BrandingTokens` (name, logo, logo for dark, accent,
  accent for dark), `checkBranding` (per theme: the colour is the button fill and accent text only when it clears the
  seven pairs `check-nds-contrast` holds `--nds-primary` to at 7:1, and decoration only at 3:1 on the five surfaces;
  otherwise that role keeps the DS colour), `brandingAttrs` (`data-brand="primary-light accent-light …"`, the roles that
  passed, + `--nds-brand-*` on a subtree's root), `safeLogoUrl`. The new generated stylesheet `styles/branding.css`
  (`npm run tokens:gen`, from `brandBlocks`) maps them onto `--nds-primary`, `--nds-primary-hover` and the new
  `--nds-brand-accent` per theme; it holds no colour, and the app that shows branded pages loads it.
- Catalog: `#bottom-bar-example`, `#branding-example`, `#pdf-viewer-example` (a stub pdf.js; a real PDF in the
  browser's own view), `#qr-code-example`.

## Size grid: colour × size quantities, an editor and a read view — 2026-10-28

Gap G9 (the quote editor, the order record, the style's variants and the work order all show a size run).
`grid/size-grid/`, exported by the grid barrel.
- **`SizeGridEditor`**: rows are colourways (swatch + name), columns the sizes in scale order, then row totals; the
  last row holds the column totals and the grand total. Props: `colours` (`key`, `label`, `swatch`, `offered` — a size
  a colourway lacks is a cell that takes no entry), `sizes`, `value` (colour → size → pieces), `onChange` (the FULL
  matrix on every change), `curves`, `issues` (a message per cell, or per colourway; `error` marks the cell invalid,
  `warning` only shows), `max` (99 999), `caption` / `showCaption`, `mtm` / `onMtmChange` / `mtmSlot`, `locale`,
  `copy` (every word, for another language).
- **Keyboard**: a `<table>` with one labelled `<input>` per cell ("Black, size M"); Tab walks the cells, the arrows
  move between them (left and right at the edge of the number), Enter / Shift+Enter move down / up, Escape puts back
  what the cell had. A polite status region reads the row, column and grand total after a change.
- **Paste** a block from a spreadsheet (tab and newline separated): it lands from the cell pasted into; what cannot
  land (a size not offered, outside the grid, not a whole number) is counted and said under the grid.
- **Curve fill**: a total shared across the sizes a colour is made in by a curve's shares (whole numbers or decimal
  strings), for one colour or each. Largest remainder, exact (BigInt): the cells add up to the total; a leftover piece
  goes to the larger remainder, then the larger share, then the earlier size. Held, with its reason, until it can run.
- **Made to measure**: with `onMtmChange` a switch, "One made-to-measure unit"; on, the grid is hidden and `mtmSlot`
  (the app's profile picker) is shown. The quantities are left to the screen.
- **`SizeGridView`**: the same layout with numbers (0 muted, a size not offered "–"), compact, print-friendly (no scroll
  box, fills or sticky column on paper; rows never split).
- **Density**: every size reads `--nds-density-*`, so the grid is the first part that follows the tier: 28 px cells in
  13 px type on `standard`, 44 px in 16 px on `comfortable`. It scrolls sideways inside its own box.
- Pure helpers, tested: `sizeGridTotals`, `distributeBySizeCurve`, `curveFillSizeGrid`, `parseSizeGridPaste`,
  `pasteIntoSizeGrid`, `parseSizeGridQuantity` (strict: `1,200` and `12.5` are refused, not guessed),
  `clampSizeGridQuantity`, `normaliseSizeGrid`, `setSizeGridCell`, `sizeGridStep`. Catalog: "Size grid"
  (`_catalog/size-grid/SizeGridExample.tsx`, standard and comfortable). Commerce does not use it.

## Floor kit: shell parts, scan input, PIN pad, tiles, confirm feedback — 2026-10-28

A new area, `floor/` (`@/design-system/floor` in the web, `@nexus/ui/floor` elsewhere): the parts the factory's floor
tablets are built from (factory plan gaps G2 G3 G4 G5 G8). Every part reads `--nds-density-*`, so it is glove-sized
inside the floor tier, phone-sized inside comfortable and console-sized at standard; every word comes in as a prop.
- **Shell (G2)**: `FloorFrame` (+ `FloorHeader`) applies the tier (`DensityProvider` and `data-density` on its root) and
  lays out top bar, banner, content and action bar; `useConfirmFeedback()` honours its `muted`. `OperatorChip`,
  `OfflineBanner` (offline warning always shown with the waiting count as a big number; refused danger; sending info),
  `IdleOverlay` + `useIdleSignOut` (countdown numeral, "I am here", Tab trapped, Escape stays), `FloorHelpButton`.
- **Scan (G3)**: `ScanInput` — keyboard wedge first (`scanWedge.ts`: a burst vs a person typing; a document reader while
  focus is on a tile), `inputmode="none"`, scanned flash and announcement, optional keyboard button; the camera is an
  injected `CameraScanner` (the design system adds no dependency; Nexus apps wrap `@zxing/browser`).
- **PIN (G4)**: `PinPad` — fixed 3 × 4 keys, dots only, no `<input>`, digits in a ref and cleared on submit, held keys when
  locked or busy, physical keys.
- **Tiles, action bar, rows (G5)**: `FloorTile` / `FloorTileGrid`, `FloorActionBar` (one to three actions, main last),
  `FloorList` / `FloorListRow` (icon + tone + status word + big number), and `FloorButton`, the kit's button idiom.
- **Feedback (G8)**: `confirmFeedback(kind, { target, muted, haptics })` — colour flash (still under reduced motion),
  `navigator.vibrate`, WebAudio tones; never throws.
- **Nothing existing changes**: new files only, plus the `./floor` export in `package.json`.
- Tests: `floor/*.vitest.test.ts` (wedge detection, PIN masking and submit, idle countdown, feedback channels in Node,
  banner states, the parts' markup, the stylesheet's density and colour rules). Catalog: "Floor kit"
  (`apps/web/src/app/design-system/_catalog/floor/`).

## The app rail and the area-navigation type are in the design system — 2026-10-28

`patterns/shell` (exported by the patterns barrel; `patterns/shell` is the same set, narrower, for an app's root chrome).
- **`AppRail` moved here** from the web (`apps/web/src/app/_shared/AppRail.tsx`, with `app-rail-active.ts` and its tests),
  so a second app can draw the same rail. It imports no router: two new required props, **`LinkComponent`** (the app's
  link for in-app rows, `ComponentType<RailLinkProps>`: `href`, `className`, `aria-current`, `aria-label`, `children`)
  and **`pathname`** (the address the rows' hrefs are matched against). Everything else is unchanged: the markup, the
  props, one current row by longest match, groups open on the current page. The web's `_shared/AppRail.tsx` is now a
  wrapper that passes its workspace `Link` and the workspace-free pathname; `_shared/app-rail-active.ts` re-exports.
- **The rail's rules moved here too:** `patterns/shell/app-rail.css`, verbatim and in order from the web's
  `_shared/shared-shell.css`, which now pulls it in with an `@import` at its top. Same stylesheet, same place in every
  page's cascade (no rule left in `shared-shell.css` styles a rail element). `AppRail` does not import it: an app
  loads it. Commerce pixels unchanged (computed styles of every rail element compared before and after, light and dark,
  desktop and phone).
- **`AreaNav`** (`area-nav.ts`): the manifest a view declares its navigation in — areas (the main sidebar: `id`,
  `label`, `icon`, `href`, `permission`, `badge`, `kinds`, `phone`) and each area's `sections` of rows (the sub-sidebar:
  the Reviews nav's group and row, plus `children`, `exact`, `match`, `ariaLabel`), for the views `office`, `floor`,
  `portal` and `links`. Helpers: `areaNavForPerson` (what a person may open; floor and portal fail closed, an area left
  with no page is dropped), `findAreaNavPlace` (the one area and row a path belongs to, longest match), `areaRailItems`
  (→ `AppRail` rows) and `areaSubNavGroups` (→ `WorkspaceSubheader` groups). Commerce does not use it yet.
- Catalog: `#app-rail-example`.

## Density tiers: comfortable and floor — 2026-10-28

A second density axis next to the grid's rows: how big a whole screen's controls, type and touch targets are. Three
tiers, 14 `--nds-density-*` tokens each (`tokens/density.ts`): `standard` (the office console's own sizes, the default),
`comfortable` (portal and link pages, phone first: controls 40–44 px, targets at least 44 px, 16 px body) and `floor`
(gloved hands on a tablet: nothing under 48 px, 56 px controls, 64 px primary, 18 px body, 40 px numerals, 48 px
between separate targets). Values an existing scale holds are written as that token (`var(--nds-space-48)`,
`var(--nds-font-size-lg)`…), the rest as px.
- **Switching a subtree**: `DensityProvider value="floor"` (`lib/density.tsx`) renders `data-density` on a
  `display: contents` wrapper and puts the tier in a context; `useDensity()` / `useDensityTokens()` give TypeScript the
  numbers (an icon's `size`). `densityAttrs()` and `isDensityName()` (plain, in `tokens/density.ts`) put the attribute
  on a screen's root, so portalled pop-ups follow. The grid density (`GridDensityProvider`) is unchanged and separate.
- **Generated CSS**: `tokens.css` and `tokens-global.css` gain three blocks after `.dark` — `:root,
  [data-density='standard']`, `[data-density='comfortable']`, `[data-density='floor']` — holding only the new names, no
  colour. Every existing line is unchanged (the old files are byte prefixes of the new ones).
- **Nothing existing changes**: no component reads `--nds-density-*` yet; a component opts in by reading them.
- Tests: `tokens/density.vitest.test.ts` (every token reference equals its number, names and no colour, the sizes the
  tiers promise), `lib/density.vitest.test.ts` (provider, nesting, separate from the grid density). Catalog: "Density
  tiers" (`DensityTiersExample.tsx`).

## The design system is its own package, `@nexus/ui` — 2026-10-28

Moved from `apps/web/src/design-system/` to `packages/ui/src/` as one `git mv` (every file keeps its history). Nothing
inside changed: same folders, same files, same behaviour. The web still imports it as `@/design-system/*`
(`apps/web/tsconfig.json` and `apps/web/vitest.config.ts` point that at `packages/ui/src`; `next.config.js` compiles it
through `transpilePackages`). Its tests run from here: `cd packages/ui && npx vitest run`. Two tests that read app or API
files left with that half: the sheets' tooltip wiring (`apps/web/src/app/products/[id]/edit/_studio/sheet/`) and the
listing-status contract with the API's writers (`apps/web/src/lib/`). `scripts/check-ds-moved.mjs` fails if
`apps/web/src/design-system` comes back.

## Native controls always use the DS font — 2026-10-28

Owner, on Reviews › Insights › Fixes: "I'm still seeing a breach of the Arial font … Remove it from everywhere in the
design system so that it never gets reused." Measured (lane N10): the font Chromium drew every text node in
(`CSS.getPlatformFontsForNode`) on every Reviews page and pop-up, light and dark, 1440 and 390 px — 0 nodes in Arial or
Helvetica before and after; the only non-DS faces are the system fonts for glyphs the subsets lack (⌘, →, emoji). The
hole that remained is structural: a native `<button>`, `<input>`, `<select>`, `<textarea>` or `<optgroup>` does not
inherit the page's font, and Chromium draws it in 13.33 px Arial (measured). Web was covered only by Tailwind's reset;
Factory had nothing.
- **Base rule** (both apps, identical: `styles/primitives.css`): `:where(button, input, select, textarea, optgroup),
  :where(input)::file-selector-button { font: inherit; }` — every native control takes the family, size, weight and line
  height of where it sits. Zero specificity: every DS or page class still sets its own size and weight. In Factory a
  native control with no class of its own is now the DS font at its surroundings' size instead of 13.33 px Arial.
- **Guard** `scripts/check-font-families.mjs`: fails when that rule leaves either app's `primitives.css` (all five
  elements, `font: inherit`) or a root layout stops loading the file; `initial` / `revert` / `revert-layer` on
  `font-family`, `font` or `all`, and a system-font keyword as the whole `font` (`menu`, `-webkit-small-control`…), now
  fail like a literal family; the `font` shorthand in style objects and on a canvas is now read too. Self-tests for each.
- **Catalog** `ReviewPartsExample.tsx`: the placeholder buyer photos drew "Buyer photo 1…" inside an SVG image with
  `font-family='sans-serif'` (Arial on Windows, Helvetica on a Mac: an SVG shown as an image cannot use the page's fonts)
  — the guard's one finding on main. They now draw dots, no text.

## Sparkline fixed axis — 2026-10-28

Reviews › Amazon topics (lane N5b). Both apps, identical: `components/{Sparkline.tsx, sparklineModel.ts, index.ts}`.
- **`Sparkline domain?: SparkDomain`** (`readonly [low: number | null, high: number | null]`): the axis the line always
  spans; an end left `null` is the readings' own; a reading outside it widens it, so nothing is cut off. `[0, null]` draws
  from zero to the highest reading, so a share that moves 11 → 11.2 % stays flat instead of filling the box. Without it
  the line spans the readings' own low and high, as before. `sparkGeometry(values, shape, box, domain?)`; its `min` /
  `max` stay the readings' own. Accessible name and hover words unchanged. First used by the Amazon topics' 6-month trend.

## Sub-sidebar rows can hold rows under a chevron — 2026-10-27

Owner-approved board "Sidebar · channel rows with markets". Both apps, identical: `patterns/{WorkspaceSubheader.tsx,
secondaryNavTree.ts}`; the same block in both `styles/patterns.css`. Web only: catalog `#workspace-subheader-example`
("Sample channels"), `patterns/README.md`.
- **`WorkspaceNavItem.children?: readonly WorkspaceNavItem[]`**: the row keeps its own link and gets a chevron button
  at its end (`.nds-secondary-nav-parent`, `.nds-secondary-nav-toggle`, 28 px, 40 px under 720 px; turns 90° when open,
  no motion under reduced motion) that shows or hides its rows (`.nds-secondary-nav-children`, `role="group"`, indented
  under the icon with a 1 px guide line; rows 32 px, 40 px under 720 px, regular weight, semibold when current).
  **`childrenLabel?`** names them ("Show Amazon markets"; default "items"); **`ariaLabel?`** gives a short row its full
  name ("Italy" → "Amazon Italy").
- Open state (`secondaryNavTree.ts`, pure, tested): a parent opens when the person arrives on one of its rows' pages;
  every other parent starts closed; the person's choice is remembered per navigation in localStorage. A closed parent
  holding the current page is semibold with a dot (`.has-current`, `.nds-secondary-nav-current-dot`, `--nds-primary`)
  and visually hidden words. Without `children` every row renders as before.

## A grid cell that clips its value — 2026-10-27

`grid/theme/grid.css` (both apps, identical). **`nds-ag-cell-clip`** (a column's `cellClass`): the cell's value shrinks to
the cell (`min-width: 0`, `overflow: hidden`), so no-wrap lines (an EntityPath) draw their ellipsis instead of spilling
over the next column at a narrow or saved width. Opt-in; every other cell is unchanged.

## Heatmap label width and pressable cells — 2026-10-26

Reviews Insights (PR E, lane L11). Both apps, identical: `components/{Heatmap.tsx,heatmapModel.ts}`; the same block appended
to `styles/components.css`. Catalog `#review-parts-example` ("Heatmap · theme names, cells open their reviews").
- **`labelWidth?: number`** (px → `--nds-heat-lbl-w`, 24–240, default 36): theme names ("Fit & sizing") need about 120;
  the column headers start after it; a long label ends in an ellipsis with its full name as the tooltip.
  `heatLabelWidth()`, `HEAT_LABEL_WIDTH`.
- **`onCellClick?: (row, col) => void`** (+ `label?` for the map's name): every measured cell becomes a `<button>` named
  by its words (`cellWords`); a null cell has nothing to open and stays plain. One Tab stop for the map: ←/→ ↑/↓ move
  to the nearest measured cell, Home / End to a row's ends, Enter / Space press. `isHeatPressable()`, `firstHeatCell()`,
  `heatMove()`. Without the props nothing changes.
## PerformanceGraph bars and stacked bars — 2026-10-26

Reviews channel pages (PR F, lane L12). Both apps, identical: `components/{PerformanceGraph.tsx, performanceGraphSeries.ts}`;
the same `.nds-chart-legend` rules appended to both `styles/components.css`. Web only: `tokens/colors.ts` `chart.positive`,
`chart.neutral`, `chart.negative`; catalog `#review-parts-example`.
- **`ChartSeries.shape?: 'line' | 'bar'`**: a series draws as bars (Recharts `Bar` in the same `ComposedChart`), e.g. imported
  reviews per week under the average-rating line. Bars are drawn first, so a line sits on top.
- **`ChartSeries.stack?: { key, label, color }[]`**: one bar per part, stacked on the series' axis (eBay feedback by type);
  each part has its own legend swatch and tooltip row. The series' own `key` is then not drawn.
- The legend's swatch is a square for bars (`.bx`), a line for lines; the legend wraps on a phone. Two line series render
  exactly as before. `chartMarks()`, `seriesMarks()`, `legendMarks()`, `markOf()`, `stackTotal()` (pure, tested).
## The Negative Targeting redesign's parts — 2026-10-26

Web; the files marked (both apps) are identical in apps/factory. Every default renders as before.
- **`FilterBar layout="inline"`** (`'panel'` default): one row of fields (`repeat(auto-fit, minmax(170px, 1fr))`), Clear at its end held at 0 on, no head; ≤ 760 px one "Filters (n)" button opens the fields in the full-screen sheet with Clear and Done. New **`kind: 'listbox'`** dimension (single pick, `count` muted after the label); `select` and `listbox` are named by their label (**`Combobox labelledBy`**, **`Listbox labelledBy`**). (both apps)
- **`Pill truncate`**: one line, ellipsis, the words as `title` (`.nds-pill.is-truncated`, `.nds-pill-text`). (both apps)
- **`GridRowKind 'two-line'`** (`NexusGrid rows="two-line"`): 40 · 43 · 49 px (`tokens/grid.ts` `rowTwoLine`, `grid/rowHeight.ts` `rowHeightFor`). (tokens: both apps)
- **`NexusGrid emptyState`**: a DS `EmptyState` drawn as the no-rows overlay (`GridEmptyStateOverlay`, read from context so new words reach it).
- **The review on a phone**: `ReviewChangesPanel` (and so `ReviewChangesModal`) draws one card per change below 760 px — Where, What, Now → New, Note, Result (`reviewCardFields`). **`ChangeReview tick`** (default true); `false` draws no checkbox. (ChangeReview: both apps)
- **`TimelineStep.action`**: a control at the end of the step's head line. (both apps)
- **`SummaryTable density`** (`'compact'` | `'roomy'` 44 px), **`align`** per column, **`stackOnPhone`**, **`widths`** per column (a `colgroup`); `.nds-summary-sub` for a muted second line (`summaryTableModel.ts`). (tsx: both apps)
- **`Sparkline fluid`**: fills its container's width (viewBox, non-scaling stroke, round-cap dots); `height` still applies. (tsx: both apps)
- **`RecordLayout`** `{ main, aside, asideLabel? }`: `minmax(0, 1fr) minmax(260px, 300px)`, gap 20, one column below 760 px. (tsx: both apps)
- **`KeyValue phoneColumns`** (`1` default | `2`): the columns kept below 760 px. (both apps)
- **`GridToolbar wrap`**: the bar may take a second line on a narrow desktop card; the right-hand group moves down whole, right-aligned (`.nds-grid-card > .nds-toolbar.wrap`). (both apps)
- **`opensDark`**: a surface opened from a `.nds-theme-responsive` section strictly INSIDE a light pin follows the theme (the Negative Targeting page in the ads shell); a shell carrying both classes on one element keeps today's answer. (both apps)
- **Shell**: the rail count badge on `--nds-rail-badge-bg` (red-700, 5.44:1 under white; was red-500, 3.9:1); the top bar's phone width rule for the business name now names the element it means (`app-topbar.css`).

## DetailModal counts a paged list — 2026-10-26

Reviews Inbox (PR B). Web only: `patterns/{DetailModal,detailModalModel,index}`.
- **`DetailNav.offset` / `total`** (optional): the ids are one page of a longer list. The counter says where the row is in
  the whole list ("53 of 56" on page 2, not "3 of 50"), and Previous / Next at a page's end with rows beyond say "This
  is the last review on this page". Prev / Next still walk `ids`. `detailPosition(ids, current, place?)`,
  `detailNavHeld(pos, noun, place?)`, `DetailPlace`. Without them nothing changes.

## Reviews parts — 2026-10-26

For the Reviews area rebuild (Phase 1, PR A). Both apps, identical: `components/{StarRating,starRatingModel,RatingBars,
ratingBarsModel,MetricStrip,metricStripModel,Heatmap,heatmapModel,index}.ts(x)`, `primitives/{Textarea,textareaCounter,index}`,
`patterns/{WorkspaceSubheader,Builder,builderSpy,EditModeBar,editModeBarKeys}`, `grid/renderers/MetafieldValue.tsx`,
`grid/theme/grid.css`, `styles/primitives.css`; the same blocks appended to `styles/components.css` and `styles/patterns.css`.
Web only: `patterns/{ReplyComposer,replyComposerModel,Lightbox,lightboxModel}`, `patterns/index.ts`. Catalog
`#review-parts-example` (`catalog/ReviewPartsExample.tsx`).
- **`StarRating`** `{ value, max?, size?: 'sm'|'md'|'lg', count?, label?, mode?: 'read'|'input', onChange?, name? }`. Read: one
  `role="img"` named "4.5 out of 5 stars" (the number to one decimal; `null` = "No rating"); the stars round DOWN to the
  half (4.3 shows four, 4.7 four and a half, the half clipped); `count` adds "(128)" ("128 ratings" to a reader). Input:
  `radiogroup`, one Tab stop, ←/→ ↑/↓ Home/End pick. `.nds-stars*`: warning on, border-strong off (text-3 in input),
  forced-colors.
- **`RatingBars`** `{ counts: [5★…1★], selected?, onSelect?, compact?, emptyLabel?, emptyHint?, zeroReason?, label? }`: a bar
  per star with count and share — whole percents that add up to 100 (largest remainder). With `onSelect` each bar is a
  toggle (`aria-pressed`, "5 stars: 82 ratings, 64%"; the pressed one clears); a 0-count bar is held with its reason
  ("No 3-star ratings to show"). No ratings: "No ratings yet". Track = `.nds-progress`.
- **`MetricStrip`**: `Metric.href` makes a tile a link (`linkAs`, default Next's `Link`; `href` + `onClick` is a type error)
  with a chevron; `minTileWidth` (px → `--nds-metrics-min`); two tiles per row under 760 px. `metricKind()`.
  `delta.tone?: 'positive'|'negative'|'neutral'` (wins over `positive`; `.dlt.neutral` = `--nds-text-2`, the same rule
  in both `components.css`): "same as the month before" is neither green nor red. `metricDeltaClass()`.
- **`PerformanceGraph`** (`PerformanceGraph.tsx`, `performanceGraphModel.ts`, both apps, identical): `ChartSeries.domain` /
  `ticks` fix a series' axis (a 5-star rating at 0–5; it fitted its data to 0–8; data outside still widens it), and a value
  with no value on either side draws a dot in its series' colour (a line needs two points, so it showed nothing).
  `isolatedPoints()`, `axisScale()`.
- **Banner actions wrap**: `.nds-banner` wraps; `.nds-banner-action` wraps with an 8 px gap and pushes right; under 560 px it
  takes its own line (the dismiss stays on the first).
- **`Textarea limit` / `counterLabel`**: "312 / 500" under the field (grapheme count, `Intl.Segmenter`), never blocks
  typing; over the limit the counter and edge turn danger, it says "38 characters too long", the field is `aria-invalid`.
  The counter is a polite live region in the field's `aria-describedby`. `'use client'` now.
- **`EditModeBar applyHeldReason`** (Button `heldReason`; use it instead of `applyDisabled`) and **`saveShortcut`**: ⌘S /
  Ctrl+S runs Apply — swallowed while held or busy — the bar says "Save with ⌘S", and leaving asks first while `count` > 0.
- **`Builder mode="page"`**: no portal, dialog, Esc or top bar (`open` / `onClose` / `title` optional). A sticky section strip
  across the top (`aria-current` on the section on screen, `IntersectionObserver` on the page scroller; a click scrolls
  there and focuses it), the main column, `aside` on the right from 1200 px (below under it), `footer`. `BuilderSection.badge`.
  Overlay mode unchanged (its strip buttons now carry `aria-current` too).
- **`ReplyComposer`** (patterns, web) `{ value, onChange, limit, ruleLine, title?, label?, templates?, onTemplate?, draft?,
  primary?, secondary?, sent?, refused?, window? }`: channel-agnostic; the main action is held with the first reason that
  applies — the page's (no permission) > sent > over the limit ("Cut 38 characters to send it (the limit is 500).") > empty.
  Sent = read-only text, time and the page's note. `replyHeldReason()`.
- **`Lightbox`** (patterns, web) `{ open, onClose, items, index, onIndex, title?, meta?, caption?, external?, returnFocusTo? }`
  on `Modal size="xl"` + `MediaPreview` + `Thumbnail`: ←/→ move, no wrap (Previous / Next held at the ends: "This is the
  first photo."), "2 of 4", a failed photo says so and keeps the original link, Esc gives the focus back.
- **`Heatmap marked`** (`"r:c"`, outlined in `--nds-text`) and **`cellWords(r, c, v)`**; `heatmapModel.ts`.
- **`WorkspaceSubheader pinned`**: from 1024 px the navigation is a 224 px column beside the rail (sticky, scrolls inside)
  with Collapse → the 48 px strip; below, the drawer opens from a page button (`navigationOpen`, `onNavigationOpenChange`,
  `navigationId`). `header` optional (no band without it), `title` / `subtitle` name the panel,
  `WorkspaceNavGroup.hideLabel` (label for readers only; never collapsible). The pinned subheader's drawer closes with
  "Close Reviews navigation" (`Close ${navigationLabel}`); the column keeps "Collapse …".
- **`MetafieldValue`** rating draws `StarRating size="sm"` (`.nds-mf-rating svg*` rules removed).

## The row under an open family is a DS part — 2026-10-23

`grid/toolbars/FamilyFooterFrame.tsx` and `grid/theme/grid.css` (both apps, identical); exported from `grid` (web).
- **`FamilyFooterFrame`** `{ shown, total, noun?, nounOne?, extra?, extraTitle?, action? }`: "Showing **10** of **40**
  variations" (or "**3** variations" when all are on screen), an optional muted second line, and the action at the end.
  Moved from /products (`FamilyFooter.tsx` and its `.famFoot` styles, now `.nds-grid-famfoot` on tokens) so Products and
  Listing readiness share one frame; Products renders the same markup and words as before.

## The actions column fits its buttons — 2026-10-23

`grid/renderers/cells.tsx`, `grid/renderers/actionsFit.ts`, `grid/theme/grid.css` (both apps, identical);
`grid/columns/presets.ts`, `grid/NexusGrid.tsx`, `grid/statePinning.ts` (web).
- **`actionsColumn` has no `width` option.** The width was a guess from the number of verbs (56 / 120 / 200) or a page's
  own number; on Approvals "Approve · Reject · ⋯" needs more than its 200 px and the end of every waiting row was cut
  (Harvest terms the same). The shape number is now the first paint only.
- **`ActionsCell` measures its buttons** and the column takes the widest row (`actionsFit.ts`): the labels, the font, the
  density and the language included. Grow-only while the grid lives (no jump on scroll); measured again when the grid's
  width or the density changes (`refitActionsColumns`); any other width change is put back. `suppressSizeToFit` and
  `suppressAutoSize` keep "size to fit" and auto-size off it.
- **A saved layout or view never restores its width** (`NexusGrid` drops it from `initialState`: `withoutColumnSizing`,
  `colIdsWhere`).
- **Narrow grids fold, never cut:** when the buttons need more than half the grid (`ACTIONS_MAX_SHARE`), the verbs that
  do not fit move into the ⋯ menu with the same action and the same held reason.
- **`.nds-cell-actions`** keeps the buttons on one line at their own size (`flex: none`, `width: max-content`).

## Meta has its channel name — 2026-10-20

`lib/account-identity.ts` (both apps, identical).
- **`channelDisplayName('META')`** is `Meta` (it was the fallback `Channel`), so a Meta connection whose label is an id
  reads "Meta account" and Settings › Channels names the Meta card and page in words.

## A Modal can hold its close; a small wrapping button grows — 2026-10-19

`components/Modal.tsx`, `styles/primitives.css` (both apps, identical) and `styles/components.css` (the same rule in each).
- **`Modal closeHeld`**: why the dialog cannot close now. The X stays focusable, looks held (`.nds-modal-x[aria-disabled]`),
  says why on hover and focus (portal `Tooltip`) and to a screen reader (`aria-description`), and does nothing; Esc and a
  backdrop click do nothing either. The Publish windows hold it while a publish is starting (the X used to look live and
  do nothing). Absent = the X closes, as before.
- **`.nds-btn.sm.wrap`**: a wrapping label on the `sm` tier grows the button (the tier's height becomes its minimum)
  instead of running out of the box. One line is unchanged. Replaces the Publish window's local `.nds-btn.sm` override
  (`oneClick.module.css`, removed).

## The Matrix verbs include Amazon Business's two — 2026-10-14

`grid/matrix/contract.ts` and `grid/actions/matrixActions.ts` (both apps, identical; the contract equal to the shared wire
contract).
- **`MatrixVerbId`** adds `set-business-price` and `set-business-tiers` (`MATRIX_VERB_LABELS`: `Set B2B price…`,
  `Set B2B tiers…`), the bulk Edit's B2B price and B2B tiers fields. The verb registry declares them as price verbs
  (`collect` kinds `business-price` and `business-tiers`; held without a price or `products.price.edit`).

## A sheet row has ONE write line, formulas included — 2026-10-13

`grid/editors/sheetWriter.ts` (both apps, identical).
- **`SheetWriter.exclusive(rowId, run)`**: a write that is not a cell edit (the product sheet's formula save, replace and
  removal) takes its turn in the row's line: after the row's earlier cell saves have answered, before its later ones.
  `run` gets the row's version as the writer holds it (`SheetExclusiveTurn`) and may answer the version the row adopts
  (`SheetExclusiveAnswer.version`). It counts in `pending`, `busy` and `flush()`; `discard()` drops one still waiting
  (its promise resolves `undefined`) and keeps one already sent as the row's write in the air, so the row's next write
  waits for its answer. A `run` that throws synchronously rejects like any other. Cells-only rows behave exactly as
  before.

## A Matrix write carries what its cell showed — 2026-10-13

`grid/matrix/contract.ts` (both apps, identical; equal to the shared wire contract).
- **`MatrixCellStamp`** and **`MatrixWriteCell.expected`**: the field(s) a cell writes, as the cell showed them
  (`@nexus/shared/matrix-stamp`). A listing's version moves on every sale and cascade; the door now refuses only when the
  stamped field moved, and writes at the fresh version when it did not. Absent = the version alone decides, as before.

## A full sub-line gives way at the SKU — 2026-10-13

Owner 2B. `IdentityCell`'s sub-line (SKU · type · "2 variations" on /products) was cut through a letter at the column's
edge. Both apps (identical files).
- **`.nds-cell-sub`**: the SKU gives way first and ends in "…" (it keeps its first 5 characters); past that a `Tag`
  truncates too; a link or count after them stays whole. The line clips nothing else.
- **`SkuTag`**: its whole text on hover.

## Numbers end under their header; a group heading stays in view — 2026-10-13

Owner 2026-10-13 ("headings … and cell contents not properly aligned, especially on the Matrix"). Measured on the Matrix,
both product sheets and /products. `grid.css` mirrored in `apps/factory` (identical file).
- **Number cells** (`.ag-cell.nds-ag-num .nds-cell-value`): the value ends at the right edge under its right-aligned
  header. `.nds-cell-value` fills the cell, so Base price, Price, Sale, Qty, Buffer, Stock, Min margin and the channel
  prices drew their values LEFT. In a number cell every mark, glyph, lock and hover action now sits BEFORE the number
  ("✎ €105.00", "🔒 128"), so every number in a column ends on one line — the mirror of a text cell.
- **Sticky group headings** (`.nds-grid-group-sticky`): a custom group header's name stays in view while its group
  scrolls, stopping at the pinned columns' edge — NexusGrid keeps `--nds-grid-pinned-left` (AG 36 scrolls the header and
  the pinned part in one viewport). On a phone the edge is the viewport's. The Matrix's market strips use it: "Amazon ·
  IT" no longer leaves a nameless band over Price and Sale.
- **`actionsColumn`**: a header that names the column sits right, over its buttons (/products "Actions").
- **`CoverageSummary`**: one line that ends in "…" in a narrow cell, instead of a letter cut in half (both apps).

## A press on a scrolling tab strip activates the tab it started on — 2026-10-13

Found by the Google Ads browser check (390 px). Mirrored in Factory: `components/Tabs.tsx` (identical).
- **`Tabs overflow="scroll"`**: a mouse press on a tab under the edge fade did nothing. The browser focuses the pressed
  tab between pointerdown and pointerup, the focus brought it into view (the strip scrolled ~48–80 px under the
  pointer), and the release landed beside it: the click went to the neighbour or nowhere (measured on the catalog's
  link tabs). The strip now follows a KEYBOARD focus only (`:focus-visible`, as `Tooltip` reads it) and does not bring
  the active tab back on a blur while a press is held inside it (`:active`; Safari and Firefox on a Mac blur the
  focused tab without focusing the pressed one). A pressed tab comes wholly into view after its click. Tab, the arrows,
  Home / End and ARIA are unchanged (same scroll positions, measured before / after). Test: `Tabs.vitest.test.ts`.

## WorkspaceGrid: row keys in a dialog; the totals row without an AG warning — 2026-10-13

Found by the Google Ads browser check (campaign window, Ad groups and Keywords).
- **`grid/workspace/rowNavKeys.ts`**: J / K, O and the row verbs work in a grid inside a dialog (`DetailModal`) while
  focus is in the grid. The dialog around the grid counted as something that holds it, so the shortcut filter read it as
  a dialog open INSIDE the grid and refused every key; the arrows worked. A menu, a popup editor or the Customise dialog
  opened from the grid still refuses them; focus elsewhere in the dialog leaves J / K to the dialog.
- **`grid/workspace/WorkspaceGrid.tsx`**: the totals row's height is the density's header height, read from the tier.
  `api.getGridOption('headerHeight')` ran while AG built the grid, before its API functions exist: AG warning #27 in
  development, and a data row's height for the totals row in production until its data changed.

## `NexusGrid reloading`: a re-read keeps the rows under the loading veil — 2026-10-13

Grid audit step 5 (F8, the three grids wave 2 skipped: Matrix, product sheet, Family variants).
- **`NexusGrid` `reloading`** (new prop): the rows stay on screen under the engine's loading veil
  (`--nds-grid-loading-veil`) while they are read again; the scroll position, the selection, the focused cell and an open
  editor survive. AG's own `loading` is for the first read only — its overlay draws skeleton rows over whatever is there.
- **One veil**: the rule moved from `workspace.css` (`.nds-ag-ws.is-reloading`) into the engine's `grid.css`
  (`.nds-ag-wrap.is-reloading`, both apps); `WorkspaceGrid` passes its reloads through the prop.
- Pages: `useMasterSheet` has `reloading` (a re-read of the same product, market and languages while that sheet is on
  screen; a read that lands while an editor is open waits for it, then lands quietly), and `useMatrix` reads the family
  on screen again through its live re-read (cells stay; an open editor or a write in flight is waited for). Every hold on
  `loading` still holds.

## A reading grid is one stop for the keyboard — 2026-10-13

Grid audit step 5 (F6, second half). Measured on a local stack before: Tab walked every column header again and again
(115 presses on /products never left the grid), and where it reached the rows it stopped on every link and button.
- **`readGridKeys.ts`** (the rule, tested) + **`hooks/useReadGridKeys.ts`** (applies it in `NexusGrid`): on a grid that
  reads (`readsOnly`: no cell ranges, no editable column) Tab enters on the header and leaves in one press; the arrows
  move between cells; Enter presses a cell's one control, moves into a cell with several (Tab walks them, Esc returns),
  or opens the row; Space presses a cell's one button. Columns with their own keys, AG's selection cell and form grids
  (typing fields in cells) keep theirs. Editing grids (sheets, Matrix, ranges) are unchanged.
- **`gridDefaults.ts`**: a reading grid's cells take focus (`suppressCellFocus: false`). `DataGrid` no longer reads
  `keyboardScroll` (its cells always take focus); the prop stays in `dataGridTypes.ts` for the factory's HTML table.
- **`grid.css`** (both apps): one focus ring on a reading grid's cell, 2px accent, keyboard only. AG's 1px box showed on
  a mouse click and not at all in the DataGrid (0px cell borders).
- **`WorkspaceGrid`** row keys: the focused cell is the keyboard row (`onCellFocused`); J / K move it like the arrows and
  a verb acts on the row the ring is on; a redrawn row gets its focus back.

## One date look in every grid — 2026-10-13

Grid audit step 5 (the Owner's choice: one date-time look, the same in every browser language). Both apps (identical files).
- **`when`** (`grid/renderers/format.ts`): "13 Oct 2026, 09:30" — 24-hour, with the year, the viewer's time zone. It
  followed the browser's language ("13 ott, 09:30" in an Italian browser) and had no year.
- **`ago`**: English words in every browser ("3 hours ago"; an Italian browser wrote "3 ore fa").
- **`clockTime`** (new): "09:30", 24-hour. The publish times and the sheet's progress menu use it.
- **`MONTHS_SHORT`** (`lib/format.ts`, new): the one month table. `formatDate`, `when`, the publish times, the Matrix day
  and the ads date words read it. `formatDate` now writes "1 Sep 2026", not "01 Sept 2026" (CLDR's en-GB September).

## Ads grids: one blank, icon headers; no unused density tokens — 2026-10-13

Grid audit wave 4, PR13 chunk 2 (E11 blank, E12, E13, E16).
- **One blank on the ads grids** (`grid/workspace/cells.tsx`): a cell whose `render` gives `null`, `undefined`, `''` or
  the plain dash draws the engine's `EmptyValue` — the muted dash, "Not measured" to a screen reader — as /products does.
  A total that comes out as the dash does too; a column with no total stays empty. A page's own dash element (with a
  reason in its `title`) is kept.
- **`GridColumn.headerIcon`** (WorkspaceGrid): an icon drawn in the header instead of the label's words, for a narrow
  verb column; the label stays the column's name (Customise, screen readers). The Suggestions and Recommendations
  decision columns use it (Apply ✓, Remove / Snooze ✕, Stop suggesting ⏸ — the cells' own lucide icons) and are centred
  (rule 1A: an icon column centres). Their Customise rows read words, not glyphs. A `headerIcon` column has no header
  menu button: in the 52px column AG's button left the label 0px wide, so the old ✓ ✕ ⏸ glyphs never showed either
  (measured on a local stack); Pin / Autosize do nothing on a fixed, pinned verb column.
- **Glyphs → icons**: the preset delete "✕" (WorkspaceGrid) and the Ad Manager's hourly "⏱" are lucide `X` / `Timer`.
- **Tokens**: the 15 density CSS variables (`--nds-grid-row-text-*`, `-row-media-*`, `-row-media-line-*`, `-header-*`,
  `-thumb-*`) are no longer emitted — nothing read them; NexusGrid and DataGrid take the sizes from `gridDensity` in TS.
  Factory copy mirrored; both token files regenerated.
- **Page CSS**: the second `@keyframes h10sh` (ads.css) and the replicate review table's cell rules (no column carries
  those classes) are gone; the eBay totals-row font override goes (the engine owns the totals row); the eBay movers
  share bar is drawn again (its rules aimed at cell classes the AG DataGrid never sets); four non-link first-column
  names use the engine's cell ink, not a palette step.
- **/products**: `ProductsSkeleton` and its `loadingOverlayComponent` are deleted — the grid is server-side, and AG shows
  no loading overlay there: the first block loads in AG's own loading row at the real row height (measured on a local
  stack, 85px at Spacious), so the skeleton was never drawn.

## A dialog open when the page loads hydrates cleanly — 2026-10-13

Grid audit wave 4 (found on the grid lab's Publish review tab). Both apps (identical files).
- **`useHydrated`** (`components/useHydrated.ts`, new; AsOf's pattern, now shared): false on the server and the first
  render, true after it.
- **`Modal`, `Drawer`, `Builder`** draw their portal when it is true, not on `typeof document`: a dialog open at page
  load drew nothing on the server and the whole dialog on the first render (React hydration error #418). The open
  effects (focus, layer stack, Esc, Tab trap, anchoring) wait for it too. A dialog opened by a click is unchanged.

## The grid lab's parity tabs and web's HTML-table DataGrid retired — 2026-10-13

Grid audit wave 4, PR13 chunk 2 (the part that waited for PR10).
- **Grid lab** (`/design/grid-lab`): the "Workspace parity" and "DataGrid parity" tabs are gone, with their frozen
  copies (`grid-lab/legacy/`: the hand-rolled WorkspaceGrid and `workspace-grid.css`), the `parity/` scenarios and
  probe, `scripts/check-workspace-parity.mjs` and `npm run grid:parity`. No page draws the old engines, so there is
  nothing to compare. The lab opens on the GDS scenarios; a retired tab's address lands there. The enterprise features
  tab is drawn outside the ads shell like every other tab (it no longer loads `ads.css`). The sheet scenario's required
  mark is the DS `RequiredValue`.
- **`components/dataGridTypes.ts`** (new, identical in both apps): `Column` and `DataGridProps`, the one contract of
  both tables. Both barrels export them from here; the AG `DataGrid` (`grid/datagrid`) reads them from here.
- **Web's `components/DataGrid.tsx` deleted** (the factory keeps its HTML table, now reading `./dataGridTypes`), with
  its 30 web-only CSS rules (`styles/components.css`: `.nds-grid` table cells, sort buttons, totals, sub/kid rows,
  density tiers, top alignment). `.nds-grid`, `.nds-grid-wrap`, `.nds-grid-empty`, `.nds-grid-prefsbar` and the
  checkbox rule stay: the AG `DataGrid`'s wrapper wears them.
- **Grid-kit ratchet** lowered to today's counts: DS DataGrid 1 → 0, DS WorkspaceGrid (direct) 1 → 0 (the lab fixture
  no longer imports the retired path), grid-lens 60 → 58, tanstack 17 → 11, raw tables 192 → 166.

## Every web DataGrid is the AG one; the barrel exports only the grid's types — 2026-10-13

Grid audit wave 4, PR10 (E2).
- **`components/index.ts`** (both apps, identical): `export type { DataGridProps, Column } from './DataGrid'` — the
  HTML-table `DataGrid` component is no longer in the barrel, so no page reaches it by accident. Web pages import
  `DataGrid` from `design-system/grid/datagrid` (the same props); the factory, which has no AG engine, imports its
  table by path (`components/DataGrid`, 5 sites). The types stay where the AG engine already reads them.
- **14 web pages moved**: Stock sync control (products, listings, one product, history), Locations, Stock import
  preview, Volume pricing, the eBay import wizard (4 tables), Fleet activity, assignments, workers, map (2 lists), the
  language-axis design page, and the DS catalog's DataGrid demo. In web the HTML table is now only the legacy side of
  the grid lab's DataGrid parity (`grid-kit` count 32 → 1).
- **Page CSS rewritten to the engine's hooks** (`.nds-dg-tr`, `.nds-dg-td`, `first`): the `table-layout: fixed`,
  `overflow` and `nth-child` workarounds go (the engine holds every widthed column at its width, clips, and keeps one
  line). Fleet activity's percentage split is now column widths; Assignment titles get a width so they end in "…";
  the map list's selected row keeps its blue cells and left bar. Sync control's Compact / Cozy / Spacious drives the
  grid's `size` (`xs` / `md` / `lg` = the DS 28 / 43 / 49 px rows) instead of repainting cell padding. Page overrides
  of the engine's look go, as wave 2 set: Assignments' own empty-state ink and padding and its middle alignment,
  Workers' 9px cell padding. The map list's name button is held to its cell, so a long name ends in "…" and its
  badge stays whole.

## `RequiredValue` draws the outline warn glyph — 2026-10-13

Grid audit wave 4, PR13 chunk 1 (E13). `RequiredValue` ("required" on an empty cell a channel requires) drew the text
"⚠", which Windows and Android paint as a colour emoji; it now draws `WarnGlyph` (the outline triangle the Matrix uses)
before the word. Its name stays "Required". The product sheet (`MasterSheet.tsx`) uses the component instead of its own
copy of the span. Mirrored in `apps/factory` (identical file).

## One density scale; grids on a phone — 2026-10-13

Grid audit wave 4, PR11 + PR12 engine part (E5, E9, D7).
- **`DataGrid` sizes land on the engine's three densities** (`grid/datagrid/geometry.ts`): `xs`/`sm` → compact,
  `md` → cozy, `lg`/`xl` → spacious — the tier's text row (28 / 43 / 49, whole pixels), header and side padding, the
  engine's 13px cell text on a 20px line box. It had five tiers of its own, with fractional rows (28.25 / 33.75 / 42.5
  / 48.5 / 58.5) and 11.5 / 12.5px text at `xs` / `sm`. The 16 `sm`/`xs` tables (dialogs, catalog transfer, categories)
  are compact now: 28px rows, 13px text. `SIZE_GEOMETRY` / `DATAGRID_SIZES` and the wrapper's `data-size` went (unused).
- **Phone (≤ 760px)**: pinned columns are drawn unpinned on every `NexusGrid` (and so every `DataGrid`) — they scroll with
  the rest, the column state keeps its pins (AG's own unpinning is held off on a phone), a grid that opens on a phone
  draws every column. `GridPager` wraps (the page buttons, then "Rows per page"; on /products at 390px the list stood
  71px past the screen). GRID.md §11 states the phone rule (it said "mobile out of scope").
- `grid/theme/grid.css` mirrored in `apps/factory` (identical file).

## The ads grids look like /products — 2026-10-13

Grid audit wave 4, PR9 (E1, E4, E8, E17, A10 ads part, E9 ads part).
- **`WorkspaceGrid` drops its own theme.** `adsWorkspaceTheme` (`grid/workspace/theme.ts`) is gone: the ~50 ads grids
  draw with the engine theme, as /products does — the same header ink and type, cell ink, hover, selected and totals
  grounds, the engine checkbox (it was a 20px rounded box in another blue) in the engine's 43px column (was 48), and the
  engine's pinned edge (the ads drop shadow is gone). `workspace.css` states every piece of chrome with the grid tokens
  (`--nds-grid-*`); `tokens/workspace.ts` keeps only the ads content roles (Auto/Manual tags, SP/SD badges, live dot) —
  16 chrome roles retired, mirrored in `apps/factory`.
- **One card.** The toolbar, rows and pager sit in the DS grid card (`GridCard`, `.nds-gridcard`), as on /products; the
  grid inside draws no frame (`.nds-gridcard .nds-wsgrid`). A page stylesheet and this one each set that border with
  equal specificity, so which one won was load order (E17). `.nds-ws-card` lets a page's own toolbar menus hang past the
  card's edge over a short grid. A grid on its own (`chromeless`) draws the engine's frame.
- **The DS pager.** `GridPager` replaces the hand-built pager, which showed pages 1–9 only (E4): every page is reachable,
  with "…". `pagerCentered` is gone (one pager, one place); its 18 call sites dropped it.
- **"Learn More"** under the grid linked nowhere (E8); it is gone. The Ad Manager (`CampaignsGrid`) moves into the same
  card with the same pager.
- **Phone**: toolbars wrap, and the pager wraps through the engine's `GridPager` rule (PR12).

## A table window fills a phone; a DataGrid's second pinned column stays on its row — 2026-10-13

Grid audit wave 3 (the Publish review).
- **`Modal` `xxl`** is a full-screen sheet at phone width (≤ 760 px), as `detail` is: the Publish and Import windows
  left a narrow, short box for a long review (audit D7).
- **`DataGrid` `sticky` columns**: the legacy `sticky` mark on a pinned column's cells is also the app's Tailwind utility
  `.sticky { position: sticky }`, which won over AG's own placement. With two pinned columns, the second one's cells
  dropped one row (each cell went into the flow under the one before). AG's placement is restated (`datagrid.css`).

## Tag `truncate` + `title`; PerformanceGraph `axisLabel` — 2026-10-13

Google Ads step 1a, screen fixes. Both mirrored in `apps/factory` (identical files).
- **`Tag truncate title`**: one line, never wider than its container, ending in an ellipsis; `title` carries the full
  text. A Tag is `white-space: nowrap`, so a long chip ran past its card's edge (the Google card on Settings › Channels).
- **`PerformanceGraph` `ChartSeries.axisLabel`**: the axis's name above it ("Cost (EUR)" left, "Conversion value (EUR)"
  right), with its line's colour. Two series on two axes whose scales differ (cost 0–100, value 0–1200) read as the
  same size without it. Optional; a graph without it is unchanged.
- **`WorkspaceGrid` auto-size keeps 1px** (`autoSizePadding` 0 → 1, web only): AG measures a column with
  `offsetWidth`, a whole number, so a header or value 26.4px wide got 26px and ended in "…" ("Cost" read "C…",
  "€40.00 a day (shared)" lost its last letters). Every auto-sized column is 1px wider; nothing is cut by rounding.
- **`WorkspaceGrid` on a phone** (`useNarrow`, ≤ 760px): the identity column is drawn unpinned (`prefsForScreen`). At
  300px it was as wide as the grid, so pinned it covered every other column and a sideways swipe moved nothing. The
  saved "sticky first column" choice is unchanged and applies again on a wider screen. Its pager wraps (`.h10-am-pager`:
  "Rows per page" was squeezed into three lines and its list stuck out of the card). Web only.

## Account names: Google — 2026-10-13

Google Ads step 1a. `lib/account-identity.ts` (identical in `apps/factory`): `channelDisplayName('GOOGLE')` is "Google",
and a label shaped like a Google Ads customer id (`123-456-7890`) is a placeholder, shown as "Google account" — an id is
routing data, never a name.

## Grid states and words: one of each — 2026-10-13

Grid audit 2026-10-12, wave 2 PR6 (E6, E7, E14, E15, F8, C6, A11).
- **Empty state**: the engine's on every grid — "Nothing here", muted, wrapping. `NexusGrid` uses the DS overlay by
  default (AG said "No Rows To Show"); `DataGrid` ("No rows.", one line, body ink) and `WorkspaceGrid` ("No data.")
  say the same.
- **Totals row**: the last row, the header's height, everywhere. `WorkspaceGrid` moves it from the top (26 ads pages);
  `DataGrid`'s is the header's height (it was a 20.5px sliver), its words centred.
- **Reloads** (`WorkspaceGrid`): the rows stay on screen under the engine's loading veil; skeleton rows only before
  the first rows arrive (Budgets collapsed to six skeleton rows on every filter, sort, search and sync).
- **Words**: AG's menu items in sentence case (`grid/locale.ts`: "Pin column", "Autosize all columns", "Reset
  columns"…); "Customise" everywhere (four "Customize" labels); one tooltip pace, 300 ms.
- **Cut header names** show in full on hover (only when cut, only without a tooltip of the column's own).
- **Light pages**: a grid in a light-pinned page or a light modal keeps a light colour scheme under a dark OS.
- **Ads frozen-column shadow** reads `--nds-grid-pinned-shadow` (was a hard-coded rgba).
- Not here: the header staying on screen while the page scrolls (needs the Owner's choice); the Matrix's and the
  sheet's reloads (other lanes are working there).

## Grid clicks, keys and copy: one contract — 2026-10-13

Grid audit 2026-10-12, wave 2 PR5 (F2, F3, F4, F6, F7, F9, F13). `grid/gridDefaults.ts`, applied by `NexusGrid`; a page's
own option still wins.
- **Reading grids** (no cell ranges): mouse text selection + browser copy on every grid, in screen order
  (`ensureDomOrder`); the browser's right-click menu instead of AG's (whose Copy copied nothing and whose Export wrote
  sort values — raw cents, blanks), unless the page brings its own items; Tab leaves a read-only grid in one press
  instead of walking every cell.
- **Spreadsheets** (cell ranges): unchanged — AG's range copy, menu and Tab.
- **Every grid**: a header dragged out never hides its column (only DataGrid and WorkspaceGrid had this).
- **Row clicks** (`rowInteraction.ts`, both wrappers): a click that ends a text selection in the grid, or lands in the
  selection column beside the box, does not open the row. A word picked by double-click still opens it on its first
  click — the two cannot be told apart in time.
- **`useGridState` `landOnLateDefault`**: a view marked default lands when the server answers after the grid is up;
  on for the Bid, Rules, Terms, Negatives, Harvest rules / sources, stop-waste rules and Approvals grids.

## Grid widths: a width a person sets stays — 2026-10-13

Grid audit 2026-10-12, wave 2 PR4a (B3–B5, B8–B12, C5, F10). One policy in the engine (`grid/columns/columnWidths.ts`,
docs/GRID.md §5):
- **`NexusGrid`**: a definition's `width` / `flex` reach AG as `initialWidth` / `initialFlex` (a fixed column — not
  resizable, or min = max — keeps `width`), so a rebuilt definition never resets a dragged width. The sheet's own
  `widthsAsDefaults` moved here. A `plain` grid re-fits only when its width changes, never during a drag, and holds
  every column the person sized (it reset all of them when two-line cells re-wrapped). Its `autoSizeStrategy` is one
  object for the grid's life (AG warned on every render). The resize handle shows an accent bar under the pointer.
- **`DataGrid`**: a drag or a handle double-click is held by every later fit, on every DataGrid (it snapped back when
  the box changed); fits run on a width change only, never mid-drag; a widthed column can be fitted by double-click
  (no `suppressAutoSize`); the header is refreshed only when a JSX label or the select-all state changes, and never
  mid-drag (a refresh on every parent render could end a drag).
- **`WorkspaceGrid`**: the stretch to the card keeps running after the first drag (it turned off, leaving a blank
  strip), shares the slack only among unsized columns above their content (it reset every column to 200 first), runs
  on a width change only and never mid-drag. The identity column can be dragged to 720 (stopped at 360); a saved
  width can be re-fitted by double-click.

## Grid alignment: a header sits on its cells' side, in every engine — 2026-10-13

Grid audit 2026-10-12 (A1–A9, A12), the Owner's rule 1A: words left, numbers right, the header on its own column's side.
- **`DataGrid`** (`grid/datagrid` and the old table): a `numeric` column's header is right like its figures (it stayed
  left: the header read `align`, the cells `numeric`). A right-aligned cell gets tabular figures. The totals cells get
  the data cells' side padding. The `xs` tier pads 10 (was 9), where its compact header's words start. A centred
  header centres on the whole cell (the ⋮ is taken out of the flow). `Column.className` is documented as cells only
  (it never reached the `<th>`).
- **Engine**: AG's own `type: 'numericColumn'` now right-aligns the cell too (only its header moved: a flex cell
  ignores `text-align`).
- **`WorkspaceGrid`**: numbers cells get tabular figures; the cell's 1px side borders go, so a cell's words start at
  14 like its header's (were 15); a numbers field in edit mode stays right; the Total label sits left under the
  identity header; `nds-ws-th-ctr` centres. Words columns that fell to the numbers default now say `align: 'left'`
  (AI Advertising: AI Target, AI Control, Status, Start Date, Budget Mode; Budget: Last ran).
- **Pages**: studio Analytics, Campaign limits, the Bid page's Results, next-gen Price/Stock and Sync Drift are numbers
  columns; the Bid page uses `nds-ag-head-num` (one numbers header everywhere). The rule is in `docs/GRID.md` §5.
- Not here: a tooltip for a cut-off header name (with the tooltip work, grid audit wave 2 PR6); group-header alignment
  is unchanged (the product sheet and the Matrix keep their left group names).

## ReviewChangesModal takes a form above its table (`lead`) — 2026-10-12

Bid page, Change bid (lane BIDCHANGE). The Owner wanted to set the selected keywords' bids to his own number, or raise or
lower them by an amount or a percent: one dialog whose table follows every key, not a form and then a second dialog.
- **`ReviewChangesModal` `lead`** (and **`ReviewChangesPanel` `lead`**): a form drawn above everything else in the body;
  the host recomputes `changes` as it is filled in, so the Now → New table follows each key. Not shown once done.
- **`ReviewChangesModal` `leadHeld`**: why Save waits on that form, in the host's words ("Type a bid"). It is a held
  reason like the others (tooltip + description, never `disabled`): **`saveHeldReason`** takes it as `lead`, after the
  read and before "Nothing to save", problems and the tick.
- Additive: without them nothing changes. Catalog: the review example gains "With a form". Web only (patterns are not
  mirrored).

## A Matrix cell takes a price pasted as it was copied, and a refused paste says why — 2026-10-12

The Owner, on the Matrix page: copy works, paste does not. A Matrix Price cell copies `€105.00`, and the cell took only a
bare number, so pasting it back did nothing and said nothing.
- **`matrixNumberText`** (`renderers/matrixCells.ts`) reads a number as people copy it: `€105.00`, `105,50`, `1,050.00`,
  `1.050,00 €`, `EUR 105`, `1 050`. `1,050` / `1.050` (1050 or 1.05) is refused, never guessed. `matrixCoerceValue` uses
  it for Qty, Buffer and Price.
- **Sale** takes pasted text: a price (the cell keeps its own dates), `—` or nothing (no sale). A copied sale with dates is
  refused: its days show no year.
- **`matrixValueRefusal(kind, value)`** (`editors/sheetWriter.ts`) is the sentence a refused value gets (`matrixWrite` uses
  it too), and **`matrixColumnDef`'s `onValueRefused`** hands it to the host instead of refusing in silence.
- Mirrored in Factory (`matrixCells.ts`, `sheetWriter.ts`, `matrixColumn.ts`, the `editors` and `renderers` barrels).

## A modal opened by a link stays light on a light page — 2026-10-11

- **`lib/opens-dark.ts` `opensDark(el)`** now follows the body's own pin (`BODY_PINNED_BY`, `body:has(.h10-shell)` in
  the shared shell): a `Modal` opened while the focus is on <body> — a deep link, a reload, a detail opened after the
  rule builder closes — drew dark on a light page on a dark OS (the Negative Targeting rule detail on a dark Mac). The
  DS tooltips, info tips and hover cards were measured light on these pages already (their portals take the body's
  pin). Identical in Factory's `lib/opens-dark.ts`.

## DetailModal: an EmptyState sits in the middle; on a phone Prev / Next share the title row; the kept height holds from a link — 2026-10-11

Bid lane re-measure round 2 (`01-bid/audit/AUDIT-DESIGN.md`), DetailModal items M12 and S3, lane HDS.
- **M12** — content that is ONLY a DS `EmptyState` (alone, or inside wrappers that hold nothing else — `onlyEmptyState`, tested) is centred vertically in the kept-tall body (`.nds-detail-body[data-only-empty]`); normal content keeps its place at the top. Measured in the catalog: "No effect yet" after Settings, 258 px above and below (it was 32 / 187–240).
- **S3** — on the phone sheet the header is one wrapping row: the title (truncating), Prev / Next and Close on the first line, the subtitle across the full width under it, a detail's own actions after that. Prev / Next and Close are 44 px to touch, laid out on the title's line. Header 89 px on the Harvest term and Bid rule windows at 390 (was 128–131).
- **Fixed with it** — the kept height (run 3) stayed at the "Reading…" height when the detail was opened from the address, so every tab shrank it; it is now measured after every render and the observer follows the content element.
- Catalog: the DetailModal example gains an Effect tab that is only an EmptyState. Mirrored in Factory: the `components.css` phone hunk.

## DetailModal is centred — 2026-10-11

The Owner, on the Harvest term window: "the pop-up modal is supposed to be centered — also for the negative and the bids". `Modal size="detail"` no longer hangs from a fixed top (run 3): the backdrop centres it like every Modal, its height follows its content up to `min(880px, 100dvh − 40px)`, and `DetailModal` still keeps the tallest body seen while open, so it never shrinks on a shorter tab or the next row and grows evenly around the centre (measured at 1440×900: the Bid rule's Settings tab grew it 580 → 684 px, 52 px each side). Phone (≤ 760 px) keeps the full-screen sheet; a review stacked on top is centred as before. Measured top = bottom on the Harvest term and rule, Bid rule and keyword, and Negatives windows at 1440×900 and 1440×700. Mirrored in Factory (`components.css` hunk).

## A held Listbox action looks held; a review can be a phone sheet — 2026-10-11

Keyword Harvest re-audit N-S4, lane HDS. A `ListboxPanel` / `Listbox` action with `heldReason` ("New campaign…" when the market cannot build) is drawn as a held option is: the held look and its reason as the line under the label (italic), the icon on the label's line; focusable, announced, a click or Enter does nothing (unchanged). Mirrored in Factory (`ListboxPanel.tsx`, `listbox-actions.css`).

`ReviewChangesModal` accepts `size="detail"` (passed to `Modal`): the review is a full-screen sheet on a phone, like the Harvest window (re-audit N-S3). Additive; the default stays `lg`. Web only.

## ReviewChangesModal passes `groups` and `doneLine` to its panel — 2026-10-11

Keyword Harvest polish round, lane HDS. `ReviewChangesModal` gains `groups` (the table in tabs; each change may name its tab in `group` — `changes` is now typed `ReviewPanelChange`, a `ReviewChange` with an optional `group`) and `doneLine` (the host's own Done line), both passed straight to `ReviewChangesPanel`. Additive: without them nothing changes. The Terms review can drop its hand-built Modal + panel. Web only (patterns are not mirrored).

## Exports fill their cells; bulk-bar labels hide only when they do not fit; the Listbox label starts after its chip — 2026-10-11

Keyword Harvest polish round, lane HDS (audit `02-harvest/audit/AUDIT.md` M1, S1, S6; M11 checked). Mirrored in Factory: `grid/theme/grid.css`, `components/listbox-rows.css`.

- **Export (M1)** — `gridCsvSourceFromApi` read `opts.valueOf`, which on an options object that does not set it is `Object.prototype.valueOf`: every cell became the options object and was written blank. Every grid export without its own `valueOf` (Keyword Harvest Terms, Rules, Sources; the product sheets' "reference table") wrote a header and rows of bare commas. Now only an OWN `valueOf` is used. A column with no header, no key and no value (the row-verbs column) is no longer written as an empty column. /products (its own `toCsv`) was not affected; the Bid page has no Export.
- **Bulk bar (S1)** — `GridSelectionActions` measures: the fullest form that fits on one line wins (all · without the reach note · icons), before paint and on every toolbar resize (`data-fit`, `selectionBarFit`). The fixed `@container` cut-offs (labels 1320 px, note 1100 px) are gone: a 1312 px Harvest card now shows "Harvest 2 · Harvest to… · Skip…"; /products at 1440 still needs icons (582 px of labels for 486 px free), unchanged.
- **Listbox trigger (S6)** — after a leading chip the label takes the room, so it starts at the chip instead of floating between the chip and the chevron.

## ReviewChangesPanel: the review body without the Modal, for a review that is a step inside a window — 2026-10-11

Keyword Harvest page, lane HTO (`~/nexus-archive/2026-10-10-ads-pages/02-harvest/HARVEST-WAVE2.md`, design gap H2). Web only (no Factory copy of the review).

- **`ReviewChangesPanel`** (`patterns`) + `reviewChangesPanelModel.ts` (pure, tested): the body of `ReviewChangesModal` — the Done line, "Reading…", the failed read with Try again, conflicts, problems that hold Save, tiles, the one table, the one tick — without the dialog, so a window whose review is a STEP ("Harvest to…": set up → Review → Done in one dialog) renders it in its own body and keeps its own footer (Back, a counted primary). The tick is the host's state (`ack`, `onAckChange`): the host's Save reads it through `saveHeldReason`. New, optional: `warnings` (lines that inform and never hold Save; not shown once done), `groups` (the table in tabs, DS `Tabs` with counts — each change names its tab in `group`; an empty tab is left out; the tab shown is kept while it has changes), a Result's own `tone` (`ReviewPanelResult.tone`: "Waiting" in amber, "Taken back" in grey; default success / danger as before) and `doneLine` (the host's own Done line when counting results cannot say it: "Asked · waits for approval"; a node, so it may hold a live `Countdown`: "1 keyword · 2 blocks · goes to Amazon in 18 s").
- **`ReviewChangesModal` renders the panel**: the same body, the same order, the same words and classes — no visual change, props unchanged.

## Removed: WeekHourGrid and sparklineColumn, nothing rendered them — 2026-10-11

Bid page "nothing unnecessary" pass (lane USE-WEB; the Owner: "there must not be anything unnecessary").

- **`WeekHourGrid` + `weekHourModel.ts`** (added 2026-10-10 for the shelved ads Brain page): removed with its test, the
  catalog example (`#week-hour-grid-example`), the `.nds-weekhour*` styles and the barrel lines. Mirrored in Factory
  (component, model, barrel). Bring it back from git history (#541) with the first page that uses it.
- **`sparklineColumn` + `SparklineCell`** (grid): removed with their test case and the catalog column. No page used them;
  a cell draws `Sparkline` itself when it needs the row's own currency (the Bid page's Trend). `.nds-cell-spark` stays.

## Aligned and balanced: one toolbar tier, numeric headers on their numbers, titles on their buttons, tiles on one line, a restore keeps its pins — 2026-10-11

Bid page design review, lane DESIGN-DS (`~/nexus-archive/2026-10-10-ads-pages/01-bid/audit/AUDIT-DESIGN.md`; the Owner: "Everything must be properly aligned and properly balanced"). Shared parts, so every page that uses them changes the same way. Mirrored in Factory: `grid/theme/grid.css`, `components/MetricStrip.tsx`, `patterns/PreferencesModal.tsx` (identical there) and the paired-Customise rules in Factory's `patterns.css`; the other CSS rules are web only.

- **One control height per toolbar row** (M1/M2): the grid toolbar's search slot is the 28px `sm` tier (`--nds-grid-toolbar-slot-h`, was 36 — the form tier); the field fills its slot (`width: 100%`; the slot grew while the field stayed 188px, a dead 53px gap) and takes the slot's height whatever its `size`. In any `.nds-toolbar` a `FilterChip` takes the `md` (28px) size and a `SegmentedControl` fills 28px (they measured 23.8 and 27.2). A grid card's toolbar is 57px tall instead of 65.
- **The right-hand group stays right when a toolbar wraps** (M4/S5): the item after `.grow` keeps `margin-inline-start: auto`.
- **A numeric header's text ends where its values end** (M5): `.nds-ag-head-num` restates AG's right-aligned header (a column's `headerClass` replaces the `rightAligned` type's) — the ⋮ menu before the label, sort and filter icons on the text's left. "Bid now" ended 24px left of its numbers; now 0. Every numeric column on every grid.
- **Titles centred on their 28px buttons** (M9): `PageHeader` centres its actions on a one-line title (with a subtitle, on the title's line); `Modal`'s title line is centred on Close and header actions (a `detail` keeps its height: there the controls rise to the title's line instead).
- **`DetailModal` tab labels on the dialog's inset** (M11): a scrolling tab strip in `Modal subheader` reaches 4px past the inset (its focus-ring padding), the first tab has no leading padding and the hairline is drawn on the inset — "Overview" at 24px (phone sheet 16) instead of 40 (32). No change to the dialog's position or height.
- **`MetricStrip`: a row's numbers share one line** (M10): each tile lays its label and its body (number, delta, hint — now wrapped in `.nds-metric-body`) on two rows of the strip (`subgrid`), so a wrapped label or a hint no longer moves one number; the number's line is 1.1 (a figure has no descenders), so top and bottom are balanced (19.3 / 19.1 instead of 19.3 / 23.9) and a tile is ~9px shorter.
- **The loading skeleton never covers the header** (M13): it is centred in the space under the header row and, when taller than that space, starts right under it (AG lays its loading overlay over the whole grid).
- **A restored grid state keeps its pins** (M14, `grid/statePinning.ts`, tested): AG resets a missing `columnPinning` to none, so a surface that remembers widths but not pins (the Bid rules) lost its pinned Rule and ⋯ columns on every reload — ⋯ was drawn outside the card at 1280. `NexusGrid` fills a missing `columnPinning` from the pins the column definitions declare; applying a saved view keeps the grid's current pins.
- **Views menu: no empty divider** (M18): the line under the views is drawn only when a view is listed.
- **Customise: the two lists share their top and their bottom** (M19): each pane is its header and its list on two rows of the panes' grid (`.nds-prefs-paired` / `.nds-prefs-pair` / `.nds-prefs-head`), one 360px cap for both lists; the attribute-group layout (the product sheet, /products) is unchanged. `usePreferencesPanes` also returns `pickHead`, `pickBox`, `viewHead`, `viewBox`.
- **Review table text on the dialog's inset** (S17): the first and last cells of a review's table drop their side padding.

## A light modal draws its native controls light — 2026-10-11

- **`.nds-modal[data-nds-light] { color-scheme: light }`**: a light `Modal` on a dark OS drew its native controls dark
  (a review's tick box, scrollbars, date fields) because `color-scheme` came from the dark <html>. Negative Targeting
  NFIX (rule-page audit). The rule is byte-identical in Factory's `components.css`.

## Popups stay light on a light page under a dark OS — 2026-10-11

- **`lib/opens-dark.ts` `opensDark(el)`**: a portalled surface (Modal, the formula and slot-list cell editors, the
  Views prompt, the toolbar fold) draws dark only when its opener has a `.dark` ancestor AND no light-pinned ancestor
  (`.h10-shell`, `.fleet-surface`, `.fleet-portal`, `[data-nds-light]` — the same list as the shared-shell token pin).
  Before, they copied `.dark` from <html>, so on a dark OS every popup on the light-only ads pages opened dark. A light
  `Modal` carries `data-nds-light`, so a review stacked on it stays light too. Mirrored in Factory.

## ReviewChangesModal: focus on Done, no repeated word — 2026-10-11

Bid page final lane (re-audit R5 and a NICE item). Web only (no Factory copy of this pattern).

- **Done takes the focus**: when the review reaches Done the focus moves to Undo, else to Done (it fell to the page behind,
  so Tab landed on ×); after Undo has run and its button is gone, to Done.
- **The Result cell never repeats the New column**: a success whose words only say what New says ("Rejected | Rejected",
  "Archived | Archived") reads "Done" (`resultWords` in `reviewChangesModel.ts`, tested).

## DetailModal follows its content; plain grids fit their rows; KeyValue sentence-case labels — 2026-10-11

Bid page polish round 2, lane DS run 3 (re-audit and FINAL). Mirrored in Factory: `components/KeyValue.tsx`, `lib/key-value.ts` (identical there) and the changed detail-modal and key-value rules in Factory's `components.css`. Web only: `DetailModal`, `NexusGrid`, `grid/plainGrid.ts`, the catalog and the tests.

- **`Modal size="detail"` / `DetailModal`**: as tall as its content up to min(880px, the viewport less its margins), the body scrolls beyond (a fixed 880px left a 3-line Overview in a mostly empty dialog). It hangs from a fixed top (`clamp(20px, 6vh, 64px)`), so a tab change moves only its bottom edge — the header and tabs never move. While it is open the body keeps the tallest height seen (`nextTallest`, tested; capped at the room at the max height), so a shorter tab, "Reading…" or the next row never shrinks it; it starts fresh on the next open. Phone: unchanged full-screen sheet.
- **`NexusGrid plain`** no longer uses AG's `autoHeight` (it kept a ~150px band under one or two rows): the grid is exactly its header + rows (+ pinned rows, + a horizontal scrollbar AG really shows), measured after the first render, each model update and each width change, up to `plainMaxHeight` (default 480px), scrolling inside beyond it; with no rows, room for the overlay. A caller's `domLayout` turns the sizing off. Rule: `grid/plainGrid.ts` (`plainGridHeight`, `plainFirstGuess`, tested).
- **`KeyValue labelCase="sentence"`**: the terms as written ("Changes 7 d") instead of the default small caps ("CHANGES 7 D"); default `upper`, so every other page is unchanged.

## Tabs mark their overflow; a dense section bar; Ask AI in the DS; unpinned really unpins; a plain grid for small tables; EntityLinks total — 2026-10-10

Bid page polish round 2, lane DS run 2 (audit M6, M7, M8, S10, S11, S12, S13, NICE). Mirrored in Factory: `components/Tabs.tsx`, the new `components/tabsScroll.ts` and `components/useStripEdges.ts`, `components/EntityLinks.tsx`, `components/entityLinksModel.ts`, `grid/theme/grid.css` (identical there), and the same new tab / entity-link rules appended to Factory's `components.css`. Web only: the Ask AI launcher rules, the sticky bar's reserve, `NexusGrid plain`, the grid presets and renderers, the catalog and the tests.

- **`Tabs overflow="scroll"` marks its overflow** (audit M6: at 1440 "Keyword Tracker" hid past the edge with no sign). Each edge with more tabs beyond it fades the labels out and shows an arrow that scrolls that way by most of the strip (`.nds-tabs-scroller`, `data-more-start` / `-end`; `useStripEdges`, rules in `tabsScroll.ts`, tested). The arrows are for a pointer: no focus, hidden from screen readers (a keyboard moves between tabs and the strip follows). A tab that takes the focus is brought wholly into view clear of the fade; when the focus leaves the strip, the tab you are on comes back — never left scrolled with a cut label. The strip is wrapped in `.nds-tabs-scroller`; `className` stays on the strip. Reduced motion: the arrow jumps instead of gliding.
- **`Tabs size="lg" dense`**: 13.5px labels 16px apart (lg: 14.5px, 28px) — the eleven Rules & Automation tabs measured 1481px in 1314 at 1440; dense they fit with a count on every counted tab.
- **The Ask AI launcher is a DS class** (`.nds-fab`, `components/AiCopilot.tsx` off Tailwind; audit M7): z 40, under the rail, the top bar and every modal backdrop and drawer (an open dialog dims it and makes it inert). Below `breakpoint.sm` it is a 44px round icon at a 12px inset (named "Ask AI"), and `--nds-fab-inset` / `--nds-fab-reserve-*` shrink with it, so every reserve follows. **`.nds-actionbar` never sits under it**: while it is on screen, a bar stuck to the bottom rides just above its footprint (ads.css padded each of its own bars instead) — every BulkActionBar and EditModeBar, once; a bar in the page's flow does not move. The shell already ends every ads page with its footprint of room (`shared-shell.css`). The bottom-left "N" seen in the audit is the Next.js dev-tools mark (`nextjs-portal`, `next dev` only), not an app avatar.
- **`holdColumn` / `actionsColumn({ pinned: false })` really unpin** (M8): unpinned now says `pinned: null`. AG keeps a pin a column definition leaves out, so a page that swaps to phone columns kept the ⋯ pinned right (measured 303–359 at 390, Mode left 66px).
- **`ModeCell`**: the step word never shrinks (S10, "W.. Not saved"); in a cell too narrow for the word and the "Not saved" tag (a container query, under 180px of content) the tag becomes a dot named "Not saved".
- **`NexusGrid plain`** (S11): a small table in a modal or panel — no header menu button or header right-click menu, the columns fill the width (`fitGridWidth`, again when the grid resizes), and the grid is as tall as its rows (`domLayout="autoHeight"`) so no empty band sits under a short table. Anything the caller states (`defaultColDef`, `autoSizeStrategy`, `domLayout`) wins. Catalog: the DetailModal example's History tab.
- **`EntityLinks total` / `entityLinksColumn({ total })`**: the true count when the list is capped — the chip says "153 campaigns" over 100 links, the list ends "53 more not listed", the screen reader hears the same, and the column sorts by it. `entityMoreWords` exported from the model.

## Keyword Harvest parts: commands under a list, a held Button, walking the rows, a path of links, one phone breakpoint — 2026-10-10

Keyword Harvest page, lane HDS (`~/nexus-archive/2026-10-10-ads-pages/02-harvest/`, design report 6 gaps H1, H4–H7). Mirrored in Factory: `primitives/Button.tsx`, `components/Listbox.tsx`, `components/ListboxPanel.tsx`, `components/index.ts` and the new `listbox-actions.css`, `useNarrow.ts`, `EntityPath.tsx`, `entityPathModel.ts`, `entity-path.css`. Web only: the grid parts, the catalog (`HarvestPartsExample`) and the tests.

- **`ListboxPanel` / `Listbox` `actions`** (H1): `{ id, label, icon?, onSelect, heldReason? }[]` — commands under the list ("+ New campaign…"). Buttons, not options: with actions the panel is a small `dialog` that holds the `listbox` and a group of buttons (the trigger says `aria-haspopup="dialog"`); without them nothing changes. ↓ walks on from the last option into the actions, Enter runs the one it is on (from the search field too); Tab goes list → action → action and Shift+Tab back (the panel moves the focus itself: inside a DS `Modal` a portalled panel's Tab was taken back to the dialog); Tab off the last action, or Shift+Tab off the list, closes the panel onto its trigger — the DS `MultiSelect` / `Menu` rule — so inside a Modal the focus goes on to the next control in the dialog, never out of it while the list is open. Esc closes only the panel. An option whose leading node is a text chip (`Tag`) aligns it with the label's FIRST line (`listbox-rows.css`, baseline; flags and icons stay centred), so a wrapped label or a note under it no longer pulls the chip down. Sticky at the panel's foot, so a long list never hides them. `Listbox` closes, returns the focus to its trigger, then runs the action. A held action is focusable, says why, never runs. Not for grid editors (`onKeyChoice`).
- **`Button heldReason`** (H5): held = focusable, `aria-disabled`, the reason as `aria-description` and a portal tooltip on hover and focus, a click does nothing (never a submit; an `asChild` link does not navigate). Wins over `disabled`. Replaces three page copies (adopt them when their pages are touched).
- **`grid/recordNav.ts`** (H6): `displayedRowIds(api)` — the ids as shown, after filter and sort, every page (for a `DetailModal`'s `nav.ids`); `revealRow(api, id, { colId?, focus? })` — turns to the row's page, scrolls to it and puts the cursor on its cell (again once the cell is drawn, unless the focus moved elsewhere); `cellOf(api, id)` — the row's cell for `returnFocusTo`, revealed first.
- **`EntityPath`** + **`entityPathColumn`** (H7): Portfolio › Campaign › Ad group on one line, each step a link (`href`, `linkAs`), a missing step left out, an empty path a dash. Too long, the MIDDLE step is cut first (down to a few letters), then the ends — nothing is clipped away, measured down to a ≈ 90 px phone cell; the whole path shows on hover and focus. CSV, clipboard and filters read "A › B › C". In the grid (its own file, `grid/columns/entityPathColumn.ts`): Enter steps onto the last link (one link: follows it), ←/→ walk, Esc returns to the cell.
- **`useNarrow()`** (H4): one phone breakpoint — `NARROW_QUERY` = `mediaQuery.belowSm` (760 px), the DS `DetailModal`'s sheet breakpoint, so a page and the modal it opens agree. The four page `usePhone` copies (639 px) are left as they are.

## DetailModal: a row's detail in a centered dialog; modals stack; focus goes back to the opener; Done says Undone / Archived — 2026-10-10

Bid page polish round 2, lane DS run 1 (`~/nexus-archive/2026-10-10-ads-pages/01-bid/POLISH-ROUND-2.md`; the Owner: no side drawer, a row's detail is a centered popup; audit M10 and S2). Mirrored in Factory: `components/Modal.tsx` and the new `components/modalStack.ts` (identical there), and the same new modal rules appended to Factory's `components.css`. Web only: `DetailModal` + `detailModalModel.ts` (patterns), the review words, the catalog and the tests.

- **Modals stack** (`components/Modal.tsx`, rules in `components/modalStack.ts`, pure, tested): one shared stack in the order the dialogs opened. A second Modal (a `ReviewChangesModal` opened from inside a detail) opens ABOVE the first; only the top one answers Esc and Tab, and everything else — the dialog under it too — is inert. The stack decides between two Modals (no longer the order of their portals in the page); a Drawer or Builder opened over a Modal, or inside it, still owns the keys as before.
- **Focus goes back to the opener** (audit M10: after a review or dialog it went to `<body>`): when a Modal closes the focus goes to `returnFocusTo` if given (an element, or a function read at close time — name a grid cell that may have been re-rendered), else to the element that had it when the dialog opened, else — when that element is gone (a button the save removed) — to the dialog now on top, so a review closing over a detail lands back inside the detail. If the host moved the focus itself while closing, it stays there. Also on `ReviewChangesModal` (`returnFocusTo` passes through).
- **`Modal` slots**: `headerActions` (controls in the header row, before Close), `subheader` (a row fixed under the header that does not scroll — a detail's tabs), `initialFocus: 'first' | 'dialog'` (default first control; `dialog` focuses the dialog so its title is read first), `busy` (`aria-busy` on the body). The title block now takes the header's room (`.nds-modal-hl`), so a long title wraps instead of pushing Close out; nothing else moves for existing modals.
- **`Modal size="detail"`**: 1160px wide, a FIXED height (`min(880px, 100dvh − 40px)`) so Prev / Next and a tab change never make it jump; header and `subheader` fixed, the body scrolls. Below `breakpoint.sm` (760px) a full-screen sheet; the header's controls take a line of their own under the title, Close stays beside it.
- **`DetailModal`** (`patterns`) + `detailModalModel.ts` (pure, tested): `title`, `subtitle`, `meta` (chips), `actions` (header buttons), `tabs` / `activeTab` / `onTabChange` / `linkAs` / `tabsLabel` (the DS `Tabs`, `overflow="scroll"`; link tabs when a tab has an `href`, so the host keeps `?rule=<id>&tab=<tab>` in the address and Back closes it), `nav: { ids, current, onGo, noun }` (Prev / Next over the table's rows in the order shown now: ▲ / ▼ buttons, the position "3 of 12" as a polite live region, keys **K** = previous and **J** = next; no wrap — at either end the button is held (focusable, `aria-disabled`, says "This is the first rule"), and a row a filter now hides holds both), `loading` (the body says "Reading…" instead of another row's content), `error` + `onRetry` (a danger banner with Try again; wins over loading), `footer`, `returnFocusTo`. J / K never fire with Ctrl, Alt or ⌘ held, while an input method composes, or while the focus is in a text field, select, editable element, grid (AG's keys; typing starts an edit there) or a list / menu / slider; and only for the dialog on top (under a stacked review they do nothing). The dialog takes the focus on open (`initialFocus="dialog"`). `.nds-detail*` in `patterns.css`. Catalog `#detail-modal-example` (four made-up rules; Archive… opens the review on top).
- **Done says the right word** (`patterns/reviewChangesModel.ts`, audit S2): the Done line counts each result under its verb — `ReviewResult.verb` ("archived", "undone", "restored"), else the verb its words start with ("Undone: Off" → "1 undone", "Archived · …" / "Already archived" → "1 archived", "Restored at Off" → "1 restored"), else the dialog's `doneVerb` (default "saved"). A failed one reads "not <verb>" ("Nothing undone · 1 change not undone"); mixed verbs are counted apart ("1 saved · 1 undone"). `resultVerb` is exported. Unchanged for results that say "Saved".

## Bid page parts: mode column, link tabs, one review dialog, sparkline, entity links; a held switch says why — 2026-10-10

Bid page programme, lane DS (`~/nexus-archive/2026-10-10-ads-pages/01-bid/`, report 4 gaps G1–G4, G7). Mirrored in Factory: `components/Tabs.tsx`, `components/index.ts` and its new files (`Sparkline.tsx`, `sparklineModel.ts`, `EntityLinks.tsx`, `entityLinksModel.ts`, `tabsRoute.ts`), `grid/theme/grid.css`, `styles/primitives.css` (identical there), and the same new rules appended to Factory's `components.css`. Web only: the grid presets and renderers, `ReviewChangesModal` (patterns), the catalog and the tests.

- **`modeColumn(field, { header, steps?, value?, heldOption?, lockReason?, pending? })`** (`grid/columns/presets.ts`, G1) + `ModeCell` + `modeModel.ts` (pure, tested): a step choice — `MODE_STEPS` Off · Watch · Ask me · Auto (`OFF | WATCH | ASK | AUTO`) by default — that only changes a DRAFT. The value is the set step or `{ set, acts, heldBy: { kind?, label } }`. At rest: a meter (one bar per step above Off: filled up to what ACTS, an outline up to what is SET), the word, a held mark (`ArrowDownToLine`, named "Acts as Ask me: held by the account dial") only when what acts is lower, "Not saved" while the draft holds a change. Picking: Enter (AG), Space (the cell; it never reaches AG, so it never ticks the row) or a click opens the DS `SelectPanelEditor` in AG's popup; a step the row cannot take is held in the list with its reason as the line under it. The column's `valueSetter` hands the pick to `context.current.onMode(row, next, field)` and returns false — AG stores nothing and fires no change event. A locked row (`lockReason`) is never disabled: the lock is named with the reason and Space or Enter put the focus on it (its tooltip shows). No handler = shows only. Sorts by the scale; CSV, quick filter and column filter read the word. Keyboard needs a grid whose cells take focus (`<NexusGrid suppressCellFocus={false}>`; NexusGrid's default focuses rows only, so no cell key arrives — true of `switchColumn` too, whose catalog example now sets it). `.nds-cell-mode*` in `grid.css`. Catalog `#mode-column-example`.
- **`Tabs` link mode** (`components/Tabs.tsx`, G3): a `TabItem.href` turns the bar into a `<nav>` of real links (`aria-current="page"` on the active one) — open in a new tab, middle-click and a copied address work. `linkAs` takes the host's link (the web app passes `@/lib/workspaces/Link`; default Next's `Link`). `activeTabFromPath(tabs, pathname)` (`components/tabsRoute.ts`, tested) finds the active tab from the route: exact or deepest whole-segment prefix, query/hash/trailing slash ignored. Each link is a Tab stop; ←/→/Home/End move the focus. A tab with no `href` (or disabled) is a focusable `aria-disabled` span. `onChange` is now optional (link tabs need none). Button tabs are unchanged. `a.nds-tab` / `span.nds-tab` wear the button tab. Catalog `#link-tabs-example`.
- **`ReviewChangesModal`** (`patterns`, G4) + `reviewChangesModel.ts` (pure, tested): the ONE review of a draft in the Owner's liked pattern — one summary line (`summary`), one table (Where · What · Now · New · Note; Where and Note only when used), a counted primary ("Save 3 changes", or `saveLabel`), then Done with one line ("2 saved · 1 not saved"), a Result per change, Undo (`onUndo`) and `doneActions`. The host runs the save and passes `state`: `reading` (Save waits for the re-read), `failed` (Save held, Try again), `ready` (+ `conflicts`), `saving` (`done` of N; Esc and the backdrop do nothing), `done` (`results`). `problems` hold Save; a change with `raise: true` needs the one tick, unticked each time the dialog opens. A held Save keeps its focus and says why (tooltip + description). The table's last column reads from the left and columns size to their words; on a phone it scrolls sideways in its own box rather than breaking a word (measured at 390 px). Promoted from the Control Room Campaigns review, the PSIE Import dialog and the shelved brain page's review; those pages are unchanged for now. `.nds-review*` in `patterns.css`. Catalog `#review-changes-modal-example`.
- **`Sparkline`** (`components`, G2) + `sparklineModel.ts` (pure, tested) + **`sparklineColumn(field, { header, label, shape?, format?, emptyLabel?, width? })`** / `SparklineCell`: promoted from the parked `rules-automation/bid/BidSpark.tsx`. Step by default (a bid holds until it is changed; `shape="line"` for a value that moves), a null keeps its place and breaks the line, nothing to draw is a dotted rule that says "No changes" (never a blank, never a flat line). Tokens only (`currentColor` = `--nds-primary`; muted when empty). One accessible name: "Bid, 14 days: 6 readings, low 0.20, high 0.40, now 0.30"; the column's CSV and quick filter read the same words without the label. Not sortable. Catalog `#bid-parts-example`.
- **`EntityLinks`** (`components`) + `entityLinksModel.ts` (pure, tested) + **`entityLinksColumn(field, { header, noun, linkAs?, listLabel? })`** / `EntityLinksCell` / `entityLinksKeys`: the portfolios, campaigns or ad groups a row works on (`EntityRef { id, name, href? }`). None → a muted dash named "No campaigns"; one → its name as a real link; several → a count chip ("3 campaigns") that opens a small list of links in the DS `DetailPopover` (click, Enter, Space; Tab stays inside; Esc closes and gives the focus back — to the cell in a grid). A thing without `href` is its name, no link. In a grid, Enter on the focused cell follows the one link or opens the list; a click never ticks or opens the row. Sorted by how many; CSV and quick filter read the names. Catalog `#bid-parts-example`.
- **`SwitchCell` held, not disabled** (G7): a switch that cannot move was a `disabled` button with its reason as `title` — no focus, so a keyboard user never heard why. It is now `aria-disabled`, its reason a portal tooltip and `aria-description`, a click does nothing, and Space or Enter on its cell focuses it. `.nds-toggle[aria-disabled="true"]` looks like `:disabled` (`primitives.css`). `scripts/check-silent-disabled.mjs` now also counts `disabled` + `aria-description` on one element (one line; no root rose).

## WeekHourGrid and switchColumn: the ads brain page's two missing parts — 2026-10-10

Ads brain page plan E §5 (lane D, D1 + D2). Mirrored in Factory: `components/index.ts`, `WeekHourGrid.tsx` and `weekHourModel.ts` (new), `grid.css` (identical there). Web only: the `.nds-weekhour*` styles (`components.css` already differs), `SwitchCell.tsx`, `presets.ts`, the grid barrel, the catalog and the tests.

- **`WeekHourGrid`** (`components`, D1): a week × hour editor with locks; controlled, it never saves. `cells[day][hour]` uses the hourly plans' address (day 0 = Sunday, `d<0-6>h<0-23>`), drawn Monday first (`dayOrder`). Modes View · Paint · Lock (`onMode` shows the Edit control): drag selects a rectangle and the release applies the brush (`onPaint(hours, brush)`) or flips the lock (`onLock(hours, locked)`); a day label does its day, an hour label its hour across the week, the corner the week. Paint never writes a locked hour and says how many it kept. Keyboard: ONE tab stop (roving), arrows follow the screen, Home/End first/last hour, PageUp/PageDown previous/next day, Shift grows the selection, Space/Enter apply, Esc clears (with nothing selected the key is left to the host, so a drawer still closes), Ctrl/⌘+A the week, 1–6 pick a brush only while the grid has focus. Each cell is named "Tuesday 20:00, Push, locked, was Base, 9 orders"; hover or focus shows the same words under the grid; a polite live region says what each edit did. Brush tones are the 7:1 status pairs (`--nds-<tone>-text` on `-soft`; `accent` = the primary button's pair) with a letter mark, so a brush never rests on colour alone; the lock is the outline `Lock`. `shade="heat"` + the ONE metric picker (`metrics` / `metric` / `onMetric`, "Shade by") shade research in 6 steps of `--nds-primary` mixed into the surface (capped at 40 % so the lock keeps 3:1 in both themes); a null is hatched — no data, never the palest step. Below 640 px of its own width the week stands on its side (24 hour rows × 7 day columns, 390 px fits); `orientation` forces either. The pure model is `weekHourModel.ts` (not `weekHourGrid.ts`: a name that differs from `WeekHourGrid.tsx` only by case resolved to the wrong file on macOS). Catalog `#week-hour-grid-example` (Charts, under the Heatmap; a 390 px copy on its side).
- **`switchColumn(field, { header, label, words?, disabledReason?, pending? })`** (`grid/columns/presets.ts`, D2) + `SwitchCell` (`grid/renderers/SwitchCell.tsx`, a new file so the identical `cells.tsx` / `renderers/index.ts` stay untouched): a DS `Toggle size="xs"`, the word and a "Not saved" `Tag` while the page's draft holds a change. A flip only calls the grid's `context.current.onSwitch(row, next, field)` — it never writes; the page's `EditModeBar` saves. Without a handler (no permission) only the word; a switch that cannot move is disabled with its reason as title and `aria-description`. A click is flagged for AG (`keepFromGrid`): no row selection, no drawer. `suppressKeyboardEvent` hands Space and Enter on a focused switch cell to the switch (AG would select the row on Space); the cell flips on its own `eGridCell` listener, the toggle button keeps its own keys. Sorts Off before On; the CSV, clipboard, quick filter and column filter read On / Off (or the given words). `.nds-cell-switch` in `grid.css`. Catalog `#switch-column-example` (Grid).

## Listbox: a held option with its reason in a form picker — 2026-10-07

- **`ListboxProps.options`** is typed `ListboxPanelOption[]` (was `ListboxOption[]`): a picker can list a held option (`heldReason`: reachable, announced, never chosen) with its reason as the `note` line under the label, which the panel already drew; every `ListboxOption[]` still fits and nothing renders differently. First use: the Matrix bulk Edit's field list. Mirrored between Web and Factory (`Listbox.tsx`).

## LockGlyph: a locked cell's lock is an outline icon, not the 🔒 emoji — 2026-10-07

- **`LockGlyph`** (`grid/renderers/cells.tsx`): the outline `Lock` (11px, the held Status and Action cells' icon) in the
  muted grid ink (`--nds-grid-muted-fg`); its accessible name is the reason. `LockedCell` (every `lockedColumn`: the FBA
  qty on the Matrix and the Information page) and the inventory grid's read-only stock cell draw it. The Owner found the
  emoji out of place. Mirrored between Web and Factory (cells.tsx, renderers/index.ts, grid.css).

## ActionConfirm: a button that names the action; an inline question with a title's room — 2026-10-06

- **`ActionImpact.confirmLabel`** (`grid/actions/registry.ts`): the primary button's words ("Raise to Auto", "Stop now",
  "Save 3 changes"); "Confirm" when absent, so every existing caller is unchanged. Asked by the Control Room rebuild's
  review: every confirmation there said only "Confirm". Mirrored between Web and Factory (registry.ts, ActionConfirm.tsx).
- **Inline `ActionConfirm`** (a drawer's `overlay`): the question line gets the size of a title and room under it; it ran
  into "What this changes". Web and Factory components.css.

## StepUpModal joins the patterns; EditModeBar can hold Apply alone — 2026-10-06

Ads autonomy W1-4 (the Control Room's Strategy tab, the Approvals page's code box for a request that raises).

- **`StepUpModal`** (`patterns`, promoted from `app/settings/ai/claude/StepUpModal.tsx`, its third user): the one
  question before a raise — a sentence naming what rises, the 6-digit authenticator code, the API's answer. Same props
  as before plus `confirmLabel` (say what happens: "Approve", "Save"). New: after a refused code the field takes the
  focus again with the wrong code selected (the input is disabled while the code is checked, which dropped the focus;
  found in the W1-4 keyboard check). Styles `.nds-stepup` / `.nds-stepup-note` in `patterns.css`. Settings › AI › Claude
  and the Approvals page's "Automate this kind…" import it from here; nothing else changed for them. Catalog
  `#step-up-modal-example`.
- **`EditModeBar applyDisabled`**: holds Apply alone while a check runs or a problem is open; Discard stays. Mirrored
  in Factory (the file is identical there).
- **`.nds-actionbar` wraps** (EditModeBar, BulkActionBar): on a narrow screen the buttons go on a line under the
  sentence instead of running past the edge (measured at 390 px: "Review 1 change…" sat 40 px off-screen and the
  sentence squeezed to a 60 px column). Unchanged wherever the bar fits on one line.

## Scrolling strips: the scrollbar gets a band below the tabs, never over them — 2026-10-05

Owner (the Publish window's market tabs): "the scrollbar appears above or is layered above the text or the tab buttons". A macOS overlay scrollbar takes no room and is drawn over the bottom of the scroll box — the labels, the active underline, the focus ring. Mirrored in Factory (`Tabs.tsx`, `ScopeBar.tsx`, `GridToolbar.tsx`, `MediaBoard.tsx`, `components/index.ts`, `grid.css`, the new hook and `lib/horizontal-overflow.ts`, the tab / scope / media-board rules, the catalog example).

- **`useHorizontalOverflow(ref, { enabled?, settleMs? })`** (`components`, new; rule in `lib/horizontal-overflow.ts`, tested): marks a strip `data-overflows="overlay" | "classic"` ONLY while it scrolls sideways (a scroll box, scrollbar not hidden, content wider); a classic bar also gets its measured height in `--nds-scrollbar-size`. Direct DOM writes, only on a change — no state, no re-render; follows the strip and its children (ResizeObserver + MutationObserver); first mark before paint. `settleMs` waits for a strip whose children fold after they render (the sheet toolbar: marking at once made it jump 14px and back on every load).
- **The band: 14px (`--nds-space-14`), measured** in Chromium on macOS: a thin overlay thumb is 6px, 1px off the edge, and widens under the pointer to a 14px track. Every scrolling strip uses `scrollbar-width: thin`. A classic bar takes its own room, so it gets no band — only a fixed-height host grows by it.
- **`Tabs`** — every strip (a host may scroll it: the subheader tabs, a page's `overflow-x`): 4px focus room + the 14px band below the tabs. md / lg keep the hairline where the active underline meets it (the border turns transparent, the same line is drawn above the band); `sm` has no hairline. A host that fixes its height around an `sm` strip must grow with it (`:has(> .nds-tabs[data-overflows])`) — none scrolls today.
- **`ScopeBar` chips** (fixed 44px / the workspace scope's 40px floor): the band hangs below the chips and the bar grows at its bottom — chips, label and controls stay exactly where they were (with a classic bar they no longer squash upward). Wrapped (≤ 760px, ≤ 719px in the subheader): the chips' line grows instead and the label keeps to the chips.
- **Sheet toolbar** (`.nds-grid-sheet .nds-toolbar`, 40px, scrolls at ≥ 1280px): grows by the band (overlay) or the bar's height (classic); controls stay centred in the same 40px.
- **`MediaBoard slots`**: the band sits under the last row, off its frame and captions.
- Unchanged when a strip fits: same boxes, measured before/after on every strip. Catalog: `#scrolling-tabs-example` (md + sm scrolling, sm fitting).

## Accounts panel: a scope chip shows the state the server sends — 2026-10-05

Ads wave 4d (Settings → Channels → Accounts showed every Amazon Ads profile as active). Mirrored in Factory (`accounts-panel.ts`, its test, `AccountSwitcher.tsx`).

- **`ScopeRow.state`** (`lib/accounts-panel.ts`, and `AccountRow.scopes[].state` in `AccountSwitcher.tsx`): optional text the server sends when it knows better than the scope's `isActive` — an Amazon Ads profile's "Live · writes on", "Reading only" or "Not read". `scopeChipLabel` draws `label · state` in place of the "· inactive" mark; absent or blank = unchanged.

## Grid: the empty state's action can be clicked — 2026-10-05

- **`GridNoRowsOverlay` `action`** (`grid/theme/grid.css`): AG sets `pointer-events: none` on `.ag-overlay` and re-enables it only for its own loading and export overlays, so the no-rows action ("Clear filters") was drawn but never reachable by pointer — the rows layer took the click (found by the approvals grid's browser check). `.nds-grid-noRows` takes pointer events again; the rest of the overlay stays click-through. Mirrored in Factory (`grid.css` is identical there).

## Approvals grid parts: before → after, two row verbs, a live countdown, grid shortcuts — 2026-10-05

`docs/approvals-grid/PLAN.md` §8 C (gaps G1, G2, G7, G8 of `docs/approvals-grid/research/03-design-system-grid.md`). Mirrored in Factory: `cells.tsx`, `rowVerbs.ts` (new), `menuAdapters.tsx`, `components/index.ts`, `Countdown.tsx` and `countdownTicker.ts` (new). Web only: `ChangeCell.tsx`, `changeValue.ts`, `presets.ts`, the shortcut hook, the grid barrel, the `.nds-change*` / `.nds-countdown` styles (`components.css` already differs), the catalog and the tests.

- **`ChangeValue` / `ChangeCell` / `changeColumn`** (`grid/renderers`, G1): before → after — the old value muted (`--nds-text-muted`), an arrow, the new value strong; `from: null` draws "→ €44.90" (a new value), `to: null` "€49.90 → removed". `compact` is the grid row: the first change on one line that ellipsizes inside its column, then "+N more". The drawn lines are `aria-hidden`; a screen reader hears one sentence per line ("Price: from €49.90 to €44.90; and 2 more changes"), every known line even in a compact cell. `changeColumn(field)` sets the tooltip (all lines), the CSV / clipboard text and the quick-filter text from the same words (`changeValue.ts`); never `[object Object]`, not sortable.
- **`actionsColumn({ primary })` takes one verb, two, or a function of the row** (G2): `RowVerb { label, tone: 'primary' | 'default' | 'danger', href?, onClick?, disabled?(row) → reason, ariaLabel?(row) }`. `danger` is the red outline (`danger-outline`), never the fill. A held verb stays focusable (`aria-disabled`, the reason as a portal tooltip and `aria-description`) and does nothing on click. A click anywhere in the actions cell is flagged for AG (`keepFromGrid`, capture phase) so it never fires `rowClicked` / opens the row's drawer; the button's own handler still runs. Two verbs or a function: width 200 and `suppressKeyboardEvent: rendererOwnsKeyboard`, so Tab walks Approve → Reject → ⋯. The single-object form is unchanged — same markup (tested byte-for-byte against the previous cell), width 120, no keyboard change; the `⋯`-only form stays 56. `actionVerbs({ actions, onSelect, show: ['approve', 'reject'] })` draws the buttons from the action registry (held with the registry's reason, hidden skipped); `actionMenuItems({ …, omit })` keeps the `⋯` from repeating them. `rendererOwnsKeyboard` is now exported from `@/design-system/grid`.
- **`Countdown`** (`components`, G7): "Runs in 14 s" — seconds under a minute, then minutes, hours, days, stepping every 30 s; ONE shared timer for the whole page (`countdownTicker.ts`), armed for the soonest change and none while the tab is hidden (it catches up on return); an instance re-renders only when its words change. `onDone` once, when it reaches zero on screen (not for a moment already past at mount). Polite screen-reader updates at 60, 30, 10 s and zero, cleared after 4 s; `announce={false}` for a page with its own live region. A component of its own rather than an `AsOf` mode: `AsOf` is an observation stamp ("checked 5 min ago"), a countdown is a deadline with an end the page acts on.
- **`useGridShortcuts(containerRef, shortcuts)`** (`grid/hooks`, G8): single keys (A, R, Enter, Escape, X…) bound only while focus is inside that grid; never with Ctrl/⌘/Alt, while typing (inputs, selects, contenteditable, comboboxes), in an open cell editor, in a menu inside the grid or while a modal outside it is open; Enter/Space stay a focused button's; an auto-repeat runs only shortcuts that ask for it. Returns the hint list (`key`, `keyLabel`, `label`, `disabled`, `reason`) for a `Kbd` legend. The filter is `matchGridShortcut` (pure, tested in node).
- Catalog: `#change-value-example`, `#countdown-example` (Components › Countdown), `#row-verbs-example` with `#grid-shortcuts-example` (a small approvals grid: two verbs, a held verb, a countdown status, a click that opens the row, the A/R/Enter/Esc legend).
## Paste: a list member is found by its accepted spellings too — 2026-10-05

Product sheet consistency wave 3, W3-2 (Amazon in English). Mirrored in Factory (`shapeValue.ts` and its `.d.ts`).

- **`parseShape`** (`grid/editors/shapeValue.ts`): the column may carry `optionAliases` (code → other spellings, never shown), and a list member pasted or typed under one becomes its code through `optionCode`, as a select does. Amazon's columns now name their options in English ("Black") and keep the market's words ("Nero") as accepted spellings. Absent = unchanged.

## Paste: a select code is also found by its accepted spellings — 2026-10-05

Product sheet consistency wave 3, W3-4 (eBay, Shopify in plain English). Mirrored in Factory (`scalarValue.ts` and its `.d.ts`).

- **`scalarValue.ts`**: `ScalarColumnLike.optionAliases` (optional, code → other spellings) — never shown; `optionCode` (paste, typing, lists through `parseShape`) matches a label OR an accepted spelling, and a text two codes answer to still selects none. The eBay condition column now shows English names ("New with tags") and keeps the market's words ("Nuovo con etichette") as accepted spellings. Absent = unchanged.

## Words: one off-list sentence for every sheet cell — 2026-10-05

Product sheet consistency wave 3, E3 (`docs/product-sheet-consistency/wave3/plan-W3-names.md` item 5). Mirrored in Factory (`sheet.ts`, `sheetColumn.ts`), except the tests and `GRID.md`.

- **`offListSentence`** (`grid/editors/sheet.ts`, new): THE off-list sentence, the same words as `@nexus/shared/off-list-message` (the server's readiness, publish checks, formula warnings and AI drafts say it too; `sheet.vitest.test.ts` pins the two equal). Channel list: `Season: "Tutte le stagioni" is not on eBay's list. eBay may refuse it. Allowed: Estate, Inverno, … (12 in all)`; the column's own list: `Season: "X" is not one of this column's options. Allowed: …`. At most 8 allowed values, then how many in all. No final full stop (the DS punctuation rule).
- **`selectValidation`**: new optional fourth argument `words` (`OffListWords`: `field`, `channel`, `optionLabels`). Its off-list warning was `"X" is not in the channel's list — it may be rejected at publish`, on Shared lists too.
- **`sheetValidationFor`**: a select column's warning names the column (`label`) and its options in the cell's words (`optionLabels`); new optional third argument `{ channelList: true }` says the options are a channel's list, named from the column's coordinates (`listChannelOf`, new: the one channel every key of `channels` shares). Without it (the Shared scope, Cell details) the sentence speaks of the column's own options. `SheetColumnLike` gains optional `label`, `optionLabels`, `channels`.
## Words: unit symbols in the measure picker; a list header may carry the required mark — 2026-10-05

Product sheet consistency wave 3, "One name for one thing" (W3-6). Mirrored in Factory (`shapeFormat.ts`, `MeasureEditor.tsx`, `slotListColumn.ts`).

- **`unitChoiceLabels(units)`** (`grid/renderers/shapeFormat.ts`, new): a channel's unit codes as people choose them — `KILOGRAM` reads "kg", `CENTIMETER` "cm"; the value stays the code, stored and sent unchanged. Two codes with one symbol keep their code beside it ("kg (KILOGRAM)"). **`MeasureEditor`**'s unit list, **`shapeTooltipLine`** ("1.2 kg · units: kg, g, lb, oz") and **`shapeValidation`**'s unit warning ("\"lbs\" is not one of the channel's units (kg, g)") show the symbols; they showed the codes.
- **`slotListColumnDef`**: optional `headerName` — the header when it says more than the list's name (the sheets' required mark, "Bullet points *"). Absent = `label`, as before; the editor and the tooltip keep `label`.

## Sheet footer start slot and the unsaved row — 2026-10-05

Add rows R1 (`docs/sheet-ids-sku-rows/PLAN.md`, C-add-rows.md). `grid.css` mirrored in Factory; `GridSheet.tsx` is web only (Factory has no grid hosts).

- **`GridSheetStatus start`** (optional): the status strip's START slot, bottom left before the row count — the product sheet's "Rows to add" count and its "Add rows" button or menu. It never shrinks and a hairline sets it apart from the tallies. Absent = the strip's markup is unchanged.
- **`GRID_SHEET_STATUS_WIDE`** (`nds-grid-sheet-status-wide`): marks a part of the start slot that leaves the 36 px footer at phone width (≤ 760 px), so only the action shows.
- **`UNSAVED_ROW_CLASS`** (`nds-row-unsaved`, apply with `rowClassRules`; `grid/hosts/unsavedRow.ts`): a row the person added and has not saved — a DASHED `--nds-warning-strong` bar at the row's start edge (the inactive row's solid bar means "does not sell"), its other cells muted (`nds-cell-full-strength` opts a cell out). Never a whole-row tint. The words ("Not saved") are the host's, in the row's identity cell.
- **`isUnsavedRowData(data)`**: such a row's data carries `unsaved: true`. **`isExportedRow`** (`grid/export`): the CSV export leaves an unsaved row out, as it leaves out pinned rows and footers (it is not a record). Every other row exports as before.
- Catalog: `#sheet-footer-start-example` (web).
- **Live region** (browser check, same day): with a `start` slot the strip is no longer the live region itself — the start slot sits beside a `.nds-grid-sheet-status-live` (`role="status"`, `aria-live="polite"`) that holds the tallies, the note and "Saved", so a screen reader never announces the Add rows controls as status text. Without a `start` slot the strip is unchanged (it stays the live region). CSS mirrored in Factory.

## Cell editor: a host's line about what the edit reaches — 2026-10-05

Sheet Item IDs + per-channel SKU (S11, the product sheet's editable first column). Mirrored in Factory (`FormulaCellEditor.tsx`, its test, `grid.css`).

- **`CellEditorContext.notice`** (optional `{ text, tone?: 'info' | 'warning' }`): one line under the value editor's field while typing, naming what the edit reaches — the product sheet's SKU column says "This SKU is for Amazon · DE only. Other channels and markets keep GALE-M. To change it everywhere, edit it in the Shared view." in a channel scope, and what a rename does on the Shared scope. An icon carries the tone (AlertTriangle / Info, never the colour alone); the line is part of the field's `aria-describedby`, so it is heard with the field. Absent = no line; every existing editor is unchanged. CSS: `.nds-formula-notice` (`--nds-text-2`), `.warn` (`--nds-warning-text`), both themes. Catalog: `#formula-editor-example` (Gloves' Title).

## Words: an unlinked row is never listed as new — 2026-10-05

Sheet Item IDs + per-channel SKU, step S10 item 6 (`docs/sheet-ids-sku-rows/PLAN.md`, I1's unlink trap). Mirrored in Factory (`sellingStatus.ts`, `publishAction.ts`, `renderers/index.ts` and their tests), except `sellingStatus.shared.vitest.test.ts`.

- **`sellingStatus.ts`**: `NewListingCellFacts.deleted.unlinked` (optional) — a row Nexus UNLINKED (the listing may still be live on the channel; Nexus no longer updates it) reads "unlinked 5 Oct" (`UNLINKED_MARK`) beside whatever it holds, never "lists again"; its screen-reader head is the word alone (never "Lists again: Active"); its editor's current choice notes `NEW_CHOICE_UNLINKED`. Absent = unchanged.
- **`publishAction.ts`**: `PublishActionValue.unlinked` (optional) — such a row is drawn quiet (left out whatever its Status says) with `UNLINKED_ROW_LEFT_OUT_HINT`, never "Set Status to Active to list it again". Absent = unchanged.

## Words: Partial update says when Publish sends no field — 2026-10-05

Product sheet consistency wave 2, "Shopify + Etsy honest words" (D5, D13). Mirrored in Factory (`publishAction.ts` and its test).

- **`publishAction.ts`**: `PublishActionValue.partialNote` (optional) — on a row where Publish sends none of the fields (a product already on Shopify, Etsy) the Partial update cell's tooltip and screen-reader sentence say that note instead of "Publish sends only the fields you changed." Absent = unchanged. `sendModeEditorOptions`: a Partial update choice with a `warning` notes "The default. <warning>" (`sendModeDefaultNote`, exported from `grid/renderers` for the Shared scope's editor); without one it keeps `SEND_MODE_DEFAULT_NOTE`.

## Words: the translation marks say the fact, not an action the sheet cannot do — 2026-10-04

Shared Cell details (`docs/shared-cell-details/PLAN.md`, "Words fixed in the same PR"). One change in `provenanceTooltip` for both sheet scopes — the Shared scope's per-page `tooltip` override is gone. Mirrored in Factory (`provenance.ts`), except the tests and the `/design/language-axis` page.

- **`outdated`**: "Out of date — {from} changed after this translation was written" (dropped "Compare with the source; translate again or mark reviewed": no sheet scope has a per-cell translate-again or mark-reviewed).
- **`ai` / `aiStale` with a `from`** (a machine translation; the sheets pass "the source text"): "Translated by machine and not reviewed yet" / "Translated by machine from an older value — {from} has changed since" (were "Drafted by AI and not yet approved — review …" / "… Compare with it before approving": the AI drafts review approves AI drafts, not translations). **Without a `from`** (a PES.8 AI draft of the cell) both keep their sentences.
- `/design/language-axis`: the legend's `ai`, `aiStale` and `outdated` rows read the machine-translation words and name what an edit does instead of the old advice.

## Words: a channel refusal names the Shared product, not "the master sheet" — 2026-10-04

Shared Cell details (`docs/shared-cell-details/PLAN.md`). Web only (Factory has no `refusalWords.ts`).

- **`refusalWords`** `channel-not-writable`: "… is not writable on this channel — edit it on the Shared product." (was "on the master sheet"; the UI calls it the Shared product since PR #250).

## Channel cell marks: one mark for both sheet scopes, four channel members, a full accessible name, AAA mark inks — 2026-10-04

`docs/channel-cell-marks/PLAN.md` (approved 2026-10-04). The product sheet's channel scopes (eBay, Amazon, Shopify, Etsy) draw their cells with the same part and the same rule as the Shared scope: no mark on a cell that simply follows Shared, a small mark only where the value differs or the next action does. Mirrored in Factory (`provenance.ts`, `provenanceMark.tsx`, `MarkedValue.tsx`, `SlotListEditor.tsx`, `slotListColumn.ts`, `variationTheme.tsx`, `shapeColumn.ts`, `renderers/index.ts`, `grid.css`, the mark tokens), except the catalog example and the tests.

- **`MarkedValue`** (`grid/renderers`, new): the one marked-cell layout — mark (nothing for `own`) · value text (the ellipsizing box) · `trail` (the select chevron) · `after` (cell action, save marks), the last two as siblings of the text. The Shared scope's `withMark` and the channel scopes' `CascadeCell` both draw it; channel cells no longer draw `SourceIndicator`.
- **Four `CellProvenance` members** (`@nexus/shared/cell-provenance`), each with its own glyph (ruling #16): `pending` Clock "Waits for Publish" (the same clock the Status and Action pills use), `attention` AlertCircle "Needs attention", `listingValue` Store "Listing value" (the listing still holds its own older text), `listingLevel` Layers "One value for the whole listing" (an eBay item specific on a variation row). `classifyProvenance` does not produce them — the Shared scope and the Variants tab keep their verdicts (a sweep pins main's verdict counts); the product sheet's channel verdict does.
- **`provenanceTooltip`**: a sentence for each new member. `pending` and `attention` return the server's sentence verbatim, like `refused`. User words say "the Shared product", never "the master" (`inheritedOverride`; `describeCellSource`'s fallback names the layer in words instead of "master tier"). One punctuation rule: no DS sentence ends with a full stop (the `refused` fallback, `outdated`, `aiStale` and the language pin sentence lost theirs); a server sentence stays verbatim. `listingValue` uses the typographic ’, as Cell details does. Labels: `mappedShared` "Derived per product, shared by every alias", `aiStale` "AI-drafted, out of date" (no second dash or a `·` inside a label, so "label — source" reads as one dash). New optional third argument `by` (`mapped`, `mappedShared`): the rule that derives the value when it has a name — "Derived by the reusable rule “Racing theme” from the Shared product"; absent = "a mapping rule", so every existing sentence is unchanged.
- **`provenanceClassRules`**: `nds-cell-is-awaiting-publish` (no tint — never the save tracker's `nds-cell-is-pending`), `nds-cell-is-attention` (the warning wash `outdated` wears), `nds-cell-is-listing-value` (the pinned wash), `nds-cell-is-listing-level` (no tint, like `mappedShared`).
- **`provenanceLabel`, `PROVENANCE_PRECEDENCE`, `strongestProvenance`** (new exports): the mark's words in one typed table, and the one order for picking a mark from several facts — refused › attention › pending › aiStale › ai › outdated › formula › listingLevel › listingValue › mappedShared › mapped › inheritedOverride › inherited › pinned › own.
- **`ProvenanceMark` — one SENTENCE for `title` AND `aria-label`** (both scopes): `tooltip` when a host gives one, else `provenanceTooltip(member, from)` for EVERY member, else the label (only when that sentence is empty). A screen reader used to hear only the word ("Inherited"), never the source or a formula's refusal reason; and the interim "label — from" read two ways — on the Shared scope the word after the dash named what the value follows ("Inherited — GALE-JACKET"), on a channel scope where the pin lives ("Pinned — Primary"). `from` now means one thing everywhere: the layer or source the value follows, came from or no longer follows ("Pinned on this row — it no longer follows GALE-JACKET" / "…the Shared product"; "Inherited from the Primary listing, which itself overrides the Shared product — …"). A refusal keeps the server's reason verbatim as its whole text. `aiStale` with a source (a machine translation of an older source text) says "Compare with it before approving" — approving it overwrites nothing; without one (an AI draft of this cell) it keeps "Approving this overwrites that change". Hosts whose `from` was a whole sentence pass `tooltip` instead (the family picture marks, the axes editor), and the `/design/language-axis` page names sources as the sheet does ("the Italian text", not "Italian · source").
- **Bullets (`slotListProvenance`, `SlotListValue`)**: the one bullets cell draws `MarkedValue` (not a hand copy; the cell-only `gap` rule `.nds-slotlist-cell` is gone, so its spacing is every other cell's) and now carries the provenance tint and the mark text on both scopes. A mixed list wears the strongest member instead of no mark, and `slotListMarkText` names the positions ("Bullet 2: Pinned · Bullets 4 and 5: Inherited"). A uniform list keeps that member's full words: `slotListColumnDef`'s new optional `markOf(row, key)` gives one position's `{ from, tooltip }`, and the cell reads the first filled position's (a refusal's server reason, a pending or attention sentence, the sentence that names what a pin no longer follows) — `slotListMark` (new export).
- **`variationThemeColumnDef`**: an optional `provenanceOf(row)` (the host's verdict for the theme's mark and tint) and `markOf(row)` → `{ from, tooltip }`, read only when that verdict names a cause (`refused`, `attention`, `pending`), so the icon and its words agree; every other member keeps the theme's server-stated tooltip. The Variants tab passes neither: unchanged.
- **The Shared scope no longer draws "Inherited" on a cell whose source is the row itself** (a parent row's field nobody filled: 61 marks on GALE-JACKET in Italian); a variation that follows an empty parent keeps the muted 🔗 (2026-09-26), named by its parent.
- **AAA mark inks**: every mark is ≥7:1 on every resting ground — the five row grounds, with and without its own cell wash, with and without the selected row's wash — in light and dark. `--nds-prov-inherited-fg` `#0f366f` / `#cae3fe` (was 3.68 / 5.33 worst), `--nds-prov-ai-fg` `#45198a` / `#d6ccfe` (4.36 / 5.96), dark `--nds-prov-formula-fg` `#6de2f4` (6.42); new `--nds-prov-warning-fg` `#522f0c` / `#f7d5aa` (outdated, aiStale, attention, refused — were `--nds-warning-strong` 3.18–3.79 and `--nds-warning-text` 6.32) and `--nds-prov-muted-fg` `#383f47` / `#d1d8e0` (mapped, mappedShared, listingLevel, the link mark over an empty parent — were `--nds-grid-muted-fg` 5.97 and `--nds-text-3` 5.34). Shared tokens other parts read did not move. Of the media-cell provenance borders only `inherited` and `ai` read these tokens; the pinned and via borders keep `--nds-primary` and the aiStale border `--nds-warning-strong`. Each ink's light value lives in a `--nds-prov-*-fg-light` twin that `.dark` never redefines, and the ink points at it: the light-pinned shell (`app/_shared/shared-shell.css`, `body:has(.h10-shell)`) pins every mark ink to its twin. It used to pin `--nds-purple-700` / `--nds-blue-700`, which dragged the product sheet (`.h10-shell nds-theme-responsive`) back to 4.36 / 3.68:1 in light mode; dark mode still takes the `.dark` values there.
- **`grid.css`**: a 4px minimum between the value's ellipsis and a select chevron (`.nds-cell-value-text:has(+ .nds-ag-chev)`); the Shared scope measured 0px. A cell with room to spare looks as before. The cell's hover action (`CellAction`, `[data-nds-cell-action]`) sits at the right edge with the same 4px minimum gap after the text (it sat flush after a short value mid-cell); after a chevron it keeps a fixed 4px, so the chevron stays right and the two never overlap.
- Catalog: `PresenceExample` shows the four new marks; `/design/language-axis` legend lists them, and its `outdated` cells and legend row draw `ProvenanceMark` (History) like the sheet instead of a `SourceIndicator` triangle. The `SourceIndicator` examples say "Follows Shared", not "Follows Master"; `/design/formula-lab` counts fifteen members.

## Simplify: Status is the one control for "is it on this market"; one set of selling words — 2026-10-04

Sheet publish parity, "SIMPLIFY BEFORE ONE-CLICK" items 1–2 (`docs/sheet-publish-parity/PLAN.md`). Mirrored in Factory except the catalog example and `sellingStatus.shared.vitest.test.ts`.

- **`publishAction.ts` / `PublishActionCell`**: the Action words are Partial update · Full update · Delete only — `create`, Deleted, Keep deleted, Lists again and their constants are gone (`DELETED_WORD`, `KEEP_DELETED_*`, `RELIST_*`, `SEND_MODE_DELETED_GROUP`, `DELETED_HINT`, `CREATE_LEFT_OUT_HINT`, `PublishActionDeleted`). A row not on the channel (new, or deleted by Nexus: `PublishActionValue.newRow`) reads **Full update** — kind `new`, an info Pill without a glyph (a create is always sent whole: `NEW_ROW_SENT_WHOLE`), quiet when `leftOut` (`NEW_ROW_LEFT_OUT_HINT`, or `DELETED_ROW_LEFT_OUT_HINT` with `deleted`). `sendModeEditorOptions(…, newRow)`: Full update is the value it holds (`NEW_ROW_FULL_NOTE`), Partial update and Delete held with the caller's reasons, never "waiting". The dot glyph is gone from the Action cell.
- **`sellingStatus.ts`**: one set of selling words — `mixed` reads **Mixed** (was "Partly inactive"), `draft` reads **Not listed**. `NewListingCellFacts.deleted` (`{ on: '4 Oct' }`): a row Nexus deleted is a new row — "deleted 4 Oct" beside Not listed, `RELIST_MARK` "lists again" beside Active / Inactive, the delete's own words alone in the tooltip; `NEW_CHOICE_DELETED` in its editor.
- **`SelectPanelEditor`**: closing without a pick never writes — an untouched or unchanged edit ends as a cancel (`useGridCellEditor` `isCancelAfterEnd`), so a click elsewhere no longer hands AG the value the editor opened on (a column whose cell value is an object, such as the sheet's Status and Action, saw it as a change and wrote it).
- **`projection.ts`**: `partly-inactive` reads **Mixed** (key kept); new state `not-listed` ("Not listed", neutral from `unlisted`, hollow dot) is the Matrix's word for a draft or a listing Nexus deleted. Every tone is still read from `readinessMeta`.
- **`matrixCells.ts`**: the Listing cell shows Not listed for selling `draft` / `not_listed` and for a wire `draft`; the Matrix never says "Draft". The chip rule is documented as the "Inactive" chip (id kept).
- **`presence.ts`**: channel facts read **Active** / **Inactive** (were "Selling" / "Not selling").
- Catalog (`SellingStatusExample`, web): Mixed, Not listed (a draft), Not listed (deleted on Amazon · IT), and Full update on a row not on the channel (sent whole; left out and deleted).

## New listings: the Status and Action of a row not on the channel yet — 2026-10-04

Sheet publish parity, new listings (`docs/sheet-publish-parity/PLAN.md`, "NEW LISTINGS", Owner picks ND1–ND4). Mirrored in Factory except the catalog example and `sellingStatus.shared.vitest.test.ts`.

- **`sellingStatus.ts`**: `StatusTarget` gains `not_listed` — `STATUS_TARGET_WORD` "Not listed", `STATUS_TARGET_TONE` neutral, `STATUS_TARGET_SELLING_STATE` `not_listed`. `SellingStatusValue.create` (`NewListingCellFacts`: target, source own / main / default, sentence, note): a row not on the channel yet is a NEW row — kind `new`, never locked by its state; the pill is the effective choice (Active info, Inactive warning, Not listed neutral) with a CLOCK when chosen on the row and no glyph otherwise (`SellingPillMeta.glyph` `none`), a small muted mark beside it ("new", "new · as main"; none on Not listed); the tooltip and the one sentence say what Publish does and where the choice comes from. `newListingEditorOptions`: Active · Inactive · Not listed, each with its sentence, warning and "checked when sending" line; a refused one HELD with its reason; the current choice says "Waiting for Publish, set by …" / "Now: it follows the main product's choice." / "Now: the default for a new listing here.". `sentence()` treats ".)" as a sentence end.
- **`publishAction.ts`**: `SendMode` gains `create` — `SEND_MODE_WORD` "Create", `SEND_MODE_HINT.create` (= the shared `CREATE_SENTENCE`), tone info, group Send. A new row's Action is kind `create`: an info Pill without a glyph (what Publish does, not a waiting value), editable (its editor lists Partial / Full / Delete held); `PublishActionValue.leftOut` draws it quiet with `CREATE_LEFT_OUT_HINT`. Never "waiting" in the editor.
- **`SellingStatePill` / `PublishActionView`**: draw a `none` glyph as a plain Pill.
- **`listingStatus.ts`**: `NOT_LISTED` ("Not listed", neutral) — the Status read's stand-in for a family member with no listing record (never stored); the writer-vocabulary test found it in the API source.
- Catalog (`SellingStatusExample`, web): new-row Status samples (default, chosen, follows the main, Not listed) and Create / Create left out.

## Status and Action cells, held options with notes, ConfirmPhraseField, a wrapping selection bar on phones — 2026-10-04

Sheet publish parity, build shape v2 (`docs/sheet-publish-parity/PLAN.md`, phase P5). Mirrored in Factory except the catalog example (Factory has no NexusGrid) and `sellingStatus.shared.vitest.test.ts`.

- **`SellingStatusCell` / `SellingStatusView` / `SellingStatePill` + `sellingStatus.ts`** (`grid/renderers/`): the Status column. The live selling state as a dotted Pill — Active success; Inactive and Partly inactive warning; Ended, Draft, Not listed, Unknown neutral. A change waiting for Publish is the target as a Pill with a CLOCK glyph (Active info, Inactive warning, Ended danger) with the live state beside it in small muted text ("now Active"); who and when go in the tooltip line and the one screen-reader sentence ("Status: Active. Inactive is waiting for Publish, set by Awais today 10:42."). Draft and Not listed (or a caller's `lockedReason`) are read-only with a lock glyph and the reason; a target the listing already reached says "No longer applies". `statusEditorOptions` turns the shared `statusOptionsFor` output into editor options (refused targets held with their reason). `rowCarriesInactiveMark` + `SELLING_ROW_MARK_CLASS` (`nds-row-inactive`): the ROW-START MARK, a 3 px `--nds-warning-strong` bar at the row's start edge for a live Inactive or Partly inactive row — never a whole-row tint (Owner).
- **`PublishActionCell` / `PublishActionView` + `publishAction.ts`**: the Action column. Partial update, the default, is QUIET (muted text at the cell's size, no pill); a waiting Full update is an info clock Pill, a waiting Delete a danger one; who and when in the tooltip and the sentence. `sendModeEditorOptions` groups Send (Partial, Full) · Remove (Delete), refused values held with their reason.
- Words are spelled in the DS (Factory has no runtime dependency on `@nexus/shared`; only types are imported) and held equal to `SELLING_STATE_LABEL`, `STATUS_TARGET_LABEL` and `SEND_MODE_LABEL` by a web-only test. Cells never claim `title`: the column composes `model.tooltip`.
- **`SelectPanelEditor`**: `options` is now `SelectPanelOption[]` (= `ListboxPanelOption`), so a refused value stays reachable with `aria-disabled` and its reason (`heldReason`). A plain `ListboxOption[]` is still valid; no caller changed.
- **`ListboxPanel` `note`**: one short line under an option's label ("Waiting for Publish, set by …", a warning, why a held option is refused), `--nds-text-2` at the hint size, italic on a held option. Read as the option's description (`aria-description`), not its name; a note equal to `heldReason` is read once. Options without a note render exactly as before.
- **`ConfirmPhraseField`** (`components/`): the typed confirmation, extracted from `ActionConfirm` (which now uses it; arming unchanged). Exact match only (`phraseMatches`: no trimming, no case folding); under the field a polite live line says where the typing stands — "Capital letters and spaces count." → "Keep typing." → "Does not match …" → "Matches." with a check glyph — and describes the input.
- **Selection bar at phone width** (`grid/theme/grid.css`): in a `GridCard` page card of 640 px or less the toolbar wraps and `.nds-grid-selbar` takes its own line and wraps its buttons. Measured on /products at 390 px (card 216 px, two rows ticked): before, the bar was 0 px wide and its seven buttons lay from x=264 to x=584, under Customise and past the card's clipped edge, none hit-testable, and Views, Export and the Live pill were clipped too; after, every control is on screen and hit-testable (two lines of selection buttons). At 1280 px the toolbar measures identically with and without the rule.
- Catalog: `SellingStatusExample` (`#selling-status-example`, web) — every Status state, the Action values, a live NexusGrid with the row-start mark and both editors (a refused option by keyboard), the editor panel as it opens on an Amazon FBA row, and ConfirmPhraseField arming a danger button.

## Matrix cells: a coordinate per row, and a "waits for Publish" tooltip line — 2026-10-02

Amazon sheet gaps (`docs/amazon-sheet-gaps/PLAN.md`), mirrored in Factory:

- **`matrixColumnDef` `coordinateOf?(row)`** (`grid/editors/matrixColumn.ts`): the coordinate a row's tooltip, classes and text read, when it differs per row — the product sheet draws Matrix cells where an EU row carries "Shared by IT DE …" and an alias row on the same column does not. Absent (the Matrix page) = the column's coordinate, so the Matrix looks and behaves exactly as before. Header, editors and renderer params stay column-level.
- **`PriceCell.waiting` / `SaleCell.waiting`** (`grid/matrix/contract.ts`, equal to the shared wire contract) and **`matrixWaitingLine`** (`grid/renderers/MatrixCellViews.tsx`): a product sheet offer change that goes to Amazon only on Publish adds ONE line to the cell's tooltip — "Product sheet change waits for Publish: €44.90" (a removed sale: "—"; back to the base price: the copy table's "Follows the base price"). The cell keeps drawing the live value. Words from the copy table (`MatrixCopy.waitingForPublish`).
- **`MatrixWriteCell.expectedListingId`**: the listing the caller saw on the coordinate; another listing there now answers `conflict`.
- **`SourceIndicator` kind `pending`** (`components/SourceIndicator.tsx`, Clock icon, full text colour — not a routine source): a value saved in Nexus that reaches the channel only on Publish. Before, a waiting Amazon price on a pinned listing drew the Pin of a live "Listing override". Catalog: "Value sources".
- `MatrixCopy.waitingForPublish` is now required: the engine default `MATRIX_CELL_COPY` carries it.
- **Matrix Mode / Fulfilment chevrons open the list** (`renderers/MatrixCellViews.tsx`, mirrored): one click on a writable cell's chevron starts editing (`openCellEditor`), on the Matrix tab and the product sheet alike — before, it only selected the cell (the 2026-09-29 rule).
- **`matrixCoerceValue`** (`renderers/matrixCells.ts`, mirrored): a pasted or typed word is its code — "Pinned" → `PINNED`, "follow" → `FOLLOW`, "fbm" → `FBM`. Copying a Mode cell gives the word it shows, so pasting it now writes.
- **`EDITOR_MODE_BY_KIND.stockControl = 'inline'`** (`editors/openGesture.ts`, mirrored): the product sheet's Mode / Qty / Buffer columns; Qty and Buffer edit inline, Mode opens its list as a popup (per-cell modes: `MATRIX-CONTRACT-TABLE`).

## Publish status: "Waiting its turn" and "Cancelled" — 2026-10-02

Sheet publish parity T1 (`docs/sheet-publish-parity/PLAN.md`). The publication table (`grid/renderers/publishStatus.ts`, mirrored in Factory) gains two batch words, so a publish batch's rows never name a status outside the one table:

- **`QUEUED` → "Waiting its turn"** (neutral, not final): a destination of a publish batch that has not had its turn yet. Nothing has left Nexus.
- **`CANCELLED` → "Cancelled"** (neutral, final): the person cancelled the batch before this destination's turn. Nothing was sent to it.

Both are neutral because nothing happened on a channel. The Publish window's batch rows (`_publication/dialog/destinations.ts` `batchChildMeta`) now read these words from the table instead of naming them locally.

## Drawer questions get a card; a DataGrid column can start hidden — 2026-10-02

Sheet publish parity, history follow-ups.

- **`DrawerOverlayCard`** (`components/`, mirrored in Factory): the surface for a question in `Drawer`'s `overlay` slot (the slot is only a scrim). `dialog` or `alertdialog`, named by its heading (`labelledBy`) or `label`; while up it owns the keyboard in the capture phase — Esc cancels the card only (swallowed while busy, so it never closes the drawer behind a pending question), Tab and Shift+Tab cycle inside, also when focus starts outside the card. Styles `.nds-drawer-ovcard`: surface, subtle border, `--nds-radius-xl`, `--nds-shadow-modal`, at most 460px wide. The publish history's "Mark as checked…" uses it (its local copy is gone).
- **`Column.defaultHidden`** (`grid/datagrid`, type shared with the retiring `components/DataGrid`, mirrored in Factory): in a `customizable` grid the column starts hidden, stays listed in Customise, is left out by Reset, and is not switched on in a saved layout that never knew it; a layout where the operator switched it on keeps it. The publish history list offers "Channel reference" this way.
- **`Drawer` docs**: the dock is described as it is built — fixed to the viewport's right edge under the top bar (`.nds-drawer-dock`, layout-v2 §5), covering what is under it; the old text said it sat in the normal flow and should be laid out in a flex row, which reserves nothing.

## Last publish: a family total on the main row, and "Go to field" moves keyboard focus — 2026-10-02

Sheet publish parity, step 3 design review (measured on :3660, light and dark, 1280 and 390 px).

- **`publishFamilyMeta` / `PublishStatusValue.family`** (`grid/renderers/publishStatus.ts`, mirrored in Factory): a family's main row shows "2 of 11 failed" ("All 11 failed" when none went through) in the publication's tone, instead of its own row result — a collapsed family no longer reads "Accepted" over sizes that failed. Spoken name: "2 of 11 products in this family failed". The card keeps the publication word, uses the count as its sentence and still shows "This row: …". Given only when more than one product was sent.
- **`landOnCell`** (`grid/landOnCell.ts`, web only — Factory has no grid): AG focuses only a drawn cell, and the scroll draws the target a frame or more later, so keyboard focus stayed on `<body>`. It now waits up to 10 frames for the cell, then focuses it — never taking focus the user moved elsewhere (only nothing, `<body>` or a grid cell counts as free). A cell never drawn keeps the grid cursor only. The progress card's "Go to field" benefits too.

## Sheet status marks: a danger mark never folds — 2026-10-02

`SheetStatuses` (grid/toolbars/SheetStatus.tsx, mirrored in Factory) now orders by severity: a `danger` mark never folds into "+N" — not under the three-mark cap and not on the host's compact tier (`useToolbarStatusCompaction`). Only the other tones fold, original order kept (`partitionSheetStatuses`). Measured on the studio sheet at 1280px (step 2 design review, sheet publish parity): the compact tier latched while "Amazon · IT is processing 21 products" was on the bar (18px over) and the "2 rejected on Amazon · IT" that replaced it sat in a neutral "+2" — visible to a screen reader only. Kept on the bar it costs ≈170px; at 1280 the bar still fits (scrollWidth 1212 = clientWidth, nothing clipped), and 1440, 1600 and 390 (wrapping) were measured the same. With no danger mark the behaviour is unchanged. The hidden `role="alert"` for folded danger marks is gone because none fold; each kept danger mark still carries its own `role="alert"`.

## Publish status: one vocabulary, a "Last publish" cell, a toolbar mark that filters, and a Timeline — 2026-10-02

Sheet publish parity, step 0 (`docs/sheet-publish-parity/PLAN.md`). Four additions, each in the catalog at `/design-system#publish-status-example`, mirrored in Factory:

- **`grid/renderers/publishStatus.ts`** — the ONE table of publish statuses: publication level (`PUBLISHING` Sending · `SUBMITTED` Waiting for channel · `ACCEPTED` Accepted · `VERIFIED` Verified · `PARTIAL` Partly failed · `FAILED` Failed · `NOT_SENT` Not sent · `UNVERIFIED` Result unknown) and per-SKU level (Accepted, Verified, Failed, Waiting, Not sent, Skipped, Result unknown). Only Verified uses the success tone (the DS success pill is blue, so Verified also carries a check glyph — see the design review below). `publishCellModel` / `publishCardModel` are the pure rules the cell and its card draw.
- **`PublishStatusCell`** (+ `PublishStatusView`, `PublishStatusCard`) — Pill with dot, status word and short time; the card opens like the progress card (hover, click, Enter, Space; Esc back to the cell) and lists the facts, what was sent, the channel message and each refused field with "Go to field". The cell is never painted red.
- **`SheetStatus.onSelect` / `actionLabel` / `selected`** — a toolbar mark can be a filter toggle (real button, `aria-pressed`). Unchanged without `onSelect`.
- **`Timeline`** (`components/`) — a read-only `<ol>` of steps with tone dots in the tone's text colour, `AsOf` times and "not yet" for a step that has not happened. Not a Stepper.

Styles: `styles/components.css` (`.nds-publish-*`, `.nds-timeline*`), tokens only; text in `--nds-text` / `--nds-text-strong` and the tone text tokens (7:1, light and dark).

Design review (same day, measured on :3660, light and dark, 1280 and 390 px): **`PublishStatusPill`** is now the only way to draw a publish status — Verified carries a check glyph instead of the dot, because the DS success and info pills are both blue and the shade alone did not tell Verified from Accepted; both shapes are centred on the text line (`.nds-publish-pill`, the glyph had lifted the pill 2 px). One time shape across cell, card and aria name (`publishFullTime`: "1 Oct, 22:19"; "1 Oct 2025" in another year) plus the relative words `AsOf` uses; the card's `When` no longer follows the browser locale ("Oct 01, 10:07 PM"). The card says `detailHint` ("The channel refused this publish.") instead of "Open the details to see why"; its head and foot are vertically centred (10/10, 8/8) and issue rows line up with their heading whether clickable or not; sent fields read as one wrapped line. A filter mark that is ON shows an inset ring without focus. A Timeline success dot uses the success pill's ink so a Verified step and a Verified pill are one colour.

## Product journey, step 4: one wording, a quiet page behind dialogs, the header fold in the DS — 2026-10-01

- **`readinessMeta('unlisted', 'row')`** and presence **`NONE`** read **"Not listed yet"** (was "No listing here"), with the hint "Nexus has no listing here yet, so nothing has been checked against the channel." The studio's sheet notice, media tabs and scope chip say the same fact as "Not listed on eBay · IT yet". Mirrored in Factory.
- **`Modal`** locks the page behind it: `.nds-modal-b` has `overscroll-behavior: contain`, and `html:has(> body > .nds-backdrop)` has `overscroll-behavior: none`, so a wheel past the end of a long dialog (the Import review) no longer moves the page. `styles/components.css`.
- **`DetailHeader`** owns its fold: **`DETAIL_HEADER_FOLD`** (`{ host: 'nds-detailhdr-fold', folded: 'is-folded' }`) — a page puts `host` on an element that holds a `dense` header but not the scrolling body and toggles `folded` there; the 48 → 32 strip, the dropped identity pills and the smaller title are `styles/patterns.css` rules (small-screen height at the DS `sm` breakpoint, 760px). It replaces the studio's local restyle of the header. `DetailHeader.tsx` and the barrel mirrored in Factory (patterns.css is not shared).
- **`FormulaCellEditor`** / **`FormulaComposer`**: a retry button says **"Try again"** (was "Retry" / "Retry preview"). Mirrored in Factory.

## Field shows what is wrong with a value — 2026-10-01

**`Field`** takes **`error`**: a sentence under the control in `--nds-danger-text` (7.36:1, the required marker's colour), read with the control through `aria-describedby` (before the hint). While it is set the control gets `aria-invalid` (unless it states its own) and an `Input` inside gets a `--nds-danger` border (`.nds-field-error`, `.nds-field-w.invalid`, `styles/components.css`). Unset, the field renders exactly as before. First user: the Products page's "New product" dialog. Catalog: the SKU example under Input. Mirrored in Factory (`Field.tsx`, `components.css`).

## The accent identity chip reads in light mode again — 2026-10-01

Older pages' dark-mode audit (`fix/dark-mode-older-pages`). **`.nds-cell-chip-accent`** (the "P" parent pill in the product sheet's identity band, `grid/theme/grid.css`) filled with `--nds-rail-text`. Since the rail joined the dark chrome (TB, 2026-08-31) that token is the chrome's LIGHT ink in light mode, so the white "P" sat on #aab6c2 at 2.06:1. It now fills with **`--nds-text-2`**: white on #3a4452 is 9.9:1 light, and the dark-mode inverse ink on #c3ccd6 is 9.8:1. Mirrored in Factory.

In **`grid/workspace/workspace.css`** the group-row count (`.gc`) and the market tag (`.mk`) read **`--nds-wsgrid-text-secondary`** instead of `--nds-wsgrid-text-muted` (grey-500, 2.74:1 on the group row's grey-100): 5.22:1. No token value changes. Web only (no Factory copy).

Also, outside the DS: Tailwind gains one semantic text colour, **`text-placeholder`** (`--nds-placeholder`, 5.9:1 light and dark), for placeholder-style hints that are not a real `<input>` placeholder (the legacy flat-file grid's empty-cell "e.g. …"); and the shared light pin in `app/_shared/shared-shell.css` now also covers the ads console (`.az-root`) and the fleet (`.fleet-surface`, `.fleet-portal`), so DS components inside those light-pinned surfaces stop drawing their dark values.

## Field placeholders get their own token, at 4.5:1 — 2026-10-01

Dark-mode token clash (`fix/dark-mode-token-clash`), lead browser audit. DS placeholders used **`--nds-text-disabled`**: 2.04:1 on a white field, 2.78:1 on the dark one. New **`--nds-placeholder`**: `var(--nds-grey-600)` light (#5b6573, 5.91 on `--nds-surface`, worst 5.22 on sunken) and #97a3b1 dark (5.94, worst 5.51). Read by `.nds-field > input`, `.nds-textarea`, `.nds-combo-in`, `.nds-combo-search input` and `.nds-range-in input` placeholders. Pinned light on `body:has(.h10-shell)` and the fleet surface. `scripts/check-nds-contrast.mjs` measures it on every surface (group `placeholder`, AA bar). Mirrored in Factory: `tokens/css-vars.ts` (+ `npm run tokens:gen:factory`), `styles/primitives.css`, `styles/components.css`, `styles/patterns.css`.

## Tailwind's semantic colours read the design-system tokens — 2026-10-01

Dark-mode token clash (`fix/dark-mode-token-clash`). In `apps/web/tailwind.config.ts`, `text-{primary,secondary,tertiary,disabled,link}`, `bg-{canvas,card,sunken}`, `border-{subtle,default,strong}` and `surface.{background,card,border,border-strong}` now read **`--nds-text`**, **`--nds-text-2`**, **`--nds-text-3`**, **`--nds-text-disabled`**, **`--nds-text-link`**, **`--nds-bg`**, **`--nds-surface`**, **`--nds-surface-sunken`**, **`--nds-border-subtle`**, **`--nds-border`**, **`--nds-border-strong`** through `color-mix` (`ds()`), so `/NN`, `*-opacity-*` and variants keep working. They read `rgb(var(--text-primary) / 1)` over globals.css channels, and `tokens.css` redefines those eleven names at `:root` as whole colours: on almost every route the value was invalid (inherited black text on the dark page, transparent cards, borders in the text colour). globals.css no longer defines the eleven; `body` reads `--nds-bg` / `--nds-text`. Light mode changes too: borders are the DS's light-grey lines and muted text its greys. Held by `src/app/tailwind-token-form.vitest.test.ts` and `scripts/check-alias-form.mjs` (`--self-test` is a static gate). `scripts/check-contrast.mjs` (the old globals palette) is retired; `check-nds-contrast.mjs` measures these tokens, and now also the Tailwind status pairs it held (`text-X-strong` on `bg-X-soft`, globals.css channels, light and dark, at AA). The ads console's `reporting.css`, `trust.css`, `launch-receipt.css` and four `rules-automation.css` rules read `--nds-*` instead of the aliases, so their dialogs (which portal to `<body>`, outside `.h10-shell`) get real colours. Not in Factory (no Tailwind).

## Closed editors leave no pending attachment work — 2026-09-30

The pinned AG React patch checks that its cell is alive and still owns the same editor before a delayed attachment runs. Closing an editor, removing its row, or destroying the grid cannot attach a stale tooltip or cancel a replacement editor. Both published module formats have direct regression tests. Mirrored in Factory.

## Fast typing keeps the whole value — 2026-09-30

**`FormulaCellEditor`** finishes opening a typed edit inside the first native key event, so later keys reach the input. Shortcuts, composition, locked cells, and editor-owned keys keep their existing handling. The pinned AG React patch creates the popup in layout, retains the same wrapper through StrictMode replay, and keeps its original cleanup lifetime. Mirrored in Factory.

## Saved views can share one initial read — 2026-09-30

## 2026-09-30 — Cancel pending save retries on discard or exit

SheetWriter exposes a retry-only signal tied to its lifetime. Discard and exit cancel pending retry waits. Re-arming starts a fresh lifetime without reviving old retries or canceling an in-flight save.

## 2026-09-30 — Preserve unsafe whole-number input

Numeric cells and lists keep unsafe whole-number text intact so the API can refuse it by name without storing a rounded value. Safe values and text IDs keep their existing types.

**`useGridViews`** and **`useGridState`** accept an optional keyed initial reader. A sheet can load its named views and working layouts in one bounded request. Explicit refresh stays a fresh read. Scope and request guards reject old replies. **`parseWorkingLayout`** applies the same checks to either transport. These files exist only in the web app; there is no Factory counterpart.

## Sheet save progress stays in the status strip — 2026-09-30

**`GridSheetStatus`** can read an optional live status source. Save progress updates the existing strip without a host render. Plain props and rendered markup stay the same. This host exists only in the web app; there is no Factory counterpart.

## Save replies reconcile replacement rows — 2026-09-30

**`SheetWriter`** reconciles the captured request row's confirmed metadata onto the current row before the next edit, through the existing optional `mergeRow` hook. This covers single-row and batch saves. Current cell values stay with the current row. Mirrored in Factory.

## Numeric list editors keep the declared value type — 2026-09-30

**`ListPanelEditor`** uses the column parser for chips and pending text, as paste and whole-column edits do. Number lists send JSON numbers. Text IDs, invalid number text, and formula drafts keep their meaning. Mirrored in Factory.

## Replacement rows keep confirmed write versions — 2026-09-30

**`SheetWriter`** accepts an optional `mergeRow(previous, incoming, knownVersion)` function on row seeds and edits. Product sheets use it to retain confirmed content and listing versions without replacing edited values. Ownership rules stay in the sheet. Mirrored in Factory.

## Batch replies keep newer version numbers — 2026-09-30

**`SheetWriter`** keeps the highest confirmed row version when a save finishes. An older reply cannot undo a newer version learned from another alias, so the next edit uses the right number. Uses the existing seed rule. Mirrored in Factory.

## Clear is reachable with the arrow keys — 2026-09-30

**`ListboxPanel`** lets ArrowUp reach Clear from the first option. Enter and Tab report an empty value before a grid ends the edit. Focusing Clear also updates the keyboard choice. A missing stored value still stays unchanged until the operator chooses. Mirrored in Factory.

## A short list takes the keyboard before it is painted — 2026-09-30

Product sheet P2 (`fix/product-sheet-editing`). **`ListboxPanel`** without a search field focuses its container in a layout effect (it was a passive effect, after the paint): an Enter-then-↓ on a busy page reached the grid cell under the list, and Tab then committed nothing (the product sheet's list suite failed 2–3 times in 8 runs). The search field's `autoFocus` already took focus in the commit. Mirrored in Factory: `ListboxPanel.tsx`.

## A source mark in a grid without hints mounts no tooltip — 2026-09-30

Product sheet P2 (`fix/product-sheet-editing`, speed: a horizontal scroll of a 209-column channel sheet rendered 254 components per frame). **`SourceIndicator`** no longer mounts its **`Tooltip`** inside a host that turned hints off (`TooltipPortalProvider disabled`, the channel grid): the Tooltip rendered only its trigger there, so the markup is unchanged and one component per cell is gone. **`useTooltipsDisabled()`** (primitives `Tooltip.tsx`) tells a component it sits in such a host. Mirrored in Factory: `SourceIndicator.tsx`, `primitives/Tooltip.tsx`.

## A save that answers with a warning says so on its cell — 2026-09-30

Product sheet P1 review (3): a save the server accepts with a warning (eBay's 55-character subtitle, a list value the channel may not take) showed as a plain green save and the sentence was lost. **`CellSaveEntry`** carries **`warning`**; **`CellSaveTracker.setSavedWithWarning`** keeps a saved-with-warning cell (it does not fade, **`warnedCount`** counts them); **`saveNote(entry)`** gives the cell's note: the refusal's reason, or "Saved with a warning: <the server's sentence>". **`SheetWriter`**: a result cell may carry **`warning`** (`{ ok: true, warning }`), and settle marks it. **`roundTripClassRules`**: **`nds-cell-is-saved-warned`** (the warning corner and a 1 px `--nds-warning` ring, `grid.css`). **`GridSheetStatus`** takes **`warned`**: "Saved HH:MM with N warnings". Mirrored in Factory: `roundTrip.ts`, `sheetWriter.ts`, `editors/index.ts`, `theme/grid.css` (Factory has no `GridSheet`).

## Long text is never cut at 200 characters — 2026-09-30

Product sheet P1. **`longTextEditor`** always passes a browser limit far above any channel cap (**`NO_TEXT_LIMIT`**, **`textLimitFor(cap)`**): AG's `agLargeTextCellEditor` sets `maxLength || 200`, so a long-text cell with no limit stopped typing at 200 characters and a capped one at its cap. A channel's cap is a warning (the counter and the cell's tint), never a browser stop. Mirrored in Factory.

## refusalWords: a variation axis says so — 2026-09-30

Product sheet P1 (`fix/product-sheet-editing`, report 2 I-11: the family row was locked on every per-variant column with the claim "this is a variation axis"). **`refusalWords`**' `per-variant-on-parent` takes **`axis`**: a real axis reads "… is a variation axis — each variation has its own value, so the parent has none. Open a variation row to edit it."; any other per-variant column keeps "… is set per variation — open a variation row to edit it, not the parent." (Not in Factory.)

## SourceIndicator `quiet` — 2026-09-30

Product sheet P1 (`fix/product-sheet-editing`: the source of every cell is visible on every channel; eBay, Amazon and Shopify hid it). **`SourceIndicator`** takes **`quiet`**: a routine source (a value that follows somewhere else) is drawn in `--nds-text-muted`, full colour on hover and keyboard focus (`.nds-source-indicator--quiet`, `components.css`). The icon, its name and its action stay; nothing is hidden. Catalog: the value-source row shows it. Mirrored in Factory: `SourceIndicator.tsx`, `styles/components.css`.

## Card: no blank band under a head with an empty body — 2026-09-30

Team & Access (`fix/team-access-phone-width`). A headed **`Card`** with nothing in its body (a list row: title, sub-line, `headerAction`) now ends at its head: `.nds-card-body:empty` is not drawn and the head drops its bottom border. The empty body kept its 16 px padding, so every such card showed a blank band (Team & Access members, invitations and roles; the studio's Readiness loading card). A body with content is unchanged. Specimen: "Card with a long sub-line" has a body; the new "Card without a body" under Components on `/design-system` has none. Mirrored between Web and Factory (styles).

## Card: a long word in the head breaks; at phone width the action moves under the text — 2026-09-30

Team & Access at 390 px (`fix/team-access-phone-width`). **`Card`**'s title and description (`.nds-card-head .t`, `.d`) break a long unbreakable word (an email, a URL, a SKU) at the card's edge instead of running past it; `overflow-wrap: break-word` keeps each card's min-content width, so no layout that fits today moves. Under 600 px a **stacked** head (a card with a `description`) wraps its `headerAction` onto its own line when the title and sub-line cannot keep 12rem beside it. Specimen: "Card with a long sub-line" under Components on `/design-system`. Mirrored between Web and Factory (styles).

## Lists in the grid: Enter and Tab choose, one click opens, the first typed key counts — 2026-09-30

Product sheet P0 (`fix/product-sheet-editing`; measured in production 2026-09-29: Enter and Tab closed every list with its old value). **`ListboxPanel`** gains **`onKeyChoice`** (Enter/Tab report the highlighted option in the CAPTURE phase, before AG's popup listener ends the edit; the owner then lets the grid commit and move, and the panel does not also commit Enter), **`initialQuery`** (the search starts with AG's `eventKey`, so the key that opened the cell by typing is not lost), and **`allowCustom`** (the typed text is offered LAST as `Use "…"`, the only row when nothing matches). A stored value the list does not hold now highlights NOTHING until the operator moves or types, so Enter keeps it instead of committing row 1. A searching panel keeps its keyboard highlight in view; its search field is sticky (`components.css`). **`AsyncListboxPanel`**: the same rule (no highlight on a stored value the loaded page lacks; Enter keeps it), **`onKeyChoice`** for Tab, **`currentLabel`** ("Current: …"). **`OptionList`**: **`initialQuery`**. Grid: **`SelectPanelEditor`** reports on Enter/Tab, shows a stored off-list value first ("current"), takes **`allowCustom`** and the typed key; **`SelectChevron`** takes **`onOpen`** (one click opens the list; `.nds-ag-chev.is-action`) with **`openCellEditor`**; **`SELECT_CLEAR_LABEL`**; **`ListPanelEditor`** walks its boxes with ↑/↓ and shows stored off-list values; **`MeasureEditor`** keeps a typed digit and Tabs from the number to the units. New helpers in `selectPanelModel.ts`: **`withStoredValue`**, **`typedStart`**. Mirrored in Factory: the same files, and the sticky search rule in its `components.css`.

## Sheet writer batch mode: one operation, one save — 2026-09-29

Sheet bulk autosave (`fix/sheet-bulk-autosave`). **`SheetWriter`** gains an opt-in batch mode: **`commitBatch`** sends every queued row of one operation (a fill, a paste, an undo) as ONE call and keeps one call in flight for the whole sheet (edits made meanwhile go next, with the versions the first call returned); **`readBackBatch`** resolves every unknown row with ONE read; **`beginOperation` / `endOperation`** fence an operation (a fence holds an edit at most `FENCE_MAX_MS`, counted from the first held edit); **`failedCount` / `retryFailed()`** resend exactly the refused cells. Without `commitBatch` a writer is unchanged (one call per row). `pending` now counts cells in flight, not rows. **`GridSheetStatus`** says "Saving N cells…" while a multi-cell save is on the wire. `grid.css`: a note slot's action keeps its size, and **`.nds-grid-sheet-noteslot.is-urgent`** (a refusal with its Retry) never shrinks, so the footer stays readable at phone width.

## MediaBoard: a row's mark wraps — 2026-09-29

Media page, Amazon photos per market. A row's `source` (its mark and its button: "Own for all Amazon markets", "Reset all
markets to shared", "Own for ② Outlet (Inventory)") now wraps inside the row head instead of running over the photos:
`.nds-media-board-source` keeps to the head's width, and a Tag or Button directly inside it may break its words.

## Photo grid: MediaBoard `slots` — 2026-09-29

Media page redesign (Owner: "one photo grid: rows = sets, columns = slots (MAIN, PT01…)"). **`MediaBoard`** takes an opt-in **`slots`** (the column names) and **`onAddRequest`**: the rows line up under ONE header of slot names, each position is a fixed slot, and a row shows its empty slots up to its **`capacity`** (row prop; default its slot count) as places to drop on — the first one is a button, "Add photos to <row>, <slot>", that calls `onAddRequest`. No ★ badge in this mode (the MAIN column says it); a row may name its own slots (**`slots`** row prop, e.g. PS01…PS06), which then show on its tiles. The board scrolls sideways as one, the set names sticky on the left; it stays a two-column grid on a phone (96 px names). Tiles 76 px. Keyboard, drag, Alt-copy and the ⋯ menu unchanged; screen readers hear the slot name ("Common 1, MAIN in Common"). Off by default, so the sheet's Product media pop-up is unchanged. Styles: `.nds-media-board.slots`, `.nds-media-board-columns*`, `.nds-media-board-slot`, `.nds-media-board-add`. Catalog: `MediaGalleryExample` ("MediaBoard slots"). Mirrored in Factory: `MediaBoard.tsx`, `catalog/MediaGalleryExample.tsx`, `styles/components.css`.

## Live photo drag: MediaBoard `liveDrag`, `useSortableDrag` layout `grid` — 2026-09-28

Sheet pop-up rebuild, Lane C (the Product media cell; Owner: "The UI of the drag-and-drop has to be better"). **`lib/sortable.ts`** gains **`gridDropIndex`** (the slot nearest the dragged tile's centre; its own slot wins while its centre is inside it) and **`gridShift`** (each tile between slides into its neighbour's slot, across line breaks). **`useSortableDrag`** takes **`layout: 'grid'`** (list and wrap unchanged). **`MediaBoard`** takes an opt-in **`liveDrag`**: a ONE-row board drags live — the tile lifts and follows the pointer, the others slide, Esc cancels, touch works; keyboard (Space, arrows, M, Delete) and the ⋯ menu unchanged. Off by default, so the Media page (several rows, drag between rows) is unchanged.

## Variation theme pop-up on Shopify: the channel layout with free option names — 2026-09-28

Sheet pop-up rebuild P3 A4 (`docs/sheet-popup-editor/QUALITY-PLAN-2026-09-28.md` §4.11). **`AxesPanel`**'s channel layout now opens on Shopify too (`usesChannelAxesLayout`): every option — Shared or the operator's own — has a free name box (≤ the server's limit, 255), says where it comes from and shows its values; "+ Add" offers the Shared options not sent yet and "Your own name" (with A3's "New attribute"); a name that is empty or used by another option is said under its row (new `freeNameRefusal`). A product already on Shopify holds every name box, × and the order with the server's sentence. The Shopify cell no longer has include checkboxes (the Amazon cell keeps them). Two `grid.css` lines (`.nds-axes-chead > .nds-field` and its input shrink, so ↑ / ↓ stay visible in a narrow pop-up). A cell-host panel shown outside AG's popup layer no longer takes the page's focus on load (both focus rules now need AG's popup as an ancestor; the sheet is unchanged). Catalog: **`ShopifyOptionsExample`** (made-up data; the local copy cannot open the Shopify scope).

## Variation theme pop-up on a channel: "New attribute" from "Your own name" — 2026-09-28

Sheet pop-up rebuild P3 A3 (`docs/sheet-popup-editor/QUALITY-PLAN-2026-09-28.md` §4.10). **`NewOwnAttribute`** in the channel layout's "Your own name": when no attribute fits, the typed name becomes a per-variant attribute in the product's family. The first press only says what happens (the family, how many products get the empty column, and that Esc does not remove it — it is written at once, outside the draft); **Create** writes; the new attribute is chosen in "Values from" with focus on **Add**. An existing attribute of that name is offered (**Use it**); a held button keeps its reason on screen (no family, no permission, a name the channel refuses). The host makes the call (`AxesPanelEditorParams.createOwnAxisAttribute`); `OwnAxisSourcesLoader` now answers `{ sources, newAttribute }`. New helpers in `channelAxes.ts`: `newAttributeHeld`, `withOwnAxisSource`, `newAttributeDoneLine`; one `grid.css` block (`.nds-axes-newattr`).

## Variation theme pop-up on a channel (eBay, Etsy): axes from Shared, from the channel's list, or under your own name — 2026-09-28

Sheet pop-up rebuild P3 A2 (`docs/sheet-popup-editor/QUALITY-PLAN-2026-09-28.md` §4.4). **`AxesPanel`** (cell host, an eBay or Etsy coordinate; Amazon keeps its theme list, Shopify waits for P3b) opens a channel layout in the `media` box: each row shows the channel's name, where the axis comes from ("from Shared: Color" / "only on eBay" / "your name · values from Fit"), its values as chips, how many variants are empty and where to fill them, and the server's refusal when the axis is unbound. **"+ Add"** opens three groups — Shared axes not delivered here, the channel's own variation aspects with their fill counts, and a typed name with "Values from" a Shared per-variant attribute (read by the host: `AxesPanelEditorParams.loadOwnAxisSources`) — checked before anything is saved in the save's own words; a live listing holds every set change with the server's sentence; "Reset to Shared" waits for ⏎ with a status line. Rows lift and slide while dragged. New **`channelAxes.ts`** (pure rules and copy). Keyboard: Tab moves between the pop-up's controls and leaves at its edges (`suppressAxesPanelKeys`, the column's `suppressKeyboardEvent`); focus returns to the pop-up after a control removes itself, so Enter and Esc keep working. **`MediaChipField`**: a static chip row (nothing to remove or move) is not a Tab stop per chip.

## Variation theme pop-up, shared product: values with photos, variants, refused removal — 2026-09-28

Sheet pop-up rebuild P2 (`docs/sheet-popup-editor/PLAN-2026-09-27.md` §4.2). **`AxesPanel`** (master host, when the grid host is given a family loader): each axis row shows its **values as chips** — the photo axis's values with their photo (the plan's photo, else the first variant's), other axes plain (Owner: "We do not need to have images for the size chips") — dragged into the family's order (`VariationThemeCell.valueOrder`, a draft field); a **variant list** with photos, values and SKU (search past 8); removing an axis whose values are still on variants is **refused with the count** (the VT master rule; the chip used to remove it silently). The rows lift and slide while dragged (`OrderedList liveDrag`). New **`variationFamily.ts`** (`VariationFamilyView`, `familyAxisFor`, `axisRemovalRefusal`, `valueOrderAfterDrag`, `orderValues`, `filterVariants`). **`MediaChipField`** gains `searchable` and `removable` (an ordering-only chip row). **`useSortableDrag`**: the innermost sortable owns a press (chips inside a row). Editor kind `media` asks 480 px tall. Channel scopes and the dock are unchanged.

## Shopify pop-up pieces: reference chips with pictures, pick-list row actions, the panel key line — 2026-09-28

Sheet pop-up rebuild P1 (`docs/sheet-popup-editor/PLAN-2026-09-27.md` §4.3). **`MetafieldValue`** draws a reference as Shopify's cells do: a chip per reference with its picture or swatch in front (`MediaMark`) — a product's photo, an icon entry's icon, a colour entry's swatch — and files still as a picture strip; **`metafieldDisplay`** takes `swatches` and gives each reference `swatch`. **`MediaPickList`** gains `rowActions` (e.g. "Edit entry" on a picked entry; a click inside never ticks the row). Grid: **`EDITOR_KEY_HINT_PANEL`** ("Enter saves · Click outside saves · Esc cancels") for pop-ups made of several controls, and `editorBox`, `roomToRightOf`, `EDITOR_CAPS` exported so a pop-up hosted outside AG's layer sizes itself by the same rule. `MediaChipField`'s search line no longer draws a second focus ring inside the field's own.

## Media pickers: MediaMark, MediaPickList, MediaChipField, MediaOrderedList, ResourcePickerDialog — 2026-09-28

Sheet pop-up rebuild P0 (`docs/sheet-popup-editor/PLAN-2026-09-27.md` §4.1): pickers whose choices carry a picture or a colour swatch, modelled on Shopify's bulk-editor pop-ups (measured 2026-09-27). One shape, **`MediaChoice`** (`lib/media-choice.ts`: value, label, detail, image, swatch, group, disabled, heldReason), and one mark, **`MediaMark`** (picture → swatch → nothing; no empty picture slots; a failed picture shows "unavailable"). **`MediaPickList`** — search (local or remote), grouped rows `tick · picture · name`, single or multi, held rows with their reason, Load more, "Add new entry"; it does not position or portal itself (safe inside an AG pop-up), owns ↑ ↓ Home End PageUp PageDown Space Enter and exposes `handleKey` so a caller's own field can drive it. **`MediaChipField`** — the chosen values as picture chips with ×, drag and Alt+←/→ order, Backspace removal, "Clear". **`MediaOrderedList`** — `OrderedList` rows with picture, name, second line and ×, "Clear all", header actions. **`ResourcePickerDialog`** — search + pick many, "N selected", Cancel / Done; Done keeps hand-made order (`mergeSelection`); carries `ag-custom-component-popup`. A value no choice carries is shown marked, never dropped (`resolveChosen`). Grid: new editor size kind **`media`** (480 × 520). Catalog: `MediaPickersExample` (made-up data only).

**Live drag (same day, Owner: "the ui and ux of drag and drop has to be improved"):** new hook **`useSortableDrag`** (geometry in `lib/sortable.ts`) and an opt-in **`OrderedList liveDrag`** prop — the whole row is the handle, it LIFTS and follows the pointer, the other rows SLIDE to open the gap, Esc cancels, the list auto-scrolls near its edges, touch and pen work; the grip keeps ↑ ↓ with a spoken position. `MediaChipField` uses the `wrap` layout: the chip follows the pointer and the target chip shows an insertion bar. Off by default: every current `OrderedList` consumer is unchanged until it opts in.

## AliasMark — ★ the main listing, ①②③ its aliases — 2026-09-28

**`AliasMark`** (new primitive, `primitives/AliasMark.tsx`) with **`aliasMarkGlyph(position)`** and **`aliasMarkName(position)`**: the mark that tells a product's listings on one account and market apart — ★ for the main listing (position 0), ①②③… for its aliases, `(21)` after ⑳. It reads "Main listing" / "Listing alias 1" to a screen reader. Show it only when that account and market hold more than one listing. Moved out of the Information sheet's channel band (`sheet/channel/AliasBandCell.tsx`, `provenance.ts`, the `.nds-alias-mark` rule in `channel-sheet.css`) so the Media page shows the same mark (images W2, `docs/images-studio-rebuild/NEXT-PLAN-2026-09-28.md`). Style: `.nds-alias-mark` in `styles/primitives.css`. Catalog: the primitives section. Mirrored in Factory: `primitives/AliasMark.tsx`, `primitives/index.ts`, `styles/primitives.css`.

## Catalog: no text inside synthetic images — 2026-09-27

`catalog/MediaGalleryExample.tsx` — the synthetic example photos no longer draw a label: an SVG shown as an image cannot use the page's fonts, so its `font-family="sans-serif"` label fell back to the system font (Arial on Windows) on the `/design-system` page (Owner, 2026-09-27: no Arial anywhere). The pictures now differ by a bar count; the caption carries the label. `scripts/check-font-families.mjs` no longer excepts this file (web and Factory), so a font named there fails the guard again. Mirrored in Factory: `catalog/MediaGalleryExample.tsx`.

## MediaStrip: muted items — 2026-09-27

For the Information sheet's "Product media" column on the photo plan (images P3c, `docs/images-studio-rebuild/PLAN.md` §5.7): a variant's cell shows its own set, then the photos shared by every variant. **`MediaStripItem.muted`** marks an item that is shown for context and is not part of the cell's own list: dashed frame, image at 55% opacity, and "· shared" in its tooltip (the difference is never colour alone). Catalog: `MediaGalleryExample` (a variant strip). Mirrored in Factory: `MediaStrip.tsx`, `catalog/MediaGalleryExample.tsx`, `styles/components.css`.

## Row state `pending` and the projection word "Published · ASIN pending" — 2026-09-27

`grid/renderers/readiness.ts` — a sixth ROW state, **`pending`**, labelled **"Published · ASIN pending"** in `live`'s `info` tone: Amazon accepted the listing and Nexus has not read its ASIN back yet (`isAsinPending`, `packages/shared/listing-risk.ts`). Not a draft, and not yet `live`. **`readinessPillLabel`** — the words on `ReadinessCell`'s pill, moved out of the `.tsx` so node tests reach it; unchanged for the other states, and `pending` shows its label alone (no issue count, no reference). `grid/renderers/projection.ts` — **`asin-pending`**, whose tone AND word are read from `readinessMeta('pending', 'row')`; the catalog's projection table lists it. Mirrored in Factory: `readiness.ts`, `projection.ts`, `cells.tsx`.

## MediaBoard — several ordered photo sets on one board; MediaCard compact — 2026-09-27

For the Media page rebuild (images P3b, `docs/images-studio-rebuild/PLAN.md` §5.1–5.2: "a multi-row photo board with keyboard move between rows"). **`MediaBoard`** (new, `components/MediaBoard.tsx`): each row is one ordered set (Common, one per colour, safety, per SKU), the first tile is the row's main photo (★). A tile moves within its row or into another row by drag, by keyboard (arrows move the focus between tiles and rows; Space picks up, arrows choose a row and a position, Space drops, Escape cancels; M makes it the main photo; Delete removes it from the row, never from the library) or from its menu (Make main photo, Move earlier/later, Move to ▸ row, Also use in ▸ row, Remove). Alt while dropping — or Alt+Space — adds a copy and keeps the original. Photos dragged in from outside the board carry `MEDIA_BOARD_EXTERNAL_TYPE` with a JSON array of ids (`onDropExternal`). A roving tab stop keeps the board one Tab long; announcements go to a polite live region; a row can be read-only (`editable: false`); tiles take `badges` and a `warning`/`danger` edge. **`MediaCard compact`**: a dense tile for long lists (a photo library) — one-line name, the selection tick labelled "Select …", small paddings, a 240 px preview request. Styles: `.nds-media-board*`, `.nds-media-card.compact`, `.nds-media-card-name` (container query stacks a row's head above its tiles under 560 px). Catalog: `MediaGalleryExample` (MediaBoard + compact card). Mirrored in Factory: `MediaBoard.tsx`, `MediaGallery.tsx`, `components/index.ts`, `catalog/MediaGalleryExample.tsx`, `styles/components.css`.

## Variation theme tooltip carries the delivery note — 2026-09-27

`grid/renderers/variationTheme.tsx` — **`variationThemeTooltip`** now ends with the cell's **`deliveryNote`** when the cell is writable (it ended with `writeBlockedReason` only when it was not). The product-sheet create path (step 4/6) serves the theme cell writable on a market with no listing yet, with the note "Saved to the Amazon · SE draft. Publish sends it."; before this the note reached the axes editor's banner but not the cell's hover. Etsy's existing note ("Saved as a Nexus draft …") shows there too. Mirrored in Factory: `variationTheme.tsx`.

## Customise: always-shown columns, emptied groups; NexusGrid left-only pins — 2026-09-27

Rearranging in the product sheet's Customise (Owner, 2026-09-27: "I'm unable to rearrange the progress bar columns"). **`PreferencesColumnSpec.alwaysShown`** — a column that is always on screen yet the operator's to move and pin: its tick is held on ("Always shown"), its In-view row has no ✕, and no hide reaches it (a group's Clear, Clear all, bulk Hide). Unlike `locked` it keeps its place in its group and in the order — a locked column in the middle of the list was dropped from the In-view pane altogether. **Emptied groups**: a group whose every column was moved into another is left out of the tick-list, and the In-view pane marks it "Empty · drag a column here to put it back" instead of a count of 0/0 and a Show button that did nothing. **`NexusGrid pinSides="left"`** — the header menu's Pin offers only "No pin" and "Pin left" (AG's `clearPinned`, `pinLeft`), for a grid whose column model keeps left pins only. Mirrored in Factory: `PreferencesModal.tsx` (Factory has no `NexusGrid`).

## Sheet toolbar rebuild: menu headings and on/off items, Customise select-all, column menu verbs — 2026-09-27

For the product sheet's toolbar rebuild (Owner, 2026-09-27: "extremely confusing … especially the filters thing, the different chips"; `docs/product-sheet-toolbar/PLAN-2026-09-27.md`). All additive and opt-in; every other caller is unchanged. **`Menu`** — `MenuItemDef.heading` renders a section heading (not focusable; the arrow keys pass over it; the Listbox group heading's look, `.nds-menu-heading`), and `checked` makes an on/off item (`role="menuitemcheckbox"`, `aria-checked`, a ✓ in a fixed slot). **`PreferencesModal`** — `bulkPick` adds "Select all · Clear all" above the tick-list; with filter text they act on the matches only ("Select all 12 matches") — the Owner could not select every attribute when a text field was split per language. `rememberInteraction` keeps the filter text and the open groups from one opening to the next (the selection and a drag still reset). `confirmLabel` names the primary button ("Save “Launch check”"). `PreferencesColumnSpec.uncounted` lists a column without counting it (the sheet's progress bars), so the dialog and the toolbar agree on one number. **`GridViewsMenu`** — `headings` names the sections (Built-in views · My views · Team views · the active view's own verbs under its name), `triggerLabel` / `triggerAriaLabel` replace the computed trigger, `afterPresets` and `endItems` add the caller's items after the built-in views and at the end. **`NexusGrid`** — a column's own header-menu verbs from `colDef.context.menuItems()` (AG's `colDef.mainMenuItems` would replace the whole menu, Customise and Reset included); the sheet's progress columns use it for "Refresh progress". Styles: `.nds-menu-heading` (with `.nds-menu-heading-name`: a view's name keeps its own letters), the `menuitemcheckbox` tick, `.nds-prefs-pickall`, `.nds-toolbar-menu-lead`, `.nds-toolbar-rows`. Catalog: the Overlays card's "Rows ▾" menu, `PreferencesModalDemo` (bulk pick), `GridViewsMenuExample` ("As a sheet's Columns menu"). Mirrored in Factory: `Menu.tsx`, `PreferencesModal.tsx`, `styles/components.css`, `styles/patterns.css`, `grid/theme/grid.css` (Factory has no `NexusGrid`, grid toolbars or TokenCatalog).

## Focus outlines that paint, and a guard — 2026-09-27

`DetailPopover`'s trigger and panel declared `outline: 2px solid var(--nds-focus-ring)`. That token is a box-SHADOW value (`0 0 0 2px rgb(…)`), so the browser dropped the whole declaration and neither had a visible keyboard focus — every readiness and progress card. Both now use `var(--nds-primary)`, the DS rule `a11y.css` already follows. The same misuse in the app's notifications bell is fixed. New guard **`scripts/check-shadow-token-use.mjs`** (`--self-test`) derives every shadow-valued token from `tokens.css` (lengths + a colour, var() chains followed) and fails any declaration that uses one outside `box-shadow` / `text-shadow` / `filter` / a custom property; it runs in the CI static gates and `gates-full.sh`. Mirrored in Factory: `styles/components.css`.

## Progress meter, progress card, cell landing — 2026-09-26

The sheet's progress columns (Owner-approved preview, 2026-09-26). **Tokens** `--nds-progress-{complete,partial,missing}` (bright, the Owner's ask), each with an `-edge` — the 1px inset line the ground actually meets, so every tone clears 3:1 on every grid row ground in both themes (bright yellow is 1.69:1 and green-600 2.91:1 on the variation row without it) — and `--nds-progress-track`, all resolved through a new tier-1 `palette.signal` ramp (`--nds-signal-*`: the bright red, yellow and its edge, and the dark steps) so no stylesheet carries a literal; measured by the new guard `scripts/check-progress-contrast.mjs` (`--check`, `--self-test`, `--tokens`). **`ProgressBar`** gains `tone` (`complete | partial | missing | unknown`) and `showValue` (bar + one rounded number, `—` for a `null` value); without them it is unchanged. **`grid/renderers/progress.ts`** — colour rule A as ONE pure function, `progressTone`: red while a required field is empty whatever the percentage, yellow when only optional fields are, green when nothing is, grey when it cannot be said (never a guessed green; #43, #727, R-LX-9) — plus `progressDetailModel` (no cap: every field is listed), `progressTriggerLabel`, `progressText`, `combinedPercent`, `progressListKey`. **`ProgressCell`** — the meter in a `DetailPopover`; hover, click, Enter or Space opens **`ProgressDetailCard`**: header (tone swatch, scope · %, the tone in words), one line of counts, then "Required and empty", "Optional and empty" and "Other issues" as a dropdown-style list — full-width rows, sticky tone-coloured group headings, ↑ ↓ Home End, Enter goes, the list alone scrolls (`overscroll-behavior: contain`) — and a footer link. **`DetailPopover panelClassName`**; `nds-detailpop-scroll` caps a panel to `--nds-popover-room`. **`landOnCell(api, { rowId, colId, reveal?, root? })`** — opens collapsed ancestors, shows a hidden column, scrolls the row to the middle, puts the cursor in the cell and marks it `nds-cell-landing` (2px brand ring on a brand wash, pulsing twice, `LANDING_MS` 2400; no animation under reduced motion). **`bandColSpan` / `spanWithinSection` `stopBefore`** — a column a band row does not cover. **`IdentityBand title`** — the band's hover sentence (the channel listing band's moved here from the readiness pill). Catalog: `ProgressExample` under Progress. Lab: `/design/grid-lab/progress`. Mirrored in Factory: `ProgressBar.tsx`, `DetailPopover.tsx`, `styles/components.css`, tokens (Factory has no grid renderers of this kind, no `NexusGrid` and no TokenCatalog — see the mirror note in the PR).

## One value editor, Option A — 2026-09-26

`grid/editors` — the Owner's cell editor Option A (previewed and approved 2026-09-26). **`FormulaCellEditor`** — the one text/number/long-text editor (R-63) — now opens **under** its cell (`formulaCellEditorSelector` and `scalarValueEditorSpec` return `popupPosition: 'under'`; `scalarValueEditor` sets `cellEditorPopupPosition`), so the cell and its row stay in view. **One line, no Cancel / Apply**: Enter saves, Esc cancels, and the foot carries the one key line (R-48, unchanged, alone in `.nds-editor-keyhint`) and, for long text or a capped field, a **counter** (`n / cap`, red past the cap, never truncated). Long text opens a 104px box and keeps "Shift+Enter adds a line." on its own line. `=` expands the formula help below the line as before (signature, suggestions, Insert field / Add text / Help, click a field in the row, live result, error marks). **Enter or Tab on a formula with an error** says "Not saved. … Fix it, or press Esc to cancel." and keeps the draft; **`suppressFormulaKeys`** now hands Tab to the editor on a formula (`data-formula`), which checks it like Enter and then moves as AG would (`tabToNextCell` / `tabToPreviousCell`) — a broken formula is no longer committed by Tab. **Context icons, only when present** (`CellEditorContext`, new `FormulaWiring.contextFor`, and `maxLength` on the selector's column): ✦ AI draft (Use it / Dismiss, the review's own verbs), History (earlier values, read when opened; picking one fills the field), Follows <row>. Tooltips are portaled (`TooltipPortalProvider`) so the editor never scrolls sideways. `CELL_EDITING_UNDER_CLASS` marks a cell whose editor sits under it; `grid.css` #769 no longer hides that cell's value. Inside a cell editor, focus is a 2px primary ring, not the black frame forms draw (`.nds-field:focus-within` / `.nds-readable :focus-visible`). New anatomy in `grid.css`: `.nds-formula-line`, `-context`, `-contextpanel*`, `-historyrow`, `-note`, `-foot`, `-count`. Catalog: `FormulaEditorExample` shows the icons and the counter. Mirrored in Factory: `FormulaCellEditor.tsx`, `editors/index.ts`, `theme/grid.css`.

## Team views, product-type defaults, rule views, capped menus — 2026-09-26

`grid` — SHEET-VIEWS phase 2 (Owner-approved 2026-09-26). **`GridViewsMenu`**: my views first, then the views teammates shared, after a rule; a team view's second line reads "Shared by <name>" (a display name, never an email; "a teammate" when there is none) and its only verb is Duplicate…. My own view gains **Share with team / Stop sharing** and, with the new optional **`productType {code,label}`** prop, **Make default for <Type> products / Stop default**; both verbs appear only when the views API offers `setShared` / `setTypeDefault` (now on `useGridViews`), so every other caller is unchanged. New optional **`viewColumnCount`** — the count beside a saved view (a rule view counts what its rules add). Deleting a shared view warns that the team loses it too. **`SavedGridView`** gains `owned`, `shared`, `teamShared`, `sharedBy`, `defaultProductTypes` (an older server reads as mine and unshared). **`productTypeDefaultView(views, type)`** (`views/landing.ts`) — my default for the type, else the team's newest. **Rule views** (`views/viewRules.ts`): an optional `rules` list on the columns payloads — `group`, `required`, `gaps` — resolved when the view is applied, so a new column there joins by itself; `viewRulesOf` (checked read), `viewRuleMatches`, `withViewRules`, `viewRulesFor` (a save stores every fully ticked group, and an offered fact rule while all its columns stay ticked), `describeViewRules` ("Follows required fields, the Content group"). **`usePopoverPosition`** publishes the room on the side it opened as `--nds-popover-room`; **`.nds-menu`** caps to it and scrolls (measured: a 756px views menu under a 906px viewport hid Delete… 33px below the fold). A panel with its own CSS cap is unaffected. Catalog specimen: `GridViewsMenuExample` under Grid. Mirrored in Factory: `usePopoverPosition.ts`, `styles/components.css` (Factory has no grid views, toolbars or TokenCatalog).

## Blank empty cells, view display, folded-filter and footer fixes — 2026-09-26

`grid` — SHEET-VIEWS (Owner-approved 2026-09-26). **`NexusGrid emptyCells`** (`'dash'` default | `'blank'`): an editing grid draws nothing for a value nobody entered. The mode rides a context (`renderers/emptyCells.ts`: `GridEmptyCellsContext`, `useGridEmptyCells`, `BLANK_CELL_LABEL`) that `EmptyValue` and the variation-theme child cell read; the words stay for a screen reader (`.nds-vh`, "No value" / the child reason). A measured zero keeps its dash and title in both modes. The wrapper carries `data-empty-cells`. **`nds-cell-na`** — a diagonal hatch (a background image in `--nds-border`, so row tint, hover and range selection show through) for a cell that does not apply to its row; `variationThemeColumnDef` adds it on child rows. A followed-but-empty link mark turns `--nds-text-3`. **Views** — `ViewDisplay` on the columns payloads (optional, additive, no schema bump): `columnWidths`, `sort`, `density`; `viewDisplayOf()` reads them checked. **`useToolbarOverflowTier(anchor, armed)`** — a fold tier that latches only after the tier before it; the studio sheet folds its new row-height control before its verbs. **`GridToolbarFold`** — the panel is portaled and placed by `usePopoverPosition` (it was clipped under the grid by the toolbar's `overflow: auto`). **`PreferencesModal viewSave.startNaming`** — open with the view-name field showing ("New view…"). Sheet status strip: the FAB reservation applies only while the FAB is on screen (`:root:has([data-nds-fab])`), and the strip shares the toolbar's 6px gutter. **Selected rows** (Owner: "it should be selecting the whole row") — every cell of `.ag-row-selected` carries a 12% `--nds-primary` wash as a background image (over the child-row tint, which used to paint over the selected colour, over cell tints, beside the hatch) and the checkbox cell a 3px primary rail; a pointer tick no longer leaves AG's focus box or the checkbox halo (keyboard focus keeps both). Engine-wide: the products grid selects the same way. Catalog specimen: `EmptyCellsExample` under Grid. Mirrored in Factory: `cells.tsx`, `emptyCells.ts`, `variationTheme.tsx`, `editors/shapeColumn.ts`, `theme/grid.css`, `renderers/index.ts`, `PreferencesModal.tsx` (Factory has no `NexusGrid`, views or toolbars, and no TokenCatalog).
## DS fonts only — no Arial — 2026-09-26

Owner: "I've started to see Arial text in a lot of it … It must never happen again." Measured on 86 pages: next/font's default metric fallback face is `local("Arial")`, so every character the loaded Inter subsets lack (→ ≤ ≥ ✓ ↕ ⚠ ✦ …) and all text before Inter arrived was drawn in Arial; and 107 declarations named their own fonts (monospace stacks, `-apple-system` stacks, Arial on SVG logo letters, Amazon Ember in the ads console). **Fixed:** both root layouts (web, Factory) load Inter, Space Grotesk and JetBrains Mono with `adjustFontFallback: false` and a system-UI `fallback` stack; the Tailwind and body stacks no longer name Arial or Helvetica; every literal stack is now `var(--nds-font-mono)` / `var(--nds-font-sans)`; SVG letters inherit the page font; the ads console uses Inter (Owner's choice) and no longer loads Amazon Ember from Amazon's CDN. **Held by** `scripts/check-font-families.mjs` (strict, zero findings; `--self-test`), in CI's static gates and `gates-full.sh`. Output that is not the app's UI (printed labels, eBay listing HTML, generated images, email iframes) is a reasoned exception in that file.
## Picked file, job progress and file downloads (PSIE) — 2026-09-26

`FileRow` shows the one file an operator picked, in place of `FileDropzone`: a file-type icon, the name (truncated; the whole name in `title`) with its size, a status line, a ghost `sm` "Replace file" and a × named "Remove file" — both 28px, both described by the file name, both locked by `disabled`. `tone="danger"` marks a refused file; the status line carries the reason in `--nds-danger-text` (9.67:1 light, 8.85:1 dark on `--nds-surface`). `JobProgress` shows a background job in a dialog: the label, a `ProgressBar` (determinate only when `value` and `max` are both given — `jobPercent()`), a count line that is an always-mounted polite live region, the elapsed time as a `timer` that ticks each second from `startedAt` and stops on unmount (it reads "0 s" before the first tick, so server and client agree), and a muted note; the numerals are tabular. `lib/format` gains `formatBytes` ("673 KB"; never four digits) and `formatElapsed` ("1 min 1 s"). New `lib/download`: `downloadBlob(blob, filename)` (an attached, hidden anchor; the object URL is revoked after 40 s), `downloadResponse(response, fallbackName)` (the name from `Content-Disposition`, `filename*` first; a failed response throws instead of saving an error page) and `filenameFromContentDisposition()`. `grid/export`'s `downloadCsv` now hands its Blob to `downloadBlob`. Styles: `.nds-filerow-*`, `.nds-jobprogress-*`, semantic tokens only. Catalog specimens: `FileRowExample`, `JobProgressExample`, `DownloadExample`. Mirrored in Factory, except the catalog registration (Factory has no TokenCatalog) and `grid/export` (Factory has none).

## Button wrap — 2026-09-26

`Button` gains `wrap`: the label may break across lines, anywhere if it must (`.nds-btn.wrap` sets `white-space: normal`, `overflow-wrap: anywhere`, `text-align: start`). For a link-like button whose label is data, such as a SKU. `.nds-btn` is `nowrap`; measured in a real browser at 390 px, a 63-character SKU link in the saved listing issues card was 642 px wide and pushed its row off screen. With `wrap` it is 324 px wide on three lines, with the focus ring around all of them. Opt-in: every existing button keeps its single line. No token, colour or size changed. Catalog specimen under Primitives › Button (web). Mirrored in Factory.

## Tag text contrast — 2026-09-25

The saved listing issues browser check found danger Tag text at 6.41:1 light and 6.92:1 dark. Source-derived measurement also found success at 4.57:1 light. Both tones now use their existing semantic text tokens. The contrast gate reads each Tag tone’s actual foreground/background from primitives.css in both apps, so a passing unused token cannot hide a component mismatch. No fills, token values, thresholds, or APIs changed. The catalog documents all five tones.

## Store fields drawn by their type — 2026-09-24

`grid/renderers` — `MetafieldValue` draws one stored value by its type, using Shopify's metafield type vocabulary, so any connected store's fields read as what they are with no per-store code. The pure rules are in `metafieldDisplay.ts`. A file reference shows its picture (24 px, `cdnFit`). A product reference shows the product's picture and name. A metaobject reference shows the entry name; names still loading read "Entry" in italics, never a raw ID. Other references show name chips with "+N". Colours show swatches with the first hex. Yes/no shows a mark and the word. A rating shows five stars and "4.5 / 5". Numbers use tabular figures. Money, weight, volume and dimension show value and unit. Rich text shows its words. JSON shows "N properties". Lists of scalars reuse `ListChipValue`. A value that does not parse for its type reads "Stored value needs review". An unknown type shows its stored text. Everything is laid-out flex, with nothing absolutely positioned (PES.7 ruling #12). Styles are in `grid/theme/grid.css` (`.nds-mf-*`, tokens only). Catalog specimen: `MetafieldValueExample` under Grid. The first consumer is the studio's Shopify scope (`CascadeCell`). Mirrored in Factory, except the catalog specimen: Factory has no TokenCatalog.

## Bullets in one cell — 2026-09-24

`grid/editors` — Step 4.3 #3 (A-52; R-55, R-56). `SlotListEditor`: one popup editor for a list of positions, in two modes — `slots` (a channel's fixed positions, e.g. Amazon's 10 bullets: every position shown, an empty one kept in place, never compacted) and `list` (Shared bullets: the items plus one trailing empty position; blanks dropped on commit). It composes `OrderedList` (stable ids, drag and labelled up/down buttons) and a DS `Textarea` per position with a counter against the channel's cap; an over-cap position is marked (`aria-invalid`, the counter), never truncated. Keys (R-55): Tab / Shift+Tab move between positions, Tab on the last (Shift+Tab on the first) is left to AG, which commits and moves right (left); Alt+↑/↓ move the focused bullet with the same announcement `OrderedList` makes; Enter saves; Shift+Enter never adds a line; Esc cancels. Every change is reported through `onValueChange`, nothing on mount; opened and untouched cancels. Its key line is the new `EDITOR_KEY_HINT_FORM` ("Enter saves · Tab next bullet, then moves right · Esc cancels" — the one stated exception to `EDITOR_KEY_HINT`; the Enter and Esc parts are held equal by a test). `slotListColumnDef`: the ONE ColDef both sheet builders return for the one cell over a slot group — the selector cleared, the fill handle off, no paste parser, Delete writes nothing, a setter that writes only the changed positions through each slot column's own setter, structural equality, "N of 10 · first bullet" with the shared provenance mark and the positions' worst save state. `slotList.ts`: the pure rules. New `editorBox` kind `slotlist` (560 × ≤480). Styles in `grid/theme/grid.css` (`.nds-slotlist-*`, layout only). Mirrored in Factory.

## AAA text palette — 2026-09-24

Step 4.3 #5 (A-51; R-49, R-65, R-66). Every text pair measured by the then-current token gate reached 7:1 in both themes; the Tag use-site gap is corrected in the 2026-09-25 entry. `check-nds-contrast` went from 49 of 90 pairs below 7:1 (10 below 4.5:1) to 0 of 92, and Factory's own palette from 56 of 104 to 0 of 106. The push gate now holds both apps at 0 / 0. Light: `--nds-text-2` grey-700 #3a4452 · `--nds-text-3` #48505b · `--nds-text-muted` = text-3 · `--nds-text-link` and `--nds-primary` blue-800 #134da3 (the darker brand blue; white on it 8.02:1) · `--nds-primary-hover` #0f4290 (blue-700 is lighter than the new primary; white on it 9.54:1) · `--nds-pill-success-fg` #094397 · `palette.amber.text` #6b4800. Dark: text-2 #c3ccd6 · text-3 #b3bac6 · link #9cc2f3 · primary #98bbf0. `.dark` now declares `--nds-primary-hover` #b3cdf4 (it had none, and dark buttons hovered to the light fill at 2.66:1), and `--nds-amber-soft` / `--nds-amber-text` #3a2e12 / #f2bc79 (it painted the light chip). The gate now also measures the button label on the hover fill. The JS roles in `tokens/colors.ts` (`color.primary`, `primaryHover`, `text2`, `text3`, `textLink`) carry the same values, so the catalog swatches and `PerformanceGraph`'s axis labels (#48505b, 8.16:1) match the CSS. Text-2 and text-3 now sit close in colour; text-3 stays distinct by size and weight (R-66). Unchanged: `--nds-focus-rgb` and `--nds-info` stay on blue-600 #1f6fde. The grid spec's `stripFg` follows (#3a4452 / #c3ccd6). Mirrored in Factory (Factory has no grid spec or TokenCatalog).

## One text/number cell editor — 2026-09-24

`grid/editors` — ONE text/number editor on every studio surface (Step 4.3 #1, A-42 as amended by A-49; R-47, R-48, R-63). Number cells refuse a typed letter and keep their value (`numberEntry.ts`); the value editor's key line is `EDITOR_KEY_HINT` ("Enter saves · Tab saves and moves right · Esc cancels"); where no formula is available (a refused column or row, or a sheet built without formula wiring — the Variants page) the same popup opens with formulas off (`scalarValueEditor`, `scalarValueEditorSpec`); `textEditor()` returns it too; `EDITOR_MODE_BY_KIND` declares text/number `popup`. Mirrored in Factory.

## Scope menu, language control and folded filters — 2026-09-24

Step 4.3 #2 (A-44, R-51/R-52/R-53). `ScopeBar variant="menu"` — one 28px trigger showing the active scope as its chip would, and a listbox of every scope with its dot, state word and % (a held scope stays reachable and announced); the default chips are byte-identical. `ScopeBarReadiness.summary` replaces the state word and % with a sentence ("See each channel"). New `worstScopeState()`, `scopeMenuOptions()`. `MultiSelect`: `size="sm"` (28px), `width`, `minSelected`, `formatLabel`, `id`, and focus management for every caller (into the popover on open, back to the trigger on Esc / Tab out). `OptionList minSelected` + `nextSelection()`. `ListboxPanel`: Enter commits what the operator is ON — the highlight starts on the selected row and follows focus (it committed a hidden row 1 on short lists); ↑/↓ move focus on short lists; `heldReason` options. `GridToolbarFold mode="always"` + `activeLabel`. Mirrored in Factory.

## Detail popover — 2026-09-24

`DetailPopover` is a toggletip: a real button opens a non-modal dialog by click, Enter, Space or a 350 ms hover; the panel can hold actions, keeps Tab inside, and Esc returns focus to the trigger or to a caller-named element (the grid passes the cell). `HoverCard` is unchanged: text only, tooltip semantics. `ScopeReadinessCell` takes optional `detail` / `detailLabels`; without them the cell is byte-identical. `cellDetailKeys` lets a locked column open its cell's detail with Enter or Space. Mirrored in Factory.

## DateField calendar in dialogs and grids — 2026-09-19

`DateField`'s calendar is portalled with fixed coordinates (`usePopoverPosition`), like `Listbox`: in flow it was cut off by any scrolling or overflow-hidden ancestor — inside a DS `Modal` only a 4 px strip showed. Its body now uses the `nds-dp-cal` box, as `DateRangePicker` does (the title and the grid sat side by side with no padding). Keyboard: opening moves focus to the chosen day (else today, else the first day that can be picked); Tab and Shift+Tab stay inside the calendar; Escape closes only the calendar (a host `Modal` stays open) and returns focus to the field; choosing or clearing returns focus too. Each day is named by its full date, with `aria-pressed` for the chosen day and `aria-current="date"` for today. The calendar carries `ag-custom-component-popup`, so a DateField inside an AG Grid cell editor does not end the edit when a day is clicked. `DateTimeField` names its controls with the chosen date and time. Mirrored in Factory.

## End date and time — 2026-09-19

Added `DateTimeField`: a moment in time as a `DateField`, a time `Listbox` (15-minute steps by default) and the viewer's time zone named beside them. `value`/`onChange` are an ISO instant (UTC), so the stored moment never depends on who reads it. `min`/`max` are instants: days outside them cannot be picked and, on the edge days, the times outside them are not offered. Both controls keep their own size; the row wraps on narrow hosts. Used by Sync Control end times ("Fixed number until …"). Catalog specimen under Date and time; mirrored in Factory.

## Product selection — 2026-09-15

Added `LoadedRowsSelectionHeader`: a shared Checkbox header that selects explicit loaded rows without an implicit server-wide selection. Checked/mixed state follows loaded rows as groups expand. Mirrored in Factory.

## VP.F Variants final pass — 2026-09-11

Added SummaryTable for compact drawer comparisons and OrderedList.keyboardGrip/compact for 28px rows with drag plus keyboard order. BulkActionBar Clear now composes the shared sm Button. Sheet toolbars use one 40px band. Projection Needs a value uses the shared row missing/warning tone. Semantic tokens cover light/dark.

# Changelog — Nexus Design System

## Scrolling tab bars — 2026-09-11

`Tabs overflow="scroll"` constrains long labels to the host width and keeps the active tab visible. Arrow, Home and End navigation retains the existing roving focus behavior. Optional mode preserves existing consumers; mirrored in Factory and used in Products → Categories.

## Quiet channel cells — 2026-09-10

`TooltipPortalProvider disabled` renders labelled controls without tooltip wrappers, portal state or hover listeners, including nested providers and explicit portal hints. Channel sheets use it around the grid body and offer full cell explanations through Cell details. Header help and toolbar hints remain available. The provider and regression tests are mirrored in Factory; Factory has no channel grid or TokenCatalog. Measure cells expose the full unit through their accessible label without a competing native title.

## Mixed product media — 2026-09-10

`MediaPreview` supplies image, native video/audio, external-video and unknown-file presentation. Native playback is explicit; video supports alternative sources, posters, language-labelled WebVTT tracks and a transcript disclosure. Failed previews and caption loads announce a useful fallback. File links reject executable protocols; existing image-only data URL previews remain supported.

`MediaStrip` is non-interactive grid content with poster thumbnails, type icons, missing-preview handling and a full media count. The grid owns the edit action. `MediaGalleryItem.mediaType` and `placeholder` carry these same distinctions through the keyboard-reorderable gallery. These components preserve normal Nexus control sizes and are mirrored in Factory.


## Anchored Information editors — 2026-09-10

`Modal.anchor` keeps a cell editor in context on desktop with viewport clamping and the existing focus boundary; narrow screens use the normal modal. `MediaGallery` supports optional removal, one-based position selectors, keyboard pickup/move/drop/cancel and visible insertion feedback. Existing control sizes are retained. Both additions are demonstrated in the media catalog and mirrored in Factory.

## Readable ordering labels — 2026-09-09

`OrderedList.itemLabel` names ordering controls and live announcements independently of stable resource IDs. Shopify linked products and reference lists consume it. Control geometry and keyboard actions are unchanged; component and catalog documentation are mirrored in Factory.

## Shopify file previews — 2026-09-08

`MediaCard` supports missing preview URLs and a file-type placeholder. Documents and processing media retain the same keyboard preview action and card geometry without issuing broken image requests. The shared CDN helper now sizes Shopify image URLs while retaining their version parameters. The component, helper and catalog specimen are mirrored between Web and Factory.

## Sub-sidebar tooltip dismissal — 2026-09-08

Portal tooltips dismiss on activation and Escape, and distinguish pointer focus from keyboard focus. Returning focus after a disclosure closes no longer reopens its hint; keyboard navigation inside an expanded disclosure does not rearm the opener. Fresh pointer movement or a subsequent keyboard visit can show the hint again. The interaction logic and regression tests are mirrored in Factory. No focus restoration, control sizes, styles, or timing tokens changed.

## Grid lifecycle — 2026-09-08

`useGridLifetime` binds the current grid instance, clears it on `onGridPreDestroyed`, and exposes `getApi()` for deferred work. Its reactive `gridApi` identifies replacement grids so hosts can reapply their column layout. A late teardown cannot clear a newer instance. The hook is mirrored in Factory without an AG runtime dependency. Product sheet adapters remain Web-only.

## Account profile assignment — 2026-09-08

AccountsPanel adds optional `onAssignProfile`, `includeDisconnected` and `onChanged` props. The host owns destination selection and review. Inactive accounts retain Reconnect but omit Test, Make primary and Disconnect. Defaults preserve existing consumers.

## ScopeBar active destination visibility — 2026-09-08

The selected scope stays visible inside the chip track after navigation, label updates and resizing. Scrolling is immediate and confined to the track; focus, roving arrow keys and page position are preserved. Factory now includes the same ScopeBar, readiness vocabulary and base styles that its existing workspace layout referenced.

## Light shell semantic colors — 2026-09-08

The shared token source now exposes `--nds-info-text-light` as the stable light information color. Web and Factory generate the same light `--nds-info-text` alias. Web's light shell pins information, tonal and selected-filter roles, including portals, without changing control sizes. The shell guard parses selector lists and resolves aliases in the correct theme and pin contexts, so a generated `.dark, ...` selector cannot be mistaken for light CSS. Information Pill and Tag now use the dedicated text role: deep blue in light mode and primary text in dark mode. Both exceed 7:1 on their information surface. See the catalog theme verification notes.

## Drawer keyboard visibility — 2026-09-07

Modal Drawer excludes controls inside collapsed disclosures from its focus wrap. Geometry alone is insufficient because Chromium may retain rectangles for closed details content. Visibility, tab index, hidden/inert ancestors and closed details are now checked together. The catalog includes a collapsed-action example; source and documentation are mirrored in Web and Factory without control-size or token changes.

## Listbox focus recovery — 2026-09-07

Selecting an option or dismissing Listbox with Escape returns keyboard focus to its trigger. Tab can then continue to the next field instead of restarting from the document. Click-away retains focus at the clicked destination. The shared fix is mirrored in Web and Factory without control or token changes.

## Save recovery — 2026-09-07

The Web-only SheetWriter supports scoped recovery reads with product/listing versions and domain checks for reference names and reset inheritance. It preserves newer queued edits, rejects late results after discard, compares structured values, and exposes unconfirmed-cell counts for Reload review. The grid catalog includes an unconfirmed-save Reload specimen. Existing Modal, Button, Input and grid status surfaces retain their sizes and styles. Factory has no grid writer adapter; both catalogs document this boundary.


## Family action cancellation — 2026-09-07

The Web-only grid action runner accepts `ActionImpact.cancelled` from a parameter picker and returns its existing silent cancellation outcome before confirmation or execution. The Web grid catalog demonstrates cancelled selection and demotion with named children. Product pickers compose the existing shared Modal and AsyncListboxPanel. AsyncListboxPanel now marks its search field for Modal’s initial focus; this shared change is mirrored in Web and Factory. Control sizes and styles are unchanged. Factory has no grid action adapter to mirror.

## Tooltip token parity — 2026-09-07

Factory now defines the shared tooltip foreground/background roles already used by Web. The token resolution guard recognizes actual TypeScript object style assignments (including grid geometry and portal arrow positioning), while rejecting documentation and type-only declarations as definitions. Shared component export order is aligned.

## Information grid states — 2026-09-07

`GridLoadingOverlay.rowKind` matches text, media and single-line thumbnail rows at the selected density. Existing `media` callers retain their behavior. The React overlay wrapper fills the grid width so percentage-width skeleton lines remain visible. The Web grid catalog includes a product-row loading specimen. Information sheets use Nexus loading/empty overlays and shared error/retry controls; unavailable reads disable layout and data actions while retaining recovery. Grid adapters remain Web-only, as documented in both platform READMEs; Factory has no grid adapter to mirror.

## Account permission accuracy — 2026-09-07

`AccountsPanel` distinguishes an unrecorded OAuth grant from recorded missing permissions. An empty grant list shows neutral explanatory text and a plain Reconnect action; it no longer claims every catalog permission was denied. Recorded grant shortfalls retain the warning and count. Web and Factory share the behavior and regression coverage.

Newest first. Each shipped phase is an entry. Token-value changes that
intentionally restyle the app, and breaking changes to token names or primitive
props, are called out explicitly with a migration note.

## Asynchronous choice panel — 2026-09-07

`AsyncListboxPanel` composes Field, Input, ListboxPanel and Buttons for externally loaded choices. It provides loading, empty, error, retry and cancel states with standard small controls. The caller owns fetching and filtering; the panel commits option values only, skips disabled options, and keeps the input's active descendant synchronized with grouped choices. Escape cancels and Tab reaches actions without stepping through every option. `ListboxPanel.optionTabIndex` is optional, preserving existing consumers. Product categories, description themes and shipping templates consume this panel. Source and catalog examples are mirrored in Factory.

## Dense header metadata spacing — 2026-09-07

`DetailHeader dense` reserves its metadata track up to half the title area above the mobile breakpoint. Identity text truncates inside that track while fixed pills stay clear of autosave and actions. This fixes the product header overlap at 900px and leaves the existing mobile wrapping behavior intact. The layout rule is mirrored in Factory.

## Compact formula editor — 2026-09-07

Formula cells and forms use the standard Nexus `sm` controls (28px), concise in-context guidance and one consistent action row. Add text and Help are disclosed on demand; opening either hides suggestions. The body scrolls without shrinking its children into overlapping controls, while the grid action row stays visible. Formula text and its caret share the same measured font and bounds, including after resizing; code ligatures are disabled so `===` remains three visible equals signs. The field owns its focus ring, eliminating the clipped inner-input outline.

`ListboxOption` adds optional `searchText` and `trailing` values. Formula suggestions show each field label once with its current value at the end; technical references remain searchable and available in the option tooltip. `ListboxPanel` measures active rows relative to its own scroll viewport, preserving the first heading and keeping keyboard-selected rows visible in a static editor. Shared Listbox and readable-focus changes are mirrored in Factory. The Web catalog includes a 320px formula form.

## Mapping status contrast — 2026-09-07

Information pills and tonal selected controls now use dark semantic text and surfaces. Information-pill contrast on its dark wash rises from 2.25:1 to 11.23:1. Factory also declares the missing light `--nds-info-strong` role. `MappingStatusExample` exercises both treatments in the catalog; source changes are mirrored between Web and Factory.

## Formula recovery and accessible controls — 2026-09-07

`Modal readable` and the shared `nds-readable` composition provide primary semantic text and a visible keyboard focus ring without changing control sizes or input typography. Modal also makes background content inert, respects nested dialogs and honors `data-autofocus` without a Strict Mode focus jump. `SegmentedControl wrap` accommodates longer choices on narrow screens. `DataGrid keyboardScroll` adds a labelled keyboard focus stop only when its table overflows; `ListboxPanel ariaLabel` names external suggestion lists. Shared source and styles are mirrored in Factory.

The Web formula editor uses these controls, includes `===` comparison guidance and improves reference-token contrast. Bulk Apply and Formula history share the same guidance and expose persisted progress, safe continuation and undo after reload. The opt-in development specimen uses a disposable database; see the catalog documentation for commands and verification scope.

## Formula workflow consistency and modal access — 2026-09-06

Added the web grid's exported `FormulaComposer` and `FormulaGuidance`, shared by drawer fields and bulk previews. Insert field and Add text build expressions with the correct quoting; abortable previews include connection retry. Formula replacement accepts the literal value for an atomic save. The per-product save queue refreshes once after all writes settle and handles unmount/Strict Mode cleanup.

Shared `Modal` traps Tab, restores its opener, lets the top dialog handle Escape, preserves a scoped dark theme, and wraps footer actions at narrow widths. Formula guidance and modal explanatory text use primary semantic text for stronger contrast. Modal source and layout changes are mirrored in Factory. The web-only grid adapter stays in Web. Catalog documentation records the shared behavior.

## Guided formula editing — 2026-09-06

The web grid's shared formula selector keeps text, long text, and numeric cells formula-aware after opening; structured controls can switch to formulas with `=`. The editor provides immediate guidance, keyboard suggestions, same-row reference picking, live results, and explicit Apply/Cancel. Invalid formulas stay open when submitted. Copy/fill carries expressions so each target row evaluates its own fields. `ListboxPanel` exposes an ID for combobox `aria-controls`; that shared change is mirrored in Factory. See the web catalog's `#formula-editor-example`.

## Workspace navigation and neutral notices — 2026-09-06

Secondary navigation links, group labels, and neutral Banner descriptions now use `--nds-text` for AAA normal-text contrast in light and dark themes. Navigation geometry and interaction remain unchanged.

## Responsive drawer actions — 2026-09-06

- Drawer footers wrap action buttons and retain their height at narrow widths. A 390px listing-preset review previously placed its Close button at x=-157px; shared wrapping keeps actions within the panel. Desktop single-row footers retain their geometry.

## Embedded editors — 2026-09-06

- Added `Drawer mode="embedded"` for reusable editors within a page. It retains shared header/body/footer/confirmation content and respects surrounding navigation. Existing modal and dock behavior is preserved. Both catalogs include a specimen.
- Fixed the info wash in dark mode using the existing semantic primary wash and link text roles; the previous light wash made Banner text difficult to read.

## Catalog and product workspace integration — 2026-09-06

- Added `OrderedList`: controlled ordering with optional drag grips, keyboard-operable move buttons, disabled boundaries and live position announcements. The eBay axis/value editor consumes it while preserving the existing ordering service and presets.
- Added the `nds-workspace-scope` ScopeBar layout for an independent, wrapping scope row below WorkspaceSubheader. The title toggle divider ends above this row and reserves no content column.
- Added an interactive OrderedList catalog specimen. Shared components, styles, exports and catalog documentation are mirrored to Factory.


## Shared column customization — 2026-09-06

- Adopted the grouped product modal across advertising WorkspaceGrid, DataGrid, Campaigns, and reporting section controls. Search, group operations, multi-selection, and keyboard reorder remain in the shared Nexus implementation.
- Replaced the older `ColumnCustomizer` dialog with a compatibility adapter to `PreferencesModal`; updated the catalog and mirrored the modal, logic, and grouped styles to Factory.
- Normalized grouped order before confirmation and saved-view writes. Advertising stores now retain hidden-column order, group assignments, and locks alongside their existing preferences; old keys and layouts still load.
- Connected operator locks to actual AG Grid pins, including Campaigns' four-column Bid Algorithm bundle. Resizing and header moves retain the new layout metadata.

## Workspace secondary navigation — 2026-09-06

- Added `WorkspaceSubheader`: a 48px toggle cell beside the title and tabs, with no reserved column below the strip. The 224px secondary panel overlays the workspace, follows measured shell edges, scrolls internally and fills the available workspace at narrow widths.
- Extended `Drawer` with optional left placement, shell insets, a transparent dismissal backdrop and a labelled collapse icon. Escape, focus containment/restoration and reduced motion apply. Outside dismissal consumes the click.
- Extended `Menu` with controlled state, selected destinations, keyboard navigation and routing adapters; `DetailHeader.titleMenu` places it beside the heading. Sidebar and title menu share one open-surface state. Links retain browser-native modified-click behavior.
- Product Studio consumes existing visible views and permission-filtered catalog destinations. View links retain scope, market, locale and record context. Its global header is visible; compact search and a stacked subheader keep narrow layouts usable.
- Shared source/styles are mirrored in Factory, including its previously un-emitted spacing scale. The catalog example includes a long-list and long-label specimen at `/design-system#workspace-subheader-example`.

## Value source indicators — 2026-09-06

- Added `SourceIndicator`: consistent icons with accessible source descriptions, optional labelled actions, focus/hover portal tooltips and a visible-label mode for legends. Informational sources remain keyboard accessible without offering a disabled action.
- Channel sheets show a chain for Master, a pin for listing overrides, and distinct mapping/default/missing/link/formula states. Resolver source metadata distinguishes a missing Master value from an unmapped attribute. Defaults and expressions do not claim to follow Master.
- Cell controls use a 24px target and semantic text/focus colors. The component, styles and export are mirrored in Factory; examples are in the catalog’s component section.

## Advertising AG Grid adapters and tooltip layer — 2026-09-06

- Web advertising uses `grid/workspace` and `grid/datagrid` behind the existing Nexus props and saved preferences. Other platforms retain their current grid imports.
- Workspace selection and starting page now synchronize after AG initializes. Keyboard navigation follows the displayed page; embedded controls keep native Tab behavior.
- DataGrid preserves content-driven detail-row heights, accessible grid labels, and in-cell input focus during parent updates.
- Added `Tooltip portal` and `TooltipPortalProvider`. The advertising adapters enable the shared tooltip layer above sticky headers and scrolling panes, including first-row action buttons. Inline tooltips elsewhere retain their existing mode. Portal tooltips support focus, Escape, scroll/resize positioning, and viewport clamping.
- Advertising theme roles live in `tokens/workspace.ts`; shared tokens and tooltip changes are mirrored in Factory. The web grid engines are not installed in Factory.
- Reusable examples: `/design/grid-lab` (advertising comparison scenarios) and the Tooltip section of `/design-system`.

## Catalog transfer alignment — 2026-09-06

- `/products/catalog-transfer` now composes Nexus headers, cards, tabs, fields,
  listboxes, radio cards, file dropzone, banners, metrics, progress, table and
  pagination. Feature CSS handles layout and domain content using `--nds-*` tokens.
- Added `Disclosure` for collapsible supporting content, with native keyboard
  semantics, tokenized focus and expanded chevron. Closed/open examples live in
  the catalog. Its props extend native details attributes and add `summary`.
- Added optional `ariaLabel` to `DataGrid` and `ProgressBar`, preserving accessible
  names during migration. Existing consumers render as before when omitted.
- Shared component and style changes are mirrored in the factory design system.

## [PES.1c] — 2026-09-01 — `--nds-z-modal` → `--nds-z-drawer` (naming only)

Found by PES.4's z-order bug and diagnosed at the token: **`--nds-z-modal` (1410) had exactly ONE
consumer in either app — `.nds-drawer`.** Modals have no layer of their own; `.nds-modal` renders
inside `.nds-backdrop`, which is `--nds-z-overlay` (1400). So a token named for MODALS was the
drawer's layer, sitting above the layer modals actually occupy — which is how a confirmation raised
from inside a drawer rendered behind it. `--nds-z-drawer` was an unused name.

- Renamed at source (`tokens/css-vars.ts`) in both apps, regenerated `tokens.css` /
  `tokens-global.css`, and moved the single consumer in each app's `components.css` together.
- **Value unchanged (1410) — zero visual change, verified**: a real `.nds-drawer` element still
  computes to `1410`, `--nds-z-overlay` is still `1400`, and `--nds-z-modal` no longer resolves.
- ⚠ NOT changed, and queued for the Owner: **whether a confirmation should out-rank a drawer at
  all.** That is a stacking decision touching every modal+drawer pair app-wide, and it is a
  different question from what the layer is called. This entry only removes the trap that made the
  wrong answer look right.

## [PES.1b] — 2026-09-01 — Tabs becomes a real tablist

Parity audit rows 1.22 / 1.24 / 8.16 found the DS `Tabs` bar was a tablist in ROLES only. Fixed at
the DS layer, because fixing it on the page that noticed would fork it and leave every other
consumer with the same gap.

- **Keyboard navigation** — roving tabindex plus ←/→/Home/End, modelled on `ScopeBar`. Measured
  before the change: **zero** `onKeyDown`/`ArrowRight` in the file.
  ⚠ **Intentional behaviour change for every consumer:** the bar is now ONE tab stop instead of one
  per tab, and arrows move within it. That is the ARIA tablist pattern and is what a keyboard user
  expects, but it does change tab order on ~a dozen existing surfaces. Verified on `/design-system`:
  1 tabbable tab of 3, ArrowRight moved Overview→Targeting, focus followed the selection.
- **The `tab` ↔ `tabpanel` pairing** — an opt-in `idBase` makes each tab emit `id` + `aria-controls`,
  and the exported `tabPanelProps(base, activeId)` gives the caller the matching
  `id` / `role="tabpanel"` / `aria-labelledby` for its panel. ARIA wants the relationship stated from
  BOTH ends; the bar previously stated it from neither.
  **Non-breaking, verified:** without `idBase` no `id` or `aria-controls` is emitted, so existing
  consumers are untouched.
- Mirrored into `apps/factory` (`Tabs.tsx` + `components/index.ts`) — both were files the fork-drift
  ratchet holds identical.

## [PES.1] — 2026-09-01 — The scope bar, and a detail header that can be page chrome

Built for the Product Edit Studio's frame (`docs/2026-09-01-product-edit-studio-layout.md`, lane
PES.1), in the DS rather than beside the page that needed them.

- **`ScopeBar`** (`patterns/ScopeBar.tsx`) — choose which LAYER of a record you are editing: a base
  scope plus one chip per channel, each carrying how complete that scope is, an optional `[+]`, and a
  `right` slot for the coordinate controls those chips are read at.
  - Readiness states and their tone/label come from PES.2's `readinessMeta(state, 'scope')`
    (`grid/renderers/readiness.ts`) — this pattern re-exports the type and does not re-declare it,
    and the status dot is keyed on the returned TONE, not on the state name. A local
    `state === 'blocked' ? 'danger' : …` in the bar or in CSS would be a second copy of a mapping
    that two surfaces must agree on. Imported by its deep path because that module is pure; the
    `design-system/grid` barrel would pull the AG engine into a chip row.
  - The percentage is allowed to be `null`. 🔴 `null` renders `—`, never `0%`: in a completeness vocabulary `0%` states
    that everything required is missing, which is a strong and usually false claim about a scope
    nobody has scored yet. `absent` draws a HOLLOW dot so "no answer" does not become a fourth status
    colour to learn.
  - A `radiogroup`, not a tablist — one choice out of N, beside a surface that has its own real tab
    strip. Roving tabindex, arrows/Home/End move the selection.
  - `label` is a visible eyebrow AND the group's accessible name (`aria-labelledby`), so the two
    cannot drift apart the way a visible label plus a separate `aria-label` does.
  - ⚠ It is **not a filter bar**. It changes which stored layer the surface is reading and writing,
    not which rows pass. The ads console's `*ScopeBar` files answer the other question and were
    merged into `AdsFilterBar`; that bar was re-forked at least three times precisely because it
    never became one DS component, which is why this one starts here.
- **`DetailHeader` gains a `dense` form** — the same component as a one-row PAGE BAND: back link
  inline before the title, 48px, a bottom hairline instead of a bottom margin. New optional props:
  `dense` · `meta` (identity that travels with the title) · `status` (a live, non-clickable state
  region, kept apart from `actions`) · `backAsChild` (render the back control as the caller's own
  `<Link>`, the `Button asChild` idiom — a real anchor is the only back control that honours
  ⌘-click, middle-click and "Open in new tab").
  - **Non-breaking, and verified so:** with the new props omitted the DOM is unchanged, including
    not introducing the `.nds-detailhdr-right` wrapper unless `status` is passed. Its only consumer
    is the DS catalog.
  - Mirrored into `apps/factory` byte-identically — the file is one the fork-drift ratchet holds
    identical in both apps.
- Both are in the catalog (`/design-system`), and both are on `--nds-*` only.
- **Contrast, measured on the live frame:** the eyebrow labels first shipped on `--nds-text-3`
  (#7e8796) and measured **3.62:1** and **3.20:1** — that token clears the 3:1 ICON floor, not the
  4.5:1 TEXT floor. Moved to `--nds-text-2`; 16 of 16 text/graphic probes now pass their floor.
  `--nds-text-3` survives only on the `[+]` glyph and the hollow-dot ring, which are graphics.
## Account names — 2026-09-08

Account rows now stack below a 640px container width, keeping identity, scope chips, colour controls and actions readable at 390px. Hosts can name private verification accurately through `reconnectLabelForAccount`, or hold unavailable connectors without a dead button. Mirrored account styles also close Factory's missing account-style block.

`accountDisplayName` and `channelDisplayName` provide a shared name-only identity contract. `AccountSwitcher` and `AccountsPanel` never fall back to seller, connection, or advertising profile IDs, including legacy responses and accessible labels. Missing names are explicit and can be renamed. Scope chips no longer expose opaque marketplace/profile keys. Mirrored in Factory; pure regression tests cover opaque IDs and real names.

## Amazon Seller migration — 2026-09-08

`AccountsPanel` offers a primary replacement action for ENV-managed accounts when the host supplies reconnect. Amazon application-role grants are described without inventing OAuth scope counts, and the panel states that environment credentials remain active until reconnect succeeds. This supports both public website authorization and private-app self-authorization import. Mirrored in Factory.

## [GDS-4] — 2026-08-29 — The master sheet: a bounded sheet host, sheet cells, sheet validation

The Owner asked for "a proper grid where I can actually make changes cell by cell… the source of data… mapped,
converted, or directly pushed to multiple channels of a specific market". Designed in the DS, prototyped in the lab
(`#sheet`, a XAVIA fixture: 4 families, 38 colour × size variations, market IT); the approach and the open
questions are in `docs/2026-08-29-master-sheet-design.md`.

- **`GridSheet`** — the one bounded, virtualised page host (decision Q15): fills the viewport below its own top
  (or a `height` when embedded), compact by default, `NexusGrid fill` inside, `SHEET_GRID_OPTIONS` as the shared
  editing contract (Enter ↓ · Tab → · fill handle · clipboard · 200 undo steps), `GridSheetStatus` below.
- **Sheet cells** — `LongTextCell` (counter against the tightest channel cap), `ReadinessCell` (per channel × market:
  Ready · Missing · Errors · Live · id · Unlisted, issues on hover), `FollowsCell` (Follows master / Pinned).
- **Sheet validation** (`editors/sheet.ts`) — `sheetClassRules` → `.nds-cell-is-invalid` / `-warned` / `-inherited`
  (corner triangle + tint, never colour alone), `selectValidation` (strict lists WARN, never block),
  `lengthValidation`, `longTextEditor`, `sheetPasteProcessor` (header-matched paste). Tests beside it.
- **Measured in the browser:** a 5-digit EAN → saving → refused (red, reason, "1 refused" in the strip); corrected →
  saved, eBay readiness Errors → Live; a variation's Origin pinned from the parent's; Price · IT edit → Pinned;
  a parent title edit repaints every variation; Publish → Amazon · IT on two rows → "1 published · 1 refused" with
  the refused row's reason in its readiness cell. Conformance: `sheet` probed at compact (12/12 green).
- **A trap, recorded in GRID.md §9:** a value setter must mutate `params.data` synchronously — one that only
  scheduled React state handed the fake server the OLD value.

## [GDS-3.2] — 2026-08-29 — Identity chips; the checkbox column is first at every column load

Two things the Owner saw on the lab.

- **Chips, not columns.** The Ad Manager's campaign cell carries its marks as 20px squares — targeting A/M
  (filled), programme SP/SB/SD (outlined), each with a hover explanation — where the lab had spread them into
  a Type column. `IdentityChip` · `TargetingChip` · `ProgramChip` join the cell library (`.nds-cell-chip-*`, on
  `--nds-targeting-*` and the grid tokens, 20×20 · 11/800 filled · 9/800 outlined, `InfoTip` for the tip); the
  reporting scenarios use them and the Type column is gone.
- **The checkbox column is always first.** The engine only enforced it on a runtime pin; a column pinned in
  its DEFINITION (the reporting grid's Campaign) sat ahead of an unpinned selection column from the first
  render. `NexusGrid` now runs the rule on grid ready and on every `newColumnsLoaded` too — measured first in
  every selectable scenario, including the pinned-Campaign one.

## [GDS-3.1] — 2026-08-29 — The toolbar keeps its height when rows are selected

Reported by the Owner on the lab: ticking a row swapped the toolbar's search for the bulk actions and
the toolbar dropped 8px — `/products/next` did not, because its page stylesheet floored the cluster at
36px. Measured both: the page ALSO stepped 64.5 → 65 on every tick (a DS field is 35.5px, the floor 36).

- **`GridSelectionActions` · `SelectionLabel` · `SelectionNote` · `GridSearchSlot`** in `grid/toolbars` — the
  swap's two halves are DS pieces now; the page's `.selActions` / `.lbl` / `.reachNote` / `.searchField`
  rules and their container queries are deleted and `/products/next` and the lab use the same components.
- **One shared slot height** (`--nds-grid-toolbar-slot-h: 36px`): the search field and the cluster both sit
  on it, so the swap is exact by construction — measured **65 → 65 → 65** on both surfaces.

## [GDS-3] — 2026-08-29 — Every scenario rendered and MEASURED; the spec; the chrome guard

Phase 3 of the Grid Design System. Local, uncommitted until the Owner says so.

- **`/design/grid-lab?tab=gds`** — a third lab tab, rendered OUTSIDE the light-pinned console shell so both
  themes can be measured. Sixteen grids from frozen fixtures (`grid-lab/gdsFixtures.ts`, an in-memory SSRM
  datasource that pages, sorts, sinks blanks and caps a family at 10) cover the spec's §6: catalogue (SSRM tree,
  autoHeight + pager, selection swap, export) · family page · row grouping with aggregates · the editor in a
  modal (column-group strip, a matrix, pending → Apply with refusals) · a drawer · a tab panel · read-only
  reporting with totals · per-cell round trip (saving / saved / refused) · frozen-right actions · master/detail ·
  0 rows · 1 row · 10,000 rows · long text · loading skeleton · keyboard-only; and the five stated cases (saved
  views, viewports, screen readers, RTL/mobile out of scope, the ads console's local blindness).
  `window.__gdsProbe()` returns what every grid computed.
- **`design-system/grid/spec.json`** — the numbers: per-density row/header/thumb/pad, geometry, type, and the
  resolved light/dark colours.
- **`scripts/check-grid-chrome.mjs`** (`npm run grid:conformance`, in pre-push when :3000 answers, `--strict`
  otherwise): Playwright opens the tab and holds every scenario to the spec at compact/cozy/spacious × light/dark ×
  1440/1280-wide — **12 probes, ~20 assertions each, green.**
- **Two engine rules the runner found missing** (grid chrome lives in the engine): a pinned totals row is the
  HEADER's height — `NexusGrid` now supplies the `getRowHeight` unless the page brings its own (the inventory
  editor dropped its hand-rolled one); and rows are re-measured when the density changes (`resetRowHeights` + a
  pinned-data re-set — AG caches row heights and does not re-read a changed `getRowHeight` on its own).
- **`design-system/docs/GRID.md`** — the spec a new engineer builds a grid from: folder, decisions, tokens, density
  table, header chrome, cell types and the null rule, row kinds, selection/toolbar/footer, editing, row models and
  state, hosts, themes/a11y/locale/performance, empty/loading/error, guards. Every number in it is one the runner
  confirmed.
- **`/design-system`** catalog: a **Grid** section on `NexusGrid` (cozy, presets, totals, selection) above the
  retiring `DataGrid` one, linking to the lab.

**Migration:** none. Pages that hand `getRowHeight` keep it; pages with pinned rows and no function now get the
header-height totals row for free.

## [GDS-2] — 2026-08-29 — The grid becomes a system: `design-system/grid/`

Phase 2 of the Grid Design System (`docs/2026-08-28-grid-design-system-gds.md` §0c, §6). Local,
uncommitted until the Owner says so. **Both live grids re-measured identical** on every geometry
and colour after each step (expander x=178 · thumb x=209/56px · title x=276 · header 46 · row 85 ·
partition 13.8 · strip 30 · totals 46/700 · identity 344 · footer strip 10/14).

- **One folder, the Owner's five-layer layout.** `patterns/workspace-grid/engine/` → `design-system/grid/`
  (`NexusGrid.tsx`, `theme/`, `modules.ts`, `renderers/`, `editors/`, `columns/`, `toolbars/`, `hosts/`,
  `filters/`, `hooks/`, `sortValues.ts`), one barrel `@/design-system/grid`. The products-page datasource
  and server contract moved OUT to `app/products/next/` (they were page code inside the engine).
  `AgWorkspaceGrid` — the props-compatibility spike — is deleted; the parity lab's AG panel is now
  `NexusGrid` with the fixture projected to `ColDef[]` (`grid-lab/LabNexusGrid.tsx`). `sortValues`
  moved in; the legacy `WorkspaceGrid` imports it from here until wave 3 retires it.
- **One density vocabulary.** `density: compact | cozy | spacious` + `rows: text | media` replace `size`
  (xs/sm/md/lg/xl). Row/header heights come from `tokens/grid.ts`; a modal FOLLOWS its page through
  `GridDensityProvider` (the inventory editor opened from a Cozy page is Cozy — verified). The theme
  carries no row height any more; `sm`/`xl` retired with zero consumers.
- **`Thumbnail` is a DS component** (`components/Thumbnail`, both apps, `nds-thumb-*` in
  `components.css`, additions hashed identical): lifted from the Tailwind grid-lens kit with its CDN
  sizing (Amazon `._SL{px}_`, Cloudinary transforms), fallback, skeleton and hover preview. The DS grid
  imports nothing from `app/_shared/grid-lens` any more.
- **The cell library** (`grid/renderers`, class namespace `.nds-cell-*`): `EmptyValue` (the dash —
  muted; a `title` ONLY on a measured zero), `NumericCell` (integer · money cents · money2 · **eur** ·
  percent · delta), `DateCell`, `BadgeCell` (Pill), `LockedCell`, `LinkCell`, `StockCell`, `DeltaChip`,
  `GroupCell`, `TagsCell`, `CoverageCell`, `ActionsCell`, `IdentityCell` (+ `SkuTag`, `ExpandButton`,
  `ExpandSlot`), and the `GridLoadingOverlay` (density-aware skeleton) / `GridNoRowsOverlay`. All
  memoised. `formatGridValue` is the pure core with a test per kind: **a `null` is never a `0`**.
- **Column presets** (`grid/columns/presets.ts`): `gridSelection()`, `integerColumn`, `moneyColumn`,
  `euroColumn`, `percentColumn`, `deltaColumn`, `dateColumn`, `statusColumn`, `textColumn`,
  `stockColumn`, `lockedColumn`, `holdColumn`, `actionsColumn`.
- **Editors** (`grid/editors`): `numericEditor()` (AG's, configured as the inventory editor had it),
  `textEditor()`, `SelectCellEditor` (a DS `Listbox` in a cell), and the per-cell **round-trip state
  machine** the ads bid/budget cells need — `CellSaveTracker` + `roundTripClassRules` + `saveCell`
  (`saving → saved | refused`; a refusal is a result that stays). Tested.
- **Toolbars and hosts**: `GridPager` (the DS pager, 50/100/200/500), `GridFooterStrip` + spacer,
  `GridDensityToggle`, `GridToolbar` re-exported; `GridCard` (page, a size container) and `GridPanel`
  (modal/drawer). `/products/next` and the editor use them.
- **`useGridState`** (Q4): last-used state auto-persisted to `nds-grid:<surface>:v1` on AG's
  `stateUpdated` + the page's `markDirty()`, restored on mount unless a server default view exists;
  named views unchanged. Verified: switch to Cozy → reload → Cozy. No legacy-key adapters (§0b).
- `MasterDetailModule` registered (9 sites in wave 1 need it).
- **Guards, wired into pre-push:** `check-grid-option-identity.mjs` (TS AST: no inline object/arrow on
  a `<NexusGrid>` option or handler — it caught the inventory editor's five and the feature lab's six
  on its first run), `check-grid-kit-ratchet.mjs` (the rebuild backlog may only shrink: DataGrid 71 ·
  grid-lens 60 · AdsDataGrid 56 · WorkspaceGrid 4 · TanStack 17 · raw `<table>` 194),
  `check-ds-gaps-append-only.mjs`, and a stylesheet pass in the AG boundary guard (no `.ag-*`,
  `.nds-ag-*`, `.nds-cell-*` or GDS host selectors outside `design-system/grid/`).
- `/products/next` page stylesheet: 31 cell classes deleted (the DS owns them); `density.ts` is
  three lines of vocabulary.

**Found and fixed on the way:** the cell library first used `.nds-grid-*` — the RETIRING DS
`DataGrid`'s own namespace (`.nds-grid-empty` is its 40px-padded empty state) — so `EmptyValue`
would have inherited that padding; the library is `.nds-cell-*` and the guard scopes `.nds-grid-*`
to the hosts. Also: BSD `sed -E` silently ignores `\b`, renaming nothing — a Python pass did it.

**Migration:** `size` → `density` + `rows` on `NexusGrid` (three call sites, all updated).
`@/design-system/patterns/workspace-grid/engine/*` → `@/design-system/grid`.

## [GDS-1] — 2026-08-28 — Grid tokens: the AG grid's colours and numbers become one table

Phase 1 of the Grid Design System (`docs/2026-08-28-grid-design-system-gds.md`). Local, uncommitted
until the Owner says so. **Zero visual change on the two live grids, by measurement** (below), plus
one intended fix.

- **`tokens/grid.ts`** (new, byte-identical in web and factory): 69 `--nds-grid-*` custom
  properties — surfaces, rules, type, the three density tiers (compact 28/52 · cozy 43/68 ·
  spacious 49/85 text/media rows; headers 28/38/46; thumbs 32/40/56), geometry (strip 30, footer
  row 48, selection column 43, identity 320, partition 2px × 30 %), controls, editing states
  (pending / refused / saving / delta / locked), overlays. Emitted through `css-vars.ts` into
  `tokens.css` and `tokens-global.css` (311 vars + 91 dark). The TypeScript numbers a page hands AG
  (`gridDensity`, `gridGeometry`) and the CSS the theme binds are the same objects.
- **Every colour is a semantic role** (`--nds-surface-*`, `--nds-border-*`, `--nds-text-*`,
  `--nds-primary`, status hues) — never a ramp step. `engine/theme.ts` now binds only grid tokens;
  `theme.vitest.test.ts` reads the EMITTED css and fails on any `--nds-grey-*` / `--nds-white` / hex.
  Before this the theme bound `--nds-white` / `--nds-grey-25/150/200` directly and claimed to be
  dark-aware; measured, none of those flip. **Dark mode now flips the grid** — verified in
  `/design/grid-lab` with the shell pin lifted: ground `#18263b`, text `#e7ebf1`, rules `#26323f`.
- 🔴 **Two guards caught two real errors in this change before it shipped.** `check-dark-alias-scope`:
  a `var(X)` alias resolves where it is DECLARED, so the 37 colour aliases had to be re-declared in
  `.dark` (`gridVarsDark`) — "derives from a semantic token" is not enough on its own.
  `check-shell-pin-fresh`: the same 37 must be pinned inside `.h10-shell` (`shared-shell.css`,
  generated from the `.dark` block) or a light console would inherit dark literals.
- `engine/ag-grid.css` speaks grid tokens only; the four `nds-ag-nexus` colour overrides are gone
  (the theme binds the same roles). `NexusGrid` reads its tiers from `gridDensity` and stamps
  `--nds-grid-header-h` on its wrapper. `/products/next` (`density.ts`, `InventoryGrid`,
  `ProductsNextClient`, `styles.module.css`) reads every grid number and editing colour from the
  table; no bare `48`, `43`, `320`, `30` or `#fff` remains.
- **Intended fix:** the header partition is now `calc(var(--nds-grid-header-h) * 0.3)` — 30 % of
  the HEADER ROW. Quartz's `30%` was 30 % of the CELL, so the inventory editor's two cells that span
  the column-group strip drew 22.8px marks beside 13.8px ones. Now 13.8 everywhere (measured).
- **Factory:** its `tokens.css` was AHEAD of its own `css-vars.ts` (hand-edited; the generator
  reported it stale). Converged: `--nds-warning-border` and the dark tone/link roles ported into
  `css-vars.ts`, `--nds-fchip-on-bg` and `--nds-pill-neutral-fg` (`#6b7480` → `var(--nds-text-2)`)
  aligned with web, then regenerated — so factory's tokens are generator-owned again.

**Measured before/after** (`/products/next` Spacious, 1728×962, and the inventory editor):
header 46 · row 85 · partition 2 × 13.8 · header `#3a4452` · cell `#1c2530` 13px/500 · row rule
`#e6e9ee` · header rule `#d8dde4` · hover `#f7f9fb` · selected `#eef5ff` · checkbox 16 · selection
column 43 · thumb 56 · strip 30 `#eef1f5` 11px/700 · totals row 46/700 · identity 344 · locked
`#626c7b` — identical on every value except the spanning-cell partition above.

**Migration:** none. `size` on `NexusGrid` is unchanged (the `density` API is Phase 2). New names only.

## [9.3-css] — 2026-08-24 — The design system is loaded once, for the whole app

Until now the DS stylesheets arrived only where an individual file imported them:
`primitives.css` reached 46 files and **`a11y.css` reached one**. A DS component rendered
unstyled on any route where nothing happened to pull its sheet in — `.nds-btn` did not
resolve on `/design` at all. That is styling by coincidence of import graph, and it blocked
every remaining 9.3 tranche (`Button` alone is 205 files needing `primitives.css`).

- **`app/layout.tsx` now imports** `tokens-global.css` → `primitives.css` → `components.css`
  → `patterns.css` → `a11y.css`. **Order is the cascade** in this system — `a11y.css` last so
  its focus and reduced-motion rules win. Do not reorder.
- **`tokens.css` is now generated in two variants** from the one source (`tokens/css-vars.ts`):
  the full file, unchanged, for the 202 pages that opt in; and `tokens-global.css`, which is
  the same **minus the 11 contested platform aliases**, for the root layout.
- **Why withhold them:** publishing `--text-primary` app-wide as a colour would make Tailwind's
  `rgb(var(--text-primary) / <alpha-value>)` resolve to `rgb(#1c2530)` — invalid — and kill the
  utilities behind 636 files. **Phase 9.0b is what made this possible**, by removing the DS's
  own dependence on those names.
- `token-guard`'s `HEX_ALLOW` now covers both generated token files; `tokens:check` validates
  both.

**Verified** on `/sync-logs` and `/dashboard`, routes that import nothing themselves:
`.nds-btn` resolves (`padding: 7px 13px`, `radius: 8px`), and the DS `focus-visible` +
reduced-motion rules are present for the first time.

### 🔴 Found while verifying (pre-existing, not caused here)

The app's semantic Tailwind utilities are **dead wherever DS `tokens.css` is loaded**. Measured
on real elements on `/dashboard/overview`: `.text-secondary` computes `rgb(0,0,0)` instead of
slate-600, `.border-default` computes black, `.bg-card` is transparent. Same mechanism as 9.0b
in mirror image — the app reading the DS's colour tokens rather than the DS reading the app's
channel tokens. `tailwind.config.ts` records that these utilities replaced 6,485 raw
`text-slate-400` and 6,547 invisible borders; that migration is inert on those routes.
Confirmed pre-existing by re-measuring with the new layout imports removed. Full account and
proposed fix in `docs/PHASE-9-3-DUPLICATE-CONCEPTS.md` §3b.

## [9.3-t2] — 2026-08-24 — Card, EmptyState, Spinner, ProgressBar collapse onto the DS

Four more of the twelve duplicate concepts retired. `components/ui/{Card,EmptyState,Spinner,
ProgressBar}` are now adapters over the DS components, legacy APIs kept verbatim so no call
site changed.

### Lifted into the DS (capabilities, not shims)

- **`Card.description`** — a sub-line under the header title. 105 call sites wanted one, and
  the duplicate `components/ui/Card` was the only way to get it. Renders as a stacked
  title/description block; the 23 existing headed cards keep byte-identical markup because the
  stack only applies when `description` is passed.
- **`Card.padded` now reaches the BODY of a headed card.** It previously applied only to
  headerless cards, so a headed card always got 16px — which is why 17 charts and tables kept
  the legacy component. `padded={false}` → `.nds-card-body.flush`. No existing DS caller
  passes both props, so nothing shifts.

### Kept OUT of the DS (deliberately)

`Spinner.tone` / `Spinner.label` and `ProgressBar.label` / `showCount` / `showPercent` stay in
the adapters. Each has a single caller — `app/design/page.tsx`, the legacy showcase 9.7
deletes — and the DS's own answer to "spinner with a word beside it" is composition, not a
prop. Every production call site was already using the DS `Spinner`/`ProgressBar` directly.

### 🔴 Adapters now carry their own stylesheet imports

The DS stylesheets are **not** loaded app-wide: `primitives.css` is imported by 46 files,
`a11y.css` by **one**. Measured on `/design`, `.nds-card` resolves but `.nds-btn` does
not. This bit the `EmptyState` adapter directly — it renders a DS `Button`, which came out as
unstyled black text on 55 of its 56 pages until caught in review. Each adapter now imports the
stylesheets its component needs, as `AccountSwitcher` already did. Next dedupes them.

The real fix is loading the DS stylesheets once, app-wide, which **9.0b is what makes possible**
— `tokens.css` can now be split into the `--nds-*` tiers (safe globally) and the platform-alias
tier (opt-in, and a `:root` race with `globals.css` if loaded). It should land before the
`Button` tranche, which is 205 files needing `primitives.css`. See
`docs/PHASE-9-3-DUPLICATE-CONCEPTS.md` §3b.

**Migration:** none. No component API changed; `Card` and `EmptyState` render the DS look on
201 files that previously rendered bespoke Tailwind.

## [9.0b] — 2026-08-24 — 285 component declarations were being discarded by the browser

The DS published `--text-*` / `--surface-*` / `--border-*` as **colours**; `globals.css` and
`ads.css` define the same names as **RGB channels** (Tailwind composes them as
`rgb(var(--x) / <alpha-value>)`). Custom properties resolve from the nearest defining
**ancestor**, not by source order, so inside `.h10-shell` those shadowed the DS's and
`background: var(--surface-card)` became `background: 255 255 255` — invalid at
computed-value time, silently dropped. **285 declarations across nearly every component were
dead on every ads page**: 138 `color`, 79 `border`, 63 `background`, 3 `box-shadow`.

- **DS stylesheets now consume the DS-owned `--nds-*` tier only** — 394 substitutions
  (`primitives` 100, `components` 226, `patterns` 68). Value-preserving at `:root`; a fix
  inside the shell, where 6 of 6 sampled tokens went from `rgba(0,0,0,0)` to a real colour.
- **`token-guard` check D** bans the whole platform-alias tier inside DS stylesheets.
  Reports every alias on a line, not just the first.
- **New token `--nds-info-strong`.** The info tone had `soft` and `line` but no `strong`, so
  `--status-info-strong` reached past the semantic tier to `--nds-blue-700` — a numbered ramp,
  which check B bans. The alias now points at the new token so the two cannot drift.
- **The alias tier is KEPT, not deleted** (the plan said delete). Only 11 of 25 names are
  contested; the other 14 are DS-only and app CSS depends on them — `reporting.css` alone has
  47 uses. Deleting would have broken ~70 app declarations to fix what check D already
  prevents. `css-vars.ts` records the reason and the rule for adding to it.
- **`/products/next` fixed:** it pinned nine aliases to real colours but used
  `--text-disabled` and `--text-link` without pinning them, so both were dropped — the
  "Manage inventory" link did not render as a link and the sort chevron was not muted.
- **`GOVERNANCE.md` corrected.** Its tier model instructed components to consume the very
  tier that was silently failing. Now four tiers, tier 4 marked app-only.

**Migration:** none for callers — no component API changed. Expect ads surfaces to gain
borders, backgrounds and a real three-ink text hierarchy where declarations previously
vanished. Full account: `docs/PHASE-9-0B-TOKEN-FORM.md`.

## [CONFORMANCE] — 2026-08-24 — The DS's own two guards go green, and get enforced

`tools/token-guard.mjs` and `tools/api-guard.mjs` both shipped with the system and
both sat **unwired** — so every push measured the app's conformance to the DS while
nothing measured the DS's conformance to itself. Wired into `.githooks/pre-push` in
this entry; they were red when wired (55 token violations, 4 barrel gaps) and are
cleared here, because a gate is only honest once the tree passes it.

### Token-value changes (these restyle the app)

- **`.dark` gained the tone + link roles**: `--nds-success-strong`, `--nds-warning-strong`,
  `--nds-danger-strong`, `--nds-text-link`. The light values measured **2.94:1–3.18:1**
  on the dark canvas — below AA everywhere they were used, not just where someone had
  noticed. `components.css` had been patching this per-component with hex overrides on
  `.nds-acct*`; those are deleted, so any component now inherits the AA value instead
  of the sub-AA one. **Migration:** none — strictly a contrast improvement, dark only.
- **Tooltip inks are tokens and theme-invariant**: `--nds-tooltip-light-{bg,fg,fg-2,border}`
  and `--nds-tip-{bg,fg}`. The values they replace were foreign Tailwind slate hexes
  (`#1e293b` / `#e2e8f0` / `#28313d`) hardcoded in `primitives.css`; snapped onto the
  nearest H10 ramp step, max delta 4/255 per channel. They point at raw ramps, which
  `.dark` never redefines, so a tip keeps its own contrast rather than inverting.
- **`.nds-burn-tip` painted transparent, not white.** It read
  `var(--surface-raised, #fff)` — but `--surface-raised` IS defined app-wide, by
  globals.css and ads.css, as **RGB channels** (`255 255 255`). The substitution produced
  `background: 255 255 255`, invalid at computed-value time, and a `var()` fallback covers
  an *undefined* variable, never an invalid one. Now reads `var(--nds-surface-raised)` —
  DS-owned, a real colour in both themes. **Deliberately NOT fixed by aliasing
  `--surface-raised` in tokens.css**: that would have broken the reverse case,
  `rgb(var(--surface-raised))` in `reporting.css`, on the pages that load both.

### The DS no longer depends on the consuming app's Tailwind build

`ToolbarButton`, `ToolbarDivider` and `ColumnGroupModal` were styled with Tailwind
utilities. `apps/web/tailwind.config.ts` scans `./src/pages`, `./src/components` and
`./src/app` — **never `./src/design-system`** — so those utilities only reached a build
when some other file happened to use the same class. The ToolbarButton badge's arbitrary
values (`-right-0.5`, `min-w-[14px]`, `text-[9px]`) were emitted **zero times**: it was
mis-rendered wherever it shipped, and `ToolbarDivider` was an invisible dimensionless div.

Rewritten onto `.nds-tbtn*` / `.nds-tdivider` / `.nds-cgm-*` + tokens. Every
state (hover / pressed / disabled) is now CSS keyed off `:hover`, `[aria-pressed]` and
`:disabled`, so the visual cannot drift from the a11y tree. ColumnGroupModal's eleven
Tailwind dot hues collapse onto the DS palette via `[data-color]`; an unknown key falls
through to the neutral dot. **No content-glob was added** — the DS depends on nothing
outside itself, which is the point.

### Other

- `--nds-blue-600` × 6 in `components.css` → `var(--color-primary)` (value-identical).
- `ACCOUNT_COLORS` moved to `tokens/colors.ts` as `accountIdentity`; chart inks to
  `chart`. Both keep their exact hexes — `ChannelConnection.accountColor` **persists**
  these strings, so snapping one onto a ramp step would orphan stored accounts.
- Barrels: `LegacyTagTone` (primitives), `ShellSubItem` / `ShellNavGroup` / `ShellNavEntry`
  (patterns) are now re-exported — a consumer can name what `AppShellProps` hands it.
- `token-guard` itself is now **block-comment aware**. Its old per-line heuristic only saw
  the first line of a `/* … */` block, so prose *explaining* why an idiom is banned
  (Button.tsx's note on hand-rolled `!bg-red-600` overrides) counted as a violation — the
  guard was pressuring authors to delete the explanation. Negative-tested: real hex, ramp
  and Tailwind-palette violations in code still fail it.

## [DRAWER-WIDTH] — 2026-07-10 — Drawer width + subtitle props (EFX P6)

- **`Drawer` gained `width`** (number = px, or any CSS length; default stays the
  stylesheet's 420px, `max-width: 100%` still applies) **and `subtitle`** (small
  line under the title — new `.nds-drawer-ht` / `.st` in components.css,
  token-clean). Both optional; existing callers unchanged. First consumer: the
  eBay flat-file images drawer (840px).

## [ZERO-NATIVE] — 2026-07-04 — Listbox + DateField (Wave 1 conformance gap-fill)

- **`Listbox`** (`components/Listbox.tsx`) — plain single-select styled dropdown
  (button trigger in the Select box skin + the Combobox popover, no typeahead).
  The zero-native-control replacement for the `Select` primitive, which styles a
  native `<select>` and still opens the OS option list. New pages must use
  Listbox; the DS-conformance ratchet (scripts/ds-conformance-guard.mjs) bans
  new native selects in app code.
- **`DateField`** (`components/DateField.tsx`) — single-date calendar popover
  replacing native `<input type="date">` (same ban). Reuses the DateRangePicker
  month-grid vocabulary; min/max + clearable.
- No changes to existing components or tokens.

## [PREFERENCES] — 2026-06-28 — PreferencesModal pattern (two-panel "Customise") + DataGrid sticky-right

- **`PreferencesModal`** (`patterns/PreferencesModal.tsx`) — the two-panel grid
  Customise dialog ported to the DS from the live /products workspace. Left:
  optional rows-per-page · sticky first/last column · optional sort · a
  `workspaceSlot`; right: every column with a drag handle + DS `Toggle` (locked
  columns disabled). Draft-then-Save (atomic), Reset to defaults. Pure DS — built
  on `Modal` + `Button` + `Toggle`, no app i18n/utils. Optional sections collapse
  on empty option lists. Token-clean `.nds-prefs*`. Title defaults to "Customise".
- **`DataGrid` gained `stickyRight`** on `Column` — pins a column to the right
  edge (offsets stack, like sticky-left), with a left edge-shadow. Lets the
  Customise "Pin last column" toggle actually pin the trailing actions column.
  Additive; existing grids unaffected.
- Recorded in the patterns barrel + catalog (Builder & ColumnCustomizer →
  PreferencesModal). First consumer: `/products/next` Customise button.

## [GRIDTOOLBAR] — 2026-06-28 — GridToolbar pattern + grid-card wrapper (Ad-Manager toolbar)

- **`GridToolbar`** (`patterns/GridToolbar.tsx`) — the Ad-Manager `.h10-am-toolbar`
  row as a reusable DS pattern: `count` (left) + left-action `children` + flexible
  spacer + `right` actions. Token-clean `.nds-toolbar` (count `.cnt`, bold
  numbers, `.grow` spacer).
- **`.nds-gridcard`** wrapper — seats the toolbar inside the grid card above a
  `DataGrid` (toolbar gets a bottom divider; the inner `.nds-grid-wrap` drops
  its own border + radius), matching the campaigns page's one-card layout.
- Recorded in the patterns barrel + catalog (Filters & action bars → GridToolbar).
  First consumer: `/products/next` (count · Customise · Export · density · Live).

## [FILTERBAR] — 2026-06-28 — Config-driven FilterBar pattern (one bar for every grid)

The declarative filter bar the grid workspaces were missing — so feature pages
(products, listings, fulfillment, pricing…) own *configuration*, never filter-bar UI.

- **`FilterBar`** (`patterns/FilterBar.tsx`) — pass a `dimensions: FilterDimension[]`
  array; the bar renders the collapsible Ad-Manager panel (built on `FilterPanel`)
  with the right control per dimension: `multiselect` → `MultiSelect`, `select` →
  `Combobox`, `range` → a min/max field (optional €/% addon), `toggle` → `Toggle`.
  Options accept an optional facet `count`. Reproduces the campaigns-page
  `.h10-am-fpanel` through DS tokens. First consumer: `/products/next`.
- **`FilterPanel` gained `resetLabel` + `resetDisabled`** (additive) — lets the
  footer read **"Clear"** and disable when no filters are active, matching the
  Ad Manager. Existing consumers default to "Reset", unchanged.
- **New CSS** — `.nds-range*` (min/max field; input border uses
  `--border-strong` = the campaigns input border exactly) + `.nds-ms-count`
  (muted facet count after an option label). All semantic-token-clean; `token-guard`
  + `api-guard` green. Rendered in the catalog under Filters → FilterBar.
- **Known follow-up:** a token-reconciliation pass to lock the remaining DS↔campaigns
  drift (panel border `#d8dde4`→`#d6dbe2`, multiselect border, grid greys) is tracked
  separately — values, not structure.

## [DS-HARDEN] — 2026-06-27 — Consistency & hardening: semantic tokens + generated CSS + one API

The DS made internally consistent and self-truthful — no new colour values, a
consistency pass. Full map in `docs/AUDIT.md`; design at
`docs/superpowers/specs/2026-06-27-design-system-consistency-hardening-design.md`.

- **Platform-semantic alias layer is now LIVE.** Added the platform's semantic
  names — `--text-*`, `--surface-*`, `--border-*`,
  `--status-{success,warning,danger,info}-{soft,line,strong}`, `--color-primary`
  (+`-soft`) — as **value-preserving aliases** over the existing `--nds-*` roles,
  and repointed **every** component CSS rule onto them (the ~13 raw-ramp reaches
  in Tag/Toggle/Tooltip/Skeleton/DataGrid/AppShell are gone). `--nds-*` is now
  strictly the raw ramp + DS-only component-token tier underneath. No pixels move
  — the alias values are identical, so the catalog screenshot-diff is a no-op.
  `/marketing/ads` keeps reading `--nds-*` directly and is unaffected.
- **`tokens.css` is GENERATED from TypeScript.** `tokens/css-vars.ts` (hex
  sourced once from `tokens/colors.ts`) is the single source; new
  `tools/generate-tokens-css.ts` emits the `:root{}` + `.dark{}` blocks.
  `npm run tokens:gen` writes the stylesheet; **`npm run tokens:check`** is the CI
  guard that fails on staleness. Closes the old "TS generates CSS" claim that was
  previously hand-mirrored — drift is now structurally impossible.
- **API harmonized onto one `Tone` vocabulary.** `type Tone = 'neutral' | 'info'
  | 'success' | 'warning' | 'danger'` (+ `TONES`), applied via a `tone` prop to
  **Pill** (`status` `ok/warn/arch/err` → `tone` `success/warning/neutral/danger`),
  **Tag** (`positive` → `success`), **Toast** + **Banner** (`error` → `danger`;
  `variant` kept as a deprecated alias on Banner for the untouchable
  `EbayImportWizard`). **Button** keeps `variant` (`primary/secondary/ghost`) —
  the emphasis axis, deliberately distinct from tone.
- **Badge corrected to its real meaning.** `BadgeTone = sp|sd|sb|auto|manual`
  was never a tone — it's the **ad-program** axis. Renamed to `program: AdProgram`.
- **Types + sizing exported and standardized.** Every component now re-exports its
  public Props via the barrel (incl. previously-leaking `KbdProps`, `PillProps`,
  `TagProps`, and Toast's `ToastApi`). New shared `Size = sm|md|lg|xl`
  (`primitives/size.ts`); Spinner's numeric `size` is the documented exception.
- **Outliers conformed.** `TagInput` rebuilt onto `.nds-taginput*` + semantic
  tokens (dropping the raw Tailwind palette + hand-rolled `dark:` + `@/lib/utils`),
  props unchanged so its two untouchable consumers need no edits. `ImageUpload`
  CSS repointed onto the semantic aliases.
- **Guardrails extended.** `tools/token-guard.mjs` (raw-hex ban across
  primitives/components/patterns/styles) stays green; the generator's
  `tokens:check` guards TS↔CSS sync. The consistency contract (no raw ramp in
  component CSS, no raw Tailwind palette in `.tsx`, barrel-export completeness) is
  documented in `docs/AUDIT.md` + `docs/GOVERNANCE.md` and enforced by review,
  with a `tools/api-guard.mjs` lint planned.

## [P5.1] — 2026-06-23 — Tag primitive (neutral / semantic chip)

- **`Tag`** (`primitives/Tag.tsx` + `.nds-tag` in `styles/primitives.css`) — the
  generic inline label chip the console was missing. `Pill` encodes entity *status*
  (Active/Paused/Archived/Error) and `Badge` encodes the ad *program* (SP/SD/SB/Auto/
  Manual); `Tag` covers everything else you label inline. Five tones — `neutral` ·
  `info` · `positive` · `warning` · `danger` — all from existing tokens. First
  consumer: the rebuilt Suggestions page (entity type, marketplace, proposed-action
  sentiment); reused by the upcoming triage filters/metrics. Additive — no other changes.

## [P4.1] — 2026-06-23 — ImageUpload component

- **`ImageUpload`** (`components/ImageUpload.tsx` + `.nds-imgup-*` in
  `styles/components.css`) — a reusable image dropzone: drag-drop + click, live
  preview with remove, a criteria panel, and client-side format / size / minimum-
  dimension validation. Platform-agnostic — the caller passes `onUpload(file) =>
  Promise<url>` (wire to any asset/DAM endpoint) plus optional `onSelectFromAssets`
  for a DAM browse. First consumer: the Guided builder's Sponsored Brand creative
  (logo + custom image, wired to `/api/assets/upload`); reusable for product
  images, A+ modules, etc. Additive — no token/primitive changes.

## [ADS-CB] — 2026-06-23 — Campaign-builder shared blocks (Guided)

- New shared ads-builder components in `marketing/ads/_shared/`, recorded in the
  ads inventory (study 00 §7):
  - **`CampaignTypeSelect`** (+ co-located `.css`) — the SP / SB / SD multi-select
    cards (ad-format mocks + Amazon copy; `disabled` keys render a "Soon" pill).
    The canonical building block for any builder spanning ad formats.
  - **`HarvestRules`** — the Keyword Harvesting / Negative Targeting matrix +
    collapsible Performance Criteria, on the shared rule model (`RulesConfig` /
    `RuleRowSel`). (SP Super Wizard's `LaunchStep` keeps an inline twin for now —
    flagged as a dedupe candidate; model + engine are already shared.)
- These power the new **Guided** builder (multi-format SP+SB+SD), which otherwise
  reuses existing shared blocks (`BidStrategy`, `KeywordTargetingPanel`,
  `ProductSelection`, the `RuleControlPanel` canvas, `PerformanceCriteria`). No DS
  primitive/token changes; additive only.

## [P5.1a] — 2026-06-22 — AppShell: collapsible nav groups

- `AppShell` gains collapsible nav **groups** (`ShellNavGroup` — icon + label +
  sub-items + chevron; auto-opens if a child is active or `defaultOpen`),
  matching the H10 `AdsSidebar`'s AMC / Reporting expandable sections. Flat items
  and groups coexist; sub-items hide when the rail is collapsed; the active
  sub-item gets the primary treatment.
- Catalog demos a "Reporting" group (Overview / Brand metrics [active] / AMC
  audiences). Self-verified @2x (rail expanded). The sidebar now fully matches
  the ads rail. (Follow-up enhancement to the Phase 5 AppShell.)

## [P8] — 2026-06-22 — Studies hub (Phase 8 complete)

- The research hub is established: framework (`studies/README` + `_TEMPLATE`) +
  the foundational studies (`00-ads-inventory`, `01-color-drift`,
  `02-contrast-audit`) + the **exemplar feature dossier `03-ads-campaigns`** —
  which maps the ads cockpit onto the DS (that mapping *is* the Phase-9 migration
  checklist for `/marketing/ads`) and sketches cross-platform parity + the
  automation roadmap. Copy `_TEMPLATE.md` for each next feature.
- Additive docs; committed locally. Next: **Phase 9 — migration** (the gated
  `ads.css`→token rewrite + `.h10-*`→neutral rename + rollout) — needs the
  unblocked tree + healthy dev server + the screenshot harness.

## [P7] — 2026-06-22 — Governance hardening + guardrails (Phase 7 complete)

- `tools/token-guard.mjs` — drift guard: fails on raw hex in shipped DS code
  (primitives/components/patterns/styles; `tokens.css` excepted). **Passes today**
  — the whole system is tokenized. `tools/README.md` documents it + the
  visual-regression process (`catalog/verify.mjs` + baseline diff).
- `docs/GOVERNANCE.md` gains a **Guardrails** section (token-guard, visual
  regression, the contrast rule). CODEOWNERS deferred for a solo operator.
- Additive (scripts + docs); committed locally — push still queued behind the
  concurrent `SpSuperWizard.tsx` error. Next: Phase 8 (studies hub), 9 (migration).

## [P6] — 2026-06-22 — A11y · i18n · content & data standards (Phase 6 complete)

- **A11y:** `styles/a11y.css` (prefers-reduced-motion neutralizes DS animations +
  transitions; focus-visible baseline). Esc-to-close added to `MultiSelect` +
  `Combobox`. `docs/ACCESSIBILITY.md` documents focus / keyboard / ARIA / motion /
  contrast (ARIA roles + states were already applied across components).
- **Contrast:** `studies/02-contrast-audit.md` — WCAG AA ratios for the key token
  pairs; `--nds-text-3` (~3.2:1) flagged secondary/large-only (body uses
  `--nds-text-2`, 5.9:1); primary passes AA (~4.8:1). H10 values kept; usage rule
  documented for the Phase 7 lint.
- **Content/data:** canonical formatters in `lib/format.ts` (cents-based money,
  fraction `pct`, fixed `en-IE`/`en-GB` locales → no hydration drift),
  consolidating the duplicated ads `format.ts`. `docs/CONTENT.md` (English-UI /
  Italian-content stance, iconography, voice).
- `tsc` clean. Next: Phase 7 (governance lint + visual-regression CI).

## [P5.3] — 2026-06-22 — Builder framework + ColumnCustomizer (Phase 5 complete)

- `Builder` (full-screen wizard: top bar close + title + primary action, scroll-spy
  left nav, scrolling sections; portal + Esc) — the spine for rule/goal/campaign
  builders. `ColumnCustomizer` (column visibility + up/down reorder inside a
  Modal; locked columns; draft-then-Apply).
- **Phase 5 COMPLETE — 8 patterns:** AppShell, PageHeader, DetailHeader,
  FilterPanel, BulkActionBar, EditModeBar, Builder, ColumnCustomizer. All
  self-verified @2x. The live-WIP ads builders (`_rank`, budget) fold in during
  the migration once committed. Next: Phase 6 (a11y / i18n).

## [P5.2] — 2026-06-22 — Patterns wave 2: FilterPanel · BulkActionBar · EditModeBar

- `FilterPanel` (`.h10-am-fpanel`: collapsible, presets row, responsive 6→3→2
  col field grid via `FilterField`, reset/apply footer; DS controls fill their
  cells; orphan-margin balanced when collapsed). `BulkActionBar` (sticky
  "N selected" + actions + Clear; renders nothing at 0). `EditModeBar` (sticky
  discard/apply for unsaved edits). Shared `.nds-actionbar`.
- Catalog Filters section dog-foods them (FilterPanel with MultiSelect / Combobox
  / Select / €-% inputs). `tsc` clean; self-verified @2x (fields fill cells; sticky bars).

## [P5.1] — 2026-06-22 — Patterns wave 1: AppShell · PageHeader · DetailHeader

- First organisms in `patterns/` (+ `styles/patterns.css`): `AppShell` (H10 rail
  — 66px icon rail hover-expands to 248px; brand, nav items with active state +
  count badge, footer; fills its parent so the app layout supplies the height),
  `PageHeader` (eyebrow + title + subtitle + actions), `DetailHeader` (back link
  + badge + title + actions). The shell composes the headers + primitives.
- Catalog Patterns section: headers inline + AppShell in a contained 360px
  preview. Self-verified @2x. `tsc` clean.
- Remaining Phase 5: FilterPanel, BulkActionBar, EditModeBar, ColumnCustomizer,
  the Builder framework (full-screen wizard + scroll-spy).

## [P4.6] — 2026-06-22 — DataGrid + Phase 4 complete

- `DataGrid<T>` (`.h10-am-grid`): generic columns (render / align / sortable /
  sortValue / sticky / width / total), click-to-sort headers with arrows, row
  selection + select-all (indeterminate), sticky header, pinned left columns
  (accumulated offsets), a sticky totals row, and an empty state. Catalog
  dog-foods it (Badge/Pill cells, sortable metrics, totals, selection).
- **Phase 4 COMPLETE — 17 composites + `useClickAway`.** `tsc` clean;
  self-verified @2x. Next: Phase 5 (patterns — AppShell / PageHeader / Builder).

## [P4.5] — 2026-06-22 — Components wave 5: charts (PerformanceGraph · Heatmap)

- `PerformanceGraph` (Recharts `ComposedChart` — dual independent left/right
  axes, two line series, tokenized grid/axes via the TS token values, custom
  tooltip + legend). `Heatmap` (7×24 intensity grid, cell opacity scales with
  value/max; column labels).
- Catalog Charts section uses **deterministic** sample data (Math.sin, no random)
  so SSR matches the client; harness captures `[data-cat="charts"]`.
- Self-verified @2x: dual-axis lines + scaling, heatmap evening-peak gradient.
  `tsc` clean. Only the `DataGrid` remains in Phase 4.

## [P4.4] — 2026-06-22 — Components wave 4 (DateRangePicker · MetricStrip · HoverCard)

- `DateRangePicker` (`.h10-dp` — dual-month calendar + preset rail; two-click
  range select, future-disabled, today ring, en-GB format). `MetricStrip` (KPI
  tiles, auto-fit grid, up/down delta). `HoverCard` (rich hover panel on a light
  surface). All reuse `useClickAway` / token styles.
- Catalog dog-foods them; harness opens the date popover + hovers the card.
- `tsc` clean; self-verified @2x — calendar range highlight + today ring,
  MetricStrip deltas, HoverCard. Date popover opens left-aligned so a mid-content
  trigger doesn't clip (a top-right header can add right-align later).

## [P4.3] — 2026-06-22 — Components wave 3 (Toast · MultiSelect · Combobox)

- `Toast` system: `ToastProvider` + `useToast()` + a portaled bottom-center
  viewport (info/success/error, auto-dismiss). `MultiSelect` (`.h10-ms` checkbox
  dropdown — All / N-selected + Select-all with indeterminate). `Combobox`
  (`.h10-combo` typeahead — filter + pick). Shared `useClickAway` hook (promoted
  out of FilterDropdown).
- Catalog dog-foods them (MultiSelect + Combobox + a self-contained Toast demo);
  harness opens + captures each popover and the toast.
- `tsc` clean; self-verified @2x (MultiSelect indeterminate / Combobox / Toast).
  Fixed a `Toast` SSR hydration mismatch — the always-present viewport is now
  mounted-guarded so the first client render matches the server.

## [P4.2] — 2026-06-22 — Components wave 2: overlays (Modal · Drawer · Menu)

- Portal-based overlays tokenized to H10: `Modal` (`.h10-modal` — title/subtitle/X,
  bordered scroll body, right-aligned footer; sizes sm/md/lg; Esc + backdrop
  close), `Drawer` (right slide-over; Esc + backdrop close), `Menu` (`.h10-menu`
  anchored dropdown; outside-click close; disabled items).
- Catalog dog-foods them (interactive open buttons + a Menu); the harness opens
  each and screenshots the portaled element.
- Self-verified @2x: Modal, Drawer, Menu all match the H10 look. `tsc` clean.

## [P4.1] — 2026-06-22 — Components wave 1 (Card · EmptyState · Tabs · Pagination · ProgressBar)

- First composite components in `components/` + `styles/components.css`
  (`.nds-*`): `Card` (panel + optional header/action slot), `EmptyState`
  (icon + title + description + CTA), `Tabs` (underline indicator, controlled),
  `Pagination` (windowed page list with ellipses + prev/next), `ProgressBar`
  (determinate + indeterminate).
- Catalog gains a Components section that dog-foods them (interactive Tabs +
  Pagination); harness captures `[data-cat="components"]`.
- `tsc` clean. Self-verified @2x (Card / EmptyState / Tabs / Pagination / Progress).

## [P3.3] — 2026-06-22 — Primitives wave 3 + Phase 3 complete

- Final primitives, tokenized to the H10 spec: `Radio` (accent native),
  `RadioCard` (`.h10-radio-card`; selected = primary border + wash), `Tooltip`
  (CSS hover, `.h10-tip` dark bubble + arrow), `Spinner` (`h10spin` ring),
  `Skeleton` (`.skb` shimmer), `Kbd`, `Divider`. Appended to `primitives.css`;
  `primitives/icons/README` documents the Lucide convention.
- **Phase 3 complete: 14 primitives** — Button · Pill · Badge · Input · Select ·
  Checkbox · Toggle · Radio · RadioCard · Tooltip · Spinner · Skeleton · Kbd ·
  Divider. All self-verified @2x vs the H10 look in the catalog.
- Deferred to Phase 4 (composite): searchable/portal MultiSelect + Combobox, the
  adaptive InfoTip; custom builder-icons lift to the migration.

## [P3.2] — 2026-06-22 — Primitives wave 2 (Input · Select · Checkbox · Toggle)

- Form controls tokenized to the H10 spec: `Input` (plain / leading-icon /
  `€`-prefix / `%`-suffix via the `.h10-am-search` + `.mmin` field pattern),
  `Select` (styled native + chevron, `.h10-fsel`), `Checkbox` (accent-tinted
  native), `Toggle` (`role="switch"`, `.h10-toggle` 30×17 with sliding knob).
- Appended `.nds-field/select/check/toggle` to `styles/primitives.css`;
  catalog dog-foods them in a second Primitives card.
- `tsc` clean; identical pattern to the visually-verified wave 1. The @2x visual
  capture + push were deferred at commit time — a concurrent session was actively
  re-breaking the shared tree (dev 500 / non-buildable); both run on a clean window.
- Note: the searchable/portal MultiSelect + Combobox move to Phase 4 (composite).

## [P3.1] — 2026-06-22 — Primitives wave 1 (Button · Pill · Badge)

- First primitives in `primitives/`, tokenized to the H10 spec: `Button`
  (primary/secondary/ghost × md/sm + disabled, matches `.h10-am-btn`), `Pill`
  (ok/warn/arch, matches `.h10-pill`), `Badge` (SP/SD/SB program + A/M targeting).
- Self-contained `styles/primitives.css` under the `.nds-*` sub-namespace
  (collision-proof vs ads.css's route-scoped `.h10-*`; documented in NAMING).
  Added `--nds-text-strong` + `--nds-surface-hover` semantic tokens.
- Catalog now **dog-foods** the components (Primitives section); the verify
  harness gained a per-section `[data-cat]` capture.
- Verified @2x: light, dark, and a focused primitives shot — all match the H10
  look. Committed locally; push deferred behind a concurrent session's
  non-buildable tree.
- Remaining primitive waves: Input/Select/MultiSelect, Checkbox/Radio/Toggle,
  Tooltip/Spinner/Skeleton/Kbd/Divider, icons.

## [P2] — 2026-06-22 — Living catalog + verify harness

- New route `/design-system` (`app/design-system/page.tsx`) renders the full
  token set — primitive ramps, semantic roles, status pills, program chips,
  typography, spacing, radius, elevation, motion/z-index/breakpoints — driven by
  `@/design-system/tokens` so the catalog can never drift from the source. Light
  + a dark toggle that exercises the `.dark` CSS layer.
- `catalog/TokenCatalog.tsx` (the portable component) + `catalog/verify.mjs`, a
  Playwright @2x screenshot harness (light + dark, full page → `.analysis/dsshot`)
  reusing the established H10 capture pattern. This is the baseline that the
  component phases + the `ads.css` migration screenshot-diff against — i.e. it
  **unblocks** the deferred `ads.css` → token rewrite.
- Verified: `tsc` clean; isolated additive route (no existing file touched).
  Live visual review on the deploy (local dev server was in a concurrent-session
  500 state at build time, unrelated to this route).

## [P1] — 2026-06-22 — Token foundation

- Canonical token system shipped as new files (zero changes to existing code):
  `tokens/` (colors, typography, spacing, radius, shadow, motion, zindex,
  breakpoints + `index` barrel) and `styles/tokens.css` (the `--nds-*` CSS vars,
  three tiers: primitive ramps → semantic roles → component chips).
- Distilled the canon from **251 hex literals → ~70 tokens**; documented the
  drift (near-duplicate greens/reds/blues/greys, dual shadow tints) and the
  collapse worklist in `studies/01-color-drift.md`.
- Tokens are **dark-ready** (provisional `.dark` inversions of the semantic
  layer) though H10 ships light-first; no surface opts in yet.
- **Sequencing decision:** the `ads.css` rewrite onto tokens is deferred to
  *after* the Phase 2 screenshot-diff harness — canonicalizing drift changes
  pixels, so it must be verified, not done blind. Phase 1 stays pure-additive.
- Namespaced `--nds-*` to avoid colliding with `globals.css`; convergence onto
  the platform's semantic names is a deliberate migration step.

## [P0] — 2026-06-22 — Scaffold + governance + inventory

- Created `apps/web/src/design-system/` with the full folder structure
  (`tokens` · `styles` · `primitives` · `components` · `patterns` · `catalog` ·
  `studies` · `docs`), each self-documented.
- Founding governance docs: `README`, `GOVERNANCE`, `CONTRIBUTING`, `NAMING`,
  `TOKENS`, `TOKEN-RECONCILIATION`.
- Studies framework: `studies/README` + `_TEMPLATE` + the authoritative
  `00-ads-inventory.md` mapping every `/marketing/ads` UI element to its DS home.
- **Decision:** the H10 look becomes the canonical platform design language; the
  existing Tailwind semantic-token system converges onto it (one system, not a
  fork). Supersedes the unapproved `docs/UI_REBUILD_STRATEGY.md`.
- **Decision:** keep the `.h10-*` class prefix until a Phase 9 rename.
- Non-destructive: no existing page or stylesheet changed.

- Added `nds-theme-responsive`: an opt-in theme boundary that uses the generated DS dark palette inside legacy shells and their portals. No duplicated feature palette.


## 2026-09-07 — Media gallery composition

Added MediaCard and MediaGallery: uncropped inspection, separate selection, explicit image failure, stable ordering, keyboard/pointer parity and removal announcements. Media uses standard Nexus control sizes; the initial 44px wrapper and ToolbarButton expansion were removed after visual review. Components, exports, styles and catalog specimen are mirrored in Web and Factory.


### Control density correction — 2026-09-07

Removed Media’s blanket control overrides and its unused 44px ToolbarButton tier. MediaGallery uses standard 28px toolbar actions with consistent spacing. `nds-readable` / `Modal readable` now affect contrast and focus only; they no longer force 44px controls or 18px input text. The Media catalog compares ordinary and readable controls using the same size props. Web and Factory are mirrored.

### Media navigation — 2026-09-07

Added the decorative `PressableRow.leading` slot for thumbnails in gallery navigation. Selection remains on the labelled row action, with no nested control or density override. Catalog example, source and styles are mirrored in Factory.

Embedded Drawer headers now wrap long titles/subtitles within their text column, keeping Close aligned at the trailing edge. Modal sets its semantic text color on the root so plain footer text remains readable when portaled outside a dark shell. Neither correction changes control dimensions.

- 2026-09-07: Restored Factory pattern token parity with Web for 54 platform aliases. Shared patterns now reference their existing semantic Nexus tokens directly; layout and component density are preserved.

Account scope chips retain inactive marketplaces for history and explicitly label them “inactive” using the API’s participation state. They no longer imply that every stored marketplace is currently accessible.

`AccountsPanel` now uses its own container width to wrap actions below account details at 640px and below. This keeps identity, permission text, color choices and Test/Reconnect controls readable in narrow settings panels. Check 320px and 390px viewports in both themes.


## Grid guard cleanup — 2026-09-08

The Web formula sample keeps `getRowId` and its save callback stable. New mapping, listing-preset, catalog-transfer and formula-review consumers import `DataGrid` from `design-system/grid/datagrid`; the legacy table remains available for existing consumers and the comparison lab. The adapter honors `keyboardScroll` through AG cell focus and arrow-key navigation. Grid consumers import `CellClassParams` through the public grid barrel alongside the existing grid types.

The frozen Web comparison stylesheet scopes selection inputs to direct children of legacy selection cells, removes unused bulk/eBay checkbox and native-pager selectors, and names its radius values. `--nds-wsgrid-legacy-badge-radius` (4px) and `--nds-wsgrid-legacy-control-radius` (5px) preserve the reference's existing shapes; standard controls keep the current radius scale. These two token roles and generated CSS are mirrored in Factory. The AG adapter, formula catalog sample and comparison lab are Web-only.


Business profiles (2026-09-08): AccountsPanel describes account selection within the current business. Connection activity explanations use customer-facing language.

Amazon Seller migration (2026-09-08): AccountsPanel now offers a primary, explicit replacement action for env-managed accounts when the host supplies reconnect. Application-role grants are described without inventing OAuth scope counts, and environment credentials remain visibly active until Seller Central sign-in completes. Mirrored in Factory.

- OrderedList omits unavailable reorder controls for a single item; multi-item keyboard and pointer ordering is unchanged.

- MediaGallery `compact` keeps a larger featured first tile, contain-fit previews and keyboard move handles; contextual menus expose earlier/later/first and exact position actions.

- 2026-09-10: Added `CellAction` for grid disclosures and optional thumbnail reordering in `MediaStrip`. Pointer gestures retain cell focus without starting range selection. Removed competing native thumbnail titles. Portal hints are hoverable and Escape-dismissable, skip drag hover, and use stronger secondary text contrast. Web's grid adapter now dispatches column-level open handlers for fill-handle double-clicks as well as the host handler; Factory has no grid adapter.

## Information structured records — 2026-09-11

`RecordListInput` composes typed fields into repeatable records. It preserves unknown saved properties, stable option codes, explicit zero/false and empty lists. Add/remove announces the change and restores focus to the affected record. Layout wraps with container width; shared tokens and controls provide light/dark presentation.

### Grid host position — 2026-09-12

`useGridHostTop` observes the sheet and its parent as well as the viewport, so late-loading bands preserve the 8px bottom gutter. The hook is mirrored in Factory; the AG GridSheet host exists only in Web.

OrderedList keyboard grips use pointer capture for drag, including touch input; Escape cancels a drag. Native drag support remains for the existing non-button grips.

FilterChip compactLabel keeps docked sheet actions in one row at 1280px; the trigger retains its full accessible label.

2026-09-12: `usePointerReorder` shares captured pointer dragging across vertical OrderedList grips and horizontal AxisChip groups; keyboard reordering stays available through OrderedList.

2026-09-12 VP.F: FilterChip compact/full labels preserve the shared horizontal icon-and-text alignment, including SVG block defaults.

## Monospace token parity — 2026-09-12

Factory now defines `--nds-font-mono` for its grid editor styles. Both apps use a monospace fallback when the host does not supply `--font-mono`; generated stylesheets are refreshed.

2026-09-12 LX.7: moved the existing CellProvenance type to @nexus/shared/cell-provenance so API and grid contracts import one declaration. Renderer behavior and vocabulary unchanged; outdated rendering remains Step 6. Factory has no AG grid/provenance module.

### 2026-09-12 — LX strict editor gate

- SourceIndicator can show an exact server refusal through `tooltip`, preserving action naming.
- Formula-aware value textareas retain the grid editor’s no-manual-resize rule.

The exact SourceIndicator `tooltip` also supplies a native title, so critical server refusals remain available in hosts that disable custom tooltip portals.

LX.10 (2026-09-13): `outdated` is the translation-age provenance member, with a History glyph and warning semantic tokens. `describeCellSource()` produces the shared member/from/tooltip contract. Precedence: refused → AI → outdated → formula → mapped → inherited/pinned → own.

- 2026-09-13 · Language-axis LX.11: added `nds-ag-group-start` for readable labels on field groups wider than the viewport. Product Studio uses the existing strip-height token on both sheets.

2026-09-13 · Formula reference context: the Web AG formula adapter passes the edited field key to candidates, source labels and reference highlighting. Hosts can bind canonical references to a language-qualified view column. Existing single-language callbacks remain compatible. Verify editing a French column offers French field values and highlights the French source cell. Factory has no AG formula adapter; no shared Factory runtime changes.

## Unscorable readiness — 2026-09-13

CompletenessPill renders — with an accessible explanation when pct is null. It preserves scored ratios and state tones. Extracted from the web identity band into the same standalone renderer in Web and Factory.

## Canonical content marks — 2026-09-13

Both Studio sheets consume describeCellSource + ProvenanceMark for language, pin and source tiers. Resolver-owned `from` takes precedence over legacy row labels. Mapping diagnostics alone no longer assert derivation when the server supplies `derived: false`. Factory mirrors the shared classifier.

Canonical pin marks accept the DS description as their tooltip, keeping the addressed listing distinct from the shared language it overrides. API and inline explanations use the same sentence.


### 2026-09-13 — Variation Theme consistency and narrow editors

AxesPanel/AxesPanelEditor and VariationThemeValue share the server’s effective projection, including rule provenance, intentional omissions, unavailable schemas and collisions. The popup fits the viewport, wraps instructions in narrow hosts and uses strong semantic text tokens. Reset keeps its own intent when opening a live-change plan. Factory includes the editor, renderer and their grid dependencies; the drift guard requires their counterparts.

## Presence contract and accessibility — PR.6 — 2026-09-13

Grid actions now carry typed reach and reversibility; validation refuses a softer confirmation than the captured consequences require. This enhances the contract so guards can enforce promises that previously lived in prose. Declaration order is preserved in both menu adapters. Danger tone is rendered on the emitted button/link selectors; held menu items retain their visible description and title, accept keyboard focus, and cannot execute.

PresenceMark composes Tag, Pill and AsOf; no timestamp or stale observation can imply current green verification. AsOf shares the promoted ago/when formatters and says “not checked” or “never” for absence. ActionConfirm now lives in components with a compatibility export from grid/actions; exact typing, visible acknowledgement, Cancel-first focus, read-only SummaryTable review and typed reversal sentences share one implementation. SummaryTable row tone remains on a Pill. Disclosure accepts Tone and retains native open semantics. CellSaveMark distinguishes saving/waiting/unknown by glyph and border shape; provenance marks have accessible names without tab stops. SheetStatuses accepts data only, uses md Pills, exposes details through a focusable control and retains alerts when surplus coalesces. Views naming/deletion uses an anchored popover while its trigger stays in place.

Named danger/success/formula text tokens are raised, with source-derived ground calculations in docs/audits/2026-09-13-presence/pr6/contrast.mjs. Focus outlines replace weak glow-only rules; aria-disabled styling pairs native disabled selectors. Browser and guard results are recorded separately in the PR.6 ledger; this entry does not certify unfinished gates. Shared files and new shared components are mirrored in Factory; web-only catalog and Views integration remain web-only.


### PR.6 approved accessibility follow-up — 2026-09-13

ScopeBar now lets arrow keys reach a held scope and its InfoTip without changing the selected scope; Enter and click remain guarded. Theme-controlled AxesPanel checkboxes keep keyboard focus, their supplied explanation and unchanged checked state. The ModeNotches consumer exposes the pending-write sentence through its existing refusal banner callback.

`nds-focus-inset` keeps a Button outline inside a clipped joined control and uses currentColor so the ring follows the actual normal, selected and hovered ink. Use it only where that ink clears 3:1 on every control fill. The catalog includes held and editable axes as local demonstrations; held scopes are in the existing ScopeBar example. PresenceMark additionally accepts `{line, now, via?}` for canonical aggregate metadata without an invented member Presence, and preserves “Could not ask” when observation time/source are absent.

With Owner approval, existing danger/warning/formula text tokens now clear 7:1 across the conservative 80-ground light and dark matrices; success already clears that bar. No new token, fill, or ratchet-baseline increase. The corrected source-derived measurements live in the PR.6 audit.

SheetStatuses accepts compact=true from the host’s existing last toolbar tier: one +N control retains every detail and danger announcement; default rendering remains at most three Pills. It defines no breakpoint.

PresenceMark axis=intent|fact|both (default both) separates adjacent columns; compact=true moves the full canonical explanation into a keyboard-reachable InfoTip. Fact keeps AsOf; no vocabulary or freshness logic is duplicated.
## Field publication review — 2026-09-25

`ChangeReview` composes labelled native checkboxes and `KeyValue` comparisons, with a visible status and reason per field. Ineligible rows keep their evidence readable and cannot appear selected. Narrow screens stack the values; all styling uses semantic tokens. Catalog specimen: `ChangeReviewExample`. Mirrored between Web and Factory.

## PressableRow stacked — 2026-09-26

`PressableRow stacked` puts `children` on their own full-width line under the label; `leading`, the label and `actions` keep the first line, and the whole row stays one keyboard and pointer target. Use it when a row's details are wider than its label: side by side, a wide body squeezed the label to its padding and the label's words overflowed onto the body (measured on the File mappings version list, `/channels/mapping?view=files`). Off by default, so existing rows are unchanged. Specimen: the stacked row under "Gallery navigation" in `MediaGalleryExample`. Mirrored between Web and Factory.

## Shared stock cell state — 2026-10-01

`.nds-cell-is-shared-stock` (grid.css) with the token `--nds-grid-shared-stock-bg` (tokens/grid.ts, teal at 14%; the Owner tried violet at 18% and chose teal): a grid cell whose number follows ANOTHER business profile's lent stock. The Matrix puts it on the Qty and Mode cells of a SKU that sells from a lent stock and follows it (not on a fixed, paused or Amazon-managed listing), and names the lending business in the cell's tooltip — never colour alone. It comes after the inherited tint in the stylesheet, so it shows on a following cell. Mirrored between Web and Factory.

## Selection note size — 2026-10-01

`.nds-grid-selbar-note` (grid.css; `SelectionNote`) now has the size of the count beside it (`--nds-font-size-sm-plus`, the size of `.nds-toolbar .cnt`). Before, it took the page's 16px: on the Matrix, "Selected 21 rows" was 12.5px and "on Amazon EU · Inventory · IT DE FR ES" next to it 16px, so the Owner read it as another font (Chrome draws both in Inter). Also fixes the Products page, which uses the same note.

## FilterBar for the ads pages — 2026-10-12

The Bid, Keyword Harvest and Negative Targeting pages' filter bar (Portfolio · Campaign · Ad group · Product) is the DS `FilterBar`, extended — no local copy:

- `MultiSelect labelledBy`: the trigger is named by its field's label AND its value ("Campaign 2 selected"); `FilterBar` wires it for every multiselect (`FilterField labelId`). Before, a FilterBar trigger was named only "All".
- `MultiSelect heldReason` / `FilterDimension.heldReason` (multiselect): a list with nothing to pick now is HELD — focusable, `aria-disabled` with `aria-description`, a portal Tooltip on hover and focus, never opens — the Button's `heldReason`. Never `disabled` (check-silent-disabled).
- `OptionListItem.searchText` / `FilterBarOption.searchText`: the words the search matches. A counted option's label is drawn with its count (a node), so the search fell back to the option's id; FilterBar now passes the label's words.
- `FilterPanel summary` / `open` / `onOpenChange`: hidden, the header says what filters ("Portfolio: Boots +1 · Price: ≥ 10", one line, ellipsis) and offers Clear; a page may hold the open state (the ads pages remember it per person, per phone and desktop). `FilterBar` fills the summary (`filterSummary`). The Show / Hide toggle is named for the panel ("Show filters") with `aria-controls`.

Catalog: the FilterBar specimen has a held list and searchable counted options. Tests: `patterns/filterBar.vitest.test.ts`. Mirrored between Web and Factory (the four files were identical; their CSS added to both).
