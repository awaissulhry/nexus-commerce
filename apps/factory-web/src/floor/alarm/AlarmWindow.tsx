'use client'

import { useAlarm } from './use-alarm'
import { AlarmWindowView, type AlarmAction } from './view/AlarmView'

/** Me › "Ring for help": how this phone's alarm stands, the test ring, on and off. */
export function AlarmWindow({ onClose }: { onClose: () => void }) {
  const alarm = useAlarm(true)
  const act = (action: AlarmAction) => {
    if (action === 'turnOn') return alarm.turnOn()
    if (action === 'again') return alarm.ringAgain()
    if (action === 'noSound') return alarm.noSound()
    if (action === 'turnOff') return alarm.turnOff()
    return onClose()
  }
  return <AlarmWindowView model={alarm} onAction={act} />
}
