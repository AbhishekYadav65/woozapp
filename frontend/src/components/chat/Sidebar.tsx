import { MessageCirclePlus, MessageSquarePlus, Mic, RefreshCw, Search, Settings, WifiOff, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { NavLink } from 'react-router'
import { errorMessage } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useConversations } from '../../hooks/queries'
import { useRealtime } from '../../socket/RealtimeProvider'
import type { Conversation } from '../../types/api'
import { formatListStamp, formatPhone, looksLikePhone } from '../../utils/format'
import { Logo } from '../Logo'
import { Alert, Avatar, Button, cx, IconButton } from '../ui'
import { NewChatPanel } from './NewChatPanel'
import { SettingsPanel } from './SettingsPanel'
import { StatusTicks } from './StatusTicks'

type Filter = 'all' | 'unread' | 'apps'
export type Panel = 'new-chat' | 'settings' | null

export function conversationTitle(c: Conversation): string {
  return c.integration?.name ?? c.other_user?.name ?? 'Unknown'
}

export function Sidebar({ panel, setPanel, newChatQuery }: {
  panel: Panel
  setPanel: (panel: Panel, query?: string) => void
  newChatQuery: string
}) {
  const { user } = useAuth()
  const { status } = useRealtime()
  const conversations = useConversations()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    const digits = q.replace(/\D/g, '')
    return (conversations.data ?? []).filter((c) => {
      if (filter === 'unread' && c.unread_count === 0) return false
      if (filter === 'apps' && c.conversation_type !== 'integration') return false
      if (!q) return true
      const phone = c.other_user?.phone_number.replace(/\D/g, '') ?? ''
      return conversationTitle(c).toLowerCase().includes(q) || (digits.length >= 3 && phone.includes(digits))
    })
  }, [conversations.data, search, filter])

  const unreadTotal = (conversations.data ?? []).filter((c) => c.unread_count > 0).length

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-white">
      <header className="flex h-16 shrink-0 items-center justify-between px-4">
        <Logo size={28} />
        <div className="flex items-center gap-0.5">
          <IconButton label="New chat" onClick={() => setPanel('new-chat')}>
            <MessageSquarePlus className="size-5" aria-hidden />
          </IconButton>
          <IconButton label="Settings" onClick={() => setPanel('settings')}>
            <Settings className="size-5" aria-hidden />
          </IconButton>
        </div>
      </header>

      {user && (
        <button
          type="button"
          onClick={() => setPanel('settings')}
          className="mx-2 flex items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors duration-150 hover:bg-hover"
        >
          <Avatar name={user.name} src={user.profile_picture} seed={user.id} size={40} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{user.name}</span>
            <ConnectionLabel status={status} />
          </span>
        </button>
      )}

      <ConnectionBanner status={status} />

      <div className="px-3 pt-2 pb-1">
        <label className="relative block">
          <span className="sr-only">Search chats</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-2" aria-hidden />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search chats or a number"
            className="h-10 w-full rounded-lg bg-panel pr-9 pl-9 text-base outline-none transition-shadow duration-150 focus:bg-white focus:ring-2 focus:ring-brand-500"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-full text-ink-2 hover:bg-line"
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </label>
      </div>

      <div className="flex gap-1.5 px-3 pt-1 pb-2" role="group" aria-label="Filter chats">
        {(
          [
            ['all', 'All'],
            ['unread', unreadTotal ? `Unread ${unreadTotal}` : 'Unread'],
            ['apps', 'Apps'],
          ] as [Filter, string][]
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
            className={cx(
              'h-8 rounded-full px-3 text-sm font-medium transition-colors duration-150',
              filter === value ? 'bg-brand-50 text-brand-700' : 'bg-panel text-ink-2 hover:bg-hover hover:text-ink',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <nav aria-label="Chats" className="min-h-0 flex-1 overflow-y-auto pb-2">
        {conversations.isPending ? (
          <ListSkeleton />
        ) : conversations.isError ? (
          <div className="space-y-3 p-4">
            <Alert>{errorMessage(conversations.error)}</Alert>
            <Button variant="secondary" size="sm" icon={<RefreshCw className="size-4" />} onClick={() => conversations.refetch()}>
              Try again
            </Button>
          </div>
        ) : visible.length === 0 ? (
          <EmptyList
            searching={!!search.trim() || filter !== 'all'}
            phone={looksLikePhone(search) ? search.trim() : null}
            onFind={() => setPanel('new-chat', looksLikePhone(search) ? search.trim() : '')}
          />
        ) : (
          <ul>
            {visible.map((c) => (
              <li key={c.id}>
                <ConversationRow conversation={c} me={user?.id ?? ''} />
              </li>
            ))}
          </ul>
        )}
      </nav>

      <NewChatPanel open={panel === 'new-chat'} initialQuery={newChatQuery} onClose={() => setPanel(null)} />
      <SettingsPanel open={panel === 'settings'} onClose={() => setPanel(null)} />
    </div>
  )
}

function ConnectionLabel({ status }: { status: string }) {
  if (status === 'connected') {
    return (
      <span className="flex items-center gap-1.5 text-sm text-brand-700">
        <span className="size-2 rounded-full bg-brand-500" aria-hidden />
        Online
      </span>
    )
  }
  return (
    <span className="flex items-center gap-1.5 text-sm text-warning">
      <span className="size-2 animate-pulse rounded-full bg-warning" aria-hidden />
      {status === 'connecting' ? 'Connecting…' : 'Reconnecting…'}
    </span>
  )
}

function ConnectionBanner({ status }: { status: string }) {
  // Hold back briefly so a normal connect doesn't flash a warning.
  const [show, setShow] = useState(false)
  const [lastStatus, setLastStatus] = useState(status)
  if (status !== lastStatus) {
    setLastStatus(status)
    setShow(false)
  }
  useEffect(() => {
    if (status === 'connected') return
    const timer = window.setTimeout(() => setShow(true), status === 'connecting' ? 2_500 : 800)
    return () => window.clearTimeout(timer)
  }, [status])
  if (!show) return null
  return (
    <div role="status" className="mx-3 mt-2 flex gap-2.5 rounded-lg bg-warning-50 px-3 py-2.5 text-sm text-warning">
      <WifiOff className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        <span className="font-medium">Not connected.</span> Trying to reach WoozApp; a server waking from sleep can take
        up to a minute. Messages sync automatically once connected.
      </span>
    </div>
  )
}

function ConversationRow({ conversation: c, me }: { conversation: Conversation; me: string }) {
  const { isOnline, isTyping } = useRealtime()
  const title = conversationTitle(c)
  const last = c.last_message
  const mine = last?.sender_user_id === me
  const typing = isTyping(c.id)
  const app = c.conversation_type === 'integration'
  return (
    <NavLink
      to={`/chat/${c.id}`}
      className={({ isActive }) =>
        cx(
          'mx-2 flex items-center gap-3 rounded-xl px-2.5 py-2.5 transition-colors duration-150',
          isActive ? 'bg-brand-50' : 'hover:bg-hover',
        )
      }
    >
      {app ? (
        <Avatar name={title} app label={c.integration?.icon} size={48} />
      ) : (
        <Avatar
          name={title}
          src={c.other_user?.profile_picture}
          seed={c.other_user?.id}
          size={48}
          online={!!c.other_user && isOnline(c.other_user.id, c.other_user.is_online)}
        />
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="truncate text-md font-medium text-ink">{title}</span>
          {app && (
            <span className="shrink-0 rounded bg-brand-50 px-1.5 py-px text-2xs font-semibold text-brand-700">App</span>
          )}
          {c.last_message_at && (
            <time
              dateTime={c.last_message_at}
              className={cx(
                'ml-auto shrink-0 text-xs tabular-nums',
                c.unread_count ? 'font-medium text-brand-600' : 'text-ink-2',
              )}
            >
              {formatListStamp(c.last_message_at)}
            </time>
          )}
        </span>
        <span className="mt-0.5 flex items-center gap-1">
          {typing ? (
            <span className="truncate text-base font-medium text-brand-600">typing…</span>
          ) : (
            <>
              {mine && last && <StatusTicks status={last.status} />}
              {last?.message_type === 'voice' && <Mic className="size-4 shrink-0 text-ink-2" aria-hidden />}
              <span className="truncate text-base text-ink-2">
                {last
                  ? last.message_type === 'voice'
                    ? last.content || 'Voice message'
                    : last.content
                  : c.other_user
                    ? formatPhone(c.other_user.phone_number)
                    : ''}
              </span>
            </>
          )}
          {c.unread_count > 0 && (
            <span
              className="ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 px-1.5 text-2xs font-semibold text-white tabular-nums"
              aria-label={`${c.unread_count} unread`}
            >
              {c.unread_count > 99 ? '99+' : c.unread_count}
            </span>
          )}
        </span>
      </span>
    </NavLink>
  )
}

function ListSkeleton() {
  return (
    <ul aria-label="Loading chats" className="animate-pulse">
      {Array.from({ length: 7 }, (_, i) => (
        <li key={i} className="mx-2 flex items-center gap-3 px-2.5 py-2.5">
          <span className="size-12 shrink-0 rounded-full bg-hover" />
          <span className="flex-1 space-y-2">
            <span className="block h-3.5 w-2/5 rounded bg-hover" />
            <span className="block h-3 w-4/5 rounded bg-hover" />
          </span>
        </li>
      ))}
    </ul>
  )
}

function EmptyList({ searching, phone, onFind }: { searching: boolean; phone: string | null; onFind: () => void }) {
  if (searching) {
    return (
      <div className="px-6 py-10 text-center">
        <p className="font-medium">No chats match</p>
        {phone ? (
          <>
            <p className="mt-1 text-sm text-ink-2">Look up {phone} in the WoozApp directory instead.</p>
            <Button size="sm" variant="secondary" className="mt-3" onClick={onFind}>
              Find this number
            </Button>
          </>
        ) : (
          <p className="mt-1 text-sm text-ink-2">Try a different name or clear the filter.</p>
        )}
      </div>
    )
  }
  return (
    <div className="px-6 py-12 text-center">
      <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-brand-50 text-brand-600">
        <MessageCirclePlus className="size-6" aria-hidden />
      </span>
      <p className="font-medium">No chats yet</p>
      <p className="mx-auto mt-1 max-w-[30ch] text-sm text-ink-2">
        Find someone by their mobile number to start your first conversation.
      </p>
      <Button size="sm" className="mt-4" onClick={onFind}>
        Start a chat
      </Button>
    </div>
  )
}
