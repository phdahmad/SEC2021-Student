// The teacher's own sign-in to the portal (view only): one ID and one long code
// that open a list of all students and each student's page as the student sees it.
// Writes teacher.csv (secret — stays in the data folder). The code is NEVER printed.
// Student codes are not touched.
//
// Usage: node tools/teacher.mjs [--id 202100] [--new-code] [--data <dataDir>]
//   (no option)  creates teacher.csv if there is none
//   --new-code   replaces the code; the old one stops working after the next build + publish
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateToken, formatToken, normalizeId, normalizeToken, TEACHER_TOKEN_LEN } from '../src/crypto.js';
import { dataDir, readCsv, writeCsv, fail, argValue, today } from './lib.mjs';

export const DEFAULT_TEACHER_ID = '202100';
const COLUMNS = ['id', 'token', 'issued'];

// { id, token } or null when the portal has no teacher sign-in.
export function readTeacher(data) {
  const f = path.join(data, 'teacher.csv');
  if (!fs.existsSync(f)) return null;
  const rows = readCsv(f);
  const id = normalizeId(rows[0]?.id), token = normalizeToken(rows[0]?.token);
  if (rows.length !== 1 || !id || token?.length !== TEACHER_TOKEN_LEN) fail('teacher.csv must hold one row with a numeric ID and a 24-character code. Run: node tools/teacher.mjs --new-code');
  return { id, token };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = dataDir(), f = path.join(data, 'teacher.csv');
  const old = fs.existsSync(f) ? readCsv(f)[0] : null;
  if (old && !process.argv.includes('--new-code')) { console.log(`The teacher sign-in exists already (${f}). Nothing changed.`); process.exit(0); }
  const id = normalizeId(argValue('--id') ?? old?.id ?? DEFAULT_TEACHER_ID);
  if (!id) fail('The teacher ID must be 6 to 12 digits.');
  if (readCsv(path.join(data, 'roster.csv')).some((r) => normalizeId(r.id) === id)) fail('This ID belongs to a student.');
  writeCsv(f, [{ id, token: formatToken(generateToken(TEACHER_TOKEN_LEN)), issued: today() }], COLUMNS);
  console.log(`Teacher sign-in written to ${f} (ID ${id}; open the file to read the code). Build and publish to make it work.`);
}
