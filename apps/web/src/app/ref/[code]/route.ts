import { NextResponse } from 'next/server';
import { publicOrigin } from '@/lib/public-origin';

const REF_COOKIE = 'av_ref';
const CODE = /^[A-Z2-9]{8}$/;

/** Partner referral link: remembers the code for 30 days and opens sign-up. Attribution happens after sign-up. */
export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase();
  const res = NextResponse.redirect(new URL('/signup', publicOrigin(req.url)));
  if (CODE.test(code)) res.cookies.set(REF_COOKIE, code, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 30 * 86_400 });
  return res;
}
