/**
 * A save that silently drops a field is not a save.
 *
 * normalizeStudioSettings builds a fresh object from a fixed list of keys, so any
 * unknown key disappears without an error. This validator runs first and turns
 * every dropped key into a 400, so the caller never sees `saved: true` for data
 * that was thrown away.
 */
export const TOP_LEVEL_FIELDS = [
  "version",
  "gateway",
  "activeFloorId",
  "officeFloors",
  "focused",
  "avatars",
  "deskAssignments",
  "analytics",
  "voiceReplies",
  "office",
  "standup",
  "taskBoard",
] as const;

export const OFFICE_FIELDS = [
  "title",
  "remoteOfficeEnabled",
  "remoteOfficeSourceKind",
  "remoteOfficeLabel",
  "remoteOfficePresenceUrl",
  "remoteOfficeGatewayUrl",
  "remoteOfficeToken",
  "companyName",
  "companyPrompt",
  "companyImprovedBrief",
  "companySummary",
  "companyGeneratedAt",
  "companyRoleTitles",
  "companyPlanJson",
] as const;

const GATEWAY_FIELDS = ["url", "token", "adapterType", "profiles", "lastKnownGood"] as const;
const STANDUP_FIELDS = ["schedule", "jira", "manualByAgentId"] as const;
const STANDUP_SCHEDULE_FIELDS = [
  "enabled",
  "cronExpr",
  "timezone",
  "speakerSeconds",
  "autoOpenBoard",
  "lastAutoRunAt",
] as const;
const TASK_BOARD_FIELDS = ["cards", "selectedCardId"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));

export type SettingsShapeResult =
  | { ok: true }
  | { ok: false; fields: string[]; expected: string[] };

const unknownKeys = (value: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(value).filter((key) => !allowed.includes(key));

export const validateSettingsShape = (raw: unknown): SettingsShapeResult => {
  if (!isRecord(raw)) {
    return { ok: false, fields: ["<root>"], expected: [...TOP_LEVEL_FIELDS] };
  }

  const badTopLevel = unknownKeys(raw, TOP_LEVEL_FIELDS);
  if (badTopLevel.length > 0) {
    return { ok: false, fields: badTopLevel, expected: [...TOP_LEVEL_FIELDS] };
  }

  if (raw.gateway !== null && raw.gateway !== undefined) {
    if (!isRecord(raw.gateway)) {
      return { ok: false, fields: ["gateway"], expected: [...GATEWAY_FIELDS] };
    }
    const bad = unknownKeys(raw.gateway, GATEWAY_FIELDS);
    if (bad.length > 0) {
      return { ok: false, fields: bad.map((k) => `gateway.${k}`), expected: [...GATEWAY_FIELDS] };
    }
  }

  // `office` is keyed by gateway URL, not a flat object of fields.
  if (raw.office !== undefined) {
    if (!isRecord(raw.office)) {
      return { ok: false, fields: ["office"], expected: [...OFFICE_FIELDS] };
    }
    const fields: string[] = [];
    for (const [gatewayKey, officeValue] of Object.entries(raw.office)) {
      if (!gatewayKey.trim()) {
        fields.push("office.<empty-gateway-key>");
        continue;
      }
      if (!isRecord(officeValue)) {
        // A flat shape like { name: "..." } lands here: the key is a field, not a gateway URL.
        fields.push(`office.${gatewayKey}`);
        continue;
      }
      for (const bad of unknownKeys(officeValue, OFFICE_FIELDS)) {
        fields.push(`office.${gatewayKey}.${bad}`);
      }
    }
    if (fields.length > 0) {
      return { ok: false, fields, expected: [...OFFICE_FIELDS] };
    }
  }

  if (raw.standup !== undefined) {
    if (!isRecord(raw.standup)) {
      return { ok: false, fields: ["standup"], expected: [...STANDUP_FIELDS] };
    }
    const fields: string[] = [];
    for (const [gatewayKey, value] of Object.entries(raw.standup)) {
      if (!gatewayKey.trim()) {
        fields.push("standup.<empty-gateway-key>");
        continue;
      }
      if (!isRecord(value)) {
        fields.push(`standup.${gatewayKey}`);
        continue;
      }
      for (const bad of unknownKeys(value, STANDUP_FIELDS)) {
        fields.push(`standup.${gatewayKey}.${bad}`);
      }
      if (isRecord(value.schedule)) {
        for (const bad of unknownKeys(value.schedule, STANDUP_SCHEDULE_FIELDS)) {
          fields.push(`standup.${gatewayKey}.schedule.${bad}`);
        }
      }
    }
    if (fields.length > 0) {
      return { ok: false, fields, expected: [...STANDUP_FIELDS] };
    }
  }

  if (raw.taskBoard !== undefined) {
    if (!isRecord(raw.taskBoard)) {
      return { ok: false, fields: ["taskBoard"], expected: [...TASK_BOARD_FIELDS] };
    }
    const fields: string[] = [];
    for (const [gatewayKey, value] of Object.entries(raw.taskBoard)) {
      if (!gatewayKey.trim()) {
        fields.push("taskBoard.<empty-gateway-key>");
        continue;
      }
      if (!isRecord(value)) {
        fields.push(`taskBoard.${gatewayKey}`);
        continue;
      }
      for (const bad of unknownKeys(value, TASK_BOARD_FIELDS)) {
        fields.push(`taskBoard.${gatewayKey}.${bad}`);
      }
    }
    if (fields.length > 0) {
      return { ok: false, fields, expected: [...TASK_BOARD_FIELDS] };
    }
  }

  return { ok: true };
};
