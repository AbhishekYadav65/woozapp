import { useQuery } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { api, errorMessage } from '../../api/client'
import { Alert, Button, Spinner } from '../../components/ui'
import type { Overview } from '../../types/api'
import { formatDateTime } from '../../utils/format'
import { EmptyRow, HttpStatus, PageHeader, Panel, Table } from './shared'

export function OverviewPage() {
  const overview = useQuery({ queryKey: ['admin', 'overview'], queryFn: () => api<Overview>('/admin/overview') })
  const d = overview.data

  return (
    <>
      <PageHeader
        title="API overview"
        description="Live numbers from the WoozApp database for every connected application."
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={overview.isFetching}
            icon={<RefreshCw className="size-4" aria-hidden />}
            onClick={() => overview.refetch()}
          >
            Refresh
          </Button>
        }
      />
      {overview.isError && <Alert>{errorMessage(overview.error)}</Alert>}
      {overview.isPending ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : d ? (
        <>
          <Panel className="mb-6">
            <dl className="grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x [&>div]:px-4 [&>div]:py-4">
              <Stat label="Integrations" value={d.integrations} detail={`${d.active_integrations} active · ${d.active_api_keys} live keys`} />
              <Stat
                label="API requests"
                value={d.api_requests}
                detail={
                  <>
                    {d.successful_requests.toLocaleString()} succeeded ·{' '}
                    <span className={d.failed_requests ? 'text-danger' : undefined}>
                      {d.failed_requests.toLocaleString()} failed
                    </span>
                  </>
                }
              />
              <Stat
                label="Notifications sent"
                value={d.notifications_sent}
                detail={`${d.notifications_delivered} delivered · ${d.notifications_read} read`}
              />
              <Stat label="Registered users" value={d.registered_users} detail="People who can receive notifications" />
            </dl>
          </Panel>

          <Panel
            title="Recent activity"
            actions={
              <Link to="/developer/api-logs" className="text-sm font-medium text-brand-600 hover:underline">
                All API logs
              </Link>
            }
          >
            <Table
              head={['Time', 'Integration', 'Request', 'Status', 'Duration']}
              empty={
                d.recent_activity.length === 0 && (
                  <EmptyRow>
                    No API requests yet.{' '}
                    <Link to="/developer/integrations" className="font-medium text-brand-600 hover:underline">
                      Create an integration
                    </Link>{' '}
                    and send a first notification with the{' '}
                    <Link to="/developer/docs" className="font-medium text-brand-600 hover:underline">
                      API docs
                    </Link>
                    .
                  </EmptyRow>
                )
              }
            >
              {d.recent_activity.map((log) => (
                <tr key={log.id}>
                  <td className="whitespace-nowrap text-ink-2 tabular-nums">{formatDateTime(log.created_at)}</td>
                  <td>{log.integration_name ?? <span className="text-ink-2">Unknown key</span>}</td>
                  <td className="font-mono text-sm">
                    {log.method} {log.endpoint}
                  </td>
                  <td>
                    <HttpStatus status={log.response_status} />
                    {log.error_code && <span className="ml-2 font-mono text-xs text-ink-2">{log.error_code}</span>}
                  </td>
                  <td className="text-ink-2 tabular-nums">{log.duration_ms} ms</td>
                </tr>
              ))}
            </Table>
          </Panel>
        </>
      ) : null}
    </>
  )
}

function Stat({ label, value, detail }: { label: string; value: number; detail: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value.toLocaleString()}</dd>
      <dd className="mt-0.5 text-sm text-ink-2 tabular-nums">{detail}</dd>
    </div>
  )
}
