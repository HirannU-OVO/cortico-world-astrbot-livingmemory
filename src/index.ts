/**
 * index.ts - LivingMemory 桌宠极速直连扩展主入口
 * 支持从 Bridge /api/tools/manifest 动态生成全部 mem_* 工具
 */

import type { EventEnvelope, ToolDef, World, WorldHost, WorldLamp, WorldWebUiDecl } from 'cortico/core/types.ts';
import type { Language } from 'cortico/core/language.ts';
import type { WorldContext, WorldDefinition } from 'cortico/world.ts';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  LIVINGMEMORY_CONFIG_GROUPS,
  LIVINGMEMORY_DEFAULTS,
  type LivingMemoryConfig,
} from './config.ts';
import {
  LivingMemoryClient,
  type ChatTurn,
  type LivingMemoryHealth,
  type ManifestToolDef,
  type ManifestResponse,
  type MemorySearchResult,
} from './client.ts';
import { eventToTurn } from './capture.ts';
import { resolveMemoryMode, resolveSessionFromUmo } from './session.ts';
import { EXTENSION_VERSION } from './version.ts';

const ENV_PROMPT_FILE = fileURLToPath(new URL('./ENV_PROMPT.md', import.meta.url));
const LOCAL_TOOLS = JSON.parse(readFileSync(new URL('./contract.json', import.meta.url), 'utf8'))
  .tools as Record<string, ManifestToolDef>;
const RUNTIME_SCOPE_PARAMETERS = new Set(['session_id', 'persona_id', 'memory_mode', 'user_id', 'extra_scopes']);

interface RecallBlock {
  text: string;
  count: number;
  used: number;
  fingerprints: string[];
}

/** 用户正文事件类型：只有这些进检索 query。 */
const USER_MESSAGE_TYPES = new Set([
  'astrbot.message',
  'qq.message',
  'desktop-pet.message',
  'desktop-pet.speech',
]);

/**
 * 把 mem_search 的入参整理成一句可读的「关键词」标签。
 * queries 有值就拼多段（用 + 连接），否则用单段 query；都为空返回空串。
 */
function describeQueryLabel(args: Record<string, any>): string {
  const segs = Array.isArray(args?.queries)
    ? (args.queries as unknown[]).map((q) => String(q ?? '').trim()).filter((q) => q.length > 0)
    : [];
  if (segs.length) return segs.slice(0, 4).join(' + ');
  return String(args?.query ?? '').trim();
}

/** 近期已投递的稳定记忆 ID（旧桥回落正文前缀）。 */
class RecentRecallWindow {
  private capacity: number;
  private readonly order: string[] = [];
  private readonly seen = new Set<string>();

  /**
   * @param capacity 窗口容量
   * @param floor    容量下限：必须不小于该批次单轮条数，
   *                 否则同一轮注入的条目会把自己挤出窗口，去重当场失效
   */
  constructor({ capacity = 15, floor = 3 }: { capacity?: number; floor?: number } = {}) {
    this.capacity = Math.max(capacity, floor, 1);
  }

  has(key: string): boolean {
    return this.seen.has(key);
  }

  add(key: string): void {
    if (!key || this.seen.has(key)) return;
    this.seen.add(key);
    this.order.push(key);
    while (this.order.length > this.capacity) {
      const removed = this.order.shift();
      if (removed) this.seen.delete(removed);
    }
  }

  get size(): number {
    return this.order.length;
  }

  keys(): string[] {
    return [...this.order];
  }

  /** 清空窗口；上下文重建后旧注入已消失，重新开账。 */
  clear(): void {
    this.order.length = 0;
    this.seen.clear();
  }

  /** 调整容量并裁剪多余条目；面板热更新用。 */
  setCapacity(next: number): void {
    const target = Math.max(1, Math.floor(next));
    while (this.order.length > target) {
      const removed = this.order.shift();
      if (removed) this.seen.delete(removed);
    }
    this.capacity = target;
  }

  get currentCapacity(): number {
    return this.capacity;
  }
}

/** 记忆发生时间标签；超过一周加「以前·」前缀，让模型自己判断新旧。 */
function formatDateTag(raw: unknown): string {
  const text = String(raw ?? '').trim();
  const value = text && !/^\d+(?:\.\d+)?$/.test(text) ? new Date(text).getTime() : Number(raw ?? 0);
  if (!Number.isFinite(value) || value <= 0) return '';
  const ms = value > 1e11 ? value : value * 1000;
  const when = new Date(ms);
  if (Number.isNaN(when.getTime())) return '';
  const dayLabel = `${when.getMonth() + 1}月${when.getDate()}日`;
  const ageDays = (Date.now() - ms) / 86400000;
  return ageDays > 7 ? `以前·${dayLabel}` : dayLabel;
}

/** 从事件批里挑出用户正文，过滤 internal、自身 recall、已由输入通道写入的入站消息与系统通知。 */
function pickUserTexts(events: unknown[], matchUmo = ''): string[] {
  const texts: string[] = [];
  for (const raw of events) {
    const e = raw as {
      type?: string;
      source?: string;
      origin?: string;
      text?: string;
      meta?: Record<string, unknown>;
    };
    if (!e || e.origin === 'internal') continue;
    if ((e.meta as any)?.noCapture === true) continue;
    if (e.source === 'pet-brain' || (e.meta as any)?.mount === 'cortico-world-pet-brain') continue;
    if (!e.type || !USER_MESSAGE_TYPES.has(e.type)) continue;
    if (matchUmo) {
      const evUmo = typeof (e.meta as any)?.umo === 'string' ? String((e.meta as any).umo).trim() : '';
      if (evUmo !== matchUmo) continue;
    }
    const body =
      String((e.meta as any)?.body || (e.meta as any)?.text || e.text || '').trim();
    // 剥离注入的【相关记忆】/【长期记忆】、群聊上下文、回复提示与【QQ...】头部，避免用旧记忆当查询词
    const cleaned = body
      .replace(/\[群聊上下文\s*·\s*[^\]]*\][\s\S]*?\[\/群聊上下文\]\s*/gu, '')
      .replace(/\n*\s*【(?:相关记忆|长期记忆)】[\s\S]*$/u, '')
      .replace(/\n*\s*【LivingMemory\s+(?:记忆检索结果|记忆召回|记忆证据|桥接状态)[^\n]*】[\s\S]*$/u, '')
      .replace(/\n?[（(](?:回(?:这条)?用|回[：:]|主动搭话[：:])[^\n]*$/u, '')
      .replace(/^【QQ[^】]*】\s*/u, '')
      .trim();
    if (
      cleaned.length >= 2 &&
      !/^-\s*\[ID:\s*[^\]]+\]/.test(cleaned) &&
      !/^-\s*\[(?:20\d{2}-\d{2}-\d{2}\b|(?:以前·)?\d{1,2}月\d{1,2}日\])/.test(cleaned) &&
      !/^用户档案[：:]/.test(cleaned) &&
      !/^\[(?:system|唤醒器|应用更新|群聊上下文\b)/i.test(cleaned)
    ) {
      texts.push(cleaned);
    }
  }
  return texts;
}

export class LivingMemoryWorld implements World {
  readonly id = 'livingmemory';
  private host: WorldHost | null = null;
  private client: LivingMemoryClient;
  private captureTimer: ReturnType<typeof setInterval> | null = null;
  private captureTimerInterval = 0;
  /** 独立的召回轮询：与自动收集解耦 */
  private recallTimer: ReturnType<typeof setInterval> | null = null;
  /** 召回轮询自己的游标 */
  private lastRecallTickCursor = 0;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private lastCursor = 0;
  /** 连续推送失败次数：超过阈值才跳过这一批，避免桥长时间不可用时永久卡住。 */
  private pushFailStreak = 0;
  /**
   * 已投过的记忆正文（LRU 8）。
   * 容量保持较小，使旧条目能周期性滑出、后续轮次仍可命中；
   * floor 只做「不小于单轮条数」的保护，不按开场批条数撑大窗口。
   */
  private readonly liveRecall = new RecentRecallWindow({ capacity: 8, floor: 5 });
  /** 预热阶段算好的开场召回文本；第一批直接带上，不再现检索 */
  private warmRecallText = '';
  /** 实时召回已消费到的事件水位 */
  private lastHandledCursor = 0;
  /** 是否已恢复过投递状态 */
  private recallHydrated = false;
  /** 已认到的事件水位；重启后只补扫这之后的部分 */
  private recallCursor = 0;
  /** 每个会话各自是否已投过开场宽口径批次 */
  private sessionSeedDone = new Set<string>();
  /** 最近一批进来的会话；render 时与排块会话比对，不一致就丢弃 */
  private recentInboundSession = '';
  /** 捕获流最近一次观察到的入站会话（含输入通道预写消息），用于防止 desktop-pet.self 串线到私聊 */
  private lastCapturedInboundSession = '';
  private lastCapturedChannel: 'desktop' | 'qq' | '' = '';
  private readonly recallConfigOverrides = new Map<keyof LivingMemoryConfig, { source: unknown; value: unknown }>();
  private recentInboundCursor = 0;
  private recentInboundUserId = '';
  private liveRecallEpoch = 0;
  /** 最近一次会话边界：启动首批 / handoff 首批 / 正常批次 */
  private batchBoundaryReason: 'startup' | 'handoff' | 'none' = 'startup';
  private personaMismatchWarned = false;
  private petPersonaWarned = false;
  private missingSessionWarned = false;
  private captureWaitLogged = false;
  private recallWaitLogged = false;
  private healthResumeLogged = false;
  private legacySessionWarned = false;
  private configKeyPresence = { memoryMode: false, sessionId: false };
  /** 投递状态落盘位置：跨重启复用，避免每次冷启动全表扫事件流。
   *  放 ctx.dataDir 下，不再写用户主目录的 ~/.coopanion/（认证 issue #948 的建议，2026-11-16）。
   *  用 getter 而不是字段：字段初始化早于构造函数里的 this.ctx = ctx。 */
  private get recallStatePath(): string {
    return join(this.ctx.dataDir, 'livingmemory-recall.json');
  }
  private readonly cfg: LivingMemoryConfig;
  private readonly ctx: WorldContext<LivingMemoryConfig>;

