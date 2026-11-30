import { Lock, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react';
import { Input, Notice } from '@/components/ui';
import { ActionButton, ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ } from '@/lib/admin-data';
import { getAppContext } from '@/lib/project';

export const metadata = { title: 'Trash & Recovery' };

type Item = {
  id: string;
  kind: 'BLOG' | 'GUIDE' | 'HELP' | 'CASE_STUDY' | 'JOB';
  contentId: string;
  title: string;
  previousStatus: string;
  trashedAt: string;
  trashedBy: string;
  trashedByEmail: string | null;
  legalHold: boolean;
  legalHoldReason: string | null;
  legalHoldByEmail: string | null;
  purgeRequestedBy: string | null;
  purgeRequestedByEmail: string | null;
  purgeRequestedAt: string | null;
  purgeReason: string | null;
  restoredAt: string | null;
  purgedAt: string | null;
};

const KIND = { BLOG: 'Blog post', GUIDE: 'Guide', HELP: 'Help article', CASE_STUDY: 'Case study', JOB: 'Job opening' } as const;
const STATE: Record<string, string> = { all: '', hold: 'hold', purge: 'purge', history: 'history' };

/**
 * Trash & Recovery (V12 Content Management; Business Rules §8–9). Removed
 * content and job openings stay here, hidden from the public site; job
 * applications are kept. Restore is audited. Permanent purge needs a request,
 * a second administrator with the purge permission and a recent two-factor
 * sign-in, and is refused while a legal hold is set.
 */
export default async function ContentTrashPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'all', q } = await searchParams;
  const state = STATE[tab] ?? '';
  const [data, { me }] = await Promise.all([adminGet<Item[]>(`/admin/content-trash${state ? `?state=${state}` : ''}`), getAppContext()]);
  const rows = (data ?? []).filter((r) => matchesQ(q, r.title, r.trashedByEmail));
  return (
    <AdminList
      section="Content Management"
      title="Trash & Recovery"
      description="Removed articles and job openings. Nothing here is public; restore brings an item back as a draft."
      about={{ title: 'What does purge do?', text: 'It deletes the item, its revisions and stored text for good. A content administrator requests it; a different administrator with the purge permission carries it out. Items under legal hold and openings with applications cannot be purged.' }}
      metrics={[
        { label: 'In trash', icon: <Trash2 size={24} />, tone: 'slate', value: data && tab === 'all' ? data.length : undefined },
        { label: 'Legal holds', icon: <Lock size={24} />, tone: 'red', value: data && tab === 'all' ? data.filter((r) => r.legalHold).length : undefined },
        { label: 'Purge requested', icon: <ShieldAlert size={24} />, tone: 'amber', value: data && tab === 'all' ? data.filter((r) => r.purgeRequestedAt).length : undefined },
      ]}
      tabs={[
        { key: 'all', label: 'In trash' },
        { key: 'hold', label: 'Legal hold' },
        { key: 'purge', label: 'Purge requested' },
        { key: 'history', label: 'Restored & purged' },
      ]}
      activeTab={tab}
      basePath="/admin/content/trash"
      search="Search by title or who removed it..."
      liveFilters={{ q }}
      columns={['Item', 'Removed', 'Hold', 'Purge', 'Action']}
      rows={rows.map((r) => [
        <span key="i" style={{ display: 'block', maxWidth: 280 }}>
          <b>{r.title}</b>
          <small style={{ display: 'block', color: 'var(--muted)' }}>
            {KIND[r.kind]} · was {r.previousStatus.toLowerCase()}
          </small>
        </span>,
        <small key="t">
          {dateTime(r.trashedAt)}
          <br />
          {r.trashedByEmail ?? r.trashedBy}
          {r.restoredAt && (
            <>
              <br />
              Restored {dateTime(r.restoredAt)}
            </>
          )}
          {r.purgedAt && (
            <>
              <br />
              Purged {dateTime(r.purgedAt)}
            </>
          )}
        </small>,
        r.legalHold ? (
          <span key="h">
            <StatusPill tone="red">legal hold</StatusPill>
            <small style={{ display: 'block', color: 'var(--muted)', maxWidth: 200 }}>{r.legalHoldReason}</small>
          </span>
        ) : (
          <small key="h">—</small>
        ),
        r.purgeRequestedAt ? (
          <small key="p" style={{ display: 'block', maxWidth: 220 }}>
            Requested by {r.purgeRequestedByEmail ?? r.purgeRequestedBy} · {dateTime(r.purgeRequestedAt)}
            <span style={{ display: 'block', color: 'var(--muted)' }}>{r.purgeReason}</span>
          </small>
        ) : (
          <small key="p">—</small>
        ),
        r.restoredAt || r.purgedAt ? (
          ''
        ) : (
          <span key="x" style={{ display: 'grid', gap: 6 }}>
            <ActionButton size="sm" path={`/admin/content-trash/${r.id}/restore`} revalidate={['/admin/content/trash']} successMessage="Restored as a draft." icon={<RotateCcw size={14} />}>
              Restore
            </ActionButton>
            <details>
              <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>{r.legalHold ? 'Release legal hold' : 'Set legal hold'}</summary>
              <ApiForm path={`/admin/content-trash/${r.id}/legal-hold`} submitLabel={r.legalHold ? 'Release hold' : 'Set hold'} successMessage="Legal hold updated." extra={{ hold: !r.legalHold }}>
                <Input name="reason" required minLength={5} maxLength={2000} placeholder="Matter or retention reference" aria-label="Reason" />
              </ApiForm>
            </details>
            {!r.legalHold && !r.purgeRequestedAt && (
              <details>
                <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>Request purge</summary>
                <ApiForm path={`/admin/content-trash/${r.id}/purge-request`} submitLabel="Request purge" successMessage="Purge requested.">
                  <Input name="reason" required minLength={5} maxLength={2000} placeholder="Why it must be deleted for good" aria-label="Purge reason" />
                </ApiForm>
              </details>
            )}
            {!r.legalHold && r.purgeRequestedAt && (r.purgeRequestedBy === me?.id ? (
              <small style={{ color: 'var(--muted)' }}>Awaiting another administrator</small>
            ) : (
              <ActionButton size="sm" variant="ghost" path={`/admin/content-trash/${r.id}/purge`} revalidate={['/admin/content/trash']} successMessage="Purged." confirm={`Permanently delete “${r.title}”, its revisions and stored text? This cannot be undone.`}>
                Purge permanently
              </ActionButton>
            ))}
          </span>
        ),
      ])}
      empty={{ icon: <Trash2 size={40} />, title: data ? 'The trash is empty' : 'Trash unavailable', text: data ? 'Deleted articles and job openings appear here.' : 'Your account cannot read content, or the API is unavailable.' }}
      footnote="Trash, restore, legal-hold and purge actions are audited; trash records are kept after a purge."
    >
      <Notice tone="neutral" title="Legal holds">
        Set a legal hold on anything that may be needed for a dispute, investigation or retention obligation. A held item cannot be purged until the hold is released.
      </Notice>
    </AdminList>
  );
}
