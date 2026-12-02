import { describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import {
  applyCustomDomainToHonke,
  buildCustomDomainHeaders,
  fetchCustomDomainFromHonke,
  removeCustomDomainFromHonke,
  type CustomDomainClientDeps,
  type HonkeSigningKey,
} from './custom-domain-server';

const KEY: HonkeSigningKey = { keyId: 'key_test123', secret: 'test-secret' };
const NOW = 1_800_000_000;

interface CapturedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

function fakeDeps(
  respond: (req: CapturedRequest) => { status: number; json: unknown },
): { deps: CustomDomainClientDeps; captured: CapturedRequest[] } {
  const captured: CapturedRequest[] = [];
  const fetchFn = (async (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ) => {
    const req: CapturedRequest = {
      url,
      method: init?.method ?? 'GET',
      headers: init?.headers ?? {},
      body: init?.body,
    };
    captured.push(req);
    const { status, json } = respond(req);
    return {
      status,
      ok: status >= 200 && status < 300,
      json: async () => json,
    } as Response;
  }) as unknown as typeof fetch;
  return {
    deps: {
      fetchFn,
      resolveKey: async () => KEY,
      nowSeconds: () => NOW,
      baseUrl: 'https://honke.example',
    },
    captured,
  };
}

function expectedSignature(rawBody: string): string {
  return createHmac('sha256', KEY.secret).update(`${NOW}.${rawBody}`).digest('hex');
}

const DOMAIN_JSON = {
  hostname: 'hatsumode.example.jp',
  product: 'hatsumode',
  siteId: 'ev-1',
  status: 'pending',
  ownerUid: 'owner-1',
  apiStatus: null,
  dnsRecords: [],
  lastError: null,
  lastCheckedAt: null,
  verifiedAt: null,
  createdAt: null,
  updatedAt: null,
};

describe('buildCustomDomainHeaders', () => {
  it('signs `${timestamp}.${rawBody}` with the shared secret', () => {
    const headers = buildCustomDomainHeaders(KEY, String(NOW), '{"a":1}');
    expect(headers['X-Event-Key-Id']).toBe(KEY.keyId);
    expect(headers['X-Event-Timestamp']).toBe(String(NOW));
    expect(headers['X-Event-Signature']).toBe(expectedSignature('{"a":1}'));
  });
});

describe('applyCustomDomainToHonke', () => {
  it('POSTs the hatsumode payload with a valid signature', async () => {
    const { deps, captured } = fakeDeps(() => ({
      status: 201,
      json: { domain: DOMAIN_JSON },
    }));
    const result = await applyCustomDomainToHonke(
      { siteId: 'ev-1', hostname: 'hatsumode.example.jp', ownerUid: 'owner-1' },
      deps,
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.domain.hostname).toBe('hatsumode.example.jp');
    expect(captured).toHaveLength(1);
    const req = captured[0];
    expect(req.url).toBe('https://honke.example/api/custom-domains');
    expect(req.method).toBe('POST');
    expect(JSON.parse(req.body ?? '')).toEqual({
      product: 'hatsumode',
      siteId: 'ev-1',
      hostname: 'hatsumode.example.jp',
      ownerUid: 'owner-1',
    });
    expect(req.headers['X-Event-Signature']).toBe(expectedSignature(req.body ?? ''));
  });

  it('passes through honke errors (409 conflict)', async () => {
    const { deps } = fakeDeps(() => ({
      status: 409,
      json: { error: 'このドメインは別のサイトに登録されています' },
    }));
    const result = await applyCustomDomainToHonke(
      { siteId: 'ev-1', hostname: 'hatsumode.example.jp', ownerUid: 'owner-1' },
      deps,
    );
    expect(result).toEqual({
      ok: false,
      status: 409,
      error: 'このドメインは別のサイトに登録されています',
    });
  });
});

describe('fetchCustomDomainFromHonke', () => {
  it('GETs with an empty-body signature and the hostname query', async () => {
    const { deps, captured } = fakeDeps(() => ({
      status: 200,
      json: { domain: { ...DOMAIN_JSON, status: 'active' } },
    }));
    const result = await fetchCustomDomainFromHonke('hatsumode.example.jp', deps);
    expect(result.ok).toBe(true);
    const req = captured[0];
    expect(req.method).toBe('GET');
    expect(req.url).toBe(
      'https://honke.example/api/custom-domains?hostname=hatsumode.example.jp',
    );
    expect(req.body).toBeUndefined();
    expect(req.headers['X-Event-Signature']).toBe(expectedSignature(''));
  });

  it('returns 404 when honke has no such domain', async () => {
    const { deps } = fakeDeps(() => ({
      status: 404,
      json: { error: 'ドメインが見つかりません' },
    }));
    const result = await fetchCustomDomainFromHonke('unknown.example.jp', deps);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(404);
  });
});

describe('removeCustomDomainFromHonke', () => {
  it('DELETEs and reports apiDeleted', async () => {
    const { deps, captured } = fakeDeps(() => ({
      status: 200,
      json: { ok: true, hostname: 'hatsumode.example.jp', status: 'disabled', apiDeleted: true },
    }));
    const result = await removeCustomDomainFromHonke('hatsumode.example.jp', deps);
    expect(result).toEqual({ ok: true, apiDeleted: true });
    const req = captured[0];
    expect(req.method).toBe('DELETE');
    expect(JSON.parse(req.body ?? '')).toEqual({ hostname: 'hatsumode.example.jp' });
    expect(req.headers['X-Event-Signature']).toBe(expectedSignature(req.body ?? ''));
  });
});

describe('unconfigured signing key', () => {
  it('does not call fetch and reports unconfigured', async () => {
    const fetchFn = vi.fn();
    const deps: CustomDomainClientDeps = {
      fetchFn: fetchFn as unknown as typeof fetch,
      resolveKey: async () => null,
      nowSeconds: () => NOW,
      baseUrl: 'https://honke.example',
    };
    const result = await applyCustomDomainToHonke(
      { siteId: 'ev-1', hostname: 'hatsumode.example.jp', ownerUid: 'owner-1' },
      deps,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(503);
      expect(result.unconfigured).toBe(true);
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
