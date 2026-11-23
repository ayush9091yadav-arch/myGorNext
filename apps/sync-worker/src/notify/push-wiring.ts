import { readFileSync } from 'node:fs';
import { ApnsSender } from './apns.js';
import { FcmSender } from './fcm.js';
import { type PushConfig, parseServiceAccount } from './push-config.js';
import { DirectAppPushSender, FakePushSender, type PushSender } from './push-sender.js';
import { VapidWebPushSender } from './web-push.js';

/**
 * Plan 15: the push senders that are on, from the config (loadConfig already refused the fakes
 * outside development and test and checked the key files). The key files are read once, here.
 */
export function buildPushSenders(
  push: PushConfig,
  nodeEnv: string | undefined,
  imageHosts: readonly string[],
): { app?: PushSender; web?: PushSender; fakes: FakePushSender[] } {
  const fakes: FakePushSender[] = [];
  let app: PushSender | undefined;
  let web: PushSender | undefined;
  if (push.app.mode === 'fake') fakes.push((app = new FakePushSender(nodeEnv, 'app')));
  else if (push.app.mode === 'direct') {
    const sa = parseServiceAccount(readFileSync(push.app.fcmServiceAccountFile, 'utf8'));
    if (sa === null) throw new Error('FCM_SERVICE_ACCOUNT_FILE is not a service account');
    const a = push.app.apns;
    app = new DirectAppPushSender(
      new FcmSender({ serviceAccount: sa, imageHosts }),
      new ApnsSender({
        keyPem: readFileSync(a.keyFile, 'utf8'),
        keyId: a.keyId,
        teamId: a.teamId,
        bundleId: a.bundleId,
        env: a.env,
        imageHosts,
      }),
    );
  }
  if (push.web.mode === 'fake') fakes.push((web = new FakePushSender(nodeEnv, 'web')));
  else if (push.web.mode === 'vapid')
    web = new VapidWebPushSender({
      publicKey: push.web.publicKey,
      privateKey: push.web.privateKey,
      subject: push.web.subject,
      allowFake: false,
    });
  return { ...(app && { app }), ...(web && { web }), fakes };
}
