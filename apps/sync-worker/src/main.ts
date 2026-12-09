import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { Redis } from 'ioredis';
import pg from 'pg';
import {
  ACCOUNT_DELETION_STATUS_PULL_MINUTES,
  ORDER_ISSUE_STATUS_PULL_MINUTES,
  ORDER_STATUS_PULL_MINUTES,
} from '@mygronext/shared';
import { loadConfig, type SyncConfig } from './config.js';
import { FixtureAccountSource, SapAccountSource } from './account/sap-source.js';
import { pdfSourceFor } from './account/pdf-source-config.js';
import { AccountSync } from './account/sync.js';
import { DELIVERY_FRESH_EVERY_MS, syncFreshDeliveries } from './deliveries/sync.js';
import { FixtureDeliverySource, HttpDeliverySource } from './deliveries/source.js';
import {
  type CatalogueSource,
  FixtureCatalogueSource,
  HttpCatalogueSource,
} from './catalogue/source.js';
import { CatalogueSync } from './catalogue/sync.js';
import {
  BestsellerSync,
  FixtureBestsellerSource,
  SapBestsellerSource,
} from './catalogue/bestsellers.js';
import { FixtureOffersSource, HttpOffersSource } from './offers/source.js';
import { OffersSync } from './offers/sync.js';
import { FixtureLettersSource, HttpLettersSource } from './letters/source.js';
import { LettersSync } from './letters/sync.js';
import { FakeLetterReads, HttpLetterReads, LetterReadsJob } from './letters/reads.js';
import { FixturePickupSource, HttpPickupSource } from './pickup/source.js';
import { PickupSync } from './pickup/sync.js';
import { IssuePushJob } from './issues/push.js';
import { FakeIssueReceiver, HttpIssueReceiver, type IssueReceiver } from './issues/receiver.js';
import { purgeResolvedIssues } from './issues/retention.js';
import {
  FakeOrderChannel,
  HttpOrderChannel,
  type OrderChannel,
  type OrderIssueChannel,
} from './orders/channel.js';
import {
  type AccountDeletionChannel,
  FakeAccountDeletionChannel,
  HttpAccountDeletionChannel,
} from './account-deletion/channel.js';
import { AccountDeletionPushJob } from './account-deletion/push.js';
import { AccountDeletionStatusJob } from './account-deletion/status.js';
import { accountDeletionWaiting } from './account-deletion/waiting.js';
import { OrderIssuePushJob } from './order-issues/push.js';
import { OrderIssueStatusJob } from './order-issues/status.js';
import { OrderPushJob } from './orders/push.js';
import { purgeRefusedOrderIssuePhotos } from './order-issues/retention.js';
import { purgeOldOrders } from './orders/retention.js';
import { purgeOldUsageEvents } from './usage/usage.js';
import { OrderStatusJob } from './orders/status.js';
import { FixtureTeamSource, HttpTeamSource } from './team/source.js';
import { FixtureAffinitySource, HttpAffinitySource } from './affinity/source.js';
import { AFFINITY_SYNC_EVERY_MS, AffinitySync } from './affinity/sync.js';
import { FixtureAnnouncementsSource, HttpAnnouncementsSource } from './announcements/source.js';
import { AnnouncementsSync } from './announcements/sync.js';
import { FixtureBroadcastsSource, HttpBroadcastsSource } from './broadcasts/source.js';
import { BroadcastsSync } from './broadcasts/sync.js';
import { FixtureSettingsSource, HttpSettingsSource } from './settings/source.js';
import { SettingsSync } from './settings/sync.js';
import { FixtureSchemesSource, HttpSchemesSource } from './schemes/source.js';
import { SchemesSync } from './schemes/sync.js';
import { FixtureContactSource, HttpContactSource } from './contact/source.js';
import { ContactSync } from './contact/sync.js';
import { TeamSync } from './team/sync.js';
import { buildHealthServer } from './health.js';
import { createDbPools } from './db-pools.js';
import { createLogger } from './logger.js';
import { AlertDispatcher } from './notify/alert-dispatcher.js';
import { devInboxSource } from './notify/dev-inbox.js';
import { NotificationDeriver, purgeOldNotifications } from './notify/derive.js';
import { NotificationMessages } from './notify/messages.js';
import { purgePush, pushModes, writePushHeartbeat } from './notify/push-jobs.js';
import { buildPushSenders } from './notify/push-wiring.js';
import {
  FakeNotifySender,
  MetaCloudNotifySender,
  type NotifySender,
} from './notify/notify-sender.js';
import { FakeMailer, type Mailer, SmtpMailer } from './notify/mailer.js';
import { MessageDispatcher } from './notify/message-dispatcher.js';
import { OtpDispatcher } from './notify/otp-dispatcher.js';
import { applyOtpDailyCap } from './login-cap.js';
import {
  FakeWhatsAppSender,
  MetaCloudWhatsAppSender,
  type WhatsAppSender,
} from './notify/whatsapp.js';
import { ProvisioningJobs } from './provisioning/jobs.js';
import { buildProvisioningServer } from './provisioning/server.js';
import { loadProvisioningTls } from './provisioning/tls.js';
import { createSyncQueue } from './queues.js';
import { SapReader } from './sap/sap-reader.js';
import { OutsideTrafficWatch } from './outside-traffic/watch.js';
import { dailyAtIst, every, failureCause, jobWatch, runSteps, type Stoppable } from './schedule.js';
import { FeedStaleWatch, type StaleFeed } from './feed-stale.js';

