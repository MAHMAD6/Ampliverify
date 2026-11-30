import { DataTable, Field, Input, Notice, Panel, Select, Textarea } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminHeader } from '@/components/admin/AdminParts';
import { StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime } from '@/lib/admin-data';

export const metadata = { title: 'Backups & Recovery' };

type Backups = {
  targets: { rpoMinutes: number | null; rtoMinutes: number | null };
  reportingConfigured: boolean;
  kinds: { kind: string; lastSuccessAt: string | null; ageMinutes: number | null; withinRpo: boolean | null }[];
  runs: { id: string; kind: string; status: 'SUCCEEDED' | 'FAILED'; startedAt: string; finishedAt: string; sizeBytes: string | null; checksum: string | null; location: string | null; error: string | null; host: string | null }[];
  drills: { id: string; environment: string; startedAt: string; restoredAt: string; rpoMinutes: number; rtoMinutes: number; outcome: 'PASSED' | 'FAILED'; checks: string; evidenceUrl: string | null; meetsTargets: boolean | null; createdAt: string }[];
};

const mins = (m: number | null) => (m == null ? 'not agreed' : m >= 1440 && m % 60 === 0 ? `${(m / 60).toLocaleString()} h` : `${m} min`);
const size = (b: string | null) => (b ? `${(Number(b) / 1_048_576).toLocaleString('en-US', { maximumFractionDigits: 1 })} MB` : '—');

