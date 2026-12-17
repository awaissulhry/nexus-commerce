import type { ReactNode } from 'react'
import { ArrowRight, Check, Ellipsis, Lock, Play, ScanLine, Undo2, User } from 'lucide-react'
import type { HandAct, HandReasonKey } from './model'

/** S5 N25 — the icon of each hand act and of each reason tile (pictures floor-person, floor-donefor), the same on the floor and in the office. */
export const HAND_ACT_ICON: Readonly<Record<HandAct, ReactNode>> = { start: <Play />, done: <Check />, give: <ArrowRight />, takeBack: <Undo2 /> }
export const HAND_REASON_ICON: Readonly<Record<HandReasonKey, ReactNode>> = { forgot: <ScanLine />, phone: <Lock />, away: <User />, other: <Ellipsis /> }
