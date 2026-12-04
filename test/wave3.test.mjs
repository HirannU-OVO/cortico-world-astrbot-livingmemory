/** Wave 3 阶段 1：全部使用内存桥与临时状态目录，不连接运行实例。 */
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { LivingMemoryWorld } from '../src/index.ts';
import { LIVINGMEMORY_DEFAULTS } from '../src/config.ts';
import { eventToTurn } from '../src/capture.ts';

const root = mkdtempSync(join(tmpdir(), 'livingmemory-world-wave3-'));
const worlds = [];
let nextDir = 0;
const contract = JSON.parse(readFileSync(new URL('../src/contract.json', import.meta.url), 'utf8'));
const health = {
  ok: true, livingmemory_connected: true, usage_mode: 'qq', memory_share_mode: 'shared',
  default_persona_id: '测试人格', default_session_id: '测试人格:FriendMessage:10000',
};
const manifest = () => ({
  ok: true, schema_version: contract.schema_version, revision: 'wave3',
  tools: Object.values(contract.tools), catalog: Object.values(contract.tools),
});
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const path = new URL(url).pathname;
  const body = JSON.parse(init.body || '{}');
  calls.push({ path, body });
  const responses = {
    '/api/health': health,
    '/api/tools/manifest': manifest(),
    '/api/memory/search': { ok: true, memories: [{ id: 42, content: '小林喜欢看海', score: 0.92, create_time: '2026-11-12' }] },
    '/api/memory/add': { ok: true, memory_id: 43 },
    '/api/memory/memorize': { ok: true, memory_id: 44 },
    '/api/memory/recall': { ok: true, results: [{ id: 42, content: '看海的约定', create_time: '2026-11-12' }], has_more: true, next_cursor: 'timeline:42' },
    '/api/memory/evidence': { ok: true, facts: ['有效事实'], source_messages: [{ role: 'user', content: '保留原文' }], next_cursor: 's:1' },
    '/api/memory/profile': { ok: true, profile_text: '偏好：看海' },
  };
  assert.ok(Object.hasOwn(responses, path), `不允许未模拟的请求 ${path}`);
  return new Response(JSON.stringify(responses[path]), { status: 200 });
};

async function makeWorld(overrides = {}, dataDir = join(root, String(++nextDir))) {
  mkdirSync(dataDir, { recursive: true });
  const ctx = { cfg: { ...LIVINGMEMORY_DEFAULTS, bridgeUrl: 'http://memory.invalid', ...overrides }, dataDir, botDir: dataDir };
  const world = new LivingMemoryWorld(ctx);
  worlds.push(world);
  await world.healthPromise;
  const events = [];
  const deferred = [];
  world.host = {
    log: { info() {}, warn() {}, debug() {} }, isPaused: () => false,
    pushDeferred: (item) => deferred.push(item),
    store: {
      latestCursor: () => events.at(-1)?.cursor || 0,
      range: ({ fromCursor, toCursor }) => events.filter(e => e.cursor >= fromCursor && e.cursor <= toCursor),
    },
  };
  return { world, ctx, events, deferred };
}

after(async () => {
  for (const world of worlds) await world.stop();
  // 删除目标必须是刚创建的、位于系统临时目录下的本次测试根目录。
  assert.equal(dirname(root), resolve(tmpdir()));
  assert.ok(root.startsWith(join(resolve(tmpdir()), 'livingmemory-world-wave3-')));
  rmSync(root, { recursive: true, force: true });
});

test('会话解析遵守显式参数、配置、当前入站、桥端的完整优先级', async () => {
  const { world, ctx } = await makeWorld();
  assert.equal(world.resolveActiveToolSession('  explicit:scope  '), 'explicit:scope');
  ctx.cfg.sessionId = 'configured:scope';
  world.lastCapturedInboundSession = 'aiocqhttp:GroupMessage:20000';
  assert.equal(world.resolveActiveToolSession(), 'configured:scope');
  ctx.cfg.sessionId = '';
  assert.equal(world.resolveActiveToolSession(), '测试人格:GroupMessage:20000');
  world.lastCapturedInboundSession = '';
  world.lastHealth = { ...health, resolved_session_id: 'resolved:scope' };
  assert.equal(world.resolveActiveToolSession(), 'resolved:scope');
  world.lastHealth = { ...health };
  assert.equal(world.resolveActiveToolSession(), health.default_session_id);
  world.recentInboundSession = 'group:unknown';
  assert.equal(world.resolveActiveToolSession(), null, '未识别群聊不能回落默认私聊');
  world.recentInboundSession = '';
  world.lastHealth = { ...health, default_session_id: '' };
  calls.length = 0;
  const search = world.tools().find(t => t.name === 'mem_search');
  assert.match(await search.handler({ query: '看海' }), /缺少会话作用域/);
  assert.equal(calls.length, 0, '缺省会话时不发空串请求');
  world.lastHealth.usage_mode = 'local';
  assert.match(await search.handler({ query: '看海' }), /ID: 42/);
  assert.equal(calls.at(-1).body.session_id, undefined, '纯本地模式允许由桥解析会话');
});

