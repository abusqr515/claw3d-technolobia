import { NextRequest, NextResponse } from 'next/server';

// OAuth gate: only the owner's Google account gets through. Cookie tq_sess is
// base64url(payload).base64url(HMAC-SHA256(payload, SESSION_SECRET)).
// The agent path authenticates with its own key header and only touches
// office_tasks, so it is not part of the browser session gate. The route
// itself fails closed when the key is missing or wrong.
const PUBLIC = ['/auth/login', '/auth/callback', '/_next', '/favicon.ico', '/healthz', '/api/office/agent-tasks'];

function b64urlToBytes(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

async function verify(raw: string | undefined, secret: string): Promise<{ e: string; x: number } | null> {
  if (!raw || !secret) return null;
  const i = raw.lastIndexOf('.');
  if (i < 1) return null;
  const payload = raw.slice(0, i);
  const sig = raw.slice(i + 1);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const want = btoa(String.fromCharCode(...new Uint8Array(mac))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  if (want !== sig) return null;
  try {
    const j = JSON.parse(new TextDecoder().decode(b64urlToBytes(payload)));
    if (!j.x || j.x < Date.now()) return null;
    return j;
  } catch {
    return null;
  }
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((p) => pathname.startsWith(p))) return NextResponse.next();

  const sess = await verify(req.cookies.get('tq_sess')?.value, process.env.SESSION_SECRET || '');
  const allowed = String(process.env.ALLOWED_EMAIL || '').toLowerCase();
  if (!sess || String(sess.e).toLowerCase() !== allowed) {
    if (pathname.startsWith('/api/')) {
      return new NextResponse(JSON.stringify({ error: 'unauthorized' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    }
    const url = req.nextUrl.clone();
    url.pathname = '/auth/login';
    url.search = '';
    return NextResponse.redirect(url, 302);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
