// The rubric belongs to the app: parts, weights, level names and how typed text is cut into parts.
// Graders never define these; they only propose a level per part (contracts/grader-api.md).
const RUBRIC = {
 "version": "CP-rubric-2026",
 "parts": {
  "P1": "Primary Assessment, Stabilization & Monitoring",
  "P2": "Present Illness, Past History & Physical Examination",
  "P3": "Problem List / Problem Representation",
  "P4": "Emergency Approach, Provisional Diagnosis & Differential Diagnosis",
  "P5": "Investigation & Interpretation",
  "P6": "Emergency Room Treatment & Reassessment",
  "P7": "Disposition, Follow-up & Further Management",
  "P8": "Patient Education / Disease Control"
 },
 "weights": {
  "P1": 15,
  "P2": 10,
  "P3": 5,
  "P4": 25,
  "P5": 10,
  "P6": 15,
  "P7": 10,
  "P8": 5,
  "P9": 5
 },
 "levelNames": {
  "0": "No data",
  "25": "Unsatisfactory",
  "50": "Borderline",
  "75": "Very satisfactory",
  "100": "Outstanding"
 },
 "partHeadings": {
  "P1": [
   "primary (?:assessment|survey)",
   "initial assessment",
   "stabili[sz]ation"
  ],
  "P2": [
   "present illness",
   "history of present",
   "past (?:medical )?history",
   "physical exam",
   "\\bPE\\s*:"
  ],
  "P3": [
   "problem list",
   "problem representation"
  ],
  "P4": [
   "emergency approach",
   "provisional diagnosis",
   "differential diagnos",
   "\\bDDx\\b"
  ],
  "P5": [
   "investigation",
   "\\blab(?:oratory)?\\b.*result",
   "work-?up"
  ],
  "P6": [
   "(?:ER|emergency room) (?:treatment|management)",
   "\\btreatment\\b",
   "management in (?:the )?ER"
  ],
  "P7": [
   "disposition",
   "further management",
   "follow[- ]?up plan"
  ],
  "P8": [
   "patient education",
   "education",
   "advice"
  ]
 }
};
const PARTS = ["P1","P2","P3","P4","P5","P6","P7","P8"];
const RX_HEAD = Object.fromEntries(PARTS.map(p => [p, RUBRIC.partHeadings[p].map(x => new RegExp(x, "i"))]));
const isHead = (s, p) => s.length > 0 && s.length <= 60 && RX_HEAD[p].some(h => h.test(s));
function headingsFound(text) {
  const got = new Set();
  for (const l of (text || "").split(/\r?\n/)) { const s = l.trim(); PARTS.forEach(p => { if (isHead(s, p)) got.add(p); }); }
  return [...got];
}
function splitReport(text) {
  const parts = Object.fromEntries(PARTS.map(p => [p, []])); let cur = "P1";
  for (const line of (text || "").split(/\r?\n/)) { const s = line.trim(); for (const p of PARTS) if (isHead(s, p)) { cur = p; break; } parts[cur].push(line); }
  return Object.fromEntries(PARTS.map(p => [p, parts[p].join("\n").trim()]));
}
