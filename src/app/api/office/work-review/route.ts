import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { requireStudioAuth } from '@/lib/server/studio-guard';
import { isReviewConfigured, submitReview, type ReviewRequest } from '@/lib/server/office-work-db';
import { isSessionConfigured, readSession } from '@/lib/server/reviewer-session';

export const runtime='nodejs';
const send=(body:object,status:number)=>NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}});
const key=/^[A-Za-z0-9_:-]{1,128}$/;
const equal=(a:string,b:string)=>!!b&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));

const parse=(input:unknown):ReviewRequest|null=>{
  if(!input||typeof input!=='object'||Array.isArray(input))return null;
  const v=input as Record<string,unknown>;
  if(Object.keys(v).sort().join(',')!=='attempt,decision,id,idempotency_key,result_id,task_id')return null;
  if(![v.id,v.task_id,v.result_id,v.idempotency_key].every(x=>typeof x==='string'&&key.test(x)))return null;
  if(typeof v.attempt!=='number'||!Number.isSafeInteger(v.attempt)||v.attempt<1)return null;
  if(v.decision!=='approve'&&v.decision!=='reject')return null;
  return {id:v.id as string,task_id:v.task_id as string,attempt:v.attempt,result_id:v.result_id as string,decision:v.decision,idempotency_key:v.idempotency_key as string};
};

/** Same-origin check for a cookie-authenticated POST. */
const sameOrigin=(req:Request):boolean=>{
  const origin=req.headers.get('origin');
  const host=(req.headers.get('x-forwarded-host')??req.headers.get('host')??'').split(',')[0].trim();
  const proto=(req.headers.get('x-forwarded-proto')??(process.env.NODE_ENV==='production'?'https':'http')).split(',')[0].trim();
  if(!origin||!host)return false;
  return origin===`${proto}://${host}`;
};

export async function POST(req: Request) {
  // The legacy guard permits an absent token in local development; a review route never does.
  const token=process.env.STUDIO_ACCESS_TOKEN?.trim();
  if(!token)return send({error:'unavailable'},503);
  try {
    const blocked=requireStudioAuth(req);if(blocked)return blocked;
    const input=parse(await req.json());
    if(!input)return send({error:'invalid_input'},400);

    // Isolated PostgreSQL source. The reviewer identity is bound here from the
    // verified studio session, never taken from the request body.
    if(isReviewConfigured()){
      if(!sameOrigin(req))return send({error:'forbidden'},403);
      if(!isSessionConfigured())return send({error:'unavailable'},503);
      const reviewer=readSession(req);
      if(!reviewer)return send({error:'reviewer_signin_required'},401);
      const outcome=await submitReview(input,reviewer.id);
      if(outcome.status==='conflict')return send({error:'stale_or_unreviewable'},409);
      if(outcome.status!=='ok')return send({error:'unavailable'},503);
      return send({result_id:outcome.result_id,decision:outcome.decision},200);
    }

    // Local fixture adapter only. No production path or legacy state-write fallback.
    if(process.env.NODE_ENV!=='development')return send({error:'unavailable'},503);
    const origin=new URL(process.env.OFFICE_REVIEW_FIXTURE_ORIGIN??'');
    if(!['127.0.0.1','[::1]'].includes(origin.hostname)||req.headers.get('origin')!==origin.origin)return send({error:'forbidden'},403);
    const fixture=req.headers.get('cookie')?.match(/(?:^|;\s*)hq_review_fixture=([^;]+)/)?.[1]??'';
    if(!equal(fixture,process.env.OFFICE_REVIEW_FIXTURE_SESSION??''))return send({error:'forbidden'},403);
    const adapter=new URL(process.env.OFFICE_REVIEW_FIXTURE_URL??'');
    if(adapter.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(adapter.hostname)||adapter.username||adapter.password||adapter.hash)return send({error:'unavailable'},503);
    const action=await fetch(adapter,{method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(3500),body:JSON.stringify(input)});
    if(action.status===409)return send({error:'stale_or_unreviewable'},409);
    if(!action.ok)return send({error:'unavailable'},503);
    const reply=await action.json();
    const expected=input.decision==='approve'?'approved':'rejected';
    if(reply?.result_id!==input.result_id||reply?.decision!==expected)return send({error:'unverified'},502);
    return send({result_id:input.result_id,decision:expected},200);
  }catch {return send({error:'unavailable'},503);}
}
