// Fails when a production bundle contains something that must stay on the server.
// Run after `npm run build`:  npm run check:bundle

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? 'dist';
const FORBIDDEN = [
  [/PISGA2035_[A-Z_]+/, 'server-side setting name'],
  [/service_role/i, 'Supabase privileged key marker'],
  [/sb_secret_[A-Za-z0-9_-]+/, 'Supabase secret key'],
  [/postgres(ql)?:\/\//i, 'database connection string'],
  [/local-development-secret/, 'local facilitator secret'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
];
// A JWT whose payload says role=service_role would be a leaked privileged key.
const JWT = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;

function files(root) {
  return readdirSync(root).flatMap((name) => {
    const path = join(root, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

let problems = 0;
let scanned = 0;
for (const file of files(dir)) {
  if (!/\.(js|css|html|json|map|txt)$/.test(file)) continue;
  scanned += 1;
  const text = readFileSync(file, 'utf8');
  for (const [pattern, label] of FORBIDDEN) {
    if (pattern.test(text)) {
      console.error(`${file}: contains ${label}`);
      problems += 1;
    }
  }
  for (const token of text.match(JWT) ?? []) {
    try {
      const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
      if (payload.role && payload.role !== 'anon') {
        console.error(`${file}: contains a JWT with role "${payload.role}"`);
        problems += 1;
      }
    } catch {
      // not a real JWT
    }
  }
}

if (problems > 0) {
  console.error(`\n${problems} problem(s) found in ${dir}.`);
  process.exit(1);
}
console.log(`${scanned} files scanned in ${dir}: no server-side secrets found.`);
