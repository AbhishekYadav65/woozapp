import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Ban, EllipsisVertical, Info, ShieldOff } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { api, ApiError, errorMessage } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { useConversation, useMessages } from '../../hooks/queries'
import { keys } from '../../socket/cache'
import { useRealtime } from '../../socket/RealtimeProvider'
import type { Conversation, DisplayMessage } from '../../types/api'
import { formatLastSeen, formatPhone } from '../../utils/format'
import { Alert, Avatar, Button, IconButton, Spinner } from '../ui'
import { Composer } from './Composer'
import { MessageList } from './MessageList'
import { conversationTitle } from './Sidebar'

export function ChatRoute() {
  const { conversationId = '' } = useParams()
  return <ChatView key={conversationId} conversationId={conversationId} />
}

function ChatView({ conversationId }: { conversationId: string }) {
  const { user } = useAuth()
  const me = user!.id
  const { outbox, send, sendVoice, retry, discard, setTyping, markRead, setActiveConversation } = useRealtime()
  const conversation = useConversation(conversationId)
  const messages = useMessages(conversationId)

  useEffect(() => {
    setActiveConversation(conversationId)
    return () => setActiveConversation(null)
  }, [conversationId, setActiveConversation])

  const serverItems = useMemo(
    () => (messages.data ? [...messages.data.pages].reverse().flatMap((p) => p.items) : []),
    [messages.data],
  )
  const items = useMemo<DisplayMessage[]>(() => {
    const confirmed = new Set(serverItems.map((m) => m.client_id).filter(Boolean))
    return [...serverItems, ...outbox.filter((m) => m.conversation_id === conversationId && !confirmed.has(m.client_id))]
  }, [serverItems, outbox, conversationId])

  // Opening (or returning to) the chat marks what's on screen as read.
  const hasUnread =
    (conversation.data?.unread_count ?? 0) > 0 || serverItems.some((m) => m.recipient_user_id === me && m.status !== 'read')
  useEffect(() => {
    if (!hasUnread || messages.isPending) return
    const mark = () => document.visibilityState === 'visible' && markRead(conversationId)
    mark()
    document.addEventListener('visibilitychange', mark)
    return () => document.removeEventListener('visibilitychange', mark)
  }, [hasUnread, messages.isPending, conversationId, markRead])

  const { fetchNextPage } = messages
  const loadMore = useCallback(() => void fetchNextPage(), [fetchNextPage])

  if (conversation.isError && conversation.error instanceof ApiError && conversation.error.status === 404) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-panel p-8 text-center">
        <p className="text-lg font-semibold">This chat isn’t available</p>
        <p className="max-w-[40ch] text-ink-2">It may not exist, or you aren’t part of it.</p>
        <Link to="/" className="font-medium text-brand-600 hover:underline">
          Back to chats
        </Link>
      </div>
    )
  }

  const c = conversation.data
  return (
    <div className="flex h-full min-h-0 flex-col">
      {c ? <ChatHeader conversation={c} /> : <div className="h-16 shrink-0 border-b border-line bg-panel" />}
      {messages.isPending ? (
        <div className="chat-canvas flex flex-1 items-center justify-center">
          <Spinner />
        </div>
      ) : messages.isError ? (
        <div className="chat-canvas flex flex-1 flex-col items-center justify-center gap-3 p-6">
          <Alert>{errorMessage(messages.error)}</Alert>
          <Button variant="secondary" size="sm" onClick={() => messages.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <MessageList
          items={items}
          me={me}
          hasMore={!!messages.hasNextPage}
          loadingMore={messages.isFetchingNextPage}
          loadMore={loadMore}
          onRetry={retry}
          onDiscard={discard}
        />
      )}
      {c && (
        <Footer
          conversation={c}
          onSend={(text) => {
            if (c.other_user) send(c.id, c.other_user.id, text)
            else if (c.integration?.accepts_replies) send(c.id, null, text)
          }}
          onSendVoice={(audio, durationMs) => sendVoice(c.id, audio, durationMs)}
          onTyping={(t) => setTyping(c.id, t)}
        />
      )}
    </div>
  )
}

