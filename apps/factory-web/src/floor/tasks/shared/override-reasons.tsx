import type { ReactNode } from 'react'
import { Clock, ListChecks, MessageSquareText, UsersRound, Wrench } from 'lucide-react'
import type { ReasonTile } from '@nexus/ui/floor/ReasonGrid/index'
import { overrideReasonLabel } from '@nexus/factory-domain/production/guards/rules'

/**
 * owr-b-64 — the floor's override reason TILES, ONE copy for every floor override window (the tablet's team-leader override, the phone's
 * "Do it anyway…"): the domain's OVERRIDE_REASONS (design operation.override: "a reason tile"), each with its icon and its words in the
 * person's language (en, it, ur — a list without Urdu words shows English). The icon map moved here from scans/view/OverrideDialog.tsx.
 */
export const OVERRIDE_TILE_ICONS: Readonly<Record<string, ReactNode>> = {
  COUNTED_AGAIN: <ListChecks />,
  EARLIER_LATE: <Clock />,
  COVERING_LINE: <UsersRound />,
  BACK_FROM_REWORK: <Wrench />,
  OTHER: <MessageSquareText />,
}

/** The tiles for the floor's ReasonGrid. */
export const overrideTiles = (reasons: readonly { readonly code: string; readonly label: { readonly it: string; readonly en: string; readonly ur?: string } }[], locale: string): ReasonTile[] =>
  reasons.map((reason) => ({ id: reason.code, label: overrideReasonLabel(reason, locale), icon: OVERRIDE_TILE_ICONS[reason.code] ?? <MessageSquareText />, tone: 'primary' }))
