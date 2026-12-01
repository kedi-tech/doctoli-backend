import { afterEach, describe, expect, it, vi } from 'vitest';
import { DevGuardSms, NimbaSms, SmsDeliveryError } from '../../src/integrations/sms.js';
import { env } from '../../src/config/env.js';

const log = { info: vi.fn(), error: vi.fn() };

afterEach(() => vi.unstubAllGlobals());

describe('Nimba SMS', () => {
  it('posts { to: ["224…"], message, sender_name } with Basic auth', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"messageid":"x"}', { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    await new NimbaSms(log).send('620000001', 'DOCTOLI: votre code est 123456.');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${env.SMS_API_URL.replace(/\/+$/, '')}/messages`);
    expect(init.headers.authorization).toBe(`Basic ${env.SMS_API_KEY}`);
    expect(JSON.parse(init.body)).toEqual({ to: ['224620000001'], message: 'DOCTOLI: votre code est 123456.', sender_name: env.SMS_SENDER_NAME });
  });

  it('throws SmsDeliveryError on provider rejection or network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"to":"Aucun numéro valide fourni."}', { status: 400 })));
    await expect(new NimbaSms(log).send('620000001', 'x')).rejects.toBeInstanceOf(SmsDeliveryError);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNRESET')));
    await expect(new NimbaSms(log).send('620000001', 'x')).rejects.toBeInstanceOf(SmsDeliveryError);
  });

  it('outside production only allow-listed numbers reach the real provider', async () => {
    const real = { send: vi.fn().mockResolvedValue(undefined) };
    const fallback = { send: vi.fn().mockResolvedValue(undefined) };
    const guard = new DevGuardSms(real, fallback, new Set(['621234567']));
    await guard.send('621234567', 'a');
    await guard.send('620000001', 'b');
    expect(real.send).toHaveBeenCalledTimes(1);
    expect(fallback.send).toHaveBeenCalledWith('620000001', 'b');
  });
});
