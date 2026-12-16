import { lazy, Suspense, type ReactNode } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router'
import { ChatRoute } from './components/chat/ChatView'
import { LogoMark } from './components/Logo'
import { Spinner } from './components/ui'
import { CONFIG_ERROR } from './config'
import { useAuth } from './context/AuthContext'
import { ChatLayout, EmptyChat } from './layouts/ChatLayout'
import { LoginPage } from './pages/LoginPage'
import { RegisterPage } from './pages/RegisterPage'
import { RealtimeProvider } from './socket/RealtimeProvider'

// The console is admin-only; keep it out of the chat bundle.
const DeveloperConsole = lazy(() => import('./pages/developer/DeveloperConsole'))

function FullScreenLoader() {
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-4 bg-panel" role="status">
      <LogoMark size={56} />
      <Spinner />
      <span className="sr-only">Loading WoozApp</span>
    </div>
  )
}

function RequireAuth() {
  const { status } = useAuth()
  const location = useLocation()
  if (status === 'loading') return <FullScreenLoader />
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: location.pathname }} />
  return (
    <RealtimeProvider>
      <Outlet />
    </RealtimeProvider>
  )
}

function PublicOnly({ children }: { children: ReactNode }) {
  const { status } = useAuth()
  if (status === 'loading') return <FullScreenLoader />
  return status === 'authenticated' ? <Navigate to="/" replace /> : children
}

function RequireAdmin({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  if (user?.role !== 'admin') {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-2 bg-panel p-8 text-center">
        <p className="text-lg font-semibold">Administrators only</p>
        <p className="text-ink-2">The developer console is available to WoozApp administrators.</p>
        <a href="/" className="mt-2 font-medium text-brand-600 hover:underline">
          Back to chats
        </a>
      </div>
    )
  }
  return children
}

export default function App() {
  if (CONFIG_ERROR) {
    return (
      <div className="flex h-dvh items-center justify-center p-8 text-center text-danger" role="alert">
        {CONFIG_ERROR}
      </div>
    )
  }
  return (
    <Routes>
      <Route path="/login" element={<PublicOnly><LoginPage /></PublicOnly>} />
      <Route path="/register" element={<PublicOnly><RegisterPage /></PublicOnly>} />
      <Route element={<RequireAuth />}>
        <Route element={<ChatLayout />}>
          <Route index element={<EmptyChat />} />
          <Route path="chat/:conversationId" element={<ChatRoute />} />
        </Route>
        <Route
          path="developer/*"
          element={
            <RequireAdmin>
              <Suspense fallback={<FullScreenLoader />}>
                <DeveloperConsole />
              </Suspense>
            </RequireAdmin>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
