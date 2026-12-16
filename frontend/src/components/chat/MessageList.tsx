import { BellRing, ChevronDown, RotateCw, Trash2 } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { DisplayMessage } from '../../types/api'
import { formatDateTime, formatDayLabel, formatTime, humanize, sameDay } from '../../utils/format'
import { cx, Spinner } from '../ui'
import { StatusTicks } from './StatusTicks'
import { isVoiceMeta, VoicePlayer } from './voice'

const GROUP_GAP_MS = 5 * 60_000

function sameSender(a: DisplayMessage, b: DisplayMessage) {
  return a.sender_user_id === b.sender_user_id && a.sender_integration_id === b.sender_integration_id
}

export function MessageList({
  items,
  me,
  hasMore,
  loadingMore,
  loadMore,
  onRetry,
  onDiscard,
}: {
  items: DisplayMessage[]
  me: string
  hasMore: boolean
  loadingMore: boolean
  loadMore: () => void
  onRetry: (clientId: string) => void
  onDiscard: (clientId: string) => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  const heightBeforeOlder = useRef<number | null>(null)
  const pinned = useRef(true)
  const [showJump, setShowJump] = useState(false)

  const keyOf = (m: DisplayMessage) => m.client_id ?? m.id
  const firstKey = items.length ? keyOf(items[0]) : ''
  const last = items.at(-1)
  const lastKey = last ? keyOf(last) : ''

  // Older page prepended: keep what the reader was looking at in place.
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && heightBeforeOlder.current !== null) {
      el.scrollTop += el.scrollHeight - heightBeforeOlder.current
      heightBeforeOlder.current = null
    }
  }, [firstKey])

  // New message at the bottom: follow it when already at the bottom, or when I sent it.
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (pinned.current || last?.sender_user_id === me) el.scrollTop = el.scrollHeight
  }, [lastKey, last?.sender_user_id, me])

  useEffect(() => {
    const target = sentinel.current
    const root = scroller.current
    if (!target || !root || !hasMore || loadingMore || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          heightBeforeOlder.current = root.scrollHeight
          loadMore()
        }
      },
      { root, rootMargin: '300px 0px 0px 0px' },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [hasMore, loadingMore, loadMore])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    pinned.current = distance < 80
    setShowJump(distance > 400)
  }

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        onScroll={onScroll}
        className="chat-canvas h-full overflow-y-auto overscroll-contain py-3"
        role="log"
        aria-live="polite"
        aria-label="Messages"
      >
        <div ref={sentinel} aria-hidden className="h-px" />
        {loadingMore && (
          <div className="flex justify-center py-2">
            <Spinner className="size-5" />
          </div>
        )}
        {!hasMore && items.length > 0 && (
          <p className="mx-auto mb-3 w-fit rounded-lg bg-white/80 px-3 py-1.5 text-center text-xs text-ink-2 shadow-bubble">
            This is the beginning of the conversation
          </p>
        )}
        {items.map((m, i) => {
          const prev = items[i - 1]
          const newDay = !prev || !sameDay(prev.created_at, m.created_at)
          const first =
            newDay ||
            !sameSender(prev, m) ||
            new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() > GROUP_GAP_MS
          return (
            <Fragment key={keyOf(m)}>
              {newDay && (
                <div className="sticky top-1 z-10 my-3 flex justify-center">
                  <span className="rounded-lg bg-white px-3 py-1 text-xs font-medium text-ink-2 shadow-bubble">
                    {formatDayLabel(m.created_at)}
                  </span>
                </div>
              )}
              <Bubble message={m} mine={m.sender_user_id === me} first={first} onRetry={onRetry} onDiscard={onDiscard} />
            </Fragment>
          )
        })}
      </div>
      {showJump && (
        <button
          type="button"
          aria-label="Jump to latest messages"
          onClick={() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' })}
          className="absolute right-4 bottom-4 flex size-10 items-center justify-center rounded-full bg-white text-ink-2 shadow-pop transition-colors duration-150 hover:text-ink"
        >
          <ChevronDown className="size-5" aria-hidden />
        </button>
      )}
    </div>
  )
}

function Bubble({
  message: m,
  mine,
  first,
  onRetry,
  onDiscard,
}: {
  message: DisplayMessage
  mine: boolean
  first: boolean
  onRetry: (clientId: string) => void
  onDiscard: (clientId: string) => void
}) {
  const notification = m.message_type === 'notification'
  const voice = m.message_type === 'voice' && isVoiceMeta(m.metadata) ? m.metadata : null
  const category = typeof m.metadata.category === 'string' ? m.metadata.category : null
  const reference = typeof m.metadata.reference_id === 'string' ? m.metadata.reference_id : null
  const failed = m.status === 'failed'
  return (
    <div className={cx('flex flex-col px-[4%] lg:px-[6%]', mine ? 'items-end' : 'items-start', first ? 'mt-2.5' : 'mt-0.5')}>
      <div
        className={cx(
          'relative max-w-[min(85%,600px)] animate-rise rounded-[10px] px-2.5 pt-1.5 pb-2 text-[0.9rem] leading-[1.45] shadow-bubble',
          mine ? 'bg-bubble-out' : 'bg-white',
          first && (mine ? 'rounded-tr-[3px]' : 'rounded-tl-[3px]'),
          notification && 'min-w-[min(260px,85%)]',
        )}
      >
        {notification && (
          <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-brand-700">
            <BellRing className="size-3.5" aria-hidden />
            Notification
            {category && <span className="font-normal text-ink-2">· {humanize(category)}</span>}
          </p>
        )}
        {voice && <VoicePlayer meta={voice} mine={mine} />}
        {(!voice || m.content) && (
          <p className="break-words whitespace-pre-wrap [overflow-wrap:anywhere]">
            {m.content}
            {/* reserves room so the timestamp never overlaps the last line */}
            <span className={cx('inline-block', mine ? 'w-[78px]' : 'w-[54px]')} aria-hidden />
          </p>
        )}
        {voice && !m.content && <div className="h-3" aria-hidden />}
        {reference && <p className="mt-1 font-mono text-xs text-ink-2">Ref {reference}</p>}
        <span className="absolute right-2 bottom-1 flex items-center gap-1 text-2xs text-ink-2 tabular-nums">
          <time dateTime={m.created_at} title={formatDateTime(m.created_at)}>
            {formatTime(m.created_at)}
          </time>
          {mine && <StatusTicks status={m.status} />}
        </span>
      </div>
      {failed && m.client_id && (
        <div className="mt-1 flex items-center gap-1 text-xs text-danger">
          <span>{'error' in m && m.error ? m.error : 'Not sent'}</span>
          <button
            type="button"
            onClick={() => onRetry(m.client_id!)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium hover:bg-danger-50"
          >
            <RotateCw className="size-3" aria-hidden /> Retry
          </button>
          <button
            type="button"
            onClick={() => onDiscard(m.client_id!)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-ink-2 hover:bg-hover"
          >
            <Trash2 className="size-3" aria-hidden /> Delete
          </button>
        </div>
      )}
    </div>
  )
}
