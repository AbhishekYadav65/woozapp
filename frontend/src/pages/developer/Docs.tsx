import { useState, type ReactNode } from 'react'
import { CopyButton, cx } from '../../components/ui'
import { API_BASE_URL } from '../../config'

const KEY = 'wz_live_YOUR_API_KEY'
const EXAM = 'Your examination is scheduled for today at 10:00 AM. Please arrive 15 minutes early.'

const sendBody = `{
  "to": "+919876543211",
  "message": "${EXAM}",
  "type": "notification",
  "metadata": {
    "source": "examination_portal",
    "category": "exam_reminder",
    "reference_id": "EXAM-2026-001"
  }
}`

function examples(base: string): Record<string, Record<'cURL' | 'Python' | 'JavaScript', string>> {
  return {
    send: {
      cURL: `curl -X POST "${base}/integrations/messages" \\
  -H "Authorization: Bearer ${KEY}" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: exam-2026-001-rahul" \\
  -d '${sendBody.replace(/\n\s*/g, ' ')}'`,
      Python: `import os
import requests

response = requests.post(
    "${base}/integrations/messages",
    headers={
        "Authorization": f"Bearer {os.environ['WOOZAPP_API_KEY']}",
        "Idempotency-Key": "exam-2026-001-rahul",
    },
    json={
        "to": "+919876543211",
        "message": "${EXAM}",
        "type": "notification",
        "metadata": {"category": "exam_reminder", "reference_id": "EXAM-2026-001"},
    },
    timeout=10,
)
response.raise_for_status()
print(response.json()["data"]["message_id"])`,
      JavaScript: `// Server-side only (Node 18+). Never ship an API key to a browser.
const response = await fetch("${base}/integrations/messages", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.WOOZAPP_API_KEY}\`,
    "Content-Type": "application/json",
    "Idempotency-Key": "exam-2026-001-rahul",
  },
  body: JSON.stringify({
    to: "+919876543211",
    message: "${EXAM}",
    type: "notification",
    metadata: { category: "exam_reminder", reference_id: "EXAM-2026-001" },
  }),
});
const body = await response.json();
if (!response.ok) throw new Error(\`\${body.error.code}: \${body.error.message}\`);
console.log(body.data.message_id);`,
    },
    bulk: {
      cURL: `curl -X POST "${base}/integrations/messages/bulk" \\
  -H "Authorization: Bearer ${KEY}" \\
  -H "Content-Type: application/json" \\
  -d '{"messages": [
        {"to": "+919876543211", "message": "Exam at 10:00 AM, Hall B"},
        {"to": "+919876543212", "message": "Exam at 11:30 AM, Hall C"}
      ]}'`,
      Python: `response = requests.post(
    "${base}/integrations/messages/bulk",
    headers={"Authorization": f"Bearer {os.environ['WOOZAPP_API_KEY']}"},
    json={"messages": [
        {"to": "+919876543211", "message": "Exam at 10:00 AM, Hall B"},
        {"to": "+919876543212", "message": "Exam at 11:30 AM, Hall C"},
    ]},
    timeout=30,
)
for result in response.json()["data"]["results"]:
    print(result["index"], result["status"], result.get("error"))`,
      JavaScript: `const response = await fetch("${base}/integrations/messages/bulk", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.WOOZAPP_API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    messages: [
      { to: "+919876543211", message: "Exam at 10:00 AM, Hall B" },
      { to: "+919876543212", message: "Exam at 11:30 AM, Hall C" },
    ],
  }),
});
const { data } = await response.json();
console.log(\`\${data.accepted} of \${data.total} accepted\`);`,
    },
    status: {
      cURL: `curl "${base}/integrations/messages/MESSAGE_ID" \\
  -H "Authorization: Bearer ${KEY}"`,
      Python: `response = requests.get(
    f"${base}/integrations/messages/{message_id}",
    headers={"Authorization": f"Bearer {os.environ['WOOZAPP_API_KEY']}"},
    timeout=10,
)
print(response.json()["data"]["status"])  # sent | delivered | read`,
      JavaScript: `const response = await fetch(\`${base}/integrations/messages/\${messageId}\`, {
  headers: { Authorization: \`Bearer \${process.env.WOOZAPP_API_KEY}\` },
});
const { data } = await response.json();
console.log(data.status); // sent | delivered | read`,
    },
  }
}

