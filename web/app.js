// 326501 case reports — web app on Supabase (Auth with Google, Postgres, Storage).
// Students: submit under a submission code, check status. Staff: Google sign-in, listed in public.staff.
{
const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const CFG = window.APP_CONFIG || {};
const KEY = CFG.supabasePublishableKey || CFG.supabaseAnonKey;   // publishable key (sb_publishable_...); anonKey kept for older config files
const LEVELS = [0, 25, 50, 75, 100];
const PP = ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8"], ALL = [...PP, "P9"];
const TITLE = Object.fromEntries(ALL.map(p => [p, p === "P9" ? "Language skill" : RUBRIC.parts[p]]));
const W = RUBRIC.weights, LN = l => RUBRIC.levelNames[l];
const CASES = [["chest_pain", "Chest pain"], ["dyspnea", "Dyspnea"], ["abdominal_pain", "Abdominal pain"], ["syncope", "Syncope"],
  ["altered_mental_status", "Altered mental status"], ["headache", "Headache"], ["trauma", "Trauma"], ["other", "Other chief complaint"]];
const CASE = Object.fromEntries(CASES);
const CAN = { ta: ["text", "ask"], lecturer: ["text", "ask", "grade", "release"], coordinator: ["text", "ask", "grade", "release", "settings", "export"] };
const fmt = t => new Date(t).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const total = lv => Math.round(ALL.reduce((a, p) => a + W[p] * (lv[p] ? lv[p].final : 0) / 100, 0) * 10) / 10;
const R = { ALL, TITLE, W, LN, fmt, total };
const S = { user: null, open: null, msg: "" };
const can = a => S.user && CAN[S.user.role].includes(a);
const tabs = cur => `<nav class="tabs" aria-label="Staff pages">${[["staff", "Submissions"], ["settings", can("settings") ? "Settings" : "About the graders"], ["mykeys", "My LLM keys"], ...(can("settings") ? [["training", "Training data"]] : [])]
  .map(([h, t]) => `<a href="#${h}" class="${h === cur ? "on" : ""}" ${h === cur ? 'aria-current="page"' : ""}>${t}</a>`).join("")}</nav>`;

if (!CFG.supabaseUrl || !KEY) {
  $("#app").innerHTML = `<h1>Not set up yet</h1><div class="card narrow"><p>Put your Supabase project URL and publishable key in <code>config.js</code>. See DEPLOY.md.</p></div>`;
  throw new Error("config.js is empty");
}
const sb = supabase.createClient(CFG.supabaseUrl, KEY, { auth: { flowType: "pkce", detectSessionInUrl: true, persistSession: true } });
const fail = (e) => (e && (e.message || e.error_description)) || String(e);
async function q(p) { const { data, error } = await p; if (error) throw error; return data; }
const logEv = (action, submission_id = null, detail = null) => sb.from("events").insert({ action, submission_id, detail }).then(() => {}, () => {});

function render() {
  const v = (location.hash || "#student").slice(1).split("?")[0];
  document.querySelectorAll("#nav a").forEach(a => a.classList.toggle("on", a.getAttribute("href") === "#" + (["settings", "training", "mykeys"].includes(v) ? "staff" : v)));
  $("#app").classList.remove("wide2");
  $("#app").classList.toggle("slim", !["staff", "settings", "training"].includes(v));   // one-column pages sit centred
  ({ student, status, staff, settings, training, mykeys }[v] || student)();
}
window.addEventListener("hashchange", () => { S.open = S.goto || null; S.msg = S.gotoMsg || ""; S.goto = S.gotoMsg = null; render(); });

// ============================================================ students
function student() {
  $("#app").classList.remove("slim"); $("#app").classList.add("wide2");
  $("#app").innerHTML = `<h1>Submit your case report</h1><p class="mut">326501 Emergency Medicine · English only</p>
  <div class="split2">
  <form class="card" id="up">
    <label for="sid">Your submission code</label><input id="sid" autocomplete="off" placeholder="the code the course gave you">
    <p class="mut sm">Not your name or student ID. Use the same code for every report so you can see all your results.</p>
    <label for="case">Case (chief complaint)</label><select id="case">${CASES.map(([id, n]) => `<option value="${id}">${n}</option>`).join("")}</select>
    <label for="files">Report pages, in page order</label><input id="files" type="file" multiple accept=".jpg,.jpeg,.png,.webp,.pdf">
    <p class="mut sm">JPG, PNG, WEBP or PDF · up to 10 files · 15 MB each</p>
    <p class="note">Do not write the patient's name or hospital number (HN) on the report.</p>
    <label class="check"><input type="checkbox" id="ack">I understand that a grading model may propose levels for my report, and that a lecturer decides every level.</label>
    <label class="check"><input type="checkbox" id="tcons"><span>Optional: my report, without any names, may also be used to train and test grading models for this course. <span class="mut sm">Saying no changes nothing about your grade.</span></span></label>
    <p id="uerr" class="err" role="alert"></p><button id="ub">Submit</button></form>
  <aside class="side">
    <div class="card"><h2>How it works</h2><ol class="steps">
      <li><b>Write by hand</b><span>in English. No patient name or hospital number.</span></li>
      <li><b>Photograph each page</b><span>in order, one page per photo.</span></li>
      <li><b>Upload here</b><span>with your submission code.</span></li>
      <li><b>A lecturer grades it</b><span>A grading model may propose levels; the lecturer decides every level.</span></li>
      <li><b>Check Status</b><span>with the same code once grades are released.</span></li></ol></div>
    <div class="card"><h2>Good photos</h2><ul class="sm tips"><li>Page flat, in daylight, no shadow.</li><li>Whole page in the frame, text upright.</li><li>Check it is readable before you upload.</li></ul>
      <p class="sm mut">Keep your submission code. It is the only way to see your results.</p></div>
  </aside></div>`;
  $("#up").addEventListener("submit", async e => {
    e.preventDefault(); const code = $("#sid").value.trim().toUpperCase(), fl = [...$("#files").files], cs = $("#case").value;
    const bad = !/^[A-Z0-9-]{4,20}$/.test(code) ? "Enter your submission code (4 to 20 letters, digits or -)." : !fl.length || fl.length > 10 ? "Choose 1 to 10 files." :
      fl.find(f => f.size > 15 * 1024 * 1024) ? "A file is larger than 15 MB." : fl.find(f => !/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(f.type)) ? "Only JPG, PNG, WEBP or PDF." : !$("#ack").checked ? "Please tick the confirmation." : "";
    if (bad) { $("#uerr").textContent = bad; return; }
    $("#ub").disabled = true; $("#uerr").textContent = "Uploading…";
    try {
      const id = crypto.randomUUID(), pages = [];
      for (let i = 0; i < fl.length; i++) {
        const f = fl[i], ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" }[f.type];
        const path = `${id}/page${String(i + 1).padStart(2, "0")}.${ext}`;
        const { error } = await sb.storage.from("reports").upload(path, f, { contentType: f.type, upsert: false });
        if (error) throw error;
        pages.push({ path, type: f.type }); $("#uerr").textContent = `Uploaded ${i + 1} of ${fl.length}…`;
      }
      const no = await q(sb.rpc("submit_report", { p_id: id, p_code: code, p_case: cs, p_pages: pages, p_train_consent: $("#tcons").checked }));
      $("#app").classList.remove("wide2"); $("#app").classList.add("slim");
      $("#app").innerHTML = `<h1>Report received</h1><div class="card narrow"><p>${fl.length} file(s) received · ${esc(CASE[cs])}.</p>
        <p>Report number</p><p class="code">${esc(no)}</p><p class="mut sm">Your submission code: ${esc(code)}</p>
        <div class="row"><a class="btn" href="#status">Check status</a><button class="ghost" type="button" id="again">Submit another</button></div></div>`;
      $("#again").onclick = student;
    } catch (err) { $("#uerr").textContent = "Could not submit: " + fail(err); $("#ub").disabled = false; }
  });
}
function status() {
  $("#app").innerHTML = `<h1>Status</h1><form class="card narrow" id="st"><label for="rc">Your submission code</label><div class="row"><input id="rc" autocomplete="off" style="flex:1"><button>Show</button></div></form><div id="res" class="mid"></div>`;
  $("#st").addEventListener("submit", async e => {
    e.preventDefault(); const code = $("#rc").value.trim().toUpperCase(); $("#res").innerHTML = `<p class="mut">Loading…</p>`;
    try {
      const rows = await q(sb.rpc("status_by_code", { p_code: code }));
      if (!rows.length) { $("#res").innerHTML = `<p class="err">No submissions for this code.</p>`; return; }
      const reps = rows.map(r => ({ case: CASE[r.case_type] || r.case_type, reportNo: r.report_no, created: r.created_at, graded: r.graded,
        gradedWith: r.graded ? `${r.decided_by || "lecturer"}${r.grader_name ? ", with a proposal from " + r.grader_name : ", no model"}` : "–",
        aiNote: r.grader_name ? `A grading model (${r.grader_name}) proposed levels. ` : "",
        levels: r.levels ? Object.fromEntries(Object.entries(r.levels).map(([p, v]) => [p, { final: v.level, comment: v.comment }])) : null }));
      $("#res").innerHTML = `<div class="card"><h2>Code ${esc(code)} · ${reps.length} report${reps.length > 1 ? "s" : ""}</h2>
        <table class="stack"><thead><tr><th>Case</th><th>Submitted</th><th>Graded by / with</th><th>Score</th></tr></thead><tbody>${reps.map(r => `<tr>
        <td>${esc(r.case)}<div class="mut sm">${esc(r.reportNo)}</div></td><td class="nw">${fmt(r.created)}</td><td>${esc(r.gradedWith)}</td>
        <td class="nw">${r.graded ? `<b>${total(r.levels)}</b> / 100` : "not graded yet"}</td></tr>`).join("")}</tbody></table>
        ${reps.filter(r => r.graded).map(r => `<details><summary>${esc(r.case)} · ${esc(r.reportNo)}: levels and comments</summary><table><tbody>${ALL.map(p => `<tr><td>${p} ${esc(TITLE[p])}</td><td class="nw">${r.levels[p].final} · ${esc(LN(r.levels[p].final))}</td><td>${esc(r.levels[p].comment)}</td></tr>`).join("")}</tbody></table></details>`).join("")}
        <div class="row" style="margin-top:12px"><button type="button" id="rpdf" ${reps.some(r => r.graded) ? "" : "disabled"}>Download results (PDF)</button><span id="rpm" class="mut sm"></span></div>
        <p class="note sm">A model may propose levels; every level is decided by a lecturer. To appeal, contact the course coordinator with the report number.</p></div>`;
      $("#rpdf").onclick = async () => { $("#rpm").textContent = "Making the PDF…"; try { await GradePDF.save(code, reps.filter(r => r.graded), R); $("#rpm").textContent = ""; } catch (err) { $("#rpm").textContent = fail(err); } };
    } catch (err) { $("#res").innerHTML = `<p class="err">${esc(fail(err))}</p>`; }
  });
}

// ============================================================ staff sign-in
async function whoami() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  const email = session.user.email;
  const rows = await q(sb.from("staff").select("email,name,role").ilike("email", email));
  return rows.length ? { email, name: rows[0].name, role: rows[0].role } : { email, role: null };
}
function signin(note = "") {
  $("#app").classList.add("slim");
  $("#app").innerHTML = `<h1>Staff sign-in</h1><div class="card narrow">
    <p>Sign in with your Google account. What you can do comes from the course's staff list.</p>
    ${note ? `<p class="err">${esc(note)}</p>` : ""}
    <p><button id="go" class="google"><svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.3-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.3-.4-3.5z"/></svg>Sign in with Google</button></p></div>`;
  $("#go").onclick = () => sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname + "#staff" } });
}
async function needStaff() {
  try { S.user = await whoami(); } catch (e) { S.user = null; }
  if (!S.user) { signin(); return false; }
  if (!S.user.role) { const em = S.user.email; await sb.auth.signOut(); S.user = null; signin(`${em} is not on the staff list. Ask the course coordinator to add you.`); return false; }
  return true;
}

