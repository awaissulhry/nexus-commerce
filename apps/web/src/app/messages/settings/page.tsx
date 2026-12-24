import { BeingBuilt } from '../_shell/BeingBuilt'
import { ChannelsToday } from '../_shell/ReadyToday'

/** Messages › Settings: "Does each channel read and send?" The steps and the tests come with the next step. */
export default function SettingsPage() {
  return <BeingBuilt title="Settings" coming="Here you will connect each account step by step, test it, and set the reply time. Below you see what each channel does today." ready="Your channels"><ChannelsToday /></BeingBuilt>
}