test('关闭自动轮询仍按本轮 QQ 入站补齐搜索、证据、Agentic 与写工具作用域', async () => {
  const { world, events } = await makeWorld({ autoRecall: false, sessionSeedRecall: false, autoCapture: false });
  events.push({ cursor: 1, type: 'qq.message', source: 'pet-brain', origin: 'external', text: '当前话题', meta: { umo: 'aiocqhttp:GroupMessage:20000', sender_id: '30000' } });
  await world.syncManifestTools();
  const tool = name => world.tools().find(t => t.name === name);
  calls.length = 0;
  assert.match(await tool('mem_search').handler({ query: '看海' }), /ID: 42.*11月12日.*92%/);
  assert.match(await tool('mem_evidence').handler({ memory_id: 42, include_source: true, cursor: 's:0' }), /有效事实[\s\S]*保留原文[\s\S]*s:1/);
  const args = { target: 'current_speaker', query: '', start_time: '2026-11-01', end_time: 1795000000, exclude_ids: [41], search_offset: 'timeline:41' };
  assert.match(await tool('mem_recall').handler(args), /ID: 42[\s\S]*还有更多：是[\s\S]*search_offset.*timeline:42/);
  assert.deepEqual(calls.at(-1).body, { ...args, session_id: '测试人格:GroupMessage:20000', persona_id: '测试人格', memory_mode: 'shared', user_id: '30000' });
  await tool('mem_memorize').handler({ content: '明确的长期事实', visibility: 'private', disclosed: false });
  assert.equal(calls.at(-1).body.visibility, 'private');
  assert.equal(calls.at(-1).body.disclosed, false);
  for (const call of calls) assert.equal(call.body.session_id, '测试人格:GroupMessage:20000');
  assert.equal(world.recallTimer, null);
  assert.equal(world.captureTimer, null);

  const fallback = await makeWorld();
  calls.length = 0;
  await fallback.world.tools().find(t => t.name === 'mem_record').handler({ content: '轻量直写备选' });
  assert.equal(calls[0].body.session_id, health.default_session_id, '兜底写工具同样自动补会话');
});

