/**
 * client.ts - LivingMemory Bridge 本地 REST 客户端
 * 严格对齐协议契约 (coopanion.memory-bridge.v1)
 */

import type { LivingMemoryConfig } from './config.ts';

export interface MemorySearchResult {
  id: number | null;
  content: string;
  score: number;
  metadata?: Record<string, any>;
  importance?: number;
  session_id?: string;
  persona_id?: string;
  create_time?: number | string;
  source_messages?: any[];
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
  timestamp?: number;
  /** 桥接会话 id；由当前事件 umo 推导或配置显式指定 */
  session_id?: string;
  /** 从事件带出的原始 umo，仅用于推导会话，发送前剔除 */
  umo?: string;
}

export interface MemoryScope {
  session_id?: string;
  persona_id?: string;
  memory_mode?: 'shared' | 'pet_only';
  user_id?: string;
  extra_scopes?: string[];
}

export interface UpstreamCapabilityInfo {
  label: string;
  enabled: boolean;
  reason: string;
  pending?: boolean;
}

export interface LivingMemoryHealth {
  ok: boolean;
  state?: string;
  bridge_instance_id?: string;
  pid?: number;
  started_at?: number;
  schema_version?: string;
  tools_schema_version?: string;
  plugin_version?: string;
  upstream?: {
    ready: boolean;
    version?: string;
    capabilities?: Record<string, any>;
  };
  plugin?: string;
  version?: string;
  upstream_version?: string;
  upstream_capabilities?: Record<string, UpstreamCapabilityInfo>;
  upstream_capability_warning?: string | null;
  livingmemory_connected: boolean;
  reflection_available?: boolean;
  auto_reflection?: boolean;
  usage_mode?: string;
  memory_share_mode?: string;
  group_memory_read_enabled?: boolean;
  group_memory_read_scope?: 'all' | 'allowlist' | 'off' | string;
  group_memory_write_scope?: 'all' | 'allowlist' | 'off' | string;
  default_session_id?: string;
  default_persona_id?: string;
  pet_persona_id?: string;
  persona_filtering?: boolean;
  persona_filtering_warning?: string | null;
  mode_state?: string;
  resolved_session_id?: string;
  resolved_persona_id?: string;
  resolved_adapter_id?: string;
  platform_type?: string;
  persona_source?: string;
  identity_source?: string;
  bot_identity?: {
    id?: string;
    name?: string;
    aliases?: string[];
  };
  user_identity?: {
    id?: string;
    name?: string;
  };
  identity_warning?: string | null;
  persona_warning?: string | null;
  stats?: Record<string, any>;
  missing_session_total?: number;
}

export interface ManifestToolDef {
  name: string;
  endpoint: string;
  http_method: string;
  capability: string;
  mode: string;
  permission: string;
  tags?: string[];
  description: string;
  parameters: Record<string, any>;
  available?: boolean;
  reason?: string;
}

export interface ManifestResponse {
  ok: boolean;
  schema_version: string;
  tools_schema_version: string;
  revision: string;
  bridge_version: string;
  upstream_version: string;
  tools: ManifestToolDef[];
  catalog: ManifestToolDef[];
}

export class LivingMemoryClient {
  private readonly config: LivingMemoryConfig;
  /** 桥端不支持 persona_id 时置真，后续请求不再带该字段 */
  private personaUnsupported = false;
  /** 降级告警一次，避免每轮刷日志 */
  private personaWarned = false;

