import Link from 'next/link';
import { UserRoundSearch, Users } from 'lucide-react';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, type AdminUser, date } from '@/lib/admin-data';

export const metadata = { title: 'Customer 360° Profile' };

/**
 * Customer 360° (V12): find a registered customer by email, name or user ID
 * and open the joined profile (identity, plans, billing, credits,
 * marketplace, restrictions, support, activity).
 */
export default async function CustomerSearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const term = q?.trim().slice(0, 200);
  const [stats, found] = await Promise.all([adminGet<{ total: number }>('/admin/users/stats'), term ? adminGet<AdminUser[]>(`/admin/users?limit=100&q=${encodeURIComponent(term)}`) : Promise.resolve([] as AdminUser[])]);
  const rows = found ?? [];
  return (
    <AdminList
      section="Customer & Marketplace Users"
      title="Customer 360° Profile"
      description="Search by email, name or user ID, then open the customer's complete profile."
      metrics={[{ label: 'Registered accounts', icon: <Users size={24} />, tone: 'blue', value: stats?.total }]}
      basePath="/admin/customers"
      search="Email, name or user ID..."
      liveFilters={{ q }}
      columns={['Customer', 'Status', 'Registered', '']}
      rows={rows.map((u) => [
        <span key="n">
          <b>{u.displayName || u.email}</b>
          <br />
          <small>{u.email}</small>
        </span>,
        <StatusPill key="s" tone={u.status === 'ACTIVE' ? 'green' : 'red'}>
          {u.status.toLowerCase()}
        </StatusPill>,
        date(u.createdAt),
        <Link key="o" href={`/admin/customers/${u.id}`}>
          Open 360° profile
        </Link>,
      ])}
      empty={{ icon: <UserRoundSearch size={30} />, title: term ? 'No matching customer' : 'Search for a customer', text: term ? 'Check the spelling or search by the exact user ID.' : 'Results appear after you search.' }}
    />
  );
}
