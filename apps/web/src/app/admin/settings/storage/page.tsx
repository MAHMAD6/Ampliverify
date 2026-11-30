import { KeyValue, Notice, Panel } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { StorageProbe } from '@/components/admin/StorageProbe';
import { adminGet } from '@/lib/admin-data';

export const metadata = { title: 'IONOS Object Storage' };

type Storage ={ driver: 'local' | 's3'; bucket: string | null; endpointHost: string | null; region: string | null; signedUrlSeconds: number };

/** IONOS Object Storage (V12 Settings & Integrations): current storage configuration and an end-to-end test. */
export default async function StorageSettingsPage() {
  const s = await adminGet<Storage>('/admin/ops/storage');
  return (
    <>
      <AdminHeader section="Settings & Integrations" title="IONOS Object Storage" description="Where uploaded files, media and reports are stored, and a live check of signed download links." />
      {!s ? (
        <Notice tone="amber" title="Storage settings unavailable">
          Your account cannot read operations data, or the API is unavailable.
        </Notice>
      ) : (
        <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
          <Panel title="Configuration" description="Set on the API server; credentials are never shown here." flushHead>
            <KeyValue label="Driver" value={s.driver === 's3' ? 'S3-compatible object storage' : 'Local disk'} />
            <KeyValue label="Bucket" value={s.bucket ?? '—'} />
            <KeyValue label="Endpoint" value={s.endpointHost ?? (s.driver === 's3' ? 'AWS default' : '—')} />
            <KeyValue label="Region" value={s.region ?? '—'} />
            <KeyValue label="Signed link lifetime" value={`${s.signedUrlSeconds} seconds`} />
          </Panel>
          <Panel title="Test storage" description="Writes, reads and deletes a small probe file. On object storage it also checks that a signed link works and that an expired one is refused.">
            <StorageProbe />
          </Panel>
          {s.driver !== 's3' && (
            <Notice tone="blue" title="Using local disk">
              To use IONOS Object Storage set STORAGE_DRIVER=s3, S3_BUCKET, S3_ENDPOINT (for example https://s3.eu-central-1.ionoscloud.com), S3_REGION, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY on the API. Keep the bucket private.
            </Notice>
          )}
        </div>
      )}
    </>
  );
}