test('describe、动态工具、兜底 schema 一致，运行参数隐藏且不污染桥契约', async () => {
  const { world } = await makeWorld();
  const desc = JSON.parse(readFileSync(new URL('../describe.json', import.meta.url), 'utf8'));
  const before = JSON.stringify(contract);
  for (const raw of Object.values(contract.tools).filter(t => t.name !== 'mem_status')) {
    const dynamic = world.buildDynamicToolDef(raw);
    const declared = desc.tools.find(t => t.name === raw.name);
    assert.deepEqual(dynamic.parameters, declared.parameters, raw.name);
    assert.equal(dynamic.description, declared.description);
    for (const hidden of ['session_id', 'persona_id', 'memory_mode', 'user_id', 'extra_scopes']) {
      assert.equal(Object.hasOwn(dynamic.parameters.properties, hidden), false);
      assert.equal(dynamic.parameters.required.includes(hidden), false);
    }
  }
  assert.equal(JSON.stringify(contract), before, '隐藏 schema 不修改传输契约');
  for (const tool of world.tools()) assert.deepEqual(tool.parameters, desc.tools.find(t => t.name === tool.name).parameters);
  assert.deepEqual(desc.tools.map(t => t.name), ['mem_search', 'mem_record', 'mem_memorize', 'mem_recall', 'mem_evidence', 'mem_forget']);
  const recall = desc.tools.find(t => t.name === 'mem_recall').parameters;
  assert.deepEqual(recall.required, []);
  assert.deepEqual(recall.properties.start_time.type, ['string', 'number']);
  assert.equal(recall.properties.search_offset.type, 'string');
  assert.equal(desc.tools.find(t => t.name === 'mem_memorize').parameters.properties.visibility.default, 'public');
  assert.equal(
    desc.prompts[0].content.replace(/\r\n/g, '\n'),
    readFileSync(new URL('../src/ENV_PROMPT.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n'),
  );
});

test('客户端便捷方法完整透传 ISO 时间、续查游标、可见性与运行会话', async () => {
  const { world } = await makeWorld();
  calls.length = 0;
  await world.client.recall({ target: 'current_speaker', start_time: '2026-11-01', end_time: 1795000000, exclude_ids: [41], search_offset: 'timeline:41' }, health.default_session_id);
  assert.deepEqual(calls.at(-1).body, {
    target: 'current_speaker', start_time: '2026-11-01', end_time: 1795000000, exclude_ids: [41], search_offset: 'timeline:41', session_id: health.default_session_id,
  });
  await world.client.memorize({ content: '私人经历', visibility: 'private', disclosed: false }, health.default_session_id);
  assert.deepEqual(calls.at(-1).body, { content: '私人经历', visibility: 'private', disclosed: false, session_id: health.default_session_id });
  await world.client.evidence({ memory_id: 42, cursor: 's:1' }, health.default_session_id);
  assert.deepEqual(calls.at(-1).body, { memory_id: 42, cursor: 's:1', session_id: health.default_session_id });
});

test('召回投递后保存稳定 ID，重启兼容 live/recent 与空窗口且无需回扫', async () => {
  const { world, ctx } = await makeWorld({ sessionSeedRecall: false });
  world.host.store.latestCursor = () => 37;
  const out = await world.renderLiveRecall(3, ['看海'], health.default_session_id);
  assert.match(out.text, /ID: 42/);
  const statePath = join(ctx.dataDir, 'livingmemory-recall.json');
  assert.deepEqual(JSON.parse(readFileSync(statePath, 'utf8')), { version: 3, cursor: 37, live: ['id:42'] });
  const restart = await makeWorld({ sessionSeedRecall: false }, ctx.dataDir);
  restart.world.host.store.range = () => { assert.fail('有落盘状态时不得回扫'); };
  restart.world.hydrateRecallFingerprints();
  assert.equal(restart.world.recallCursor, 37);
  restart.world.client.search = async () => [{ id: 42, content: '正文已经修改但 ID 稳定' }];
  assert.equal(await restart.world.buildRecallText(['查询'], 3, 350, restart.world.liveRecall, health.default_session_id), null);
  writeFileSync(statePath, JSON.stringify({ version: 3, cursor: 40, live: [] }));
  const empty = await makeWorld({}, ctx.dataDir);
  empty.world.host.store.range = () => { assert.fail('空窗口也必须恢复水位'); };
  empty.world.hydrateRecallFingerprints();
  assert.equal(empty.world.recallCursor, 40);
  writeFileSync(statePath, JSON.stringify({ cursor: 41, recent: ['旧版正文'], seed: [{ id: 0 }] }));
  const legacy = await makeWorld({}, ctx.dataDir);
  assert.equal(legacy.world.loadRecallState(), true);
  assert.deepEqual(legacy.world.liveRecall.keys(), ['text:旧版正文', 'id:0']);
  assert.equal(eventToTurn({ type: 'desktop-pet.message', origin: 'external', text: '- [ID: 42 | 以前·11月12日] 注入的旧事' }), null);
});

test('迁移值对只读宿主配置生效，后续热改值优先，召回和捕获定时器可双向切换', async () => {
  const { world, ctx } = await makeWorld({ autoRecall: false, sessionSeedRecall: false, autoCapture: false });
  ctx.cfg = Object.freeze({ ...ctx.cfg, recallTopK: 20, recallMaxChars: 800, sessionSeedTopK: 0, sessionSeedMaxChars: 0 });
  world.normalizeRecallConfig();
  assert.equal(ctx.cfg.recallTopK, 20, '不写入只读宿主对象');
  assert.equal(world.liveCfg('recallTopK', 3), 3);
  assert.equal(world.liveCfg('recallMaxChars', 350), 350);
  assert.equal(world.liveCfg('sessionSeedTopK', 20), 20);
  assert.equal(world.liveCfg('sessionSeedMaxChars', 400), 400);
  ctx.cfg = { ...ctx.cfg, recallTopK: 7, recallMaxChars: 600 };
  assert.equal(world.liveCfg('recallTopK', 3), 7);
  assert.equal(world.liveCfg('recallMaxChars', 350), 600);
  world.syncRecallCaptureTimers();
  assert.equal(world.recallTimer, null);
  assert.equal(world.captureTimer, null);
  Object.assign(ctx.cfg, { autoRecall: true, autoCapture: true, captureIntervalMs: 10000 });
  world.syncRecallCaptureTimers();
  assert.ok(world.recallTimer);
  const oldCaptureTimer = world.captureTimer;
  ctx.cfg.captureIntervalMs = 20000;
  world.syncRecallCaptureTimers();
  assert.notEqual(world.captureTimer, oldCaptureTimer);
  assert.equal(world.captureTimerInterval, 20000);
  Object.assign(ctx.cfg, { autoRecall: false, autoCapture: false });
  world.syncRecallCaptureTimers();
  assert.equal(world.recallTimer, null);
  assert.equal(world.captureTimer, null);
});

test('群聊响应跳过无归属 self，本地 channel 与后续桌宠发言仍正常捕获', async () => {
  const { world, events } = await makeWorld({ captureMinLength: 2 });
  const sent = [];
  world.client.pushChat = async (turns, sid) => { sent.push({ turns, sid }); return turns.length; };
  events.push(
    { cursor: 1, type: 'qq.message', source: 'pet-brain', origin: 'external', text: '群聊入站', meta: { umo: 'aiocqhttp:GroupMessage:20000' } },
    { cursor: 2, type: 'desktop-pet.self', origin: 'external', text: '群聊期间无归属的旁白', meta: { kind: 'say' } },
    { cursor: 3, type: 'desktop-pet.self', origin: 'external', channel: 'desktop', text: '本地窗口明确的发言', meta: { kind: 'say' } },
    { cursor: 4, type: 'desktop-pet.speech', origin: 'external', text: '本地用户语音' },
    { cursor: 5, type: 'desktop-pet.self', origin: 'external', text: '本地用户的回答', meta: { kind: 'say' } },
  );
  assert.equal(await world.captureIncoming(), 3);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].sid, health.default_session_id);
  assert.deepEqual(sent[0].turns.map(t => t.content), ['本地窗口明确的发言', '本地用户语音', '本地用户的回答']);
});

