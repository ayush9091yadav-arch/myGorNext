/**
 * `node dist/check-config.js`: checks this container's environment as start-up would and prints
 * each problem (key names and reasons only, never values). Exit 0 = the service will start.
 */
import { configProblems } from './config.js';

const problems = configProblems(process.env);
if (problems.length === 0) {
  console.log('config ok');
} else {
  for (const p of problems) console.error(`config: ${p}`);
  process.exitCode = 1;
}
