import { Mic, Pause, Play } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { apiBlob, errorMessage } from '../../api/client'
import type { VoiceMeta } from '../../types/api'
import { cx, Spinner } from '../ui'

/** Same cap as the server's VOICE_MAX_SECONDS default. */
export const MAX_VOICE_MS = 180_000

// Opus in WebM (Chrome, Edge, Firefox, Android), Opus in Ogg, AAC in MP4 (Safari).
const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '0:00'
  const total = Math.round(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export function isVoiceMeta(value: unknown): value is VoiceMeta {
  return typeof value === 'object' && value !== null && typeof (value as VoiceMeta).media_id === 'string'
}

export function voiceSupported(): boolean {
  return typeof window !== 'undefined' && 'MediaRecorder' in window && !!navigator.mediaDevices?.getUserMedia
}

type Recording = { blob: Blob; durationMs: number }

/** Microphone recording with MediaRecorder. `stop()` resolves with the clip; `cancel()` throws it away. */
export function useRecorder(onLimit?: () => void) {
  const [recording, setRecording] = useState(false)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const startedAt = useRef(0)
  const finish = useRef<((r: Recording | null) => void) | null>(null)
  const discard = useRef(false)
  const onLimitRef = useRef(onLimit)
  useEffect(() => {
    onLimitRef.current = onLimit
  })

  const release = useCallback(() => {
    recorder.current?.stream.getTracks().forEach((t) => t.stop())
    recorder.current = null
    setRecording(false)
  }, [])

  useEffect(() => {
    if (!recording) return
    const timer = window.setInterval(() => {
      const ms = Date.now() - startedAt.current
      setElapsedMs(ms)
      if (ms >= MAX_VOICE_MS) onLimitRef.current?.()
    }, 200)
    return () => window.clearInterval(timer)
  }, [recording])

  // Leaving the chat mid-recording turns the microphone off.
  useEffect(
    () => () => {
      discard.current = true
      if (recorder.current?.state === 'recording') recorder.current.stop()
      recorder.current?.stream.getTracks().forEach((t) => t.stop())
    },
    [],
  )

  const start = useCallback(async () => {
    setError(null)
    if (!voiceSupported()) {
      setError('This browser can’t record audio.')
      return
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch (e) {
      const name = (e as Error).name
      setError(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Allow microphone access to record a voice note.'
          : 'No microphone was found.',
      )
      return
    }
    const mimeType = RECORDING_TYPES.find((t) => MediaRecorder.isTypeSupported?.(t))
    const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
    chunks.current = []
    discard.current = false
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.current.push(e.data)
    }
    rec.onstop = () => {
      const durationMs = Math.min(Date.now() - startedAt.current, MAX_VOICE_MS)
      const type = (rec.mimeType || mimeType || 'audio/webm').replace(/\s+/g, '')
      const blob = new Blob(chunks.current, { type })
      release()
      finish.current?.(discard.current || !blob.size ? null : { blob, durationMs })
      finish.current = null
    }
    recorder.current = rec
    startedAt.current = Date.now()
    setElapsedMs(0)
    rec.start(250)
    setRecording(true)
  }, [release])

  const stopWith = useCallback((keep: boolean) => {
    const rec = recorder.current
    if (!rec || rec.state !== 'recording') return Promise.resolve(null)
    discard.current = !keep
    return new Promise<Recording | null>((resolve) => {
      finish.current = resolve
      rec.stop()
    })
  }, [])

  const stop = useCallback(() => stopWith(true), [stopWith])
  const cancel = useCallback(() => void stopWith(false), [stopWith])

  return { recording, elapsedMs, error, setError, start, stop, cancel }
}

// Downloaded audio, kept for the session so replaying or scrolling back never refetches.
const audioUrls = new Map<string, Promise<string>>()

function audioUrl(mediaId: string): Promise<string> {
  let url = audioUrls.get(mediaId)
  if (!url) {
    url = apiBlob(`/media/${mediaId}`).then((blob) => URL.createObjectURL(blob))
    url.catch(() => audioUrls.delete(mediaId))
    audioUrls.set(mediaId, url)
  }
  return url
}

/** A voice-note bubble body: play/pause, seek bar and time. Audio is fetched on first play. */
export function VoicePlayer({ meta, mine }: { meta: VoiceMeta; mine: boolean }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(meta.duration_ms ?? 0)
  const [error, setError] = useState<string | null>(null)

  const toggle = async () => {
    const el = audio.current
    if (!el) return
    if (playing) {
      el.pause()
      return
    }
    setError(null)
    try {
      if (!el.src) {
        setLoading(true)
        el.src = await audioUrl(meta.media_id)
        setLoaded(true)
      }
      await el.play()
    } catch (e) {
      setError(e instanceof Error && e.name === 'NotSupportedError' ? 'This browser can’t play this audio.' : errorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  const progress = duration > 0 ? Math.min(position / duration, 1) : 0
  return (
    <div className="flex min-w-[220px] items-center gap-2.5 py-0.5">
      <button
        type="button"
        onClick={() => void toggle()}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className={cx(
          'flex size-10 shrink-0 items-center justify-center rounded-full text-white transition-colors duration-150',
          mine ? 'bg-brand-600 hover:bg-brand-700' : 'bg-ink-2 hover:bg-ink',
        )}
      >
        {loading ? (
          <Spinner className="size-4 text-white" />
        ) : playing ? (
          <Pause className="size-4" aria-hidden />
        ) : (
          <Play className="size-4 translate-x-px" aria-hidden />
        )}
      </button>
      <div className="min-w-0 flex-1">
        <input
          type="range"
          min={0}
          max={1000}
          value={Math.round(progress * 1000)}
          aria-label="Voice message position"
          disabled={!loaded}
          onChange={(e) => {
            const el = audio.current
            if (el && duration > 0) el.currentTime = (Number(e.target.value) / 1000) * (duration / 1000)
          }}
          className="voice-seek block w-full"
          style={{ ['--progress' as string]: `${progress * 100}%` }}
        />
        <p className="mt-0.5 flex items-center gap-1 text-2xs text-ink-2 tabular-nums">
          <Mic className="size-3" aria-hidden />
          {playing || position > 0 ? formatDuration(position) : formatDuration(duration)}
        </p>
        {error && <p className="text-2xs text-danger">{error}</p>}
      </div>
      <audio
        ref={audio}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false)
          setPosition(0)
        }}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime * 1000)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d) && d > 0) setDuration(d * 1000) // recorder WebM often reports Infinity
        }}
        className="hidden"
      />
    </div>
  )
}
