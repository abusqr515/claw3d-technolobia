# حقول الإعدادات اللي الـschema بيقبلها فعلًا

المصدر: `src/lib/studio/settings.ts` (`StudioSettings`) و`normalizeStudioSettings`.
أي حقل مش في الجدول ده **بيترمى في صمت** — مفيش خطأ، الحفظ بيقول «تم» والقيمة مش موجودة.

## المستوى الأول
| الحقل | النوع | ملاحظات |
| --- | --- | --- |
| `version` | `1` | ثابت، بيتكتب 1 دايمًا |
| `gateway` | object \| null | `{url, token, adapterType, profiles?, lastKnownGood?}` · `adapterType` من: `demo` `openclaw` `hermes` `local` `claw3d` `custom` |
| `activeFloorId` | string | لازم معرّف طابق موجود، وإلا يرجع الافتراضي |
| `officeFloors` | map<floorId, object> | `{floorId, provider, runtimeProfileId, gatewayUrl, status, lastKnownGoodAt, lastErrorCode, lastErrorMessage}` · `status`: `disconnected` `connecting` `connected` `error` |
| `focused` | map<agentId, object> | `{mode, selectedAgentId, filter}` |
| `avatars` | map<agentId, object> | `{version:1, seed, body:{skinTone}, hair:{style,color}, clothing:{…}}` |
| `deskAssignments` | map<floorId, map<deskId, agentId>> | `Record<string,string>` |
| `analytics` | map<key, object> | `{budgets:{…}}` |
| `voiceReplies` | map<key, object> | `{enabled, provider, voiceId, speed}` |
| `office` | **map<gatewayKey, object>** | **مش كائن مسطّح** — مفتاحه gatewayKey |
| `standup` | map<gatewayKey, object> | `{schedule:{enabled,cronExpr,timezone,speakerSeconds,autoOpenBoard,lastAutoRunAt}, jira:{…}, manualByAgentId:{…}}` |
| `taskBoard` | map<gatewayKey, object> | `{cards:[…], selectedCardId}` |

## حقول `office` جوه كل مفتاح
`title` · `remoteOfficeEnabled` · `remoteOfficeSourceKind` (`presence_endpoint` \| `openclaw_gateway`) · `remoteOfficeLabel` · `remoteOfficePresenceUrl` · `remoteOfficeGatewayUrl` · `remoteOfficeToken` · `companyName` · `companyPrompt` · `companyImprovedBrief` · `companySummary` · `companyGeneratedAt` (string\|null) · `companyRoleTitles` (string[]) · `companyPlanJson`

## قواعد الترمي الصامت (اللي لازم تتصلح)
1. `office` مفتاحه `gatewayKey`: أي إدخال مفتاحه فاضي بيتم تخطيه (`if (!gatewayKey) continue`).
2. أي مفتاح في المستوى الأول مش من الـ12 فوق بيترمى.
3. أي مفتاح جوه `office` مش من القايمة فوق بيترمى.
4. `office.name` مش موجود — الصح `office[gatewayKey].title`.

## قاعدة ملزمة (2026-12-10)
**الحفظ اللي بيرمي حقل مش حفظ.** أي مفتاح مش من القوايم فوق، أو `office` جاي كائن مسطّح بدل map بمفتاح gateway، أو مفتاح gateway فاضي، بيرجع
`400 {"error":"unknown_field","fields":[…],"expected":[…]}` — وميتخزنش وميقولش `saved:true`.
التنفيذ: `src/lib/server/settings-validation.ts` بيتشغّل قبل `normalizeStudioSettings` في `PUT /api/office/settings`.
