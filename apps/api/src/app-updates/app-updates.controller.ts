import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ASSET_HASH_RE,
  EXPO_SIGNATURE_ALG,
  EXPO_SIGNATURE_KEY_ID,
  inRollout,
  RUNTIME_VERSION_RE,
  UPDATE_CHANNELS,
  UPDATE_ID_RE,
  UPDATE_PLATFORMS,
  UpdateMeta,
  updateTripleDir,
  type UpdateChannel,
  type UpdatePlatform,
} from '@mygronext/shared';
import { Controller, Get, HttpException, Inject, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Logger } from 'pino';
import type { AppConfig } from '../config.js';
import { CONFIG, Infra, LOGGER } from '../infra.js';
import { publicIpLimit } from '../public/public-ip-limit.js';
import { Public } from '../scope/permission.decorator.js';

/** A stored manifest, directive or `current.json` is small; anything bigger is not ours. */
const MAX_JSON_BYTES = 1_048_576;
/** `sig="…", keyid="main", alg="rsa-v1_5-sha256"` and nothing else: it goes into a header. */
const SIGNATURE_HEADER = new RegExp(
  `^sig="[A-Za-z0-9+/=]{300,1000}", keyid="${EXPO_SIGNATURE_KEY_ID}", alg="${EXPO_SIGNATURE_ALG}"$`,
);
const CLIENT_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

const bad = (message: string): HttpException =>
  new HttpException({ code: 'bad_request', message }, 400);

/** One header, once: an array (a repeated header) or a missing one is undefined. */
function one(req: FastifyRequest, name: string): string | undefined {
  const v = req.headers[name];
  return typeof v === 'string' ? v : undefined;
}

/** Whether the client's `accept` allows multipart/mixed (no header: anything goes). */
export function acceptsMultipart(accept: string | undefined): boolean {
  if (accept === undefined || accept.trim() === '') return true;
  return accept.split(',').some((part) => {
    const [type = '', ...params] = part.split(';').map((s) => s.trim().toLowerCase());
    const q = params.find((p) => p.startsWith('q='));
    if (q !== undefined && !(Number(q.slice(2)) > 0)) return false;
    return type === 'multipart/mixed' || type === 'multipart/*' || type === '*/*';
  });
}

/**
 * The channel written into the SIGNED bytes by the publisher: `metadata.channel` of a manifest,
 * `extra.channel` of a directive. Undefined when absent or unreadable.
 */
export function signedChannel(bytes: Buffer, kind: UpdateMeta['kind']): string | undefined {
  try {
    const doc = JSON.parse(bytes.toString('utf8')) as {
      metadata?: { channel?: unknown };
      extra?: { channel?: unknown };
    } | null;
    const c = kind === 'manifest' ? doc?.metadata?.channel : doc?.extra?.channel;
    return typeof c === 'string' ? c : undefined;
  } catch {
    return undefined;
  }
}

interface Stored {
  meta: UpdateMeta;
  /** The exact signed bytes, as the publisher wrote them. */
  bytes: Buffer;
  signature: string;
}

/**
 * Ruling 512: our own expo-updates (protocol version 1) server. Public and read-only: it serves
 * what the offline publisher wrote into APP_UPDATES_DIR (scripts/ota-publish.ts) and nothing
 * else. It never signs: every manifest and directive was signed at publish time with the
 * offline private key, so this process (and anyone who takes it over) holds nothing that can
 * make a phone accept an update. The app checks the signature against the certificate built
 * into it (Ruling 224); a tampered file or a swapped store is simply rejected by the phone.
 *
 * Response format: multipart/mixed (the form that carries signed manifests AND directives such
 * as rollBackToEmbedded; the JSON-only form cannot carry directives). One part, named
 * `manifest` or `directive`, with the signature as the part's `expo-signature` header.
 * "No update" is the protocol's empty answer: 204 with the protocol headers and no body, which
 * needs no signature. Unset APP_UPDATES_DIR: 404, the feature does not exist.
 */
@Public()
@Controller('public/app-updates')
export class AppUpdatesController {
  constructor(
    @Inject(CONFIG) private readonly cfg: AppConfig,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(Infra) private readonly infra: Infra,
  ) {}

