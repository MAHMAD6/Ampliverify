import { Handshake } from 'lucide-react';
import { Badge, Field, Input, Notice, Panel, Select, SettingRow, Stack, Textarea } from '@/components/ui';
import { ActionButton, ApiForm } from '@/components/ui/actions';
import { apiGet } from '@/lib/api';
import { money } from '@/lib/finance';
import { publicOrigin } from '@/lib/public-origin';

export const metadata = { title: 'Partner Program · Settings' };

type MyPartner = {
  id: string;
  kind: 'AFFILIATE' | 'REFERRAL';
  status: 'APPLIED' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
  displayName: string;
  country: string;
  code: string | null;
  agreementSigned: boolean;
  decisionNote: string | null;
  referrals: number;
  balances: { currency: string; balanceMinor: string; availableMinor: string; earnedMinor: string }[];
  program: { name: string; rateBps: number; durationMonths: number | null; holdDays: number } | null;
  payouts: { enabled: boolean; thresholdMinor: string | null; countrySupported: boolean };
} | null;

const STATUS = { APPLIED: 'Application under review', APPROVED: 'Approved partner', REJECTED: 'Application declined', SUSPENDED: 'Partnership suspended' } as const;

/** Customer side of Partnerships & Affiliates: apply, share the referral link, see earnings and payout eligibility. */
export default async function PartnerProgramPage() {
  const r = await apiGet<MyPartner>('/user/partners/me', { auth: true, revalidate: 0 });
  if (!r.ok) {
    return (
      <Notice tone="amber" title="The partner program could not be loaded.">
        Try again shortly.
      </Notice>
    );
  }
  const p = r.data;
  if (!p) {
    return (
      <Panel title="Become a partner" description="Refer new customers to AmpliVerify. Applications are reviewed by our team and approved partners sign a partner agreement before earning.">
        <ApiForm path="/user/partners/apply" submitLabel="Apply" successMessage="Application sent. We will email you once it is reviewed." revalidate={['/app/settings/partner']}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <Field label="Partner type" htmlFor="pa-kind">
              <Select id="pa-kind" name="kind" defaultValue="REFERRAL">
                <option value="REFERRAL">Subscription referral partner</option>
                <option value="AFFILIATE">Marketplace affiliate</option>
              </Select>
            </Field>
            <Field label="Name or company" htmlFor="pa-name">
              <Input id="pa-name" name="displayName" required minLength={2} maxLength={120} />
            </Field>
            <Field label="Website" htmlFor="pa-web" hint="Optional, starting with https://">
              <Input id="pa-web" name="website" type="url" data-type="optional" maxLength={300} />
            </Field>
            <Field label="Country" htmlFor="pa-country" hint="Two-letter code, e.g. US.">
              <Input id="pa-country" name="country" required pattern="[A-Za-z]{2}" maxLength={2} />
            </Field>
          </div>
          <Field label="How will you promote AmpliVerify?" htmlFor="pa-note">
            <Textarea id="pa-note" name="note" rows={3} maxLength={2000} data-type="optional" />
          </Field>
        </ApiForm>
      </Panel>
    );
  }
  const link = p.code ? `${publicOrigin(process.env.BETTER_AUTH_URL ?? 'http://localhost:3000')}/ref/${p.code}` : null;
  return (
    <Stack>
      <Panel title="Partner program" description={p.displayName}>
        <SettingRow icon={<Handshake size={18} />} title={STATUS[p.status]} description={p.decisionNote ?? (p.status === 'APPLIED' ? 'Our team reviews applications and records your signed partner agreement before you start earning.' : undefined)} control={<Badge tone={p.status === 'APPROVED' ? 'green' : 'amber'}>{p.kind === 'REFERRAL' ? 'Referral' : 'Affiliate'}</Badge>} />
        {link && <SettingRow title="Your referral link" description="New customers who sign up within 30 days of opening this link are attributed to you." control={<code>{link}</code>} />}
        {p.program && p.status === 'APPROVED' && (
          <SettingRow title={p.program.name} description={`${(p.program.rateBps / 100).toFixed(2)}% of paid subscription invoices (excluding tax), ${p.program.durationMonths ? `for ${p.program.durationMonths} months after sign-up` : 'on the first paid invoice'}; held ${p.program.holdDays} days for refunds.`} />
        )}
        <SettingRow title="Referred accounts" control={<b>{p.referrals}</b>} />
      </Panel>
      <Panel title="Earnings" description="Amounts per currency. Refunded or fraudulent referrals are reversed.">
        {p.balances.length === 0 ? (
          <p style={{ color: 'var(--muted)', margin: 0 }}>No earnings yet.</p>
        ) : (
          p.balances.map((b) => <SettingRow key={b.currency} title={`Earned ${money(b.earnedMinor, b.currency)}`} description={`Balance ${money(b.balanceMinor, b.currency)} · available ${money(b.availableMinor, b.currency)}`} />)
        )}
        {!p.payouts.countrySupported ? (
          <Notice tone="amber" title="Payouts are not available in your country yet.">Your earnings stay recorded and our team reviews your account manually.</Notice>
        ) : !p.payouts.enabled ? (
          <Notice tone="neutral" title="Partner payouts open once payout terms are approved.">Your earnings stay recorded in the meantime.</Notice>
        ) : (
          <ActionButton path="/user/partners/payouts" revalidate={['/app/settings/partner']} successMessage="Payout requested.">
            Request payout{p.payouts.thresholdMinor ? ` (minimum ${money(p.payouts.thresholdMinor, p.balances[0]?.currency ?? 'USD')})` : ''}
          </ActionButton>
        )}
      </Panel>
    </Stack>
  );
}
