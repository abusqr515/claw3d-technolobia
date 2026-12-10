/**
 * Arabic-Indic digits for every number the owner sees.
 * Western digits inside an Arabic sentence are an English tell, so all
 * counters, times and prices in the office go through this helper.
 */
export const arNum = (value: number | string): string =>
  Number(value).toLocaleString("ar-EG", { useGrouping: false });

export const arNumGrouped = (value: number | string): string =>
  Number(value).toLocaleString("ar-EG");