  /** 运行态健康与能力缓存：供 webUi 同步渲染面板，不阻塞页面加载 */
  private lastHealth: LivingMemoryHealth | null = null;
  private lastError: string | null = null;
  private probeCount = 0;
  private isProbing = false;
  private healthPromise: Promise<LivingMemoryHealth | null> | null = null;

  /** 动态工具集合与清单状态 */
  private activeTools: ToolDef[] = [];
  private manifestRevision = '';
  private manifestCatalog: ManifestToolDef[] = [];
  private syncManifestPromise: Promise<void> | null = null;

  constructor(ctx: WorldContext<LivingMemoryConfig>) {
    this.ctx = ctx;
    this.cfg = { ...LIVINGMEMORY_DEFAULTS, ...(ctx.cfg || {}) };
    this.client = new LivingMemoryClient(this.cfg);
    this.refreshConfigKeyPresence();

    // 默认工具初始化兜底
    this.activeTools = this.fallbackTools();

    // 实例初始化时立即启动首次异步探测，预热健康缓存
    void this.probeHealth();
  }

  /**
   * 异步探测桥接服务状态并更新缓存
   */
  async probeHealth(): Promise<LivingMemoryHealth | null> {
    if (this.healthPromise) return this.healthPromise;
    this.isProbing = true;
    this.healthPromise = Promise.resolve().then(async () => {
      try {
        const health = await this.client.health();
        this.refreshConfigKeyPresence();
        const wasUnknown = this.lastHealth === null;
        this.lastHealth = health;
        if (wasUnknown && (this.captureWaitLogged || this.recallWaitLogged) && !this.healthResumeLogged) {
          this.healthResumeLogged = true;
          this.captureWaitLogged = false;
          this.recallWaitLogged = false;
          this.host?.log?.info?.('[LivingMemory] 桥已探测到，恢复写入与召回');
        }
        this.lastError = null;
        this.probeCount++;
        return health;
      } catch (err: any) {
        this.lastHealth = null;
        this.healthResumeLogged = false;
        this.lastError = err?.message || String(err);
        this.probeCount++;
        return null;
      } finally {
        this.isProbing = false;
        this.healthPromise = null;
      }
    });
    return this.healthPromise;
  }

  /** 直接读部署 config.json，判断用户配置里是否真的写过这个键。 */
  private refreshConfigKeyPresence(): void {
    try {
      const raw = JSON.parse(
        readFileSync(join(this.ctx.botDir, 'config.json'), 'utf8'),
      ) as Record<string, any>;
      const section = raw?.worlds?.livingmemory ?? {};
      this.configKeyPresence = {
        memoryMode: Object.prototype.hasOwnProperty.call(section, 'memoryMode'),
        sessionId: Object.prototype.hasOwnProperty.call(section, 'sessionId'),
      };
    } catch {
      // 读不到就按新用户默认处理；行为仍是桥默认 + umo。
    }
  }

  /** 当前桌宠记忆模式（面板中文值归一成协议值）。 */
  private memoryMode(): 'shared' | 'pet_only' {
    return resolveMemoryMode(
      this.configKeyPresence.memoryMode,
      this.liveCfg('memoryMode', 'shared'),
      this.lastHealth?.memory_share_mode,
    );
  }

  /** 桥端人格前缀：共用用 default，单独用 pet_persona，缺失回落并只警告一次。 */
  private bridgePersona(mode = this.memoryMode()): string {
    const h = this.lastHealth;
    const configured = String(this.liveCfg('personaId', '') || '').trim();
    if (mode === 'pet_only') {
      const pet = String(h?.pet_persona_id || '').trim();
      if (pet) return pet;
      if (!this.petPersonaWarned) {
        this.petPersonaWarned = true;
        this.host?.log?.warn?.(
          '[LivingMemory] pet_persona_id 为空，桌宠单独记忆回落桥默认人格',
        );
      }
    }
    const bridgePersona = String(h?.default_persona_id || '').trim();
    if (
      mode === 'shared' &&
      configured &&
      bridgePersona &&
      configured !== bridgePersona &&
      !this.personaMismatchWarned
    ) {
      this.personaMismatchWarned = true;
      this.host?.log?.warn?.(
        `[LivingMemory] 配置人格 ${configured} 与桥默认人格 ${bridgePersona} 不一致，已使用桥默认人格`,
      );
    }
    return bridgePersona || configured;
  }

  /** 从单条事件提取入站会话标识（含输入通道预写消息，仅用于活跃会话追踪与防串线，不触发写入）。 */
  private observeInboundSession(event: EventEnvelope): string | null {
    if (event.origin === 'internal') return null;
    const meta = (event.meta || {}) as Record<string, unknown>;
    const type = event.type || '';
    if (type === 'qq.message' || type === 'astrbot.message') {
      if (meta.notice === true) return null;
      const postType = typeof meta.post_type === 'string' ? meta.post_type.trim().toLowerCase() : '';
      if (postType && postType !== 'message') return null;
      const umo = typeof meta.umo === 'string' ? meta.umo.trim() : '';
      if (umo) {
        const resolved = resolveSessionFromUmo(umo, this.bridgePersona());
        if (resolved) return resolved;
        if (umo.includes('GroupMessage')) return 'group:unknown';
        return null;
      }
      if (meta.message_type === 'group' || meta.group_id) return 'group:unknown';
      return null;
    }
    if (type === 'desktop-pet.message' || type === 'desktop-pet.speech') {
      return this.resolveSession(undefined) || 'desktop:local';
    }
    return null;
  }

  /**
   * 统一解析主动工具使用的会话。
   * 工具 schema 不再要求模型填写 session_id；运行时按当前对话上下文补齐。
   */
  private resolveActiveToolSession(explicitArg?: unknown): string | null {
    this.refreshActiveInbound();
    const explicit = typeof explicitArg === 'string' ? explicitArg.trim() : '';
    if (explicit) return explicit;

    const configured = String(this.liveCfg('sessionId', '') || '').trim();
    if (configured) return configured;

    const inbound = String(this.recentInboundSession || this.lastCapturedInboundSession || '').trim();
    if (inbound) {
      // 无法识别的群聊不能回落到默认私聊；标记本身也不是可发送的 session。
      if (inbound === 'group:unknown') return null;
      if (inbound !== 'desktop:local') {
        return this.resolveSession(inbound, { allowDefaultFallback: false }) || inbound;
      }
    }

    const healthSession = String(
      this.lastHealth?.resolved_session_id || this.lastHealth?.default_session_id || '',
    ).trim();
    return healthSession || null;
  }

  /** 两个自动开关都关闭时，主动工具仍从事件流取得本轮会话和说话人。 */
  private refreshActiveInbound(): void {
    const store = this.host?.store;
    const latest = store?.latestCursor?.() ?? 0;
    if (!store?.range || latest <= this.recentInboundCursor) return;
    try {
      const events = store.range({ fromCursor: Math.max(this.recentInboundCursor + 1, latest - 2000), toCursor: latest }) ?? [];
      for (const event of events) this.rememberInboundSession(event);
      this.recentInboundCursor = latest;
    } catch { /* 暂时无法读事件流时保留已有作用域。 */ }
  }

  private rememberInboundSession(event: EventEnvelope): string | null {
    const session = this.observeInboundSession(event);
    if (!session) return null;
    const cursor = Number((event as any).cursor) || 0;
    if (cursor && cursor < this.recentInboundCursor) return session;
    const meta = (event.meta || {}) as Record<string, any>;
    this.recentInboundSession = session;
    this.recentInboundUserId = String(meta.sender_id || meta.senderId || meta.user_id || meta.sender?.id || meta.sender?.user_id || '').trim();
    if (cursor) this.recentInboundCursor = cursor;
    return session;
  }

  /** 会话：事件 umo 优先；无 umo 时才用显式配置；最后按需回落桥默认。 */
  private resolveSession(
    umo: string | null | undefined,
    opts?: { allowDefaultFallback?: boolean },
  ): string | null {
    const fromEvent = resolveSessionFromUmo(umo, this.bridgePersona());
    if (fromEvent) return fromEvent;
    if (umo) return null;
    const explicit = String(this.liveCfg('sessionId', '') || '').trim();
    if (explicit) {
      if (!this.legacySessionWarned) {
        this.legacySessionWarned = true;
        this.host?.log?.info?.(
          '[LivingMemory] 检测到旧 sessionId，启用旧配置兼容模式（无 umo 时使用显式会话）',
        );
      }
      return explicit;
    }
    if (opts?.allowDefaultFallback === false) return null;
    const fallback = String(this.lastHealth?.default_session_id || '').trim();
    if (fallback) return fallback;
    if (!this.missingSessionWarned) {
      this.missingSessionWarned = true;
      this.host?.log?.warn?.(
        '[LivingMemory] 无法确定会话：事件无 umo，桥也未提供 default_session_id',
      );
    }
    return null;
  }

