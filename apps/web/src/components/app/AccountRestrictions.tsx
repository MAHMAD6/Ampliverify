import { Gavel } from 'lucide-react';
import { DataTable, EmptyState, Field, Notice, Panel, Textarea } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { formatDateTime } from '@/lib/format';

export type MyRestrictions = {
  systemRestricted: boolean;
  marketplaceRestricted: boolean;
  restrictions: {
    id: string;
    scope: 'SYSTEM' | 'MARKETPLACE';
    action: 'WARN' | 'SUSPEND' | 'BAN';
    state: 'ACTIVE' | 'LIFTED' | 'EXPIRED';
    reason: string;
    expiresAt: string | null;
    createdAt: string;
    blocking: boolean;
    appeals: { id: string; status: 'OPEN' | 'UPHELD' | 'OVERTURNED'; message: string; decisionNote: string | null; createdAt: string; decidedAt: string | null }[];
  }[];
};

const ACTION = { WARN: 'Warning', SUSPEND: 'Suspension', BAN: 'Ban' } as const;
const APPEAL = { OPEN: 'Appeal under review', UPHELD: 'Appeal declined', OVERTURNED: 'Appeal accepted' } as const;

/**
 * The customer's own warnings, suspensions and bans with the reason, end
 * date and appeal status. Active suspensions and bans can be appealed once at
 * a time; an administrator other than the one who decided reviews it.
 */
export function AccountRestrictions({ data, revalidate }: { data: MyRestrictions; revalidate: string }) {
  if (!data.restrictions.length) return <EmptyState icon={<Gavel size={30} />} title="No warnings or restrictions" description="Your account is in good standing." />;
  const appealable = data.restrictions.filter((r) => r.state === 'ACTIVE' && r.action !== 'WARN' && !r.appeals.some((a) => a.status === 'OPEN'));
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      {data.systemRestricted && (
        <Notice tone="amber" title="Your account access is restricted.">
          You cannot use AmpliVerify tools while this restriction is active. You can read the decision and appeal below.
        </Notice>
      )}
      {!data.systemRestricted && data.marketplaceRestricted && (
        <Notice tone="amber" title="Your marketplace access is restricted.">
          Listing, buying, offers, messages and payouts are paused. Your SEO tools and past purchases remain available.
        </Notice>
      )}
      <Panel title="Decisions on your account" bodyless>
        <DataTable
          columns={['Date', 'Applies to', 'Decision', 'Reason', 'Until', 'Status']}
          rows={data.restrictions.map((r) => [
            formatDateTime(r.createdAt),
            r.scope === 'SYSTEM' ? 'Whole account' : 'Marketplace',
            ACTION[r.action],
            <span key="r" style={{ overflowWrap: 'anywhere' }}>
              {r.reason}
            </span>,
            r.action === 'SUSPEND' && r.expiresAt ? formatDateTime(r.expiresAt) : r.action === 'BAN' ? 'Until reviewed' : '—',
            <span key="s">
              {r.state === 'ACTIVE' ? (r.blocking ? 'In effect' : 'Recorded') : r.state === 'LIFTED' ? 'Lifted' : 'Ended'}
              {r.appeals[0] && (
                <>
                  <br />
                  <small>
                    {APPEAL[r.appeals[0].status]}
                    {r.appeals[0].decisionNote ? `: ${r.appeals[0].decisionNote}` : ''}
                  </small>
                </>
              )}
            </span>,
          ])}
        />
      </Panel>
      {appealable.map((r) => (
        <Panel key={r.id} title={`Appeal the ${ACTION[r.action].toLowerCase()} of ${formatDateTime(r.createdAt)}`} description="Explain why the decision should be reviewed. Include any facts we may have missed. Do not include passwords or payment details.">
          <ApiForm path="/user/account/appeals" extra={{ restrictionId: r.id }} submitLabel="Submit appeal" successMessage="Appeal submitted. We will email you the decision." revalidate={[revalidate]}>
            <Field label="Your appeal">
              <Textarea name="message" required minLength={20} maxLength={4000} rows={5} />
            </Field>
          </ApiForm>
        </Panel>
      ))}
    </div>
  );
}
