import { SupportTicketList } from '@/components/admin/SupportTicketList';

export const metadata = { title: 'Customer Complaints' };

/** Customer Complaints (V12 Support & Disputes): support requests filed under the Complaint topic. */
export default async function ComplaintsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  return <SupportTicketList {...await searchParams} category="COMPLAINT" title="Customer Complaints" description="Requests customers filed as complaints from Help & Support." basePath="/admin/support/complaints" />;
}
