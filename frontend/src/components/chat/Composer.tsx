import { SendHorizontal } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cx } from '../ui'

const MAX = 4096
const drafts = new Map<string, string>() // unsent text survives switching chats

export function Composer({
  conversationId,
  onSend,
  onTyping,
}: {
  conversationId: string
  onSend: (content: string) => void
  onTyping: (typing: boolean) => void
}) {
  const [text, setText] = useState(() => drafts.get(conversationId) ?? '')
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    drafts.set(conversationId, text)
  }, [conversationId, text])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [text])

  useEffect(() => {
    // Desktop: ready to type. Phones: don't throw the keyboard up on open.
    if (window.matchMedia?.('(min-width: 1024px)').matches) ref.current?.focus()
  }, [conversationId])

  const content = text.trim()
  const tooLong = text.length > MAX

  const submit = () => {
    if (!content || tooLong) return
    onSend(content)
    setText('')
    onTyping(false)
    ref.current?.focus()
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      className="flex shrink-0 items-end gap-2 border-t border-line bg-panel px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]"
    >
      <div className="relative flex-1">
        <label htmlFor="composer" className="sr-only">
          Message
        </label>
        <textarea
          id="composer"
          ref={ref}
          rows={1}
          value={text}
          placeholder="Type a message"
          aria-invalid={tooLong || undefined}
          onChange={(e) => {
            setText(e.target.value)
            onTyping(e.target.value.trim().length > 0)
          }}
          onBlur={() => onTyping(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
          className={cx(
            'block max-h-40 min-h-11 w-full resize-none rounded-xl border bg-white px-3.5 py-2.5 text-md leading-6 outline-none transition-[border-color,box-shadow] duration-150 focus:ring-3',
            tooLong ? 'border-danger focus:ring-danger-50' : 'border-line focus:border-brand-500 focus:ring-brand-100',
          )}
        />
        {text.length > MAX - 300 && (
          <span
            className={cx('absolute right-3 -top-5 text-2xs tabular-nums', tooLong ? 'text-danger' : 'text-ink-2')}
            aria-live="polite"
          >
            {text.length}/{MAX}
          </span>
        )}
      </div>
      <button
        type="submit"
        aria-label="Send message"
        disabled={!content || tooLong}
        className="flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white transition-colors duration-150 hover:bg-brand-700 active:bg-brand-800 disabled:cursor-not-allowed disabled:bg-line-strong"
      >
        <SendHorizontal className="size-5" aria-hidden />
      </button>
    </form>
  )
}
