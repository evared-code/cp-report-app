// In-memory stand-in for supabase-js, for UI tests only.
window.supabase = { createClient() {
  const T = { staff: [{ email: "co@x.com", name: "Coord", role: "coordinator" }, { email: "ta@x.com", name: "TA", role: "ta" }],
    submissions: [], pages: [], graders: [{ key: "rule_based", name: "CP rule-based grader", kind: "rule_based", url: "http://127.0.0.1:8001", enabled: true, note: "" }],
    llm_connections: [], settings: [{ key: "active_grader", value: "rule_based" }], proposals: [], decisions: [], events: [], llm_keys: [] };
  let session = null, idn = 1; const listeners = []; const files = {};
  window.__T = T; window.__login = (email) => { session = { user: { email } }; listeners.forEach(f => f("SIGNED_IN")); };
  const pk = { staff: "email", graders: "key", settings: "key" };
  function builder(t) {
    const st = { op: "select", f: [], ord: null, lim: null, single: false, data: null };
    if (t === "llm_keys") st.f.push(r => session && r.owner === session.user.email);   // row-level security: own keys only
    const b = {
      select() { if (st.op === "select") st.op = "select"; st.ret = true; return b; },
      eq(c, v) { st.f.push(r => r[c] === v); return b; }, in(c, a) { st.f.push(r => a.includes(r[c])); return b; },
      ilike(c, v) { st.f.push(r => String(r[c]).toLowerCase() === String(v).toLowerCase()); return b; },
      not(c, op, v) { st.f.push(r => r[c] !== null && r[c] !== undefined); return b; },
      order(c, o) { st.ord = [c, !(o && o.ascending === false)]; return b; }, limit(n) { st.lim = n; return b; }, single() { st.single = true; return b; },
      insert(rows) { st.op = "insert"; st.data = Array.isArray(rows) ? rows : [rows]; return b; },
      update(o) { st.op = "update"; st.data = o; return b; }, upsert(o) { st.op = "upsert"; st.data = o; return b; }, delete() { st.op = "delete"; return b; },
      then(res, rej) { try { res(run()); } catch (e) { rej(e); } },
    };
    function run() {
      const rows = T[t]; let out;
      if (st.op === "insert") {
        out = st.data.map(r => { const n = { id: r.id || (t === "llm_connections" ? "c" + idn++ : idn++), created_at: new Date().toISOString(), decided_at: new Date().toISOString(),
          decided_by: session && session.user.email, enabled: true, where_runs: "University server (on-premise)", url: "", model: "", use_read: true, approved: false, ...r }; rows.push(n); return n; });
        return { data: out, error: null };
      }
      let sel = rows.filter(r => st.f.every(f => f(r)));
      if (st.op === "update") { sel.forEach(r => Object.assign(r, st.data)); return { data: sel, error: null }; }
      if (st.op === "delete") { T[t] = rows.filter(r => !sel.includes(r)); return { data: null, error: null }; }
      if (st.op === "upsert") { const k = pk[t]; const ex = rows.find(r => r[k] === st.data[k]); ex ? Object.assign(ex, st.data) : rows.push({ ...st.data }); return { data: null, error: null }; }
      if (st.ord) { const [c, asc] = st.ord; sel = [...sel].sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1)); }
      if (st.lim) sel = sel.slice(0, st.lim);
      return { data: st.single ? sel[0] : JSON.parse(JSON.stringify(sel)), error: st.single && !sel[0] ? { message: "not found" } : null };
    }
    return b;
  }
  return {
    from: builder,
    async rpc(name, a) {
      if (name === "submit_report") { const no = Math.random().toString(16).slice(2, 10).toUpperCase();
        T.submissions.push({ id: a.p_id, report_no: no, code: a.p_code.toUpperCase(), case_type: a.p_case, created_at: new Date().toISOString(), status: "submitted", transcript: null, transcript_source: null, parts: null, released: false, purpose: "student", train_consent: !!a.p_train_consent, split: null });
        a.p_pages.forEach((p, i) => T.pages.push({ submission_id: a.p_id, idx: i, storage_path: p.path, content_type: p.type })); return { data: no, error: null }; }
      if (name === "status_by_code") { return { data: T.submissions.filter(s => s.code === a.p_code.toUpperCase()).map(s => { const g = s.status === "graded" && s.released;
        const d = T.decisions.filter(x => x.submission_id === s.id); const last = {}; d.forEach(x => last[x.part] = x);
        return { report_no: s.report_no, case_type: s.case_type, created_at: s.created_at, graded: g, decided_by: g ? d.at(-1).decided_by_name : null, grader_name: g ? d.at(-1).grader_name : null,
          levels: g ? Object.fromEntries(Object.entries(last).map(([p, x]) => [p, { level: x.final_level, comment: x.comment }])) : null }; }), error: null }; }
      const err = m => ({ data: null, error: { message: m } }), locked = () => T.settings.find(x => x.key === "split_locked_at");
      if (name === "add_training_report") { if (!a.p_consent) return err("Confirm consent or ethics approval for training use first.");
        const no = "T" + Math.random().toString(16).slice(2, 9).toUpperCase();
        T.submissions.push({ id: a.p_id, report_no: no, code: "TRAINING", case_type: a.p_case, created_at: new Date().toISOString(), status: "submitted", transcript: null, transcript_source: null, parts: null, released: false, purpose: "training", train_consent: true, split: null, source_note: a.p_note });
        a.p_pages.forEach((p, i) => T.pages.push({ submission_id: a.p_id, idx: i, storage_path: p.path, content_type: p.type })); return { data: no, error: null }; }
      if (name === "set_training") { const s = T.submissions.find(x => x.id === a.p_id);
        if (locked() && s.split && s.split !== a.p_split) return err("The split is locked: a report cannot change side.");
        if (locked() && !s.split && a.p_split === "test") return err("The split is locked: the test set takes no new reports.");
        s.train_consent = a.p_consent; s.split = a.p_split; return { data: null, error: null }; }
      if (name === "lock_split") { const c = T.submissions.filter(x => x.train_consent); if (!c.some(x => x.split === "test") || !c.some(x => x.split === "train")) return err("Put reports in both the train and the test set first.");
        const v = new Date().toISOString(); T.settings.push({ key: "split_locked_at", value: v }); return { data: v, error: null }; }
      if (name === "save_llm_key") { const me = session.user.email, st = T.staff.find(x => x.email === me), c = T.llm_connections.find(x => x.id === a.p_connection);
        if (a.p_shared && st.role !== "coordinator") return err("Only the course coordinator can set the shared key.");
        if (!c || !c.approved) return err("Choose an LLM the coordinator has approved.");
        const owner = a.p_shared ? "__shared__" : me, k = (a.p_key || "").trim(); T.llm_keys = T.llm_keys.filter(x => !(x.owner === owner && x.connection_id === c.id));
        if (!k) { if (a.p_shared) c.shared_key_last4 = null; return { data: null, error: null }; }
        if (k.length < 8) return err("That does not look like an API key.");
        T.llm_keys.push({ owner, connection_id: c.id, last4: k.slice(-4), updated_at: new Date().toISOString() }); if (a.p_shared) c.shared_key_last4 = k.slice(-4); return { data: k.slice(-4), error: null }; }
      if (name === "set_released") { const s = T.submissions.find(x => x.id === a.p_id); s.released = a.p_released; return { data: null, error: null }; }
    },
    storage: { from: () => ({ async upload(p, f) { files[p] = URL.createObjectURL(f); return { error: null }; },
      async createSignedUrls(ps) { return { data: ps.map(p => ({ signedUrl: files[p] || "" })) }; } }) },
    auth: { async getSession() { return { data: { session } }; }, async signInWithOAuth() { }, async signOut() { session = null; }, onAuthStateChange(f) { listeners.push(f); } },
    functions: { async invoke() { return { data: null, error: { message: "edge function not available in test", context: { json: async () => ({ error: "not deployed in test" }) } } }; } },
  };
} };
