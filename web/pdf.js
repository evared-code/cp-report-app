// Grade report PDF. Pages are drawn on a canvas with the browser's own text shaping
// (so Thai comments keep their marks), then placed in an A4 PDF with jsPDF.
// report = {case, reportNo, created, gradedWith, aiNote, levels: {P1: {final, comment}, ...}}
(function () {
  const seg = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter("th", { granularity: "word" }) : null;
  function wrap(g, text, w) {
    const out = [];
    for (const para of String(text).split("\n")) {
      let line = "";
      const toks = seg ? [...seg.segment(para)].map(x => x.segment) : para.split(/(\s+)/);
      for (const tk of toks) { const t = line + tk; if (g.measureText(t).width > w && line.trim()) { out.push(line.trimEnd()); line = tk.trimStart(); } else line = t; }
      out.push(line);
    }
    return out;
  }
  async function make(code, reports, R) {
    await Promise.all(["400 20px Sarabun", "700 20px Sarabun"].map(f => document.fonts.load(f))).catch(() => {});
    const FF = "Sarabun, 'Source Sans 3', sans-serif", L = 100, RR = 1140, pages = []; let c, g, y;
    const font = (sz, b) => g.font = `${b ? 700 : 400} ${sz}px ${FF}`;
    const txt = (x, yy, s, sz = 22, b = false, col = "#2E2622") => { font(sz, b); g.fillStyle = col; g.fillText(s, x, yy); };
    const newPage = () => { c = document.createElement("canvas"); c.width = 1240; c.height = 1754; g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 1240, 1754); pages.push(c);
      g.fillStyle = "#172231"; g.fillRect(0, 0, 1240, 84); txt(L, 54, "326501 Emergency Medicine · Case report results", 26, true, "#fff"); y = 150; };
    const rule = () => { g.strokeStyle = "#E3DBD3"; g.lineWidth = 2; g.beginPath(); g.moveTo(L, y - 26); g.lineTo(RR, y - 26); g.stroke(); };
    const table = (cols, heads, rows) => {
      const hd = () => { g.fillStyle = "#F1EDE9"; g.fillRect(L, y - 30, RR - L, 44); heads.forEach((h, i) => txt(cols[i][0] + 8, y, h, 20, true)); y += 46; };
      hd();
      for (const r of rows) { font(20, false); const cells = r.map((v, i) => wrap(g, v.t, cols[i][1] - 16)); const h = Math.max(...cells.map(x => x.length)) * 29 + 16;
        if (y + h > 1640) { newPage(); hd(); font(20, false); }
        cells.forEach((ls, i) => ls.forEach((l, j) => txt(cols[i][0] + 8, y + j * 29, l, 20, !!r[i].b))); y += h; rule(); }
    };
    newPage(); txt(L, y, "Results", 44, true); y += 50;
    [["Submission code", code], ["Reports", String(reports.length)], ["Printed", R.fmt(Date.now())]].forEach(([k, v]) => { txt(L, y, k, 22, true, "#76675d"); txt(L + 210, y, v, 22); y += 34; }); y += 24;
    table([[L, 250], [L + 250, 230], [L + 480, 420], [L + 900, 140]], ["Case", "Submitted", "Graded by / with", "Score"],
      reports.map(r => [{ t: r.case + "\n" + r.reportNo }, { t: R.fmt(r.created) }, { t: r.gradedWith }, { t: R.total(r.levels) + " / 100", b: 1 }]));
    for (const r of reports) {
      newPage(); txt(L, y, `${r.case} · ${r.reportNo}`, 34, true); y += 44;
      txt(L, y, `Submitted ${R.fmt(r.created)} · graded by ${r.gradedWith}`, 20, false, "#76675d"); y += 48;
      table([[L, 470], [L + 470, 230], [L + 700, RR - L - 700]], ["Criterion", "Level", "Comment"],
        R.ALL.map(p => [{ t: `${p} ${R.TITLE[p]} (weight ${R.W[p]})` }, { t: `${r.levels[p].final} · ${R.LN(r.levels[p].final)}`, b: 1 }, { t: r.levels[p].comment || "–" }]));
      y += 14; txt(L, y, `Total ${R.total(r.levels)} / 100`, 30, true); y += 46;
      font(19, false); g.fillStyle = "#76675d";
      wrap(g, (r.aiNote || "") + "Every level was decided by a lecturer. To appeal, contact the course coordinator with the report number.", RR - L).forEach(l => { g.fillText(l, L, y); y += 28; });
    }
    pages.forEach((pc, i) => { const gg = pc.getContext("2d"); gg.font = `400 18px ${FF}`; gg.fillStyle = "#76675d"; gg.fillText(`page ${i + 1} of ${pages.length}`, L, 1710); });
    const doc = new window.jspdf.jsPDF({ unit: "mm", format: "a4" });
    pages.forEach((pc, i) => { if (i) doc.addPage(); doc.addImage(pc.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, 210, 297); });
    return doc;
  }
  window.GradePDF = {
    async save(code, reports, R) {
      const doc = await make(code, reports, R);
      doc.save(reports.length === 1 ? `results_${code}_${reports[0].reportNo}.pdf` : `results_${code}.pdf`);
    }
  };
})();
