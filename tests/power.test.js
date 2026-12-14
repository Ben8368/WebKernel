import test from 'node:test';
import assert from 'node:assert/strict';
import { acquireLease, powerStatus, registerWatchdog, restorePolicy, scheduleWatchdog, setPolicy } from '../extension/kernel/power.ts';

test('进度只续期当前任务，不复活过期租约，连续保活不超过半小时', t => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const active = acquireLease('active', 240_000);
  const stalled = acquireLease('stalled', 240_000);
  for (let minute = 1; minute < 30; minute++) {
    now = minute * 60_000;
    active.progress();
    assert.equal(powerStatus().leases, minute < 4 ? 2 : 1);
  }
  now = 1_800_000;
  active.progress();
  stalled.progress();
  assert.equal(powerStatus().leases, 0);
});

test('冷启动仅接管已注册的闹钟，策略切换和暂停串行对账', async t => {
  const alarms = new Map(['task', 'other'].map(name => [name, { name, periodInMinutes: 2 }]));
  globalThis.chrome = {
    storage: { local: { get: async () => ({ kernelPower: 'eco' }), set: async () => {} } },
    alarms: {
      getAll: async () => [...alarms.values()], get: async name => alarms.get(name),
      create: async (name, options) => alarms.set(name, { name, ...options }), clear: async name => alarms.delete(name),
    },
  };
  t.after(() => delete globalThis.chrome);
  registerWatchdog('task');
  assert.throws(() => registerWatchdog('task'));
  await restorePolicy();
  assert.equal(powerStatus().watchdogs, 1);
  await setPolicy('performance');
  assert.equal(alarms.get('task').periodInMinutes, 0.5);
  assert.equal(alarms.get('other').periodInMinutes, 2);
  alarms.delete('task');
  await scheduleWatchdog('task', true);
  assert.ok(alarms.has('task'));
  await Promise.all([setPolicy('eco'), scheduleWatchdog('task', false), setPolicy('balanced')]);
  assert.equal(powerStatus().watchdogs, 0);
  assert.deepEqual([...alarms.keys()], ['other']);
});
