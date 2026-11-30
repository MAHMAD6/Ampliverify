import { EmailUnsubscribe } from '@/components/public/EmailUnsubscribe';
import s from '@/components/public/site.module.css';

export const metadata = { title: 'Unsubscribe', robots: { index: false } };

export default async function EmailUnsubscribePage({ searchParams }: { searchParams: Promise<{ e?: string; s?: string }> }) {
  const { e = '', s: sig = '' } = await searchParams;
  return (
    <section className={s.section}>
      <div className={s.container} style={{ maxWidth: 560 }}>
        <EmailUnsubscribe e={e.slice(0, 400)} sig={sig.slice(0, 100)} />
      </div>
    </section>
  );
}
