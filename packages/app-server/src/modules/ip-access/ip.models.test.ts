import { describe, expect, test } from 'vitest';
import { formatRange, getIpBucket, isIpInRange, isPrivateIp, normalizeIp, parseRange } from './ip.models';

function canonicalize(text: string, ipv6PrefixLength = 64, ipv4PrefixLength = 32) {
  const range = parseRange({ text, ipv4PrefixLength, ipv6PrefixLength });
  return range && formatRange({ range });
}

describe('ip models', () => {
  test('the different writings of an address are the same address', () => {
    expect(normalizeIp({ text: '::ffff:203.0.113.7' })).to.eql('203.0.113.7');
    expect(normalizeIp({ text: '2001:0DB8:0000:0000:0000:0000:0000:0001' })).to.eql('2001:db8::1');
    expect(normalizeIp({ text: ' [2001:db8::1] ' })).to.eql('2001:db8::1');
    expect(normalizeIp({ text: 'fe80::1%eth0' })).to.eql('fe80::1');
    expect(normalizeIp({ text: '::' })).to.eql('::');
    expect(normalizeIp({ text: 'not an ip' })).to.eql(null);
  });

  test('an IPv4 is blocked alone while an IPv6 is blocked with its network', () => {
    expect(canonicalize('203.0.113.7')).to.eql('203.0.113.7');
    expect(canonicalize('2001:db8:1:2:3:4:5:6')).to.eql('2001:db8:1:2::/64');
    expect(canonicalize('2001:db8:1:2:3:4:5:6', 48)).to.eql('2001:db8:1::/48');
  });

  test('a single IPv4 can also stand for its network, unless its own range is given', () => {
    expect(canonicalize('203.0.113.7', 64, 24)).to.eql('203.0.113.0/24');
    expect(canonicalize('203.0.113.7/32', 64, 24)).to.eql('203.0.113.7');
  });

  test('ranges can be given explicitly', () => {
    expect(canonicalize('203.0.113.7/24')).to.eql('203.0.113.0/24');
    expect(canonicalize('2001:db8::1/128')).to.eql('2001:db8::1');
    expect(canonicalize('::ffff:203.0.113.7/120')).to.eql('203.0.113.0/24');
  });

  test('invalid or dangerously large ranges are refused', () => {
    for (const text of ['', 'hello', '1.2.3', '1.2.3.4/33', '1.2.3.4/', '1.2.3.4/a', '1.2.3.4/24/1', '0.0.0.0/0', '::/0', '2001:db8::/129']) {
      expect(canonicalize(text), text).to.eql(null);
    }
  });

  test('an address belongs to a range of its own version only', () => {
    const v4 = parseRange({ text: '203.0.113.0/24' })!;
    const v6 = parseRange({ text: '2001:db8:1:2::/64' })!;

    expect(isIpInRange({ ip: '203.0.113.255', range: v4 })).to.eql(true);
    expect(isIpInRange({ ip: '203.0.114.0', range: v4 })).to.eql(false);
    expect(isIpInRange({ ip: '2001:db8:1:2:ffff::1', range: v6 })).to.eql(true);
    expect(isIpInRange({ ip: '2001:db8:1:3::1', range: v6 })).to.eql(false);
    expect(isIpInRange({ ip: '::cb00:7107', range: v4 })).to.eql(false);
  });

  test('clients are grouped by IPv4 address or IPv6 network', () => {
    expect(getIpBucket({ ip: '203.0.113.7', ipv4PrefixLength: 32, ipv6PrefixLength: 64 })).to.eql('203.0.113.7');
    expect(getIpBucket({ ip: '2001:db8::1', ipv4PrefixLength: 32, ipv6PrefixLength: 64 })).to.eql(getIpBucket({ ip: '2001:db8::2', ipv4PrefixLength: 32, ipv6PrefixLength: 64 }));
  });

  test('private addresses are recognized', () => {
    expect(['127.0.0.1', '10.1.2.3', '172.17.0.1', '192.168.1.1', '::1', 'fd12:3456::1', 'fe80::1'].every(ip => isPrivateIp({ ip }))).to.eql(true);
    expect(['203.0.113.7', '172.32.0.1', '2001:db8::1'].some(ip => isPrivateIp({ ip }))).to.eql(false);
  });
});
