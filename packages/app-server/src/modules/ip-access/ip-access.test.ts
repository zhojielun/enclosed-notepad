import { describe, expect, test } from 'vitest';
import { createSettingsStore } from '../settings/settings';
import { createMemoryStorage } from '../storage/factories/memory.storage';
import { createIpAccess } from './ip-access';

const minutes = (count: number) => new Date(Date.UTC(2030, 0, 1) + count * 60_000);

async function setup(overrides = {}) {
  const { storage } = createMemoryStorage();
  const settingsStore = createSettingsStore({ storage });
  const ipAccess = createIpAccess({ storage, settingsStore });
  await settingsStore.updateSettings({ settings: { autoBanMaxCreations: 3, autoBanWindowMinutes: 10, autoBanDurationMinutes: 60, ...overrides } });

  const create = async (ip: string | undefined, now = minutes(0)): Promise<string> => {
    try {
      await ipAccess.ensureCanCreate({ ip, now });
      return 'created';
    } catch (error) {
      return (error as { code: string }).code;
    }
  };

  return { ipAccess, storage, settingsStore, create };
}

describe('ip access', () => {
  test('a client creating too many notes in a short time is banned for the configured duration', async () => {
    const { create, ipAccess } = await setup();

    for (let i = 0; i < 3; i++) {
      expect(await create('203.0.113.7')).to.eql('created');
    }

    expect(await create('203.0.113.7')).to.eql('ip.banned');
    expect(await create('203.0.113.8')).to.eql('created');
    expect((await ipAccess.getBans({ now: minutes(0) })).bans).toMatchObject([{ range: '203.0.113.7', reason: 'auto' }]);

    expect(await create('203.0.113.7', minutes(59))).to.eql('ip.banned');
    expect(await create('203.0.113.7', minutes(61))).to.eql('created');
  });

  test('creations spread over time do not ban', async () => {
    const { create } = await setup();

    for (let i = 0; i < 12; i++) {
      expect(await create('203.0.113.7', minutes(i * 5))).to.eql('created');
    }
  });

  test('simultaneous creations are all counted', async () => {
    const { create } = await setup();
    const results = await Promise.all(Array.from({ length: 8 }, () => create('203.0.113.7')));

    expect(results.filter(result => result === 'created')).to.have.length(3);
  });

  test('changing address inside an IPv6 network does not avoid the ban', async () => {
    const { create, ipAccess } = await setup();

    for (let i = 1; i <= 3; i++) {
      await create(`2001:db8:1:2::${i}`);
    }

    expect(await create('2001:db8:1:2:aaaa::1')).to.eql('ip.banned');
    expect(await create('2001:db8:1:3::1')).to.eql('created');
    expect((await ipAccess.getBans({ now: minutes(0) })).bans[0]?.range).to.eql('2001:db8:1:2::/64');
  });

  test('the IPv4 addresses of a network are counted and banned together when configured so', async () => {
    const { create, ipAccess } = await setup({ ipv4PrefixLength: 24 });

    for (let i = 1; i <= 3; i++) {
      expect(await create(`203.0.113.${i}`)).to.eql('created');
    }

    expect(await create('203.0.113.4')).to.eql('ip.banned');
    expect(await create('203.0.114.1')).to.eql('created');
    expect((await ipAccess.getBans({ now: minutes(0) })).bans[0]?.range).to.eql('203.0.113.0/24');
  });

  test('private and unknown addresses are never banned automatically, but can be manually', async () => {
    const { create, ipAccess } = await setup();

    for (let i = 0; i < 10; i++) {
      expect(await create('172.17.0.1')).to.eql('created');
      expect(await create(undefined)).to.eql('created');
    }

    await ipAccess.addBan({ range: '172.17.0.1', durationMinutes: null, reason: 'manual' });
    expect(await create('172.17.0.1')).to.eql('ip.banned');
  });

  test('the allowed addresses are never banned, even inside a banned range', async () => {
    const { create, ipAccess } = await setup({ allowedIpRanges: ['203.0.113.7', '2001:db8::/48'] });
    await ipAccess.addBan({ range: '203.0.113.0/24', durationMinutes: null, reason: 'manual' });

    for (let i = 0; i < 5; i++) {
      expect(await create('203.0.113.7')).to.eql('created');
      expect(await create('2001:db8::1')).to.eql('created');
    }

    expect(await create('203.0.113.8')).to.eql('ip.banned');
  });

  test('the automatic ban can be disabled', async () => {
    const { create } = await setup({ isAutoBanEnabled: false });
    const results = await Promise.all(Array.from({ length: 8 }, () => create('203.0.113.7')));

    expect(new Set(results)).to.eql(new Set(['created']));
  });

  test('manual bans survive a restart, and can be lifted', async () => {
    const { ipAccess, storage, settingsStore } = await setup();
    await ipAccess.addBan({ range: '203.0.113.0/24', durationMinutes: null, reason: 'manual' });

    const restarted = createIpAccess({ storage, settingsStore });
    expect(await restarted.getIsBanned({ ip: '203.0.113.99' })).to.eql(true);

    await restarted.removeBan({ range: '203.0.113.0/24' });
    expect(await restarted.getIsBanned({ ip: '203.0.113.99' })).to.eql(false);
  });
});
