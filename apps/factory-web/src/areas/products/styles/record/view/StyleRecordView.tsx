'use client'

import { useEffect, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, Download, FileX, Inbox, Lock, ShieldOff, ShoppingBag, Undo2 } from 'lucide-react'
import { Banner, Card, EmptyState, Tabs, type MenuItemDef, type TabItem } from '@nexus/ui/components'
import { Button, Skeleton, Spinner, Tag } from '@nexus/ui/primitives'
import { formatTime } from '../../../../../lib/i18n/format'
// B-TH-261: a held "Start a project" names the missing right in words.
import { rightRef } from '../../../../../lib/i18n/rights'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { StyleView } from '../../api'
import { DuplicateDialog } from '../../duplicate/view/DuplicateDialog'
import { bandPrimaryOf, draftOf, isWideTab, mayStartByHand, nextRevisionNumber, releaseHeld, releasedOf, placeOfTab, revisionInView, startRevisionHeld, stepRevision, STRIP_TABS, stripTabOf, tabsFor, type StripTab, type StyleTab } from '../../model'
// owb-pd-lm2 (A3): the status chip and the revision words of the list (one look for a product's state).
import { revisionWords, thingsBeforeRelease } from '../../list/list-model'
import { StatusPill } from '../../list/view/StatusPill'
// ---- owb-pd4 (step 4.2): the band by right, the Product sheet, the held tabs ----
import { bandPictureOf, madeForOf } from '../product-model'
import { PRODUCT_NS, useProductWords } from '../product-words'
import { HeldCompliance, RevisionsOnly } from './HeldTabs'
// ---- end owb-pd4
import type { StyleRecordActions, StyleRecordViewModel } from '../record-model'
import { StyleDialogs } from './Dialogs'
import { OverviewTab } from './OverviewTab'
// owb-pd4 (step 4.4): Sizes & measurements in the section kit (the spec, protectors and prepacks inside).
import { SizesTab } from './SizesTab'
import { TabBody } from './TabBody'
// B-W2b-245: Versions & changes, Compare revisions, and the Release modal on B-W2b-231's gate.
import { VersionsTab } from '../../versions/view/VersionsTab'
import { NEW_NS } from '../../new/model'
import { MADE_NS } from '../../made/model'
import { PlaceBar } from './PlaceBar'
import type { RevisionLine } from '../../versions/model'
import { CompareDialog } from '../../versions/view/CompareDialog'
// owr-s4-6 (follow-up of owr-s4-8): the Versions & changes tab's count of open asks (design prodTabs).
import { askedCountOf } from '../../versions/asks-model'
import { ReleaseGateDialog } from '../../release/view/ReleaseGateDialog'
// B-W2b-237: the depth's parts at their places (identity, side panel, the matrix's GTINs).
import type { StyleDepthSlots } from '../overview/slots'
// ---- B-TH-261: the style on RecordFrame (the band in the shell's row, the docked thread, one notice) ----
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import { RecordNotices } from '../../../../../lib/record-frame/RecordNotices'
import { RecordBackLink } from '../../../../../lib/record-frame/BackLink'
import { TabLink } from '../../../../../lib/tab-link/TabLink' // owb-pd-wf1 (walk W11): the order page's link tabs
import '../../styles.css'
import '../product.css' // owb-pd4

export type { StyleRecordViewModel, StyleRecordActions } from '../record-model'

