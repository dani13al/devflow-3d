import fs from 'node:fs';
import path from 'node:path';

const enPath = path.resolve(process.cwd(), 'src/i18n/en.json');
const faPath = path.resolve(process.cwd(), 'src/i18n/fa.json');

const en = JSON.parse(fs.readFileSync(enPath, 'utf8'));
const fa = JSON.parse(fs.readFileSync(faPath, 'utf8'));

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flatten(v, key, out);
    } else {
      out[key] = v;
    }
  }
  return out;
}

function getPlaceholders(str) {
  const matches = String(str).match(/\{\{(\w+)\}\}/g) || [];
  return Array.from(new Set(matches)).sort();
}

const enFlat = flatten(en);
const faFlat = flatten(fa);

const enKeys = Object.keys(enFlat);
const faKeys = Object.keys(faFlat);

const missingInFa = enKeys.filter((k) => !(k in faFlat));
const emptyInFa = faKeys.filter((k) => String(faFlat[k] ?? '').trim() === '');
const extraInFa = faKeys.filter((k) => !(k in enFlat));
const placeholderMismatches = [];

for (const k of enKeys) {
  if (!(k in faFlat)) continue;
  const ep = getPlaceholders(enFlat[k]);
  const fp = getPlaceholders(faFlat[k]);
  if (ep.join(',') !== fp.join(',')) {
    placeholderMismatches.push({ key: k, en: ep, fa: fp });
  }
}

console.log(`i18n Audit Summary:`);
console.log(`  en.json keys: ${enKeys.length}`);
console.log(`  fa.json keys: ${faKeys.length}`);
console.log(`  Missing in fa.json: ${missingInFa.length}`);
console.log(`  Empty in fa.json: ${emptyInFa.length}`);
console.log(`  Extra in fa.json: ${extraInFa.length}`);
console.log(`  Placeholder mismatches: ${placeholderMismatches.length}`);

if (missingInFa.length > 0) {
  console.log('\nMissing keys in fa.json:');
  for (const k of missingInFa) console.log(`  - ${k}`);
}
if (emptyInFa.length > 0) {
  console.log('\nEmpty values in fa.json:');
  for (const k of emptyInFa) console.log(`  - ${k}`);
}
if (extraInFa.length > 0) {
  console.log('\nExtra keys in fa.json:');
  for (const k of extraInFa) console.log(`  - ${k}`);
}
if (placeholderMismatches.length > 0) {
  console.log('\nPlaceholder mismatches:');
  for (const m of placeholderMismatches) {
    console.log(`  - ${m.key} (en: [${m.en.join(', ')}] vs fa: [${m.fa.join(', ')}])`);
  }
}

if (missingInFa.length || emptyInFa.length || extraInFa.length || placeholderMismatches.length) {
  process.exit(1);
}
console.log('\nALL TRANSLATION KEYS COMPLETE & MATCHED.');
