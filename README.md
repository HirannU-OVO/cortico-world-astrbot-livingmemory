# cortico-world-astrbot-livingmemory

> **Cortico World 扩展**：给 Coopanion 桌面宠物接入 AstrBot 的 LivingMemory 长期记忆与知识图谱。

桌宠和 QQ 智能体共用同一套记忆库与知识图谱——QQ 上聊过的事桌宠记得，桌宠这儿说过的约定 QQ 那边也知道。

> ⚠️ **配套说明**
> - 本扩展运行在 **Coopanion 桌宠**侧；
> - AstrBot 端必须成对安装配套桥接插件：[astrbot_plugin_coopanion_livingmemory](https://github.com/HirannU-OVO/astrbot_plugin_coopanion_livingmemory)；
> - 两者通过本地 HTTP 接口对接，**必须成对安装运行**。

## 先看这里：你的记忆里有没有 AstrBot

第一步，在 AstrBot 的记忆桥设置里选「使用场景」：

- 只有桌宠、没有 AstrBot 参与 → 选「纯桌宠」
- AstrBot 也参与对话（它自己回 QQ，或桌宠接管了它的对话）→ 选「接入 AstrBot」

第二步，如果上一步选了「接入 AstrBot」，再到桌宠设置里选「桌宠的记忆」：

- 「与 AstrBot 共享」→ 桌宠和 AstrBot 用同一份记忆，能互相召回
- 「桌宠单独一份」→ 桌宠自己记，AstrBot 看不到

选了「纯桌宠」的话，第二步不用管，那个下拉不起作用。

## 架构与分工

```
Coopanion 桌宠
  │  本扩展：向模型提供记忆检索 / 记录，并推送对话流
  ▼
cortico-world-astrbot-livingmemory（本扩展）
  │  本地 HTTP（默认 127.0.0.1:6198）
  ▼
astrbot_plugin_coopanion_livingmemory（AstrBot 端桥接插件）
  │  转接给 AstrBot 的记忆插件
  ▼
astrbot_plugin_livingmemory（记忆库 + 知识图谱 + 会话蒸馏）
```

---

## 相关项目

| 项目 | 作者 | 位置 | 作用 |
| :--- | :--- | :--- | :--- |
| [Cortico 桥](https://github.com/as124da1231/astrbot_plugin_cortico_bridge) | [@as124da1231](https://github.com/as124da1231) | AstrBot 插件 | 管「对话」：让 Cortico/桌宠人格直接在 QQ 里说话，AstrBot 只当手脚和账号 |
| [cortico-world-astrbot](https://github.com/as124da1231/cortico-world-astrbot) | [@as124da1231](https://github.com/as124da1231) | 桌宠扩展 | 和上一行成对，把桌宠人格接到 QQ |
| [桥接插件](https://github.com/HirannU-OVO/astrbot_plugin_coopanion_livingmemory) + [本扩展](https://github.com/HirannU-OVO/cortico-world-astrbot-livingmemory) | [@HirannU-OVO](https://github.com/HirannU-OVO) | AstrBot 插件 + 本仓库 | 管「记忆」：把桌宠和 QQ 的记忆并到同一套 LivingMemory |
| [cortico-world-qq-stickers](https://github.com/HirannU-OVO/cortico-world-qq-stickers) | [@HirannU-OVO](https://github.com/HirannU-OVO) | 桌宠扩展 | QQ 表情包库：按情绪检索、掷骰配图，收到的表情自动归档 |
| [cortico-world-qq-initiative](https://github.com/HirannU-OVO/cortico-world-qq-initiative) | [@HirannU-OVO](https://github.com/HirannU-OVO) | 桌宠扩展 | QQ 主动搭话：按配额、冷却和白名单让桌宠先开口 |

> 前两项是 [@as124da1231](https://github.com/as124da1231) 的作品，谢谢他把桌宠接进 QQ 这条路先走了出来。后面三个是 [@HirannU-OVO](https://github.com/HirannU-OVO) 维护的 QQ 系列，和它们功能不重叠，可以一起装，配着用正好。

上面两项是一对，负责「对话」；本扩展和配套的桥接插件是另一对，负责「记忆」。两者功能不重叠，**可以同时装**：装了 Cortico 桥，QQ 那头的回答由桌宠人格来出，记忆照样走本扩展。

本扩展不依赖 Cortico 桥和 cortico-world-astrbot；只有想让桌宠人格在 QQ 里说话时才需要装它们。

---

## 安装与快速上手

> **多端一起升级**：本扩展、AstrBot 插件 `astrbot_plugin_coopanion_livingmemory`、QQ 消息接入扩展 `cortico-world-astrbot` 要一起升级；只升一侧会出现面板项对不上。若同时使用 Cortico 桥，还需要 `astrbot_plugin_cortico_bridge` 1.3.7 或更高。
>
> **Cortico 桥安装提示**：AstrBot 插件面板里默认的插件源指向旧版本，装不到 1.3.7；需要手动把插件源改成 GitHub 仓库 https://github.com/as124da1231/astrbot_plugin_cortico_bridge 再安装或更新。

### 1. 安装前置插件

先在 AstrBot 中安装并启用上游记忆插件：

- [astrbot_plugin_livingmemory](https://github.com/lxfight-s-Astrbot-Plugins/astrbot_plugin_livingmemory) —— 感谢 **lxfight** 的开源作品：记忆库、知识图谱和会话蒸馏都是它做的，本仓库只是调用它的公开接口。

装好后请按[上游 README](https://github.com/lxfight-s-Astrbot-Plugins/astrbot_plugin_livingmemory)确认嵌入模型和向量索引配置正确。配置不对时，最典型的现象是桌宠什么都记不住。

### 2. 安装本扩展

**面板安装（推荐）**：World扩展 → 扩展市场 → 安装

**手动安装（可选）**：把本扩展目录放到桌宠的扩展目录：

```text
%COOPANION_DIR%/data/extensions/local/cortico-world-astrbot-livingmemory/
```

然后在 Coopanion 的扩展管理里启用本扩展。

### 3. 安装 AstrBot 侧桥接插件

安装配套的桥接插件：[astrbot_plugin_coopanion_livingmemory](https://github.com/HirannU-OVO/astrbot_plugin_coopanion_livingmemory)。

**面板安装（推荐）**：AstrBot 管理面板 → 插件 → 安装

**命令行安装（可选）**：

```bash
git clone https://github.com/HirannU-OVO/astrbot_plugin_coopanion_livingmemory.git data/plugins/astrbot_plugin_coopanion_livingmemory
```

装好之后重启一次 AstrBot，并确认它在运行（默认监听 `127.0.0.1:6198`）。

### 4. 首次配置

两边各填一遍，把它们对上：

1. 「AstrBot 的地址」默认就是 `http://127.0.0.1:6198`，没改过端口就不用动；
2. 如果 AstrBot 侧开了「校验 token」，把它填到桌宠的「校验 token」里，两边保持一致；
3. 桥接插件首次连接后，会自动填好这几项：桌宠的 QQ 号、你的称呼、记忆存到哪个会话、记忆存给哪个人格；确认无误保存即可，你手动改过的项之后不会再被自动识别结果覆盖；
4. 桥接插件那边保存后立即生效；桌宠的召回和收集开关保存后，到「桥接状态」点「刷新」，或等待最多 30 秒。连接地址、token 与超时改完仍需重载扩展。

### 5. 装完怎么确认成功

1. **记忆工作台（桥接状态页）**：打开桌宠设置面板 → 扩展「LivingMemory 桌宠直连」→「桥接状态」：
   - **运行总览**：查看桥接连通状态、上游 LivingMemory 版本、群聊读写策略、自动反思状态与上游各项能力就绪情况；支持直接切换「桌宠记忆归属」和开场带出/实时召回/自动收集开关；点击可折叠诊断区查看游标与已挂载工具清单；
   - **记忆试查**：按当前会话与人格只读试查长期记忆（显示命中名次、匹配度与记忆 ID）并预览开场注入的用户档案；
2. **点击「刷新」**：立即重新探测桥接、工具清单并同步计时器；普通对话不再默认暴露诊断工具；
3. **QQ 机器人自检**：接了 QQ 的话，也可以在 QQ 里直接对机器人发 `/lmbridge`，桥接插件面板里能看到同一份状态；纯桌宠没有平台，这一步跳过；
4. 在桌宠里正常聊天，等上游完成一次记忆总结（默认约 10 轮对话触发）后，再去问它记不记得。只聊一句不会立刻写进记忆，这是正常的。

---

## 工具 / 接口列表

桥端就绪时，本扩展按能力开关提供以下六个记忆工具；连接前保留 `mem_search`、`mem_record` 两个入口。

| 工具 | 作用 |
| :--- | :--- |
| `mem_search(query \| queries[], limit?)` | 检索长期记忆，保留记忆 ID 与时间，便于继续深读证据；`queries` 最多 4 段，多段时按 RRF 融合 |
| `mem_record(content, importance?, topics?)` | 轻量直写备选；`topics` 帮助以后按话题检索 |
| `mem_memorize(content, topics?, key_facts?, sentiment?, importance?, reason?, visibility?, disclosed?)` | 常规长期事实优先走结构化沉淀；支持公开/私人记忆及是否已告知对方 |
| `mem_recall(query?, limit?, include_source?, target?, start_time?, end_time?, exclude_ids?, search_offset?)` | 按主题或说话人精准召回；`current_speaker` 可空关键词浏览经历，支持 ISO 日期或 Unix 秒、排除已读 ID，并用返回游标续查 |
| `mem_evidence(memory_id, include_source?, cursor?)` | 深读某条记忆的结构化有效事实与原始消息全文，支持续读游标 |
| `mem_forget(memory_ids, reason?)` | 归档并软删除过时或错误的记忆；仅管理员可用，可由管理员恢复 |

会话、人格和记忆共享模式由运行时补齐，不用让模型猜 ID。`sessionId` 留空时依次使用当前入站会话和桥端默认会话；显式配置仍优先兼容。诊断请使用「桥接状态」页或 QQ 的 `/lmbridge`。

插件内置的环境提示词会告诉模型：什么时候该检索、哪些内容值得长期记住、怎么称呼双方。日常寒暄不会被当成重要记忆。

QQ 入站由 `pet-brain` 预取记忆与档案；本扩展跳过这类已处理事件，负责桌宠本地对话。两个本地召回开关默认开启，关闭它们不会关闭 QQ 入站预取。若此前关闭过，可在设置中重新开启。

若自行覆写过 `ENV_PROMPT.md`，保留原有语气和规则，仅把过期的「自动召回已关闭」声明换为 `{{livingmemory.autoRecallNote}}`。升级源码不会覆盖运行态的自定义提示词或配置。

---

## 配置参数速查

### 桌宠的记忆

| 面板显示名 | 配置 id | 类型 | 默认值 | 改完要重载 | 说明 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| 桌宠的记忆 | `memoryMode` | 单选 | `与 AstrBot 共享` | 否 | 选择与 AstrBot 共用或桌宠单独记一份；总览页也可快捷切换 |

### 记忆带出（最常调）

| 面板显示名 | 配置 id | 类型 | 默认值 | 改完要重载 | 说明 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| 会话开场带一批长期记忆 | `sessionSeedRecall` | 布尔 | `true` | 否 | 开场带宽口径旧事与用户档案；刷新或最多 30 秒后启停 |
| 开场带几条 | `sessionSeedTopK` | 整数 | `20` | 否 | 开场批条数上限，仍受字数预算约束 |
| 实时带出相关记忆 | `autoRecall` | 布尔 | `true` | 否 | 刷新或最多 30 秒后启停；不影响 QQ 预取 |
| 实时每次几条 | `recallTopK` | 整数 | `3` | 否 | 后续召回按新值读取 |
| 实时每批最多多少字 | `recallMaxChars` | 整数 | `350` | 否 | 实时批文字总长上限，单独计算 |
| 去重窗口多大 | `recallWindowCapacity` | 整数 | `8` | **否（立即生效）** | 投过多少条后最早的滑出；调小更容易重新命中 |
| 去重窗口下限 | `recallWindowFloor` | 整数 | `5` | **否（立即生效）** | 窗口至少这么大，防止同轮条目把自己挤掉 |
| 开场每批最多多少字 | `sessionSeedMaxChars` | 整数 | `400` | 否 | 开场档案与记忆的合计字数上限 |

### 记忆收集

| 面板显示名 | 配置 id | 类型 | 默认值 | 改完要重载 | 说明 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| 自动收集桌宠对话 | `autoCapture` | 布尔 | `true` | 否 | 刷新或最多 30 秒后启停，定期推送本地对话 |
| 最短记录字数 | `captureMinLength` | 整数 | `6` | 否 | 少于该字数的发言不推送，避免把附和当记忆 |

### 高级（平时不用动）

| 面板显示名 | 配置 id | 类型 | 默认值 | 改完要重载 | 说明 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| （高级）AstrBot 的地址 | `bridgeUrl` | 字符串 | `http://127.0.0.1:6198` | 是 | 桥接服务监听地址；未改端口保持默认 |
| （高级）校验 token | `authToken` | 字符串 | 无 | 是 | 和桥接插件一致，留空表示桥未开启鉴权 |
| （高级）多久同步一次 | `captureIntervalMs` | 整数 | `30000` | 否 | 刷新或最多 30 秒后更新，单位毫秒 |
| （高级）等待超时 | `timeoutMs` | 整数 | `5000` | 是 | 请求桥接服务的超时时间，单位毫秒 |
| （高级）按哪个人格检索 | `personaId` | 字符串 | 留空 | 否 | 桥端未提供默认人格时使用 |

### 旧配置兼容

| 面板显示名 | 配置 id | 类型 | 默认值 | 改完要重载 | 说明 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| 旧配置兼容：会话 | `sessionId` | 字符串 | 留空 | 否 | 主动工具优先使用显式值；留空自动识别当前会话 |

人格以 AstrBot 侧桥接设置为准。桌宠的地址、token 与超时改完需重载扩展；其余项按表中说明生效。

纯桌宠（不接任何平台）时，图谱里的人物节点名取自「你的称呼」和「桌宠的称呼」，不用账号映射。

纯桌宠模式下，接 QQ 才用的项会被隐藏，隐藏期间不生效，值保留。

### 常见误解

- **「记忆存到哪个会话」只影响桌宠那份记忆。** QQ 群聊和私聊仍按上游自己的会话规则走。
- **桥接面板下拉里出现多个候选是历史会话，不是重复项。** 它们包括改名前的旧适配器名和机器人自己的号；通常留空最稳。
- **「谁是谁」在桥接插件的面板里，桌宠这边不用填。** 那一项的第一段是显示名，后面都是别名。
- **桥接插件的「消息从哪个平台进来」只在接入第二个适配器并启用互通时才需要填。** 单适配器留空即可。

## 常见排障

### 1. 桌宠查不到 QQ 里聊过的记忆？

先确认三件事：

1. AstrBot 侧桥接插件正在运行；
2. 桌宠「桥地址」和 AstrBot 侧端口一致；
3. 两边「校验 token」一致（或都没填）。

当前支持范围是 QQ 私聊 + 桌宠本地通道；其他平台暂未支持。

### 2. 改了桌宠面板配置没生效？

召回与收集开关保存后，到「桥接状态」点「刷新」，或等待最多 30 秒。条数、字数和去重窗口在后续批次读取新值。连接地址、token 与超时改完仍需重载扩展。AstrBot 侧插件面板保存后立即生效。

### 3. 聊完天没有马上多出新记忆？

正常现象。记忆由后台按轮次批量总结，不会每句话立刻生成；重要事实可以让桌宠直接调用 `mem_memorize` 结构化记下来。

### 4. 连接报 401 / 未授权？

AstrBot 侧桥接插件开启了「校验 token」。在桌宠的「校验 token」里填入与 AstrBot 插件相同的一串即可。

---

## 依赖与参考

| 上游项目 | 作者 | 用途 | 许可 |
| :--- | :--- | :--- | :--- |
| [astrbot_plugin_livingmemory](https://github.com/lxfight-s-Astrbot-Plugins/astrbot_plugin_livingmemory) | lxfight | 记忆库、知识图谱与会话蒸馏引擎；本扩展通过桥接插件调用其检索和写入能力 | 见上游仓库 |

## 许可证

[MIT License](LICENSE) © 2026 HirannU
