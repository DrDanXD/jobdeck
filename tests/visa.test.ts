import { detectVisa } from "../lib/visa";

const RED_CASES: [string, string][] = [
  ["guidehouse_real", "What You Will Need: Minimum Years of Experience: 0 years. Would not require sponsorship now or anytime in the future to work in the United States; Students possessing F-1 or J-1 visas are excluded from interview schedules or being hired for this position."],
  ["classic_no_sponsor", "We are unable to provide visa sponsorship for this role."],
  ["will_not_sponsor", "The firm will not sponsor applicants for work visas."],
  ["without_sponsorship", "Candidates must be legally authorized to work in the US without sponsorship now or in the future."],
  ["citizens_only", "U.S. Citizens only. This position supports federal clients."],
  ["clearance", "Position requires an active Secret clearance; must be a U.S. citizen."],
  ["not_available", "Visa sponsorship is not available for this position."],
  ["red_beats_green", "We are an E-Verify employer. Please note we will not sponsor employment visas."],
];

const GREEN_CASES: [string, string][] = [
  ["everify", "Acme Health is an E-Verify participating employer committed to a legal workforce."],
  ["opt", "We welcome candidates on OPT and provide training plan support."],
  ["h1b", "The firm sponsors H-1B petitions for qualified candidates."],
  ["available", "Visa sponsorship is available for exceptional candidates."],
];

const AMBER_CASES: [string, string][] = [
  ["silent", "Associate, Healthcare Strategy. You will conduct market research and support client deliverables. Bachelor's degree required."],
  ["empty", ""],
  ["benefits_only", "We offer competitive salary, health insurance and a 401k match."],
];

let pass = 0, fail = 0;
function check(label: string, got: string, want: string, evidence: string | null, pattern: string | null) {
  const ok = got === want;
  ok ? pass++ : fail++;
  const mark = ok ? "PASS" : "FAIL";
  console.log(`${mark}  ${label.padEnd(22)} → ${got.padEnd(5)} (want ${want})  [${pattern ?? "-"}]`);
  if (!ok && evidence) console.log(`      evidence: ${evidence}`);
}

for (const [l, t] of RED_CASES)   { const r = detectVisa(t); check(l, r.flag, "red", r.evidence, r.pattern); }
for (const [l, t] of GREEN_CASES) { const r = detectVisa(t); check(l, r.flag, "green", r.evidence, r.pattern); }
for (const [l, t] of AMBER_CASES) { const r = detectVisa(t); check(l, r.flag, "amber", r.evidence, r.pattern); }

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
