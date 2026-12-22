import type { RepairAct, RepairFound } from '@nexus/factory-domain/plant/repairs/rules'
import type { Machine, Symptom } from '../../_shared/api'
import type { StepUpState } from '../../_shared/parts'
import type { MachineTab } from '../../_tabs/MachineTabs'
import type { Repair, Repairs } from '../api'

/** What the page of Repairs draws, and what a person can do on it. */

export type Bad = 'RUNS' | 'STANDS' | 'UNSAFE'

export type RepairDialog =
  | { readonly kind: 'works'; readonly repair: Repair; readonly found: RepairFound; readonly done: string; readonly checked: string }
  | { readonly kind: 'wait'; readonly repair: Repair; readonly part: string }
  | { readonly kind: 'which'; readonly repair: Repair; readonly query: string; readonly found: readonly MachineChoice[] | null; readonly machineId: string | null }
  | { readonly kind: 'report'; readonly query: string; readonly found: readonly MachineChoice[] | null; readonly machine: MachineChoice | null; readonly symptoms: readonly Symptom[] | null; readonly symptomId: string | null; readonly words: string; readonly bad: Bad; readonly photo: File | null }
  | { readonly kind: 'photos'; readonly repair: Repair; readonly addresses: readonly string[] | null }

export type MachineChoice = Pick<Machine, 'id' | 'assetNumber' | 'class' | 'station' | 'companyId' | 'siteId'>

export interface RepairsModel {
  readonly all: Repairs | null
  readonly problem: string | null
  readonly prefix: string
  readonly tabs: readonly MachineTab[]
  /** The repair a press is on its way for. */
  readonly busyId: string | null
  readonly dialog: RepairDialog | null
  readonly dialogBusy: boolean
  readonly dialogProblem: string | null
  readonly stepUp: StepUpState
  /** The plant's own pages behind "More": who may open its rules. */
  readonly rules: boolean
}

export type RepairsAction =
  | { readonly type: 'act'; readonly repair: Repair; readonly act: RepairAct | 'ORDER' }
  | { readonly type: 'report' }
  | { readonly type: 'photos'; readonly repair: Repair }
  | { readonly type: 'dialog'; readonly dialog: RepairDialog }
  | { readonly type: 'find'; readonly query: string }
  | { readonly type: 'send' }
  | { readonly type: 'close' }
  | { readonly type: 'retry' }
  | { readonly type: 'code'; readonly code: string }
  | { readonly type: 'codeClose' }
export type OnRepairs = (action: RepairsAction) => void
