/**
 * LivingMemory 记忆工作台 WebUI 客户端 Bundle
 *
 * 路线 A：保留宿主原生「配置」页全量 17 项设置，本面板专注：
 *   1. 运行总览：统一 Hero 顶栏、告警收拢、4 格核心指标、高频快捷控制（热写回）、
 *      上游能力矩阵、2×2 上下文绑定、可折叠内部诊断与已挂载工具清单；
 *   2. 记忆试查：只读关键词检索（带相关度进度条、耗时、复制）与开场档案预览，
 *      结果区与档案区局部渲染，绝不打断输入焦点。
 */
import type { WebUiClientBundle, WebUiPanel, WebUiPanelContext } from 'cortico/web/shared/client-panel.ts';
import './style.css';

interface CapabilityItem {
  label: string;
  enabled: boolean;
  reason?: string;
  pending?: boolean;
}

interface QuickConfigData {
  memoryMode: '与 AstrBot 共享' | '桌宠单独一份' | string;
  sessionSeedRecall: boolean;
  autoRecall: boolean;
  autoCapture: boolean;
  recallTopK: number;
  sessionSeedTopK: number;
  recallMaxChars: number;
  sessionSeedMaxChars: number;
  captureMinLength: number;
}

interface StatusData {
  ok: boolean;
  probing: boolean;
  error: string;
  bridgeUrl: string;
  bridgeVersion: string;
  upstreamVersion: string;
  upstreamConnected: boolean;
  usageMode: string;
  usageLabel: string;
  shareMode: string;
  shareLabel: string;
  sessionId: string;
  defaultPersona: string;
  petPersona: string;
  capabilities: CapabilityItem[];
  capsTotal: number;
  capsDisabled: number;
  warnings: Array<{ kind: string; text: string }>;
  toolsCount: number;
  toolsList?: string[];
  groupMemoryReadScope: string;
  groupMemoryWriteScope: string;
  autoReflection: boolean | null;
  missingSessionTotal: number;
  recentInboundSession: string;
  unavailableTools: Array<{ name: string; reason: string }>;
  recallCursor: number;
  lastHandledCursor: number;
  captureCursor: number;
  recallTickCursor: number;
  pushFailStreak: number;
  quickConfig?: QuickConfigData;
}

interface PreviewMemoryItem {
  id: number | null;
  content: string;
  score: number;
  sessionId: string;
  personaId: string;
  createTime: number | string | null;
}

interface PreviewSearchResponse {
  ok: boolean;
  error?: string;
  query?: string;
  sessionId: string;
  personaId: string;
  memoryMode: string;
  durationMs?: number;
  memories: PreviewMemoryItem[];
}

interface PreviewProfileResponse {
  ok: boolean;
  error?: string;
  sessionId: string;
  personaId: string;
  memoryMode: string;
  durationMs?: number;
  profileText: string;
}

type TabKey = 'overview' | 'search';
type Ui = WebUiPanelContext['ui'];

const SVG_NS = 'http://www.w3.org/2000/svg';
const SUGGESTED_QUERIES = ['偏好', '约定', '习惯', '最近'];
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

function scopeLabel(scope: string): string {
  return ({ all: '全部', allowlist: '白名单', off: '关闭' } as Record<string, string>)[scope] || scope || '未上报';
}

function activePersonaLabel(s: StatusData): string {
  if (s.shareMode === 'pet_only') {
    return s.petPersona || s.defaultPersona || '跟随桥端默认';
  }
  return s.defaultPersona || '跟随桥端默认';
}

