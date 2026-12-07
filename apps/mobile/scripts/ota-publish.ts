/**
 * Publish a signed over-the-air update from our own machine (Rulings 224, 228, 512). No Expo
 * account, no cloud: this script runs `expo export`, builds an expo-updates protocol v1
 * manifest per platform, SIGNS it here with the offline private key, and writes an upload folder
 * that an operator copies to the server (APP_UPDATES_DIR). The server only reads that folder and
 * never holds the key.
 *
 *   OTA_PRIVATE_KEY_PATH=/secure/ota-private.key OTA_UPDATES_URL=https://my.gronext.in/v1/public/app-updates/manifest \
 *   API_BASE_URL=https://my.gronext.in node scripts/ota-publish.ts publish staging "message"
 *
 *   publish <staging|production> "<message>"   export, sign, write; OTA_ROLLOUT percent (default: staging 100, production 10)
 *   rollout <channel> <runtime> <group> <percent>   raise the staged rollout of a published group
 *   rollback <channel> <runtime> <group>       republish an earlier group's bundle as a NEW signed update
 *   rollback-embedded <channel> <runtime>      signed directive: devices go back to the bundle inside the store build
 *   list <channel> <runtime>                   the updates in the upload folder
 *
 * The output folder is OTA_OUT_DIR (default apps/mobile/dist-ota, git-ignored); it accumulates
 * across publishes, so rollbacks can find earlier groups. The private key must be outside this
 * repository, a regular file, readable by its owner only; the certificate (OTA_CERTIFICATE_PATH,
 * the committed development one by default) must match it: every signature is verified before
 * anything is written.
 */
import { spawnSync } from 'node:child_process';
import {
  createHash,
  createPrivateKey,
  createSign,
  createVerify,
  randomUUID,
  X509Certificate,
} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ASSET_HASH_RE,
  expoSignatureValue,
  RUNTIME_VERSION_RE,
  UPDATE_CHANNELS,
  UPDATE_ID_RE,
  UPDATE_PLATFORMS,
  UPDATES_ASSETS_ROUTE,
  UpdateMeta,
  updateTripleDir,
  type UpdateChannel,
  type UpdatePlatform,
} from '@mygronext/shared';
import { secretFileProblem, withoutSigningSecrets } from './safe-files.ts';

export type Channel = UpdateChannel;
export type Platform = UpdatePlatform;

const HERE = dirname(fileURLToPath(import.meta.url));
const MOBILE_ROOT = resolve(HERE, '..');
const REPO_ROOT = resolve(HERE, '../../..');
const DEV_CERTIFICATE = join(MOBILE_ROOT, 'certs/ota-certificate.pem');

/** Why this key path may not be used, or null (Ruling 224). */
export function otaKeyProblem(
  path: string | undefined,
  repoRoot: string,
  stat?: Parameters<typeof secretFileProblem>[4],
  real?: Parameters<typeof secretFileProblem>[5],
): string | null {
  return secretFileProblem('OTA_PRIVATE_KEY_PATH', 'the signing key', path, repoRoot, stat, real);
}

/** The staged rollout percent: staging goes to everyone, production starts at 10 (Ruling 228). */
export function rolloutPercent(channel: Channel, raw: string | undefined): number {
  const pct = raw === undefined || raw === '' ? (channel === 'production' ? 10 : 100) : Number(raw);
  if (!Number.isInteger(pct) || pct < 1 || pct > 100)
    throw new Error('the rollout must be a whole percent from 1 to 100');
  return pct;
}

// ---------------------------------------------------------------- signing

export const sha256Base64Url = (bytes: Buffer): string =>
  createHash('sha256').update(bytes).digest('base64url');

/** RSA PKCS#1 v1.5 over SHA-256 of the exact bytes, base64: what expo-updates verifies. */
export function signBytes(bytes: Buffer, privateKeyPem: string): string {
  return createSign('RSA-SHA256').update(bytes).sign(createPrivateKey(privateKeyPem), 'base64');
}