function ChatHeader({ conversation: c }: { conversation: Conversation }) {
  const { status, isOnline, lastSeen, isTyping } = useRealtime()
  const title = conversationTitle(c)
  const other = c.other_user
  let subtitle: string
  let live = false
  if (c.integration) {
    subtitle = c.integration.accepts_replies ? 'Application · replies go to the app' : 'Application notifications'
  } else if (other) {
    const presence = isTyping(c.id)
      ? 'typing…'
      : status !== 'connected'
        ? ''
        : isOnline(other.id, other.is_online)
          ? 'online'
          : formatLastSeen(lastSeen(other.id, other.last_seen))
    live = presence === 'typing…' || presence === 'online'
    subtitle = [formatPhone(other.phone_number), presence].filter(Boolean).join(' · ')
  } else {
    subtitle = ''
  }

  return (
    <header className="flex h-16 shrink-0 items-center gap-2 border-b border-line bg-panel px-2 lg:px-4">
      <Link
        to="/"
        aria-label="Back to chats"
        className="flex size-10 items-center justify-center rounded-full text-ink-2 hover:bg-hover lg:hidden"
      >
        <ArrowLeft className="size-5" aria-hidden />
      </Link>
      {c.integration ? (
        <Avatar name={title} app label={c.integration.icon} size={40} />
      ) : (
        <Avatar name={title} src={other?.profile_picture} seed={other?.id} size={40} />
      )}
      <div className="min-w-0 flex-1 pl-1">
        <h2 className="flex items-center gap-2 truncate text-md font-semibold">
          {title}
          {c.integration && (
            <span className="rounded bg-brand-50 px-1.5 py-px text-2xs font-semibold text-brand-700">App</span>
          )}
        </h2>
        <p
          className={live ? 'truncate text-sm text-brand-700' : 'truncate text-sm text-ink-2 tabular-nums'}
          title={c.integration?.description || undefined}
        >
          {subtitle}
        </p>
      </div>
      {other && <ContactMenu conversation={c} />}
    </header>
  )
}

function ContactMenu({ conversation: c }: { conversation: Conversation }) {
  const other = c.other_user!
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const qc = useQueryClient()
  const toggleBlock = useMutation({
    mutationFn: () => api(`/users/${other.id}/block`, { method: other.blocked_by_me ? 'DELETE' : 'POST' }),
    onSettled: () => {
      setOpen(false)
      qc.invalidateQueries({ queryKey: keys.conversation(c.id) })
      qc.invalidateQueries({ queryKey: keys.conversations })
    },
  })

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [open])

  return (
    <div ref={ref} className="relative">
      <IconButton label="Contact options" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}>
        <EllipsisVertical className="size-5" aria-hidden />
      </IconButton>
      {open && (
        <div role="menu" className="absolute top-11 right-0 z-30 w-56 rounded-xl border border-line bg-white py-1.5 shadow-pop">
          <button
            type="button"
            role="menuitem"
            disabled={toggleBlock.isPending}
            onClick={() => toggleBlock.mutate()}
            className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-base hover:bg-hover disabled:opacity-60"
          >
            {other.blocked_by_me ? (
              <ShieldOff className="size-4 text-ink-2" aria-hidden />
            ) : (
              <Ban className="size-4 text-danger" aria-hidden />
            )}
            <span className={other.blocked_by_me ? '' : 'text-danger'}>
              {other.blocked_by_me ? `Unblock ${other.name}` : `Block ${other.name}`}
            </span>
          </button>
        </div>
      )}
    </div>
  )
}

function Footer({
  conversation: c,
  onSend,
  onSendVoice,
  onTyping,
}: {
  conversation: Conversation
  onSend: (text: string) => void
  onSendVoice: (audio: Blob, durationMs: number) => Promise<void>
  onTyping: (typing: boolean) => void
}) {
  const qc = useQueryClient()
  const unblock = useMutation({
    mutationFn: () => api(`/users/${c.other_user!.id}/block`, { method: 'DELETE' }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: keys.conversation(c.id) })
      qc.invalidateQueries({ queryKey: keys.conversations })
    },
  })

  if (c.integration?.accepts_replies) {
    // Two-way application chat: no typing indicator (nobody is watching it type).
    return <Composer conversationId={c.id} onSend={onSend} onSendVoice={onSendVoice} />
  }
  if (c.integration) {
    return (
      <div className="flex shrink-0 items-center justify-center gap-2 border-t border-line bg-panel px-4 py-4 text-center text-sm text-ink-2">
        <Info className="size-4 shrink-0" aria-hidden />
        <span>
          {c.integration.name} sends notifications here. Replies aren’t delivered to the application.
        </span>
      </div>
    )
  }
  if (c.other_user?.blocked_by_me) {
    return (
      <div className="flex shrink-0 items-center justify-center gap-3 border-t border-line bg-panel px-4 py-3 text-sm text-ink-2">
        <span>You blocked {c.other_user.name}.</span>
        <Button size="sm" variant="secondary" loading={unblock.isPending} onClick={() => unblock.mutate()}>
          Unblock
        </Button>
      </div>
    )
  }
  return <Composer conversationId={c.id} onSend={onSend} onSendVoice={onSendVoice} onTyping={onTyping} />
}
