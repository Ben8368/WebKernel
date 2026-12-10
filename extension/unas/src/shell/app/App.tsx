import { LeftNavbar } from 'unas-src/shell/navigation/LeftNavbar'
import { WindowContainer } from 'unas-src/shell/windows/WindowContainer'
import { DesktopIcons } from 'unas-src/shell/desktop/DesktopIcons'
import { RightPanel } from 'unas-src/shell/right-panel'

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
