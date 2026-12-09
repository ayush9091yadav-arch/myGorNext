import { describe, expect, it } from 'vitest';
import { FakeMailer } from '../src/notify/mailer.js';
import { FakeWhatsAppSender, MetaCloudWhatsAppSender, SendFailed } from '../src/notify/whatsapp.js';

const TEMPLATES = {
  otp: 'tpl_otp',
  login_alert: 'tpl_login',
  provisioning_notice: 'tpl_prov',
  security_alert: 'tpl_sec',
};

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(status: number, body = '{"messages":[{"id":"wamid.x"}]}') {
  const calls: Call[] = [];
  const fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(body, { status, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

function sender(fetch: typeof globalThis.fetch) {
  return new MetaCloudWhatsAppSender({
    phoneNumberId: '1234567890',
    accessToken: 'test-access-token',
    apiVersion: 'v21.0',
    templates: TEMPLATES,
    language: 'en',
    fetch,
  });
}

describe('MetaCloudWhatsAppSender', () => {
  it('meta sender builds the authentication template with copy-code button', async () => {
    const f = fakeFetch(200);
    await sender(f.fetch).sendAuthCode('+919876543210', '012345');
    expect(f.calls).toHaveLength(1);
    const call = f.calls[0];
    expect(call?.url).toBe('https://graph.facebook.com/v21.0/1234567890/messages');
    expect(call?.init.method).toBe('POST');
    const headers = new Headers(call?.init.headers);
    expect(headers.get('authorization')).toBe('Bearer test-access-token');
    expect(headers.get('content-type')).toBe('application/json');
    const body = JSON.parse(String(call?.init.body)) as Record<string, unknown>;
    expect(body).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '919876543210',
      type: 'template',
      template: {
        name: 'tpl_otp',
        language: { code: 'en' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: '012345' }] },
          {
            type: 'button',
            sub_type: 'url',
            index: '0',
            parameters: [{ type: 'text', text: '012345' }],
          },
        ],
      },
    });
  });

  it('sends other templates with text body parameters', async () => {
    const f = fakeFetch(200);
    await sender(f.fetch).sendTemplate('+919876543210', 'login_alert', [
      'Chrome on Windows',
      '',
      't',
    ]);
    const body = JSON.parse(String(f.calls[0]?.init.body)) as {
      template: { name: string; components: unknown[] };
    };
    expect(body.template.name).toBe('tpl_login');
    expect(body.template.components).toEqual([
      {
        type: 'body',
        parameters: [
          { type: 'text', text: 'Chrome on Windows' },
          // Meta refuses an empty text parameter: an empty value is sent as a dash.
          { type: 'text', text: '-' },
          { type: 'text', text: 't' },
        ],
      },
    ]);
  });

  it('non-2xx throws without leaking the body', async () => {
    const leaky =
      '{"error":{"message":"bad param 01234567 for +919876543210 token test-access-token"}}';
    const f = fakeFetch(400, leaky);
    const err = await sender(f.fetch)
      .sendAuthCode('+919876543210', '012345')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SendFailed);
    const text = `${String(err)} ${JSON.stringify(err)} ${(err as Error).stack ?? ''}`;
    expect((err as SendFailed).status).toBe(400);
    for (const secret of ['012345', '9876543210', 'test-access-token', 'bad param'])
      expect(text).not.toContain(secret);
  });

  it('a network failure throws SendFailed without the request', async () => {
    const fetch = (async () => {
      throw new Error('connect ECONNREFUSED to=+919876543210 code=01234567');
    }) as typeof globalThis.fetch;
    const err = await sender(fetch)
      .sendAuthCode('+919876543210', '012345')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SendFailed);
    const text = `${String(err)} ${JSON.stringify(err)}`;
    expect(text).not.toContain('012345');
    expect(text).not.toContain('9876543210');
  });
});

describe('fakes', () => {
  it('FakeWhatsAppSender records codes and templates in memory', async () => {
    const fake = new FakeWhatsAppSender();
    await fake.sendAuthCode('+919876543210', '012345');
    await fake.sendTemplate('+919876543210', 'security_alert', ['a']);
    expect(fake.messages).toEqual([
      { to: '+919876543210', kind: 'auth_code', code: '012345' },
      { to: '+919876543210', kind: 'template', template: 'security_alert', params: ['a'] },
    ]);
    fake.failWith(new SendFailed(500));
    await expect(fake.sendAuthCode('+919876543210', '1')).rejects.toBeInstanceOf(SendFailed);
    expect(fake.messages).toHaveLength(2);
  });

  it('FakeMailer records mail in memory', async () => {
    const m = new FakeMailer();
    await m.send(['a@example.com'], 'S', 'T');
    expect(m.sent).toEqual([{ to: ['a@example.com'], subject: 'S', text: 'T' }]);
  });

  it('warm(): one GET to graph.facebook.com with no token and no message (sign-in speed)', async () => {
    const f = fakeFetch(400, '{"error":{}}');
    await sender(f.fetch).warm();
    expect(f.calls).toHaveLength(1);
    const call = f.calls[0];
    expect(call?.url).toBe('https://graph.facebook.com/');
    expect(call?.init.method).toBe('GET');
    expect(call?.init.body).toBeUndefined();
    expect(call?.init.redirect).toBe('error');
    expect(new Headers(call?.init.headers).get('authorization')).toBeNull();
    expect(JSON.stringify(call)).not.toContain('test-access-token');
  });

  it('warm() never throws', async () => {
    const failing = (async () => {
      throw new Error('network');
    }) as typeof globalThis.fetch;
    await expect(sender(failing).warm()).resolves.toBeUndefined();
  });
});
