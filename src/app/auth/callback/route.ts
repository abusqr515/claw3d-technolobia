import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const publicOrigin = (req: NextRequest) => {
  const h = req.headers.get('x-forwarded-host') || req.headers.get('host') || '';
  const proto = req.headers.get('x-forwarded-proto') || 'https';
  if (h) return proto + '://' + h;
  return process.env.PUBLIC_ORIGIN || new URL(req.url).origin;
};


const b64u = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function sign(payload: string, secret: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
}

export async function GET(req: NextRequest) {
  const u = new URL(req.url);
  const code = u.searchParams.get('code') || '';
  const state = u.searchParams.get('state') || '';
  const saved = req.cookies.get('tq_state')?.value;
  if (!code || !state || !saved || state !== saved) {
    return new NextResponse('state mismatch', { status: 400 });
  }

  const tr = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID || '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      redirect_uri: publicOrigin(req) + '/auth/callback',
      grant_type: 'authorization_code',
    }),
  });
  const tj: any = await tr.json();
  if (!tr.ok || !tj.id_token) return new NextResponse('token exchange failed', { status: 502 });

  const claims: any = JSON.parse(Buffer.from(String(tj.id_token).split('.')[1], 'base64url').toString('utf8'));
  const email = String(claims.email || '').toLowerCase();
  const allowed = String(process.env.ALLOWED_EMAIL || '').toLowerCase();
  if (!(claims.email_verified === true && email === allowed)) {
    return new NextResponse('forbidden', { status: 403 });
  }

  const payload = Buffer.from(JSON.stringify({ e: email, x: Date.now() + 2592000000, iat: Date.now() })).toString('base64url');
  const sess = payload + '.' + (await sign(payload, process.env.SESSION_SECRET || ''));

  const res = NextResponse.redirect(publicOrigin(req) + '/', 302);
  res.cookies.set('tq_sess', sess, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 2592000 });
  res.cookies.set('tq_state', '', { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 0 });
  return res;
}
