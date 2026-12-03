import { describe, expect, it } from 'vitest';
import {
  customDomainDisplayKind,
  isReservedHostname,
  isValidHostname,
  normalizeHostname,
  type CustomDomainInfo,
} from './custom-domain';

describe('normalizeHostname', () => {
  it('trims, lowercases and strips the trailing dot', () => {
    expect(normalizeHostname('  Hatsumode.Example.JP. ')).toBe(
      'hatsumode.example.jp',
    );
  });

  it('strips a port', () => {
    expect(normalizeHostname('example.com:8443')).toBe('example.com');
  });

  it('returns null for empty input', () => {
    expect(normalizeHostname('')).toBeNull();
    expect(normalizeHostname('   ')).toBeNull();
    expect(normalizeHostname(null)).toBeNull();
    expect(normalizeHostname(undefined)).toBeNull();
  });
});

describe('isValidHostname', () => {
  it('accepts ordinary FQDNs', () => {
    expect(isValidHostname('example.com')).toBe(true);
    expect(isValidHostname('hatsumode.example.co.jp')).toBe(true);
    expect(isValidHostname('a-b.example.com')).toBe(true);
  });

  it('rejects names without a dot', () => {
    expect(isValidHostname('example')).toBe(false);
  });

  it('rejects bad labels', () => {
    expect(isValidHostname('-example.com')).toBe(false);
    expect(isValidHostname('example-.com')).toBe(false);
    expect(isValidHostname('exa_mple.com')).toBe(false);
    expect(isValidHostname('example..com')).toBe(false);
    expect(isValidHostname('https://example.com')).toBe(false);
    expect(isValidHostname('example.com/path')).toBe(false);
  });

  it('rejects names over 253 chars', () => {
    const label = 'a'.repeat(63);
    const tooLong = `${label}.${label}.${label}.${label}.com`;
    expect(tooLong.length).toBeGreaterThan(253);
    expect(isValidHostname(tooLong)).toBe(false);
  });
});

describe('isReservedHostname', () => {
  it('reserves push-taro.com and its subdomains', () => {
    expect(isReservedHostname('push-taro.com')).toBe(true);
    expect(isReservedHostname('www.push-taro.com')).toBe(true);
    expect(isReservedHostname('foo.push-taro.com')).toBe(true);
  });

  it('reserves default hosts', () => {
    expect(isReservedHostname('something.hosted.app')).toBe(true);
    expect(isReservedHostname('localhost')).toBe(true);
  });

  it('allows ordinary domains', () => {
    expect(isReservedHostname('example.com')).toBe(false);
    expect(isReservedHostname('push-taro.example.com')).toBe(false);
  });
});

function domain(partial: Partial<CustomDomainInfo>): CustomDomainInfo {
  return {
    hostname: 'example.com',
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
    ...partial,
  };
}

describe('customDomainDisplayKind', () => {
  it('maps active to active', () => {
    expect(customDomainDisplayKind(domain({ status: 'active' }))).toBe('active');
  });

  it('maps disabled to disabled', () => {
    expect(customDomainDisplayKind(domain({ status: 'disabled' }))).toBe(
      'disabled',
    );
  });

  it('maps pending with DNS records to dns-wait', () => {
    expect(
      customDomainDisplayKind(
        domain({
          dnsRecords: [
            { domainName: 'example.com', type: 'A', rdata: '1.2.3.4', requiredAction: 'ADD' },
          ],
        }),
      ),
    ).toBe('dns-wait');
  });

  it('maps pending without records to applying', () => {
    expect(customDomainDisplayKind(domain({}))).toBe('applying');
  });

  it('maps a recorded error to error', () => {
    expect(
      customDomainDisplayKind(domain({ lastError: 'API に失敗しました' })),
    ).toBe('error');
  });
});