/**
 * Ruling 549 (worker review finding 11): a status pull that ends `{ outcome: 'failed' }` (Sales
 * Connect unreachable, an answer refused) fails its `every` run, so the job watch counts it.
 */
class RunFailed extends Error {}
async function failedRun<T extends { outcome: string }>(run: Promise<T>): Promise<T> {
  const r = await run;
  if (r.outcome === 'failed')
    throw new RunFailed(`run failed: ${(r as { reason?: string }).reason ?? 'unknown'}`);
  return r;
}
import { WorkerWatch } from './worker-watch.js';
import { CertWatch } from './cert-watch.js';

function providers(config: SyncConfig): { whatsapp: WhatsAppSender; mailer: Mailer } {
  // loadConfig allows the fakes only in development or test, and requires the real settings.
  const whatsapp = config.whatsapp
    ? new MetaCloudWhatsAppSender(config.whatsapp)
    : new FakeWhatsAppSender();
  const mailer = config.smtp ? new SmtpMailer(config.smtp) : new FakeMailer();
  return { whatsapp, mailer };
}

async function main(): Promise<void> {
  const config = loadConfig();
  const log = createLogger(undefined, config.logLevel);

  const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
  redis.on('error', (err: Error) => log.warn({ err }, 'redis error'));
  // Own client for the health PING: fails fast while Redis is down instead of queueing.
  const healthRedis = new Redis(config.redisUrl, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
  });
  healthRedis.on('error', () => undefined);
  // Login codes and security alerts have their own small pool (db-pools.ts), so a long job that
  // holds all of `db` can never make a partner wait for a code (resilience M1).
  const { jobs: db, urgent: urgentDb } = createDbPools(config.databaseUrl, (err, pool) =>
    log.warn({ err, pool }, 'postgres pool error'),
  );
  const syncQueue = createSyncQueue(redis);
  // Lazy: connects to SAP on first query. The only SAP client in the whole system.
  const sap = SapReader.fromConfig(config.sap, log);

  const { whatsapp, mailer } = providers(config);
  // Ruling 391: the global daily cap of login codes comes from the environment.
  await applyOtpDailyCap(db, config.otpDailyCap, log);
  const otp = new OtpDispatcher({ pool: urgentDb, sender: whatsapp, log });
  await otp.start(new pg.Client({ connectionString: config.databaseUrl }));
  const messages = new MessageDispatcher({
    pool: db,
    whatsapp,
    mailer,
    log,
    backofficePhone: config.backofficePhone,
  });
  const alerts = new AlertDispatcher({
    pool: urgentDb,
    whatsapp,
    mailer,
    log,
    mobiles: config.alertMobiles,
    emails: config.alertEmails,
  });
  const jobs: Stoppable[] = [
    every('message_outbox', 5000, () => messages.runOnce(), log),
    every('alerts', 10_000, () => alerts.runOnce(), log),
  ];

  // Provisioning receiver (Xcelerate -> portal-core) and its jobs.
  const provisioning = buildProvisioningServer({
    pool: db,
    sap,
    keys: config.provisioning.keys,
    activityKeys: config.provisioning.activityKeys,
    allowedIps: config.provisioning.allowedIps,
    log,
    limits: {
      dailyNewUsers: config.provisioning.dailyNewUsers,
      dailyContactChanges: config.provisioning.dailyContactChanges,
      holdHours: config.provisioning.holdHours,
    },
    ...(config.provisioning.tls !== undefined && {
      tls: loadProvisioningTls(config.provisioning.tls.certFile, config.provisioning.tls.keyFile),
    }),
  });
  await provisioning.listen({ host: config.provisioning.host, port: config.provisioning.port });
  log.info(
    { transport: config.provisioning.tls === undefined ? 'http' : 'https' },
    'provisioning receiver listening',
  );
  const provisioningJobs = new ProvisioningJobs({
    pool: db,
    log,
    mailer,
    digestEmails: config.digestEmails,
  });
  jobs.push(
    // Retention (security design §10): OTP records 24 h, devices 90 days, sent outbox 30 days,
    // the Owner-loss log 30 days.
    dailyAtIst(
      'purge_login_records',
      3,
      0,
      async () => {
        await db.query('SELECT auth.purge_login_records()');
        await provisioningJobs.purgeOwnerLossLog(new Date());
      },
      log,
    ),
    // Ruling 157: resolved partner reports are deleted ISSUE_RETENTION_DAYS after resolved.
    dailyAtIst(
      'purge_resolved_issues',
      3,
      15,
      async () => {
        const deleted = await purgeResolvedIssues(db, config.issueRetentionDays);
        log.info({ job: 'purge_resolved_issues', deleted }, 'retention run');
      },
      log,
    ),
    // Ruling 267: order requests are deleted 3 years after they were sent.
    dailyAtIst(
      'purge_old_orders',
      3,
      20,
      async () => {
        const deleted = await purgeOldOrders(db);
        log.info({ job: 'purge_old_orders', deleted }, 'retention run');
      },
      log,
    ),
    // Photos of order issues that Sales Connect never received are deleted after 30 days.
    dailyAtIst(
      'purge_refused_issue_photos',
      3,
      22,
      async () => {
        const deleted = await purgeRefusedOrderIssuePhotos(db);
        log.info({ job: 'purge_refused_issue_photos', deleted }, 'retention run');
      },
      log,
    ),
    // Ruling 398: usage events are deleted USAGE_RETENTION_MONTHS (default 24) after they happened.
    dailyAtIst(
      'purge_usage_events',
      3,
      25,
      async () => {
        const deleted = await purgeOldUsageEvents(db, config.usageRetentionMonths);
        log.info({ job: 'purge_usage_events', deleted }, 'retention run');
      },
      log,
    ),
    every('held_changes', 60_000, () => provisioningJobs.applyDueChanges(new Date()), log),
    every(
      'status_list_watchdog',
      5 * 60_000,
      () => provisioningJobs.statusListWatchdog(new Date()),
      log,
    ),
    ...(config.noVisitors.enabled
      ? [
          every(
            'outside_traffic_watch',
            5 * 60_000,
            () =>
              new OutsideTrafficWatch({ pool: db, log, config: config.noVisitors }).runOnce(
                new Date(),
              ),
            log,
          ),
        ]
      : []),
    dailyAtIst(
      'provisioning_digest',
      8,
      0,
      () => provisioningJobs.sendDailyDigest(new Date()),
      log,
    ),
  );

  // Account data (plan 3): every 15 minutes, plus once at start; a firm whose change probe says
  // nothing changed today is not refreshed (Ruling 95, ACCOUNT_SYNC_MODE).
  const afterFresh: { run?: () => Promise<unknown> } = {};
  if (config.accountSync.enabled) {
    // loadConfig allows the fixture directory only in development or test.
    const source = config.accountSync.fixtureDir
      ? new FixtureAccountSource(config.accountSync.fixtureDir, config.nodeEnv)
      : new SapAccountSource(sap);
    // PDFs: Inkwell's S3 bucket (Rulings 282-287), or a directory in development/test only;
    // neither (PDF_SOURCE=off): documents read "PDF not available yet".
    const pdfSource = pdfSourceFor(config);
    // Delivery states (Ruling 94): off unless DELIVERY_SOURCE says otherwise; loadConfig allows
    // the fixture only in development or test, and http only outside the read-only pilot.
    const d = config.deliveries;
    const deliverySource =
      d.source === 'http'
        ? new HttpDeliverySource({ url: d.url, keys: d.keys })
        : d.source === 'fixture'
          ? new FixtureDeliverySource(d.fixtureDir, config.nodeEnv)
          : undefined;
    const accountSync = new AccountSync({
      pool: db,
      source,
      log,
      mode: config.accountSync.mode,
      ...(pdfSource && { pdfSource }),
      ...(deliverySource && { deliverySource }),
    });
    // Single flight: the start-up run and a tick never overlap.
    let running: Promise<unknown> | null = null;
    const runAccountSync = (): Promise<unknown> =>
      (running ??= accountSync.runAll().finally(() => {
        running = null;
      }));
    jobs.push(every('account_sync', 15 * 60_000, runAccountSync, log));
    // Fast delivery pass: Sales Connect marks an invoice delivered at any minute, so recent
    // not-yet-delivered invoices are asked about every 3 minutes (the full pass stays in the
    // 15-minute account sync). New "delivered" notices are derived right after.
    if (deliverySource !== undefined) {
      jobs.push(
        every(
          'delivery_fresh',
          DELIVERY_FRESH_EVERY_MS,
          async () => {
            const stored = await syncFreshDeliveries({ pool: db, source: deliverySource, log });
            if (stored > 0) await afterFresh.run?.();
          },
          log,
        ),
      );
    }
    runAccountSync().catch((err: unknown) =>
      log.warn(
        { job: 'account_sync', reason: err instanceof Error ? err.constructor.name : 'unknown' },
        'job failed',
      ),
    );
  }

  // Bestsellers (Ruling 408): SAP's units per item over 30 days, read every 6 hours and once at
  // start, through the same reader (or account fixture directory) as the account sync; ranked
  // again after every catalogue run. Only with the account sync and the catalogue both on.
  const bestsellers =
    config.accountSync.enabled && config.catalogue.source !== 'off'
      ? new BestsellerSync({
          pool: db,
          source: config.accountSync.fixtureDir
            ? new FixtureBestsellerSource(config.accountSync.fixtureDir, config.nodeEnv)
            : new SapBestsellerSource(sap),
          log,
        })
      : null;
  const failed = (job: string) => (err: unknown) =>
    log.warn(
      { job, reason: err instanceof Error ? err.constructor.name : 'unknown' },
      'job failed',
    );
  if (bestsellers !== null) {
    let running: Promise<unknown> | null = null;
    const runBestsellers = (): Promise<unknown> =>
      (running ??= bestsellers.run().finally(() => {
        running = null;
      }));
    jobs.push(every('bestseller_sync', 6 * 60 * 60_000, runBestsellers, log));
    runBestsellers().catch(failed('bestseller_sync'));
  }

  // Ruling 549 (worker review finding 2): the catalogue, letters, announcements and pickup have no
  // stale alert of their own; one watch raises `<feed>_stale` whatever stops them.
  const staleFeeds: StaleFeed['feed'][] = [];
  // Catalogue (plan 6): the SC-2 feed every 30 minutes, plus once at start, unless off.
  if (config.catalogue.source !== 'off') {
    // loadConfig allows the fixture source only in development or test.
    const source: CatalogueSource = config.catalogue.http
      ? new HttpCatalogueSource(config.catalogue.http)
      : new FixtureCatalogueSource(config.catalogue.fixtureDir ?? '', config.nodeEnv);
    const catalogueSync = new CatalogueSync({
      pool: db,
      source,
      log,
      allowShrink: config.catalogue.allowShrink === true,
      hpHosts: config.catalogue.hpHosts,
    });
    // Offers (plan 7): right after each catalogue run, whatever its outcome, so offers and
    // bundles never wait more than one tick behind the catalogue they point into.
    const offersConfig = config.catalogue.offers;
    const offersSync =
      // A fixture directory without offers.json: offers are simply off (development only).
      offersConfig === undefined ||
      ('fixtureDir' in offersConfig && !existsSync(join(offersConfig.fixtureDir, 'offers.json')))
        ? null
        : new OffersSync({
            pool: db,
            allowShrink: config.catalogue.allowShrink === true, // Ruling 549
            source:
              'url' in offersConfig
                ? new HttpOffersSource({
                    url: offersConfig.url,
                    keys: config.catalogue.http?.keys ?? new Map(),
                  })
                : new FixtureOffersSource(offersConfig.fixtureDir, config.nodeEnv),
            log,
          });
    // Letters (Ruling 401): right after the offers run. A fixture directory without letters.json:
    // letters are simply off (development only).
    const lettersConfig = config.catalogue.letters;
    const lettersSync =
      lettersConfig === undefined ||
      ('fixtureDir' in lettersConfig && !existsSync(join(lettersConfig.fixtureDir, 'letters.json')))
        ? null
        : new LettersSync({
            pool: db,
            allowShrink: config.catalogue.allowShrink === true, // Ruling 549
            source:
              'url' in lettersConfig
                ? new HttpLettersSource({
                    url: lettersConfig.url,
                    fileUrl: lettersConfig.fileUrl,
                    keys: config.catalogue.http?.keys ?? new Map(),
                  })
                : new FixtureLettersSource(lettersConfig.fixtureDir, config.nodeEnv),
            log,
          });
    const readsConfig = config.letterReads;
    const letterReads =
      readsConfig.mode === 'off' || lettersSync === null
        ? null
        : new LetterReadsJob({
            pool: db,
            sender:
              readsConfig.mode === 'http'
                ? new HttpLetterReads({ url: readsConfig.url, keys: readsConfig.keys })
                : new FakeLetterReads(),
            log,
          });
    // Pickup settings (Ruling 402): with the offers, after each catalogue run.
    const pickupConfig = config.catalogue.pickup;
    const pickupSync =
      pickupConfig === undefined ||
      ('fixtureDir' in pickupConfig && !existsSync(join(pickupConfig.fixtureDir, 'pickup.json')))
        ? null
        : new PickupSync({
            pool: db,
            source:
              'url' in pickupConfig
                ? new HttpPickupSource({
                    url: pickupConfig.url,
                    keys: config.catalogue.http?.keys ?? new Map(),
                  })
                : new FixturePickupSource(pickupConfig.fixtureDir, config.nodeEnv),
            log,
          });
    // Ruling 549 (worker review finding 2): every step runs whatever the others did, and the run
    // fails when any step failed, so `every('catalogue_sync')` and the job watch see it (each
    // step's own failure is logged under its own job name).
    const runBoth = (): Promise<unknown> =>
      runSteps(
        [
          { name: 'catalogue_sync', run: () => catalogueSync.run() },
          // Ruling 408: the stored sales against the products listed now.
          ...(bestsellers !== null
            ? [{ name: 'bestseller_rerank', run: () => bestsellers.rerank() }]
            : []),
          ...(offersSync !== null ? [{ name: 'offers_sync', run: () => offersSync.run() }] : []),
          ...(lettersSync !== null
            ? [
                {
                  name: 'letters_sync',
                  run: () => lettersSync.run().then(() => letterReads?.run()),
                },
              ]
            : []),
          ...(pickupSync !== null ? [{ name: 'pickup_sync', run: () => pickupSync.run() }] : []),
        ],
        log,
      );
    staleFeeds.push('catalogue');
    if (lettersSync !== null) staleFeeds.push('letters');
    if (pickupSync !== null) staleFeeds.push('pickup');
    // Single flight: the start-up run and a tick never overlap (the run's advisory lock also
    // keeps a second process out).
    let running: Promise<unknown> | null = null;
    const runCatalogueSync = (): Promise<unknown> =>
      (running ??= runBoth().finally(() => {
        running = null;
      }));
    jobs.push(every('catalogue_sync', 30 * 60_000, runCatalogueSync, log));
    runCatalogueSync().catch((err: unknown) =>
      log.warn(
        { job: 'catalogue_sync', reason: err instanceof Error ? err.constructor.name : 'unknown' },
        'job failed',
      ),
    );
  }

  // Team feed (plan 9): contacts and issue statuses every 15 minutes, plus once at start. A
  // fixture directory without team.json: the feed is simply off (every card shows the desks).
  const teamConfig = config.catalogue.team;
  if (
    teamConfig !== undefined &&
    !('fixtureDir' in teamConfig && !existsSync(join(teamConfig.fixtureDir, 'team.json')))
  ) {
    const teamSync = new TeamSync({
      pool: db,
      allowShrink: config.catalogue.allowShrink === true, // Ruling 549
      source:
        'url' in teamConfig
          ? new HttpTeamSource({
              url: teamConfig.url,
              keys: config.catalogue.http?.keys ?? new Map(),
            })
          : new FixtureTeamSource(teamConfig.fixtureDir, config.nodeEnv),
      log,
    });
    let running: Promise<unknown> | null = null;
    const runTeamSync = (): Promise<unknown> =>
      (running ??= teamSync.run().finally(() => {
        running = null;
      }));
    jobs.push(every('team_sync', 15 * 60_000, runTeamSync, log));
    runTeamSync().catch((err: unknown) =>
      log.warn(
        { job: 'team_sync', reason: err instanceof Error ? err.constructor.name : 'unknown' },
        'job failed',
      ),
    );
  }

  // "Frequently bought together": the SC-2 affinity feed every 6 hours, plus once at start. A
  // fixture directory without affinity.json: simply off (no product page shows the section).
  const affinityConfig = config.catalogue.affinity;
  if (
    affinityConfig !== undefined &&
    !(
      'fixtureDir' in affinityConfig &&
      !existsSync(join(affinityConfig.fixtureDir, 'affinity.json'))
    )
  ) {
    const affinitySync = new AffinitySync({
      pool: db,
      source:
        'url' in affinityConfig
          ? new HttpAffinitySource({
              url: affinityConfig.url,
              keys: config.catalogue.http?.keys ?? new Map(),
            })
          : new FixtureAffinitySource(affinityConfig.fixtureDir, config.nodeEnv),
      log,
    });
    jobs.push(every('affinity_sync', AFFINITY_SYNC_EVERY_MS, () => affinitySync.run(), log));
    affinitySync
      .run()
      .catch((err: unknown) =>
        log.warn(
          { job: 'affinity_sync', reason: err instanceof Error ? err.constructor.name : 'unknown' },
          'job failed',
        ),
      );
  }

  // Announcements (Ruling 411): the SC-9 feed every 5 minutes, plus once at start, so a
  // withdrawn one leaves the bar within minutes. A fixture directory without announcements.json:
  // the bar is simply off.
  const annConfig = config.catalogue.announcements;
  if (
    annConfig !== undefined &&
    !('fixtureDir' in annConfig && !existsSync(join(annConfig.fixtureDir, 'announcements.json')))
  ) {
    const annSync = new AnnouncementsSync({
      pool: db,
      allowShrink: config.catalogue.allowShrink === true, // Ruling 549
      source:
        'url' in annConfig
          ? new HttpAnnouncementsSource({
              url: annConfig.url,
              keys: config.catalogue.http?.keys ?? new Map(),
            })
          : new FixtureAnnouncementsSource(annConfig.fixtureDir, config.nodeEnv),
      log,
    });
    let running: Promise<unknown> | null = null;
    const runAnnSync = (): Promise<unknown> =>
      (running ??= annSync.run().finally(() => {
        running = null;
      }));
    staleFeeds.push('announcements');
    jobs.push(every('announcements_sync', 5 * 60_000, runAnnSync, log));
    runAnnSync().catch((err: unknown) =>
      log.warn(
        {
          job: 'announcements_sync',
          reason: err instanceof Error ? err.constructor.name : 'unknown',
        },
        'job failed',
      ),
    );
  }

  if (staleFeeds.length > 0) {
    const staleWatch = new FeedStaleWatch({ pool: db, log, feeds: staleFeeds });
    jobs.push(every('feed_stale_watch', 15 * 60_000, () => staleWatch.runOnce(), log));
  }

  // GroNext Schemes: the Sales Connect feed every 15 minutes, plus once at start. Absent
  // SCHEMES_FEED_URL (or a fixture directory without schemes.json): schemes are simply off.
  const schemesConfig = config.catalogue.schemes;
  if (
    schemesConfig !== undefined &&
    !('fixtureDir' in schemesConfig && !existsSync(join(schemesConfig.fixtureDir, 'schemes.json')))
  ) {
    const schemesSync = new SchemesSync({
      pool: db,
      source:
        'url' in schemesConfig
          ? new HttpSchemesSource({
              url: schemesConfig.url,
              keys: config.catalogue.http?.keys ?? new Map(),
            })
          : new FixtureSchemesSource(schemesConfig.fixtureDir, config.nodeEnv),
      log,
      allowShrink: config.catalogue.allowShrink === true,
    });
    let running: Promise<unknown> | null = null;
    const runSchemesSync = (): Promise<unknown> =>
      (running ??= schemesSync.run().finally(() => {
        running = null;
      }));
    jobs.push(every('schemes_sync', 15 * 60_000, runSchemesSync, log));
    runSchemesSync().catch((err: unknown) =>
      log.warn(
        { job: 'schemes_sync', reason: err instanceof Error ? err.constructor.name : 'unknown' },
        'job failed',
      ),
    );
  }

  // Settings feed (docs/notify-settings-contract.md): every 5 minutes and once at start. Absent
  // SETTINGS_FEED_URL (or a fixture directory without settings.json): off.
  const settingsConfig = config.catalogue.settings;
  if (
    settingsConfig !== undefined &&
    !(
      'fixtureDir' in settingsConfig &&
      !existsSync(join(settingsConfig.fixtureDir, 'settings.json'))
    )
  ) {
    const settingsSync = new SettingsSync({
      pool: db,
      source:
        'url' in settingsConfig
          ? new HttpSettingsSource({
              url: settingsConfig.url,
              keys: config.catalogue.http?.keys ?? new Map(),
            })
          : new FixtureSettingsSource(settingsConfig.fixtureDir, config.nodeEnv),
      log,
    });
    let runningSettings: Promise<unknown> | null = null;
    const runSettingsSync = (): Promise<unknown> =>
      (runningSettings ??= settingsSync.run().finally(() => {
        runningSettings = null;
      }));
    jobs.push(every('settings_sync', 5 * 60_000, runSettingsSync, log));
    runSettingsSync().catch((err: unknown) =>
      log.warn(
        { job: 'settings_sync', reason: err instanceof Error ? err.constructor.name : 'unknown' },
        'job failed',
      ),
    );
  }

  // Broadcasts feed (docs/notify-settings-contract.md): every 2 minutes and once at start. Absent
  // BROADCASTS_FEED_URL (or a fixture directory without broadcasts.json): off.
  const broadcastsConfig = config.catalogue.broadcasts;
  if (
    broadcastsConfig !== undefined &&
    !(
      'fixtureDir' in broadcastsConfig &&
      !existsSync(join(broadcastsConfig.fixtureDir, 'broadcasts.json'))
    )
  ) {
    const broadcastsSync = new BroadcastsSync({
      pool: db,
      source:
        'url' in broadcastsConfig
          ? new HttpBroadcastsSource({
              url: broadcastsConfig.url,
              keys: config.catalogue.http?.keys ?? new Map(),
            })
          : new FixtureBroadcastsSource(broadcastsConfig.fixtureDir, config.nodeEnv),
      log,
    });
    let runningBroadcasts: Promise<unknown> | null = null;
    const runBroadcastsSync = (): Promise<unknown> =>
      (runningBroadcasts ??= broadcastsSync.run().finally(() => {
        runningBroadcasts = null;
      }));
    jobs.push(every('broadcasts_sync', 2 * 60_000, runBroadcastsSync, log));
    runBroadcastsSync().catch((err: unknown) =>
      log.warn(
        { job: 'broadcasts_sync', reason: err instanceof Error ? err.constructor.name : 'unknown' },
        'job failed',
      ),
    );
  }

  // Contact feed (Ruling 525): every 5 minutes and once at start. The API trusts the reviewer
  // switch for 30 minutes after a good run, so a failing feed turns the reviewer sign-in off.
  const contactConfig = config.catalogue.contact;
  if (
    contactConfig !== undefined &&
    !('fixtureDir' in contactConfig && !existsSync(join(contactConfig.fixtureDir, 'contact.json')))
  ) {
    const contactSync = new ContactSync({
      pool: db,
      source:
        'url' in contactConfig
          ? new HttpContactSource({
              url: contactConfig.url,
              keys: config.catalogue.http?.keys ?? new Map(),
            })
          : new FixtureContactSource(contactConfig.fixtureDir, config.nodeEnv),
      log,
    });
    let running: Promise<unknown> | null = null;
    const runContactSync = (): Promise<unknown> =>
      (running ??= contactSync.run().finally(() => {
        running = null;
      }));
    jobs.push(every('contact_sync', 5 * 60_000, runContactSync, log));
    runContactSync().catch((err: unknown) =>
      log.warn(
        { job: 'contact_sync', reason: err instanceof Error ? err.constructor.name : 'unknown' },
        'job failed',
      ),
    );
  }

  // Notifications (plan 10, Rulings 184-189): derived from what the syncs wrote, every 5 minutes
  // and once at start (always on: the in-app list is part of the pilot). Delivery events only
  // while the delivery source is on (Ruling 92).
  const deriver = new NotificationDeriver({
    pool: db,
    log,
    deliveries: config.deliveries.source !== 'off',
  });
  let deriving: Promise<unknown> | null = null;
  const runDerive = (): Promise<unknown> =>
    (deriving ??= deriver.run().finally(() => {
      deriving = null;
    }));
  jobs.push(
    every('notify_derive', 5 * 60_000, runDerive, log),
    // Ruling 196: notices after 90 days, finished messages after 30.
    dailyAtIst(
      'purge_notifications',
      3,
      30,
      async () => {
        const deleted = await purgeOldNotifications(db, new Date());
        // Ruling 312: push subscriptions of devices not used for 90 days.
        const push = await purgePush(db, new Date());
        log.info(
          { job: 'purge_notifications', ...deleted, pushSubscriptions: push.subscriptions },
          'retention run',
        );
      },
      log,
    ),
  );
  afterFresh.run = runDerive;
  runDerive().catch((err: unknown) =>
    log.warn(
      { job: 'notify_derive', reason: err instanceof Error ? err.constructor.name : 'unknown' },
      'job failed',
    ),
  );

  // Message alerts (Rulings 190-194): only when NOTIFY_WHATSAPP or NOTIFY_EMAIL is on (both off
  // in the read-only pilot; loadConfig refuses meta while PILOT_READ_ONLY and the fake outside
  // development and test).
  const nw = config.notify.whatsapp;
  let fakeNotify: FakeNotifySender | undefined;
  let notifySender: NotifySender | undefined;
  if (nw.mode === 'meta') notifySender = new MetaCloudNotifySender(nw);
  else if (nw.mode === 'fake') notifySender = fakeNotify = new FakeNotifySender(config.nodeEnv);
  // Plan 15 (Rulings 314, 321, 328): push senders, the heartbeat every minute (always, so the
  // API sees "off" too), and the outbox when any channel is on. Push may be on in the pilot (305).
  const push = buildPushSenders(
    config.push,
    config.nodeEnv,
    config.catalogue.http?.photoHosts ?? [],
  );
  const modes = pushModes(config.push);
  const heartbeat = () => writePushHeartbeat(db, new Date(), modes.app, modes.web, modes.publicKey);
  jobs.push(every('push_heartbeat', 60_000, heartbeat, log));
  heartbeat().catch((err: unknown) =>
    log.warn({ job: 'push_heartbeat', ...failureCause(err) }, 'job failed'),
  );
  const pushOn = push.app !== undefined || push.web !== undefined;
  const notifyQueue = notifySender !== undefined || config.notify.email || pushOn;
  if (notifyQueue) {
    const notifyMessages = new NotificationMessages({
      pool: db,
      log,
      deliveries: config.deliveries.source !== 'off',
      ...(notifySender && { sender: notifySender }),
      ...(config.notify.email && { mailer }),
      push: { ...(push.app && { app: push.app }), ...(push.web && { web: push.web }) },
    });
    jobs.push(every('notify_messages', 30_000, () => notifyMessages.runOnce(), log));
  }

  // "Report a problem" (plan 9): the outbox is sent every 30 seconds unless the push is off.
  let fakeIssues: FakeIssueReceiver | undefined;
  if (config.issuePush.mode !== 'off') {
    // loadConfig allows the fake only in development or test.
    let receiver: IssueReceiver;
    if (config.issuePush.mode === 'http')
      receiver = new HttpIssueReceiver({ url: config.issuePush.url, keys: config.issuePush.keys });
    else receiver = fakeIssues = new FakeIssueReceiver(config.nodeEnv);
    const issuePush = new IssuePushJob({ pool: db, receiver, log });
    jobs.push(every('issue_push', 30_000, () => issuePush.runOnce(), log));
  }

  // SC-7 order intake (plan 13, Rulings 256, 261): the outbox every 30 seconds, the status pull
  // every 5 minutes, unless ORDER_PUSH is off (then orders wait in the outbox).
  let fakeOrders: FakeOrderChannel | undefined;
  if (config.orderPush.mode !== 'off') {
    // loadConfig allows the fake only in development or test.
    let channel: OrderChannel & OrderIssueChannel;
    let issuesOn = true;
    if (config.orderPush.mode === 'http') {
      channel = new HttpOrderChannel({
        pushUrl: config.orderPush.url,
        statusUrl: config.orderPush.statusUrl,
        keys: config.orderPush.keys,
        ...(config.orderPush.issueUrls !== undefined && {
          issuePushUrl: config.orderPush.issueUrls.push,
          issueStatusUrl: config.orderPush.issueUrls.status,
        }),
      });
      issuesOn = config.orderPush.issueUrls !== undefined;
    } else channel = fakeOrders = new FakeOrderChannel(config.nodeEnv);
    // Ruling 405: requests for help on an order, on the same channel: the outbox every 30
    // seconds, the status pull every 5 minutes; they wait while their URLs are not set.
    if (issuesOn) {
      const issuePushJob = new OrderIssuePushJob({ pool: db, channel, log });
      const issueStatusJob = new OrderIssueStatusJob({ pool: db, channel, log });
      jobs.push(every('order_issue_push', 30_000, () => issuePushJob.runOnce(), log));
      jobs.push(
        every(
          'order_issue_status',
          ORDER_ISSUE_STATUS_PULL_MINUTES * 60_000,
          () => failedRun(issueStatusJob.runOnce()),
          log,
        ),
      );
    } else log.warn('order help: ORDER_ISSUE_* URLs not set; requests for help wait');
    const orderPush = new OrderPushJob({ pool: db, channel, log });
    const orderStatus = new OrderStatusJob({ pool: db, channel, log });
    jobs.push(every('order_push', 30_000, () => orderPush.runOnce(), log));
    jobs.push(
      every(
        'order_status',
        ORDER_STATUS_PULL_MINUTES * 60_000,
        () => failedRun(orderStatus.runOnce()),
        log,
      ),
    );
  }

  // "Delete my account" (Ruling 502): the outbox every 30 seconds, the status pull every 5
  // minutes (an approval erases the person), unless ACCOUNT_DELETION is off (requests wait).
  let fakeAccountDeletions: FakeAccountDeletionChannel | undefined;
  if (config.accountDeletion.mode !== 'off') {
    // loadConfig allows the fake only in development or test.
    let channel: AccountDeletionChannel;
    if (config.accountDeletion.mode === 'http')
      channel = new HttpAccountDeletionChannel({
        pushUrl: config.accountDeletion.pushUrl,
        statusUrl: config.accountDeletion.statusUrl,
        keys: config.accountDeletion.keys,
      });
    else channel = fakeAccountDeletions = new FakeAccountDeletionChannel(config.nodeEnv);
    const deletionPush = new AccountDeletionPushJob({ pool: db, channel, log });
    const deletionStatus = new AccountDeletionStatusJob({ pool: db, channel, log });
    jobs.push(every('account_deletion_push', 30_000, () => deletionPush.runOnce(), log));
    jobs.push(
      every(
        'account_deletion_status',
        ACCOUNT_DELETION_STATUS_PULL_MINUTES * 60_000,
        () => failedRun(deletionStatus.runOnce()),
        log,
      ),
    );
  } else log.warn('account deletion: ACCOUNT_DELETION is off; requests wait in their outbox');
  // Ruling 549 (finding 6): a request open over 3 days is alerted, channel on or off.
  jobs.push(
    every('account_deletion_waiting', 6 * 60 * 60_000, () => accountDeletionWaiting(db), log),
  );
  accountDeletionWaiting(db).catch((err: unknown) =>
    log.warn({ job: 'account_deletion_waiting', ...failureCause(err) }, 'job failed'),
  );

  // Review 09-12 (web/infra M3): the public certificate's last day, daily at 09:00 IST and once
  // at start; an alert under CERT_ALERT_DAYS (21) days or when it cannot be read.
  if (config.certWatch !== null) {
    const certWatch = new CertWatch({ pool: urgentDb, log, target: config.certWatch });
    jobs.push(dailyAtIst('cert_watch', 9, 0, () => certWatch.runOnce(), log));
    void certWatch.runOnce().catch((err: unknown) => log.error({ err }, 'cert_watch failed'));
  }

  // Push review 09-12 (finding 6): stalled or failing jobs and a late notification queue alert.
  const workerWatch = new WorkerWatch({ pool: urgentDb, log, watch: jobWatch, notifyQueue });
  jobs.push(every('worker_watch', 60_000, () => workerWatch.runOnce(), log));

  const health = buildHealthServer(
    {
      checkJobs: () => jobWatch.stalled().length === 0,
      checkRedis: async () => (await healthRedis.ping()) === 'PONG',
      checkDb: async () => {
        await db.query('SELECT 1');
        return true;
      },
      port: config.healthPort,
    },
    devInboxSource(config, whatsapp),
    config.nodeEnv === 'development' ? fakeIssues : undefined,
    config.nodeEnv === 'development' ? fakeNotify : undefined,
    config.nodeEnv === 'development' ? fakeOrders : undefined,
    config.nodeEnv === 'development' ? push.fakes : undefined,
    config.nodeEnv === 'development' ? fakeAccountDeletions : undefined,
  );
  await health.listen({ host: config.healthHost, port: config.healthPort });
  log.info(
    {
      port: config.healthPort,
      sender: config.otpSender,
      mailer: config.mailer,
      catalogue: config.catalogue.source,
      notify: config.notify.whatsapp.mode,
      notifyEmail: config.notify.email,
      push: { app: config.push.app.mode, web: config.push.web.mode },
    },
    'sync-worker started',
  );

  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'sync-worker stopping');
    try {
      for (const j of jobs) j.stop();
      await otp.stop();
      await provisioning.close();
      await health.close();
      await syncQueue.close();
      await sap.close();
      if (mailer instanceof SmtpMailer) mailer.close();
      await db.end();
      await urgentDb.end();
      redis.disconnect();
      healthRedis.disconnect();
    } catch (err) {
      log.error({ err }, 'error during shutdown');
      process.exitCode = 1;
    }
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  console.error('sync-worker failed to start', err instanceof Error ? err.message : err);
  process.exit(1);
});