  constructor(config: LivingMemoryConfig) {
    this.config = config;
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const url = `${this.config.bridgeUrl.replace(/\/+$/, '')}${endpoint}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs || 5000);

    try {
      const res = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(this.config.authToken ? { Authorization: `Bearer ${this.config.authToken}` } : {}),
          ...(options.headers || {}),
        },
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let errJson: any = null;
        try {
          errJson = JSON.parse(text);
        } catch {}
        const msg = errJson?.message || errJson?.error || text || res.statusText;
        const err = new Error(`HTTP ${res.status}: ${msg}`);
        (err as any).code = errJson?.code;
        (err as any).field = errJson?.field;
        (err as any).tool = errJson?.tool;
        (err as any).reason = errJson?.reason;
        (err as any).status = res.status;
        throw err;
      }

      return (await res.json()) as T;
    } finally {
      clearTimeout(timeout);
    }
  }

  async health(): Promise<LivingMemoryHealth> {
    return this.request<LivingMemoryHealth>('/api/health', { method: 'GET' });
  }

  async getManifest(): Promise<ManifestResponse> {
    return this.request<ManifestResponse>('/api/tools/manifest', { method: 'GET' });
  }

  async profile(sessionId: string, personaId = '', memoryMode = ''): Promise<string> {
    const data = await this.request<{ ok: boolean; profile_text?: string }>('/api/memory/profile', {
      method: 'POST',
      body: JSON.stringify({
        ...(sessionId ? { session_id: sessionId } : {}),
        ...(personaId ? { persona_id: personaId } : {}),
        ...(memoryMode ? { memory_mode: memoryMode } : {}),
      }),
    });
    return data.ok ? String(data.profile_text || '').trim() : '';
  }

  /**
   * 检索记忆。
   *
   * @param query     单段查询；未传 queries 时走这条（行为与旧版一致）
   * @param limit     返回条数
   * @param personaId 人格过滤，空则不传
   * @param queries   可选多段查询。≥2 段时才带上 queries 字段，桥端按 RRF 融合；
   *                  单段时仍走 query 路径，避免桥端落到「有 queries 但只 1 段」的分支
   */
  async search(
    query: string,
    limit = 5,
    personaId = '',
    queries?: string[],
    sessionId = '',
    memoryMode = '',
  ): Promise<MemorySearchResult[]> {
    const segments = (queries || [])
      .map((q) => String(q ?? '').trim())
      .filter((q) => q.length > 0)
      .slice(0, 4);
    const useMulti = segments.length >= 2;
    // query 始终要有值：桥端在 segments 只有 1 段时会回退到 query 路径，
    // 此时若 query 为空就会查到空结果，所以用首段兜底。
    const primary = query || segments[0] || '';

    const build = (withPersona: boolean) =>
      JSON.stringify({
        query: primary,
        ...(useMulti ? { queries: segments } : {}),
        limit,
        ...(sessionId || this.config.sessionId
          ? { session_id: sessionId || this.config.sessionId }
          : {}),
        ...(memoryMode ? { memory_mode: memoryMode } : {}),
        // 桥端按人格隔离检索；不透传时运行时 personaId 不生效
        ...(withPersona && personaId && !this.personaUnsupported
          ? { persona_id: personaId }
          : {}),
      });

    const call = async (withPersona: boolean) => {
      const data = await this.request<{
        ok: boolean;
        count: number;
        memories: MemorySearchResult[];
        error?: string;
      }>('/api/memory/search', { method: 'POST', body: build(withPersona) });
      if (!data.ok) throw new Error(data.error || '检索记忆失败');
      return data.memories || [];
    };

    try {
      return await call(true);
    } catch (err) {
      // 老版本桥的 mem_search 不接受 persona_id（contract 为
      // additionalProperties:false，会直接 422）。这里按字段名识别并
      // 去掉该参数重试一次，保证桌宠升级、桥没升级时仍能检索。
      const field = (err as { field?: string })?.field;
      if (personaId && field === 'persona_id') {
        this.markPersonaUnsupported();
        return await call(false);
      }
      throw err;
    }
  }

  async add(content: string, importance = 0.6, topics?: string[]): Promise<number> {
    const payload: Record<string, any> = {
      content,
      importance,
      ...(this.config.sessionId ? { session_id: this.config.sessionId } : {}),
    };
    if (topics && topics.length) {
      payload.topics = topics;
    }
    const data = await this.request<{ ok: boolean; memory_id: number; error?: string }>(
      '/api/memory/add',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );

    if (!data.ok) {
      throw new Error(data.error || '添加记忆失败');
    }

    return data.memory_id;
  }

  async memorize(params: MemoryScope & {
    content: string;
    topics?: string[];
    key_facts?: string[];
    sentiment?: string;
    importance?: number;
    reason?: string;
    visibility?: 'public' | 'private';
    disclosed?: boolean;
  }, activeSession = ''): Promise<{ ok: boolean; memory_id: number; content: string; importance: number; topics: string[]; status: string }> {
    return this.callTool('mem_memorize', '/api/memory/memorize', 'POST', params, activeSession);
  }

  async recall(params: MemoryScope & {
    query?: string;
    limit?: number;
    include_source?: boolean;
    target?: string;
    start_time?: number | string;
    end_time?: number | string;
    exclude_ids?: number[];
    search_offset?: string;
    cursor?: string;
  }, activeSession = ''): Promise<{ ok: boolean; query: string; count: number; results: MemorySearchResult[]; has_more?: boolean; next_cursor?: string; status?: string }> {
    return this.callTool('mem_recall', '/api/memory/recall', 'POST', params, activeSession);
  }

  async evidence(params: MemoryScope & {
    memory_id: number;
    include_source?: boolean;
    cursor?: string;
  }, activeSession = ''): Promise<Record<string, any>> {
    return this.callTool('mem_evidence', '/api/memory/evidence', 'POST', params, activeSession);
  }

  async forget(params: MemoryScope & {
    memory_ids: number[];
    reason?: string;
  }, activeSession = ''): Promise<{ ok: boolean; action: string; archived_count: number; memory_ids: number[] }> {
    return this.callTool('mem_forget', '/api/memory/forget', 'POST', params, activeSession);
  }

  async callTool(
    toolName: string,
    endpoint: string,
    httpMethod: string,
    args: Record<string, any>,
    activeSession = '',
  ): Promise<any> {
    if (httpMethod.toUpperCase() === 'GET') {
      return this.request(endpoint, { method: 'GET' });
    }
    const payload = { ...args };
    const session = [args.session_id, activeSession, this.config.sessionId]
      .find(value => typeof value === 'string' && value.trim());
    delete payload.session_id;
    if (session) payload.session_id = session.trim();
    if (toolName === 'mem_search' && this.personaUnsupported) delete payload.persona_id;
    const call = () => this.request(endpoint, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    try {
      return await call();
    } catch (err: any) {
      if (toolName !== 'mem_search' || err?.field !== 'persona_id' || !payload.persona_id) throw err;
      this.markPersonaUnsupported();
      delete payload.persona_id;
      return call();
    }
  }

  private markPersonaUnsupported(): void {
    this.personaUnsupported = true;
    if (this.personaWarned) return;
    this.personaWarned = true;
    console.warn('[LivingMemory] 桥端版本不支持 persona_id，已自动降级为不传该参数（检索功能不受影响）');
  }

  async pushChat(turns: ChatTurn[], sessionId = '', memoryMode = ''): Promise<number> {
    if (!turns.length) return 0;
    const configuredSession = String(this.config.sessionId || '').trim();
    const payloadTurns = turns.map(({ umo: _umo, ...turn }) => {
      const sid = String(turn.session_id || '').trim();
      if (sid || !configuredSession) return turn;
      return { ...turn, session_id: configuredSession };
    });
    const turnSessions = payloadTurns.map((t) => String(t.session_id || '').trim());
    const uniformSession =
      turnSessions.length > 0 &&
      turnSessions.every(Boolean) &&
      new Set(turnSessions).size === 1;
    // 只有整批都带同一个会话时才发顶层 session；混合批次绝不回落。
    const topSession = uniformSession ? turnSessions[0] : '';
    const data = await this.request<{ ok: boolean; recorded: number; error?: string }>(
      '/api/memory/chat',
      {
        method: 'POST',
        body: JSON.stringify({
          turns: payloadTurns,
          ...(topSession ? { session_id: topSession } : {}),
          ...(memoryMode ? { memory_mode: memoryMode } : {}),
        }),
      },
    );

    return data.ok ? data.recorded : 0;
  }
}
