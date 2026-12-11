import { LeftNavbar } from 'auto-oai-src/shell/navigation/LeftNavbar'
import { WindowContainer } from 'auto-oai-src/shell/windows/WindowContainer'
import { DesktopIcons } from 'auto-oai-src/shell/desktop/DesktopIcons'
import { RightPanel } from 'auto-oai-src/shell/right-panel'

export default function App() {
  return (
    <div className="mt-desktop">
      <LeftNavbar />
      <div className="mt-main"><DesktopIcons /></div>
      <WindowContainer />
      <RightPanel />
    </div>
  )
}
