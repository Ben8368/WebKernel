import { LineIcon } from 'auto-oai-src/shared/LineIcon'
import { StaticAppButton, StaticAppSearch } from 'auto-oai-src/shared/StaticAppControls'

const categories = [['全部', 'app'], ['最新发布', 'clock'], ['已安装', 'package']] as const

export default function AppCenter() {
  return (
    <div className="app-preview store-preview">
      <aside className="app-preview-side" aria-label="应用分类">
        <div className="app-preview-nav">
          <StaticAppSearch label="搜索" />
          <ul>
            {categories.map(([label, icon], index) => (
              <li key={label} className="app-preview-nav-item" aria-current={index === 0 ? 'true' : undefined}>
                <LineIcon name={icon} />
                <span>{label}</span>
              </li>
            ))}
          </ul>
        </div>
        <footer className="store-preview-footer">
          <div className="app-side-footer"><LineIcon name="gear" /> 设置</div>
          <div className="app-side-footer"><LineIcon name="upload" /> 手动安装</div>
        </footer>
      </aside>
      <div className="app-preview-content">
        <div className="app-preview-empty store-preview-empty">
          <img src="/static/app/store-load-failed.png" alt="" width="150" height="150" />
          <span>加载失败</span>
          <StaticAppButton icon="refresh" label="刷新" />
        </div>
      </div>
    </div>
  )
}
