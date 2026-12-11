import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const state = crypto.randomUUID().replace(/-/g, '');
  const origin = new URL(req.url).origin;
  const p = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID || '',
    redirect_uri: origin + '/auth/callback',
    response_type: 'code',
    scope: 'openid email profile',
    state,
    login_hint: process.env.ALLOWED_EMAIL || '',
  });
  const res = NextResponse.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + p.toString(), 302);
  res.cookies.set('tq_state', state, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 600 });
  return res;
}