test('本地首轮投递开场记忆和档案，seed 关闭时只用实时预算，QQ 预取不重复注入', async () => {
  const { world, events, deferred } = await makeWorld();
  events.push({ cursor: 1, type: 'desktop-pet.message', origin: 'external', text: '今天想看海', ts: Date.now() });
  await world.recallTick();
  assert.equal(deferred.length, 1);
  const out = await deferred[0].render();
  assert.match(out.text, /用户档案：[\s\S]*偏好：看海[\s\S]*ID: 42/);
  assert.ok(out.text.length <= 400, '档案与记忆合计遵守开场字数预算');
  assert.equal(world.sessionSeedDone.has(health.default_session_id), true);

  const live = await makeWorld({ sessionSeedRecall: false });
  calls.length = 0;
  assert.ok(await live.world.renderLiveRecall(3, ['看海'], health.default_session_id));
  assert.equal(calls.find(c => c.path.endsWith('/search')).body.limit, 3);
  assert.equal(calls.some(c => c.path.endsWith('/profile')), false);
  const qq = await makeWorld();
  qq.events.push({ cursor: 1, type: 'qq.message', source: 'pet-brain', origin: 'external', text: '已预取 QQ 消息', meta: { umo: 'aiocqhttp:GroupMessage:20000' } });
  calls.length = 0;
  await qq.world.recallTick();
  assert.equal(qq.deferred.length, 0);
  assert.equal(calls.length, 0);
  assert.equal(qq.world.resolveActiveToolSession(), '测试人格:GroupMessage:20000');

  const mixed = await makeWorld();
  mixed.events.push(
    { cursor: 1, type: 'desktop-pet.message', origin: 'external', text: '本地话题', ts: Date.now() },
    { cursor: 2, type: 'qq.message', source: 'pet-brain', origin: 'external', text: '同批 QQ 入站', meta: { umo: 'aiocqhttp:GroupMessage:20000' } },
  );
  await mixed.world.recallTick();
  assert.equal(mixed.deferred.length, 0, '本地前序消息不得向当前 QQ 批排入额外记忆');
  assert.equal(mixed.world.recentInboundSession, '测试人格:GroupMessage:20000');
});