/**
 * SCR-041 … SCR-045 — the Style studio (design products.styles "Record: Style"; Owner L1: the tabs always in view), on RecordFrame
 * (B-TH-261; the rule of picture 38, the tabs of picture 39 / 08-tabs O-PRD-STY). owr-s4-6 (C4, the Owner's walk W12; prototype prod.js
 * prodBand): the frame's DESIGN band — ‹ Products · picture · "CODE · name" · who it is for · the status chip, the revision chip,
 * "n things before release", "Made from INQ-… — Open" and the save words · "Product sheet (PDF)" (downloads at once) + ONE main
 * button (Release revision N, held with the count of what blocks it — `r` opens the check anyway; Start revision N; Take it back),
 * and a small ⋯ with the old actions (the Owner, 2026-11-30 08:37: "Keep the ⋯ menu"); no Live; no Chat (owr-s4-24, look B-6; prod.js:61-65:
 * the page names its record, so its conversation lives in the office chat panel — the top bar's Chat — as every D12 band). The style's
 * thread (where no chat panel holds it: docked) beside every tab (40 %; one third on the wide grids under 1600 px): a private-label style's with its brand only,
 * our own collection's notes only; Activity's tools are in the thread's "⋯" (R-ACT), loose files in its Files view. Tabs 11 → 9:
 * Overview & variants, Sizes & measurements, Materials (BOM), Operations, Cost, Tech pack, Compliance, Patterns, Versions & changes —
 * each shown only to a person whose role reads it. ONE notice in the body column. A released revision is frozen: its tabs say so and
 * offer the draft (or Start revision N). It draws one view model and fetches nothing (StyleRecord.tsx loads it).
 */
// B-TH-261: `thread` is the docked thread (the office's OfficeRecordThread docked, or a design case's; null: none for this person),
// owr-s4-18: no print view, so no `printThread`.
export function StyleRecordView({
  model,
  actions,
  thread,
  fields,
  techPack,
  depth,
  stillOpen,
  made,
  again,
  costSheets,
}: {
  model: StyleRecordViewModel
  actions?: StyleRecordActions
  thread?: ReactNode
  /** B-TH-280: the style's custom fields (the container passes them on Overview & variants only). */
  fields?: ReactNode
  /** B-W2b-243: the Tech pack tab's body (the container mounts it while the tab is open). */
  techPack?: ReactNode
  /** B-W2b-237: the depth's parts (the container builds them from one model). */
  depth?: StyleDepthSlots
  /** "What is still open", drawn by its own container: the first card of the first tab. */
  stillOpen?: ReactNode
  /** "How it is made", drawn by its own container while its tab is open. */
  made?: ReactNode
  /** "Go back to this one", on a version that is not in use any more. */
  again?: (version: RevisionLine) => ReactNode
  /** B-W2b-430: the Cost tab's cost sheets (W2b steps, versions and approval, target price, cost by size), after W1's sheet. */
  costSheets?: ReactNode
}) {
  return (
    <WithMessages namespaces={['products', NEW_NS, MADE_NS, /* owb-pd4 */ PRODUCT_NS, 'orders', 'records', 'lists', 'products-prepacks', /* B-W2b-243 */ 'products-techpack', /* B-W2b-261 */ 'products-samples', /* B-W2b-242 */ 'products-options', /* B-W2b-244 */ 'products-changes', /* B-W2b-237 */ 'products-styles-depth', /* B-W2b-245 */ 'products-versions', /* B-W2b-283 */ 'products-followups-w2b4']}>
      <StyleRecord model={model} actions={actions} thread={thread} fields={fields} techPack={techPack} depth={depth} stillOpen={stillOpen} made={made} again={again} costSheets={costSheets} />
    </WithMessages>
  )
}

interface BodyProps {
  model: StyleRecordViewModel
  actions?: StyleRecordActions
  thread?: ReactNode
  fields?: ReactNode // B-TH-280
  techPack?: ReactNode
  depth?: StyleDepthSlots
  /** "What is still open", drawn by its own container: the first card of the first tab. */
  stillOpen?: ReactNode
  /** "How it is made", drawn by its own container while its tab is open. */
  made?: ReactNode
  /** "Go back to this one", on a version that is not in use any more. */
  again?: (version: RevisionLine) => ReactNode
  costSheets?: ReactNode
}

