import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocationController } from '../extension/location-check/controller.ts';
import { reconnectChat } from '../extension/location-check/sites.ts';
import { defaults, emptyJob, migrateLegacy } from '../extension/location-check/state.ts';
import { readLocationDefinition } from '../extension/location-check/definition.ts';
import { exportCSV } from '../extension/lib/workflow-data.ts';

const origin = 'https://www.doubao.com';
const chat = { tabId: 4, documentId: 'original-document', url: `${origin}/chat/` };
const core = { coreVersion: '1.0.0', wasmHash: 'f'.repeat(64) };
const results = Array.from({ length: 5 }, (_, index) => ({ index: index + 1, result: '匹配', confidence: '高', reason: '保留的视觉依据' }));
const definition = {
  schemaVersion: 1,
  view: { title: '地点核验', placesLabel: '地点', consent: '确认授权', startLabel: '开始核验', resultsLabel: '结果' },
  workflow: {
    start: ['find-covers', 'read-images', 'open-chat', 'build-prompt', 'prepare-chat', 'submit', 'collect-reply'],
    recover: 'collect-reply', stableReplyReads: 3,
  },
};
const artifact = { entry: { id: 'location-check', version: '1.0.0', manifestSha256: 'a'.repeat(64) } };

test('a signed workflow must preserve send prerequisites and read-only recovery', () => {
  const serialize = source => readLocationDefinition(JSON.stringify(source));
  assert.deepEqual(serialize(definition), definition);
  for (const workflow of [
    { recover: 'submit' },
    { start: ['submit', 'read-images', 'open-chat', 'build-prompt', 'prepare-chat', 'find-covers', 'collect-reply'] },
    { start: ['find-covers', 'read-images', 'open-chat', 'build-prompt', 'prepare-chat', 'submit', 'submit'] },
    { stableReplyReads: 1 },
  ]) {
    assert.throws(() => serialize({ ...definition, workflow: { ...definition.workflow, ...workflow } }));
  }
});

function stored(initial, beforeSave = () => {}) {
  let queue = structuredClone(initial);
  return {
    load: async () => structuredClone(queue),
    save: async next => { beforeSave(next); queue = structuredClone(next); },
  };
}

function fixture(overrides = {}) {
  const adapterArtifacts = {
    'xhs-adapter': { entry: { id: 'xhs-adapter', version: '1.0.0', manifestSha256: 'b'.repeat(64) } },
    'doubao-adapter': { entry: { id: 'doubao-adapter', version: '1.0.0', manifestSha256: 'c'.repeat(64) } },
  };
  return {
    getLocationWorkflow: async (pinned = artifact) => ({ artifact: pinned, definition }),
    getSiteAdapter: async (id, pinned = adapterArtifacts[id]) => ({
      artifact: pinned, adapter: { id, origin: id === 'xhs-adapter' ? 'https://www.xiaohongshu.com' : origin },
    }),
    requireSitePermissions: async () => {},
    assertCoreReady: async expected => { assert.ok(!expected || expected.wasmHash === core.wasmHash); return core; },
    findCovers: async () => Array.from({ length: 5 }, () => ({})),
    resolveSearchDriver: async () => undefined,
    readImage: async () => ({}),
    openChat: async () => ({ chat, release: async () => {}, stopTracking: () => {} }),
    getCorePrompt: async (_place, token, expected) => { assert.deepEqual(expected, core); return token; },
    prepareChat: async () => {},
    sendChat: async () => {},
    reconnectChat: async () => chat,
    readChat: async (_chat, _settings, _adapter, token) => ({ text: `${token}\nEND_${token}`, url: `${origin}/chat/fixture` }),
    parseCoreReply: async (_text, _token, expected) => { assert.deepEqual(expected, core); return results; },
    ...overrides,
  };
}