const sendResponse = `HTTP/1.1 201 Created

{
  "success": true,
  "message": "Notification accepted successfully",
  "data": {
    "message_id": "4f6c2a9e-8f2b-4c1e-9a57-2d1b0c7e5a10",
    "integration": "Examination Portal",
    "recipient": "+919876543211",
    "status": "sent",
    "created_at": "2026-12-16T04:30:00.123456+00:00"
  }
}`

const bulkResponse = `{
  "success": true,
  "message": "1 of 2 notifications accepted",
  "data": {
    "total": 2, "accepted": 1, "failed": 1,
    "results": [
      { "index": 0, "status": "accepted", "message_id": "…", "recipient": "+919876543211", … },
      { "index": 1, "status": "failed", "to": "+919876543212",
        "error": { "code": "recipient_not_found", "message": "No WoozApp account is registered with this phone number" } }
    ]
  }
}`

const statusResponse = `{
  "success": true,
  "data": {
    "message_id": "4f6c2a9e-8f2b-4c1e-9a57-2d1b0c7e5a10",
    "integration": "Examination Portal",
    "recipient": "+919876543211",
    "status": "read",
    "created_at": "2026-12-16T04:30:00.123456+00:00",
    "delivered_at": "2026-12-16T04:30:01.402119+00:00",
    "read_at": "2026-12-16T04:31:12.887310+00:00"
  }
}`

const errorShape = `{
  "success": false,
  "error": { "code": "recipient_not_found", "message": "No WoozApp account is registered with this phone number" }
}`

const verifyWebhook = `import hashlib, hmac, time

def verify(secret: str, header: str, body: bytes, tolerance: int = 300) -> bool:
    parts = dict(item.split("=", 1) for item in header.split(","))
    timestamp, signature = int(parts["t"]), parts["v1"]
    if abs(time.time() - timestamp) > tolerance:
        return False  # stale: possible replay
    expected = hmac.new(secret.encode(), f"{timestamp}.".encode() + body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)`

const errors: [number, string, string][] = [
  [400, 'invalid_payload', 'Body is not valid JSON, or a malformed Idempotency-Key.'],
  [401, 'missing_api_key / invalid_api_key', 'No Authorization header, or the key is unknown.'],
  [403, 'api_key_revoked / integration_inactive', 'The key was revoked, or the integration is deactivated.'],
  [404, 'recipient_not_found / message_not_found', 'No WoozApp account has that number, or the message isn’t yours.'],
  [409, 'idempotency_conflict', 'The Idempotency-Key was already used with a different body.'],
  [422, 'validation_error / invalid_phone', 'A field is missing or invalid; `details` lists each field.'],
  [429, 'rate_limited', 'Too many requests for this key. Wait for `Retry-After` seconds.'],
  [500, 'internal_error', 'Unexpected server error. Safe to retry with the same Idempotency-Key.'],
]

function Code({ children, label }: { children: string; label?: string }) {
  return (
    <div className="relative mt-3 overflow-hidden rounded-xl border border-line bg-panel">
      <div className="flex items-center justify-between border-b border-line px-3 py-1">
        <span className="text-xs font-medium text-ink-2">{label ?? 'Response'}</span>
        <CopyButton value={children} />
      </div>
      <pre className="overflow-x-auto p-4 font-mono text-sm leading-relaxed text-ink">
        <code>{children}</code>
      </pre>
    </div>
  )
}

function CodeTabs({ samples }: { samples: Record<string, string> }) {
  const names = Object.keys(samples)
  const [active, setActive] = useState(names[0])
  return (
    <div className="mt-4 overflow-hidden rounded-xl border border-line bg-panel">
      <div className="flex items-center justify-between border-b border-line pr-1">
        <div role="tablist" aria-label="Language" className="flex">
          {names.map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={active === name}
              onClick={() => setActive(name)}
              className={cx(
                'relative px-3.5 py-2 text-sm font-medium transition-colors duration-150',
                active === name
                  ? 'text-brand-700 after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-brand-600'
                  : 'text-ink-2 hover:text-ink',
              )}
            >
              {name}
            </button>
          ))}
        </div>
        <CopyButton value={samples[active]} />
      </div>
      <pre role="tabpanel" className="overflow-x-auto p-4 font-mono text-sm leading-relaxed text-ink">
        <code>{samples[active]}</code>
      </pre>
    </div>
  )
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-32 border-t border-line pt-8 pb-2 first:border-0 first:pt-0">
      <h2 className="text-lg font-semibold tracking-[-0.01em]">{title}</h2>
      <div className="mt-2 space-y-3 text-md leading-relaxed text-ink [&_p]:max-w-[72ch]">{children}</div>
    </section>
  )
}

