// Supabase Edge Function: read the handwriting of one submission with an approved LLM connection.
// Deploy: supabase functions deploy read-handwriting
// The API key: the caller's own key for this connection (saved in the app, kept in Supabase Vault),
// else the coordinator's shared key, else a Supabase secret named in llm_connections.secret_name.
import { createClient } from "npm:@supabase/supabase-js@2";

// Supabase provides the legacy keys (SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY) and/or the new ones
// (SUPABASE_PUBLISHABLE_KEYS, SUPABASE_SECRET_KEYS: JSON objects keyed by name, usually "default").
function projectKey(legacy: string, keyed: string): string {
  const v = Deno.env.get(legacy);
  if (v) return v;
  try { const o = JSON.parse(Deno.env.get(keyed) ?? "{}"); return o["default"] ?? Object.values(o)[0] ?? ""; } catch { return ""; }
}

const CORS = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const PROMPT = "Transcribe this handwritten emergency-medicine case report exactly as written, in English. " +
  "Keep the student's headings, line breaks, abbreviations and spelling. Do not correct, summarise or add anything. " +
  "Write [illegible] for any word you cannot read. Return only the transcription.";
const HEADINGS: Record<string, RegExp[]> = {
  P1: [/primary (?:assessment|survey)/i, /initial assessment/i, /stabili[sz]ation/i],
  P2: [/present illness/i, /history of present/i, /past (?:medical )?history/i, /physical exam/i, /\bPE\s*:/i],
  P3: [/problem list/i, /problem representation/i],
  P4: [/emergency approach/i, /provisional diagnosis/i, /differential diagnos/i, /\bDDx\b/i],
  P5: [/investigation/i, /\blab(?:oratory)?\b.*result/i, /work-?up/i],
  P6: [/(?:ER|emergency room) (?:treatment|management)/i, /\btreatment\b/i, /management in (?:the )?ER/i],
  P7: [/disposition/i, /further management/i, /follow[- ]?up plan/i],
  P8: [/patient education/i, /education/i, /advice/i],
};
function split(text: string) {
  const parts: Record<string, string[]> = { P1: [], P2: [], P3: [], P4: [], P5: [], P6: [], P7: [], P8: [] };
  let cur = "P1";
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim();
    if (s.length > 0 && s.length <= 60) for (const p of Object.keys(HEADINGS)) if (HEADINGS[p].some(h => h.test(s))) { cur = p; break; }
    parts[cur].push(line);
  }
  return Object.fromEntries(Object.entries(parts).map(([p, v]) => [p, v.join("\n").trim()]));
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
function b64(buf: ArrayBuffer) { let s = ""; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const asUser = createClient(url, projectKey("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS"), { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const admin = createClient(url, projectKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS"));
    const { data: { user } } = await asUser.auth.getUser();
    if (!user?.email) return json({ error: "Sign in first." }, 401);
    const { data: st } = await admin.from("staff").select("name,role").ilike("email", user.email).maybeSingle();
    if (!st) return json({ error: "Not on the staff list." }, 403);

    const { submission_id, connection_id } = await req.json();
    const { data: conn } = await admin.from("llm_connections").select("*").eq("id", connection_id).maybeSingle();
    if (!conn || !conn.use_read) return json({ error: "This LLM is not set up for reading." }, 400);
    if (!conn.approved) return json({ error: "This LLM is not marked as approved for these reports." }, 400);
    if (!conn.url || !conn.model) return json({ error: "The LLM's address or model name is missing." }, 400);
    const { data: vk, error: vkErr } = await admin.rpc("llm_key_for", { p_connection: conn.id, p_email: user.email });
    if (vkErr) return json({ error: `Cannot read the key: ${vkErr.message}` }, 500);
    let key: string | undefined = vk?.[0]?.api_key, keySource = vk?.[0]?.source ?? "";
    if (!key && conn.secret_name) { key = Deno.env.get(conn.secret_name); keySource = key ? "server secret" : ""; }
    if (!key && conn.where_runs !== "University server (on-premise)")
      return json({ error: `No key for ${conn.name}. Add your own key under "My LLM keys", or ask the coordinator for a shared key.` }, 400);

    const { data: pages } = await admin.from("pages").select("*").eq("submission_id", submission_id).order("idx");
    if (!pages?.length) return json({ error: "No pages." }, 404);
    if (pages.some(p => p.content_type === "application/pdf")) return json({ error: "PDF pages are not read yet: ask the student for photos, or type the text." }, 400);
    const content: unknown[] = [{ type: "text", text: PROMPT }];
    for (const p of pages) {
      const { data: file, error } = await admin.storage.from("reports").download(p.storage_path);
      if (error || !file) return json({ error: `Cannot load ${p.storage_path}` }, 500);
      content.push({ type: "image_url", image_url: { url: `data:${p.content_type};base64,${b64(await file.arrayBuffer())}` } });
    }
    const r = await fetch(conn.url.replace(/\/$/, "") + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ model: conn.model, temperature: 0, messages: [{ role: "user", content }] }),
    });
    if (!r.ok) return json({ error: `${conn.name} answered ${r.status}: ${(await r.text()).slice(0, 300)}` }, 502);
    const text: string = (await r.json()).choices?.[0]?.message?.content?.trim() ?? "";
    if (!text) return json({ error: `${conn.name} returned no text.` }, 502);

    const { data: sub } = await admin.from("submissions").select("status").eq("id", submission_id).single();
    await admin.from("submissions").update({ transcript: text, parts: split(text), transcript_source: `read by ${conn.name} (${conn.model}), not yet checked`,
      status: sub?.status === "submitted" ? "read" : sub?.status }).eq("id", submission_id);
    await admin.from("events").insert({ actor: user.email, submission_id, action: "auto_read", detail: { connection: conn.name, model: conn.model, key: keySource || "none", chars: text.length } });
    return json({ ok: true, reader: conn.name, chars: text.length });
  } catch (e) {
    return json({ error: String(e?.message ?? e) }, 500);
  }
});
