import { MessageSquarePlus } from 'lucide-react'
import { useCallback, useState } from 'react'
import { Outlet, useMatch, useOutletContext } from 'react-router'
import { type Panel, Sidebar } from '../components/chat/Sidebar'
import { LogoMark } from '../components/Logo'
import { Button, cx } from '../components/ui'

interface LayoutContext {
  openNewChat: () => void
}

export function ChatLayout() {
  const inChat = useMatch('/chat/:conversationId')
  const [panel, setPanelState] = useState<Panel>(null)
  const [newChatQuery, setNewChatQuery] = useState('')
  const setPanel = useCallback((next: Panel, query = '') => {
    setNewChatQuery(query)
    setPanelState(next)
  }, [])

  return (
    <div className="flex h-dvh overflow-hidden bg-panel">
      <aside
        className={cx(
          'h-full min-h-0 w-full shrink-0 flex-col border-line lg:flex lg:w-[380px] lg:border-r xl:w-[420px]',
          inChat ? 'hidden' : 'flex',
        )}
      >
        <Sidebar panel={panel} setPanel={setPanel} newChatQuery={newChatQuery} />
      </aside>
      <main className={cx('h-full min-h-0 min-w-0 flex-1 flex-col', inChat ? 'flex' : 'hidden lg:flex')}>
        <Outlet context={{ openNewChat: () => setPanel('new-chat') } satisfies LayoutContext} />
      </main>
    </div>
  )
}

export function EmptyChat() {
  const { openNewChat } = useOutletContext<LayoutContext>()
  return (
    <div className="flex h-full flex-col items-center justify-center bg-panel px-8 text-center">
      <LogoMark size={72} />
      <h1 className="mt-6 text-2xl font-semibold tracking-[-0.01em]">WoozApp for the web</h1>
      <p className="mt-2 max-w-[46ch] text-md text-ink-2">
        Pick a chat on the left, or start a new one with anyone registered on WoozApp. Notifications from connected
        applications arrive here too, marked <span className="font-medium text-brand-700">App</span>.
      </p>
      <Button className="mt-6" icon={<MessageSquarePlus className="size-4" aria-hidden />} onClick={openNewChat}>
        Start a new chat
      </Button>
    </div>
  )
}
