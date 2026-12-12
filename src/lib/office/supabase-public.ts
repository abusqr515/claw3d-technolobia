/**
 * Public browser config for the office database.
 *
 * The publishable key is designed to ship in the browser bundle and is held in
 * check by row level security: it can only read tables that carry an explicit
 * read policy. The service-role key never appears here — it stays on the server
 * in SUPABASE_SERVICE_ROLE_KEY.
 */
export const OFFICE_SUPABASE_URL = "https://owtyisonvbcskfzvlznw.supabase.co";
export const OFFICE_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_h24WG7zUsPmzf2lbh8F5ig_Oegaw_zM";
