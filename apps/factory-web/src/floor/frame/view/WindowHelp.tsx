'use client'

import { TriangleAlert } from 'lucide-react'
import { FloorButton } from '@nexus/ui/floor'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import './window-help.css'

/** The red Help in the head of every window of the floor: the page's own is under the window (lib/window-shell/window-help). */
export function WindowHelp({ onPress }: { readonly onPress: () => void }) {
  const fw = useFloorWords('floor')
  return (
    <FloorButton size="sm" variant="secondary" className="fw-fhead-help fw-window-help" data-help="true" icon={<TriangleAlert />} onClick={onPress}>
      {fw('frame.help')}
    </FloorButton>
  )
}
