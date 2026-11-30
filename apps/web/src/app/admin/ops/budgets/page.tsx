import { DataTable, Field, Input, Notice, Panel, Select } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminHeader } from '@/components/admin/AdminParts';
import { StatusPill } from '@/components/admin/AdminList';
import { adminGet, date, dateTime } from '@/lib/admin-data';

export const metadata = { title: 'Provider Spending Caps' };

type Budgets = {
  monthStart: string;
  providers: string[];
  budgets: { id: string; provider: string; capMinor: string | null; currency: string | null; capUnits: string | null; mode: 'BLOCK' | 'ALERT'; note: string; used: string; unit: string; exceeded: boolean; updatedAt: string }[];
};

const LABEL: Record<string, string> = { openai: 'OpenAI', dataforseo: 'DataForSEO', google: 'Google (Search Console / Analytics)', pagespeed: 'Google PageSpeed' };

/** Provider Spending Caps (V12 WP6, AT-066): monthly caps that pause or alert on external API spend. */
export default async function BudgetsPage() {
  const b = await adminGet<Budgets>('/admin/ops/budgets');
  return (
    <>
      <AdminHeader section="AI & API Administration" title="Provider Spending Caps" description={b ? `Monthly caps per provider. Usage counted since ${date(b.monthStart)} (UTC).` : 'Monthly caps per provider.'} />
      {!b ? (
        <Notice tone="amber" title="Caps unavailable">
          Your account cannot read operations data, or the API is unavailable.
        </Notice>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <Panel title="Caps this month">
            <DataTable
              columns={['Provider', 'Cap', 'Used', 'When reached', 'Status', 'Note']}
              rows={b.budgets.map((x) => [
                LABEL[x.provider] ?? x.provider,
                `${Number(x.capMinor ?? x.capUnits).toLocaleString('en-US')} ${x.unit}`,
                `${Number(x.used).toLocaleString('en-US')} ${x.unit}`,
                x.mode === 'BLOCK' ? 'Pause the feature' : 'Alert only',
                <StatusPill key="s" tone={x.exceeded ? (x.mode === 'BLOCK' ? 'red' : 'amber') : 'green'}>
                  {x.exceeded ? (x.mode === 'BLOCK' ? 'paused' : 'over cap') : 'within cap'}
                </StatusPill>,
                <small key="n">
                  {x.note}
                  <span style={{ display: 'block', color: 'var(--muted)' }}>updated {dateTime(x.updatedAt)}</span>
                </small>,
              ])}
              empty="No caps set. Provider calls are not limited."
            />
          </Panel>
          <Notice tone="blue" title="How usage is counted">
            Cost caps use the cost the provider reports with each call (DataForSEO). Unit caps count tokens for OpenAI and calls for the other providers. A paused provider resumes at the start of the next month or when the cap is raised. Reaching a cap is recorded once per month in the audit log.
          </Notice>
          <Panel title="Set a cap" description="Replaces the provider's current cap. Requires a recent two-factor sign-in.">
            <ApiForm method="PUT" path="/admin/ops/budgets" submitLabel="Save Cap" resetOnSuccess successMessage="Cap saved." revalidate={['/admin/ops/budgets']}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
                <Field label="Provider" htmlFor="bg-p">
                  <Select id="bg-p" name="provider" defaultValue="dataforseo">
                    {b.providers.map((p) => (
                      <option key={p} value={p}>
                        {LABEL[p] ?? p}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Cost cap (minor units)" htmlFor="bg-c" hint="E.g. 20000 = $200. Leave empty for a unit cap.">
                  <Input id="bg-c" name="capMinor" type="number" data-type="number" min={0} />
                </Field>
                <Field label="Currency" htmlFor="bg-cur" hint="For cost caps.">
                  <Input id="bg-cur" name="currency" defaultValue="USD" maxLength={3} data-type="nullable" />
                </Field>
                <Field label="Unit cap" htmlFor="bg-u" hint="Tokens (OpenAI) or calls. Leave empty for a cost cap.">
                  <Input id="bg-u" name="capUnits" type="number" data-type="number" min={0} />
                </Field>
                <Field label="When reached" htmlFor="bg-m">
                  <Select id="bg-m" name="mode" defaultValue="BLOCK">
                    <option value="BLOCK">Pause the feature</option>
                    <option value="ALERT">Alert only</option>
                  </Select>
                </Field>
              </div>
              <Field label="Note" htmlFor="bg-n">
                <Input id="bg-n" name="note" required minLength={5} maxLength={1000} placeholder="Who agreed the cap and why" />
              </Field>
            </ApiForm>
          </Panel>
        </div>
      )}
    </>
  );
}