test('migration retains settings, original tokens and exportable history and flags possible sends', () => {
  const old = { jobs: [
    { ...emptyJob('done', '旧结果'), status: 'done', results },
    { ...emptyJob('sent', '旧发送'), status: 'running', phase: 'sending', token: 'LC01234567890123456789', aiUrl: `${origin}/chat/legacy` },
    { ...emptyJob('upload', '旧上传'), status: 'running', phase: '上传5张图片' },
    emptyJob('pending', '旧队列'),
  ], config: { delay: 15, composer: '.legacy' } };
  const before = structuredClone(old);
  const queue = migrateLegacy(old);
  assert.deepEqual(old, before);
  assert.deepEqual(queue.jobs.map(job => job.status), ['done', 'uncertain', 'review', 'pending']);
  assert.equal(queue.jobs[1].token, old.jobs[1].token);
  assert.equal(queue.jobs[1].aiUrl, old.jobs[1].aiUrl);
  assert.equal(queue.settings.delay, 15);
  assert.equal(queue.settings.composer, '.legacy');
  assert.match(exportCSV(queue.jobs), /保留的视觉依据/);
});

test('legacy recovery binds only the original task token in the live chat document', async t => {
  const legacy = { ...emptyJob('one', '旧地点'), aiTab: 4, aiUrl: chat.url, token: 'LC01234567890123456789' };
  const url = `${origin}/chat/legacy`;
  const expected = { ...chat, url };
  const originalChrome = globalThis.chrome;
  t.after(() => { globalThis.chrome = originalChrome; });
  let reply = { url, text: legacy.token };
  globalThis.chrome = {
    scripting: { async executeScript({ target, args }) {
      assert.equal(target.tabId, legacy.aiTab);
      if (!args.length) return [{ frameId: 0, documentId: chat.documentId, result: url }];
      assert.deepEqual(target.documentIds, [chat.documentId]);
      assert.equal(args[0], 'reply');
      assert.equal(args[2].token, legacy.token);
      return [{ frameId: 0, result: reply }];
    } },
  };
  const signal = new AbortController().signal;
  assert.deepEqual(await reconnectChat(legacy, signal, defaults), expected);
  reply = { url, text: '其他任务' };
  await assert.rejects(reconnectChat(legacy, signal, defaults), /没有原任务编号/);
  reply = { url, text: legacy.token, composerText: legacy.token };
  await assert.rejects(reconnectChat(legacy, signal, defaults), /没有原任务编号/);
  reply = { url: `${origin}/chat/other`, text: legacy.token };
  await assert.rejects(reconnectChat(legacy, signal, defaults), /已离开原核验会话/);
});

test('completed results do not exhaust the location queue, but retry and recovery jobs still use capacity', async () => {
  const completed = Array.from({ length: 500 }, (_, index) => ({
    ...emptyJob(`done-${index}`, `已完成地点 ${index}`), status: 'done', results,
  }));
  const needsAttention = ['failed', 'review', 'uncertain'].map(status => ({
    ...emptyJob(status, status), status,
  }));
  const store = stored({ ...migrateLegacy(), jobs: [...completed, ...needsAttention] });
  const controller = createLocationController(store, async () => {}, fixture());
  const places = Array.from({ length: 497 }, (_, index) => `新地点 ${index}`);
  const added = await controller.command({ type: 'add', places: [...places, ' 已完成地点 0 ', places[0]] });
  assert.deepEqual(added.jobs.slice(0, 500), completed);
  assert.deepEqual(added.jobs.slice(500, 503), needsAttention);
  assert.deepEqual(added.jobs.slice(503).map(job => job.place), places);
  assert.match(exportCSV(added.jobs), /保留的视觉依据/);

  const reopened = createLocationController(store, async () => {}, fixture());
  assert.deepEqual(await reopened.command({ type: 'add', places: [places[0]] }), added);
  await assert.rejects(reopened.command({ type: 'add', places: ['超出上限的地点'] }), /未结任务最多 500 个地点/);
  assert.deepEqual(await reopened.command({ type: 'read' }), added);
});

