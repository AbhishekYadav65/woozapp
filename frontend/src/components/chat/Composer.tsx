import { Mic, SendHorizontal, Trash2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { errorMessage } from '../../api/client'
import { cx, Spinner } from '../ui'
import { formatDuration, MAX_VOICE_MS, useRecorder, voiceSupported } from './voice'

const MAX = 4096
const drafts = new Map<string, string>() // unsent text survives switching chats

const roundButton =
  'flex size-11 shrink-0 items-center justify-center rounded-full transition-colors duration-150 disabled:cursor-not-allowed'

export function Composer({
  conversationId,
  onSend,
  onSendVoice,
  onTyping,
}: {
  conversationId: string
  onSend: (content: string) => void
  /** When given, an empty box shows a microphone button for voice notes. */
  onSendVoice?: (audio: Blob, durationMs: number) => Promise<void>
  onTyping?: (typing: boolean) => void
}) {
  const [text, setText] = useState(() => drafts.get(conversationId) ?? '')
  const [uploading, setUploading] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  // At the length limit the recorder asks us to stop and send what it has.
  const recorder = useRecorder(() => void sendRecording())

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
  const canRecord = !!onSendVoice && voiceSupported()

  const submit = () => {
    if (!content || tooLong) return
    onSend(content)
    setText('')
    onTyping?.(false)
    ref.current?.focus()
  }

  async function sendRecording() {
    const clip = await recorder.stop()
    if (!clip || !onSendVoice) return
    setUploading(true)
    try {
      await onSendVoice(clip.blob, clip.durationMs)
    } catch (e) {
      recorder.setError(`Voice note not sent: ${errorMessage(e)}`)
    } finally {
      setUploading(false)
    }
  }
  const bar =
    'flex shrink-0 items-end gap-2 border-t border-line bg-panel px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]'

  if (recorder.recording || uploading) {
    const left = Math.max(0, MAX_VOICE_MS - recorder.elapsedMs)
    return (
      <div className={bar} aria-label="Voice note">
        <button
          type="button"
          aria-label="Cancel voice note"
          disabled={uploading}
          onClick={recorder.cancel}
          className={cx(roundButton, 'text-danger hover:bg-danger-50 disabled:text-ink-3')}
        >
          <Trash2 className="size-5" aria-hidden />
        </button>
        <div className="flex min-h-11 flex-1 items-center gap-2.5 rounded-xl border border-line bg-white px-3.5" aria-live="polite">
          {uploading ? (
            <>
              <Spinner className="size-4" />
              <span className="text-ink-2">Sending voice note…</span>
            </>
          ) : (
            <>
              <span className="size-2.5 animate-pulse rounded-full bg-danger" aria-hidden />
              <span className="font-medium tabular-nums">{formatDuration(recorder.elapsedMs)}</span>
              <span className="text-ink-2">Recording</span>
              {left < 30_000 && <span className="ml-auto text-xs text-ink-2 tabular-nums">{formatDuration(left)} left</span>}
            </>
          )}
        </div>
        <button
          type="button"
          aria-label="Send voice note"
          disabled={uploading}
          onClick={() => void sendRecording()}
          className={cx(roundButton, 'bg-brand-600 text-white hover:bg-brand-700 disabled:bg-line-strong')}
        >
          <SendHorizontal className="size-5" aria-hidden />
        </button>
      </div>
    )
  }

  return (
    <div className="shrink-0">
      {recorder.error && (
        <p role="alert" className="border-t border-line bg-danger-50 px-4 py-1.5 text-sm text-danger">
          {recorder.error}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
        className={bar}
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
              onTyping?.(e.target.value.trim().length > 0)
            }}
            onBlur={() => onTyping?.(false)}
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
        {canRecord && !content ? (
          <button
            type="button"
            aria-label="Record voice note"
            onClick={() => void recorder.start()}
            className={cx(roundButton, 'bg-brand-600 text-white hover:bg-brand-700 active:bg-brand-800')}
          >
            <Mic className="size-5" aria-hidden />
          </button>
        ) : (
          <button
            type="submit"
            aria-label="Send message"
            disabled={!content || tooLong}
            className={cx(roundButton, 'bg-brand-600 text-white hover:bg-brand-700 active:bg-brand-800 disabled:bg-line-strong')}
          >
            <SendHorizontal className="size-5" aria-hidden />
          </button>
        )}
      </form>
    </div>
  )
}