/** True when `signature` verifies over `bytes` with the certificate's public key. */
export function verifyBytes(bytes: Buffer, signature: string, certificatePem: string): boolean {
  const cert = new X509Certificate(certificatePem);
  return createVerify('RSA-SHA256').update(bytes).verify(cert.publicKey, signature, 'base64');
}

/** The signer: refuses a key that does not match the certificate the app embeds. */
export interface Signer {
  /** The `expo-signature` header value for these bytes. */
  sign(bytes: Buffer): string;
}

export function makeSigner(privateKeyPem: string, certificatePem: string): Signer {
  if (/PRIVATE KEY/.test(certificatePem))
    throw new Error('OTA_CERTIFICATE_PATH holds a private key; give the certificate');
  const probe = Buffer.from('ota-signer-check');
  if (!verifyBytes(probe, signBytes(probe, privateKeyPem), certificatePem))
    throw new Error('the signing key does not match the certificate (OTA_CERTIFICATE_PATH)');
  return {
    sign(bytes) {
      const sig = signBytes(bytes, privateKeyPem);
      if (!verifyBytes(bytes, sig, certificatePem)) throw new Error('signature check failed');
      return expoSignatureValue(sig);
    },
  };
}

// ---------------------------------------------------------------- manifest

export interface ManifestAsset {
  hash: string;
  key: string;
  contentType: string;
  fileExtension?: string;
  url: string;
}
export interface Manifest {
  id: string;
  createdAt: string;
  runtimeVersion: string;
  launchAsset: ManifestAsset;
  assets: ManifestAsset[];
  metadata: Record<string, string>;
  extra: { expoClient?: unknown };
}

const CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
};
const contentTypeOf = (ext: string): string =>
  CONTENT_TYPES[ext.toLowerCase()] ?? 'application/octet-stream';

interface ExportMetadata {
  fileMetadata?: Partial<
    Record<Platform, { bundle?: string; assets?: { path?: string; ext?: string }[] }>
  >;
}

/** The files of one platform's export, read from `expo export`'s output folder. */
export interface PlatformFiles {
  /** The launch bundle and every asset, by content hash. */
  byHash: Map<string, string>;
  manifest: Manifest;
}

/** `file` (from export metadata) resolved inside `dist`, never outside it. */
function insideDist(dist: string, file: string): string {
  const root = realpathSync(dist);
  const full = realpathSync(resolve(root, file));
  const rel = relative(root, full);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel))
    throw new Error(`export metadata names a file outside the export: ${file}`);
  return full;
}

export function buildManifest(opts: {
  dist: string;
  platform: Platform;
  runtimeVersion: string;
  /** Where assets are served from: `${assetsBaseUrl}/<hash>` (no trailing slash). */
  assetsBaseUrl: string;
  id: string;
  createdAt: string;
  /**
   * The channel the update is for, written into the SIGNED manifest (`metadata.channel`). The
   * server refuses to serve a manifest on another channel's route, so a validly signed staging
   * update copied into the production folder is never served (security review L2).
   */
  channel: Channel;
  expoClient?: unknown;
}): PlatformFiles {
  if (!RUNTIME_VERSION_RE.test(opts.runtimeVersion))
    throw new Error(`the runtime version must be plain x.y.z, got ${opts.runtimeVersion}`);
  const meta = JSON.parse(readFileSync(join(opts.dist, 'metadata.json'), 'utf8')) as ExportMetadata;
  const pf = meta.fileMetadata?.[opts.platform];
  if (pf?.bundle === undefined) throw new Error(`the export has no ${opts.platform} bundle`);
  const byHash = new Map<string, string>();
  const base = opts.assetsBaseUrl.replace(/\/+$/, '');
  const asset = (file: string, ext: string | undefined, key: string): ManifestAsset => {
    const full = insideDist(opts.dist, file);
    const hash = sha256Base64Url(readFileSync(full));
    byHash.set(hash, full);
    const fileExtension =
      ext === undefined || ext === '' ? undefined : `.${ext.replace(/^\./, '')}`;
    return {
      hash,
      key,
      contentType: contentTypeOf(fileExtension ?? ''),
      ...(fileExtension !== undefined ? { fileExtension } : {}),
      url: `${base}/${hash}`,
    };
  };
  const launch = asset(pf.bundle, undefined, basename(pf.bundle, extname(pf.bundle)));
  launch.contentType = 'application/javascript';
  const seen = new Set<string>();
  const assets: ManifestAsset[] = [];
  for (const a of pf.assets ?? []) {
    if (a.path === undefined) continue;
    const m = asset(a.path, a.ext, basename(a.path));
    if (seen.has(m.key)) continue;
    seen.add(m.key);
    assets.push(m);
  }
  return {
    byHash,
    manifest: {
      id: opts.id,
      createdAt: opts.createdAt,
      runtimeVersion: opts.runtimeVersion,
      launchAsset: launch,
      assets,
      metadata: { channel: opts.channel },
      extra: opts.expoClient === undefined ? {} : { expoClient: opts.expoClient },
    },
  };
}

