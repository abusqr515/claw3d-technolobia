/** Projection only. One consistent snapshot from the task/review source. */
type Row = Record<string, unknown>;
const id = (v: unknown) => typeof v === 'string' && v.trim() !== '' ? v : null;
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const terminal = new Set(['completed','complete','closed','done','approved','accepted','finished','succeeded','resolved']);
const cancelled = new Set(['cancelled','canceled','voided']);
const normalize = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/[\s-]+/g,'_');
export function projectOfficeWork(raw: unknown) {
  if (!object(raw) || !Array.isArray(raw.agents) || !Array.isArray(raw.tasks) || !Array.isArray(raw.approvals) || !Array.isArray(raw.reviews) ||
      ![raw.agents,raw.tasks,raw.approvals,raw.reviews].every(group => group.every(object))) throw new Error('invalid_snapshot');
  const current = new Map<string, {result: string | null; attempt: unknown}>();
  const reviews = new Map<string, Row[]>();
  for (const review of raw.reviews as Row[]) {
    const task = id(review.task_id);
    if (!task) continue;
    const previous = reviews.get(task) ?? [];
    previous.push(review); reviews.set(task,previous);
  }
  const tasks = (raw.tasks as Row[]).map(row => {
    const task = id(row.id), result = id(row.result_id), attempt = row.attempt;
    if (!task || current.has(task) || (typeof attempt !== 'number' || !Number.isSafeInteger(attempt) || attempt < 1)) throw new Error('invalid_task');
    current.set(task,{result,attempt});
    const candidates = (reviews.get(task) ?? []).filter(review => result && review.result_id === result && review.attempt === attempt);
    const approved = candidates.length === 1 && id(candidates[0].id) && normalize(candidates[0].decision) === 'approved';
    const reviewerName = candidates.length === 1 ? id(candidates[0].reviewer_name) : null;
    const reviewerId = candidates.length === 1 ? id(candidates[0].reviewer) : null;
    const status = normalize(row.status);
    return { id:task, agent_code:id(row.agent_code), title:id(row.title), status:approved && !cancelled.has(status) ? 'Completed' : terminal.has(status) ? 'Waiting_Approval' : status,
      result_id:result, review_status: approved ? 'approved' : 'unverified',
      reviewer_name: reviewerName ?? (reviewerId === 'studio-owner' ? 'مراجعة قديمة قبل الترحيل' : reviewerId ? `مراجع محذوف: ${reviewerId}` : null) };
  });
  const rows = (raw.approvals as Row[]).flatMap(row => {
    const request = id(row.id), task = id(row.task_id), result = id(row.result_id);
    const active = task ? current.get(task) : undefined;
    if (!request || !task || !result || !active || active.result !== result || row.attempt !== active.attempt || normalize(row.status) !== 'pending') return [];
    return [{id:request,task_id:task,result_id:result,attempt:active.attempt,agent_code:id(row.agent_code),action_type:id(row.action_type),summary:id(row.summary),created_at:id(row.created_at)}];
  });
  const agents = (raw.agents as Row[]).map(row => ({agent_code:id(row.agent_code), name:id(row.agent_name) ?? id(row.name), agent_key:id(row.agent_key), name_ar:id(row.name_ar), agent_name:id(row.agent_name), role_ar:id(row.role_ar), role:id(row.role), status:id(row.status), current_task:id(row.current_task)}));
  const byStatus: Record<string, number> = Object.create(null);
  let open=0;
  for (const row of tasks) {
    const status=normalize(row.status);
    if (terminal.has(status)||cancelled.has(status)) continue;
    open++; byStatus[status]=(byStatus[status]??0)+1;
  }
  const working = agents.filter(agent => ['working','running','busy','active'].includes(normalize(agent.status))).length;
  return {available:true as const, agents,tasks,rows, counts:{open, waiting:rows.length, working, byStatus}};
}