test('旧桥无档案接口时正常回退，超时完成的检索不能占用去重窗口', async () => {
  const { world } = await makeWorld();
  world.client.profile = async () => { throw new Error('HTTP 404'); };
  const out = await world.renderLiveRecall(3, ['看海'], health.default_session_id);
  assert.match(out.text, /ID: 42/);
  assert.equal(out.text.includes('用户档案'), false);
  const slow = await makeWorld({ sessionSeedRecall: false });
  let release;
  slow.world.client.search = () => new Promise(resolve => { release = resolve; });
  const keepAlive = setTimeout(() => {}, 4000);
  try {
    assert.equal(await slow.world.renderLiveRecall(3, ['看海'], health.default_session_id), null);
  } finally {
    clearTimeout(keepAlive);
  }
  release([{ id: 42, content: '超时之后才返回的内容' }]);
  await new Promise(setImmediate);
  assert.deepEqual(slow.world.liveRecall.keys(), []);
  assert.equal(slow.world.sessionSeedDone.size, 0);
});

test('检索期间换会话时丢弃结果，不污染窗口或持久化水位', async () => {
  const { world, ctx } = await makeWorld({ sessionSeedRecall: false });
  let release;
  world.client.search = () => new Promise(resolve => { release = resolve; });
  const pending = world.renderLiveRecall(3, ['旧话题'], health.default_session_id);
  world.recentInboundSession = '测试人格:GroupMessage:20000';
  release([{ id: 42, content: '私聊记忆' }]);
  assert.equal(await pending, null);
  assert.deepEqual(world.liveRecall.keys(), []);
  assert.throws(() => readFileSync(join(ctx.dataDir, 'livingmemory-recall.json')), { code: 'ENOENT' });
});

test('刷新等待真实探测并更新不可用原因，提示词变量只读内存且永不抛错', async () => {
  const { world, ctx } = await makeWorld({ autoRecall: false, sessionSeedRecall: false, autoCapture: false });
  let healthCalls = 0;
  let manifestCalls = 0;
  let release;
  world.client.health = () => { healthCalls++; return new Promise(resolve => { release = resolve; }); };
  world.client.getManifest = async () => {
    manifestCalls++;
    const m = manifest();
    m.tools = m.tools.map(t => t.name === 'mem_evidence' ? { ...t, available: false, reason: '上游证据能力未就绪' } : t);
    m.catalog = m.tools;
    return m;
  };
  const ui = world.webUi();
  const pending = ui.invoke('bridge', 'refresh', []);
  const joined = ui.invoke('bridge', 'refresh', []);
  await Promise.resolve();
  assert.equal(healthCalls, 1);
  release({ ...health, group_memory_read_scope: 'off', group_memory_write_scope: 'allowlist', auto_reflection: false, missing_session_total: 7 });
  const [s, s2] = await Promise.all([pending, joined]);
  assert.equal(manifestCalls, 1);
  assert.equal(s.ok, true);
  assert.equal(s2.missingSessionTotal, 7);
  assert.equal(s.groupMemoryReadScope, 'off');
  assert.equal(s.groupMemoryWriteScope, 'allowlist');
  assert.equal(s.autoReflection, false);
  assert.deepEqual(s.unavailableTools, [{ name: 'mem_evidence', reason: '上游证据能力未就绪' }]);
  assert.equal(s.toolsCount, 5);
  assert.equal(s.captureCursor, 0);
  assert.equal(s.recallTickCursor, 0);
  calls.length = 0;
  assert.match(world.envPromptVars()['livingmemory.autoRecallNote'], /实时召回已关闭.*开场召回已关闭[\s\S]*QQ[\s\S]*mem_search[\s\S]*mem_evidence/);
  assert.equal(calls.length, 0);
  Object.defineProperty(ctx, 'cfg', { get() { throw new Error('暂不可读'); } });
  assert.doesNotThrow(() => world.envPromptVars());
});
