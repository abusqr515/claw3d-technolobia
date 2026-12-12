import { NextRequest, NextResponse } from 'next/server'

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || ''
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const AGENT_KEY = process.env.RESEARCH_AGENT_KEY || ''

function json(status: number, body: unknown) {
  return NextResponse.json(body, { status })
}

async function sb(path: string, init: RequestInit = {}) {
  return fetch(`${SB_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SB_KEY,
      Authorization: `Bearer ${SB_KEY}`,
      'Content-Type': 'application/json',
      'Accept-Profile': 'public',
      'Content-Profile': 'public',
      ...(init.headers || {}),
    },
    cache: 'no-store',
  })
}

async function audit(row: Record<string, unknown>) {
  try {
    await sb('audit_log', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(row),
    })
  } catch {
    /* audit must never break the write path */
  }
}

export async function POST(req: NextRequest) {
  const key = req.headers.get('x-agent-key') || ''
  if (!AGENT_KEY || key !== AGENT_KEY) {
    await audit({ actor: 'unknown', action: 'refuse', target: 'measure', result: 'refused', error: 'bad agent key' })
    return json(401, { error: 'unauthorized' })
  }

  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    await audit({ actor: 'agent', action: 'refuse', target: 'measure', result: 'refused', error: 'body not JSON' })
    return json(400, { error: 'body must be JSON' })
  }

  const seat = String(body.seat || '').trim()
  const metric = String(body.metric || '').trim()
  const subjectKey = String(body.subject_key || '').trim()
  const measuredNumber = body.measured_number
  const sourceUrl = body.source_url ? String(body.source_url).trim() : null
  const note = body.note ? String(body.note).trim() : null
  const reading = body.reading ? String(body.reading).trim() : null

  if (!seat || !metric || !subjectKey) {
    await audit({ actor: 'agent', action: 'refuse', target: 'measure', result: 'refused', error: 'missing seat/metric/subject_key' })
    return json(400, { error: 'seat, metric and subject_key are required' })
  }
  if (typeof measuredNumber !== 'number' || !Number.isFinite(measuredNumber)) {
    await audit({ actor: 'agent', action: 'refuse', target: `measure:${seat}:${metric}`, result: 'refused', error: 'measured_number is not a number' })
    return json(400, { error: 'measured_number must be a finite number; unmeasured rows are not written here' })
  }

  // chain: previous live row for the same seat + metric + subject_key
  const prevRes = await sb(
    `office_tasks?select=id,created_at&assigned_agent=eq.${encodeURIComponent(seat)}&metric=eq.${encodeURIComponent(metric)}&subject_key=eq.${encodeURIComponent(subjectKey)}&voided_at=is.null&order=created_at.desc&limit=1`,
  )
  if (!prevRes.ok) {
    await audit({ actor: 'agent', action: 'refuse', target: `measure:${seat}:${metric}`, result: 'error', error: `prev lookup ${prevRes.status}` })
    return json(502, { error: 'could not read previous rows' })
  }
  const prevRows = (await prevRes.json()) as Array<{ id: string }>
  const supersedes = prevRows.length > 0 ? prevRows[0].id : null

  const row = {
    assigned_agent: seat,
    title: reading ? `${metric} (${reading})` : metric,
    status: 'Done',
    is_test: false,
    measured_value: String(measuredNumber),
    metric,
    measured_number: measuredNumber,
    subject_key: subjectKey,
    supersedes,
    source_url: sourceUrl,
    result_summary: note,
  }

  const insRes = await sb('office_tasks', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(row),
  })
  if (!insRes.ok) {
    const detail = (await insRes.text()).slice(0, 400)
    await audit({ actor: 'agent', action: 'refuse', target: `measure:${seat}:${metric}`, result: 'error', error: `insert ${insRes.status}: ${detail}` })
    return json(502, { error: 'insert failed', detail })
  }
  const inserted = (await insRes.json()) as Array<{ id: string }>
  const id = inserted[0]?.id ?? null

  await audit({
    actor: 'agent',
    action: 'write',
    target: `office_tasks:${id}`,
    after: { seat, metric, subject_key: subjectKey, measured_number: measuredNumber, supersedes },
    result: 'ok',
  })

  return json(200, { id, supersedes, seat, metric, subject_key: subjectKey, measured_number: measuredNumber })
}
