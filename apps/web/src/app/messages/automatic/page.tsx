import { BeingBuilt } from '../_shell/BeingBuilt'
import { RulesToday } from '../_shell/ReadyToday'

/** Messages › Automatic: "What does Nexus ask by itself?" The page itself comes with the next step. */
export default function AutomaticPage() {
  return <BeingBuilt title="Automatic" coming="Here you will switch the size check on, write its text for each product, and see what goes out. Until then nothing is sent by itself." ready="What is there today"><RulesToday /></BeingBuilt>
}
