import { Notice } from '@/components/ui';
import type { Announcement } from '@/lib/comms';

const TONE = { INFO: 'blue', WARNING: 'amber', MAINTENANCE: 'neutral' } as const;

/** Published in-app announcements for the signed-in user (Communications Center). */
export function Announcements({ items }: { items: Pick<Announcement, 'id' | 'title' | 'body' | 'tone'>[] }) {
  if (!items.length) return null;
  return (
    <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
      {items.map((a) => (
        <Notice key={a.id} tone={TONE[a.tone] ?? 'blue'} title={a.title}>
          <span style={{ whiteSpace: 'pre-wrap' }}>{a.body}</span>
        </Notice>
      ))}
    </div>
  );
}