// ---------------------------------------------------------------- the upload folder

function writeAtomic(file: string, data: string | Buffer): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

/** Copies an asset into `assets/<hash>`; verifies an existing file still has its hash. */
function storeAsset(outDir: string, hash: string, from: string): void {
  if (!ASSET_HASH_RE.test(hash)) throw new Error('bad asset hash');
  const to = join(outDir, 'assets', hash);
  const bytes = readFileSync(from);
  if (sha256Base64Url(bytes) !== hash) throw new Error('asset changed while publishing');
  if (existsSync(to) && sha256Base64Url(readFileSync(to)) === hash) return;
  writeAtomic(to, bytes);
}

export interface StoredUpdate {
  meta: UpdateMeta;
  dir: string;
}

/** Writes one update (manifest or directive) and points `current.json` at it, last. */
export function writeUpdate(opts: {
  outDir: string;
  meta: UpdateMeta;
  bytes: Buffer;
  signature: string;
}): StoredUpdate {
  const meta = UpdateMeta.parse(opts.meta);
  const triple = join(
    opts.outDir,
    updateTripleDir(meta.channel, meta.runtimeVersion, meta.platform),
  );
  const dir = join(triple, meta.id);
  const file = meta.kind === 'manifest' ? 'manifest.json' : 'directive.json';
  writeAtomic(join(dir, file), opts.bytes);
  writeAtomic(join(dir, 'signature.txt'), opts.signature);
  writeAtomic(join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  writeAtomic(join(triple, 'current.json'), `${JSON.stringify({ id: meta.id })}\n`);
  return { meta, dir };
}

/** Every stored update of a channel and runtime version, oldest first. */
export function listUpdates(
  outDir: string,
  channel: Channel,
  runtimeVersion: string,
): UpdateMeta[] {
  const out: UpdateMeta[] = [];
  for (const platform of UPDATE_PLATFORMS) {
    const triple = join(outDir, updateTripleDir(channel, runtimeVersion, platform));
    if (!existsSync(triple)) continue;
    for (const id of readdirSync(triple)) {
      if (!UPDATE_ID_RE.test(id)) continue;
      out.push(UpdateMeta.parse(JSON.parse(readFileSync(join(triple, id, 'meta.json'), 'utf8'))));
    }
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

const manifestBytes = (m: Manifest): Buffer => Buffer.from(JSON.stringify(m));

/** Publishes an export: one signed manifest per platform, assets stored by hash. */
export function publishExport(opts: {
  dist: string;
  outDir: string;
  channel: Channel;
  message: string;
  rollout: number;
  assetsBaseUrl: string;
  signer: Signer;
  now?: () => Date;
}): { group: string; runtimeVersion: string; updates: StoredUpdate[] } {
  const config = JSON.parse(readFileSync(join(opts.dist, 'expoConfig.json'), 'utf8')) as {
    version?: string;
    runtimeVersion?: unknown;
  };
  // A pinned runtime (a JavaScript-only update over an installed binary, 1.0.2 over 1.0.1) is the
  // config's own `runtimeVersion` string; else the app's version (the `appVersion` policy).
  const runtimeVersion =
    typeof config.runtimeVersion === 'string' ? config.runtimeVersion : (config.version ?? '');
  const group = randomUUID();
  const createdAt = (opts.now ?? (() => new Date()))().toISOString();
  const updates: StoredUpdate[] = [];
  for (const platform of UPDATE_PLATFORMS) {
    const id = randomUUID();
    const { manifest, byHash } = buildManifest({
      dist: opts.dist,
      platform,
      runtimeVersion,
      assetsBaseUrl: opts.assetsBaseUrl,
      id,
      createdAt,
      channel: opts.channel,
      expoClient: config,
    });
    const bytes = manifestBytes(manifest);
    const signature = opts.signer.sign(bytes);
    for (const [hash, from] of byHash) storeAsset(opts.outDir, hash, from);
    updates.push(
      writeUpdate({
        outDir: opts.outDir,
        bytes,
        signature,
        meta: {
          id,
          group,
          kind: 'manifest',
          createdAt,
          rolloutPercent: opts.rollout,
          message: opts.message,
          channel: opts.channel,
          runtimeVersion,
          platform,
        },
      }),
    );
  }
  return { group, runtimeVersion, updates };
}

/**
 * Rollback by republishing: the bundle of an earlier group goes out again as a NEW update (new
 * id, new createdAt, signed now), so devices that already took the bad one move on to it.
 */
export function republishGroup(opts: {
  outDir: string;
  channel: Channel;
  runtimeVersion: string;
  group: string;
  message: string;
  signer: Signer;
  now?: () => Date;
}): { group: string; updates: StoredUpdate[] } {
  const earlier = listUpdates(opts.outDir, opts.channel, opts.runtimeVersion).filter(
    (u) => u.group === opts.group && u.kind === 'manifest',
  );
  if (earlier.length === 0) throw new Error(`no published update in group ${opts.group}`);
  const group = randomUUID();
  const createdAt = (opts.now ?? (() => new Date()))().toISOString();
  const updates = earlier.map((old) => {
    const triple = join(
      opts.outDir,
      updateTripleDir(old.channel, old.runtimeVersion, old.platform),
      old.id,
    );
    const m = JSON.parse(readFileSync(join(triple, 'manifest.json'), 'utf8')) as Manifest;
    // The channel stays bound in the signed bytes (an older manifest without it gets it now).
    const manifest: Manifest = {
      ...m,
      id: randomUUID(),
      createdAt,
      metadata: { ...m.metadata, channel: old.channel },
    };
    const bytes = manifestBytes(manifest);
    return writeUpdate({
      outDir: opts.outDir,
      bytes,
      signature: opts.signer.sign(bytes),
      meta: {
        id: manifest.id,
        group,
        kind: 'manifest',
        createdAt,
        rolloutPercent: 100,
        message: opts.message,
        channel: old.channel,
        runtimeVersion: old.runtimeVersion,
        platform: old.platform,
        republishOfGroup: old.group,
      },
    });
  });
  return { group, updates };
}

/** Rollback to the bundle inside the store build: a signed `rollBackToEmbedded` directive. */
export function publishEmbeddedRollback(opts: {
  outDir: string;
  channel: Channel;
  runtimeVersion: string;
  message: string;
  signer: Signer;
  now?: () => Date;
}): { group: string; updates: StoredUpdate[] } {
  if (!RUNTIME_VERSION_RE.test(opts.runtimeVersion)) throw new Error('bad runtime version');
  const group = randomUUID();
  const createdAt = (opts.now ?? (() => new Date()))().toISOString();
  const updates = UPDATE_PLATFORMS.map((platform) => {
    const bytes = Buffer.from(
      // `extra.channel`: the directive is bound to its channel in the signed bytes, as a manifest.
      JSON.stringify({
        type: 'rollBackToEmbedded',
        parameters: { commitTime: createdAt },
        extra: { channel: opts.channel },
      }),
    );
    return writeUpdate({
      outDir: opts.outDir,
      bytes,
      signature: opts.signer.sign(bytes),
      meta: {
        id: randomUUID(),
        group,
        kind: 'rollBackToEmbedded',
        createdAt,
        rolloutPercent: 100,
        message: opts.message,
        channel: opts.channel,
        runtimeVersion: opts.runtimeVersion,
        platform,
      },
    });
  });
  return { group, updates };
}

/** Changes the staged rollout of every update in a group (meta.json only; the signed bytes stay). */
export function setRollout(opts: {
  outDir: string;
  channel: Channel;
  runtimeVersion: string;
  group: string;
  percent: number;
}): UpdateMeta[] {
  if (!Number.isInteger(opts.percent) || opts.percent < 1 || opts.percent > 100)
    throw new Error('the rollout must be a whole percent from 1 to 100');
  const found = listUpdates(opts.outDir, opts.channel, opts.runtimeVersion).filter(
    (u) => u.group === opts.group,
  );
  if (found.length === 0) throw new Error(`no published update in group ${opts.group}`);
  return found.map((u) => {
    const next = UpdateMeta.parse({ ...u, rolloutPercent: opts.percent });
    const dir = join(opts.outDir, updateTripleDir(u.channel, u.runtimeVersion, u.platform), u.id);
    writeAtomic(join(dir, 'meta.json'), `${JSON.stringify(next, null, 2)}\n`);
    return next;
  });
}

// ---------------------------------------------------------------- command line

/** The asset address: next to the manifest address, unless OTA_ASSETS_BASE_URL says otherwise. */
export function assetsBaseUrl(updatesUrl: string, override: string | undefined): string {
  if (override !== undefined && override !== '') {
    if (new URL(override).protocol !== 'https:')
      throw new Error('OTA_ASSETS_BASE_URL must be https');
    return override.replace(/\/+$/, '');
  }
  const u = new URL(updatesUrl);
  if (u.protocol !== 'https:') throw new Error('OTA_UPDATES_URL must be https');
  return `${u.origin}/v1/${UPDATES_ASSETS_ROUTE}`;
}

function fail(msg: string, code = 1): never {
  console.error(msg);
  process.exit(code);
}

function loadSigner(env: NodeJS.ProcessEnv): Signer {
  const keyPath = env['OTA_PRIVATE_KEY_PATH'];
  const problem = otaKeyProblem(keyPath, REPO_ROOT);
  if (problem !== null) fail(`refused: ${problem}`);
  const certPath = env['OTA_CERTIFICATE_PATH'] ?? DEV_CERTIFICATE;
  try {
    return makeSigner(readFileSync(keyPath!, 'utf8'), readFileSync(certPath, 'utf8'));
  } catch (err) {
    return fail(`refused: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function outDirOf(env: NodeJS.ProcessEnv): string {
  const dir = env['OTA_OUT_DIR'] ?? join(MOBILE_ROOT, 'dist-ota');
  if (!isAbsolute(dir)) fail('refused: OTA_OUT_DIR must be an absolute path');
  return dir;
}

function channelOf(v: string | undefined): Channel {
  if (!(UPDATE_CHANNELS as readonly string[]).includes(v ?? ''))
    return fail('the channel must be staging or production', 2);
  return v as Channel;
}

function main(): void {
  const [cmd, ...args] = process.argv.slice(2);
  const env = process.env;
  const outDir = outDirOf(env);
  const usage =
    'usage: ota-publish.ts publish|rollout|rollback|rollback-embedded|list (see the file header)';
  try {
    if (cmd === 'publish') {
      const [chan, message] = args;
      const channel = channelOf(chan);
      if (message === undefined || message.trim() === '') fail('give a message for the update', 2);
      const rollout = rolloutPercent(channel, env['OTA_ROLLOUT']);
      const signer = loadSigner(env);
      const updatesUrl = env['OTA_UPDATES_URL'];
      if (updatesUrl === undefined) fail('set OTA_UPDATES_URL (the manifest address)');
      const base = assetsBaseUrl(updatesUrl, env['OTA_ASSETS_BASE_URL']);
      const scratch = join(outDir, '.export');
      rmSync(scratch, { recursive: true, force: true });
      mkdirSync(scratch, { recursive: true });
      // Same environment as a store build of this channel: expo export runs app.config.ts, so
      // the build guards (https API address, production certificate) apply here too.
      const r = spawnSync(
        'npx',
        ['expo', 'export', '--platform', 'ios', '--platform', 'android', '--output-dir', scratch],
        {
          cwd: MOBILE_ROOT,
          stdio: 'inherit',
          env: withoutSigningSecrets({ ...env, APP_ENV: channel, NODE_ENV: 'production' }),
        },
      );
      if (r.status !== 0) fail('expo export failed', r.status ?? 1);
      // This Expo version does not write expoConfig.json: ask for the public config (the same
      // app.config.ts, the same environment). It becomes `extra.expoClient` of every manifest,
      // which is where expo-constants reads the version and extra.apiBaseUrl after an update.
      if (!existsSync(join(scratch, 'expoConfig.json'))) {
        const c = spawnSync('npx', ['expo', 'config', '--json', '--type', 'public'], {
          cwd: MOBILE_ROOT,
          encoding: 'utf8',
          env: withoutSigningSecrets({ ...env, APP_ENV: channel, NODE_ENV: 'production' }),
        });
        if (c.status !== 0) fail(`expo config failed: ${c.stderr}`, c.status ?? 1);
        writeFileSync(join(scratch, 'expoConfig.json'), c.stdout);
      }
      const res = publishExport({
        dist: scratch,
        outDir,
        channel,
        message,
        rollout,
        assetsBaseUrl: base,
        signer,
      });
      rmSync(scratch, { recursive: true, force: true });
      console.log(
        `published group ${res.group} (runtime ${res.runtimeVersion}, ${channel}, rollout ${rollout}%)\nupload folder: ${outDir}`,
      );
    } else if (cmd === 'rollout') {
      const [chan, runtime, group, pct] = args;
      const out = setRollout({
        outDir,
        channel: channelOf(chan),
        runtimeVersion: runtime ?? '',
        group: group ?? '',
        percent: Number(pct),
      });
      console.log(`rollout of group ${group} is now ${pct}% (${out.length} platforms)`);
    } else if (cmd === 'rollback') {
      const [chan, runtime, group] = args;
      const signer = loadSigner(env);
      const res = republishGroup({
        outDir,
        channel: channelOf(chan),
        runtimeVersion: runtime ?? '',
        group: group ?? '',
        message: `rollback to ${group}`,
        signer,
      });
      console.log(`republished as new group ${res.group}\nupload folder: ${outDir}`);
    } else if (cmd === 'rollback-embedded') {
      const [chan, runtime] = args;
      const signer = loadSigner(env);
      const res = publishEmbeddedRollback({
        outDir,
        channel: channelOf(chan),
        runtimeVersion: runtime ?? '',
        message: 'rollback to the embedded bundle',
        signer,
      });
      console.log(`signed rollBackToEmbedded as group ${res.group}\nupload folder: ${outDir}`);
    } else if (cmd === 'list') {
      const [chan, runtime] = args;
      for (const u of listUpdates(outDir, channelOf(chan), runtime ?? ''))
        console.log(
          `${u.createdAt}  ${u.platform.padEnd(7)} group ${u.group}  id ${u.id}  ${u.kind}  ${u.rolloutPercent}%  ${u.message}`,
        );
    } else {
      fail(usage, 2);
    }
  } catch (err) {
    fail(`refused: ${err instanceof Error ? err.message : String(err)}`);
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main();