// ============================================================ grader registry
async function graderSetup() {
  const [gs, st] = await Promise.all([q(sb.from("graders").select("*").order("key")), q(sb.from("settings").select("*"))]);
  const set = Object.fromEntries(st.map(r => [r.key, r.value]));
  return { graders: gs, active: set.active_grader || "off" };
}
async function runGrader(g, s) {
  if (!g.url) throw new Error(`${g.name} has no service address. Set it in the grader settings.`);
  let res;
  try {
    res = await fetch(g.url.replace(/\/$/, "") + "/v1/grade", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ report_id: s.report_no, case_type: s.case_type, parts: s.parts || {} }) });
  } catch (e) { throw new Error(`Cannot reach ${g.name} at ${g.url}. The service may be asleep or down, or it does not allow this site (CORS). Try again in a minute.`); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${g.name} answered ${res.status}: ${body.detail || ""}`);
  return body;
}

// ============================================================ staff list
async function staff() {
  if (!(await needStaff())) return;
  if (S.open) return detail(S.open);
  $("#app").innerHTML = `<p class="mut">Loading…</p>`;
  try {
    const [subs, decs, gset] = await Promise.all([q(sb.from("submissions").select("id,report_no,code,case_type,created_at,status,released,purpose").order("created_at", { ascending: false })),
      q(sb.from("decisions").select("ai_level,final_level").not("ai_level", "is", null)), graderSetup()]);
    const ch = decs.filter(d => d.ai_level !== d.final_level).length, ag = gset.graders.find(g => g.key === gset.active);
    $("#app").innerHTML = `${tabs("staff")}<div class="row between"><div><h1>Submissions</h1><p class="mut">${esc(S.user.name)} · ${esc(S.user.role)} · <button class="link" id="out">sign out</button></p></div>
      <div class="mut sm right">Grader: <b>${esc(gset.active === "off" ? "off" : ag ? ag.name : gset.active)}</b></div></div>
      <div class="stats"><div class="card"><div class="stat">${subs.filter(s => s.purpose !== "training").length}</div><div class="mut sm">student reports${subs.some(s => s.purpose === "training") ? ` · ${subs.filter(s => s.purpose === "training").length} training` : ""}</div></div>
      <div class="card"><div class="stat">${subs.filter(s => s.status === "graded").length}</div><div class="mut sm">graded</div></div>
      <div class="card"><div class="stat">${decs.length ? Math.round(ch / decs.length * 100) + "%" : "–"}</div><div class="mut sm">AI levels changed by lecturers${decs.length ? ` (${ch} of ${decs.length})` : ""}</div></div></div>
      <div class="card"><table class="stack"><thead><tr><th>Report</th><th>Code</th><th>Case</th><th>Submitted</th><th>Status</th><th></th></tr></thead><tbody>${subs.map(s => `<tr><td><b>${esc(s.report_no)}</b></td><td>${s.purpose === "training" ? `<span class="pill">training</span>` : esc(s.code)}</td><td>${esc(CASE[s.case_type] || s.case_type)}</td><td class="nw">${fmt(s.created_at)}</td>
        <td><span class="pill ${esc(s.status)}">${esc(s.status)}</span>${s.released ? " <span class='pill'>released</span>" : ""}</td><td><button class="ghost" data-open="${esc(s.id)}">Open</button></td></tr>`).join("") || `<tr><td colspan="6" class="mut">No submissions yet.</td></tr>`}</tbody></table>
      ${can("export") ? `<div class="row" style="margin-top:12px"><button class="ghost" id="csv">Download decisions (CSV)</button><span id="csvmsg" class="mut sm"></span></div>` : ""}</div>
      <form class="card" id="find"><label for="fid">All reports for one submission code</label><div class="row"><input id="fid" autocomplete="off" placeholder="e.g. K7Q2-M9" style="flex:1;max-width:320px"><button>Show</button></div></form><div id="fres"></div>`;
    $("#out").onclick = async () => { await sb.auth.signOut(); S.user = null; render(); };
    document.querySelectorAll("[data-open]").forEach(b => b.onclick = () => { S.open = b.dataset.open; S.msg = ""; logEv("open", S.open); render(); });
    $("#find").addEventListener("submit", e => { e.preventDefault(); codeResults($("#fid").value.trim().toUpperCase()); });
    if ($("#csv")) $("#csv").onclick = exportCsv;
  } catch (e) { $("#app").innerHTML = `<p class="err">${esc(fail(e))}</p>`; }
}
async function latestDecisions(ids) {
  if (!ids.length) return {};
  const rows = await q(sb.from("decisions").select("*").in("submission_id", ids).order("id"));
  const out = {}; for (const r of rows) (out[r.submission_id] ||= {})[r.part] = r; return out;
}
async function codeResults(code) {
  const subs = await q(sb.from("submissions").select("*").eq("code", code).order("created_at"));
  if (!subs.length) { $("#fres").innerHTML = `<p class="err">No submissions for this code.</p>`; return; }
  const dec = await latestDecisions(subs.map(s => s.id));
  const reps = subs.map(s => { const d = dec[s.id], g = s.status === "graded" && d && ALL.every(p => d[p]);
    return { case: CASE[s.case_type] || s.case_type, reportNo: s.report_no, created: s.created_at, graded: g, released: s.released,
      gradedWith: g ? `${d.P1.decided_by_name || d.P1.decided_by}${d.P1.grader_name ? ", with a proposal from " + d.P1.grader_name : ", no model"}` : "–",
      aiNote: g && d.P1.grader_name ? `A grading model (${d.P1.grader_name}) proposed levels; the lecturer changed ${ALL.filter(p => d[p].changed).length} of them. ` : "",
      levels: g ? Object.fromEntries(ALL.map(p => [p, { final: d[p].final_level, comment: d[p].comment }])) : null }; });
  $("#fres").innerHTML = `<div class="card"><h2>Code ${esc(code)}</h2><table class="stack"><thead><tr><th>Case</th><th>Submitted</th><th>Graded by / with</th><th>Score</th></tr></thead><tbody>${reps.map(r => `<tr><td>${esc(r.case)}<div class="mut sm">${esc(r.reportNo)}</div></td><td class="nw">${fmt(r.created)}</td><td>${esc(r.gradedWith)}</td><td class="nw">${r.graded ? `<b>${total(r.levels)}</b> / 100${r.released ? "" : " <span class='pill'>not released</span>"}` : "not graded yet"}</td></tr>`).join("")}</tbody></table>
    <div class="row" style="margin-top:12px"><button type="button" id="rpdf" ${reps.some(r => r.graded) ? "" : "disabled"}>Download results (PDF)</button><span id="rpm" class="mut sm"></span></div></div>`;
  $("#rpdf").onclick = async () => { $("#rpm").textContent = "Making the PDF…"; try { await GradePDF.save(code, reps.filter(r => r.graded), R); $("#rpm").textContent = ""; } catch (e) { $("#rpm").textContent = fail(e); } };
}
async function exportCsv() {
  const [subs, decs] = await Promise.all([q(sb.from("submissions").select("id,report_no,code,case_type")), q(sb.from("decisions").select("*").order("id"))]);
  const sm = Object.fromEntries(subs.map(s => [s.id, s]));
  const rows = [["report", "code", "case", "part", "ai_level", "final_level", "changed", "decided_by", "decided_at", "grader", "comment"]];
  decs.forEach(d => { const s = sm[d.submission_id] || {}; rows.push([s.report_no, s.code, s.case_type, d.part, d.ai_level ?? "", d.final_level, d.changed ? 1 : 0, d.decided_by, d.decided_at, d.grader_name || "", d.comment || ""]); });
  const txt = rows.map(r => r.map(x => /[",\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : x).join(",")).join("\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([txt], { type: "text/csv" })); a.download = "decisions.csv"; a.click();
  logEv("export");
}

// ============================================================ one report
async function detail(id) {
  $("#app").innerHTML = `<p class="mut">Loading…</p>`;
  let s, pages, prop, dec, gset, llms, mykeys;
  try {
    [s, pages, prop, dec, gset, llms, mykeys] = await Promise.all([
      q(sb.from("submissions").select("*").eq("id", id).single()),
      q(sb.from("pages").select("*").eq("submission_id", id).order("idx")),
      q(sb.from("proposals").select("*").eq("submission_id", id).order("id", { ascending: false }).limit(1)).then(r => r[0] || null),
      latestDecisions([id]).then(r => r[id] || null),
      graderSetup(),
      q(sb.from("llm_connections").select("id,name,url,model,use_read,approved,where_runs,secret_name,shared_key_last4").order("name")),
      q(sb.from("llm_keys").select("connection_id,last4"))]);
  } catch (e) { $("#app").innerHTML = `<p class="err">${esc(fail(e))}</p>`; return; }
  const urls = pages.length ? await sb.storage.from("reports").createSignedUrls(pages.map(p => p.storage_path), 3600).then(r => r.data || []) : [];
  s.parts = s.parts || Object.fromEntries(PP.map(p => [p, ""]));
  const active = gset.graders.find(g => g.key === gset.active && g.enabled);
  const propOk = prop && gset.active !== "off" ? prop : null;
  const heads = headingsFound(s.transcript || "");
  const readers = llms.filter(l => l.use_read && l.approved);
  const keyNote = l => { const k = mykeys.find(x => x.connection_id === l.id);
    return k ? `Uses your key ••••${esc(k.last4)}.` : l.shared_key_last4 ? `Uses the coordinator's shared key ••••${esc(l.shared_key_last4)}.` :
      l.secret_name ? "Uses the server key." : l.where_runs === "University server (on-premise)" ? "University server; no key set." : `No key yet: add yours in <a href="#mykeys">My LLM keys</a>.`; };
  const rows = ALL.map(p => {
    const pr = propOk && propOk.result.parts[p], ai = pr ? pr.level : null, cur = dec && dec[p];
    let cell = `<span class="mut">${p === "P9" ? "Lecturer only" : propOk ? "—" : "No proposal yet"}</span>`;
    if (pr) cell = ai == null ? `<span class="mut">${esc(pr.basis)}</span>` :
      `<b>${ai} · ${esc(LN(ai))}</b>${pr.confidence != null ? ` <span class="mut sm">confidence ${Math.round(pr.confidence * 100)}%</span>` : ""}<span class="mut sm">${esc(pr.basis)}</span>${(pr.findings || []).length ? `<ul class="finds">${pr.findings.slice(0, 4).map(f => `<li>${esc(f.severity)}: ${esc(f.message)}</li>`).join("")}</ul>` : ""}
       ${pr.nodes ? `<details><summary class="sm">What the grader looked for (${Object.keys(pr.nodes).length})</summary><ul class="finds">${Object.entries(pr.nodes).map(([k, n]) => `<li>${n.status === "found" ? "✓" : "✗"} ${esc(k)} ${esc(n.concept)}</li>`).join("")}</ul></details>` : ""}`;
    const dis = can("grade") ? "" : "disabled";
    return `<tr><td>${p} ${esc(TITLE[p])}<div class="mut sm">weight ${W[p]}</div></td><td class="ai">${cell}</td>
      <td class="lvl"><select id="l_${p}" ${dis} data-ai="${ai ?? ""}" aria-label="Level for ${p}"><option value="" ${cur ? "" : "selected"} disabled>choose</option>${LEVELS.map(l => `<option value="${l}" ${cur && cur.final_level === l ? "selected" : ""}>${l} · ${esc(LN(l))}</option>`).join("")}</select>
      <input id="c_${p}" ${dis} placeholder="comment for the student" value="${esc(cur ? cur.comment : "")}" aria-label="Comment for ${p}"></td></tr>`;
  }).join("");
  const pagesHtml = pages.map((p, i) => { const u = (urls[i] || {}).signedUrl; return !u ? `<div class="file">Page ${i + 1}: cannot load</div>` :
    p.content_type === "application/pdf" ? `<div class="file">PDF page file ${i + 1} · <a href="${esc(u)}" target="_blank" rel="noopener">open</a></div>` : `<img src="${esc(u)}" alt="Page ${i + 1}">`; }).join("");
  const partBoxes = PP.map(p => `<details ${s.parts[p] ? "" : "open"}><summary>${p} ${esc(TITLE[p])} <span class="mut sm">${s.parts[p] ? s.parts[p].split(/\s+/).length + " words" : "empty"}</span></summary><textarea class="part" id="p_${p}" rows="5">${esc(s.parts[p])}</textarea></details>`).join("");
  const askHtml = gset.active === "off" ? `<p class="err">The grader is switched off. Grade every criterion yourself.</p>` :
    !active ? `<p class="err">The selected grader is not available. Ask the coordinator.</p>` :
    `<div class="row"><button id="ask" ${s.transcript && can("ask") ? "" : "disabled"}>Ask the grader for a proposal</button></div>
     <p class="mut sm">Grader now: ${esc(active.name)} (${esc(active.kind.replace("_", "-"))})${prop && prop.grader_key !== active.key ? ` · the last proposal came from ${esc(prop.grader_name)}; ask again for a new one` : prop ? ` · last proposal ${fmt(prop.created_at)}` : ""}</p>`;
  $("#app").innerHTML = `<p><button class="ghost" id="back">← All submissions</button></p>
    <h1>Report ${esc(s.report_no)}</h1>${s.purpose === "training" ? `<p class="note">Training report: a past report graded on paper${s.source_note ? " (" + esc(s.source_note) + ")" : ""}. Type or read the text, check the parts, then enter the levels the lecturer gave. Students never see it. <a href="#training">Training data →</a></p>` : ""}<p class="mut">${s.purpose === "training" ? "Training" : "Code " + esc(s.code)} · ${esc(CASE[s.case_type] || s.case_type)} · ${fmt(s.created_at)} · <span class="pill ${esc(s.status)}">${esc(s.status)}</span>${s.released ? " <span class='pill'>released</span>" : ""}</p>
    ${S.msg ? `<p class="flash" role="status">${esc(S.msg)}</p>` : ""}
    <div class="two"><div class="thumbs">${pagesHtml}</div><div>
      <div class="card" style="margin-top:0"><label for="tx">1 · Report text <span class="mut">(${esc(s.transcript_source || "not entered")})</span></label>
        <textarea id="tx" ${can("text") ? "" : "disabled"}>${esc(s.transcript || "")}</textarea>
        <div class="row" style="margin-top:10px"><button id="save" ${can("text") ? "" : "disabled"}>Save text</button></div>
        <div class="readbox"><label for="rdr" class="sm">Read the handwriting with</label>
          ${readers.length ? `<div class="row"><select id="rdr" style="flex:1">${readers.map(l => `<option value="${esc(l.id)}">${esc(l.name)}${l.url ? "" : " (not ready)"}</option>`).join("")}</select>
          <button class="ghost" id="read" ${can("text") ? "" : "disabled"}>Read handwriting</button></div><p class="mut sm" id="knote">${keyNote(readers[0])}</p>` : `<p class="mut sm">No approved LLM for reading yet: type or paste the text, or ask the coordinator to add one.</p>`}
          <p id="rmsg" class="mut sm" role="status"></p></div></div>
      <div class="card"><h2>2 · Check the parts</h2><p class="mut sm">These boxes are filled from the text in step 1: when the text is saved, it is cut at the report's own headings (“Primary assessment”, “Present illness”, “Investigation”, …). The grader reads each part on its own. Move text if it landed in the wrong part.</p>
        ${s.transcript ? `<p class="${heads.length < 4 ? "err" : "mut"} sm">Headings found: ${heads.length} of 8${heads.length < 4 ? ". Most text may be in P1: move it to the right part, or add headings to the text." : "."}</p>` : ""}
        ${partBoxes}<div class="row" style="margin-top:8px"><button class="ghost" id="saveparts" ${can("text") ? "" : "disabled"}>Save parts</button></div></div>
      <div class="card"><h2>3 · Grader proposal</h2>${askHtml}</div></div></div>
    <form class="card" id="gf"><h2>4 · Your levels</h2><p class="note">The AI level is a proposal. Choose every level yourself; there is no approve-all.${can("grade") ? "" : " Your role cannot save levels."}</p>
      <table class="stack"><thead><tr><th style="width:30%">Criterion</th><th style="width:36%">Grader proposal</th><th>Your level</th></tr></thead><tbody>${rows}</tbody></table>
      <p id="gerr" class="err" role="alert"></p><div class="row">${can("grade") ? `<button>Save my grades</button>` : ""}
      ${s.status === "graded" && can("release") && s.purpose !== "training" ? `<button type="button" class="ghost" id="rel">${s.released ? "Hide from student" : "Release grade to student"}</button>` : ""}
      ${dec && ALL.every(p => dec[p]) ? `<button type="button" class="ghost" id="pdf">Download grade report (PDF)</button><span class="total">Total ${total(Object.fromEntries(ALL.map(p => [p, { final: dec[p].final_level }])))} / 100</span>` : ""}<span id="pm" class="mut sm"></span></div></form>`;
  const reload = (m) => { S.msg = m; detail(id); };
  const err = (e, where) => { (where ? $(where) : $("#gerr")).textContent = fail(e); };
  $("#back").onclick = () => { S.open = null; S.msg = ""; render(); };
  const readParts = () => Object.fromEntries(PP.map(p => [p, $("#p_" + p).value]));
  $("#save").onclick = async () => { const t = $("#tx").value; try { await q(sb.from("submissions").update({ transcript: t, parts: splitReport(t), transcript_source: "typed by " + S.user.name, status: s.status === "submitted" ? "read" : s.status }).eq("id", id)); logEv("text", id); reload("Text saved and cut into parts. Check step 2."); } catch (e) { err(e); } };
  $("#saveparts").onclick = async () => { try { await q(sb.from("submissions").update({ parts: readParts() }).eq("id", id)); logEv("parts", id); reload("Parts saved."); } catch (e) { err(e); } };
  if ($("#rdr")) $("#rdr").onchange = () => { $("#knote").innerHTML = keyNote(readers.find(l => l.id === $("#rdr").value)); };
  if ($("#read")) $("#read").onclick = async () => {
    $("#rmsg").textContent = "Reading the pages… this can take a minute."; $("#read").disabled = true;
    try { const { data, error } = await sb.functions.invoke("read-handwriting", { body: { submission_id: id, connection_id: $("#rdr").value } });
      if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch (_) {} throw new Error(m); }
      reload(`Text read by ${data.reader} and cut into parts. Check it against the pages before grading.`);
    } catch (e) { $("#rmsg").textContent = "Could not read: " + fail(e); $("#read").disabled = false; } };
  if ($("#ask")) $("#ask").onclick = async () => {
    $("#ask").disabled = true;
    try { const parts = readParts(); await q(sb.from("submissions").update({ parts }).eq("id", id)); s.parts = parts;
      const res = await runGrader(active, s);
      await q(sb.from("proposals").insert({ submission_id: id, grader_key: active.key, grader_name: res.grader.name + " " + res.grader.version, grader_version: res.grader.version, grader_kind: res.grader.kind, result: res }));
      if (s.status !== "graded") await q(sb.from("submissions").update({ status: "proposed" }).eq("id", id));
      reload("Proposal ready. Decide each criterion." + (res.warnings && res.warnings.length ? " " + res.warnings[0] : ""));
    } catch (e) { S.msg = ""; $("#ask").disabled = false; $("#app").querySelector("#gerr").textContent = "Grader: " + fail(e); } };
  document.querySelectorAll(".lvl select").forEach(el => { const m = () => el.classList.toggle("changed", el.dataset.ai !== "" && el.value !== "" && el.value !== el.dataset.ai); el.onchange = m; m(); });
  $("#gf").addEventListener("submit", async e => {
    e.preventDefault(); if (!can("grade")) return; const miss = ALL.filter(p => !$("#l_" + p).value);
    if (miss.length) { $("#gerr").textContent = "Choose a level for " + miss.join(", ") + "."; return; }
    const usedProp = propOk && active && propOk.grader_key === active.key ? propOk : null;
    const rowsIns = ALL.map(p => { const pr = usedProp && usedProp.result.parts[p], ai = pr ? pr.level : null, fin = +$("#l_" + p).value;
      return { submission_id: id, proposal_id: usedProp ? usedProp.id : null, part: p, ai_level: ai, final_level: fin, changed: ai != null && ai !== fin,
        comment: $("#c_" + p).value.trim() || null, grader_name: usedProp ? usedProp.grader_name : null, decided_by_name: S.user.name }; });
    try { await q(sb.from("decisions").insert(rowsIns)); await q(sb.from("submissions").update({ status: "graded" }).eq("id", id));
      logEv("decided", id, { changed: rowsIns.filter(r => r.changed).length }); reload(`Grades saved. ${rowsIns.filter(r => r.changed).length} AI levels changed.`); } catch (e2) { err(e2); }
  });
  if ($("#rel")) $("#rel").onclick = async () => { try { await q(sb.rpc("set_released", { p_id: id, p_released: !s.released })); reload(s.released ? "Hidden from the student." : "Released: the student can now see the grade."); } catch (e) { err(e); } };
  if ($("#pdf")) $("#pdf").onclick = async () => { $("#pm").textContent = "Making the PDF…";
    try { await GradePDF.save(s.code, [{ case: CASE[s.case_type] || s.case_type, reportNo: s.report_no, created: s.created_at,
      gradedWith: `${dec.P1.decided_by_name || dec.P1.decided_by}${dec.P1.grader_name ? ", with a proposal from " + dec.P1.grader_name : ", no model"}`,
      aiNote: dec.P1.grader_name ? `A grading model (${dec.P1.grader_name}) proposed levels; the lecturer changed ${ALL.filter(p => dec[p].changed).length} of them. ` : "",
      levels: Object.fromEntries(ALL.map(p => [p, { final: dec[p].final_level, comment: dec[p].comment }])) }], R); $("#pm").textContent = ""; } catch (e) { $("#pm").textContent = fail(e); } };
}

