import Link from 'next/link';
import { CalendarClock, CheckCircle2, ClipboardCheck, FilePen } from 'lucide-react';
import { Input, Select } from '@/components/ui';
import { ActionButton, ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { CMS_KINDS, KIND_PATH, REVISION_LABEL, REVISION_TONE, type ContentRevision } from '@/components/admin/cms';
import { adminGet, dateTime, matchesQ, userLabel } from '@/lib/admin-data';

export const metadata = { title: 'Content Review & Scheduling' };

type Person = { id: string; email: string; displayName: string | null };
type Row = ContentRevision & { author: Person | null; reviewer: Person | null; publisher: Person | null; live: { slug: string; status: string; title: string } | null };

const TAB_STATE: Record<string, string> = { open: 'open', review: 'IN_REVIEW', approved: 'APPROVED', scheduled: 'SCHEDULED', history: '' };

/**
 * Content Review & Scheduling (V12 Content Management; Business Rules §9).
 * Edits to published articles wait here as revisions: submitted for review,
 * approved by a content publisher, then published now or at a set time. The
 * live page is unchanged until then.
 */
export default async function ContentRevisionsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'open', q } = await searchParams;
  const state = TAB_STATE[tab] ?? 'open';
  const data = await adminGet<Row[]>(`/admin/content-revisions${state ? `?state=${state}` : ''}`);
  const rows = (data ?? []).filter((r) => matchesQ(q, r.title, r.live?.title, r.author?.email));
  const count = (s: string) => (data ?? []).filter((r) => r.state === s).length;
  return (
    <AdminList
      section="Content Management"
      title="Content Review & Scheduling"
      description="Draft revisions of published articles: review, approve and publish now or on a schedule. The live page is unchanged until a revision is published."
      about={{ title: 'How does a change go live?', text: 'Editing a published article saves a draft revision. Submit it for review; a content publisher approves it and publishes it now or schedules it. Earlier versions can be restored as a new draft.' }}
      metrics={[
        { label: 'Drafts', icon: <FilePen size={24} />, tone: 'slate', value: data ? count('DRAFT') + count('REJECTED') : undefined },
        { label: 'Awaiting review', icon: <ClipboardCheck size={24} />, tone: 'amber', value: data ? count('IN_REVIEW') : undefined },
        { label: 'Approved', icon: <CheckCircle2 size={24} />, tone: 'blue', value: data ? count('APPROVED') : undefined },
        { label: 'Scheduled', icon: <CalendarClock size={24} />, tone: 'green', value: data ? count('SCHEDULED') : undefined },
      ]}
      tabs={[
        { key: 'open', label: 'Open revisions' },
        { key: 'review', label: 'Awaiting review' },
        { key: 'approved', label: 'Approved' },
        { key: 'scheduled', label: 'Scheduled' },
        { key: 'history', label: 'History' },
      ]}
      activeTab={tab}
      basePath="/admin/content/revisions"
      search="Search by title or author..."
      liveFilters={{ q }}
      columns={['Article', 'Revision', 'Author', 'Review', 'Action']}
      rows={rows.map((r) => {
        const kind = CMS_KINDS[KIND_PATH[r.kind]];
        return [
          <span key="a" style={{ display: 'block', maxWidth: 300 }}>
            <Link href={`${kind.admin}/${r.contentId}`}>
              <b>{r.title}</b>
            </Link>
            <small style={{ display: 'block', color: 'var(--muted)' }}>
              {kind.noun}
              {r.live ? ` · live: “${r.live.title}”` : ''}
            </small>
          </span>,
          <span key="v">
            <StatusPill tone={REVISION_TONE[r.state]}>{REVISION_LABEL[r.state]}</StatusPill>
            <small style={{ display: 'block', color: 'var(--muted)' }}>
              v{r.version} · {dateTime(r.updatedAt)}
              {r.scheduledFor && r.state === 'SCHEDULED' ? ` · goes live ${dateTime(r.scheduledFor)}` : ''}
              {r.publishedAt ? ` · published ${dateTime(r.publishedAt)}` : ''}
            </small>
          </span>,
          <small key="au">{r.author ? userLabel(r.author) : '—'}</small>,
          <small key="rv" style={{ display: 'block', maxWidth: 220 }}>
            {r.reviewer ? `${userLabel(r.reviewer)} · ${r.reviewedAt ? dateTime(r.reviewedAt) : ''}` : '—'}
            {r.reviewNote && <span style={{ display: 'block', color: 'var(--muted)' }}>{r.reviewNote}</span>}
          </small>,
          <span key="x" style={{ display: 'grid', gap: 6 }}>
            {(r.state === 'DRAFT' || r.state === 'REJECTED') && (
              <ActionButton size="sm" path={`/admin/content-revisions/${r.id}/submit`} revalidate={['/admin/content/revisions']} successMessage="Submitted for review.">
                Submit for review
              </ActionButton>
            )}
            {r.state === 'IN_REVIEW' && (
              <details>
                <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>Review</summary>
                <ApiForm path={`/admin/content-revisions/${r.id}/review`} submitLabel="Record review" successMessage="Review recorded.">
                  <Select name="approve" data-type="bool" defaultValue="true" aria-label="Decision">
                    <option value="true">Approve</option>
                    <option value="false">Request changes</option>
                  </Select>
                  <Input name="note" required minLength={3} maxLength={2000} placeholder="Review note" aria-label="Review note" />
                </ApiForm>
              </details>
            )}
            {r.state === 'APPROVED' && (
              <>
                <ActionButton size="sm" path={`/admin/content-revisions/${r.id}/publish`} body={{}} revalidate={['/admin/content/revisions']} successMessage="Published." confirm="Publish this revision now? It replaces the live page.">
                  Publish now
                </ActionButton>
                <details>
                  <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>Schedule</summary>
                  <ApiForm path={`/admin/content-revisions/${r.id}/publish`} submitLabel="Schedule" successMessage="Scheduled.">
                    <Input name="scheduledFor" type="datetime-local" data-type="date" required aria-label="Publish at" />
                  </ApiForm>
                </details>
              </>
            )}
            {(r.state === 'PUBLISHED' || r.state === 'SUPERSEDED') && r.reviewNote !== 'Discarded' && (
              <ActionButton size="sm" variant="ghost" path={`/admin/content-revisions/${r.id}/restore`} revalidate={['/admin/content/revisions']} successMessage="Restored as a new draft." confirm="Start a new draft from this version? The live page does not change.">
                Restore as draft
              </ActionButton>
            )}
            {['DRAFT', 'IN_REVIEW', 'APPROVED', 'SCHEDULED', 'REJECTED'].includes(r.state) && (
              <ActionButton size="sm" variant="ghost" path={`/admin/content-revisions/${r.id}/discard`} revalidate={['/admin/content/revisions']} successMessage="Draft discarded." confirm="Discard this draft revision? The live page does not change.">
                Discard
              </ActionButton>
            )}
          </span>,
        ];
      })}
      empty={{ icon: <ClipboardCheck size={40} />, title: data ? 'Nothing waiting' : 'Revisions unavailable', text: data ? 'Edits to published articles appear here as draft revisions.' : 'Your account cannot read content, or the API is unavailable.' }}
      footnote="Submissions, reviews, scheduling, publication and restores are audited. Only content publishers can approve and publish."
    />
  );
}