  /**
   * 从 Bridge /api/tools/manifest 同步动态工具面
   */
  async syncManifestTools(): Promise<void> {
    if (this.syncManifestPromise) {
      return this.syncManifestPromise;
    }

    this.syncManifestPromise = (async () => {
      try {
        const manifest: ManifestResponse = await this.client.getManifest();
        if (!manifest || !manifest.ok) {
          return;
        }

        // 校验 schema 契约版本
        if (manifest.schema_version !== 'coopanion.memory-bridge.v1') {
          this.lastError = `schema_mismatch: 桥端协议版本 (${manifest.schema_version}) 与桌宠不匹配`;
          this.host?.log?.warn?.(`[LivingMemory] ${this.lastError}`);
          this.activeTools = this.fallbackTools();
          return;
        }

        this.manifestCatalog = manifest.catalog || [];
        // 若 revision 产生变化则重建动态工具表（热更新）
        if (manifest.revision && manifest.revision !== this.manifestRevision) {
          this.manifestRevision = manifest.revision;

          const dynamicTools: ToolDef[] = [];
          for (const tool of manifest.tools || []) {
            // 状态诊断通过 WebUI 与 /api/health 展示，不占用每轮 LLM schema。
            if (tool.name === 'mem_status') continue;
            if (tool.available === false) continue;
            dynamicTools.push(this.buildDynamicToolDef(tool));
          }

          if (dynamicTools.length > 0) {
            this.activeTools = dynamicTools;
            this.host?.log?.info?.(
              `[LivingMemory] 动态工具集已热更新 (rev: ${manifest.revision}, 可用工具数: ${dynamicTools.length}: ${dynamicTools.map((t) => t.name).join(', ')})`,
            );
          } else {
            // 上游 pending 时保持最小工具集兜底
            this.activeTools = this.fallbackTools();
          }
        }
      } catch (err: any) {
        // 失败时保持现有工具集或最小读写入口兜底
        if (!this.activeTools.length) {
          this.activeTools = this.fallbackTools();
        }
      } finally {
        this.syncManifestPromise = null;
      }
    })();

    return this.syncManifestPromise;
  }

  /**
   * 根据 ManifestToolDef 动态生成标准 ToolDef
   */
  private buildDynamicToolDef(tool: ManifestToolDef): ToolDef {
    return {
      name: tool.name,
      description: tool.description,
      parameters: this.hideRuntimeScopeParameters(tool.parameters),
      tags: tool.tags || (tool.http_method.toUpperCase() === 'GET' ? ['read'] : ['write']),
      handler: async (args: Record<string, any>) => {
        return await this.handleDynamicTool(tool, args);
      },
    };
  }

  /** 会话/人格由运行时根据当前事件注入，避免模型在 schema 中猜跨会话作用域。 */
  private hideRuntimeScopeParameters(parameters: Record<string, any>): Record<string, any> {
    const schema = JSON.parse(JSON.stringify(parameters || {}));
    if (schema.properties) {
      for (const key of RUNTIME_SCOPE_PARAMETERS) delete schema.properties[key];
    }
    if (Array.isArray(schema.required)) {
      schema.required = schema.required.filter((key: string) => !RUNTIME_SCOPE_PARAMETERS.has(key));
    }
    return schema;
  }

  /**
   * 动态工具执行分发与回执结构化
   */
  private async handleDynamicTool(tool: ManifestToolDef, args: Record<string, any>): Promise<string> {
    try {
      const input = args && typeof args === 'object' ? args : {};
      const activeSession = this.resolveActiveToolSession(input.session_id);
      const needsSession = tool.http_method.toUpperCase() !== 'GET' && tool.name !== 'mem_status';
      if (needsSession && !activeSession && this.lastHealth?.usage_mode !== 'local') {
        return '⚠ 缺少会话作用域 (session_id)：请先发送一条桌宠或 QQ 消息后再调用记忆工具。';
      }
      if (tool.name === 'mem_search' && !describeQueryLabel(input)) return '⚠ 错误：query 与 queries 至少提供一个。';
      const toolArgs = { ...input };
      delete toolArgs.session_id;
      if (activeSession) toolArgs.session_id = activeSession;
      const properties = tool.parameters?.properties || {};
      if (properties.persona_id) {
        delete toolArgs.persona_id;
        const persona = this.bridgePersona();
        if (persona) toolArgs.persona_id = persona;
      }
      if (properties.memory_mode) toolArgs.memory_mode = this.memoryMode();
      if (properties.user_id && !toolArgs.user_id && this.recentInboundSession === activeSession && this.recentInboundUserId) {
        toolArgs.user_id = this.recentInboundUserId;
      }
      const res = await this.client.callTool(
        tool.name,
        tool.endpoint,
        tool.http_method,
        toolArgs,
        activeSession || '',
      );

      // 针对各工具进行人性化输出格式化
      if (res?.code === 'missing_session') {
        return `⚠ 缺少会话作用域 (session_id)：${res.warning || '调用方未提供 session'}`;
      }

      if (tool.name === 'mem_search') {
        // 多段检索：queries 优先，缺省回落到单段 query；两者都没有才算空
        const label = describeQueryLabel(args);
        const results = res.memories || res.results || [];
        if (!results.length) {
          return label
            ? `未检索到与「${label}」相关的长期记忆。`
            : '未检索到相关的长期记忆。';
        }
        const lines = results.map((r: any, i: number) => {
          const scorePct = Math.round((r.score || 0) * 100);
          const id = r.id !== undefined && r.id !== null ? `ID: ${r.id} | ` : '';
          const tag = formatDateTag(r.create_time ?? r.metadata?.create_time);
          const when = tag ? `${tag} | ` : '';
          return `${i + 1}. [${id}${when}相关度 ${scorePct}%] ${r.content}`;
        });
        const head = label
          ? `【LivingMemory 记忆检索结果（关键词：${label}）】`
          : '【LivingMemory 记忆检索结果】';
        return `${head}\n${lines.join('\n')}`;
      }

      if (tool.name === 'mem_record') {
        return `OK 已成功将该记忆沉淀至 LivingMemory（记录编号 ID: ${res.memory_id}）。`;
      }

      if (tool.name === 'mem_memorize') {
        const topics = res.topics && res.topics.length ? `，主题: ${res.topics.join('、')}` : '';
        return `OK 深度记忆已结构化沉淀至 LivingMemory（记录编号 ID: ${res.memory_id}${topics}）。`;
      }

      if (tool.name === 'mem_recall') {
        const query = String(input.query || '').trim();
        const results = res.results || [];
        const lines = results.map((r: any, i: number) => {
          const tag = formatDateTag(r.create_time ?? r.metadata?.create_time);
          let line = `${i + 1}. [ID: ${r.id}${tag ? ` | ${tag}` : ''}] ${r.content}`;
          if (r.source_messages?.length) line += '\n保留原文:\n' + r.source_messages.map((m: any) => `[${m.role}] ${m.content}`).join('\n');
          return line;
        });
        const label = query || (input.target === 'current_speaker' ? '当前说话人的经历' : '当前会话');
        let text = results.length
          ? `【LivingMemory 记忆召回（关键词：${label}，共 ${results.length} 条）】\n${lines.join('\n')}`
          : `未检索到与「${label}」相关的长期记忆。`;
        if (res.status === 'identity_unavailable') text += '\n⚠ 无法识别当前说话人，请先发送一条包含说话人信息的消息。';
        if (res.message) text += `\n${res.message}`;
        if (typeof res.has_more === 'boolean') text += `\n还有更多：${res.has_more ? '是' : '否'}`;
        if (res.next_cursor) text += `\n续查时将 search_offset 原样设为：${res.next_cursor}`;
        return text;
      }

      if (tool.name === 'mem_evidence') {
        const facts = (res.facts || []).map((f: any, i: number) => `${i + 1}. ${f}`).join('\n');
        let text = `【LivingMemory 记忆证据 (ID: ${args.memory_id})】\n事实列表:\n${facts || '暂无结构化事实'}`;
        if (res.source_messages && res.source_messages.length) {
          text += `\n保留原文:\n` + res.source_messages.map((m: any) => `[${m.role}] ${m.content}`).join('\n');
        }
        if (res.next_cursor) {
          text += `\n(续读游标: ${res.next_cursor})`;
        }
        return text;
      }

      if (tool.name === 'mem_forget') {
        const ids = (res.memory_ids || []).join(', ');
        return `OK 成功将 ${res.archived_count} 条记忆安全归档（IDs: ${ids}）。管理员可从 WebUI 随时恢复。`;
      }

      if (tool.name === 'mem_status') {
        return this.formatStatus(res);
      }

      return JSON.stringify(res, null, 2);
    } catch (err: any) {
      const code = err?.code;
      if (code === 'missing_session') return '⚠ 缺少会话作用域 (session_id)：请先发送一条桌宠或 QQ 消息后再调用记忆工具。';
      if (code === 'unknown_field') {
        return `⚠ 参数错误: 存在未知参数「${err.field}」，允许参数为 ${err.reason || '详见工具描述'}`;
      }
      if (code === 'missing_field') {
        return `⚠ 参数错误: 缺少必填参数「${err.field}」`;
      }
      if (code === 'invalid_type') {
        return `⚠ 参数类型错误: ${err.message}`;
      }
      if (code === 'tool_disabled') {
        return `⚠ 工具当前在上游配置中已关闭: ${err.message}`;
      }
      if (code === 'tool_not_ready') {
        return `⚠ 记忆桥接尚未就绪: ${err.message}`;
      }
      if (code === 'permission_denied') {
        return `⚠ 权限不足: ${err.message}`;
      }
      if (code === 'tool_removed') {
        return `⚠ 工具已被移除: ${err.message}`;
      }
      return `⚠ 记忆操作失败: ${err?.message || err}`;
    }
  }

