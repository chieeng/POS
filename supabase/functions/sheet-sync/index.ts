import { createClient } from '@supabase/supabase-js';
import { type Database, handle } from './sync.ts';

// The Google Sheet copy (SYS-05). Called only by the database's timer, with a ticket that works
// once: there is no user and no session, so the gateway's own check is off in config.toml.
//
// The service role key (SEC-10) and the robot account's key (GOOGLE_SHEETS_KEY) are read from the
// function's own environment, never answered and never logged.
const admin = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
);

async function rpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new Error(`${name} ${error.code}`);
  return data;
}

const db: Database = {
  claim: (ticket) => rpc('sheet_claim', { p_ticket: ticket }),
  batch: (file, kind, limit) => rpc('sheet_batch', { p_file: file, p_kind: kind, p_limit: limit }),
  sent: (file, rows) => rpc('sheet_sent', { p_file: file, p_rows: rows }),
  markReady: (file, kind) => rpc('sheet_ready', { p_file: file, p_kind: kind }),
  report: (file, kind, problem) =>
    rpc('sheet_report', { p_file: file, p_kind: kind, p_problem: problem }),
};

Deno.serve(async (request) => {
  try {
    return await handle(request, { db, key: Deno.env.get('GOOGLE_SHEETS_KEY'), fetch });
  } catch (error) {
    console.error('sheet-sync:', error instanceof Error ? error.message : 'unexpected error');
    return new Response(null, { status: 500 });
  }
});
