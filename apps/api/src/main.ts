import 'reflect-metadata';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';

const cfg = loadConfig(process.env);
const app = await buildApp(cfg);
app.enableShutdownHooks();
await app.listen(cfg.port, '0.0.0.0');
