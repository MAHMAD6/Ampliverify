import Link from 'next/link';
import { UserRoundSearch, Users } from 'lucide-react';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { date, loadUsers, matchesQ } from '@/lib/admin-data';

export const metadata = { title: 'Customer 360° Profile' };

/**
 * Customer 360° (V12): find a registered customer by email, name or user ID
 * and open the joined profile (identity, plans, billing, credits,
 * marketplace, restrictions, support, activity).
 */
export default async function CustomerSearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const users = await loadUsers();
  const term = q?.trim();
  const rows = term ? (users ?? []).filter((u) => u.id === term || matchesQ(term, u.email, u.displayName)).slice(0, 100) : [];
  return (
    <AdminList
      section="Customer & Marketplace Users"
      title="Customer 360° Profile"
      description="Search by email, name or user ID, then open the customer's complete profile."
      metrics={[{ label: 'Registered accounts', icon: <Users size={24} />, tone: 'blue', value: users ? users.length : undefined }]}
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
