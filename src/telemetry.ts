// Anonymous, aggregated bot statistics ("across all players the bot wins X%").
// Writes one row per bot session to Supabase *only* when VITE_SUPABASE_URL and
// VITE_SUPABASE_ANON_KEY are configured. The global number is shown only once the
// sample is large enough — we never invent it. Schema: supabase/schema.sql.
const URL_ = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const MIN_SESSIONS_FOR_GLOBAL = 200;

const headers = () => ({ apikey: KEY!, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' });

export const telemetryEnabled = (): boolean => Boolean(URL_ && KEY);

export async function submitSession(row: { rounds: number; bot_wins: number; player_wins: number; draws: number; bot_hit_rate: number }): Promise<void> {
  if (!telemetryEnabled() || row.rounds < 10) return;
  try {
    await fetch(`${URL_}/rest/v1/rpsls_sessions`, { method: 'POST', headers: { ...headers(), Prefer: 'return=minimal' }, body: JSON.stringify(row), keepalive: true });
  } catch {
    /* offline — ignore */
  }
}

export async function globalStats(): Promise<{ sessions: number; botWinRate: number; hitRate: number } | null> {
  if (!telemetryEnabled()) return null;
  try {
    const r = await fetch(`${URL_}/rest/v1/rpsls_global?select=*`, { headers: headers() });
    const [g] = (await r.json()) as { sessions: number; bot_win_rate: number; hit_rate: number }[];
    if (!g || g.sessions < MIN_SESSIONS_FOR_GLOBAL) return null;
    return { sessions: g.sessions, botWinRate: g.bot_win_rate, hitRate: g.hit_rate };
  } catch {
    return null;
  }
}
