// Ruling 308: `node dist/cli/vapid-keys.js` prints a new VAPID pair to stdout only.
import { vapidKeyLines } from '../notify/vapid-keys.js';

for (const line of vapidKeyLines()) process.stdout.write(`${line}\n`);
process.stdout.write('Put both into core.env. Never commit them.\n');
