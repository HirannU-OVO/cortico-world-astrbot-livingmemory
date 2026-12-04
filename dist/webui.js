// src/webui/client.ts
var SVG_NS = "http://www.w3.org/2000/svg";
var SUGGESTED_QUERIES = ["\u504F\u597D", "\u7EA6\u5B9A", "\u4E60\u60EF", "\u6700\u8FD1"];
var errText = (err) => err instanceof Error ? err.message : String(err);
function scopeLabel(scope) {
  return { all: "\u5168\u90E8", allowlist: "\u767D\u540D\u5355", off: "\u5173\u95ED" }[scope] || scope || "\u672A\u4E0A\u62A5";
}
function activePersonaLabel(s) {
  if (s.shareMode === "pet_only") {
    return s.petPersona || s.defaultPersona || "\u8DDF\u968F\u6865\u7AEF\u9ED8\u8BA4";
  }
  return s.defaultPersona || "\u8DDF\u968F\u6865\u7AEF\u9ED8\u8BA4";
}
function formatPreviewTime(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  const ms = /^\d+(?:\.\d+)?$/.test(text) ? Number(text) > 1e11 ? Number(text) : Number(text) * 1e3 : new Date(text).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return text;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return text;
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}
async function copyText(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}
function createLogoSvg() {
  const svg = svgEl("svg", {
    viewBox: "0 0 36 36",
    width: "28",
    height: "28",
    class: "lm-logo-svg",
    "aria-hidden": "true"
  });
  svg.append(
    svgEl("path", {
      d: "M18 5.5L28 11.2V22.8L18 28.5L8 22.8V11.2L18 5.5Z",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.5",
      "stroke-linejoin": "round",
      opacity: "0.35"
    }),
    svgEl("path", {
      d: "M18 5.5V17M18 17L28 11.2M18 17L8 11.2M18 17V28.5M18 17L28 22.8M18 17L8 22.8",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.4",
      "stroke-linecap": "round",
      opacity: "0.72"
    }),
    svgEl("circle", { cx: "18", cy: "17", r: "3.1", fill: "currentColor" }),
    svgEl("circle", { cx: "18", cy: "5.5", r: "2.1", fill: "currentColor", opacity: "0.9" }),
    svgEl("circle", { cx: "28", cy: "11.2", r: "1.9", fill: "currentColor", opacity: "0.78" }),
    svgEl("circle", { cx: "8", cy: "11.2", r: "1.9", fill: "currentColor", opacity: "0.78" }),
    svgEl("circle", { cx: "28", cy: "22.8", r: "1.9", fill: "currentColor", opacity: "0.68" }),
    svgEl("circle", { cx: "8", cy: "22.8", r: "1.9", fill: "currentColor", opacity: "0.68" }),
    svgEl("circle", { cx: "18", cy: "28.5", r: "2.1", fill: "currentColor", opacity: "0.85" })
  );
  return svg;
}
function createIconSvg(pathD, size = 14, cls = "lm-icon") {
  const svg = svgEl("svg", {
    viewBox: "0 0 20 20",
    width: String(size),
    height: String(size),
    class: cls,
    "aria-hidden": "true"
  });
  svg.append(
    svgEl("path", {
      d: pathD,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.65",
      "stroke-linecap": "round",
      "stroke-linejoin": "round"
    })
  );
  return svg;
}
var ICON_REFRESH = "M16.2 10a6.2 6.2 0 1 1-1.56-4.12M16.2 3.8v3.1h-3.1";
var ICON_WARN = "M10 3.2L17.4 16H2.6L10 3.2ZM10 8v3.8M10 14.1v.2";
var ICON_LINK = "M8.5 11.5l3-3M6.8 9.2l-1.5 1.5a2.6 2.6 0 0 0 3.7 3.7l1.5-1.5M13.2 10.8l1.5-1.5a2.6 2.6 0 0 0-3.7-3.7L9.5 7.1";
var ICON_SHARE = "M6.5 10a2.2 2.2 0 1 0 0 .01M14.2 5.8a2 2 0 1 0 0 .01M14.2 14.2a2 2 0 1 0 0 .01M8.4 9l3.9-2.2M8.4 11l3.9 2.2";
var ICON_GROUP = "M7.2 9.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4ZM13.5 9.8a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8ZM3.5 15.2c.4-2.1 1.9-3.3 3.7-3.3s3.3 1.2 3.7 3.3M11.6 15.2c.3-1.6 1.3-2.6 2.8-2.6 1.2 0 2.1.7 2.5 2.1";
var ICON_SPARK = "M10 3.2l1.6 4.4 4.4 1.6-4.4 1.6L10 15.2l-1.6-4.4-4.4-1.6 4.4-1.6L10 3.2Z";
var ICON_SEARCH = "M9.2 14.8a5.6 5.6 0 1 0 0-11.2 5.6 5.6 0 0 0 0 11.2ZM13.5 13.5L16.8 16.8";
var ICON_COPY = "M7.2 7.2h8.2v9.2H7.2zM4.6 12.8V4.6h8.2";
var ICON_CHECK = "M4.5 10.4l3.4 3.4 7.6-7.6";
function makeStatCard(ui, opts) {
  const card = ui.h("div", `lm-stat-card${opts.tone ? ` is-${opts.tone}` : ""}`);
  const head = ui.h("div", "lm-stat-head");
  const labelWrap = ui.h("div", "lm-stat-label-wrap");
  const iconBox = ui.h("span", "lm-stat-icon");
  iconBox.append(createIconSvg(opts.iconPath, 13));
  labelWrap.append(iconBox, ui.h("span", "lm-stat-title", opts.title));
  head.append(labelWrap);
  if (opts.badge) {
    head.append(ui.h("span", `lm-stat-badge${opts.tone ? ` is-${opts.tone}` : ""}`, opts.badge));
  }
  card.append(
    head,
    ui.h("div", "lm-stat-value", opts.value),
    ui.h("div", "lm-stat-desc", opts.desc)
  );
  return card;
}
function makeCopyButton(ui, text, signal, label = "\u590D\u5236") {
  const btn = ui.h("button", "lm-mini-btn");
  btn.type = "button";
  const renderLabel = (copied) => {
    btn.innerHTML = "";
    btn.append(
      createIconSvg(copied ? ICON_CHECK : ICON_COPY, 12),
      ui.h("span", "", copied ? "\u5DF2\u590D\u5236" : label)
    );
    btn.classList.toggle("is-copied", copied);
  };
  renderLabel(false);
  btn.addEventListener("click", () => {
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
function makeBindTile(ui, key, value, opts = {}) {
  const tile = ui.h("div", "lm-bind-tile");
  const head = ui.h("div", "lm-bind-tile-head");
  head.append(ui.h("span", "lm-bind-key", key));
  if (opts.copyable && !opts.empty && value && opts.signal) {
    head.append(makeCopyButton(ui, value, opts.signal));
  }
  const valCls = `lm-bind-val${opts.mono ? " is-mono" : ""}${opts.empty ? " is-empty" : ""}`;
  tile.append(head, ui.h("div", valCls, value));
  return tile;
}
var bridgePanel = {
  mount(ctx) {
    const { ui, root } = ctx;
    const msg = ui.msgline();
    const container = ui.h("div", "lm-container");
    root.append(msg, container);
    let activeTab = "overview";
    let lastStatus = null;
    let isRefreshing = false;
    let diagOpen = false;
    let saveNotice = "";
    let saveNoticeTone = "ok";
    let saveNoticeTimer = null;
    const pendingKeys = /* @__PURE__ */ new Set();
    const searchState = {
      query: "",
      limit: 8,
      loading: false,
      searched: false,
      response: null,
      error: ""
    };
    const profileState = {
      loading: false,
      loaded: false,
      response: null,
      error: ""
    };
    const heroSlot = ui.h("div", "lm-slot");
    const bodySlot = ui.h("div", "lm-tab-body");
    container.append(heroSlot, bodySlot);
    let searchScopeSlot = null;
    let searchResultsSlot = null;
    let searchProfileSlot = null;
    let searchInputRef = null;
    let searchBtnRef = null;
    let profileBtnRef = null;
    let saveToastSlot = null;
    const showSaveNotice = (text, tone = "ok") => {
      saveNotice = text;
      saveNoticeTone = tone;
      if (saveNoticeTimer !== null) window.clearTimeout(saveNoticeTimer);
      renderSaveToast();
      saveNoticeTimer = window.setTimeout(() => {
        saveNoticeTimer = null;
        saveNotice = "";
        renderSaveToast();
      }, 2400);
    };
    const renderSaveToast = () => {
      if (!saveToastSlot) return;
      saveToastSlot.innerHTML = "";
      if (!saveNotice) return;
      saveToastSlot.append(
        ui.h("span", `lm-save-toast is-${saveNoticeTone}`, saveNotice)
      );
    };
    const switchTab = (next) => {
      if (next === activeTab) return;
      activeTab = next;
      if (lastStatus) renderHero(lastStatus);
      renderActiveBody();
      if (activeTab === "search" && lastStatus?.ok && !profileState.loaded && !profileState.loading) {
        void loadProfile();
      }
    };
    const renderHero = (s) => {
      heroSlot.innerHTML = "";
      const toneClass = s.probing ? "is-probing" : s.ok ? s.upstreamConnected ? "is-ok" : "is-warn" : "is-bad";
      const hero = ui.h("div", `lm-hero ${toneClass}`);
      const left = ui.h("div", "lm-hero-left");
      const logoWrap = ui.h("div", "lm-logo-wrap");
      logoWrap.append(createLogoSvg(), ui.h("span", `lm-pulse-dot ${toneClass}`));
      const info = ui.h("div", "lm-hero-info");
      const titleRow = ui.h("div", "lm-hero-title-row");
      const stateText = s.probing ? "\u6B63\u5728\u63A2\u6D4B\u8BB0\u5FC6\u6865\u63A5\u2026" : s.ok ? s.upstreamConnected ? "\u8BB0\u5FC6\u6865\u63A5\u5DF2\u5C31\u7EEA" : "\u6865\u63A5\u5DF2\u8FDE \xB7 \u8BB0\u5FC6\u5E93\u672A\u5C31\u7EEA" : "\u8BB0\u5FC6\u6865\u63A5\u672A\u8FDE\u63A5";
      const statusBadgeText = s.probing ? "\u68C0\u6D4B\u4E2D" : s.ok ? s.upstreamConnected ? "\u5728\u7EBF" : "\u534A\u53EF\u7528" : "\u79BB\u7EBF";
      titleRow.append(
        ui.h("div", "lm-hero-title", stateText),
        ui.h("span", `lm-status-chip ${toneClass}`, statusBadgeText)
      );
      const metaRow = ui.h("div", "lm-hero-meta");
      if (s.probing) {
        metaRow.append(ui.h("span", "lm-meta-item", `\u63A2\u6D4B\u5730\u5740 ${s.bridgeUrl}`));
      } else if (s.ok) {
        metaRow.append(
          ui.h("span", "lm-meta-item", `\u6865\u63A5 ${s.bridgeVersion || "\u5DF2\u8FDE"}`),
          ui.h("span", "lm-meta-sep", "\xB7"),
          ui.h("span", "lm-meta-item", `LivingMemory ${s.upstreamVersion || "\u672A\u77E5"}`),
          ui.h("span", "lm-meta-sep", "\xB7"),
          ui.h("span", "lm-meta-item", `${s.toolsCount} \u4E2A\u5DE5\u5177\u5DF2\u6302\u8F7D`)
        );
      } else {
        metaRow.append(ui.h("span", "lm-meta-item is-err", s.error || `\u65E0\u6CD5\u8FDE\u63A5 ${s.bridgeUrl}`));
      }
      info.append(titleRow, metaRow);
      left.append(logoWrap, info);
      const right = ui.h("div", "lm-hero-right");
      const tabs = ui.h("div", "lm-tab-pills");
      const tabDefs = [
        { key: "overview", label: "\u8FD0\u884C\u603B\u89C8" },
        { key: "search", label: "\u8BB0\u5FC6\u8BD5\u67E5" }
      ];
      for (const td of tabDefs) {
        const btn = ui.h("button", `lm-tab-pill${activeTab === td.key ? " is-active" : ""}`, td.label);
        btn.type = "button";
        btn.addEventListener("click", () => switchTab(td.key), { signal: ctx.signal });
        tabs.append(btn);
      }
      const refreshBtn = ui.h("button", `lm-refresh-btn${isRefreshing ? " is-loading" : ""}`);
      refreshBtn.type = "button";
      refreshBtn.disabled = isRefreshing;
      refreshBtn.title = "\u91CD\u65B0\u63A2\u6D4B\u6865\u63A5\u72B6\u6001\u3001\u540C\u6B65\u5DE5\u5177\u8868\u5E76\u5237\u65B0\u8BA1\u65F6\u5668";
      refreshBtn.append(
        createIconSvg(ICON_REFRESH, 13, "lm-btn-icon"),
        ui.h("span", "", isRefreshing ? "\u5237\u65B0\u4E2D" : "\u5237\u65B0")
      );
      refreshBtn.addEventListener("click", () => {
        void handleRefresh();
      }, { signal: ctx.signal });
      right.append(tabs, refreshBtn);
      hero.append(left, right);
      heroSlot.append(hero);
    };
    const updateQuickConfig = async (key, groupId, values, successLabel) => {
      if (pendingKeys.has(key)) return;
      pendingKeys.add(key);
      if (lastStatus && activeTab === "overview") renderOverview(lastStatus);
      try {
        await ctx.setConfig(groupId, values);
        const next = await ctx.invoke("refresh");
        lastStatus = next;
        msg.textContent = "";
        msg.classList.remove("bad");
        renderHero(next);
        if (activeTab === "overview") renderOverview(next);
        else renderSearchScope(next);
        showSaveNotice(successLabel, "ok");
      } catch (err) {
        showSaveNotice(`\u4FDD\u5B58\u5931\u8D25\uFF1A${errText(err)}`, "bad");
        if (lastStatus && activeTab === "overview") renderOverview(lastStatus);
      } finally {
        pendingKeys.delete(key);
        if (lastStatus && activeTab === "overview") renderOverview(lastStatus);
      }
    };
    const renderOverview = (s) => {
      searchScopeSlot = null;
      searchResultsSlot = null;
      searchProfileSlot = null;
      searchInputRef = null;
      searchBtnRef = null;
      profileBtnRef = null;
      bodySlot.innerHTML = "";
      const alertItems = [
        ...s.warnings.map((w) => ({ kind: w.kind, text: w.text })),
        ...s.unavailableTools.map((t) => ({ kind: `\u5DE5\u5177\u53D7\u9650 \xB7 ${t.name}`, text: t.reason }))
      ];
      if (alertItems.length > 0) {
        const banner = ui.h("div", "lm-alert-banner");
        const head = ui.h("div", "lm-alert-head");
        head.append(
          createIconSvg(ICON_WARN, 15, "lm-alert-icon"),
          ui.h("span", "lm-alert-title", `\u6709 ${alertItems.length} \u9879\u72B6\u6001\u9700\u8981\u7559\u610F`)
        );
        const list = ui.h("div", "lm-alert-list");
        for (const item of alertItems) {
          const row = ui.h("div", "lm-alert-row");
          row.append(ui.h("span", "lm-alert-kind", item.kind), ui.h("span", "lm-alert-text", item.text));
          list.append(row);
        }
        banner.append(head, list);
        bodySlot.append(banner);
      }
      if (!s.ok && !s.probing) {
        const guideSec = ui.h("div", "lm-section lm-guide-section");
        const guideHead = ui.h("div", "lm-section-head");
        const retryBtn = ui.h("button", "lm-mini-btn is-primary", "\u91CD\u65B0\u68C0\u6D4B");
        retryBtn.type = "button";
        retryBtn.addEventListener("click", () => {
          void handleRefresh();
        }, { signal: ctx.signal });
        guideHead.append(ui.h("span", "lm-section-title", "\u8FDE\u63A5\u6392\u67E5\u6B65\u9AA4"), retryBtn);
        const guideGrid = ui.h("div", "lm-guide-grid");
        const steps = [
          { num: "1", title: "\u786E\u8BA4 AstrBot \u6B63\u5728\u8FD0\u884C", desc: "\u68C0\u67E5 AstrBot \u8FDB\u7A0B\u4E0E astrbot_plugin_coopanion_livingmemory \u63D2\u4EF6\u662F\u5426\u5DF2\u542F\u7528\u3002" },
          { num: "2", title: "\u6838\u5BF9\u6865\u63A5\u670D\u52A1\u5730\u5740", desc: `\u5F53\u524D\u76EE\u6807 ${s.bridgeUrl}\uFF0C\u9700\u4E0E AstrBot \u4FA7\u76D1\u542C\u7AEF\u53E3\u5B8C\u5168\u4E00\u81F4\u3002` },
          { num: "3", title: "\u6838\u5BF9\u9274\u6743 Token", desc: "\u82E5 AstrBot \u4FA7\u8BBE\u7F6E\u4E86\u6821\u9A8C token\uFF0C\u9700\u5728\u300C\u914D\u7F6E\u300D\u9875\u586B\u5199\u4E00\u81F4\u7684\u503C\u3002" }
        ];
        for (const st of steps) {
          const card = ui.h("div", "lm-guide-card");
          card.append(
            ui.h("span", "lm-guide-num", st.num),
            ui.h("div", "lm-guide-title", st.title),
            ui.h("div", "lm-guide-desc", st.desc)
          );
          guideGrid.append(card);
        }
        guideSec.append(guideHead, guideGrid);
        bodySlot.append(guideSec);
      }
      const readLabel = scopeLabel(s.groupMemoryReadScope);
      const writeLabel = scopeLabel(s.groupMemoryWriteScope);
      const autoReflectText = s.autoReflection === null ? "\u672A\u4E0A\u62A5" : s.autoReflection ? "\u5DF2\u5F00\u542F" : "\u5DF2\u5173\u95ED";
      const autoReflectTone = s.autoReflection === null ? "muted" : s.autoReflection ? "ok" : "muted";
      const autoReflectDesc = s.autoReflection === null ? "\u6865\u7AEF\u672A\u8FD4\u56DE\u53CD\u601D\u7B56\u7565\u72B6\u6001" : s.autoReflection ? "\u540E\u53F0\u5B9A\u671F\u5F52\u7EB3\u5BF9\u8BDD\u8FDB\u5165\u957F\u671F\u8BB0\u5FC6" : "\u4EC5\u901A\u8FC7\u8BB0\u5FC6\u5DE5\u5177\u6216\u624B\u52A8\u89E6\u53D1\u6C89\u6DC0";
      const statGrid = ui.h("div", "lm-grid-4");
      statGrid.append(
        makeStatCard(ui, {
          title: "\u8FD0\u884C\u6A21\u5F0F",
          value: s.usageLabel || s.usageMode || "\u672A\u4E0A\u62A5",
          desc: s.usageMode === "local" ? "\u4E0D\u63A5\u5165\u5916\u90E8\u5E73\u53F0\uFF0C\u72EC\u7ACB\u684C\u5BA0\u4F1A\u8BDD" : "\u4E0E AstrBot \u5171\u7528\u4E00\u5957\u8BB0\u5FC6\u94FE\u8DEF",
          iconPath: ICON_LINK,
          tone: s.ok ? "accent" : "muted"
        }),
        makeStatCard(ui, {
          title: "\u8BB0\u5FC6\u5171\u4EAB",
          value: s.shareLabel || s.shareMode || "\u672A\u4E0A\u62A5",
          desc: s.shareMode === "pet_only" ? "\u684C\u5BA0\u72EC\u7ACB\u8BB0\uFF0C\u4E0E AstrBot \u9694\u79BB" : "\u684C\u5BA0\u4E0E AstrBot \u5171\u7528\u56FE\u8C31\u4E0E\u8BB0\u5FC6",
          iconPath: ICON_SHARE,
          tone: s.shareMode === "pet_only" ? "warn" : "ok"
        }),
        makeStatCard(ui, {
          title: "\u7FA4\u804A\u8BB0\u5FC6\u7B56\u7565",
          value: `\u8BFB ${readLabel} \xB7 \u5199 ${writeLabel}`,
          desc: "\u63A7\u5236\u7FA4\u804A\u6D88\u606F\u7684\u68C0\u7D22\u6CE8\u5165\u4E0E\u5199\u5165\u8303\u56F4",
          iconPath: ICON_GROUP,
          tone: "accent"
        }),
        makeStatCard(ui, {
          title: "\u81EA\u52A8\u53CD\u601D",
          value: autoReflectText,
          desc: autoReflectDesc,
          iconPath: ICON_SPARK,
          tone: autoReflectTone,
          badge: s.autoReflection === true ? "\u8FD0\u884C\u4E2D" : void 0
        })
      );
      bodySlot.append(statGrid);
      const qc = s.quickConfig;
      if (qc) {
        const ctrlSec = ui.h("div", "lm-section");
        const ctrlHead = ui.h("div", "lm-section-head");
        const headLeft = ui.h("div", "lm-section-head-left");
        headLeft.append(
          ui.h("span", "lm-section-title", "\u9AD8\u9891\u5FEB\u6377\u63A7\u5236"),
          ui.h("span", "lm-section-sub", "\u6539\u52A8\u5373\u65F6\u5199\u56DE\u5E76\u751F\u6548")
        );
        saveToastSlot = ui.h("div", "lm-save-toast-slot");
        renderSaveToast();
        ctrlHead.append(headLeft, saveToastSlot);
        ctrlSec.append(ctrlHead);
        const modeBar = ui.h("div", "lm-quick-mode-row");
        const modeInfo = ui.h("div", "lm-quick-mode-info");
        modeInfo.append(
          ui.h("div", "lm-quick-label", "\u684C\u5BA0\u8BB0\u5FC6\u5F52\u5C5E"),
          ui.h("div", "lm-quick-desc", "\u51B3\u5B9A\u684C\u5BA0\u5BF9\u8BDD\u4E0E AstrBot \u662F\u5426\u5171\u4EAB\u540C\u4E00\u4EFD\u957F\u671F\u8BB0\u5FC6")
        );
        const modeSeg = ui.h("div", "lm-mode-seg");
        const modes = [
          { value: "\u4E0E AstrBot \u5171\u4EAB", label: "\u4E0E AstrBot \u5171\u4EAB" },
          { value: "\u684C\u5BA0\u5355\u72EC\u4E00\u4EFD", label: "\u684C\u5BA0\u5355\u72EC\u4E00\u4EFD" }
        ];
        const modeBusy = pendingKeys.has("memoryMode");
        for (const m of modes) {
          const isActive = qc.memoryMode === m.value;
          const btn = ui.h("button", `lm-mode-btn${isActive ? " is-active" : ""}`, m.label);
          btn.type = "button";
          btn.disabled = modeBusy || isActive;
          btn.addEventListener("click", () => {
            void updateQuickConfig(
              "memoryMode",
              "livingmemory-memory-mode",
              { "worlds.livingmemory.memoryMode": m.value },
              `\u5DF2\u5207\u6362\u4E3A\u300C${m.label}\u300D`
            );
          }, { signal: ctx.signal });
          modeSeg.append(btn);
        }
        modeBar.append(modeInfo, modeSeg);
        ctrlSec.append(modeBar);
        const toggleGrid = ui.h("div", "lm-toggle-grid");
        const toggles = [
          {
            key: "sessionSeedRecall",
            groupId: "livingmemory-recall",
            propKey: "worlds.livingmemory.sessionSeedRecall",
            title: "\u5F00\u573A\u8BB0\u5FC6\u5E26\u51FA",
            desc: `\u6700\u591A ${qc.sessionSeedTopK} \u6761 \xB7 ${qc.sessionSeedMaxChars} \u5B57`,
            checked: qc.sessionSeedRecall
          },
          {
            key: "autoRecall",
            groupId: "livingmemory-recall",
            propKey: "worlds.livingmemory.autoRecall",
            title: "\u5B9E\u65F6\u76F8\u5173\u53EC\u56DE",
            desc: `\u6BCF\u8F6E ${qc.recallTopK} \u6761 \xB7 ${qc.recallMaxChars} \u5B57`,
            checked: qc.autoRecall
          },
          {
            key: "autoCapture",
            groupId: "livingmemory-capture",
            propKey: "worlds.livingmemory.autoCapture",
            title: "\u81EA\u52A8\u6536\u96C6\u5BF9\u8BDD",
            desc: `\u2265 ${qc.captureMinLength} \u5B57\u81EA\u52A8\u6C89\u6DC0`,
            checked: qc.autoCapture
          }
        ];
        for (const t of toggles) {
          const busy = pendingKeys.has(t.key);
          const item = ui.h("label", `lm-toggle-card${t.checked ? " is-on" : ""}${busy ? " is-busy" : ""}`);
          const textWrap = ui.h("div", "lm-toggle-text");
          textWrap.append(
            ui.h("div", "lm-quick-label", t.title),
            ui.h("div", "lm-quick-desc", t.desc)
          );
          const switchWrap = ui.h("span", "lm-switch");
          const input = ui.h("input", "lm-switch-input");
          input.type = "checkbox";
          input.checked = t.checked;
          input.disabled = busy;
          input.addEventListener("change", () => {
            const nextVal = input.checked;
            void updateQuickConfig(
              t.key,
              t.groupId,
              { [t.propKey]: nextVal },
              `${t.title}\u5DF2${nextVal ? "\u5F00\u542F" : "\u5173\u95ED"}`
            );
          }, { signal: ctx.signal });
          switchWrap.append(input, ui.h("span", "lm-switch-track"));
          item.append(textWrap, switchWrap);
          toggleGrid.append(item);
        }
        ctrlSec.append(toggleGrid);
        bodySlot.append(ctrlSec);
      } else {
        saveToastSlot = null;
      }
      const capSec = ui.h("div", "lm-section");
      const capHead = ui.h("div", "lm-section-head");
      const allOk = s.capsTotal > 0 && s.capsDisabled === 0;
      capHead.append(
        ui.h("span", "lm-section-title", "\u4E0A\u6E38\u80FD\u529B\u77E9\u9635"),
        ui.pill(
          s.capsTotal === 0 ? "\u65E0\u6570\u636E" : allOk ? `\u5168\u90E8\u5C31\u7EEA ${s.capsTotal}/${s.capsTotal}` : `${s.capsDisabled} \u9879\u964D\u7EA7`,
          s.capsTotal === 0 ? "plain" : allOk ? "on" : "off"
        )
      );
      capSec.append(capHead);
      if (s.capabilities.length > 0) {
        const capPills = ui.h("div", "lm-cap-pills");
        for (const c of s.capabilities) {
          const cls = c.enabled ? "is-on" : c.pending ? "is-pending" : "is-off";
          const pill = ui.h("div", `lm-cap-pill ${cls}`);
          if (c.reason) pill.title = c.reason;
          pill.append(ui.h("span", "lm-cap-dot"), ui.h("span", "lm-cap-label", c.label));
          if (!c.enabled && c.reason) {
            pill.append(ui.h("span", "lm-cap-reason", c.reason));
          }
          capPills.append(pill);
        }
        capSec.append(capPills);
      } else {
        capSec.append(ui.h("div", "lm-empty", "\u6865\u7AEF\u6682\u672A\u4E0A\u62A5\u80FD\u529B\u6E05\u5355"));
      }
      bodySlot.append(capSec);
      const bindSec = ui.h("div", "lm-section");
      const bindHead = ui.h("div", "lm-section-head");
      bindHead.append(
        ui.h("span", "lm-section-title", "\u5F53\u524D\u7ED1\u5B9A\u4E0A\u4E0B\u6587"),
        ui.h("span", "lm-section-sub", "\u5B9E\u9645\u7528\u4E8E\u68C0\u7D22\u4E0E\u6C89\u6DC0\u7684\u4F1A\u8BDD\u548C\u4EBA\u683C")
      );
      bindSec.append(bindHead);
      const bindGrid = ui.h("div", "lm-bind-grid");
      bindGrid.append(
        makeBindTile(ui, "\u5F53\u524D\u4F5C\u7528\u57DF\u4F1A\u8BDD", s.sessionId || "\u9ED8\u8BA4\u4F1A\u8BDD\uFF08\u81EA\u52A8\u8BC6\u522B\uFF09", {
          mono: true,
          copyable: !!s.sessionId,
          empty: !s.sessionId,
          signal: ctx.signal
        }),
        makeBindTile(ui, "\u6700\u8FD1\u5165\u7AD9\u4F1A\u8BDD", s.recentInboundSession || "\u5C1A\u65E0\u5165\u7AD9\u8BB0\u5F55", {
          mono: true,
          copyable: !!s.recentInboundSession,
          empty: !s.recentInboundSession,
          signal: ctx.signal
        }),
        makeBindTile(ui, "\u6865\u7AEF\u9ED8\u8BA4\u4EBA\u683C", s.defaultPersona || "\u672A\u6307\u5B9A", {
          empty: !s.defaultPersona
        }),
        makeBindTile(ui, "\u684C\u5BA0\u9694\u79BB\u4EBA\u683C", s.petPersona || "\u8DDF\u968F\u6865\u7AEF\u9ED8\u8BA4", {
          empty: !s.petPersona
        })
      );
      bindSec.append(bindGrid);
      bodySlot.append(bindSec);
      const diagDetails = ui.h("details", "lm-details");
      diagDetails.open = diagOpen;
      diagDetails.addEventListener("toggle", () => {
        diagOpen = diagDetails.open;
      }, { signal: ctx.signal });
      const summary = ui.h("summary", "lm-details-summary");
      const failBadge = s.pushFailStreak > 0 ? ` \xB7 \u5931\u8D25 ${s.pushFailStreak}` : "";
      summary.append(
        ui.h("span", "lm-details-title", "\u5185\u90E8\u8BCA\u65AD\u3001\u6E38\u6807\u4E0E\u5DE5\u5177\u6E05\u5355"),
        ui.h("span", "lm-details-meta", `\u6355\u83B7 ${s.captureCursor} \xB7 \u53EC\u56DE ${s.recallCursor}${failBadge}`)
      );
      const diagBody = ui.h("div", "lm-details-body");
      const metricGrid = ui.h("div", "lm-diag-metrics");
      const diagPairs = [
        ["\u53EC\u56DE\u6E38\u6807", String(s.recallCursor)],
        ["\u5DF2\u5904\u7406\u6E38\u6807", String(s.lastHandledCursor)],
        ["\u53EC\u56DE\u8F6E\u8BE2\u6E38\u6807", String(s.recallTickCursor)],
        ["\u6355\u83B7\u6E38\u6807", String(s.captureCursor)],
        ["\u7F3A\u5931\u4F1A\u8BDD\u8BA1\u6570", String(s.missingSessionTotal), s.missingSessionTotal > 0],
        ["\u8FDE\u7EED\u63A8\u9001\u5931\u8D25", String(s.pushFailStreak), s.pushFailStreak > 0]
      ];
      for (const [k, v, warn] of diagPairs) {
        const m = ui.h("div", `lm-diag-metric${warn ? " is-warn" : ""}`);
        m.append(ui.h("span", "lm-diag-key", k), ui.h("span", "lm-diag-val", v));
        metricGrid.append(m);
      }
      diagBody.append(metricGrid);
      const addrRow = ui.h("div", "lm-diag-line");
      addrRow.append(
        ui.h("span", "lm-diag-key", "\u6865\u63A5\u5730\u5740"),
        ui.h("span", "lm-diag-addr", s.bridgeUrl),
        makeCopyButton(ui, s.bridgeUrl, ctx.signal)
      );
      diagBody.append(addrRow);
      if (s.toolsList && s.toolsList.length > 0) {
        const toolsWrap = ui.h("div", "lm-diag-tools");
        toolsWrap.append(ui.h("div", "lm-diag-key", `\u5DF2\u6302\u8F7D\u5DE5\u5177 (${s.toolsList.length})`));
        const toolChips = ui.h("div", "lm-tool-chips");
        for (const name of s.toolsList) {
          toolChips.append(ui.h("span", "lm-tool-chip", name));
        }
        toolsWrap.append(toolChips);
        diagBody.append(toolsWrap);
      }
      diagDetails.append(summary, diagBody);
      bodySlot.append(diagDetails);
      bodySlot.append(
        ui.h("div", "lm-foot-note", "\u5B8C\u6574 17 \u9879\u53C2\u6570\uFF08\u6761\u6570\u4E0A\u9650\u3001\u53BB\u91CD\u7A97\u53E3\u3001\u8FDE\u63A5\u5730\u5740\u3001Token\u3001\u65E7\u914D\u7F6E\u517C\u5BB9\u7B49\uFF09\u4FDD\u7559\u5728\u5BBF\u4E3B\u300C\u914D\u7F6E\u300D\u9875\u3002")
      );
    };
    const renderSearchScope = (s) => {
      if (!searchScopeSlot) return;
      searchScopeSlot.innerHTML = "";
      const sessionText = s?.sessionId || (s?.usageMode === "local" ? "\u672C\u5730\u9ED8\u8BA4" : "\u672A\u7ED1\u5B9A");
      const personaText = s ? activePersonaLabel(s) : "\u672A\u77E5";
      const modeText = s ? s.shareLabel || s.shareMode || "\u5171\u4EAB" : "\u672A\u77E5";
      const tags = ui.h("div", "lm-scope-tags");
      tags.append(
        ui.h("span", "lm-scope-chip", `\u4F1A\u8BDD\uFF1A${sessionText}`),
        ui.h("span", "lm-scope-chip", `\u4EBA\u683C\uFF1A${personaText}`),
        ui.h("span", "lm-scope-chip", `\u6A21\u5F0F\uFF1A${modeText}`)
      );
      searchScopeSlot.append(tags, ui.pill("\u53EA\u8BFB\u8BD5\u67E5", "plain"));
    };
    const renderSearchResults = () => {
      if (!searchResultsSlot) return;
      searchResultsSlot.innerHTML = "";
      if (searchBtnRef) {
        searchBtnRef.disabled = searchState.loading;
        searchBtnRef.textContent = searchState.loading ? "\u8BD5\u67E5\u4E2D\u2026" : "\u8BD5\u67E5";
      }
      if (searchState.loading) {
        searchResultsSlot.append(ui.placeholder("\u6B63\u5728\u6309\u5F53\u524D\u4F5C\u7528\u57DF\u68C0\u7D22\u8BB0\u5FC6\u2026"));
        return;
      }
      if (searchState.error) {
        searchResultsSlot.append(ui.h("div", "lm-inline-error", searchState.error));
        return;
      }
      if (!searchState.searched) {
        const emptyBox = ui.h("div", "lm-search-empty");
        emptyBox.append(
          ui.h("div", "lm-search-empty-text", "\u8F93\u5165\u5173\u952E\u8BCD\u540E\u70B9\u51FB\u300C\u8BD5\u67E5\u300D\uFF0C\u53EF\u67E5\u770B\u684C\u5BA0\u6B64\u523B\u80FD\u68C0\u7D22\u5230\u7684\u957F\u671F\u8BB0\u5FC6\u3001\u76F8\u5173\u5EA6\u8BC4\u5206\u4E0E\u5F52\u5C5E\u8303\u56F4\u3002")
        );
        const sugRow = ui.h("div", "lm-suggest-row");
        sugRow.append(ui.h("span", "lm-suggest-label", "\u8BD5\u8BD5\u67E5\uFF1A"));
        for (const word of SUGGESTED_QUERIES) {
          const chip = ui.h("button", "lm-suggest-chip", word);
          chip.type = "button";
          chip.addEventListener("click", () => {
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
        const dur = typeof res?.durationMs === "number" ? `\uFF08\u8017\u65F6 ${res.durationMs} ms\uFF09` : "";
        searchResultsSlot.append(
          ui.placeholder(`\u672A\u68C0\u7D22\u5230\u4E0E\u300C${searchState.query.trim()}\u300D\u76F8\u5173\u7684\u8BB0\u5FC6${dur}\u3002`)
        );
        return;
      }
      const maxScore = list.reduce((acc, item) => Math.max(acc, Number(item.score) || 0), 0);
      const isRrfScale = maxScore > 0 && maxScore <= 0.1;
      const durText = typeof res?.durationMs === "number" ? ` \xB7 ${res.durationMs} ms` : "";
      const countLine = ui.h("div", "lm-result-bar");
      countLine.append(
        ui.h("span", "lm-result-count", `\u547D\u4E2D ${list.length} \u6761\u8BB0\u5FC6${durText}`),
        ui.h("span", "lm-section-sub", `\u4F5C\u7528\u57DF\uFF1A${res?.sessionId || lastStatus?.sessionId || "\u9ED8\u8BA4"}`)
      );
      searchResultsSlot.append(countLine);
      if (isRrfScale) {
        searchResultsSlot.append(
          ui.h("div", "lm-result-note", "\u5F53\u524D\u7ED3\u679C\u7ECF\u8FC7\u591A\u8DEF\u878D\u5408\u6392\u5E8F\uFF08RRF\uFF09\uFF0C\u300C\u76F8\u5BF9\u5339\u914D\u300D\u8868\u793A\u76F8\u5BF9\u672C\u6279\u9996\u6761\u7684\u5339\u914D\u7A0B\u5EA6\uFF0C\u60AC\u505C\u53EF\u770B\u539F\u59CB\u5206\u3002")
        );
      }
      const cards = ui.h("div", "lm-mem-list");
      list.forEach((item, idx) => {
        const card = ui.h("div", "lm-mem-card");
        const head = ui.h("div", "lm-mem-head");
        const rawScore = Number(item.score) || 0;
        const leftGroup = ui.h("div", "lm-mem-left");
        leftGroup.append(ui.h("span", `lm-rank-badge${idx === 0 ? " is-top" : ""}`, `\u7B2C ${idx + 1}`));
        if (maxScore > 0) {
          const pct = isRrfScale ? Math.max(0, Math.min(100, Math.round(rawScore / maxScore * 100))) : Math.max(0, Math.min(100, Math.round(rawScore * 100)));
          const scoreTone = pct >= 75 ? "is-high" : pct >= 45 ? "is-mid" : "is-low";
          const scoreBox = ui.h("div", `lm-score-box ${scoreTone}`);
          scoreBox.title = isRrfScale ? `\u591A\u8DEF\u878D\u5408\u6392\u5E8F\uFF08RRF \u539F\u59CB\u5206 ${rawScore.toFixed(4)}\uFF09\uFF0C\u6309\u672C\u6279\u9996\u6761\u6298\u7B97\u76F8\u5BF9\u5339\u914D\u5EA6` : `\u8BB0\u5FC6\u5E93\u7EFC\u5408\u76F8\u5173\u5EA6\u5F97\u5206\uFF08${rawScore.toFixed(4)}\uFF09`;
          const barTrack = ui.h("span", "lm-score-track");
          const barFill = ui.h("span", "lm-score-fill");
          barFill.style.width = `${pct}%`;
          barTrack.append(barFill);
          scoreBox.append(
            ui.h("span", "lm-score-label", isRrfScale ? "\u76F8\u5BF9\u5339\u914D" : "\u76F8\u5173\u5EA6"),
            barTrack,
            ui.h("span", "lm-score-num", `${pct}%`)
          );
          leftGroup.append(scoreBox);
        }
        const metaTags = ui.h("div", "lm-mem-tags");
        if (item.id !== null && item.id !== void 0) {
          metaTags.append(ui.h("span", "lm-mem-tag", `ID ${item.id}`));
        }
        const dateLabel = formatPreviewTime(item.createTime);
        if (dateLabel) {
          metaTags.append(ui.h("span", "lm-mem-tag", dateLabel));
        }
        metaTags.append(
          ui.h("span", "lm-mem-tag", `\u4EBA\u683C: ${item.personaId || res?.personaId || "\u9ED8\u8BA4"}`)
        );
        leftGroup.append(metaTags);
        const copyBtn = makeCopyButton(ui, item.content || "", ctx.signal);
        head.append(leftGroup, copyBtn);
        const body = ui.h("div", "lm-mem-body", item.content || "\uFF08\u7A7A\u5185\u5BB9\uFF09");
        const foot = ui.h("div", "lm-mem-foot", `\u4F1A\u8BDD\uFF1A${item.sessionId || res?.sessionId || "\u9ED8\u8BA4"}`);
        card.append(head, body, foot);
        cards.append(card);
      });
      searchResultsSlot.append(cards);
    };
    const renderProfileContent = () => {
      if (!searchProfileSlot) return;
      searchProfileSlot.innerHTML = "";
      if (profileBtnRef) {
        profileBtnRef.disabled = profileState.loading;
        profileBtnRef.textContent = profileState.loading ? "\u8BFB\u53D6\u4E2D\u2026" : profileState.loaded ? "\u5237\u65B0\u6863\u6848" : "\u8BFB\u53D6\u6863\u6848";
      }
      if (profileState.loading) {
        searchProfileSlot.append(ui.placeholder("\u6B63\u5728\u8BFB\u53D6\u5F00\u573A\u6CE8\u5165\u6863\u6848\u2026"));
        return;
      }
      if (profileState.error) {
        searchProfileSlot.append(ui.h("div", "lm-inline-error", profileState.error));
        return;
      }
      if (!profileState.loaded) {
        searchProfileSlot.append(ui.placeholder("\u70B9\u51FB\u53F3\u4E0A\u89D2\u300C\u8BFB\u53D6\u6863\u6848\u300D\u9884\u89C8\u5F53\u524D\u4F5C\u7528\u57DF\u5F00\u573A\u6CE8\u5165\u7684\u7528\u6237\u6863\u6848\u3002"));
        return;
      }
      const text = profileState.response?.profileText || "";
      if (!text) {
        searchProfileSlot.append(ui.placeholder("\u5F53\u524D\u4F5C\u7528\u57DF\u6682\u65E0\u5F00\u573A\u6CE8\u5165\u7684 profile \u6587\u672C\u3002"));
        return;
      }
      const bar = ui.h("div", "lm-profile-meta");
      const dur = typeof profileState.response?.durationMs === "number" ? ` \xB7 ${profileState.response.durationMs} ms` : "";
      bar.append(
        ui.h("span", "lm-section-sub", `${text.length} \u5B57${dur}`),
        makeCopyButton(ui, text, ctx.signal, "\u590D\u5236\u6863\u6848")
      );
      searchProfileSlot.append(bar, ui.h("pre", "lm-profile-pre", text));
    };
    const runSearch = async () => {
      const q = searchState.query.trim();
      if (!q) {
        searchState.error = "\u8BF7\u8F93\u5165\u8981\u8BD5\u67E5\u7684\u5173\u952E\u8BCD";
        searchState.searched = true;
        renderSearchResults();
        return;
      }
      searchState.loading = true;
      searchState.error = "";
      searchState.searched = true;
      renderSearchResults();
      try {
        const res = await ctx.invoke("search", [{
          query: q,
          limit: searchState.limit
        }]);
        searchState.response = res;
        searchState.error = res.ok ? "" : res.error || "\u8BB0\u5FC6\u8BD5\u67E5\u5931\u8D25";
      } catch (err) {
        searchState.response = null;
        searchState.error = `\u8BB0\u5FC6\u8BD5\u67E5\u5931\u8D25\uFF1A${errText(err)}`;
      } finally {
        searchState.loading = false;
        if (activeTab === "search") renderSearchResults();
      }
    };
    const loadProfile = async () => {
      profileState.loading = true;
      profileState.error = "";
      if (activeTab === "search") renderProfileContent();
      try {
        const res = await ctx.invoke("profile", []);
        profileState.loaded = true;
        profileState.response = res;
        profileState.error = res.ok ? "" : res.error || "\u8BFB\u53D6\u5F00\u573A\u6863\u6848\u5931\u8D25";
      } catch (err) {
        profileState.loaded = true;
        profileState.response = null;
        profileState.error = `\u8BFB\u53D6\u5F00\u573A\u6863\u6848\u5931\u8D25\uFF1A${errText(err)}`;
      } finally {
        profileState.loading = false;
        if (activeTab === "search") renderProfileContent();
      }
    };
    const mountSearchTab = (s) => {
      saveToastSlot = null;
      bodySlot.innerHTML = "";
      searchScopeSlot = ui.h("div", "lm-scope-strip");
      renderSearchScope(s);
      bodySlot.append(searchScopeSlot);
      const searchSec = ui.h("div", "lm-section");
      const searchHead = ui.h("div", "lm-section-head");
      const searchTitleWrap = ui.h("div", "lm-section-head-left");
      searchTitleWrap.append(
        createIconSvg(ICON_SEARCH, 14, "lm-section-icon"),
        ui.h("span", "lm-section-title", "\u8BED\u4E49\u4E0E\u56FE\u8C31\u8BB0\u5FC6\u8BD5\u67E5")
      );
      searchHead.append(searchTitleWrap, ui.h("span", "lm-section-hint", "\u4E0D\u5199\u5165\u6570\u636E \xB7 \u4E0D\u5F71\u54CD\u53BB\u91CD\u7A97\u53E3"));
      searchSec.append(searchHead);
      const bar = ui.h("div", "lm-search-bar");
      const inputEl = ui.input({
        placeholder: "\u8F93\u5165\u5173\u952E\u8BCD\u8BD5\u67E5\u684C\u5BA0\u6B64\u523B\u80FD\u60F3\u8D77\u4EC0\u4E48\uFF08\u56DE\u8F66\u76F4\u67E5\uFF09\u2026",
        value: searchState.query,
        onInput: (val) => {
          searchState.query = val;
        }
      });
      inputEl.classList.add("lm-search-input");
      inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !searchState.loading) {
          e.preventDefault();
          void runSearch();
        }
      }, { signal: ctx.signal });
      searchInputRef = inputEl;
      const limitOptions = [
        { value: "5", label: "5 \u6761" },
        { value: "8", label: "8 \u6761" },
        { value: "12", label: "12 \u6761" },
        { value: "20", label: "20 \u6761" }
      ];
      let limitEl;
      if (typeof ui.select === "function") {
        limitEl = ui.select({
          options: limitOptions,
          value: String(searchState.limit),
          onChange: (val) => {
            searchState.limit = Number(val) || 8;
          }
        });
      } else {
        limitEl = ui.h("select", "lm-select");
        for (const opt of limitOptions) {
          const o = ui.h("option", "", opt.label);
          o.value = opt.value;
          limitEl.append(o);
        }
        limitEl.value = String(searchState.limit);
        limitEl.addEventListener("change", () => {
          searchState.limit = Number(limitEl.value) || 8;
        }, { signal: ctx.signal });
      }
      limitEl.classList.add("lm-limit-select");
      const searchBtn = ui.button(searchState.loading ? "\u8BD5\u67E5\u4E2D\u2026" : "\u8BD5\u67E5", {
        tone: "primary",
        onClick: () => runSearch()
      });
      searchBtn.disabled = searchState.loading;
      searchBtnRef = searchBtn;
      bar.append(inputEl, limitEl, searchBtn);
      searchSec.append(bar);
      searchResultsSlot = ui.h("div", "lm-search-results");
      renderSearchResults();
      searchSec.append(searchResultsSlot);
      bodySlot.append(searchSec);
      const profileSec = ui.h("div", "lm-section");
      const profileHead = ui.h("div", "lm-section-head");
      const profileBtn = ui.button(
        profileState.loading ? "\u8BFB\u53D6\u4E2D\u2026" : profileState.loaded ? "\u5237\u65B0\u6863\u6848" : "\u8BFB\u53D6\u6863\u6848",
        {
          size: "sm",
          tone: "plain",
          onClick: () => loadProfile()
        }
      );
      profileBtn.disabled = profileState.loading;
      profileBtnRef = profileBtn;
      profileHead.append(
        ui.h("span", "lm-section-title", "\u5F00\u573A\u6CE8\u5165\u6863\u6848\u9884\u89C8\uFF08profile\uFF09"),
        profileBtn
      );
      profileSec.append(
        profileHead,
        ui.h("div", "lm-card-desc", "\u5BF9\u5E94\u65B0\u4F1A\u8BDD\u5F00\u573A\u901A\u8FC7 /api/memory/profile \u81EA\u52A8\u5E26\u51FA\u7684\u7D27\u51D1\u7528\u6237\u753B\u50CF\u6587\u672C\u3002")
      );
      searchProfileSlot = ui.h("div", "lm-profile-slot");
      renderProfileContent();
      profileSec.append(searchProfileSlot);
      bodySlot.append(profileSec);
    };
    const renderActiveBody = () => {
      if (!lastStatus) return;
      if (activeTab === "search") {
        mountSearchTab(lastStatus);
      } else {
        renderOverview(lastStatus);
      }
    };
    const applyStatus = (s) => {
      lastStatus = s;
      renderHero(s);
      if (activeTab === "search" && searchScopeSlot) {
        renderSearchScope(s);
      } else {
        renderActiveBody();
      }
    };
    const loadStatus = async (status) => {
      let s;
      try {
        s = status || await ctx.invoke("status");
      } catch (err) {
        msg.textContent = `\u8BFB\u53D6\u6865\u63A5\u72B6\u6001\u5931\u8D25\uFF1A${errText(err)}`;
        msg.classList.add("bad");
        return;
      }
      msg.textContent = "";
      msg.classList.remove("bad");
      applyStatus(s);
    };
    const handleRefresh = async () => {
      if (isRefreshing) return;
      isRefreshing = true;
      if (lastStatus) renderHero(lastStatus);
      try {
        const next = await ctx.invoke("refresh");
        msg.textContent = "";
        msg.classList.remove("bad");
        lastStatus = next;
      } catch (err) {
        msg.textContent = `\u5237\u65B0\u6865\u63A5\u72B6\u6001\u5931\u8D25\uFF1A${errText(err)}`;
        msg.classList.add("bad");
      } finally {
        isRefreshing = false;
        if (lastStatus) applyStatus(lastStatus);
      }
    };
    void loadStatus();
  },
  unmount() {
  }
};
var bundle = {
  panels: {
    bridge: bridgePanel
  }
};
var client_default = bundle;
export {
  client_default as default
};
