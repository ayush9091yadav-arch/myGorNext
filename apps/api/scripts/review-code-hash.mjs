/* global process, Buffer */
// Ruling 525: makes REVIEW_LOGIN_CODE_HASH from the store reviewer's fixed code, read on stdin
// (never an argument: it would sit in the shell history). Prints the hash only, never the code.
//
//   pnpm --filter @mygronext/api review-code:hash
//   (type the code, Enter, then Ctrl-D)
//
// The code must be exactly as long as the app's sign-in code (OTP_LENGTH digits) and not a
// trivial one (one digit repeated, or a run up or down).
import { OTP_LENGTH } from '@mygronext/shared';
import { hashReviewCode } from '../src/auth/review-code.ts';

function problem(code) {
  if (!new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code))
    return `the code must be exactly ${OTP_LENGTH} digits`;
  if (/^(\d)\1+$/.test(code)) return 'the code must not be one digit repeated';
  const d = [...code].map(Number);
  const step = d[1] - d[0];
  if (Math.abs(step) === 1 && d.every((x, i) => i === 0 || x - d[i - 1] === step))
    return 'the code must not be a run of digits';
  return null;
}

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const code = Buffer.concat(chunks)
  .toString('utf8')
  .replace(/\r?\n$/, '');
const why = problem(code);
if (why !== null) {
  process.stderr.write(`review-code:hash: refused: ${why}\n`);
  process.exit(1);
}
process.stdout.write(`${await hashReviewCode(code)}\n`);