test('a single background run finishes without a workspace and persists intent before either site effect', async () => {
  const store = stored(migrateLegacy());
  const checkpoints = [];
  const services = fixture({
    prepareChat: async () => { checkpoints.push((await store.load()).jobs[0].phase); },
    sendChat: async () => { checkpoints.push((await store.load()).jobs[0].phase); },
    openChat: async () => ({
      chat,
      release: async address => {
        const [job] = (await store.load()).jobs;
        checkpoints.push([job.status, address]);
      },
      stopTracking: () => {},
    }),
  });
  const controller = createLocationController(store, async () => {}, services);
  await controller.command({ type: 'add', places: ['测试地点', '测试地点'] });
  const starts = await Promise.allSettled([1, 2].map(() => controller.command({ type: 'start', consent: true })));
  assert.equal(starts.filter(result => result.status === 'fulfilled').length, 1);
  // The requesting window has no ongoing connection to the executor.
  await controller.kick();
  assert.deepEqual(checkpoints, ['uploading', 'sending', ['done', `${origin}/chat/fixture`]]);
  const reopened = createLocationController(store, async () => {}, services);
  const { jobs, active } = await reopened.command({ type: 'read' });
  assert.equal(active, null);
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0].results, results);
  assert.equal(jobs[0].aiUrl, `${origin}/chat/fixture`);
  assert.deepEqual(jobs[0].application, artifact.entry);
  assert.deepEqual((await store.load()).appArtifacts, []);
});

test('a recreated worker reads a known reply and holds an ambiguous send for explicit read-only recovery', async () => {
  for (const phase of ['reply', 'sending']) {
    const job = { ...emptyJob('one', '待恢复地点'), status: 'running', phase, chat, core, token: 'LC01234567890123456789', replyUntil: Date.now() + 60_000 };
    const store = stored({ ...migrateLegacy(), jobs: [job], active: { id: 'interrupted' } });
    const services = fixture({
      prepareChat: async () => assert.fail('recovery uploaded again'),
      sendChat: async () => assert.fail('recovery sent again'),
    });
    const restarted = createLocationController(store, async () => {}, services);
    await restarted.kick();
    if (phase === 'sending') {
      assert.equal((await store.load()).jobs[0].status, 'uncertain');
      await restarted.command({ type: 'retry' });
      assert.equal((await store.load()).jobs[0].status, 'uncertain');
      await restarted.command({ type: 'recover', id: job.id });
      await restarted.kick();
    }
    assert.deepEqual((await store.load()).jobs[0].results, results);
    assert.equal((await store.load()).jobs[0].status, 'done');
  }
});

test('recovery preserves a job when the original application package is missing or fails authorization', async () => {
  for (const retained of [false, true]) {
    const original = { ...emptyJob('one', '待恢复地点'), status: 'uncertain', phase: 'reply', chat, core,
      token: 'LC01234567890123456789', application: artifact.entry };
    const store = stored({ ...migrateLegacy(), jobs: [original], appArtifacts: retained ? [artifact] : [] });
    const services = fixture({
      getLocationWorkflow: async pinned => {
        assert.deepEqual(pinned, artifact);
        throw new Error('应用已撤销。');
      },
      reconnectChat: async () => assert.fail('recovery opened a site without the original authorized package'),
      sendChat: async () => assert.fail('recovery sent again'),
    });
    const controller = createLocationController(store, async () => {}, services);
    await controller.command({ type: 'recover', id: original.id });
    await controller.kick();
    const queue = await store.load();
    assert.equal(queue.active, null);
    assert.equal(queue.jobs[0].status, 'uncertain');
    assert.deepEqual(queue.jobs[0].application, original.application);
    assert.deepEqual(queue.appArtifacts, retained ? [artifact] : []);
    assert.match(queue.jobs[0].error, retained ? /已撤销/ : /缺少原任务的签名应用包/);
  }
});

