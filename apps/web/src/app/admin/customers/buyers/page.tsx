import Link from 'next/link';
import { LifeBuoy, ShoppingBag, Undo2, Users } from 'lucide-react';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime } from '@/lib/admin-data';
import { MoneyList, type Money } from '@/lib/finance';

export const metadata = { title: 'Marketplace Buyers' };

type Buyer = {
  user: { id: string; email: string | null; displayName: string | null; status: string | null };
  orders: number;
  paidOrders: number;
  spend: Money[];
  refunded: Money[];
  openCases: number;
  lastOrderAt: string | null;
};

/** Marketplace Buyers (V12 Customer & Marketplace Users): customers who have ordered on the marketplace. */
export default async function BuyersPage({ searchParams }: { searchParams: Promise<{ q?: string; tab?: string }> }) {
  const { q, tab = 'all' } = await searchParams;
  const data = await adminGet<Buyer[]>(`/admin/customer-insights/buyers${q ? `?q=${encodeURIComponent(q.slice(0, 100))}` : ''}`);
  const all = data ?? [];
  const rows = all.filter((b) => (tab === 'cases' ? b.openCases > 0 : tab === 'refunded' ? b.refunded.length > 0 : true));
  return (
    <AdminList
      section="Customer & Marketplace Users"
      title="Marketplace Buyers"
      description="Customers who have placed marketplace orders. Spend is shown per currency and never added across currencies."
      metrics={[
        { label: 'Buyers', icon: <Users size={24} />, tone: 'blue', value: data ? all.length : undefined },
        { label: 'Paid orders', icon: <ShoppingBag size={24} />, tone: 'green', value: data ? all.reduce((n, b) => n + b.paidOrders, 0) : undefined },
        { label: 'Buyers with refunds', icon: <Undo2 size={24} />, tone: 'amber', value: data ? all.filter((b) => b.refunded.length).length : undefined },
        { label: 'Open cases', icon: <LifeBuoy size={24} />, tone: 'red', value: data ? all.reduce((n, b) => n + b.openCases, 0) : undefined },
      ]}
      tabs={[
        { key: 'all', label: 'All' },
        { key: 'cases', label: 'With open cases' },
        { key: 'refunded', label: 'With refunds' },
      ]}
      activeTab={tab}
      basePath="/admin/customers/buyers"
      search="Search by name or email..."
      liveFilters={{ q }}
      columns={['Buyer', 'Account', 'Orders', 'Paid', 'Spend', 'Refunded', 'Open cases', 'Last order']}
      rows={rows.map((b) => [
        <Link key="u" href={`/admin/customers/${b.user.id}`} style={{ color: 'var(--blue)', fontWeight: 700 }}>
          {b.user.displayName ?? b.user.email ?? b.user.id}
          {b.user.displayName && <small style={{ display: 'block', color: 'var(--muted)', fontWeight: 400 }}>{b.user.email}</small>}
        </Link>,
        <StatusPill key="s" tone={b.user.status === 'ACTIVE' ? 'green' : 'amber'}>
          {(b.user.status ?? 'unknown').toLowerCase()}
        </StatusPill>,
        b.orders,
        b.paidOrders,
        <MoneyList key="m" value={b.spend} />,
        <MoneyList key="r" value={b.refunded} />,
        b.openCases ? (
          <Link key="c" href="/admin/marketplace/transactions?cases=OPEN">
            {b.openCases}
          </Link>
        ) : (
          0
        ),
        b.lastOrderAt ? dateTime(b.lastOrderAt) : '—',
      ])}
      empty={{ icon: <ShoppingBag size={40} />, title: data ? 'No buyers yet' : 'Buyers unavailable', text: data ? 'Customers appear here after their first marketplace order.' : 'Your account cannot read customer records, or the API is unavailable.' }}
    />
  );
}
