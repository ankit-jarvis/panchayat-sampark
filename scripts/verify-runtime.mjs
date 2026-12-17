// Fails the image build if a file the production server needs is missing or
// empty. This catches the two deployment mistakes that are easy to make here:
// forgetting the committed build/ snapshot, and dropping a browser asset that
// only the Cloud Run (SSR) page serves.
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const required = [
  'server.mjs',
  'lib/store.mjs',
  'lib/viewmodel.mjs',
  'lib/format.mjs',
  'scripts/lib/match.mjs',
  'views/index.ejs',
  'views/partials/head.ejs',
  'views/partials/three-tier.ejs',
  'public/css/app.css',
  'public/js/main.js',
  'public/js/map.js',
  'public/js/three-map.js',
  'public/js/viz-reveal.js',
  'public/vendor/d3.min.js',
  'public/vendor/three.module.js',
  'public/vendor/three.core.js',
  'public/vendor/SVGLoader.js',
  'public/team-appointments.json',
  'public/panchayat-summaries.json',
  'public/tracker-summary.json',
  'public/pc-appointments.json',
  'public/appointments-by-level.json',
  'public/up-kshetra.json',
  'build/meta.json',
  'build/acs.json',
  'build/districts.json',
  'build/pc.json',
  'build/panchayat.json',
  'build/labels.json',
  'build/villages-index.json',
  'build/village-network-index.json',
  'build/booth-grades.json',
];

const missing = required.filter((file) => {
  const path = join(ROOT, file);
  try {
    return statSync(path).size === 0;
  } catch {
    return true;
  }
});

if (missing.length) {
  console.error(`Missing or empty runtime files:\n  ${missing.join('\n  ')}`);
  console.error('Run "npm run data" and commit the regenerated build/ directory.');
  process.exit(1);
}

const read = (file) => readFileSync(join(ROOT, file), 'utf8');
const analytics = read('views/partials/three-tier.ejs');
const analyticsCss = read('public/css/app.css');
const reveal = read('public/js/viz-reveal.js');
const grades = JSON.parse(read('build/booth-grades.json'));

if (
  !analytics.includes('data-viz') ||
  !analytics.includes('da-picto-grid') ||
  !analyticsCss.includes('.da-picto-grid') ||
  !reveal.includes('IntersectionObserver')
) {
  console.error('Data Analytics markup, CSS or scroll-reveal script is incomplete.');
  process.exit(1);
}

if (Object.keys(grades.byAc || {}).length === 0 || !grades.booths) {
  console.error('build/booth-grades.json has no AC counts; Cloud Run would lose booth grades.');
  process.exit(1);
}

console.log(
  `Runtime files OK: ${required.length} checked · ` +
    `${Object.keys(grades.byAc).length} ACs with booth grades`,
);