test('a failed send checkpoint blocks the click and a lost click response blocks retry', async () => {
  for (const cannotPersist of [true, false]) {
    const job = emptyJob('one', '异常任务');
    const store = stored({ ...migrateLegacy(), jobs: [job] }, next => {
      if (cannotPersist && next.jobs[0].phase === 'sending') throw new Error('写入失败');
    });
    let clicks = 0;
    const services = fixture({ sendChat: async () => { clicks++; throw new Error('发送后响应丢失'); } });
    const controller = createLocationController(store, async () => {}, services);
    await controller.command({ type: 'start', consent: true });
    await controller.kick();
    await controller.command({ type: 'retry' });
    assert.equal((await store.load()).jobs[0].status, cannotPersist ? 'review' : 'uncertain');
    assert.equal(clicks, cannotPersist ? 0 : 1);
  }
});

test('pausing during upload leaves a review checkpoint and cannot reach send', async () => {
  let failPause = true;
  const store = stored({ ...migrateLegacy(), jobs: [emptyJob('one', '暂停地点')] }, next => {
    if (failPause && !next.active) throw new Error('暂停写入失败');
  });
  let finishUpload;
  const uploadFinished = new Promise(resolve => { finishUpload = resolve; });
  let markUploading;
  const uploading = new Promise(resolve => { markUploading = resolve; });
  let uploadSignal;
  let sends = 0;
  const services = fixture({
    prepareChat: async (_chat, _settings, _adapter, _files, _prompt, _token, signal) => {
      uploadSignal = signal;
      markUploading();
      await uploadFinished;
    },
    sendChat: async () => { sends++; },
  });
  const controller = createLocationController(store, async () => {}, services);
  await controller.command({ type: 'start', consent: true });
  await uploading;
  await assert.rejects(controller.command({ type: 'pause' }), { code: 'STORAGE_WRITE_FAILED', message: /暂停写入失败/ });
  assert.equal(uploadSignal.aborted, false);
  assert.equal((await store.load()).jobs[0].status, 'running');
  failPause = false;
  await controller.command({ type: 'pause' });
  assert.equal((await store.load()).jobs[0].status, 'review');
  assert.equal(uploadSignal.aborted, true);
  finishUpload();
  await controller.kick();
  const { jobs, active, events } = await store.load();
  assert.equal(active, null);
  assert.equal(jobs[0].status, 'review');
  assert.equal(jobs[0].phase, 'uploading');
  assert.equal(jobs[0].errorCode, 'TASK_PAUSED');
  assert.deepEqual(events.at(-1), {
    at: events.at(-1).at, jobId: jobs[0].id, phase: 'uploading', status: 'review', errorCode: 'TASK_PAUSED',
  });
  assert.equal(sends, 0);
});

test('a second completion does not replace an unsaved result from another job', async () => {
  const jobs = ['one', 'two'].map(id => ({
    ...emptyJob(id, id), status: 'uncertain', phase: 'reply', chat, core,
    token: id === 'one' ? 'LC01234567890123456789' : 'LC98765432109876543210',
  }));
  let diskError = true;
  const store = stored({ ...migrateLegacy(), jobs }, next => {
    if (diskError && next.jobs[0].status === 'done') throw new Error('结果写入失败');
  });
  const controller = createLocationController(store, async () => {}, fixture());
  for (const job of jobs) {
    await controller.command({ type: 'recover', id: job.id });
    await controller.kick();
  }
  const before = await store.load();
  assert.deepEqual(before.jobs.map(job => job.status), ['uncertain', 'done']);
  const buffered = await controller.command({ type: 'read' });
  assert.equal(buffered.jobs[0].status, 'historical');
  assert.deepEqual(buffered.jobs[0].results, results);
  diskError = false;
  await controller.command({ type: 'read' });
  assert.deepEqual((await store.load()).jobs.map(job => job.results), [results, results]);
});
