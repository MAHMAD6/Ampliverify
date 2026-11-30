import { DataTable, Notice, Panel } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { StatusPill } from '@/components/admin/AdminList';
import { adminGet } from '@/lib/admin-data';

export const metadata = { title: 'External Integrations' };

type Integration = { key: string; label: string; area: string; configured: boolean; detail: string | null };

/**
 * External Integrations (V12 Settings & Integrations): which services the API
 * is configured to use. Keys and secrets live only in server environment
 * files and are never shown or edited from the browser.
 */
export default async function IntegrationsPage() {
  const rows = await adminGet<Integration[]>('/admin/ops/integrations');
  return (
    <>
      <AdminHeader section="Settings & Integrations" title="External Integrations" description="Services the platform is configured to use. Values are never displayed." />
      {!rows ? (
        <Notice tone="amber" title="Integrations unavailable">
          Your account cannot read operations data, or the API is unavailable.
        </Notice>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <Panel title="Services">
            <DataTable
              columns={['Service', 'Area', 'Status', 'Notes']}
              rows={rows.map((r) => [
                r.label,
                r.area,
                <StatusPill key="s" tone={r.configured ? 'green' : 'slate'}>
                  {r.configured ? 'configured' : 'not configured'}
                </StatusPill>,
                <small key="d">{r.detail ?? ''}</small>,
              ])}
            />
          </Panel>
          <Notice tone="blue" title="Changing a key">
            Keys are set in the API&apos;s server environment file and take effect after a restart. Call health and errors are under AI &amp; API Administration → API Health.
          </Notice>
        </div>
      )}
    </>
  );
}
