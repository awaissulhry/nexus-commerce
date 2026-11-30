'use client'

import type { ReactElement } from 'react'
import { WithMessages } from '../../../../record-panels/i18n'
import { STRUCTURE_NS } from '../model'
import {
  AddPersonWindow,
  CloseWindow,
  MergeWindow,
  MoveWindow,
  PersonWindow,
  ReadyMadeWindow,
  TakeOutWindow,
  UnitWindow,
  type AddPersonWindowModel,
  type CloseWindowModel,
  type MergeWindowModel,
  type MoveWindowModel,
  type PersonWindowModel,
  type ReadyMadeWindowModel,
  type TakeOutWindowModel,
  type UnitWindowModel,
} from '../view/StructureWindows'

/**
 * owb-ss-lm3e — the windows of People › Factory structure, one a design case (`/design/SCR-owb-structure-windows/<case>`), so they can be
 * shot beside the prototype (a no-two-factor person only reads the structure on the test server). Draws the window open with made-up
 * data; its buttons do nothing here.
 */
export type WindowsLabModel =
  | { readonly kind: 'unit'; readonly model: UnitWindowModel }
  | { readonly kind: 'move'; readonly model: MoveWindowModel }
  | { readonly kind: 'merge'; readonly model: MergeWindowModel }
  | { readonly kind: 'close'; readonly model: CloseWindowModel }
  | { readonly kind: 'ready'; readonly model: ReadyMadeWindowModel }
  | { readonly kind: 'person'; readonly model: PersonWindowModel }
  | { readonly kind: 'add'; readonly model: AddPersonWindowModel }
  | { readonly kind: 'takeOut'; readonly model: TakeOutWindowModel }

const none = () => undefined

export function StructureWindowsLab({ model }: { model: WindowsLabModel }): ReactElement | null {
  return (
    <WithMessages namespaces={[STRUCTURE_NS]}>
      <Lab model={model} />
    </WithMessages>
  )
}

function Lab({ model }: { model: WindowsLabModel }): ReactElement | null {
  switch (model.kind) {
    case 'unit':
      return (
        <UnitWindow
          model={model.model}
          actions={{ onClose: none, onTeam: none, onName: none, onKind: none, onAbout: none, onLetters: none, onIcon: none, onColour: none, onLeader: none, onStandIn: none, onStandInUntil: none, onWorksFor: none, onMax: none, onTakesNew: none, onSave: none }}
        />
      )
    case 'move':
      return <MoveWindow model={model.model} actions={{ onClose: none, onQuery: none, onPick: none, onBack: none, onMove: none }} />
    case 'merge':
      return <MergeWindow model={model.model} actions={{ onClose: none, onQuery: none, onTick: none, onNext: none, onBack: none, onKeep: none, onName: none, onLeader: none, onMerge: none }} />
    case 'close':
      return <CloseWindow model={model.model} onClose={none} onMerge={none} onConfirm={none} />
    case 'ready':
      return <ReadyMadeWindow model={model.model} onClose={none} onPick={none} onApply={none} />
    case 'person':
      return <PersonWindow model={model.model} actions={{ onClose: none, onRole: none, onPhone: none, onSpeaks: none, onSince: none, onSave: none }} />
    case 'add':
      return <AddPersonWindow model={model.model} actions={{ onClose: none, onFirst: none, onLast: none, onRole: none, onUnit: none, onStart: none, onAdd: none }} />
    case 'takeOut':
      return <TakeOutWindow model={model.model} actions={{ onClose: none, onLastDay: none, onTakeOut: none }} />
  }
}
