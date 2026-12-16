type Handler = (...args: unknown[]) => void
type AckReply = (event: string, payload: Record<string, unknown>) => unknown

/** Stand-in for a socket.io-client Socket. Tests play the server with `serverConnect` and `fire`. */
export class FakeSocket {
  connected = false
  active = true
  emitted: { event: string; payload: Record<string, unknown> }[] = []
  ackReply: AckReply = () => ({ ok: false, error: { code: 'no_reply', message: 'No reply configured' } })
  private handlers = new Map<string, Handler[]>()

  constructor(readonly options: Record<string, unknown>) {}

  on(event: string, handler: Handler) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler])
    return this
  }
  removeAllListeners() {
    this.handlers.clear()
    return this
  }
  connect() {
    return this
  }
  disconnect() {
    this.connected = false
    return this
  }
  emit(event: string, payload: Record<string, unknown>) {
    this.emitted.push({ event, payload })
    return this
  }
  timeout() {
    return {
      emitWithAck: async (event: string, payload: Record<string, unknown>) => {
        this.emitted.push({ event, payload })
        return this.ackReply(event, payload)
      },
    }
  }

  serverConnect() {
    this.connected = true
    this.fire('connect')
  }
  fire(event: string, ...args: unknown[]) {
    for (const handler of this.handlers.get(event) ?? []) handler(...args)
  }
  sent(event: string) {
    return this.emitted.filter((e) => e.event === event).map((e) => e.payload)
  }
}

export const sockets: FakeSocket[] = []

export function io(_url: string, options: Record<string, unknown>) {
  const socket = new FakeSocket(options)
  sockets.push(socket)
  return socket
}

export function lastSocket(): FakeSocket {
  const socket = sockets.at(-1)
  if (!socket) throw new Error('No socket was opened')
  return socket
}