function StyleRecord({ model, actions, thread, fields, techPack, depth, stillOpen, made, again, costSheets }: BodyProps) {
  const t = useT('products')
  const listHref = `${model.prefix}/products/styles`
  const loaded = model.style

  // B-TH-261: the page's states before the style is read (loading, not found, failed, no access) sit in the frame with the way back
  // and no thread. owr-s4-24 (B-6): no thread and no record named, so no Chat in the band either (prod.js:61-65).
  if (loaded.status !== 'ready') {
    return (
      <RecordFrame
        recordType="Style"
        personId={model.personId ?? null}
        band={{ design: true, noMore: true /* owr-s4-6 (W12): the same design band while it reads */, back: <Link href={listHref}>{t('record.back')}</Link>, title: loaded.status === 'loading' ? <Skeleton width={240} height={22} /> : t('record.title') }}
        thread={null}
        threadLabel={t('record.dockLabel')}
      >
        <div className="fw-st">
          {loaded.status === 'loading' ? (
            <Card padded aria-busy="true">
              <p className="fw-st-hint" role="status">
                <Spinner size={14} /> {t('record.loading')}
              </p>
              <div className="fw-st-skeleton">
                {Array.from({ length: 6 }, (_, index) => (
                  <Skeleton key={index} height={22} />
                ))}
              </div>
            </Card>
          ) : (
            <Card padded>
              <EmptyState
                icon={loaded.status === 'forbidden' ? <ShieldOff size={24} aria-hidden /> : <FileX size={24} aria-hidden />}
                title={t(`record.state.${loaded.status}.title`)}
                description={loaded.status === 'error' ? t(loaded.problem) : t(`record.state.${loaded.status}.body`)}
                action={
                  loaded.status === 'error' ? (
                    <Button size="sm" onClick={() => actions?.onRetry?.()}>
                      {t('common.retry')}
                    </Button>
                  ) : (
                    <Button size="sm" asChild>
                      <Link href={listHref}>{t('record.backToList')}</Link>
                    </Button>
                  )
                }
              />
            </Card>
          )}
        </div>
      </RecordFrame>
    )
  }
  return <ReadyRecord style={loaded.value} model={model} actions={actions} thread={thread} fields={fields} techPack={techPack} depth={depth} stillOpen={stillOpen} made={made} again={again} costSheets={costSheets} />
}