function Endpoint({ method, path }: { method: string; path: string }) {
  return (
    <p className="flex flex-wrap items-center gap-2 font-mono text-sm">
      <span className="rounded-md bg-brand-50 px-2 py-0.5 font-semibold text-brand-700">{method}</span>
      <span className="break-all">{path}</span>
    </p>
  )
}

const toc = [
  ['base', 'Base URL'],
  ['auth', 'Authentication'],
  ['send', 'Send a notification'],
  ['bulk', 'Bulk notifications'],
  ['status', 'Message status'],
  ['idempotency', 'Idempotency'],
  ['errors', 'Errors and limits'],
  ['webhooks', 'Webhooks'],
  ['voice', 'Voice notes and replies'],
]

export function Docs() {
  const ex = examples(API_BASE_URL)
  return (
    <div className="grid gap-8 lg:grid-cols-[200px_1fr]">
      <nav aria-label="On this page" className="hidden lg:block">
        <ul className="sticky top-32 space-y-1 text-sm">
          {toc.map(([id, label]) => (
            <li key={id}>
              <a href={`#${id}`} className="block rounded-md px-2 py-1.5 text-ink-2 hover:bg-hover hover:text-ink">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <article className="min-w-0 rounded-xl border border-line bg-white p-6 shadow-card sm:p-8">
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">Notification API</h1>
        <p className="mt-2 mb-8 max-w-[72ch] text-md text-ink-2">
          Send a message from your application to any registered WoozApp user by phone number. It is stored, delivered
          in real time when they are online, and synced when they come back.
        </p>

        <Section id="base" title="Base URL">
          <Code label="Base URL">{API_BASE_URL}</Code>
        </Section>

        <Section id="auth" title="Authentication">
          <p>
            Create an integration and generate a key under <strong>Integrations</strong>. Send it as a bearer token on
            every request:
          </p>
          <Code label="Header">{`Authorization: Bearer ${KEY}`}</Code>
          <p className="text-ink-2">
            Keys are shown once and stored only as a hash. Call the API from your server; a key in browser JavaScript is
            public. Revoke a leaked key immediately; requests with it then fail with 403.
          </p>
        </Section>

        <Section id="send" title="Send a notification">
          <Endpoint method="POST" path="/integrations/messages" />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-base">
              <thead className="text-sm text-ink-2">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-medium">Field</th>
                  <th className="py-2 pr-4 font-medium">Type</th>
                  <th className="py-2 font-medium">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line [&_td]:py-2 [&_td]:pr-4 [&_td]:align-top">
                <tr>
                  <td className="font-mono text-sm">to</td>
                  <td className="text-ink-2">string</td>
                  <td>Recipient’s registered number, ideally E.164 (+919876543211).</td>
                </tr>
                <tr>
                  <td className="font-mono text-sm">message</td>
                  <td className="text-ink-2">string</td>
                  <td>1–4096 characters of text.</td>
                </tr>
                <tr>
                  <td className="font-mono text-sm">type</td>
                  <td className="text-ink-2">string</td>
                  <td>
                    Optional. Only <code className="font-mono text-sm">"notification"</code>.
                  </td>
                </tr>
                <tr>
                  <td className="font-mono text-sm">metadata</td>
                  <td className="text-ink-2">object</td>
                  <td>
                    Optional, up to 4 KB. <code className="font-mono text-sm">category</code> and{' '}
                    <code className="font-mono text-sm">reference_id</code> are shown to the recipient.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <Code label="Request body">{sendBody}</Code>
          <CodeTabs samples={ex.send} />
          <Code>{sendResponse}</Code>
          <p className="text-ink-2">
            The recipient sees it in a chat named after your integration, marked as an application notification.
            Replies are not sent back to your application.
          </p>
        </Section>

        <Section id="bulk" title="Bulk notifications">
          <Endpoint method="POST" path="/integrations/messages/bulk" />
          <p>
            Up to 100 messages per request (configurable on the server). Each item is checked on its own: invalid or
            unregistered numbers and duplicates in the batch fail individually without stopping the rest.
          </p>
          <CodeTabs samples={ex.bulk} />
          <Code>{bulkResponse}</Code>
        </Section>

        <Section id="status" title="Message status">
          <Endpoint method="GET" path="/integrations/messages/{message_id}" />
          <p>
            <code className="font-mono text-sm">sent</code>: stored by WoozApp. <code className="font-mono text-sm">delivered</code>: a
            device of the recipient acknowledged it. <code className="font-mono text-sm">read</code>: the recipient opened the chat.
            An integration can only see its own messages.
          </p>
          <CodeTabs samples={ex.status} />
          <Code>{statusResponse}</Code>
        </Section>

        <Section id="idempotency" title="Idempotency">
          <p>
            Send an <code className="font-mono text-sm">Idempotency-Key</code> header (up to 255 characters, unique per
            logical message) on send and bulk requests. Retrying with the same key and body returns the original response
            with <code className="font-mono text-sm">Idempotent-Replayed: true</code> and never creates a second message,
            even when retries overlap.
          </p>
          <p>
            Reusing a key with a different body returns <strong>409 idempotency_conflict</strong>. Failed requests are not
            recorded, so you can fix the cause and retry with the same key.
          </p>
        </Section>

        <Section id="errors" title="Errors and limits">
          <p>Every error has the same shape:</p>
          <Code>{errorShape}</Code>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-base">
              <thead className="text-sm text-ink-2">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Code</th>
                  <th className="py-2 font-medium">Meaning</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line [&_td]:py-2 [&_td]:pr-4 [&_td]:align-top">
                {errors.map(([status, code, meaning]) => (
                  <tr key={status}>
                    <td className="font-mono text-sm tabular-nums">{status}</td>
                    <td className="font-mono text-sm">{code}</td>
                    <td>{meaning}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-ink-2">
            Rate limit: 120 requests per minute per key by default. Error responses never include stack traces, SQL or
            credentials.
          </p>
        </Section>

        <Section id="webhooks" title="Webhooks">
          <p>
            Optional. Add an endpoint on the integration page to receive <code className="font-mono text-sm">message.sent</code>,{' '}
            <code className="font-mono text-sm">message.delivered</code>, <code className="font-mono text-sm">message.read</code>,{' '}
            <code className="font-mono text-sm">message.failed</code> (a bulk item that could not be accepted) and{' '}
            <code className="font-mono text-sm">message.received</code> (a user replied in a two-way app). Failed
            deliveries are retried with exponential backoff, up to 6 attempts.
          </p>
          <p>
            Each request carries <code className="font-mono text-sm">X-WoozApp-Event</code>,{' '}
            <code className="font-mono text-sm">X-WoozApp-Event-Id</code> and{' '}
            <code className="font-mono text-sm">X-WoozApp-Signature: t=&lt;unix time&gt;,v1=&lt;hex HMAC-SHA256&gt;</code>{' '}
            over <code className="font-mono text-sm">"&lt;t&gt;." + raw body</code>. Delivery is at-least-once: de-duplicate
            on the event id.
          </p>
          <Code label="Python: verify a signature">{verifyWebhook}</Code>
        </Section>

        <Section id="voice" title="Voice notes and replies">
          <p>
            <code className="font-mono text-sm">POST /integrations/messages/voice?to=&lt;number&gt;&amp;duration_ms=&amp;caption=</code>{' '}
            sends a voice note. The request body is the audio itself, with its{' '}
            <code className="font-mono text-sm">Content-Type</code> (WebM, OGG, MP4/M4A, AAC, MP3 or WAV), at most 2 MB and 3
            minutes. The response matches a text send, plus <code className="font-mono text-sm">media_id</code>.
          </p>
          <p>
            Turn on <strong>Users can reply</strong> for an integration to show a message box in its chat. Each reply, typed or
            recorded, is sent to your webhook as <code className="font-mono text-sm">message.received</code> with{' '}
            <code className="font-mono text-sm">from</code>, <code className="font-mono text-sm">type</code> (text or voice),{' '}
            <code className="font-mono text-sm">text</code> and <code className="font-mono text-sm">voice.media_id</code>.
            Download the audio with <code className="font-mono text-sm">GET /integrations/media/&lt;media_id&gt;</code> using
            your API key. The reply shows as delivered once your webhook answers 2xx.
          </p>
        </Section>
      </article>
    </div>
  )
}
