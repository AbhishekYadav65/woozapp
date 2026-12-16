import { ArrowLeft } from 'lucide-react'
import { Link, NavLink, Route, Routes } from 'react-router'
import { Logo } from '../../components/Logo'
import { cx } from '../../components/ui'
import { Docs } from './Docs'
import { IntegrationDetailPage, IntegrationsPage } from './Integrations'
import { ApiLogsPage, MessageLogsPage } from './Logs'
import { OverviewPage } from './Overview'

const tabs = [
  { to: '/developer', label: 'Overview', end: true },
  { to: '/developer/integrations', label: 'Integrations', end: false },
  { to: '/developer/api-logs', label: 'API logs', end: false },
  { to: '/developer/message-logs', label: 'Message logs', end: false },
  { to: '/developer/docs', label: 'API docs', end: false },
]

export default function DeveloperConsole() {
  return (
    <div className="min-h-dvh bg-panel">
      <header className="sticky top-0 z-20 border-b border-line bg-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4">
          <Link
            to="/"
            aria-label="Back to chats"
            title="Back to chats"
            className="flex size-10 items-center justify-center rounded-full text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink"
          >
            <ArrowLeft className="size-5" aria-hidden />
          </Link>
          <Logo size={26} />
          <span className="text-line-strong" aria-hidden>
            /
          </span>
          <span className="truncate font-medium text-ink-2">Developer console</span>
        </div>
        <nav aria-label="Developer console" className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4">
          {tabs.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) =>
                cx(
                  'relative px-3 pt-2 pb-3 text-base font-medium whitespace-nowrap transition-colors duration-150',
                  isActive
                    ? 'text-brand-700 after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-brand-600'
                    : 'text-ink-2 hover:text-ink',
                )
              }
            >
              {tab.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Routes>
          <Route index element={<OverviewPage />} />
          <Route path="integrations" element={<IntegrationsPage />} />
          <Route path="integrations/:integrationId" element={<IntegrationDetailPage />} />
          <Route path="api-logs" element={<ApiLogsPage />} />
          <Route path="message-logs" element={<MessageLogsPage />} />
          <Route path="docs" element={<Docs />} />
        </Routes>
      </main>
    </div>
  )
}
