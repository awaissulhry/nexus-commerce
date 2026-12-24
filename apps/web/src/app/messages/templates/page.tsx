import { BeingBuilt } from '../_shell/BeingBuilt'
import { TemplatesToday } from '../_shell/ReadyToday'

/** Messages › Templates: "My saved answers." The editor comes with the next step; the answers work in every chat already. */
export default function TemplatesPage() {
  return <BeingBuilt title="Templates" coming="Here you will write and change your saved answers. The ones below work already: in a chat press “Templates”, or type / and the short word." ready="Your saved answers"><TemplatesToday /></BeingBuilt>
}
