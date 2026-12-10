/**
 * Arabic-Indic digits for every number the owner sees.
 *
 * Western digits inside an Arabic sentence are an English tell, so all counters,
 * times and prices in the office go through this helper.
 *
 * This maps the digits by hand instead of calling toLocaleString("ar-EG"):
 * the server (Node ICU) and the browser can disagree on the digit set, and that
 * mismatch showed up as repeated React hydration error #418.
 */
const ARABIC_INDIC = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"] as const;

export const arNum = (value: number | string): string =>
  String(value).replace(/[0-9]/g, (digit) => ARABIC_INDIC[Number(digit)]);

export const arNumGrouped = (value: number | string): string => arNum(value);