/** Backups & Recovery (V12 WP6, AT-064): backup runs reported by the backup job and recorded restore drills. */
export default async function BackupsPage() {
  const b = await adminGet<Backups>('/admin/ops/backups');
  return (
    <>
      <AdminHeader section="System Operations & Security" title="Backups & Recovery" description="Database backups reported by the nightly job, and restore drills measured against the agreed recovery objectives." />
      {!b ? (
        <Notice tone="amber" title="Backups unavailable">
          Your account cannot read operations data, or the API is unavailable.
        </Notice>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          {!b.reportingConfigured && (
            <Notice tone="amber" title="Backup reporting is not configured">
              Set BACKUP_REPORT_SECRET on the API and schedule scripts/ops/backup.sh with the same secret. Until then no backup appears here.
            </Notice>
          )}
          {(b.targets.rpoMinutes == null || b.targets.rtoMinutes == null) && (
            <Notice tone="amber" title="Recovery objectives not agreed">
              RPO and RTO are open decisions. Set OPS_RPO_MINUTES and OPS_RTO_MINUTES once agreed so backups and drills are checked against them.
            </Notice>
          )}
          <Panel title="Latest successful backup" description={`Target RPO: ${mins(b.targets.rpoMinutes)} · Target RTO: ${mins(b.targets.rtoMinutes)}`}>
            <DataTable
              columns={['Backup', 'Last success', 'Age', 'Within RPO']}
              rows={b.kinds.map((k) => [
                k.kind,
                k.lastSuccessAt ? dateTime(k.lastSuccessAt) : '—',
                k.ageMinutes != null ? mins(k.ageMinutes) : '—',
                k.withinRpo == null ? '—' : <StatusPill key="w" tone={k.withinRpo ? 'green' : 'red'}>{k.withinRpo ? 'yes' : 'stale'}</StatusPill>,
              ])}
              empty="No successful backup has been reported."
            />
          </Panel>
          <Panel title="Backup runs">
            <DataTable
              columns={['Finished', 'Backup', 'Result', 'Size', 'Location / error']}
              rows={b.runs.map((r) => [
                dateTime(r.finishedAt),
                <span key="k">
                  {r.kind}
                  {r.host && <small style={{ display: 'block', color: 'var(--muted)' }}>{r.host}</small>}
                </span>,
                <StatusPill key="s" tone={r.status === 'SUCCEEDED' ? 'green' : 'red'}>
                  {r.status.toLowerCase()}
                </StatusPill>,
                size(r.sizeBytes),
                <small key="l" style={{ display: 'block', maxWidth: 360, overflowWrap: 'anywhere' }}>
                  {r.error ?? r.location ?? '—'}
                  {r.checksum && <span style={{ display: 'block', color: 'var(--muted)' }}>sha256 {r.checksum.slice(0, 16)}…</span>}
                </small>,
              ])}
              empty="No backup runs reported."
            />
          </Panel>
          <Panel title="Recovery drills" description="Restores of a backup into staging or another non-production environment.">
            <DataTable
              columns={['Recorded', 'Environment', 'Outcome', 'RPO / RTO achieved', 'Meets targets', 'Checks']}
              rows={b.drills.map((d) => [
                dateTime(d.createdAt),
                d.environment,
                <StatusPill key="o" tone={d.outcome === 'PASSED' ? 'green' : 'red'}>
                  {d.outcome.toLowerCase()}
                </StatusPill>,
                `${mins(d.rpoMinutes)} / ${mins(d.rtoMinutes)}`,
                d.meetsTargets == null ? 'targets not agreed' : d.meetsTargets ? 'yes' : 'no',
                <small key="c" style={{ display: 'block', maxWidth: 320, whiteSpace: 'pre-wrap' }}>
                  {d.checks}
                  {d.evidenceUrl && (
                    <a href={d.evidenceUrl} target="_blank" rel="noreferrer" style={{ display: 'block', color: 'var(--blue)' }}>
                      Evidence
                    </a>
                  )}
                </small>,
              ])}
              empty="No recovery drill recorded yet."
            />
          </Panel>
          <Panel title="Record a recovery drill" description="Requires a recent two-factor sign-in. Drills against production are refused.">
            <ApiForm path="/admin/ops/recovery-drills" submitLabel="Record Drill" resetOnSuccess successMessage="Drill recorded." revalidate={['/admin/ops/backups']}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
                <Field label="Backup restored" htmlFor="rd-backup">
                  <Select id="rd-backup" name="backupRunId" data-type="nullable" defaultValue="">
                    <option value="">Not listed</option>
                    {b.runs
                      .filter((r) => r.status === 'SUCCEEDED')
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.kind} · {dateTime(r.finishedAt)}
                        </option>
                      ))}
                  </Select>
                </Field>
                <Field label="Environment" htmlFor="rd-env">
                  <Input id="rd-env" name="environment" required defaultValue="staging" maxLength={60} />
                </Field>
                <Field label="Recovery started (UTC)" htmlFor="rd-start">
                  <Input id="rd-start" name="startedAt" type="datetime-local" data-type="utc" required />
                </Field>
                <Field label="Service restored (UTC)" htmlFor="rd-end">
                  <Input id="rd-end" name="restoredAt" type="datetime-local" data-type="utc" required />
                </Field>
                <Field label="Data loss window (RPO, minutes)" htmlFor="rd-rpo">
                  <Input id="rd-rpo" name="rpoMinutes" type="number" data-type="number" min={0} required />
                </Field>
                <Field label="Time to restore (RTO, minutes)" htmlFor="rd-rto">
                  <Input id="rd-rto" name="rtoMinutes" type="number" data-type="number" min={0} required />
                </Field>
                <Field label="Outcome" htmlFor="rd-out">
                  <Select id="rd-out" name="outcome" defaultValue="PASSED">
                    <option value="PASSED">Passed</option>
                    <option value="FAILED">Failed</option>
                  </Select>
                </Field>
                <Field label="Evidence link (https)" htmlFor="rd-ev">
                  <Input id="rd-ev" name="evidenceUrl" type="url" data-type="nullable" />
                </Field>
              </div>
              <Field label="Checks performed" htmlFor="rd-checks">
                <Textarea id="rd-checks" name="checks" rows={3} required minLength={10} maxLength={5000} placeholder="Row counts, sign-in, checkout and admin smoke tests, migrations at the expected version…" />
              </Field>
            </ApiForm>
          </Panel>
        </div>
      )}
    </>
  );
}