function ReadyRecord({ style, model, actions, thread, fields, techPack, depth, stillOpen, made, again, costSheets }: BodyProps & { style: StyleView }) {
  const t = useT('products')
  // B-W2b-261: the band's links to the style's sample rounds.
  const ts = useT('products-samples')
  // B-W2b-242: the band's link to the style's options (Options & rules: its option BOM lines and routing steps).
  const tOptions = useT('products-options')
  // B-W2b-244: the band's links to the style's changes.
  const tc = useT('products-changes')
  // B-W2b-245: the band's "Compare revisions…".
  const tv = useT('products-versions')
  const locale = useLocale()
  const recordHref = `${model.prefix}/products/styles/${style.id}`
  const revision = revisionInView(style.revisions, model.revisionId)
  const draft = draftOf(style.revisions)
  const released = releasedOf(style.revisions)
  const bom = model.bom.status === 'ready' ? model.bom.value : null
  const held = releaseHeld(style, revision, bom, model.can)
  const startHeld = startRevisionHeld(style, model.can)
  const next = nextRevisionNumber(style.revisions)
  // owb-pd4 (step 4.2; design § 5q "Who"): the tabs per person — Cost only with the cost grain too.
  const tabs = tabsFor(model.can, model.grains)
  const tab: StyleTab = tabs.includes(model.tab) ? placeOfTab(model.tab, model.can) : 'overview'
  const strip = STRIP_TABS.filter((item) => tabs.includes(item))
  const { t: to, say } = useProductWords()
  const bandPicture = bandPictureOf(model.gallery?.part.status === 'ready' ? model.gallery.part.value : null)
  const tabHref = (to: StyleTab) => `${recordHref}?tab=${to}${model.revisionId ? `&rev=${model.revisionId}` : ''}`

  // Keys (00 §3.17 + the page's own): r the release check, [ ] the revisions — never while typing. ⌘J is the frame's (the thread);
  // the page's keys are listed in the band menu's ONE Keyboard line (PR-14: no "?" overlay).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = !!target && (!!target.closest('input, textarea, select, [contenteditable="true"]') || target.isContentEditable)
      const inDialog = !!target?.closest('[role="dialog"]')
      if (typing || inDialog || model.dialog || model.duplicate || model.bomImport || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'r' && revision?.status === 'DRAFT') {
        event.preventDefault()
        actions?.onDialog?.({ kind: 'release' })
      } else if (event.key === '[' || event.key === ']') {
        const to = stepRevision(style.revisions, revision?.id ?? null, event.key === '[' ? -1 : 1)
        if (to) {
          event.preventDefault()
          actions?.onRevision?.(to.id)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // owb-pd-lm2 (look match A3, prototype prodTabs): the tabs by their names — no marks (the band says "n things before release"; the
  // release check names each one). owr-s4-14b (look C3; prototype prod.js:69 `['versions', 'Versions & changes', ch || null, 'yellow',
  // 'A change is asked']`, rec.js:22, v2.css:115 `.tab .n` in the tab's tone): Versions & changes carries the open asks as a YELLOW
  // count with the hint "A change is asked" (never a grey count); no open ask, no mark (a mark would say a change is asked when none is).
  const asked = askedCountOf(model.asks)
  const tabItems: TabItem[] = strip.map((item: StripTab) => ({
    id: item,
    href: tabHref(item),
    label:
      item === 'versions' && asked ? (
        <span className="fw-pd-tabwith" title={to('versions.asks.tabHint')}>
          {t(`tab.${item}`)}
          <span className="fw-pd-tabmark" role="img" aria-label={`${asked} · ${to('versions.asks.tabHint')}`}>
            {asked}
          </span>
        </span>
      ) : (
        t(`tab.${item}`)
      ),
  }))
  // owr-s4-14b (look SP-1 c / C4; design prod.js:64 `gaps.length && d`): "n things before release" is the ONE count (list-model
  // thingsBeforeRelease) of the gate summary — the list and the Overview read the same — while a draft revision exists.
  // A draft product with nothing open wears the violet "✓ Ready for release" chip (design prod.js:15, :37, :64 PROD_ST[prodState(p)]).
  const open = draft ? thingsBeforeRelease(model.gateSummary?.status === 'ready' ? model.gateSummary.value : null) : null
  const things = open ?? 0
  const ready = style.status === 'DRAFT' && open === 0
  const revisionLine = revisionWords({ releasedRevision: released?.revision ?? null, draftRevision: draft?.revision ?? null })

  // owb-pd4 (step 4.2; design prodBand): "Product sheet" + ONE main button by right — Release revision n (product.bom.release), Start
  // revision n (product.styles.manage, or the designer's product.drafts.edit), Take it back (an archived product; product.styles.manage).
  const primaryKind = bandPrimaryOf(style, revision, model.can)
  // owr-s4-6 (C4; design prod.js:180): the press downloads the PDF at once (no print view, no new tab).
  // owr-s4-14b (look SP-3 / C2; design prod.js:63 `btn primary` with ic('check') / ic('plus'), :65 `btn({ … icon:'download' })`, v2.css:97
  // `.band .acts .btn.primary{min-height:34px;padding:0 16px;font-size:13.5px}`): both band buttons are full size (never `sm`); the
  // primary carries its icon — ✓ Release revision n, + Start revision n. Release stays SOLID while things are open: the press opens the
  // release check, which names each thing and refuses the release in words (design prodRelease: 'gaps'). Only a reason that is not
  // "things are open" (still checking, busy) holds it.
  const releaseHeldReason = held && held.key !== 'held.blockers' ? t(held.key, held.params) : model.busy ? t('held.busy') : null
  // owr-s4-15b (look SP-3 phone; design prod.js:63-65 the band's acts on one line, v2.css:97 `.band .acts .btn.primary`): the two buttons
  // sit in ONE wrapping row (product.css `.fw-pd-bandacts`) — on a 390 phone beside the sub-sidebar the main button takes the next line
  // instead of being cut by the right edge.
  const primary = (
    <span className="fw-pd-bandacts">
      <Button onClick={() => actions?.onSheet?.()}>
        <Download size={14} aria-hidden /> {to('band.sheet')}
      </Button>
      {primaryKind === 'release' && revision ? (
        <Button variant="primary" heldReason={releaseHeldReason} onClick={() => actions?.onDialog?.({ kind: 'release' })} aria-keyshortcuts="r">
          <Check size={16} aria-hidden /> {t('action.release', { revision: revision.revision })}
        </Button>
      ) : primaryKind === 'order' ? (
        // The new order's window opens on this product.
        <Button variant="primary" asChild>
          <Link href={`${model.prefix}/sales/orders?new=1&product=${encodeURIComponent(style.id)}`}>
            <ShoppingBag size={16} aria-hidden /> {t('action.order')}
          </Link>
        </Button>
      ) : primaryKind === 'takeBack' ? (
        <Button variant="primary" heldReason={model.busy ? t('held.busy') : null} onClick={() => actions?.onReactivate?.()}>
          <Undo2 size={14} aria-hidden /> {to('band.takeBack')}
        </Button>
      ) : null}
    </span>
  )

  // owr-s4-6: the Owner, 2026-11-30 08:37 (OWNER-YES addendum) — "Keep the ⋯ menu": the design band keeps a small ⋯ with the old
  // actions, wired as before (the band differs from the design here on purpose; look row SP-W12 "kept, why").
  // owb-pd4 (step 4.2): ⋯ keeps today's acts the person may do (S4 settle 6: the designer never abandons, duplicates or archives); Start
  // revision n and Take it back are the main button now (one path per act).
  const more: MenuItemDef[] = [
    // The daily way is "Save and use it" on How it is made; a version by hand is for a change of many days.
    ...(mayStartByHand(style, model.can) ? [{ id: 'start', label: t('action.startRevision', { revision: next }), disabled: startHeld !== null || model.busy, description: startHeld ? t(startHeld, { revision: draft?.revision ?? next }) : undefined, onSelect: () => actions?.onDialog?.({ kind: 'startRevision' }) }] : []),
    ...(revision?.status === 'DRAFT' && draft && model.can.bomManage ? [{ id: 'abandon', label: t('action.abandon', { revision: draft.revision }), onSelect: () => actions?.onDialog?.({ kind: 'abandon' }) }] : []),
    ...(model.can.manage ? [{ id: 'duplicate', label: t('action.duplicate'), onSelect: () => actions?.onDuplicate?.() }] : []),
    // owr-s4-7 (round 38): no "Make tech pack PDF…" here — the design draws ONE path, the Tech pack tab's own button.
    // B-W2b-261 (design products.styles conn "Samples & prototypes (rounds pinned to a revision)"; pop:samples.new "Style record").
    ...(model.samples?.view
      ? [{ id: 'samples', label: revision ? ts('style.rounds', { revision: revision.revision }) : ts('style.roundsAll'), href: `${model.prefix}/products/samples?style=${encodeURIComponent(style.id)}${revision ? `&revision=${encodeURIComponent(revision.id)}` : ''}` }]
      : []),
    ...(model.samples?.manage ? [{ id: 'sampleNew', label: ts('style.newRequest'), href: `${model.prefix}/products/samples?new=1&style=${encodeURIComponent(style.id)}${revision && revision.status !== 'OBSOLETE' ? `&revision=${encodeURIComponent(revision.id)}` : ''}` }] : []),
    // B-W2b-242 (design products.styles conn "Options & rules (option-dependent lines, W2b)").
    { id: 'options', label: tOptions('style.link'), href: `${model.prefix}/products/options?style=${encodeURIComponent(style.id)}` },
    // B-W2b-244 (design products.styles conn "Changes & versions"; pop:changes.new "Style › Versions & changes").
    ...(model.changes?.view ? [{ id: 'changes', label: tc('style.changes'), href: `${model.prefix}/products/changes?style=${encodeURIComponent(style.id)}` }] : []),
    ...(model.changes?.request ? [{ id: 'changeNew', label: tc('style.newRequest'), href: `${model.prefix}/products/changes?new=1&style=${encodeURIComponent(style.id)}` }] : []),
    // B-W2b-245 (design pop:styles.compare "Versions tab · band overflow").
    ...(model.versions && style.revisions.length > 1 ? [{ id: 'compare', label: tv('cmp.open'), onSelect: () => actions?.versions?.onCompareOpen?.() }] : []),
    // B-TH-261 (TH-5's Projects, #1582): a new project with this style linked; a private-label style's project is its brand's (a
    // project never mixes customers), our own collection's an office project.
    ...(model.projects?.view
      ? [
          {
            id: 'project',
            label: t('action.startProject'),
            href: model.projects.manage ? `${model.prefix}/products/projects?new=1&link=${encodeURIComponent(`Style:${style.id}`)}&linkLabel=${encodeURIComponent(style.code)}${style.brand ? `&party=${encodeURIComponent(style.brand.id)}` : ''}` : undefined,
            disabled: !model.projects.manage,
            description: model.projects.manage ? undefined : t('held.noProjects', { right: rightRef('projects.manage') }),
          },
        ]
      : []),
    {
      id: 'copy',
      label: t('action.copyCode'),
      onSelect: () => {
        void navigator.clipboard?.writeText(style.code).catch(() => undefined)
      },
    },
    // B-TH-261: the destructive lines last (band-F03: danger items last and red, never next to the primary).
    ...(style.status !== 'ARCHIVED' && model.can.manage ? [{ id: 'archive', label: t('action.archive'), tone: 'danger' as const, onSelect: () => actions?.onDialog?.({ kind: 'archive' }) }] : []),
  ]

  // B-TH-261 (PR-14): the page's own keys, listed first in the band menu's ONE Keyboard line (⌘J and the thread's keys follow).
  const keys = PAGE_KEYS.map((entry) => ({ keys: entry.keys, label: t(entry.does) }))

  const saveWords =
    model.save.state === 'saving' ? (
      <span className="fw-st-save" role="status">
        <Spinner size={12} /> {t('save.saving')}
      </span>
    ) : model.save.state === 'failed' ? (
      <span className="fw-st-save is-failed" role="status">
        {t('save.failed')}
      </span>
    ) : model.save.at ? (
      <span className="fw-st-save" role="status">
        {t('save.saved', { time: formatTime(model.save.at, { locale }) })}
      </span>
    ) : (
      <span className="fw-st-save" role="status" />
    )

  // owb-pd-lm4: the Route tab says a released revision in its own ONE lock line (prototype prodOpsTab), not this banner.
  // owb-pd-lm7: Materials says a released revision in its own ONE lock line (prototype prodMaterialsTab), not this banner.
  // owr-s4-8 (G4): Compliance says it in its own lock line (prototype lockLine), Patterns inside its closed "More" (the design draws
  // none) — no tab uses the frozen banner any more.
  const madeFrom = model.madeFrom ?? null

  return (
    <>
      <RecordFrame
        recordType="Style"
        personId={model.personId ?? null}
        threadLabel={t('record.dockLabel')}
        thread={thread ?? null}
        fields={fields /* B-TH-280 */}
        defaultWidth={isWideTab(tab) ? 'grid' : undefined /* F-SA-263 */}
        record={{ type: 'Style', id: style.id } /* owr-s4-24 (look B-6; D12; prototype prod.js:61-65 prodBand draws no Chat): the page names its record (its OfficeRecordThread's) — its conversation lives in the office chat panel (the top bar's Chat), so the band draws no Chat */}
        band={{
          // owr-s4-6 (W12; BASE owr-b-3): the design band, no chat button of the band's own; its ⋯ kept with the old actions (the Owner,
          // 2026-11-30 08:37). owr-s4-24 (B-6): with `record` above, no Chat either (the chat panel holds the conversation).
          design: true,
          // owr-b-56 (FINISH row 1): Back goes where the person came from (an order, a customer…); none before: Products.
          back: <RecordBackLink prefix={model.prefix} here={recordHref} fallback={{ href: `${model.prefix}/products/styles`, word: t('record.back') }} />,
          // owb-pd4 (step 4.2; design prodBand): the main design picture before the title. owr-s4-14b (look SP-3; design prod.js:64
          // `<span class="bandpic">${prodPic(p, 32)}</span>` — always a tile): no picture yet = the same tile, empty.
          picture: bandPicture ? <img className="fw-pd-bandpic" src={bandPicture} alt={to('band.picture', { code: style.code })} /> : <span className="fw-pd-bandpic is-empty" aria-hidden />,
          // owb-pd-lm2 (look match A3, prototype prodBand): "CODE · Name", who it is for in quiet words (the design band's `ref`), the
          // status chip with its icon, the revision chip ("Rev 1 released · Rev 2 draft") and, on a draft, "n things before release".
          // Another revision opens from Versions & changes ([ and ] step through them).
          title: (
            <span className="fw-st-title">
              {style.code} <span className="fw-st-title-name">· {style.name}</span>
            </span>
          ),
          ref: say(madeForOf(style)),
          status: <StatusPill status={style.status} ready={ready} label={ready ? t('list.readyToRelease') : t(`status.${style.status}`)} />,
          meta: (
            <span className="fw-st-meta">
              {revisionLine.length > 0 ? <Tag tone="info">{revisionLine.map((entry) => t(entry.key, entry.params)).join(' · ')}</Tag> : <Tag tone="warning">{t('record.noRevision')}</Tag>}
              {/* owr-s4-14b (look SP-3; design prod.js:64 `flag t-yellow`, v2.css:78 `.flag` 1 px border in its tone): bordered yellow. */}
              {things > 0 && (
                <Tag tone="warning" className="fw-pd-things">
                  {t('record.thingsBefore', { count: things })}
                </Tag>
              )}
              {/* B-TH-261: "Made from INQ-… — Open" for a draft a request made (office only; read with sales.inquiries.view). */}
              {madeFrom && (
                <Link className="fw-st-link" href={`${model.prefix}/sales/incoming/${encodeURIComponent(madeFrom.inquiryId)}`}>
                  <Inbox size={12} aria-hidden /> {t('record.madeFrom', { number: madeFrom.number })}
                </Link>
              )}
            </span>
          ),
          save: saveWords /* F-OP-302 follow-up (cp-fx9): the save state never folds behind "+N" */,
          primary,
          more,
          moreLabel: t('record.more'),
          keys,
        }}
      >
        <div className="fw-st fw-pd-page">
          {/* owb-pd-wf1 (walk W11): the DS Tabs `sm` with the factory TabLink; owr-s4-11 (look T1): product.css draws it as the design — the
              words 13.5 px, the grey base line, the open tab blue with its 3 px bar on the strip's bottom edge. */}
          <Tabs ariaLabel={t('record.tabsLabel')} tabs={tabItems} active={stripTabOf(tab)} size="sm" overflow="scroll" linkAs={TabLink} />
          {/* B-TH-261: ONE notice in the body column, the most serious first; the rest behind "N more notices". */}
          <RecordNotices>
            {model.notice && (
              <Banner
                tone={model.notice.tone}
                title={t(model.notice.key, model.notice.params)}
                action={
                  actions?.onDismissNotice ? (
                    <Button size="sm" variant="quiet" onClick={actions.onDismissNotice}>
                      {t('common.dismiss')}
                    </Button>
                  ) : undefined
                }
              />
            )}
            {model.changed && (
              <Banner
                tone="info"
                title={t('record.changed', { time: formatTime(model.changed.at, { locale }) })}
                action={
                  <Button size="sm" onClick={() => actions?.onReload?.()}>
                    {t('record.reload')}
                  </Button>
                }
              />
            )}
            {style.status === 'ARCHIVED' && (
              <Banner
                tone="info"
                title={
                  <span className="fw-st-inline">
                    <Lock size={14} aria-hidden /> {t('record.archivedBanner')}
                  </span>
                }
              />
            )}
          </RecordNotices>

          <PlaceBar tab={tab} tabs={tabs} hrefOf={tabHref} />
          {tab === 'made' ? (
            (made ?? null)
          ) : tab === 'overview' ? (
            // owb-pd4 (step 4.3): the Overview in the section kit — its last, closed section "Variants and markets" holds Sketches and
            // pictures, the colourways and the SKU matrix (B-W2b-236 + B-TH-261: every action kept).
            <OverviewTab style={style} model={model} actions={actions} depth={depth /* B-W2b-237 */} stillOpen={stillOpen} />
          ) : tab === 'sizes' ? (
            // owb-pd4 (step 4.4; design § 5r): Sizes & measurements in the section kit — sizes, size table (B-W2b-240's spec), riders'
            // sheets, how to measure, protectors (B-W2b-233), prepacks.
            <SizesTab style={style} model={model} actions={actions} />
          ) : tab === 'versions' && model.versions ? (
            // B-W2b-245: Versions & changes (revisions, Compare revisions, change requests and orders, orders on older revisions).
            <VersionsTab style={style} model={model.versions} record={model} actions={actions?.versions} recordActions={actions} again={again} />
          ) : tab === 'versions' ? (
            // owb-pd4 (step 4.2): a reader without the BOM's right (sales) reads the revisions from the product's own read; owr-s4-8: and asks
            // for a change there (walk 66).
            <RevisionsOnly style={style} model={model} actions={actions} again={again} />
          ) : tab === 'compliance' && !model.can.complianceTab ? (
            // owb-pd4 (step 4.2): a reader without the tab's right (the designer; owb-b-f1d: Sales reads it with product.compliance.view) — the tab says why.
            <HeldCompliance />
          ) : tab === 'techpack' ? (
            // B-W2b-243: the Tech pack tab (SCR-305), mounted by the container.
            (techPack ?? null)
          ) : tab === 'cost' && costSheets ? (
            // B-W2b-430: the Cost tab's sections — W1's sheet, then the cost sheets of W2b (design order: steps, versions, target price, by size).
            <div className="fw-st-stack-lg">
              <TabBody tab={tab} style={style} model={model} actions={actions} />
              {costSheets}
            </div>
          ) : (
            <TabBody tab={tab} style={style} model={model} actions={actions} />
          )}
        </div>
      </RecordFrame>

      <StyleDialogs style={style} model={model} actions={actions} />
      {/* B-W2b-245: the Release modal on the gate (it replaces W1's check while open) and Compare revisions. */}
      {model.release && <ReleaseGateDialog style={style} model={model.release} bom={bom} routing={model.routing.status === 'ready' ? model.routing.value : null} prefix={model.prefix} can={model.can} busy={model.busy} actions={actions?.release} />}
      {model.versions?.compareOpen && <CompareDialog model={model.versions} actions={actions?.versions} />}
      {model.duplicate && <DuplicateDialog model={model.duplicate} can={model.can} prefix={model.prefix} actions={actions?.duplicate} />}
    </>
  )
}

// B-TH-261 (PR-14): the page's own keys, in the band menu's ONE Keyboard line (the frame adds ⌘J and the thread's keys).
const PAGE_KEYS: ReadonlyArray<{ keys: string[]; does: string }> = [
  { keys: ['r'], does: 'keys.release' },
  { keys: ['['], does: 'keys.prevRevision' },
  { keys: [']'], does: 'keys.nextRevision' },
  { keys: ['⌘', 'S'], does: 'keys.save' },
  { keys: ['n'], does: 'keys.add' },
  { keys: ['v'], does: 'keys.bomView' },
  { keys: ['Space'], does: 'keys.skuCell' },
  { keys: ['⇧', 'Space'], does: 'keys.skuRow' },
  { keys: ['Alt', '↑'], does: 'keys.moveUp' },
  { keys: ['Alt', '↓'], does: 'keys.moveDown' },
]
