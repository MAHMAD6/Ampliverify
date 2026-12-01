import { SupportTicketList } from '@/components/admin/SupportTicketList';

export const metadata = { title: 'Support Requests' };

export default async function SupportTicketsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  return <SupportTicketList {...await searchParams} title="Support Requests" description="Answer customer requests opened from Help & Support." basePath="/admin/support" />;
}
