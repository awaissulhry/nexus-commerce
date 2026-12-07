import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { SettingsHistory } from '../../../../../../../areas/plant/settings/history/SettingsHistory'

export const generateMetadata = officeTitle('titles:office.plant.plantSettingsHistory')

/** Plant › Plant settings › Audit log (a new tab from ⋯ History, audit.read): every change of these settings, newest first. */
export default function PlantSettingsHistoryRoute() {
  return (
    <Suspense>
      <SettingsHistory />
    </Suspense>
  )
}