  /**
   * 格式化健康自检输出
   */
  private formatStatus(health: LivingMemoryHealth): string {
    this.lastHealth = health;
    this.lastError = null;

    const usage =
      health.usage_mode === 'local'
        ? '纯桌宠（独立记忆库）'
        : health.usage_mode === 'qq'
          ? '接入 AstrBot（共用会话与记忆库）'
          : String(health.usage_mode || '未填');
    const share = health.memory_share_mode === 'pet_only' ? '桌宠单独记（隔离）' : '一起记（共用图谱）';

    const caps = health.upstream_capabilities || {};
    const capKeys = Object.keys(caps);
    const capSummary = capKeys.length
      ? capKeys.map((k) => `${caps[k].label}: ${caps[k].enabled ? '正常' : `不可用(${caps[k].reason})`}`).join(' · ')
      : '就绪';

    const lines = [
      '【LivingMemory 桥接状态】',
      `插件版本：桌宠直连 v${EXTENSION_VERSION} | 桥端 ${health.version ? `v${health.version}` : '已就绪'}`,
      `运行状态：${health.state || 'running'} (PID: ${health.pid || '未知'})`,
      '桥接服务：正常连通',
      `上游记忆库：${health.livingmemory_connected ? `已连接 (${health.upstream_version ? `v${health.upstream_version}` : '就绪'})` : '未连接（先确认上游插件已安装并启用）'}`,
      `使用场景：${usage}`,
      `记忆共享模式：${share}`,
      `各项能力：${capSummary}`,
      `默认会话：${health.default_session_id || '未填'}`,
      `默认人格：${health.default_persona_id || '未识别'}`,
      `桌宠人格：${health.pet_persona_id || '未识别'}`,
    ];

    if (health.upstream_capability_warning) {
      lines.push(`⚠️ 上游能力提示：${health.upstream_capability_warning}`);
    }
    if (health.identity_warning) {
      lines.push(`⚠️ 身份提示：${health.identity_warning}`);
    }
    if (health.persona_warning) {
      lines.push(`⚠️ 人格提示：${health.persona_warning}`);
    }

    return lines.join('\n');
  }

  /** 离线/清单待就绪时保留最小读写入口，schema 与正式工具共用本地契约。 */
  private fallbackTools(): ToolDef[] {
    return ['mem_search', 'mem_record'].map((name) => this.buildDynamicToolDef(LOCAL_TOOLS[name]));
  }