  @Get('manifest')
  async manifest(@Req() req: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    // Review 09-12 L12: the manifest only; assets are immutable files by hash, and one office's
    // phones updating together fetch many of them.
    await publicIpLimit(this.infra, this.cfg, req);
    const root = this.cfg.appUpdatesDir;
    if (root === undefined)
      throw new HttpException({ code: 'not_found', message: 'Not found' }, 404);

    const platform = one(req, 'expo-platform');
    if (!(UPDATE_PLATFORMS as readonly (string | undefined)[]).includes(platform))
      throw bad('expo-platform must be ios or android');
    const runtime = one(req, 'expo-runtime-version');
    if (runtime === undefined || !RUNTIME_VERSION_RE.test(runtime))
      throw bad('expo-runtime-version must be a plain x.y.z version');
    const channel = one(req, 'expo-channel-name');
    if (!(UPDATE_CHANNELS as readonly (string | undefined)[]).includes(channel))
      throw bad('expo-channel-name must be staging or production');
    if (one(req, 'expo-protocol-version') !== '1') throw bad('expo-protocol-version must be 1');
    if (!acceptsMultipart(one(req, 'accept')))
      throw new HttpException(
        { code: 'not_acceptable', message: 'Send accept: multipart/mixed' },
        406,
      );

    void reply
      .header('expo-protocol-version', '1')
      .header('expo-sfv-version', '0')
      .header('cache-control', 'private, no-cache, max-age=0');

    const stored = await this.latest(
      root,
      channel as UpdateChannel,
      runtime,
      platform as UpdatePlatform,
    );
    const rawClient = one(req, 'eas-client-id') ?? one(req, 'expo-eas-client-id');
    const clientId =
      rawClient !== undefined && CLIENT_ID_RE.test(rawClient) ? rawClient : undefined;
    if (stored === null || !inRollout(stored.meta.rolloutPercent, clientId, stored.meta.id)) {
      // The protocol's "nothing new": no parts, no body. Nothing to sign.
      void reply.code(204).send();
      return;
    }
    const name = stored.meta.kind === 'manifest' ? 'manifest' : 'directive';
    const boundary = `mygronext-${randomBytes(16).toString('hex')}`;
    const head = Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="${name}"\r\n` +
        'Content-Type: application/json; charset=utf-8\r\n' +
        `expo-signature: ${stored.signature}\r\n\r\n`,
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    void reply
      .code(200)
      .header('content-type', `multipart/mixed; boundary=${boundary}`)
      .send(Buffer.concat([head, stored.bytes, tail]));
  }

  /**
   * An asset by its content hash. The name is checked against the exact 43-character base64url
   * of a SHA-256 before any path is built, so nothing but `assets/<43 chars>` can be opened
   * (no dots, no slashes, no encoded traversal), and only a regular file counts (a symlink is
   * refused). The file never changes under its name, so it is cached for good.
   */
  @Get('assets/:hash')
  async asset(@Param('hash') hash: string, @Res() reply: FastifyReply): Promise<void> {
    const root = this.cfg.appUpdatesDir;
    if (root === undefined || !ASSET_HASH_RE.test(hash))
      throw new HttpException({ code: 'not_found', message: 'Not found' }, 404);
    const file = join(root, 'assets', hash);
    let size: number;
    try {
      const st = await lstat(file);
      if (!st.isFile()) throw new Error('not a regular file');
      size = st.size;
    } catch {
      throw new HttpException({ code: 'not_found', message: 'Not found' }, 404);
    }
    void reply
      .code(200)
      .header('content-type', 'application/octet-stream')
      .header('content-length', String(size))
      .header('cache-control', 'public, max-age=31536000, immutable');
    await reply.send(createReadStream(file));
  }

  /** The update `current.json` points at for this triple, or null (nothing published, or damaged). */
  private async latest(
    root: string,
    channel: UpdateChannel,
    runtime: string,
    platform: UpdatePlatform,
  ): Promise<Stored | null> {
    const triple = join(root, updateTripleDir(channel, runtime, platform));
    try {
      const cur = await this.json(join(triple, 'current.json'));
      const id = (cur as { id?: unknown } | null)?.id;
      if (cur === null || typeof id !== 'string' || !UPDATE_ID_RE.test(id)) return null;
      const dir = join(triple, id);
      const meta = UpdateMeta.parse(await this.json(join(dir, 'meta.json')));
      if (
        meta.id !== id ||
        meta.channel !== channel ||
        meta.runtimeVersion !== runtime ||
        meta.platform !== platform
      )
        throw new Error('meta.json does not belong to its folder');
      const bytes = await this.read(
        join(dir, meta.kind === 'manifest' ? 'manifest.json' : 'directive.json'),
      );
      const signature = (await this.read(join(dir, 'signature.txt'))).toString('utf8').trim();
      if (bytes === null || !SIGNATURE_HEADER.test(signature))
        throw new Error('missing bytes or a malformed signature');
      // Security review L2: the channel is checked in the SIGNED bytes, not only in the unsigned
      // meta.json. A validly signed staging update copied under production (or an update signed
      // before channels were bound) is never served there.
      if (signedChannel(bytes, meta.kind) !== channel)
        throw new Error('the signed update names another channel');
      return { meta, bytes, signature };
    } catch (err) {
      if (!isMissing(err))
        this.log.warn({ err, channel, runtime, platform }, 'app update store is damaged');
      return null;
    }
  }

  private async read(file: string): Promise<Buffer> {
    const st = await lstat(file);
    if (!st.isFile() || st.size > MAX_JSON_BYTES) throw new Error(`unusable file ${file}`);
    return readFile(file);
  }

  private async json(file: string): Promise<unknown> {
    return JSON.parse((await this.read(file)).toString('utf8'));
  }
}

const isMissing = (err: unknown): boolean =>
  (err as { code?: unknown } | null)?.code === 'ENOENT' ||
  (err as { code?: unknown } | null)?.code === 'ENOTDIR';