function formatPreviewTime(raw: unknown): string {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const ms = /^\d+(?:\.\d+)?$/.test(text)
    ? (Number(text) > 1e11 ? Number(text) : Number(text) * 1000)
    : new Date(text).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return text;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return text;
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/** 内联记忆图谱节点徽标（通用干净，无外链/本地路径）。 */
function createLogoSvg(): SVGSVGElement {
  const svg = svgEl('svg', {
    viewBox: '0 0 36 36',
    width: '28',
    height: '28',
    class: 'lm-logo-svg',
    'aria-hidden': 'true',
  });
  svg.append(
    svgEl('path', {
      d: 'M18 5.5L28 11.2V22.8L18 28.5L8 22.8V11.2L18 5.5Z',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linejoin': 'round',
      opacity: '0.35',
    }),
    svgEl('path', {
      d: 'M18 5.5V17M18 17L28 11.2M18 17L8 11.2M18 17V28.5M18 17L28 22.8M18 17L8 22.8',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.4',
      'stroke-linecap': 'round',
      opacity: '0.72',
    }),
    svgEl('circle', { cx: '18', cy: '17', r: '3.1', fill: 'currentColor' }),
    svgEl('circle', { cx: '18', cy: '5.5', r: '2.1', fill: 'currentColor', opacity: '0.9' }),
    svgEl('circle', { cx: '28', cy: '11.2', r: '1.9', fill: 'currentColor', opacity: '0.78' }),
    svgEl('circle', { cx: '8', cy: '11.2', r: '1.9', fill: 'currentColor', opacity: '0.78' }),
    svgEl('circle', { cx: '28', cy: '22.8', r: '1.9', fill: 'currentColor', opacity: '0.68' }),
    svgEl('circle', { cx: '8', cy: '22.8', r: '1.9', fill: 'currentColor', opacity: '0.68' }),
    svgEl('circle', { cx: '18', cy: '28.5', r: '2.1', fill: 'currentColor', opacity: '0.85' }),
  );
  return svg;
}

function createIconSvg(pathD: string, size = 14, cls = 'lm-icon'): SVGSVGElement {
  const svg = svgEl('svg', {
    viewBox: '0 0 20 20',
    width: String(size),
    height: String(size),
    class: cls,
    'aria-hidden': 'true',
  });
  svg.append(
    svgEl('path', {
      d: pathD,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.65',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }),
  );
  return svg;
}

const ICON_REFRESH = 'M16.2 10a6.2 6.2 0 1 1-1.56-4.12M16.2 3.8v3.1h-3.1';
const ICON_WARN = 'M10 3.2L17.4 16H2.6L10 3.2ZM10 8v3.8M10 14.1v.2';
const ICON_LINK = 'M8.5 11.5l3-3M6.8 9.2l-1.5 1.5a2.6 2.6 0 0 0 3.7 3.7l1.5-1.5M13.2 10.8l1.5-1.5a2.6 2.6 0 0 0-3.7-3.7L9.5 7.1';
const ICON_SHARE = 'M6.5 10a2.2 2.2 0 1 0 0 .01M14.2 5.8a2 2 0 1 0 0 .01M14.2 14.2a2 2 0 1 0 0 .01M8.4 9l3.9-2.2M8.4 11l3.9 2.2';
const ICON_GROUP = 'M7.2 9.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4ZM13.5 9.8a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8ZM3.5 15.2c.4-2.1 1.9-3.3 3.7-3.3s3.3 1.2 3.7 3.3M11.6 15.2c.3-1.6 1.3-2.6 2.8-2.6 1.2 0 2.1.7 2.5 2.1';
const ICON_SPARK = 'M10 3.2l1.6 4.4 4.4 1.6-4.4 1.6L10 15.2l-1.6-4.4-4.4-1.6 4.4-1.6L10 3.2Z';
const ICON_SEARCH = 'M9.2 14.8a5.6 5.6 0 1 0 0-11.2 5.6 5.6 0 0 0 0 11.2ZM13.5 13.5L16.8 16.8';
const ICON_COPY = 'M7.2 7.2h8.2v9.2H7.2zM4.6 12.8V4.6h8.2';
const ICON_CHECK = 'M4.5 10.4l3.4 3.4 7.6-7.6';

/** 指标卡（带微图标与可选语义角标）。 */
function makeStatCard(
  ui: Ui,
  opts: {
    title: string;
    value: string;
    desc: string;
    iconPath: string;
    tone?: 'ok' | 'accent' | 'warn' | 'muted';
    badge?: string;
  },
): HTMLElement {
  const card = ui.h('div', `lm-stat-card${opts.tone ? ` is-${opts.tone}` : ''}`);
  const head = ui.h('div', 'lm-stat-head');
  const labelWrap = ui.h('div', 'lm-stat-label-wrap');
  const iconBox = ui.h('span', 'lm-stat-icon');
  iconBox.append(createIconSvg(opts.iconPath, 13));
  labelWrap.append(iconBox, ui.h('span', 'lm-stat-title', opts.title));
  head.append(labelWrap);
  if (opts.badge) {
    head.append(ui.h('span', `lm-stat-badge${opts.tone ? ` is-${opts.tone}` : ''}`, opts.badge));
  }
  card.append(
    head,
    ui.h('div', 'lm-stat-value', opts.value),
    ui.h('div', 'lm-stat-desc', opts.desc),
  );
  return card;
}

/** 轻量复制按钮，带「已复制」瞬时反馈。 */
function makeCopyButton(
  ui: Ui,
  text: string,
  signal: AbortSignal,
  label = '复制',
): HTMLButtonElement {
  const btn = ui.h('button', 'lm-mini-btn') as HTMLButtonElement;
  btn.type = 'button';
  const renderLabel = (copied: boolean) => {
    btn.innerHTML = '';
    btn.append(
      createIconSvg(copied ? ICON_CHECK : ICON_COPY, 12),
      ui.h('span', '', copied ? '已复制' : label),
    );
    btn.classList.toggle('is-copied', copied);
  };
  renderLabel(false);
  btn.addEventListener('click', () => {
    void copyText(text).then((ok) => {
      if (!ok) return;
      renderLabel(true);
      window.setTimeout(() => {
        if (!signal.aborted) renderLabel(false);
      }, 1500);
    });
  }, { signal });
  return btn;
}

/** 上下文绑定格子（2×2 网格单元）。 */
function makeBindTile(
  ui: Ui,
  key: string,
  value: string,
  opts: { mono?: boolean; copyable?: boolean; signal?: AbortSignal; empty?: boolean } = {},
): HTMLElement {
  const tile = ui.h('div', 'lm-bind-tile');
  const head = ui.h('div', 'lm-bind-tile-head');
  head.append(ui.h('span', 'lm-bind-key', key));
  if (opts.copyable && !opts.empty && value && opts.signal) {
    head.append(makeCopyButton(ui, value, opts.signal));
  }
  const valCls = `lm-bind-val${opts.mono ? ' is-mono' : ''}${opts.empty ? ' is-empty' : ''}`;
  tile.append(head, ui.h('div', valCls, value));
  return tile;
}

const bridgePanel: WebUiPanel = {
  mount(ctx: WebUiPanelContext) {
    const { ui, root } = ctx;
    const msg = ui.msgline();
    const container = ui.h('div', 'lm-container');
    root.append(msg, container);

    let activeTab: TabKey = 'overview';
    let lastStatus: StatusData | null = null;
    let isRefreshing = false;
    let diagOpen = false;
    let saveNotice = '';
    let saveNoticeTone: 'ok' | 'bad' = 'ok';
    let saveNoticeTimer: number | null = null;
    const pendingKeys = new Set<string>();

    const searchState = {
      query: '',
      limit: 8,
      loading: false,
      searched: false,
      response: null as PreviewSearchResponse | null,
      error: '',
    };

    const profileState = {
      loading: false,
      loaded: false,
      response: null as PreviewProfileResponse | null,
      error: '',
    };

    const heroSlot = ui.h('div', 'lm-slot');
    const bodySlot = ui.h('div', 'lm-tab-body');
    container.append(heroSlot, bodySlot);

    // 记忆试查页签的局部容器引用：只更新结果区或档案区，绝不重绘输入框
    let searchScopeSlot: HTMLElement | null = null;
    let searchResultsSlot: HTMLElement | null = null;
    let searchProfileSlot: HTMLElement | null = null;
    let searchInputRef: HTMLInputElement | null = null;
    let searchBtnRef: HTMLButtonElement | null = null;
    let profileBtnRef: HTMLButtonElement | null = null;
    let saveToastSlot: HTMLElement | null = null;

    const showSaveNotice = (text: string, tone: 'ok' | 'bad' = 'ok') => {
      saveNotice = text;
      saveNoticeTone = tone;
      if (saveNoticeTimer !== null) window.clearTimeout(saveNoticeTimer);
      renderSaveToast();
      saveNoticeTimer = window.setTimeout(() => {
        saveNoticeTimer = null;
        saveNotice = '';
        renderSaveToast();
      }, 2400);
    };

    const renderSaveToast = () => {
      if (!saveToastSlot) return;
      saveToastSlot.innerHTML = '';
      if (!saveNotice) return;
      saveToastSlot.append(
        ui.h('span', `lm-save-toast is-${saveNoticeTone}`, saveNotice),
      );
    };

    const switchTab = (next: TabKey) => {
      if (next === activeTab) return;
      activeTab = next;
      if (lastStatus) renderHero(lastStatus);
      renderActiveBody();
      if (activeTab === 'search' && lastStatus?.ok && !profileState.loaded && !profileState.loading) {
        void loadProfile();
      }
    };

    /** 统一 Hero 顶栏：左侧徽标+状态+版本胶囊，右侧集成胶囊 Tab + 刷新按钮。 */
    const renderHero = (s: StatusData) => {
      heroSlot.innerHTML = '';
      const toneClass = s.probing
        ? 'is-probing'
        : s.ok
          ? (s.upstreamConnected ? 'is-ok' : 'is-warn')
          : 'is-bad';

      const hero = ui.h('div', `lm-hero ${toneClass}`);

      // 左区：徽标 + 主状态 + 元信息条
      const left = ui.h('div', 'lm-hero-left');
      const logoWrap = ui.h('div', 'lm-logo-wrap');
      logoWrap.append(createLogoSvg(), ui.h('span', `lm-pulse-dot ${toneClass}`));

      const info = ui.h('div', 'lm-hero-info');
      const titleRow = ui.h('div', 'lm-hero-title-row');
      const stateText = s.probing
        ? '正在探测记忆桥接…'
        : s.ok
          ? (s.upstreamConnected ? '记忆桥接已就绪' : '桥接已连 · 记忆库未就绪')
          : '记忆桥接未连接';
      const statusBadgeText = s.probing
        ? '检测中'
        : s.ok
          ? (s.upstreamConnected ? '在线' : '半可用')
          : '离线';
      titleRow.append(
        ui.h('div', 'lm-hero-title', stateText),
        ui.h('span', `lm-status-chip ${toneClass}`, statusBadgeText),
      );

      const metaRow = ui.h('div', 'lm-hero-meta');
      if (s.probing) {
        metaRow.append(ui.h('span', 'lm-meta-item', `探测地址 ${s.bridgeUrl}`));
      } else if (s.ok) {
        metaRow.append(
          ui.h('span', 'lm-meta-item', `桥接 ${s.bridgeVersion || '已连'}`),
          ui.h('span', 'lm-meta-sep', '·'),
          ui.h('span', 'lm-meta-item', `LivingMemory ${s.upstreamVersion || '未知'}`),
          ui.h('span', 'lm-meta-sep', '·'),
          ui.h('span', 'lm-meta-item', `${s.toolsCount} 个工具已挂载`),
        );
      } else {
        metaRow.append(ui.h('span', 'lm-meta-item is-err', s.error || `无法连接 ${s.bridgeUrl}`));
      }
      info.append(titleRow, metaRow);
      left.append(logoWrap, info);

      // 右区：胶囊 Tab 切换 + 刷新按钮
      const right = ui.h('div', 'lm-hero-right');
      const tabs = ui.h('div', 'lm-tab-pills');
      const tabDefs: Array<{ key: TabKey; label: string }> = [
        { key: 'overview', label: '运行总览' },
        { key: 'search', label: '记忆试查' },
      ];
      for (const td of tabDefs) {
        const btn = ui.h('button', `lm-tab-pill${activeTab === td.key ? ' is-active' : ''}`, td.label) as HTMLButtonElement;
        btn.type = 'button';
        btn.addEventListener('click', () => switchTab(td.key), { signal: ctx.signal });
        tabs.append(btn);
      }

      const refreshBtn = ui.h('button', `lm-refresh-btn${isRefreshing ? ' is-loading' : ''}`) as HTMLButtonElement;
      refreshBtn.type = 'button';
      refreshBtn.disabled = isRefreshing;
      refreshBtn.title = '重新探测桥接状态、同步工具表并刷新计时器';
      refreshBtn.append(
        createIconSvg(ICON_REFRESH, 13, 'lm-btn-icon'),
        ui.h('span', '', isRefreshing ? '刷新中' : '刷新'),
      );
      refreshBtn.addEventListener('click', () => {
        void handleRefresh();
      }, { signal: ctx.signal });

      right.append(tabs, refreshBtn);
      hero.append(left, right);
      heroSlot.append(hero);
    };

    /** 热写回单个高频配置并刷新计时器与状态。 */
    const updateQuickConfig = async (
      key: string,
      groupId: string,
      values: Record<string, string | boolean>,
      successLabel: string,
    ) => {
      if (pendingKeys.has(key)) return;
      pendingKeys.add(key);
      if (lastStatus && activeTab === 'overview') renderOverview(lastStatus);
      try {
        await ctx.setConfig(groupId, values);
        const next = await ctx.invoke<StatusData>('refresh');
        lastStatus = next;
        msg.textContent = '';
        msg.classList.remove('bad');
        renderHero(next);
        if (activeTab === 'overview') renderOverview(next);
        else renderSearchScope(next);
        showSaveNotice(successLabel, 'ok');
      } catch (err) {
        showSaveNotice(`保存失败：${errText(err)}`, 'bad');
        if (lastStatus && activeTab === 'overview') renderOverview(lastStatus);
      } finally {
        pendingKeys.delete(key);
        if (lastStatus && activeTab === 'overview') renderOverview(lastStatus);
      }
    };

    /** Tab 1：运行总览。 */
    const renderOverview = (s: StatusData) => {
      searchScopeSlot = null;
      searchResultsSlot = null;
      searchProfileSlot = null;
      searchInputRef = null;
      searchBtnRef = null;
      profileBtnRef = null;
      bodySlot.innerHTML = '';

      // 1. 置顶告警条（合并桥端警告与不可用工具）
      const alertItems: Array<{ kind: string; text: string }> = [
        ...s.warnings.map((w) => ({ kind: w.kind, text: w.text })),
        ...s.unavailableTools.map((t) => ({ kind: `工具受限 · ${t.name}`, text: t.reason })),
      ];
      if (alertItems.length > 0) {
        const banner = ui.h('div', 'lm-alert-banner');
        const head = ui.h('div', 'lm-alert-head');
        head.append(
          createIconSvg(ICON_WARN, 15, 'lm-alert-icon'),
          ui.h('span', 'lm-alert-title', `有 ${alertItems.length} 项状态需要留意`),
        );
        const list = ui.h('div', 'lm-alert-list');
        for (const item of alertItems) {
          const row = ui.h('div', 'lm-alert-row');
          row.append(ui.h('span', 'lm-alert-kind', item.kind), ui.h('span', 'lm-alert-text', item.text));
          list.append(row);
        }
        banner.append(head, list);
        bodySlot.append(banner);
      }

      // 离线排查三步引导
      if (!s.ok && !s.probing) {
        const guideSec = ui.h('div', 'lm-section lm-guide-section');
        const guideHead = ui.h('div', 'lm-section-head');
        const retryBtn = ui.h('button', 'lm-mini-btn is-primary', '重新检测') as HTMLButtonElement;
        retryBtn.type = 'button';
        retryBtn.addEventListener('click', () => { void handleRefresh(); }, { signal: ctx.signal });
        guideHead.append(ui.h('span', 'lm-section-title', '连接排查步骤'), retryBtn);

        const guideGrid = ui.h('div', 'lm-guide-grid');
        const steps = [
          { num: '1', title: '确认 AstrBot 正在运行', desc: '检查 AstrBot 进程与 astrbot_plugin_coopanion_livingmemory 插件是否已启用。' },
          { num: '2', title: '核对桥接服务地址', desc: `当前目标 ${s.bridgeUrl}，需与 AstrBot 侧监听端口完全一致。` },
          { num: '3', title: '核对鉴权 Token', desc: '若 AstrBot 侧设置了校验 token，需在「配置」页填写一致的值。' },
        ];
        for (const st of steps) {
          const card = ui.h('div', 'lm-guide-card');
          card.append(
            ui.h('span', 'lm-guide-num', st.num),
            ui.h('div', 'lm-guide-title', st.title),
            ui.h('div', 'lm-guide-desc', st.desc),
          );
          guideGrid.append(card);
        }
        guideSec.append(guideHead, guideGrid);
        bodySlot.append(guideSec);
      }

      // 2. 4 格核心运行指标
      const readLabel = scopeLabel(s.groupMemoryReadScope);
      const writeLabel = scopeLabel(s.groupMemoryWriteScope);
      const autoReflectText = s.autoReflection === null ? '未上报' : s.autoReflection ? '已开启' : '已关闭';
      const autoReflectTone = s.autoReflection === null ? 'muted' : s.autoReflection ? 'ok' : 'muted';
      const autoReflectDesc = s.autoReflection === null
        ? '桥端未返回反思策略状态'
        : s.autoReflection
          ? '后台定期归纳对话进入长期记忆'
          : '仅通过记忆工具或手动触发沉淀';

      const statGrid = ui.h('div', 'lm-grid-4');
      statGrid.append(
        makeStatCard(ui, {
          title: '运行模式',
          value: s.usageLabel || s.usageMode || '未上报',
          desc: s.usageMode === 'local' ? '不接入外部平台，独立桌宠会话' : '与 AstrBot 共用一套记忆链路',
          iconPath: ICON_LINK,
          tone: s.ok ? 'accent' : 'muted',
        }),
        makeStatCard(ui, {
          title: '记忆共享',
          value: s.shareLabel || s.shareMode || '未上报',
          desc: s.shareMode === 'pet_only' ? '桌宠独立记，与 AstrBot 隔离' : '桌宠与 AstrBot 共用图谱与记忆',
          iconPath: ICON_SHARE,
          tone: s.shareMode === 'pet_only' ? 'warn' : 'ok',
        }),
        makeStatCard(ui, {
          title: '群聊记忆策略',
          value: `读 ${readLabel} · 写 ${writeLabel}`,
          desc: '控制群聊消息的检索注入与写入范围',
          iconPath: ICON_GROUP,
          tone: 'accent',
        }),
        makeStatCard(ui, {
          title: '自动反思',
          value: autoReflectText,
          desc: autoReflectDesc,
          iconPath: ICON_SPARK,
          tone: autoReflectTone,
          badge: s.autoReflection === true ? '运行中' : undefined,
        }),
      );
      bodySlot.append(statGrid);

      // 3. 高频快捷控制（热写回，立即刷新计时器生效）
      const qc = s.quickConfig;
      if (qc) {
        const ctrlSec = ui.h('div', 'lm-section');
        const ctrlHead = ui.h('div', 'lm-section-head');
        const headLeft = ui.h('div', 'lm-section-head-left');
        headLeft.append(
          ui.h('span', 'lm-section-title', '高频快捷控制'),
          ui.h('span', 'lm-section-sub', '改动即时写回并生效'),
        );
        saveToastSlot = ui.h('div', 'lm-save-toast-slot');
        renderSaveToast();
        ctrlHead.append(headLeft, saveToastSlot);
        ctrlSec.append(ctrlHead);

        // 记忆模式分段切换
        const modeBar = ui.h('div', 'lm-quick-mode-row');
        const modeInfo = ui.h('div', 'lm-quick-mode-info');
        modeInfo.append(
          ui.h('div', 'lm-quick-label', '桌宠记忆归属'),
          ui.h('div', 'lm-quick-desc', '决定桌宠对话与 AstrBot 是否共享同一份长期记忆'),
        );
        const modeSeg = ui.h('div', 'lm-mode-seg');
        const modes: Array<{ value: '与 AstrBot 共享' | '桌宠单独一份'; label: string }> = [
          { value: '与 AstrBot 共享', label: '与 AstrBot 共享' },
          { value: '桌宠单独一份', label: '桌宠单独一份' },
        ];
        const modeBusy = pendingKeys.has('memoryMode');
        for (const m of modes) {
          const isActive = qc.memoryMode === m.value;
          const btn = ui.h('button', `lm-mode-btn${isActive ? ' is-active' : ''}`, m.label) as HTMLButtonElement;
          btn.type = 'button';
          btn.disabled = modeBusy || isActive;
          btn.addEventListener('click', () => {
            void updateQuickConfig(
              'memoryMode',
              'livingmemory-memory-mode',
              { 'worlds.livingmemory.memoryMode': m.value },
              `已切换为「${m.label}」`,
            );
          }, { signal: ctx.signal });
          modeSeg.append(btn);
        }
        modeBar.append(modeInfo, modeSeg);
        ctrlSec.append(modeBar);

        // 三个高频布尔开关卡片
        const toggleGrid = ui.h('div', 'lm-toggle-grid');
        const toggles: Array<{
          key: string;
          groupId: string;
          propKey: string;
          title: string;
          desc: string;
          checked: boolean;
        }> = [
          {
            key: 'sessionSeedRecall',
            groupId: 'livingmemory-recall',
            propKey: 'worlds.livingmemory.sessionSeedRecall',
            title: '开场记忆带出',
            desc: `最多 ${qc.sessionSeedTopK} 条 · ${qc.sessionSeedMaxChars} 字`,
            checked: qc.sessionSeedRecall,
          },
          {
            key: 'autoRecall',
            groupId: 'livingmemory-recall',
            propKey: 'worlds.livingmemory.autoRecall',
            title: '实时相关召回',
            desc: `每轮 ${qc.recallTopK} 条 · ${qc.recallMaxChars} 字`,
            checked: qc.autoRecall,
          },
          {
            key: 'autoCapture',
            groupId: 'livingmemory-capture',
            propKey: 'worlds.livingmemory.autoCapture',
            title: '自动收集对话',
            desc: `≥ ${qc.captureMinLength} 字自动沉淀`,
            checked: qc.autoCapture,
          },
        ];

        for (const t of toggles) {
          const busy = pendingKeys.has(t.key);
          const item = ui.h('label', `lm-toggle-card${t.checked ? ' is-on' : ''}${busy ? ' is-busy' : ''}`);
          const textWrap = ui.h('div', 'lm-toggle-text');
          textWrap.append(
            ui.h('div', 'lm-quick-label', t.title),
            ui.h('div', 'lm-quick-desc', t.desc),
          );

          const switchWrap = ui.h('span', 'lm-switch');
          const input = ui.h('input', 'lm-switch-input') as HTMLInputElement;
          input.type = 'checkbox';
          input.checked = t.checked;
          input.disabled = busy;
          input.addEventListener('change', () => {
            const nextVal = input.checked;
            void updateQuickConfig(
              t.key,
              t.groupId,
              { [t.propKey]: nextVal },
              `${t.title}已${nextVal ? '开启' : '关闭'}`,
            );
          }, { signal: ctx.signal });
          switchWrap.append(input, ui.h('span', 'lm-switch-track'));
          item.append(textWrap, switchWrap);
          toggleGrid.append(item);
        }
        ctrlSec.append(toggleGrid);
        bodySlot.append(ctrlSec);
      } else {
        saveToastSlot = null;
      }

      // 4. 上游能力矩阵
      const capSec = ui.h('div', 'lm-section');
      const capHead = ui.h('div', 'lm-section-head');
      const allOk = s.capsTotal > 0 && s.capsDisabled === 0;
      capHead.append(
        ui.h('span', 'lm-section-title', '上游能力矩阵'),
        ui.pill(
          s.capsTotal === 0 ? '无数据' : allOk ? `全部就绪 ${s.capsTotal}/${s.capsTotal}` : `${s.capsDisabled} 项降级`,
          s.capsTotal === 0 ? 'plain' : allOk ? 'on' : 'off',
        ),
      );
      capSec.append(capHead);

      if (s.capabilities.length > 0) {
        const capPills = ui.h('div', 'lm-cap-pills');
        for (const c of s.capabilities) {
          const cls = c.enabled ? 'is-on' : c.pending ? 'is-pending' : 'is-off';
          const pill = ui.h('div', `lm-cap-pill ${cls}`);
          if (c.reason) pill.title = c.reason;
          pill.append(ui.h('span', 'lm-cap-dot'), ui.h('span', 'lm-cap-label', c.label));
          if (!c.enabled && c.reason) {
            pill.append(ui.h('span', 'lm-cap-reason', c.reason));
          }
          capPills.append(pill);
        }
        capSec.append(capPills);
      } else {
        capSec.append(ui.h('div', 'lm-empty', '桥端暂未上报能力清单'));
      }
      bodySlot.append(capSec);

      // 5. 绑定上下文（2×2 清晰信息格）
      const bindSec = ui.h('div', 'lm-section');
      const bindHead = ui.h('div', 'lm-section-head');
      bindHead.append(
        ui.h('span', 'lm-section-title', '当前绑定上下文'),
        ui.h('span', 'lm-section-sub', '实际用于检索与沉淀的会话和人格'),
      );
      bindSec.append(bindHead);

      const bindGrid = ui.h('div', 'lm-bind-grid');
      bindGrid.append(
        makeBindTile(ui, '当前作用域会话', s.sessionId || '默认会话（自动识别）', {
          mono: true,
          copyable: !!s.sessionId,
          empty: !s.sessionId,
          signal: ctx.signal,
        }),
        makeBindTile(ui, '最近入站会话', s.recentInboundSession || '尚无入站记录', {
          mono: true,
          copyable: !!s.recentInboundSession,
          empty: !s.recentInboundSession,
          signal: ctx.signal,
        }),
        makeBindTile(ui, '桥端默认人格', s.defaultPersona || '未指定', {
          empty: !s.defaultPersona,
        }),
        makeBindTile(ui, '桌宠隔离人格', s.petPersona || '跟随桥端默认', {
          empty: !s.petPersona,
        }),
      );
      bindSec.append(bindGrid);
      bodySlot.append(bindSec);

      // 6. 可折叠「内部诊断与游标」（刷新时保留展开状态）
      const diagDetails = ui.h('details', 'lm-details') as HTMLDetailsElement;
      diagDetails.open = diagOpen;
      diagDetails.addEventListener('toggle', () => {
        diagOpen = diagDetails.open;
      }, { signal: ctx.signal });

      const summary = ui.h('summary', 'lm-details-summary');
      const failBadge = s.pushFailStreak > 0 ? ` · 失败 ${s.pushFailStreak}` : '';
      summary.append(
        ui.h('span', 'lm-details-title', '内部诊断、游标与工具清单'),
        ui.h('span', 'lm-details-meta', `捕获 ${s.captureCursor} · 召回 ${s.recallCursor}${failBadge}`),
      );

      const diagBody = ui.h('div', 'lm-details-body');
      const metricGrid = ui.h('div', 'lm-diag-metrics');
      const diagPairs: Array<[string, string, boolean?]> = [
        ['召回游标', String(s.recallCursor)],
        ['已处理游标', String(s.lastHandledCursor)],
        ['召回轮询游标', String(s.recallTickCursor)],
        ['捕获游标', String(s.captureCursor)],
        ['缺失会话计数', String(s.missingSessionTotal), s.missingSessionTotal > 0],
        ['连续推送失败', String(s.pushFailStreak), s.pushFailStreak > 0],
      ];
      for (const [k, v, warn] of diagPairs) {
        const m = ui.h('div', `lm-diag-metric${warn ? ' is-warn' : ''}`);
        m.append(ui.h('span', 'lm-diag-key', k), ui.h('span', 'lm-diag-val', v));
        metricGrid.append(m);
      }
      diagBody.append(metricGrid);

      const addrRow = ui.h('div', 'lm-diag-line');
      addrRow.append(
        ui.h('span', 'lm-diag-key', '桥接地址'),
        ui.h('span', 'lm-diag-addr', s.bridgeUrl),
        makeCopyButton(ui, s.bridgeUrl, ctx.signal),
      );
      diagBody.append(addrRow);

      if (s.toolsList && s.toolsList.length > 0) {
        const toolsWrap = ui.h('div', 'lm-diag-tools');
        toolsWrap.append(ui.h('div', 'lm-diag-key', `已挂载工具 (${s.toolsList.length})`));
        const toolChips = ui.h('div', 'lm-tool-chips');
        for (const name of s.toolsList) {
          toolChips.append(ui.h('span', 'lm-tool-chip', name));
        }
        toolsWrap.append(toolChips);
        diagBody.append(toolsWrap);
      }

      diagDetails.append(summary, diagBody);
      bodySlot.append(diagDetails);

      bodySlot.append(
        ui.h('div', 'lm-foot-note', '完整 17 项参数（条数上限、去重窗口、连接地址、Token、旧配置兼容等）保留在宿主「配置」页。'),
      );
    };

    /** 仅更新试查页顶部的作用域条（不触碰输入框）。 */
    const renderSearchScope = (s: StatusData | null) => {
      if (!searchScopeSlot) return;
      searchScopeSlot.innerHTML = '';
      const sessionText = s?.sessionId || (s?.usageMode === 'local' ? '本地默认' : '未绑定');
      const personaText = s ? activePersonaLabel(s) : '未知';
      const modeText = s ? (s.shareLabel || s.shareMode || '共享') : '未知';

      const tags = ui.h('div', 'lm-scope-tags');
      tags.append(
        ui.h('span', 'lm-scope-chip', `会话：${sessionText}`),
        ui.h('span', 'lm-scope-chip', `人格：${personaText}`),
        ui.h('span', 'lm-scope-chip', `模式：${modeText}`),
      );
      searchScopeSlot.append(tags, ui.pill('只读试查', 'plain'));
    };

    /** 仅更新记忆检索结果区（保留输入框焦点与输入内容）。 */
    const renderSearchResults = () => {
      if (!searchResultsSlot) return;
      searchResultsSlot.innerHTML = '';
      if (searchBtnRef) {
        searchBtnRef.disabled = searchState.loading;
        searchBtnRef.textContent = searchState.loading ? '试查中…' : '试查';
      }

      if (searchState.loading) {
        searchResultsSlot.append(ui.placeholder('正在按当前作用域检索记忆…'));
        return;
      }
      if (searchState.error) {
        searchResultsSlot.append(ui.h('div', 'lm-inline-error', searchState.error));
        return;
      }
      if (!searchState.searched) {
        const emptyBox = ui.h('div', 'lm-search-empty');
        emptyBox.append(
          ui.h('div', 'lm-search-empty-text', '输入关键词后点击「试查」，可查看桌宠此刻能检索到的长期记忆、相关度评分与归属范围。'),
        );
        const sugRow = ui.h('div', 'lm-suggest-row');
        sugRow.append(ui.h('span', 'lm-suggest-label', '试试查：'));
        for (const word of SUGGESTED_QUERIES) {
          const chip = ui.h('button', 'lm-suggest-chip', word) as HTMLButtonElement;
          chip.type = 'button';
          chip.addEventListener('click', () => {
            searchState.query = word;
            if (searchInputRef) searchInputRef.value = word;
            void runSearch();
          }, { signal: ctx.signal });
          sugRow.append(chip);
        }
        emptyBox.append(sugRow);
        searchResultsSlot.append(emptyBox);
        return;
      }

      const res = searchState.response;
      const list = res?.memories || [];
      if (!list.length) {
        const dur = typeof res?.durationMs === 'number' ? `（耗时 ${res.durationMs} ms）` : '';
        searchResultsSlot.append(
          ui.placeholder(`未检索到与「${searchState.query.trim()}」相关的记忆${dur}。`),
        );
        return;
      }

      const maxScore = list.reduce((acc, item) => Math.max(acc, Number(item.score) || 0), 0);
      const isRrfScale = maxScore > 0 && maxScore <= 0.1;

      const durText = typeof res?.durationMs === 'number' ? ` · ${res.durationMs} ms` : '';
      const countLine = ui.h('div', 'lm-result-bar');
      countLine.append(
        ui.h('span', 'lm-result-count', `命中 ${list.length} 条记忆${durText}`),
        ui.h('span', 'lm-section-sub', `作用域：${res?.sessionId || lastStatus?.sessionId || '默认'}`),
      );
      searchResultsSlot.append(countLine);

      if (isRrfScale) {
        searchResultsSlot.append(
          ui.h('div', 'lm-result-note', '当前结果经过多路融合排序（RRF），「相对匹配」表示相对本批首条的匹配程度，悬停可看原始分。'),
        );
      }

      const cards = ui.h('div', 'lm-mem-list');
      list.forEach((item, idx) => {
        const card = ui.h('div', 'lm-mem-card');
        const head = ui.h('div', 'lm-mem-head');

        const rawScore = Number(item.score) || 0;
        const leftGroup = ui.h('div', 'lm-mem-left');
        leftGroup.append(ui.h('span', `lm-rank-badge${idx === 0 ? ' is-top' : ''}`, `第 ${idx + 1}`));

        if (maxScore > 0) {
          const pct = isRrfScale
            ? Math.max(0, Math.min(100, Math.round((rawScore / maxScore) * 100)))
            : Math.max(0, Math.min(100, Math.round(rawScore * 100)));
          const scoreTone = pct >= 75 ? 'is-high' : pct >= 45 ? 'is-mid' : 'is-low';
          const scoreBox = ui.h('div', `lm-score-box ${scoreTone}`);
          scoreBox.title = isRrfScale
            ? `多路融合排序（RRF 原始分 ${rawScore.toFixed(4)}），按本批首条折算相对匹配度`
            : `记忆库综合相关度得分（${rawScore.toFixed(4)}）`;
          const barTrack = ui.h('span', 'lm-score-track');
          const barFill = ui.h('span', 'lm-score-fill');
          barFill.style.width = `${pct}%`;
          barTrack.append(barFill);
          scoreBox.append(
            ui.h('span', 'lm-score-label', isRrfScale ? '相对匹配' : '相关度'),
            barTrack,
            ui.h('span', 'lm-score-num', `${pct}%`),
          );
          leftGroup.append(scoreBox);
        }

        const metaTags = ui.h('div', 'lm-mem-tags');
        if (item.id !== null && item.id !== undefined) {
          metaTags.append(ui.h('span', 'lm-mem-tag', `ID ${item.id}`));
        }
        const dateLabel = formatPreviewTime(item.createTime);
        if (dateLabel) {
          metaTags.append(ui.h('span', 'lm-mem-tag', dateLabel));
        }
        metaTags.append(
          ui.h('span', 'lm-mem-tag', `人格: ${item.personaId || res?.personaId || '默认'}`),
        );

        leftGroup.append(metaTags);

        const copyBtn = makeCopyButton(ui, item.content || '', ctx.signal);
        head.append(leftGroup, copyBtn);

        const body = ui.h('div', 'lm-mem-body', item.content || '（空内容）');
        const foot = ui.h('div', 'lm-mem-foot', `会话：${item.sessionId || res?.sessionId || '默认'}`);

        card.append(head, body, foot);
        cards.append(card);
      });
      searchResultsSlot.append(cards);
    };

    /** 仅更新开场档案预览区（不影响搜索输入框和结果）。 */
    const renderProfileContent = () => {
      if (!searchProfileSlot) return;
      searchProfileSlot.innerHTML = '';
      if (profileBtnRef) {
        profileBtnRef.disabled = profileState.loading;
        profileBtnRef.textContent = profileState.loading
          ? '读取中…'
          : (profileState.loaded ? '刷新档案' : '读取档案');
      }

      if (profileState.loading) {
        searchProfileSlot.append(ui.placeholder('正在读取开场注入档案…'));
        return;
      }
      if (profileState.error) {
        searchProfileSlot.append(ui.h('div', 'lm-inline-error', profileState.error));
        return;
      }
      if (!profileState.loaded) {
        searchProfileSlot.append(ui.placeholder('点击右上角「读取档案」预览当前作用域开场注入的用户档案。'));
        return;
      }
      const text = profileState.response?.profileText || '';
      if (!text) {
        searchProfileSlot.append(ui.placeholder('当前作用域暂无开场注入的 profile 文本。'));
        return;
      }

      const bar = ui.h('div', 'lm-profile-meta');
      const dur = typeof profileState.response?.durationMs === 'number'
        ? ` · ${profileState.response.durationMs} ms`
        : '';
      bar.append(
        ui.h('span', 'lm-section-sub', `${text.length} 字${dur}`),
        makeCopyButton(ui, text, ctx.signal, '复制档案'),
      );
      searchProfileSlot.append(bar, ui.h('pre', 'lm-profile-pre', text));
    };

    const runSearch = async () => {
      const q = searchState.query.trim();
      if (!q) {
        searchState.error = '请输入要试查的关键词';
        searchState.searched = true;
        renderSearchResults();
        return;
      }
      searchState.loading = true;
      searchState.error = '';
      searchState.searched = true;
      renderSearchResults();
      try {
        const res = await ctx.invoke<PreviewSearchResponse>('search', [{
          query: q,
          limit: searchState.limit,
        }]);
        searchState.response = res;
        searchState.error = res.ok ? '' : (res.error || '记忆试查失败');
      } catch (err) {
        searchState.response = null;
        searchState.error = `记忆试查失败：${errText(err)}`;
      } finally {
        searchState.loading = false;
        if (activeTab === 'search') renderSearchResults();
      }
    };

    const loadProfile = async () => {
      profileState.loading = true;
      profileState.error = '';
      if (activeTab === 'search') renderProfileContent();
      try {
        const res = await ctx.invoke<PreviewProfileResponse>('profile', []);
        profileState.loaded = true;
        profileState.response = res;
        profileState.error = res.ok ? '' : (res.error || '读取开场档案失败');
      } catch (err) {
        profileState.loaded = true;
        profileState.response = null;
        profileState.error = `读取开场档案失败：${errText(err)}`;
      } finally {
        profileState.loading = false;
        if (activeTab === 'search') renderProfileContent();
      }
    };

    /** Tab 2：记忆试查与开场档案预览（仅在切入 Tab 时挂载骨架）。 */
    const mountSearchTab = (s: StatusData | null) => {
      saveToastSlot = null;
      bodySlot.innerHTML = '';

      // 1. 作用域提示条
      searchScopeSlot = ui.h('div', 'lm-scope-strip');
      renderSearchScope(s);
      bodySlot.append(searchScopeSlot);

      // 2. 记忆试查卡片
      const searchSec = ui.h('div', 'lm-section');
      const searchHead = ui.h('div', 'lm-section-head');
      const searchTitleWrap = ui.h('div', 'lm-section-head-left');
      searchTitleWrap.append(
        createIconSvg(ICON_SEARCH, 14, 'lm-section-icon'),
        ui.h('span', 'lm-section-title', '语义与图谱记忆试查'),
      );
      searchHead.append(searchTitleWrap, ui.h('span', 'lm-section-hint', '不写入数据 · 不影响去重窗口'));
      searchSec.append(searchHead);

      const bar = ui.h('div', 'lm-search-bar');
      const inputEl = ui.input({
        placeholder: '输入关键词试查桌宠此刻能想起什么（回车直查）…',
        value: searchState.query,
        onInput: (val: string) => {
          searchState.query = val;
        },
      });
      inputEl.classList.add('lm-search-input');
      inputEl.addEventListener('keydown', (e: KeyboardEvent) => {
        if (e.key === 'Enter' && !searchState.loading) {
          e.preventDefault();
          void runSearch();
        }
      }, { signal: ctx.signal });
      searchInputRef = inputEl;

      const limitOptions = [
        { value: '5', label: '5 条' },
        { value: '8', label: '8 条' },
        { value: '12', label: '12 条' },
        { value: '20', label: '20 条' },
      ];
      let limitEl: HTMLSelectElement;
      if (typeof ui.select === 'function') {
        limitEl = ui.select({
          options: limitOptions,
          value: String(searchState.limit),
          onChange: (val: string) => {
            searchState.limit = Number(val) || 8;
          },
        });
      } else {
        limitEl = ui.h('select', 'lm-select') as HTMLSelectElement;
        for (const opt of limitOptions) {
          const o = ui.h('option', '', opt.label) as HTMLOptionElement;
          o.value = opt.value;
          limitEl.append(o);
        }
        limitEl.value = String(searchState.limit);
        limitEl.addEventListener('change', () => {
          searchState.limit = Number(limitEl.value) || 8;
        }, { signal: ctx.signal });
      }
      limitEl.classList.add('lm-limit-select');

      const searchBtn = ui.button(searchState.loading ? '试查中…' : '试查', {
        tone: 'primary',
        onClick: () => runSearch(),
      });
      searchBtn.disabled = searchState.loading;
      searchBtnRef = searchBtn;

      bar.append(inputEl, limitEl, searchBtn);
      searchSec.append(bar);

      searchResultsSlot = ui.h('div', 'lm-search-results');
      renderSearchResults();
      searchSec.append(searchResultsSlot);
      bodySlot.append(searchSec);

      // 3. 开场档案预览卡片
      const profileSec = ui.h('div', 'lm-section');
      const profileHead = ui.h('div', 'lm-section-head');
      const profileBtn = ui.button(
        profileState.loading ? '读取中…' : (profileState.loaded ? '刷新档案' : '读取档案'),
        {
          size: 'sm',
          tone: 'plain',
          onClick: () => loadProfile(),
        },
      );
      profileBtn.disabled = profileState.loading;
      profileBtnRef = profileBtn;
      profileHead.append(
        ui.h('span', 'lm-section-title', '开场注入档案预览（profile）'),
        profileBtn,
      );
      profileSec.append(
        profileHead,
        ui.h('div', 'lm-card-desc', '对应新会话开场通过 /api/memory/profile 自动带出的紧凑用户画像文本。'),
      );

      searchProfileSlot = ui.h('div', 'lm-profile-slot');
      renderProfileContent();
      profileSec.append(searchProfileSlot);
      bodySlot.append(profileSec);
    };

    const renderActiveBody = () => {
      if (!lastStatus) return;
      if (activeTab === 'search') {
        mountSearchTab(lastStatus);
      } else {
        renderOverview(lastStatus);
      }
    };

    const applyStatus = (s: StatusData) => {
      lastStatus = s;
      renderHero(s);
      if (activeTab === 'search' && searchScopeSlot) {
        // 试查页签已挂载：仅刷新作用域条，保留用户输入和检索结果
        renderSearchScope(s);
      } else {
        renderActiveBody();
      }
    };

    const loadStatus = async (status?: StatusData) => {
      let s: StatusData;
      try {
        s = status || await ctx.invoke<StatusData>('status');
      } catch (err) {
        msg.textContent = `读取桥接状态失败：${errText(err)}`;
        msg.classList.add('bad');
        return;
      }
      msg.textContent = '';
      msg.classList.remove('bad');
      applyStatus(s);
    };

    const handleRefresh = async () => {
      if (isRefreshing) return;
      isRefreshing = true;
      if (lastStatus) renderHero(lastStatus);
      try {
        const next = await ctx.invoke<StatusData>('refresh');
        msg.textContent = '';
        msg.classList.remove('bad');
        lastStatus = next;
      } catch (err) {
        msg.textContent = `刷新桥接状态失败：${errText(err)}`;
        msg.classList.add('bad');
      } finally {
        isRefreshing = false;
        if (lastStatus) applyStatus(lastStatus);
      }
    };

    void loadStatus();
  },
  unmount() {},
};

const bundle: WebUiClientBundle = {
  panels: {
    bridge: bridgePanel,
  },
};

export default bundle;
