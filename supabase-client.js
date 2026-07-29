/* ===========================
   SUPABASE CLIENT (browser)
   Shared singleton for auth + data
=========================== */
const SUPABASE_URL  = 'https://zeqzcynhdcjnimqvwvmf.supabase.co';
const SUPABASE_KEY  = 'sb_publishable_FrtAvHuRCdnTswmRFP6g8g_Zy_Fq9Xr';

// supabase global is loaded from the CDN <script> before this file
const _supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
