import { timingSafeEqual } from "node:crypto";

import { isStudioAuthorized } from "@/lib/server/studio-guard";

/**
 * حارس قناة المنسق.
 *
 * المنسق مش بيدخل من المتصفح، فمش معاه كوكي الجلسة. الطريقين المسموحين:
 * جلسة الاستوديو (الواجهة نفسها)، أو هيدر x-coord-key مطابق لمتغير البيئة
 * OFFICE_COORD_KEY. لو المتغير مش متظبط، يبقى جلسة الاستوديو بس.
 */
const keyOk = (provided: string): boolean => {
  const expected = (process.env.OFFICE_COORD_KEY ?? "").trim();
  if (!expected || !provided) return false;
  const a = Buffer.from(provided.trim(), "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
};

export const isCoordAuthorized = (request: Request): boolean => {
  if (isStudioAuthorized(request)) return true;
  return keyOk(String(request.headers.get("x-coord-key") ?? ""));
};

export const coordKeyConfigured = (): boolean => Boolean((process.env.OFFICE_COORD_KEY ?? "").trim());
