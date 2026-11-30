import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { apiSend } from '@/lib/api';

const CODE = /^[A-Z2-9]{8}$/;

/** Claims a remembered partner referral for the signed-in account (new accounts only; the API decides), then forgets it. */
export async function POST() {
  const jar = await cookies();
  const code = jar.get('av_ref')?.value;
  if (!code || !CODE.test(code)) {
    jar.delete('av_ref');
    return NextResponse.json({ attributed: false });
  }
  const r = await apiSend<{ attributed: boolean }>('POST', '/user/partners/attribution', { code });
  if (r.ok || r.reason !== 'unauthenticated') jar.delete('av_ref');
  return NextResponse.json({ attributed: r.ok ? r.data.attributed : false });
}
