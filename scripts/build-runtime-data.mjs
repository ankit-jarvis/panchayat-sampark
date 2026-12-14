// Compacts the large booth-analysis source into the small runtime artefact the
// server reads at boot. Data/ is deliberately excluded from the Docker build
// context, so the Cloud Run image must get these counts from build/ instead.
//
// Run automatically by `npm run data` after scripts/build-data.mjs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'Data', 'UP_Booth_Analysis_6_yr_on_2026.json');
const TARGET = join(ROOT, 'build', 'booth-grades.json');

if (!existsSync(SOURCE)) {
  console.error(`Missing booth-analysis source: ${SOURCE}`);
  console.error('Run "npm run data" from a checkout that includes Data/.');
  process.exit(1);
}

const rows = JSON.parse(readFileSync(SOURCE, 'utf8'));
const byAc = {};
let booths = 0;

for (const row of rows) {
  const ac = Number(row['AC']);
  const grade = String(row['Grade'] || '').trim().toUpperCase();
  if (!Number.isFinite(ac) || !/^[ABCD]$/.test(grade)) continue;
  const bucket = (byAc[ac] ||= { A: 0, B: 0, C: 0, D: 0, total: 0 });
  bucket[grade] += 1;
  bucket.total += 1;
  booths += 1;
}

// No timestamp: the artefact should stay byte-identical when Data/ is unchanged.
writeFileSync(
  TARGET,
  JSON.stringify({
    source: 'UP_Booth_Analysis_6_yr_on_2026.json',
    booths,
    byAc,
  }),
);

console.log(
  `[runtime-data] build/booth-grades.json → ${Object.keys(byAc).length} ACs, ` +
    `${booths.toLocaleString('en-IN')} graded booths`,
);
