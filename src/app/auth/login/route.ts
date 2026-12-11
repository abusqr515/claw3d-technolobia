import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const publicOrigin = (req: NextRequest) => {
  const h = req.headers.get('x-forwarded-host') || req.headers.get('host') || '';
  const proto = req.headers.get('x-forwarded-proto') || 'https';
  if (h) return proto + '://' + h;
  return process.env.PUBLIC_ORIGIN || new URL(req.url).origin;
};


export async function GET(req: NextRequest) {
  const state = crypto.randomUUID().replace(/-/g, '');
  const origin = publicOrigin(req);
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