// ============================================================ training data (coordinator; linked from Staff)
const csvCell = x => /[",\n\r]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : String(x);
const csvText = rows => rows.map(r => r.map(csvCell).join(",")).join("\n") + "\n";
async function sha12(txt) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("").slice(0, 12); }
function saveFile(name, txt, type) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([txt], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
async function training() {
  if (!(await needStaff())) return;
  if (!can("settings")) { $("#app").innerHTML = `${tabs("training")}<p class="err">Only the course coordinator manages training data.</p>`; return; }
  $("#app").innerHTML = `<p class="mut">Loading…</p>`;
  const [subs, st] = await Promise.all([q(sb.from("submissions").select("id,report_no,case_type,created_at,status,purpose,train_consent,split,source_note,parts").order("created_at")), q(sb.from("settings").select("*"))]);
  const lockedAt = (st.find(r => r.key === "split_locked_at") || {}).value || "";
  const pool = subs.filter(s => s.train_consent), sel = S.tcase || "chest_pain";
  const ready = pool.filter(s => s.case_type === sel && s.status === "graded" && s.split);
  const n = k => ready.filter(s => s.split === k).length;
  $("#app").innerHTML = `${tabs("training")}<h1>Training data for ML graders</h1><p id="tmsg" class="flash" role="status">${esc(S.msg || "")}</p>
  <div class="card"><h2>What goes into training</h2><ul class="sm"><li>Reports whose text has been checked and cut into parts, and that a lecturer has graded. One CSV row per part P1–P8: <code>report_id, case_type, part, text, level</code>, the format <b>cp-grader-ml</b> trains on.</li>
    <li>Only reports with consent for training: past reports you add here (you confirm consent or ethics approval), and student submissions where the student ticked the optional box.</li>
    <li>The test set is chosen and <b>locked before any training</b>. After the lock no report changes side and no report joins the test set. Never tune a model on the test set.</li></ul></div>
  <form class="card" id="tadd"><h2>Add a past graded report</h2><p class="mut sm">For reports already graded on paper. Upload the pages, then open the report to enter its text and the lecturer's levels.</p>
    <div class="grid2"><div><label for="tcase">Case</label><select id="tcase">${CASES.map(([id, nm]) => `<option value="${id}">${nm}</option>`).join("")}</select></div>
    <div><label for="tnote">Source note</label><input id="tnote" placeholder="e.g. 2025 batch, graded by Dr A"></div></div>
    <label for="tfiles">Report pages, in page order</label><input id="tfiles" type="file" multiple accept=".jpg,.jpeg,.png,.webp,.pdf">
    <label class="check"><input type="checkbox" id="tok">The student consented, or the ethics approval covers using this report for training. Names and HN are not on it.</label>
    <p id="terr" class="err" role="alert"></p><button id="tbtn">Add training report</button></form>
  <div class="card"><h2>Reports available for training <span class="mut sm">${pool.length}</span></h2>
    <p class="mut sm">Train/test split ${lockedAt ? `<b>locked ${esc(fmt(lockedAt))}</b>` : "<b>not locked yet</b>"}.</p>
    <table class="stack"><thead><tr><th>Report</th><th>Source</th><th>Case</th><th>Graded</th><th>Set</th></tr></thead><tbody>
    ${pool.map(s => `<tr><td><b>${esc(s.report_no)}</b> <button class="link" data-open="${esc(s.id)}">open</button></td><td>${s.purpose === "training" ? "past report" + (s.source_note ? `<div class="mut sm">${esc(s.source_note)}</div>` : "") : "student, consented"}</td><td>${esc(CASE[s.case_type] || s.case_type)}</td><td>${s.status === "graded" ? "yes" : `<span class="mut">${esc(s.status)}</span>`}</td>
      <td><select data-split="${esc(s.id)}" ${lockedAt && s.split ? "disabled" : ""}><option value="" ${s.split ? "" : "selected"}>not assigned</option><option value="train" ${s.split === "train" ? "selected" : ""}>train</option><option value="test" ${s.split === "test" ? "selected" : ""} ${lockedAt && !s.split ? "disabled" : ""}>test</option></select></td></tr>`).join("") || `<tr><td colspan="5" class="mut">No reports with consent yet.</td></tr>`}
    </tbody></table>
    <div class="row" style="margin-top:12px">${lockedAt ? `<button class="ghost" id="tassign">Put unassigned reports in train</button>` : `<button class="ghost" id="tassign">Assign unassigned at random (80% train, 20% test)</button><button id="tlock">Lock the split</button>`}</div>
    ${lockedAt ? "" : `<p class="mut sm">Lock once the test set is chosen and before the first training. It cannot be undone.</p>`}</div>
  <div class="card"><h2>Export for cp-grader-ml</h2>
    <div class="row"><label for="tsel" class="sm">Case</label><select id="tsel">${CASES.map(([id, nm]) => `<option value="${id}" ${id === sel ? "selected" : ""}>${nm}</option>`).join("")}</select></div>
    <p class="sm">Ready (consent, graded, in a set): <b>${n("train")}</b> train · <b>${n("test")}</b> test reports, ${(n("train") + n("test")) * 8} rows.</p>
    ${lockedAt ? "" : `<p class="err sm">Lock the split before exporting for training.</p>`}
    <div class="row"><button id="texp" ${lockedAt && n("train") ? "" : "disabled"}>Download train.csv, test.csv and manifest</button></div>
    <p class="mut sm">Then in cp-grader-ml: <code>python -m mlgrader.train train.csv models/cp_ml.joblib</code> and <code>python -m mlgrader.evaluate models/cp_ml.joblib test.csv</code>. The manifest records the dataset id, kept in the event log.</p></div>`;
  const say = (m, bad) => { const el = $("#tmsg"); el.className = bad ? "err" : "flash"; el.textContent = m; };
  const again = m => { S.msg = m; training(); };
  document.querySelectorAll("[data-open]").forEach(b => b.onclick = () => { S.goto = b.dataset.open; location.hash = "#staff"; });
  $("#tsel").onchange = e => { S.tcase = e.target.value; S.msg = ""; training(); };
  document.querySelectorAll("[data-split]").forEach(el => el.onchange = async () => {
    try { await q(sb.rpc("set_training", { p_id: el.dataset.split, p_consent: true, p_split: el.value || null })); say("Saved."); } catch (e) { say(fail(e), true); training(); } });
  $("#tassign").onclick = async () => {
    const un = pool.filter(s => !s.split);
    try { for (const s of un) await q(sb.rpc("set_training", { p_id: s.id, p_consent: true, p_split: lockedAt || Math.random() >= 0.2 ? "train" : "test" }));
      again(`Assigned ${un.length} report(s).`); } catch (e) { say(fail(e), true); } };
  if ($("#tlock")) $("#tlock").onclick = async () => {
    if (!confirm("Lock the train/test split? It cannot be undone.")) return;
    try { await q(sb.rpc("lock_split")); again("Split locked. The test set is frozen."); } catch (e) { say(fail(e), true); } };
  $("#tadd").addEventListener("submit", async e => {
    e.preventDefault(); const fl = [...$("#tfiles").files], cs = $("#tcase").value;
    const bad = !fl.length || fl.length > 10 ? "Choose 1 to 10 files." : fl.find(f => f.size > 15 * 1024 * 1024) ? "A file is larger than 15 MB." :
      fl.find(f => !/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(f.type)) ? "Only JPG, PNG, WEBP or PDF." : !$("#tok").checked ? "Confirm consent or ethics approval first." : "";
    if (bad) { $("#terr").textContent = bad; return; }
    $("#tbtn").disabled = true; $("#terr").textContent = "Uploading…";
    try { const id = crypto.randomUUID(), pages = [];
      for (let i = 0; i < fl.length; i++) { const f = fl[i], ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" }[f.type];
        const path = `${id}/page${String(i + 1).padStart(2, "0")}.${ext}`; const { error } = await sb.storage.from("reports").upload(path, f, { contentType: f.type, upsert: false }); if (error) throw error;
        pages.push({ path, type: f.type }); }
      const no = await q(sb.rpc("add_training_report", { p_id: id, p_case: cs, p_pages: pages, p_note: $("#tnote").value, p_consent: true }));
      S.goto = id; S.gotoMsg = `Training report ${no} added. Enter its text, check the parts, then enter the lecturer's levels.`; location.hash = "#staff";
    } catch (err) { $("#terr").textContent = "Could not add: " + fail(err); $("#tbtn").disabled = false; } });
  $("#texp").onclick = async () => {
    try {
      const dec = await latestDecisions(ready.map(s => s.id)), head = ["report_id", "case_type", "part", "text", "level"], out = { train: [head], test: [head] }; let skipped = 0;
      for (const s of ready) { const d = dec[s.id]; if (!d || !PP.every(p => d[p])) { skipped++; continue; }
        PP.forEach(p => out[s.split].push([s.report_no, s.case_type, p, (s.parts || {})[p] || "", d[p].final_level])); }
      const tr = csvText(out.train), te = csvText(out.test), id = await sha12(tr + te);
      const manifest = { dataset_id: id, case_type: sel, created_at: new Date().toISOString(), exported_by: S.user.email, split_locked_at: lockedAt,
        train: { reports: (out.train.length - 1) / 8, rows: out.train.length - 1, sha12: await sha12(tr) },
        test: { reports: (out.test.length - 1) / 8, rows: out.test.length - 1, sha12: await sha12(te) }, skipped_incomplete: skipped,
        columns: head, note: "Lecturer final levels; text as checked in step 2. Keep these files private; never commit them." };
      saveFile(`train_${sel}_${id}.csv`, tr, "text/csv"); saveFile(`test_${sel}_${id}.csv`, te, "text/csv"); saveFile(`manifest_${sel}_${id}.json`, JSON.stringify(manifest, null, 2), "application/json");
      logEv("dataset_export", null, manifest); say(`Exported dataset ${id}: ${manifest.train.reports} train and ${manifest.test.reports} test reports.${skipped ? ` ${skipped} skipped (levels missing).` : ""}`);
    } catch (e) { say(fail(e), true); } };
}

// ============================================================ my LLM keys (every staff member)
async function mykeys() {
  if (!(await needStaff())) return;
  $("#app").innerHTML = `<p class="mut">Loading…</p>`;
  const [llms, mine] = await Promise.all([q(sb.from("llm_connections").select("id,name,where_runs,model,url,use_read,approved,shared_key_last4").order("name")), q(sb.from("llm_keys").select("connection_id,last4,updated_at"))]);
  const ok = llms.filter(l => l.approved && l.use_read);
  $("#app").innerHTML = `${tabs("mykeys")}<h1>My LLM keys</h1><p id="kmsg" class="flash" role="status">${esc(S.msg || "")}</p>
  <div class="card"><p class="sm">Use your own API key with an LLM the course coordinator has approved. When you press <b>Read handwriting</b>, the app uses your key first, then the shared key if the coordinator set one.</p>
    <ul class="sm"><li>Your key is kept encrypted in Supabase Vault. After saving, only its last 4 characters are shown; nobody, including you and the coordinator, can read it back in the app.</li>
    <li>Calls made with your key are charged to your account with that provider.</li>
    <li>Report pages are sent to the provider of the LLM you use. Use only LLMs approved for these reports.</li></ul></div>
  ${ok.map(l => { const k = mine.find(x => x.connection_id === l.id); return `<div class="card"><h2>${esc(l.name)} <span class="mut sm">${esc(l.where_runs)} · ${esc(l.model || "model not set")}</span></h2>
    <p class="sm">${k ? `Your key: <b>••••${esc(k.last4)}</b> <span class="mut">saved ${esc(fmt(k.updated_at))}</span>` : l.shared_key_last4 ? `No key of yours; the shared key ••••${esc(l.shared_key_last4)} is used.` : "No key yet."}</p>
    <div class="row"><input type="password" id="mk_${esc(l.id)}" autocomplete="off" placeholder="${k ? "paste a new key to replace it" : "paste your API key"}" style="flex:1"><button type="button" data-mk="${esc(l.id)}">Save my key</button>${k ? `<button type="button" class="link" data-mkrm="${esc(l.id)}">remove my key</button>` : ""}</div></div>`; }).join("") ||
    `<div class="card"><p class="mut">No LLM has been approved yet. The coordinator adds and approves LLMs in the settings.</p></div>`}`;
  const say = (m, bad) => { const el = $("#kmsg"); el.className = bad ? "err" : "flash"; el.textContent = m; };
  const go = async (id, key, msg) => { try { await q(sb.rpc("save_llm_key", { p_connection: id, p_key: key, p_shared: false })); S.msg = msg; mykeys(); } catch (e) { say(fail(e), true); } };
  document.querySelectorAll("[data-mk]").forEach(b => b.onclick = () => { const v = $(`#mk_${b.dataset.mk}`).value; if (!v.trim()) { say("Paste the key first.", true); return; } go(b.dataset.mk, v, "Key saved."); });
  document.querySelectorAll("[data-mkrm]").forEach(b => b.onclick = () => go(b.dataset.mkrm, "", "Your key was removed."));
  S.msg = "";
}

// ============================================================ settings (linked from Staff; not in the top bar)
async function settings() {
  if (!(await needStaff())) return;
  $("#app").innerHTML = `<p class="mut">Loading…</p>`;
  const co = can("settings");
  const [gset, llms, staffRows] = await Promise.all([graderSetup(), q(sb.from("llm_connections").select("*").order("name")), co ? q(sb.from("staff").select("*").order("role")) : Promise.resolve([])]);
  const dis = co ? "" : "disabled";
  $("#app").innerHTML = `${tabs("settings")}<h1>${co ? "Grader, LLM and staff settings" : "About the graders"}</h1><p id="smsg" class="flash" role="status"></p>
  <div class="card"><h2>Grader used for proposals</h2>
    ${gset.graders.map(g => `<label class="check"><input type="radio" name="act" value="${esc(g.key)}" ${gset.active === g.key ? "checked" : ""} ${g.enabled ? "" : "disabled"} ${dis}><span><b>${esc(g.name)}</b> <span class="pill">${esc(g.kind.replace("_", "-"))}</span>${g.enabled ? "" : " <span class='pill'>disabled</span>"}<br><span class="mut sm">${esc(g.note || (g.url ? "Service at " + g.url : ""))}</span></span></label>`).join("")}
    <label class="check"><input type="radio" name="act" value="off" ${gset.active === "off" ? "checked" : ""} ${dis}><span><b>Off</b><br><span class="mut sm">No proposals; lecturers grade everything (stop button).</span></span></label>
    ${co ? `<details><summary>Add a grader service (rule-based, ML or LLM-assisted)</summary><p class="mut sm">It must follow contracts/grader-api.md and allow this site in CORS.</p>
      <div class="grid2"><div><label for="gk">Key</label><input id="gk" placeholder="rule_based"></div><div><label for="gn">Name</label><input id="gn" placeholder="CP rule-based grader"></div>
      <div><label for="gkind">Kind</label><select id="gkind"><option value="rule_based">Rule-based</option><option value="ml">ML</option><option value="llm_assisted">LLM-assisted</option></select></div>
      <div><label for="gu">Service URL</label><input id="gu" placeholder="https://grader.example.ac.th"></div></div>
      <div class="row"><button type="button" class="ghost" id="gtest">Test</button><button type="button" id="gadd">Add grader</button></div></details>
      ${gset.graders.map(g => `<div class="row sm"><span>${esc(g.name || "(no name)")} <code class="sm">${esc(g.key || "(empty key)")}</code></span><button type="button" class="link" data-gtoggle="${esc(g.key)}">${g.enabled ? "disable" : "enable"}</button><button type="button" class="link" data-gdel="${esc(g.key)}">remove</button></div>`).join("")}` : ""}
    <details><summary>How graders connect</summary><ul class="sm"><li>Each grader is a separate project and service. The app sends only the text of parts P1–P8 and the case type; never page images, submission codes or names.</li><li>The rule-based grader (cp-grader-rule-based) and the ML grader (cp-grader-ml) both answer <code>GET /v1/info</code> and <code>POST /v1/grade</code> (contracts/grader-api.md). Add each by its address above.</li><li>Language skill (P9) is graded by lecturers only. Every proposal keeps the grader's name and version.</li></ul></details></div>
  <div class="card"><h2>LLM connections</h2><p class="mut sm">LLMs for reading handwriting. The Supabase server function makes the call, so API keys stay in Supabase secrets; here you enter only the secret's name. Use an outside service only once PDPA and ethics have approved it.</p>
    ${llms.map(l => llmForm(l, dis)).join("")}${co ? `<button type="button" class="ghost" id="addllm">Add an LLM</button>` : ""}</div>
  ${co ? `<div class="card"><h2>Staff</h2><p class="mut sm">Google accounts that may sign in, and what each can do.</p>
    <table><thead><tr><th>Email</th><th>Name</th><th>Role</th><th></th></tr></thead><tbody>${staffRows.map(r => `<tr><td>${esc(r.email)}</td><td>${esc(r.name)}</td><td>${esc(r.role)}</td><td>${r.email.toLowerCase() === S.user.email.toLowerCase() ? "" : `<button type="button" class="link" data-sdel="${esc(r.email)}">remove</button>`}</td></tr>`).join("")}</tbody></table>
    <div class="grid3"><div><label for="se">Google email</label><input id="se" type="email"></div><div><label for="sn">Name</label><input id="sn"></div>
    <div><label for="sr">Role</label><select id="sr"><option value="ta">Teaching assistant</option><option value="lecturer">Lecturer</option><option value="coordinator">Course coordinator</option></select></div></div>
    <button type="button" id="sadd">Add staff</button></div>` : ""}`;
  const say = m => $("#smsg").textContent = m;
  const run = async (fn, okMsg) => { try { await fn(); if (okMsg) { S.msg = ""; await settings(); say(okMsg); } } catch (e) { say(""); $("#smsg").className = "err"; $("#smsg").textContent = fail(e); } };
  if (!co) return;
  document.querySelectorAll("input[name=act]").forEach(r => r.onchange = () => run(() => q(sb.from("settings").upsert({ key: "active_grader", value: r.value })).then(() => logEv("grader_set", null, { grader: r.value })), "Grader changed. New proposals use it; each proposal keeps the name of the grader that made it."));
  $("#gtest").onclick = async () => { try { const r = await fetch($("#gu").value.replace(/\/$/, "") + "/v1/info"); const i = await r.json(); say(`OK: ${i.name} ${i.version} (${i.kind}), cases ${i.case_types.join(", ")}`); } catch (e) { $("#smsg").textContent = "Cannot reach it from this browser: " + fail(e); } };
  $("#gadd").onclick = () => { if (!$("#gk").value.trim() || !$("#gn").value.trim() || !$("#gu").value.trim()) { $("#smsg").className = "err"; $("#smsg").textContent = "Fill in key, name and service URL first."; return; } run(() => q(sb.from("graders").insert({ key: $("#gk").value.trim(), name: $("#gn").value.trim(), kind: $("#gkind").value, url: $("#gu").value.trim() })), "Grader added."); };
  document.querySelectorAll("[data-gtoggle]").forEach(b => b.onclick = () => { const g = gset.graders.find(x => x.key === b.dataset.gtoggle); run(() => q(sb.from("graders").update({ enabled: !g.enabled }).eq("key", g.key)), "Saved."); });
  document.querySelectorAll("[data-gdel]").forEach(b => b.onclick = () => run(async () => { const r = await q(sb.from("graders").delete().eq("key", b.dataset.gdel).select()); if (!r.length) throw new Error("Nothing was removed. Only a coordinator can remove graders."); }, "Grader removed."));
  document.querySelectorAll("[data-savellm]").forEach(b => b.onclick = () => { const i = b.dataset.savellm, v = k => $(`#${k}_${i}`);
    run(() => q(sb.from("llm_connections").update({ name: v("n").value.trim(), where_runs: v("k").value, url: v("u").value.trim(), model: v("m").value.trim(), secret_name: v("s").value.trim() || null, use_read: v("r").checked, approved: v("p").checked }).eq("id", i)), "LLM saved."); });
  document.querySelectorAll("[data-delllm]").forEach(b => b.onclick = () => run(() => q(sb.from("llm_connections").delete().eq("id", b.dataset.delllm)), "LLM removed."));
  document.querySelectorAll("[data-sharedkey]").forEach(b => b.onclick = () => { const i = b.dataset.sharedkey, k = $(`#sk_${i}`).value;
    if (!k.trim()) { say("Paste the key first."); return; }
    run(() => q(sb.rpc("save_llm_key", { p_connection: i, p_key: k, p_shared: true })), "Shared key saved."); });
  document.querySelectorAll("[data-sharedrm]").forEach(b => b.onclick = () => run(() => q(sb.rpc("save_llm_key", { p_connection: b.dataset.sharedrm, p_key: "", p_shared: true })), "Shared key removed."));
  $("#addllm").onclick = () => run(() => q(sb.from("llm_connections").insert({ name: "New LLM" })), "LLM added: fill it in and save.");
  $("#sadd").onclick = () => run(() => q(sb.from("staff").insert({ email: $("#se").value.trim().toLowerCase(), name: $("#sn").value.trim(), role: $("#sr").value })), "Staff added.");
  document.querySelectorAll("[data-sdel]").forEach(b => b.onclick = () => run(() => q(sb.from("staff").delete().eq("email", b.dataset.sdel)), "Staff removed."));
}
function llmForm(l, dis) {
  const i = esc(l.id);
  return `<details class="llm" ${l.url ? "" : "open"}><summary>${esc(l.name)} <span class="mut sm">· ${esc(l.where_runs)}${l.url ? "" : " · not set up"}${l.approved ? "" : " · not approved"}</span></summary>
    <div class="grid2"><div><label for="n_${i}">Name</label><input id="n_${i}" value="${esc(l.name)}" ${dis}></div>
    <div><label for="k_${i}">Where it runs</label><select id="k_${i}" ${dis}>${["University server (on-premise)", "Outside service (approved)"].map(k => `<option ${l.where_runs === k ? "selected" : ""}>${k}</option>`).join("")}</select></div>
    <div><label for="u_${i}">Address (OpenAI-compatible, ending in /v1)</label><input id="u_${i}" value="${esc(l.url)}" placeholder="https://llm.example.ac.th/v1" ${dis}></div>
    <div><label for="m_${i}">Model name</label><input id="m_${i}" value="${esc(l.model)}" ${dis}></div>
    <div><label for="s_${i}">Server secret name <span class="mut">(optional, advanced)</span></label><input id="s_${i}" value="${esc(l.secret_name || "")}" placeholder="e.g. LLM_KEY_UNIVERSITY" ${dis}></div>
    <div><span class="lab">Use for</span><label class="check"><input type="checkbox" id="r_${i}" ${l.use_read ? "checked" : ""} ${dis}>reading handwriting</label></div></div>
    <label class="check"><input type="checkbox" id="p_${i}" ${l.approved ? "checked" : ""} ${dis}>Approved for these reports (de-identified; PDPA and ethics)</label>
    ${dis ? "" : `<div class="row"><button type="button" class="ghost" data-savellm="${i}">Save</button><button type="button" class="link" data-delllm="${i}">Remove</button></div>
    <div class="keybox"><span class="lab">Shared key for staff without their own</span> <span class="mut sm">${l.shared_key_last4 ? "set ••••" + esc(l.shared_key_last4) : "none"}${l.approved ? "" : " · approve this LLM first"}</span>
      <div class="row"><input type="password" id="sk_${i}" autocomplete="off" placeholder="paste the API key" style="flex:1" ${l.approved ? "" : "disabled"}><button type="button" class="ghost" data-sharedkey="${i}" ${l.approved ? "" : "disabled"}>Save shared key</button>${l.shared_key_last4 ? `<button type="button" class="link" data-sharedrm="${i}">remove</button>` : ""}</div>
      <p class="mut sm">Kept encrypted in Supabase Vault. Nobody can read it back; only the reading function uses it. Its cost goes to the key's owner.</p></div>`}</details>`;
}

sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_IN" && (location.hash || "").startsWith("#staff")) render(); });
render();
}
