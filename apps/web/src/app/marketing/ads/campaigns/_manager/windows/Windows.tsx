'use client'

/** Which window is open. Each one is its own part of the program and comes when somebody opens it. */
import dynamic from 'next/dynamic'
import type { AdsManagerAdLine, AdsManagerAnswer, AdsManagerCampaignLine, AdsManagerCompareAnswer, AdsManagerGroupLine, AdsManagerKeywordLine, AdsManagerPortfolioLine, AdsManagerProductLine, AdsManagerSearchLine } from '@nexus/shared/ads-manager'
import type { Step } from '../changes'
import type { Outcome } from '../send'
import type { RunTo, SmallLine } from '../small'
import type { Days, ManagerView } from '../view'

export type Opening =
  | { kind: 'change'; ids?: string[]; products?: string[]; what: string; start?: 'archive' }
  | { kind: 'review'; steps: Step[]; own?: boolean }
  | { kind: 'shop'; line: AdsManagerCampaignLine }
  | { kind: 'product'; id: string; tab: string }
  | { kind: 'goals'; products: AdsManagerProductLine[] }
  | { kind: 'cap'; line: AdsManagerPortfolioLine | null }
  | { kind: 'rename'; line: AdsManagerPortfolioLine }
  | { kind: 'archive'; lines: AdsManagerPortfolioLine[] }
  | { kind: 'where'; portfolio?: { id: string; name: string }; campaign?: { id: string; name: string }; rule?: string }
  | { kind: 'syncPortfolios' }
  | { kind: 'keyword' | 'block'; /** Of Amazon, or of one campaign of eBay (`searchUse.ts`). */ lines: AdsManagerSearchLine[] }
  | { kind: 'run'; to: RunTo; lines: SmallLine[] }
  | { kind: 'kept'; line: AdsManagerKeywordLine }
  | { kind: 'mode'; to: 'MANUAL' | 'AUTO'; lines: AdsManagerKeywordLine[] }
  | { kind: 'groupName'; line: AdsManagerGroupLine }
  | { kind: 'bids'; lines: SmallLine[]; how?: 'idea' }
  | { kind: 'word'; line: AdsManagerKeywordLine; all: AdsManagerKeywordLine[] }
  | { kind: 'ad'; line: AdsManagerAdLine; all: AdsManagerAdLine[] }
  | { kind: 'viewSave'; query: string; name?: string }
  | { kind: 'views' }
  | { kind: 'export'; /** The Amazon campaigns that are picked now. */ picked?: string[] }
  | { kind: 'copy'; line: AdsManagerCampaignLine }
  | { kind: 'promote'; listings?: string[] }

export interface WindowProps {
  query: Record<string, string>
  days: Days | null
  testMode: boolean
  view: ManagerView
  answer: AdsManagerAnswer | null
  compare: AdsManagerCompareAnswer | null
  onOpen: (o: Opening) => void
  onClose: () => void
  /** Something was written: the page reads again what it changed. */
  onChanged: (o: readonly Outcome[]) => void
  /** Show a saved view. */
  onView: (query: string) => void
}

const later = <P extends object>(load: () => Promise<React.ComponentType<P>>) => dynamic(load, { ssr: false })
const ChangeWindow = later(() => import('./ChangeWindow').then((m) => m.ChangeWindow))
const ReviewWindow = later(() => import('./ReviewWindow').then((m) => m.ReviewWindow))
const ShopWindow = later(() => import('./ShopWindow').then((m) => m.ShopWindow))
const ProductWindow = later(() => import('./ProductWindow').then((m) => m.ProductWindow))
const GoalWindow = later(() => import('./ProductWindow').then((m) => m.GoalWindow))
const CapWindow = later(() => import('./PortfolioWindows').then((m) => m.CapWindow))
const RenameWindow = later(() => import('./PortfolioWindows').then((m) => m.RenameWindow))
const ArchiveWindow = later(() => import('./PortfolioWindows').then((m) => m.ArchiveWindow))
const WhereWindow = later(() => import('./PortfolioWindows').then((m) => m.WhereWindow))
const SyncWindow = later(() => import('./PortfolioWindows').then((m) => m.SyncWindow))
const SearchWindow = later(() => import('./SearchWindow').then((m) => m.SearchWindow))
const EbayWordsWindow = later(() => import('./EbayWordsWindow').then((m) => m.EbayWordsWindow))
const RunWindow = later(() => import('./SmallWindows').then((m) => m.RunWindow))
const KeptWindow = later(() => import('./SmallWindows').then((m) => m.KeptWindow))
const ModeWindow = later(() => import('./SmallWindows').then((m) => m.ModeWindow))
const GroupNameWindow = later(() => import('./SmallWindows').then((m) => m.GroupNameWindow))
const BidsWindow = later(() => import('./SmallWindows').then((m) => m.BidsWindow))
const WordWindow = later(() => import('./WordWindow').then((m) => m.WordWindow))
const AdWindow = later(() => import('./WordWindow').then((m) => m.AdWindow))
const ViewSaveWindow = later(() => import('./ViewWindows').then((m) => m.ViewSaveWindow))
const ViewsWindow = later(() => import('./ViewWindows').then((m) => m.ViewsWindow))
const ExportWindow = later(() => import('./ExportWindow').then((m) => m.ExportWindow))
const CopyWindow = later(() => import('./EbayWindows').then((m) => m.CopyWindow))
const PromoteWindow = later(() => import('./EbayWindows').then((m) => m.PromoteWindow))

export function Windows({ opening: o, ...p }: WindowProps & { opening: Opening }) {
  switch (o.kind) {
    case 'change': return <ChangeWindow {...p} {...o} />
    case 'review': return <ReviewWindow {...p} steps={o.steps} own={o.own} />
    case 'shop': return <ShopWindow {...p} line={o.line} />
    case 'product': return <ProductWindow {...p} id={o.id} tab={o.tab} />
    case 'goals': return <GoalWindow products={o.products} onClose={p.onClose} />
    case 'cap': return <CapWindow {...p} line={o.line} />
    case 'rename': return <RenameWindow {...p} line={o.line} />
    case 'archive': return <ArchiveWindow {...p} lines={o.lines} />
    case 'where': return <WhereWindow portfolio={o.portfolio} campaign={o.campaign} ruleId={o.rule} onClose={() => { p.onChanged([]); p.onClose() }} />
    case 'syncPortfolios': return <SyncWindow {...p} />
    case 'keyword': case 'block': return o.lines[0]?.channel === 'EBAY' ? <EbayWordsWindow act={o.kind} lines={o.lines} days={p.days} onClose={p.onClose} onChanged={p.onChanged} /> : <SearchWindow {...p} act={o.kind} lines={o.lines} />
    case 'run': return <RunWindow {...p} to={o.to} lines={o.lines} />
    case 'kept': return <KeptWindow {...p} line={o.line} />
    case 'mode': return <ModeWindow {...p} to={o.to} lines={o.lines} />
    case 'groupName': return <GroupNameWindow {...p} line={o.line} />
    case 'bids': return <BidsWindow {...p} lines={o.lines} how={o.how} />
    case 'word': return <WordWindow {...p} line={o.line} all={o.all} />
    case 'ad': return <AdWindow {...p} line={o.line} all={o.all} />
    case 'viewSave': return <ViewSaveWindow query={o.query} name={o.name} onClose={p.onClose} />
    case 'views': return <ViewsWindow {...p} />
    case 'export': return <ExportWindow {...p} picked={o.picked} />
    case 'copy': return <CopyWindow {...p} line={o.line} />
    case 'promote': return <PromoteWindow {...p} listings={o.listings} />
  }
}