  async start(host: WorldHost): Promise<void> {
    this.host = host;

    // 挂载后立即同步动态工具集与健康状态
    void this.probeHealth();
    await this.syncManifestTools();

    // 启动定时健康巡检与工具面热重载（每 30 秒探测并比对 revision）
    this.healthTimer = setInterval(() => {
      void this.probeHealth();
      void this.syncManifestTools();
      this.syncRecallCaptureTimers();
    }, 30_000);
    this.healthTimer.unref?.();

    // 对话流自动捕获：从当前游标起步，不回溯历史
    try {
      this.lastCursor = (host.store?.latestCursor?.() ?? 0) || 0;
      // 召回轮询同样从当前水位起步：从 0 起步会在重启后先重放整段历史，
      // 导致重启后第一条消息落到「历史回放」之后，seed 与首条消息不同批。
      this.lastRecallTickCursor = this.lastCursor;
      this.lastHandledCursor = this.lastCursor;
    } catch {
      this.lastCursor = 0;
      this.lastRecallTickCursor = 0;
      this.lastHandledCursor = 0;
    }

    this.normalizeRecallConfig();

    // 预热：回填 + 预取开场召回文本 + 立刻挂一个 deferred 占位。
    // 只回填不够——批投出时若队列里没有 deferred 项，render 不会被调用，
    // 记忆只能等下一次批，表现为「重启后第一条消息没有记忆」。
    try {
      this.hydrateRecallFingerprints();
      await this.warmupRecall();
    } catch (err) {
      this.host?.log?.warn?.('启动预热失败', {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    this.syncRecallCaptureTimers();
  }

  /** 停止：宿主会 await 这个返回值，必须是 Promise */
  async stop(): Promise<void> {
    if (this.captureTimer) {
      clearInterval(this.captureTimer);
      this.captureTimer = null;
      this.captureTimerInterval = 0;
    }
    if (this.recallTimer) {
      clearInterval(this.recallTimer);
      this.recallTimer = null;
    }
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    this.host = null;
  }

  envPromptVars(): Record<string, string> | null {
    const guidance = 'QQ 对话可能由 QQ 入站预取提供记忆；开启桌宠自动召回时，本地对话也可能附带【相关记忆】或【长期记忆】候选块。若未出现或证据不足，使用 mem_search 或 mem_recall 主动检索，拿到 id 后用 mem_evidence 核对原文。';
    try {
      const liveRaw = this.liveCfg('autoRecall', true) as unknown;
      const live = liveRaw !== false && String(liveRaw).trim().toLowerCase() !== 'off';
      const seed = this.liveCfg('sessionSeedRecall', true) !== false;
      const status = `桌宠本地实时召回${live ? '已开启' : '已关闭'}，会话开场召回${seed ? '已开启' : '已关闭'}。`;
      return { 'livingmemory.autoRecallNote': status + guidance + (this.memoryMode() === 'pet_only' ? '当前桌宠记忆与 AstrBot 隔离。' : '') };
    } catch {
      // 前缀渲染只能读内存；宿主配置暂不可读时也不阻塞会话初始化。
      return { 'livingmemory.autoRecallNote': guidance };
    }
  }

  webUi(_language?: Language): WorldWebUiDecl {
    if (this.probeCount === 0 && !this.isProbing) {
      void this.probeHealth();
      void this.syncManifestTools();
    }

    const h = this.lastHealth;
    const connected = !!h && h.ok;
    const lmConnected = !!h && h.livingmemory_connected;
    const usage = h?.usage_mode === 'local' ? '纯桌宠' : '接入 AstrBot';
    const share = h?.memory_share_mode === 'pet_only' ? '单独记' : '一起记';

    const disabledCaps = Object.values(h?.upstream_capabilities || {}).filter((c) => !c.enabled);
    const capsOk = !!h && disabledCaps.length === 0;

    const lamps: WorldLamp[] = [
      {
        label: '记忆桥接',
        state: connected ? (lmConnected ? (capsOk ? 'online' : 'loading') : 'loading') : (this.probeCount === 0 ? 'loading' : 'offline'),
        hint: connected
          ? (lmConnected
              ? (capsOk ? `正常 · ${usage} (${share})` : `部分能力降级 (${disabledCaps.map((c) => c.label).join('、')}不可用)`)
              : '桥接已连 · 上游记忆库未就绪')
          : (this.probeCount === 0 ? '正在检测桥接状态' : (this.lastError || '未连接到 AstrBot 桥接服务')),
      },
    ];

    const badges: Array<{ label: string; value: string | number; tone?: 'on' | 'off' | 'plain' }> = [];
    if (connected) {
      badges.push({ label: '桥接', value: '正常', tone: 'on' });
      badges.push({
        label: '记忆库',
        value: lmConnected ? (h.upstream_version ? `v${h.upstream_version}` : '已就绪') : '未连接',
        tone: lmConnected ? 'on' : 'off',
      });
      badges.push({ label: '工具面', value: `${this.activeTools.length} 个可用`, tone: 'plain' });
      badges.push({ label: '能力', value: capsOk ? '完整' : `${disabledCaps.length}项降级`, tone: capsOk ? 'on' : 'off' });
    } else {
      badges.push({ label: '桥接', value: this.probeCount === 0 ? '检测中' : '未连接', tone: this.probeCount === 0 ? 'plain' : 'off' });
    }

    return {
      lamps,
      badges,
      panels: [{ id: 'bridge', title: '桥接状态', getMethods: ['status'] }],
      invoke: (panel: string, method: string, args: unknown[]) => this.invokePanel(panel, method, args),
      promptDocs: [
        {
          key: 'worlds.livingmemory.envPrompt',
          title: 'LivingMemory · 环境提示词',
          description: '进 system 前缀的那一段：检索时机、记录纪律与称谓约定。',
          path: ENV_PROMPT_FILE,
          role: 'envPrompt' as const,
          vars: ['livingmemory.autoRecallNote'],
        },
      ],
      // 桥接状态改由独立「桥接状态」页承载，配置页只留配置项
      config: [...LIVINGMEMORY_CONFIG_GROUPS],
    };
  }

  /** 桥接状态页的数据源：把 lastHealth 整理成前端可直接渲染的形状，并提供只读记忆试查/档案预览。 */
  private async invokePanel(_panel: string, method: string, args: unknown[] = []): Promise<unknown> {
    if (method === 'search') {
      return this.previewMemorySearch(args);
    }
    if (method === 'profile') {
      return this.previewMemoryProfile();
    }
    if (method === 'refresh') {
      await this.probeHealth();
      await this.syncManifestTools();
      this.syncRecallCaptureTimers();
    } else if (method !== 'status') {
      throw new Error(`未知的面板方法: ${method}`);
    }
    const h = this.lastHealth;
    const caps = h?.upstream_capabilities || {};
    const capKeys = Object.keys(caps);
    const capabilities = capKeys.map((k) => ({
      label: caps[k].label || k,
      enabled: !!caps[k].enabled,
      reason: String(caps[k].reason || ''),
      pending: !!caps[k].pending,
    }));

    const warnings: Array<{ kind: string; text: string }> = [];
    if (h?.upstream_capability_warning) warnings.push({ kind: '能力', text: h.upstream_capability_warning });
    if (h?.identity_warning) warnings.push({ kind: '身份', text: h.identity_warning });
    if (h?.persona_warning) warnings.push({ kind: '人格', text: h.persona_warning });

    const autoRecallRaw = this.liveCfg('autoRecall', true) as unknown;
    const autoRecallOn = !(
      autoRecallRaw === false ||
      String(autoRecallRaw ?? '').trim().toLowerCase() === 'off'
    );
    const sessionSeedRecallOn = this.liveCfg('sessionSeedRecall', true) !== false;
    const autoCaptureOn = this.liveCfg('autoCapture', true) !== false;

    return {
      ok: !!h?.ok,
      probing: this.probeCount === 0 && this.isProbing,
      error: this.lastError || '',
      bridgeUrl: this.cfg.bridgeUrl,
      bridgeVersion: h?.version ? `v${h.version}` : '',
      upstreamVersion: h?.upstream_version ? `v${h.upstream_version}` : '',
      upstreamConnected: !!h?.livingmemory_connected,
      usageMode: h?.usage_mode || '',
      usageLabel: h?.usage_mode === 'local' ? '纯桌宠模式' : '接入 AstrBot 模式',
      shareMode: this.memoryMode(),
      shareLabel: this.memoryMode() === 'pet_only' ? '桌宠单独记' : '一起记',
      sessionId: this.resolveActiveToolSession() || '',
      defaultPersona: h?.default_persona_id || '',
      petPersona: h?.pet_persona_id || '',
      capabilities,
      capsTotal: capabilities.length,
      capsDisabled: capabilities.filter((c) => !c.enabled).length,
      warnings,
      toolsCount: this.activeTools.length,
      toolsList: this.activeTools.map((t) => t.name).filter(Boolean),
      groupMemoryReadScope: h?.group_memory_read_scope || '',
      groupMemoryWriteScope: h?.group_memory_write_scope || '',
      autoReflection: h?.auto_reflection ?? null,
      missingSessionTotal: Number(h?.missing_session_total ?? h?.stats?.missing_session_total ?? 0),
      recentInboundSession: this.recentInboundSession || this.lastCapturedInboundSession || '',
      unavailableTools: this.manifestCatalog
        .filter((tool) => tool.available === false)
        .map((tool) => ({ name: tool.name, reason: tool.reason || '不可用' })),
      recallCursor: this.recallCursor,
      lastHandledCursor: this.lastHandledCursor,
      captureCursor: this.lastCursor,
      recallTickCursor: this.lastRecallTickCursor,
      pushFailStreak: this.pushFailStreak,
      quickConfig: {
        memoryMode: this.memoryMode() === 'pet_only' ? '桌宠单独一份' : '与 AstrBot 共享',
        sessionSeedRecall: sessionSeedRecallOn,
        autoRecall: autoRecallOn,
        autoCapture: autoCaptureOn,
        recallTopK: Number(this.liveCfg('recallTopK', 3)) || 3,
        sessionSeedTopK: Number(this.liveCfg('sessionSeedTopK', 20)) || 20,
        recallMaxChars: Number(this.liveCfg('recallMaxChars', 350)) || 350,
        sessionSeedMaxChars: Number(this.liveCfg('sessionSeedMaxChars', 400)) || 400,
        captureMinLength: Number(this.liveCfg('captureMinLength', 6)) || 6,
      },
    };
  }

  /** 只读试查当前作用域记忆（WebUI「记忆试查」页签专用，不修改去重窗口或任何状态）。 */
  private async previewMemorySearch(args: unknown[]): Promise<Record<string, unknown>> {
    const raw = (Array.isArray(args) ? args[0] : args) as Record<string, unknown> | undefined;
    const query = String(raw?.query ?? '').trim();
    const limit = Math.max(1, Math.min(20, Number(raw?.limit) || 8));
    const sessionId = this.resolveActiveToolSession() || '';
    const personaId = this.bridgePersona();
    const memoryMode = this.memoryMode();
    if (!query) {
      return { ok: false, error: '请输入检索关键词', sessionId, personaId, memoryMode, memories: [], durationMs: 0 };
    }
    if (!sessionId && this.lastHealth?.usage_mode !== 'local') {
      return {
        ok: false,
        error: '缺少会话作用域 (session_id)：请先发送一条桌宠或 QQ 消息，或在配置中指定会话。',
        sessionId,
        personaId,
        memoryMode,
        memories: [],
        durationMs: 0,
      };
    }
    const startedAt = Date.now();
    try {
      const memories = await this.client.search(query, limit, personaId, undefined, sessionId, memoryMode);
      return {
        ok: true,
        query,
        sessionId,
        personaId,
        memoryMode,
        durationMs: Date.now() - startedAt,
        memories: (memories || []).map((m) => ({
          id: m.id ?? null,
          content: String(m.content || ''),
          score: typeof m.score === 'number' ? m.score : 0,
          sessionId: String(m.session_id || (m.metadata as Record<string, unknown> | undefined)?.session_id || sessionId || ''),
          personaId: String(m.persona_id || (m.metadata as Record<string, unknown> | undefined)?.persona_id || personaId || ''),
          createTime: m.create_time ?? (m.metadata as Record<string, unknown> | undefined)?.create_time ?? null,
        })),
      };
    } catch (err: unknown) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        sessionId,
        personaId,
        memoryMode,
        durationMs: Date.now() - startedAt,
        memories: [],
      };
    }
  }

  /** 只读预览开场注入的紧凑档案文本（WebUI「记忆试查」页签专用）。 */
  private async previewMemoryProfile(): Promise<Record<string, unknown>> {
    const sessionId = this.resolveActiveToolSession() || '';
    const personaId = this.bridgePersona();
    const memoryMode = this.memoryMode();
    if (!sessionId && this.lastHealth?.usage_mode !== 'local') {
      return {
        ok: false,
        error: '缺少会话作用域 (session_id)：请先产生一次对话或指定会话后再预览档案。',
        sessionId,
        personaId,
        memoryMode,
        profileText: '',
        durationMs: 0,
      };
    }
    const startedAt = Date.now();
    try {
      const profileText = await this.client.profile(sessionId, personaId, memoryMode);
      return { ok: true, sessionId, personaId, memoryMode, profileText, durationMs: Date.now() - startedAt };
    } catch (err: unknown) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        sessionId,
        personaId,
        memoryMode,
        profileText: '',
        durationMs: Date.now() - startedAt,
      };
    }
  }

  /**
   * 暴露给宿主的工具集（从 manifest 动态加载）
   */
  tools(): ToolDef[] {
    return this.activeTools.length > 0 ? this.activeTools : this.fallbackTools();
  }

  /** 读取落盘的投递状态；缺失或损坏时返回 false。 */
  private loadRecallState(): boolean {
    try {
      if (!existsSync(this.recallStatePath)) return false;
      const raw = JSON.parse(readFileSync(this.recallStatePath, 'utf8'));
      if (!Array.isArray(raw?.live) && !Array.isArray(raw?.recent)) return false;
      const merged = [
        ...(Array.isArray(raw.live) ? raw.live : []),
        ...(Array.isArray(raw.recent) ? raw.recent : []),
        ...(Array.isArray(raw.seed) ? raw.seed : []),
      ];
      for (const item of merged) {
        const rawKey = typeof item === 'object' && item !== null
          ? String(item.id !== undefined && item.id !== null ? `id:${item.id}` : item.key || '').trim()
          : String(item || '').trim();
        const key = rawKey && !rawKey.startsWith('id:') && !rawKey.startsWith('text:')
          ? `text:${rawKey}`
          : rawKey;
        if (key) this.liveRecall.add(key);
      }
      const cursor = Number(raw?.cursor);
      this.recallCursor = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : 0;
      // 实时召回从落盘水位起步，不重扫历史
      if (this.recallCursor > this.lastHandledCursor) {
        this.lastHandledCursor = this.recallCursor;
      }
      this.host?.log?.info?.(
        `已从落盘恢复近期记忆 ${this.liveRecall.size} 条（水位 ${this.recallCursor}）`,
      );
      return true;
    } catch (err) {
      this.host?.log?.warn?.('读取投递状态失败', {
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  /** 落盘投递状态（LRU 窗口 + 水位）。 */
  private saveRecallState(): void {
    try {
      const dir = dirname(this.recallStatePath);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      // 临时文件 + rename 原子替换，避免中断留下半写 JSON
      const payload = JSON.stringify(
        {
          version: 3,
          cursor: this.recallCursor,
          live: this.liveRecall.keys(),
        },
        null,
        0,
      );
      const tmpPath = `${this.recallStatePath}.tmp`;
      writeFileSync(tmpPath, payload, 'utf8');
      renameSync(tmpPath, this.recallStatePath);
    } catch (err) {
      this.host?.log?.warn?.('写入投递状态失败', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * 恢复投递状态：以落盘为主，缺失时只回填一次近期条目，不做全表扫描。
   * 冷启动不应随事件流体积变慢。
   */
  private hydrateRecallFingerprints(): void {
    if (this.recallHydrated) return;
    this.recallHydrated = true;
    if (this.loadRecallState()) return;
    const store = (this.host as any)?.store;
    const latest = store?.latestCursor?.() ?? 0;
    if (!store?.range || !latest) return;
    try {
      const from = Math.max(0, latest - 2000);
      const events = store.range({ fromCursor: from, toCursor: latest }) ?? [];
      let recallEvents = 0;
      for (const event of events) {
        if (event?.type !== 'livingmemory.recall') continue;
        recallEvents += 1;
        const target = this.liveRecall;
        for (const line of String(event.text || '').split('\n')) {
          if (!line.startsWith('- ')) continue;
          const detail = line.slice(2).match(/^\[ID:\s*([^|\]]+)/u);
          const body = line.slice(2).replace(/^\[[^\]]*\]\s*/, '').slice(0, 120).trim();
          if (body) target.add(detail ? `id:${detail[1].trim()}` : `text:${body}`);
        }
      }
      this.recallCursor = latest;
      this.lastHandledCursor = latest;
      this.saveRecallState();
      this.host?.log?.info?.(
        `已回填近期记忆 ${this.liveRecall.size} 条（扫 ${events.length} 条事件，注入事件 ${recallEvents} 条）`,
      );
    } catch (err) {
      this.host?.log?.warn?.('回填投递状态失败', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /** 上下文交接：刷新窗口与开场标记，游标用当前水位而不是清零。 */
  private onHandoffEnded(): void {
    this.sessionSeedDone.clear();
    this.recentInboundSession = '';
    this.lastCapturedInboundSession = '';
    this.lastCapturedChannel = '';
    this.recentInboundUserId = '';
    this.batchBoundaryReason = 'handoff';
    this.recallHydrated = true;
    // 上下文重建后旧的注入内容已不在上下文里，窗口一并清零，
    // 让开场批能重新投一轮（与上游「每轮摘掉再投」的语义对齐）
    this.liveRecall.clear();
    const latest = (this.host as any)?.store?.latestCursor?.() ?? 0;
    if (latest > 0) {
      this.recallCursor = latest;
      this.lastHandledCursor = latest;
    }
    this.saveRecallState();
    this.host?.log?.info?.(`上下文交接，开场批次将重新投递（水位 ${this.recallCursor}）`);
  }

  /**
   * 老配置迁移：把历史默认值归一到当前口径。
   * 只在命中旧默认值时改，用户显式设过别的值不动。
   */
  private normalizeRecallConfig(): void {
    const changes: string[] = [];
    const setEffective = <K extends keyof LivingMemoryConfig>(key: K, value: LivingMemoryConfig[K]) => {
      // 宿主配置可能是只读快照。只在宿主仍返回同一旧值时使用迁移值，后续热修改优先。
      this.recallConfigOverrides.set(key, { source: this.ctx.cfg?.[key], value });
      this.cfg[key] = value;
    };
    const rawTopK = Number(this.liveCfg('recallTopK', 3));
    if (rawTopK === 20) {
      setEffective('recallTopK', 3);
      changes.push('recallTopK 20→3');
    }
    const rawMaxChars = Number(this.liveCfg('recallMaxChars', 350));
    if (rawMaxChars === 800) {
      setEffective('recallMaxChars', 350);
      changes.push('recallMaxChars 800→350');
    }
    if (!Number(this.liveCfg('sessionSeedMaxChars', 400))) {
      setEffective('sessionSeedMaxChars', 400);
      changes.push('sessionSeedMaxChars 缺失→400');
    }
    const seedTopK = Number(this.liveCfg('sessionSeedTopK', 20));
    if (!Number.isFinite(seedTopK) || seedTopK <= 0) {
      setEffective('sessionSeedTopK', 20);
      changes.push('sessionSeedTopK 缺失→20');
    }
    if (changes.length) {
      this.host?.log?.info?.(`记忆配置已迁移到新口径: ${changes.join('，')}`);
    }
  }

  /** 独立召回轮询：只做注入，不写记忆库。 */
  private async recallTick(): Promise<void> {
    const host = this.host as any;
    if (!host) return;
    if (host.isPaused?.() === true) return;
    const store = host.store;
    const to = store?.latestCursor?.() ?? 0;
    if (!store?.range || to <= this.lastRecallTickCursor) return;

    let events: EventEnvelope[] = [];
    try {
      events = store.range({ fromCursor: this.lastRecallTickCursor + 1, toCursor: to }) ?? [];
    } catch {
      return;
    }
    this.lastRecallTickCursor = to;

    const turns: ChatTurn[] = [];
    for (const e of events) {
      this.rememberInboundSession(e);
      const turn = eventToTurn(e);
      if (!turn) continue;
      const content = String(turn.content || '').trim();
      if (!content) continue;
      // 轮询只为用户发言排召回，助手 self 不能把当前群聊改回默认私聊。
      if (turn.role !== 'user') continue;
      const sessionId = this.resolveSession(turn.umo);
      if (!sessionId) continue;
      turns.push({
        ...turn,
        content,
        session_id: sessionId,
        timestamp: typeof e.ts === 'number' ? e.ts / 1000 : Date.now() / 1000,
      });
    }
    // 同批末尾若是 QQ 预取消息，本地前序消息也不能把召回块带进该 QQ 批。
    const currentTurns = turns.filter(turn => turn.session_id === this.recentInboundSession);
    if (!currentTurns.length) return;
    await this.maybeSeedAndSchedule(currentTurns);
  }

  /**
   * 启动预热：预先算好开场召回文本，并立刻挂一个 deferred 占位。
   * 占位必须在「第一条消息到达之前」入队，piggyback 不会自己触发投递，
   * 它会随第一条消息所在批一起消费——render 直接用缓存文本，秒返回。
   */
  private async warmupRecall(): Promise<void> {
    const host = this.host as any;
    if (!host?.pushDeferred) return;
    if (this.liveCfg('sessionSeedRecall', true) === false) return;
    const store = host.store;
    const latest = store?.latestCursor?.() ?? 0;

    // query 取最近一段用户对话，热身时没有当前消息
    let texts: string[] = [];
    let warmupSessionId = '';
    let warmBlock: RecallBlock | null = null;
    if (store?.range && latest > 0) {
      try {
        const from = Math.max(0, latest - 200);
        const events = store.range({ fromCursor: from, toCursor: latest }) ?? [];
        const lastInbound = [...events].reverse().find((e: EventEnvelope) => this.observeInboundSession(e));
        const lastTurn = lastInbound ? eventToTurn(lastInbound) : null;
        const lastUmo = lastTurn?.umo;
        const desktop = lastInbound?.type === 'desktop-pet.message' || lastInbound?.type === 'desktop-pet.speech';
        texts = lastTurn ? pickUserTexts(desktop ? events.filter((e: EventEnvelope) => e.type.startsWith('desktop-pet.')) : events, lastUmo || '').slice(-2) : [];
        const allowDefaultFallback = desktop || this.lastHealth?.usage_mode === 'local';
        warmupSessionId = lastTurn ? this.resolveSession(lastUmo, { allowDefaultFallback }) || '' : '';
      } catch {
        texts = [];
      }
    }
    if (texts.length && warmupSessionId) {
      const built = await this.buildSeedRecall(
        texts,
        Math.max(1, Math.min(20, Number(this.liveCfg('sessionSeedTopK', 20)) || 20)),
        Math.max(100, Number(this.liveCfg('sessionSeedMaxChars', 400)) || 400),
        warmupSessionId,
      );
      if (built) {
        warmBlock = built;
        this.warmRecallText = built.text;
        this.host?.log?.info?.(
          `预热开场召回文本 ${built.count} 条 ${built.used} 字，已挂 deferred 占位`,
        );
      }
    }

    // 即使没算到内容也要挂占位：占位的作用是保证第一批有 render
    host.pushDeferred(
      {
        type: 'livingmemory.recall',
        source: this.id,
        origin: 'external',
        senderKey: 'livingmemory.recall',
        meta: { kind: 'recall', batch: 'warmup', noCapture: true },
        render: async () => {
          if (this.liveCfg('sessionSeedRecall', true) === false) return null;
          if (!warmupSessionId) return null;
          if (this.sessionSeedDone.has(warmupSessionId)) return null;
          if (store?.range) {
            try {
              const curLatest = store.latestCursor?.() ?? 0;
              if (curLatest > this.lastRecallTickCursor) {
                const pending = store.range({ fromCursor: this.lastRecallTickCursor + 1, toCursor: curLatest }) ?? [];
                for (const ev of pending) {
                  const meta = (ev?.meta || {}) as Record<string, unknown>;
                  if (ev?.source === 'pet-brain' || meta.mount === 'cortico-world-pet-brain') {
                    this.host?.log?.info?.('预热召回跳过：当前批次已有入站预取记忆');
                    return null;
                  }
                  const obs = this.observeInboundSession(ev);
                  if (obs && obs !== warmupSessionId) {
                    this.host?.log?.warn?.(
                      `预热召回丢弃(跨会话)：期望会话 ${warmupSessionId}，当前批次 ${obs}`,
                    );
                    return null;
                  }
                }
              }
            } catch {
              // ignore store check error
            }
          }
          if (this.recentInboundSession && this.recentInboundSession !== warmupSessionId) {
            this.host?.log?.warn?.(
              `预热召回丢弃(跨会话)：期望会话 ${warmupSessionId}，当前批次 ${this.recentInboundSession}`,
            );
            return null;
          }
          if (!this.recentInboundSession) {
            this.host?.log?.info?.(
              `预热召回放行(启动首批)：会话 ${warmupSessionId}`,
            );
            this.recentInboundSession = warmupSessionId;
            this.batchBoundaryReason = 'none';
          }
          if (!this.warmRecallText) {
            this.host?.log?.info?.('预热召回渲染：无可投内容（返回 null）');
            return null;
          }
          const text = this.warmRecallText;
          this.warmRecallText = '';
          for (const key of warmBlock?.fingerprints || []) this.liveRecall.add(key);
          this.sessionSeedDone.add(warmupSessionId);
          this.persistRecallCursor();
          this.host?.log?.info?.(
            `预热召回渲染：直接投出缓存 ${text.length} 字（不等检索）`,
          );
          return { text };
        },
      },
      { trigger: 'piggyback' },
    );
  }

  /** 面板改动后无需重载：优先读宿主的实时配置，回落到构造快照。 */
  private liveCfg<K extends keyof LivingMemoryConfig>(
    key: K,
    fallback: LivingMemoryConfig[K],
  ): LivingMemoryConfig[K] {
    const live = (this.ctx as { cfg?: Partial<LivingMemoryConfig> })?.cfg?.[key];
    const override = this.recallConfigOverrides.get(key);
    if (override) {
      if (Object.is(live, override.source)) return override.value as LivingMemoryConfig[K];
      this.recallConfigOverrides.delete(key);
    }
    if (live !== undefined && live !== null) return live;
    const snap = this.cfg?.[key];
    return snap !== undefined && snap !== null ? snap : fallback;
  }

  /** 面板配置可热切换：按有效配置启停召回与捕获定时器。 */
  private syncRecallCaptureTimers(): void {
    if (!this.host) return;
    const recallOn = this.liveCfg('sessionSeedRecall', true) !== false ||
      !(this.liveCfg('autoRecall', true) === false || String(this.liveCfg('autoRecall', true) ?? '').trim().toLowerCase() === 'off');
    if (recallOn && !this.recallTimer) {
      this.recallTimer = setInterval(() => void this.recallTick(), 1000);
      this.recallTimer.unref?.();
    } else if (!recallOn && this.recallTimer) {
      clearInterval(this.recallTimer);
      this.recallTimer = null;
    }

    const captureOn = this.liveCfg('autoCapture', true) !== false;
    const captureInterval = Math.max(10_000, Number(this.liveCfg('captureIntervalMs', 30_000)) || 30_000);
    if (captureOn && (!this.captureTimer || this.captureTimerInterval !== captureInterval)) {
      if (this.captureTimer) clearInterval(this.captureTimer);
      this.captureTimer = setInterval(() => void this.captureIncoming(), captureInterval);
      this.captureTimerInterval = captureInterval;
      this.captureTimer.unref?.();
    } else if (!captureOn && this.captureTimer) {
      clearInterval(this.captureTimer);
      this.captureTimer = null;
      this.captureTimerInterval = 0;
    }
  }

  /** 按面板当前值校准去重窗口；容量变化时裁剪已有条目。 */
  private syncWindowCapacity(): void {
    const cap = Math.max(1, Number(this.liveCfg('recallWindowCapacity', 8)) || 8);
    const floor = Math.max(1, Number(this.liveCfg('recallWindowFloor', 5)) || 5);
    const target = Math.max(cap, floor);
    if (target === this.liveRecall.currentCapacity) return;
    this.liveRecall.setCapacity(target);
    this.host?.log?.info?.(`去重窗口容量调整为 ${target}（capacity=${cap} floor=${floor}）`);
  }

  /** 每轮入口：只走一条延迟渲染的路，首轮用宽口径，后续用窄口径。 */
  private async maybeSeedAndSchedule(turns: ChatTurn[]): Promise<void> {
    this.syncWindowCapacity();
    const liveRaw = this.liveCfg('autoRecall', true) as unknown;
    const wantLive = !(
      liveRaw === false || String(liveRaw ?? '').trim().toLowerCase() === 'off'
    );
    const sessionId =
      turns[turns.length - 1]?.session_id ||
      String(this.liveCfg('sessionId', '') || '');
    this.recentInboundSession = sessionId;
    this.batchBoundaryReason = 'none';
    const wantSeed =
      this.liveCfg('sessionSeedRecall', true) !== false &&
      !!sessionId && !this.sessionSeedDone.has(sessionId);
    if (!wantLive && !wantSeed) return;

    // 只把 2 小时内的上一轮拼进 query，避免把几天前的旧话硬接上
    const maxAgeMs = 2 * 60 * 60 * 1000;
    const nowMs = Date.now();
    const userTexts = turns
      .filter((turn) => turn.role === 'user' && (!turn.session_id || turn.session_id === sessionId))
      .filter((turn) => {
        const ts = Number(turn.timestamp) * 1000;
        if (!Number.isFinite(ts) || ts <= 0) return true;
        return nowMs - ts <= maxAgeMs;
      })
      .map((turn) => String(turn.content || '').replace(/\s+/g, ' ').trim())
      .filter((text) => text.length >= 2);
    if (!userTexts.length) return;
    if (!sessionId) return;

    this.liveRecallEpoch += 1;
    this.scheduleLiveRecall(userTexts, sessionId, this.liveRecallEpoch);
  }

  /**
   * 实时批次：延迟渲染，随当轮批次一起投递。
   * render 在宿主投递批内被 await；返回 null 时既不落库也不投递。
   */
  private scheduleLiveRecall(userTexts: string[], sessionId: string, epoch: number): void {
    const host = this.host as any;
    if (!host?.pushDeferred) {
      this.host?.log?.warn?.('宿主不支持 pushDeferred，实时召回跳过');
      return;
    }
    const topK = Math.max(1, Math.min(20, Number(this.liveCfg('recallTopK', 3)) || 3));
    host.pushDeferred(
      {
        type: 'livingmemory.recall',
        source: this.id,
        origin: 'external',
        senderKey: 'livingmemory.recall',
        meta: { kind: 'recall', batch: 'live', noCapture: true },
        render: () => this.renderLiveRecall(topK, userTexts, sessionId, epoch),
      },
      { trigger: 'piggyback' },
    );
  }

  /** 渲染实时批次；自带超时与异常兜底，任何失败都返回 null。 */
  private async renderLiveRecall(
    topK: number,
    userTexts: string[],
    sessionId: string,
    epoch?: number,
  ): Promise<{ text: string } | null> {
    if (!sessionId) return null;
    this.refreshActiveInbound();
    if (epoch !== undefined && epoch !== this.liveRecallEpoch) {
      this.host?.log?.debug?.(
        `实时召回跳过(同轮多排)：丢弃会话 ${sessionId}，保留 ${this.recentInboundSession || 'null'}`,
      );
      return null;
    }
    if (this.recentInboundSession && this.recentInboundSession !== sessionId) {
      this.host?.log?.warn?.(
        `实时召回丢弃(跨会话)：期望会话 ${sessionId}，当前批次 ${this.recentInboundSession}`,
      );
      return null;
    }
    if (!this.recentInboundSession) {
      const label = this.batchBoundaryReason === 'handoff' ? '交接后首批' : '无批次';
      this.host?.log?.info?.(
        `实时召回放行(${label})：会话 ${sessionId}`,
      );
      this.recentInboundSession = sessionId;
      this.batchBoundaryReason = 'none';
    }
    // 首轮用开场口径（宽），之后用实时口径（窄）；两条预算各算各的
    const isFirst = this.liveCfg('sessionSeedRecall', true) !== false && !this.sessionSeedDone.has(sessionId);
    const liveRaw = this.liveCfg('autoRecall', true) as unknown;
    if (!isFirst && (liveRaw === false || String(liveRaw).trim().toLowerCase() === 'off')) return null;
    const effectiveTopK = isFirst
      ? Math.max(1, Math.min(20, Number(this.liveCfg('sessionSeedTopK', 20)) || 20))
      : topK;
    const effectiveBudget = isFirst
      ? Math.max(100, Number(this.liveCfg('sessionSeedMaxChars', 400)) || 400)
      : Math.max(100, Number(this.liveCfg('recallMaxChars', 350)) || 350);
    const deadlineMs = 3000;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const guard = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), deadlineMs);
        timer.unref?.();
      });
      const built = await Promise.race([
        this.buildLiveRecall(effectiveTopK, userTexts, effectiveBudget, sessionId, isFirst),
        guard,
      ]);
      if (!built) {
        this.host?.log?.info?.('实时召回渲染完成：无可投内容（返回 null）');
        return null;
      }
      // 检索期间可能发生会话切换；未投出的结果不能污染去重窗口与落盘状态。
      this.refreshActiveInbound();
      if ((epoch !== undefined && epoch !== this.liveRecallEpoch) ||
          (this.recentInboundSession && this.recentInboundSession !== sessionId)) return null;
      for (const key of built.fingerprints) this.liveRecall.add(key);
      this.sessionSeedDone.add(sessionId);
      this.persistRecallCursor();
      this.host?.log?.info?.(
        `实时召回渲染完成：count=${built.count} chars=${built.used}（随批投递）`,
      );
      return { text: built.text };
    } catch (err) {
      this.host?.log?.warn?.('实时召回渲染失败，本批不投递', {
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** 从事件流取本批用户正文并检索；无正文或无命中时返回 null。 */
  private async buildLiveRecall(
    topK: number,
    userTexts: string[],
    budgetChars: number,
    sessionId: string,
    withProfile = false,
  ): Promise<RecallBlock | null> {
    if (!userTexts.length) return null;
    if (!this.lastHealth) {
      if (!this.recallWaitLogged) {
        this.recallWaitLogged = true;
        this.host?.log?.info?.('[LivingMemory] 桥未探测，跳过召回');
      }
      return null;
    }
    const latest = (this.host as any)?.store?.latestCursor?.() ?? 0;
    if (latest > this.lastHandledCursor) this.lastHandledCursor = latest;

    return withProfile
      ? this.buildSeedRecall(userTexts, topK, budgetChars, sessionId)
      : this.buildRecallText(userTexts, topK, budgetChars, this.liveRecall, sessionId);
  }

  /** 开场并行读取紧凑档案；老桥未开放档案时仍正常投递已有记忆。 */
  private async buildSeedRecall(userTexts: string[], limit: number, budget: number, sessionId: string): Promise<RecallBlock | null> {
    return this.buildRecallText(userTexts, limit, budget, this.liveRecall, sessionId, this.readSeedProfile(sessionId));
  }

  private async readSeedProfile(sessionId: string): Promise<string> {
    if (!this.lastHealth || typeof this.client.profile !== 'function') return '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.client.profile(sessionId, this.bridgePersona(), this.memoryMode()).catch(() => ''),
        new Promise<string>((resolve) => { timer = setTimeout(() => resolve(''), 800); }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** 检索、去重、格式化；无可用内容时返回 null。 */
  private async buildRecallText(
    userTexts: string[],
    limit: number,
    budgetChars: number,
    target: RecentRecallWindow,
    sessionId: string,
    profileText: Promise<string> = Promise.resolve(''),
  ): Promise<RecallBlock | null> {
    if (!this.lastHealth) return null;
    const header =
      '【长期记忆】以下是你和对方过去真实发生过的事，相关时自然用上，' +
      '不要向对方复述「我查到」「记忆里说」，就当自己记得：\n';
    const query = userTexts.slice(-2).join(' ').slice(0, 300);

    const searchStart = Date.now();
    let memories: MemorySearchResult[] = [];
    try {
      memories = (await this.client.search(query, limit, this.bridgePersona(), undefined, sessionId, this.memoryMode())) || [];
      const elapsed = Date.now() - searchStart;
      if (elapsed > 1500) {
        this.host?.log?.warn?.(`记忆检索较慢 ${elapsed}ms，limit=${limit} 命中=${memories.length}`);
      }
    } catch (err) {
      this.host?.log?.warn?.('自动召回检索失败，本批不注入记忆', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    const profile = await profileText;
    // 有搜索命中时只用三分之一预算放档案，给可深读的记忆 ID 留出位置。
    const profileBudget = Math.min(500, memories.length ? Math.floor(budgetChars / 3) : budgetChars);
    const prefix = profile && profileBudget > 8 ? `用户档案：\n${profile.slice(0, profileBudget - 7)}\n` : '';
    const budget = budgetChars - prefix.length - header.length;
    if (!memories.length && !prefix) return null;

    const lines: string[] = [];
    const fresh: string[] = [];
    let used = 0;
    for (const memory of memories.slice(0, limit)) {
      const raw = String(memory.content || '').replace(/\s+/g, ' ').trim();
      if (!raw) continue;
      // 有 ID 时用稳定 ID 去重；正文前缀仅用于兼容旧桥与旧落盘。
      const preview = raw.length > 120 ? `${raw.slice(0, 119)}…` : raw;
      const memoryKey = memory.id !== undefined && memory.id !== null ? `id:${memory.id}` : `text:${preview}`;
      if (target.has(memoryKey) || target.has(`text:${preview}`)) continue;

      // 桥端只保证 id/content/score/metadata；兼容顶层或 metadata 的 create_time。
      const tag = formatDateTag(memory.create_time ?? (memory.metadata as any)?.create_time);
      const head = memory.id !== undefined && memory.id !== null
        ? `[ID: ${memory.id}${tag ? ` | ${tag}` : ''}] `
        : tag ? `[${tag}] ` : '';
      const room = budget - used - 3 - head.length;
      if (room < 20) break;
      const part = raw.length > room ? `${raw.slice(0, room - 1)}…` : raw;
      lines.push(`- ${head}${part}`);
      fresh.push(memoryKey);
      // 时间标签也占额度，漏算就会让整条超出上限
      used += head.length + part.length + 3;
    }
    if (!lines.length && !prefix) return null;
    const text = prefix + (lines.length ? header + lines.join('\n') : '');
    return { text, count: fresh.length, used: text.length, fingerprints: fresh };
  }

  /** 记录当前水位并落盘。 */
  private persistRecallCursor(): void {
    const latest = (this.host as any)?.store?.latestCursor?.() ?? 0;
    if (latest > this.recallCursor) this.recallCursor = latest;
    this.saveRecallState();
  }

  private async captureIncoming(): Promise<number> {
    if (this.liveCfg('autoCapture', true) === false) return 0;
    if (!this.lastHealth) {
      if (!this.captureWaitLogged) {
        this.captureWaitLogged = true;
        this.host?.log?.info?.('[LivingMemory] 桥未探测，暂缓写入');
      }
      return 0;
    }
    const host = this.host as any;
    if (!host) return 0;
    if (host.isPaused?.() === true) return 0;
    const store = host.store;
    if (!store || !store.range) return 0;

    const to = (store.latestCursor?.() ?? this.lastCursor) || 0;
    if (!Number.isFinite(to) || to <= this.lastCursor) return 0;

    const events = (store.range({ fromCursor: this.lastCursor + 1, toCursor: to }) ?? []) as EventEnvelope[];
    if (!events.length) {
      this.lastCursor = to;
      return 0;
    }

    const buckets = new Map<string, ChatTurn[]>();
    for (const e of events) {
      const observed = this.rememberInboundSession(e);
      if (observed) {
        this.lastCapturedInboundSession = observed;
        this.lastCapturedChannel = e.type === 'desktop-pet.message' || e.type === 'desktop-pet.speech' ? 'desktop' : 'qq';
      }
      const turn = eventToTurn(e);
      if (!turn) continue;
      const meta = (e.meta || {}) as Record<string, unknown>;
      const localSelf = e.type === 'desktop-pet.self' &&
        ['desktop', 'desktop-pet', 'local'].includes(String((e as any).channel || meta.channel || ''));
      if (
        e.type === 'desktop-pet.self' &&
        !turn.umo && !localSelf &&
        this.lastCapturedChannel !== 'desktop' &&
        (this.lastCapturedInboundSession.includes('GroupMessage') ||
          this.lastCapturedInboundSession === 'group:unknown')
      ) {
        continue;
      }
      const content = turn.content.trim();
      if (!content || content.length < Number(this.liveCfg('captureMinLength', 6))) continue;
      const sessionId = turn.umo || localSelf
        ? this.resolveSession(turn.umo)
        : e.type === 'desktop-pet.self' && this.lastCapturedChannel === 'desktop'
          ? this.lastCapturedInboundSession || this.resolveSession(undefined)
          : this.resolveSession(undefined);
      if (!sessionId) continue;
      const list = buckets.get(sessionId) ?? [];
      list.push({
        ...turn,
        content,
        session_id: sessionId,
        timestamp: typeof e.ts === 'number' ? e.ts / 1000 : Date.now() / 1000,
      });
      buckets.set(sessionId, list);
    }

    if (!buckets.size) {
      this.lastCursor = to;
      return 0;
    }


    try {
      let recorded = 0;
      for (const [sessionId, groupTurns] of buckets) {
        recorded += await this.client.pushChat(groupTurns, sessionId, this.memoryMode());
      }
      this.lastCursor = to;
      this.pushFailStreak = 0;
      return recorded;
    } catch {
      this.pushFailStreak += 1;
      if (this.pushFailStreak >= 5) {
        this.host?.log?.warn?.(`[LivingMemory] 连续 ${this.pushFailStreak} 次推送失败，跳过游标 ${this.lastCursor + 1}~${to} 的 ${[...buckets.values()].reduce((n, xs) => n + xs.length, 0)} 条对话`);
        this.lastCursor = to;
        this.pushFailStreak = 0;
      }
      return 0;
    }
  }
}

export const LIVINGMEMORY_WORLD: WorldDefinition<LivingMemoryConfig> = {
  id: 'livingmemory',
  label: 'LivingMemory 桌宠直连',
  defaults: () => ({ ...LIVINGMEMORY_DEFAULTS }),
  create(ctx: WorldContext<LivingMemoryConfig>) {
    return new LivingMemoryWorld(ctx);
  },
};

export const id = LIVINGMEMORY_WORLD.id;
export const label = LIVINGMEMORY_WORLD.label;
export const defaults = LIVINGMEMORY_WORLD.defaults;
export const create = LIVINGMEMORY_WORLD.create;

export default LIVINGMEMORY_WORLD;
