<div align="center">

<img src="assets/icon.png" width="112" height="112" alt="Project Memory 图标" />

<h1>Project Memory</h1>

<p><strong>面向 <a href="https://github.com/stablyai/orca">Orca</a> 的零 MCP 项目长期记忆插件。</strong></p>

<p>
  <img alt="LicenseRef-MITNC-1.0" src="https://img.shields.io/badge/LicenseRef--MITNC--1.0-4f46e5?style=flat-square" />
  <img alt="0 MCP 服务 · 0 常驻进程" src="https://img.shields.io/badge/MCP-0%20servers%20%C2%B7%200%20idle%20processes-0f766e?style=flat-square" />
  <img alt="Execution: trusted-worker" src="https://img.shields.io/badge/execution-trusted--worker-6366f1?style=flat-square" />
  <img alt="Node >= 22 · 零第三方运行时依赖" src="https://img.shields.io/badge/Node-%E2%89%A522%20%C2%B7%200%20runtime%20deps-334155?style=flat-square" />
</p>

<img src="assets/cover.png" alt="Project Memory — 项目长期记忆：零 MCP 无常驻进程，真实面板亮暗双主题预览" width="100%" />

</div>

<p align="center"><a href="./README.md">English</a> | 简体中文</p>

Project Memory 为每个项目维护一份精简、可被智能体直接读取的长期记忆，跨新会话、worktree 与重启持续生效。它结合了 **Claude 风格的 Markdown 骨架**（`MEMORY.md` 索引 + `topics/<slug>.md`，每条都包含 `Why` 与 `How to apply`）与 **Codex 风格的离线提炼闭环**：支持定时整理、Dry Run 预览，以及可一键回滚的本地 Git 历史。

## 为什么选择 Project Memory

Project Memory 面向希望长期沉淀、可审阅记忆，但**不想给每段对话挂一堆 MCP 服务**的团队。

| | 传统 MCP 记忆插件 | Project Memory |
| --- | --- | --- |
| 常驻进程 | 每个会话启动一个 MCP Node 服务 | **0 MCP 服务 · 0 个常驻 Node 进程** |
| 写入时机 | 依赖对话中手动调工具，容易漏记 | **实时写入 + 定时离线提炼双轨** |
| 作用范围 | 单一扁平存储，或只支持项目级 | **全局默认 + 项目覆写，两层边界清晰** |
| 历史恢复 | 原地覆盖，无审计轨迹 | **每次变更自动 Git 提交，Diff 可查、一键回滚** |
| 工具干扰 | 每个会话注入额外 MCP 工具定义 | **不注入任何 MCP 工具，仅按需一次性 CLI 助手** |

- **零 MCP、零常驻进程**：清单绝不声明 `mcpServers`，运行时只有一个受信任 Worker 与按需加载的原生 HTML 面板，全部基于 Node >= 22 内置模块，无第三方运行时依赖。
- **实时写入 + 异步整理双轨**：Worker 收口时（或 `pmem save`）立刻落盘长期规则；定时、准实时防抖或手动整理再把 Orca 任务、项目/worktree 对话、Kimi Code 会话与关联 Bot 的所有者拍板提炼成稳定记忆。
- **项目与全局两层隔离**：模型、定时与提炼规则支持单项目覆写，其余自动继承全局默认；每张卡片都明确标注「当前：继承全局」或「本项目自定义」。
- **Git Diff 可回滚**：每个项目目录懒初始化独立 Git 仓库（局部作者配置），每次保存/删除/整理自动提交；回滚通过新提交恢复文件，绝不 `git reset --hard`。
- **0 干扰其他工具**：不增加 MCP 工具定义、不需要全局 `npm install`、没有后台守护进程；禁用或卸载后不留下常驻进程。

### 零 MCP、零常驻进程

- **清单绝不声明 `mcpServers`**：安装本插件不会给任何智能体注入 MCP 服务，因此每个会话都是 **0 个常驻 Node 进程**，也不会给对话增加额外工具定义。
- **一个受信任 Worker + 一个轻量原生面板**：仅当 Orca 使用该插件时 Worker 才运行，只依赖 Node 内置模块；侧栏面板是 Orca 原生 HTML 自定义面板（`panel/index.html` + 纯 CSS / ESM 脚本），无需打包器或前端构建步骤。
- **按需执行的 CLI 助手**：单文件、无依赖的 `pmem.mjs` 会在 Worker 启动时原子同步到 `~/.orca/project-memory/bin/pmem.mjs`，供 Worker 与脚本以一次性命令读写记忆，执行完立刻退出，绝非守护进程。
- **零第三方运行时依赖**：只使用 Node >= 22 内置模块（`node:fs`、`node:path`、`node:crypto`、`node:child_process`、`node:sqlite` 等）与 Orca 插件 SDK，用户安装无需 `npm install`。

## 核心能力

- **每项目一份轻量 Markdown 记忆**：默认不设活跃记忆硬上限（可在全局或单项目通过 `maxNotes` 配置：`0` 表示不限，正整数范围 20–1000；活跃达到 80 条后仅显示不阻塞的软提醒，存量巡检会合并去重），单篇渲染后不超过 16384 字节（16 KB）；纯文本保存，frontmatter 风格简洁清晰。每条都要求写清 `Why`（为什么重要）与 `How to apply`（如何应用）；更新时把旧的 `[Current Memory]` 折叠进 `[Memory History]`（保留最近 3 条）。
- **自动生成索引**：每次变更后重建 `MEMORY.md`，顶部带固定边界注释，并按 `[reference]` / `[convention]` / `[temp]` 分类展示标题、slug、一句话简介与 `expiresAt`。索引条数跟随项目生效的 `maxNotes`：`0`（默认不限）列出全部活跃笔记、不再有 50 条硬上限；正数上限按该值展示，并在索引末尾附 `Showing X of Y` 一行，提示用 `pmem search` 查其余条目。
- **0-Token 增量采集**：只读采集 Orca 编排库中与项目/工作树匹配的新已完成任务（`worker_done` 结论 + 截断的 spec）、Kimi Code 会话的轻量首尾元数据（绝不读完整日志），以及关联 Bot 与普通项目/worktree 手开 Chat 中配对的所有者拍板原话。首条 prompt 属于 Orca Worker 模板的 Kimi 会话直接跳过（权威记录已在 Orca 编排库）；按同 repoId 前缀与子 worktree 聚合采集；`worker_done` 严格按 payload 的 `taskId` / `dispatchId` 精确配对；剥离 `multi-agent-mode` 等子代理授权样板段并过滤「探针」「补发完整排查报告」等一次性噪点。没有新条目时直接跳过模型调用，零 Token 消耗；单批上限 30 条 / 32KB，Bot 与项目对话共享对话预算池（最多 10 条 / 8KB，按时间倒序混合分配）。
- **双通道提炼执行器**：
  - `OpenAI HTTP`（默认推荐）：兼容任意 OpenAI `/chat/completions` 接口，实时解析并记录真实 `usage`（`prompt_tokens` / `completion_tokens` / `total_tokens`）。支持一键探测本地网关模型，如 Magpie（`http://127.0.0.1:3425/v1`）与 Ollama（`http://127.0.0.1:11434/v1`）。
  - `Agent CLI`（可选）：自动发现本机已安装的兼容 CLI（`kimi`、`codex`、`opencode`）及 `orca agent models` 列出的模型，带超时保护地执行单次非交互 JSON 提炼。
- **可自定义提炼规则**：内置克制版默认规则（融合 Claude Code「What NOT to save」与 Codex 双向合并 / `noop` 常态），明确 `noop` 是绝大多数轮次的正常预期，拉黑源码/文档可直接查到的单点细节（单个指标公式、单个列颜色/表头/留空/样式、单个按钮正常业务逻辑、单个接口字段增删、已合入代码的单次 Bug 修复流水账），只聚焦 4 类「代码之外、不记必踩大坑」的硬货：环境/构建/部署/数据分片/发布暗坑与代码仓外权威坐标（`reference`）、跨模块全局架构红线（`convention`）、反直觉设计取舍/死代码分水岭与反复纠偏后的团队硬约定（`convention`）、真正阻断部署或发布的短期技术门禁（`temp`，必填 `expiresAt`）；强制按模块聚合（同一模块最多 1~2 条高层主题）并鼓励双向维护（新知优先 `update` 合并，过时/重复条主动 `delete`，全部进 7 天回收站可找回），要求 `Why / How to apply`，严禁单次验收战报/统计数字、`/tmp/` 临时报告、待办清单、瞬时环境快照与一次性探针；旧版未定制默认规则加载时自动平滑升级，自定义规则保持不变；支持全局修改与单项目覆盖。
- **Dry Run 审阅、选择性落盘与互斥锁**：预览完整展示每条建议的操作类型、分类、标题、摘要、Why、How 与到期时间；默认全选可执行项并支持逐条勾选/取消，可直接把已选条目落盘（复用预览结果，无需再调模型烧 Token，自动 Git commit 并更新水位线），也可单条「忽略并加入拒绝名单」；同一项目同时只允许 1 个提炼任务。
- **存量记忆健康巡检（两阶段，Audit / Tidy）**：凌晨定时整理与休眠补跑（`trigger: "scheduled"` / `"catch-up"`）默认开启 `auditExisting: true` 且**自动落盘**（合规删除与合并直接执行并只做 1 次 Git 提交）；跨项目整理与审计严格按项目**串行**执行、**严禁跨项目并发**，最多仅允许在单项目内部（如阶段 2 独立合并组）做有界并发。若同时存在新增量，先用常规单阶段增量消费新条目，再对更新后的存量跑两阶段审计。**阶段 1（全局轻规划）**只发送全部现有笔记的极薄索引（`slug | category | title | description ≤160 字 | expiresAt`，绝不传 `why`/`how` 正文）和当前提炼规则，要求输出轻量计划：带非空 `reason` 的 `deletes`（带日期、验收批次、Lane 编号、具体测试单号如 OP/EXP/FC/TC、验收产物路径、验收战报、瞬时快照等污染条目，源码/SQL/配置/文档可直接查到的单点细节，以及冗余碎片）和每组 2~8 条的 `mergeGroups`（`targetSlug` + `sourceSlugs`）。**阶段 2（逐组局部深合并）**每次只读取一组的完整原文（`title`/`category`/`description`/`why`/`how`/`expiresAt`），要求输出 1 条精炼合并笔记（≤16 KB、凭据扫描）；只有合并合法并通过全部校验时，才更新 `targetSlug` 并把 `sourceSlugs` 软删进 7 天回收站（`merged into <targetSlug>`）。某组失败、超时或超 16 KB 时绝不删除该组源笔记，记为跳过并继续其他组。未到期 `temp` 始终硬豁免；deletes 与 mergeGroups 重叠的 slug 自动去重、未知 slug 自动剔除；每次删除（含被合并删除的冗余源条）都会写入拒绝指纹；`dryRun: true` 或 `auditAutoDelete: false` 返回完整两阶段预览计划，可直接勾选落盘且不重调模型。仅当 `config.json` 显式设置 `"auditAutoDelete": false` 时才降级为持久化预览（默认 `true`）。白天准实时 `debounce` 与手动整理默认保持轻量增量，仅在显式传入 `auditExisting: true` 时巡检。**整理**页的「巡检存量（预览）」按钮可继续走 Dry Run 审阅、忽略进拒绝名单与「应用已选」落盘闭环；运行记录与水位线会标记 `auditExisting: true`（兼容旧记录），界面显示「存量巡检」徽标。
- **7 天回收站与一键找回**：每次删除都会在 `<project>/trash/` 写入结构化可恢复条目（`<trashId>.json` 元数据 + `<trashId>.md` 备份），记录原 id/slug/标题/摘要/分类、删除原因、`deletedAt`、固定 `expiresAt`（`deletedAt + 7 天`）、触发源与完整 Markdown 正文。**记忆**页底部提供简洁的「回收站（7 天内可找回）」区：条目数徽标、标题、分类、删除原因、剩余可找回天数、展开正文，以及「恢复」和「彻底删除」按钮（对应 `pm.restoreTrash` / `pm.purgeTrash`）。恢复会原样写回 Markdown（原 slug 已存在时自动分配不冲突 slug）、移除对应 `rejected` 拒绝指纹、重建 `MEMORY.md` 并提交 `restore: <slug>`；超过 7 天的条目会在加载项目数据与整理结束时自动物理清理。
- **模型超时前后端可配置**：全局设置页提供「模型超时（秒）」数字输入（范围 30–7200，默认 120，自动保存）；后端超时范围夹紧在 10–7200 秒（单次请求最长 2 小时），旧默认 60 秒可平滑升级为 120 秒；后台定时与防抖整理在 Worker 内部保留最长 7200 秒模型超时。面板整理通过异步任务接口（`pm.startConsolidate` / `pm.getConsolidateJob`）轮询，退避间隔有上限但不会按实际耗时提前超时，运行中 job 会持续保留直到最终结果原子写入，因此最长 2 小时的长请求或多组两阶段存量审计不会被误判超时或提前清理。
- **拒绝名单**：记忆卡片与预览建议上的「忽略并拒绝」会保存标题/摘要指纹，离线提炼时强过滤，防止换个说法又被重新提炼回来。
- **本地 Git 历史与安全回滚**：每个项目目录懒初始化独立仓库，配置局部 `user.name`/`user.email`（不依赖全局 git config）；每次保存、删除、离线提炼后自动提交。支持查看提交与 Diff，并通过恢复文件内容产生一条新的回滚提交——绝不使用 `git reset --hard` 丢失历史。整理与已选方案落盘收尾会尽力执行一次 `git gc --auto --quiet`（短超时、异常静默降级），控制松散对象体积且绝不改写或丢弃提交历史。
- **内置硬性护栏**：写入前拦截常见凭据（`sk-...`、`ghp_...`、`AKIA...`、`Bearer ...`、私钥头等）；中文安全 slug（模型 `add` 需提供语义化英文 kebab-case slug；纯中文标题回退 `topic-<8位hash>`，中英混合标题若 ASCII 主干 ≤ 8 字符则自动拼接 `<主干>-<6位hash>`，撞名自动避让）；可配置记忆上限（默认不限，80 条起软提醒）与 16384 字节（16 KB）上限；`temp` 到期自动清理；原子写文件。
- **感知休眠的定时调度**：支持 `daily` / `every-2-days` / `weekly`、本地时区 `HH:MM`、`weekday`（0~6），以及 Mac 休眠醒来后的 `catch-up` / `skip` 策略；插件停用时彻底清理定时器。
- **准实时防抖整理（可选，0-Token 轻探针）**：全局或单项目可开启 `realtime`，配置新增条数阈值（`minItems`，默认 3）、空闲静默分钟（`idleMinutes`，默认 20）与冷却分钟（`cooldownMinutes`，默认 30）。后台每 2 分钟只读统计一次新增条数（0 Token，绝不调模型），仅在攒够阈值或空闲满足时触发；未达条件的安静探针绝不向 `runs.json` 写入 `skipped` 刷屏，真正触发时记为 `debounce`，并继续受项目级互斥锁保护。探针会把每会话 `sessionWatermarks`（`journal_chat_state.last_sequence`）与 Orca/Kimi 轻量源签名写入 `watermark.json`（无这些字段的旧文件完全兼容）：全部关联会话与任务源均无变化时直接短路返回，绝不查询 `journal_items`；有变化的会话按 `sequence > lastSeenSequence` 增量查询，把 prompt 与 assistant-prose 拆成两条分别命中 Orca 部分索引（`journal_items_status_prompt` / `journal_items_status_prose`）的查询，并单独补齐 `root != 1` 或 `command_entry != 0` 的边界回复，在内存中按 `(session_id, sequence)` 去重合并排序，彻底跳过 reasoning 行。采集在独立 Node worker 线程中执行，防抖整理直接复用探针采集结果避免二次扫库，面板 `pm.overview` 等 RPC 保持秒开。
- **`pmem` 关键词检索**：`pmem.mjs search --project <path> --query "<关键词>"` 按标题/slug/摘要/Why/How/正文权重打分排序，支持中英文大小写不敏感多词检索，输出含命中词的精简摘录（或 `--json` 结构化结果），并同步写入生成的提示词块指引。
- **全局运行记录与消耗账单**：每次整理（手动、预览、定时、休眠补跑、准实时 `debounce`、0-Token 跳过或失败）都会向 `<root>/runs.json` 追加一条 `GlobalRunRecord`（保留最近 200 条、按时间倒序），记录触发源、状态、耗时、采集条数、HTTP 精确 Token（CLI 无法统计时为 `null`）、变更计数、commit、摘要，以及存量巡检时的可选 `auditExisting` 标记。**记录** 视图汇总真实调用次数、0-Token 跳过、Token 消耗、平均耗时/失败、按项目消耗分布、含下次预计时间的调度态势与可筛选的异步流水；每条异步流水可展开查看完整摘要、模型、模式、采集条数、Token 输入/输出/合计、变更计数、耗时与完整提交 SHA，作为执行明细的唯一载体；`pm.applyPlan` 落盘不会重复记一次模型调用。
- **原生 Orca HTML 面板（项目视角与全局视角清晰分层）**：Linear / Raycast 风格的精致自定义面板（`panel/index.html`、`panel/panel.css`、`panel/panel.js` 与纯视图模型 `panel/model.mjs`，并由 `src/panel-model.test.ts` 覆盖），通过明暗双主题 Token 适配 320–360px 窄侧栏。主界面 100% 当前项目视角：Sticky 顶栏含 `+`、**记录**、**全局** 与刷新操作；纯净项目下拉；状态行显示记忆条数 + 继承全局/本项目/仅手动摘要与「定时整理」开关；分段胶囊为 **记忆 / 整理 / 本项目**（English: Notes / Sync / Project）三个纯项目 Tab。记忆页保留可展开 Why/How 卡片、内联编辑与删除/拒绝，并在底部提供「回收站（7 天内可找回）」区一键恢复或彻底删除；整理页保留 Dry Run 审阅勾选卡、紧凑的「巡检存量（预览）」按钮、Sticky「应用已选落盘」（不重复调模型）、全局记录快捷入口与红绿 Diff/内联回滚；普通整理落盘完成后仅保留一行极简状态（时间 + 新增/更新/删除计数），下方紧接本地 Git 历史，独立结果大卡片只在 Dry Run 预览与报错/告警态展示；本项目页只放当前项目级覆写（模型、定时频率、记忆上限、提炼规则）、拒绝名单与过期清理。**记录** 与 **全局** 为物理隔离的独立视图，彻底隐藏项目下拉与项目 Tab：记录页展示时间范围、含下次预计的调度态势、2×2 指标卡、按项目消耗分布、项目/触发源筛选（含 **准实时**）与异步流水时间线；全局默认设置页编辑执行引擎（OpenAI 兼容接口探测/模型/脱敏 API Key，或本机已安装 Agent CLI 且无 Claude）、「模型超时（秒）」输入（30–7200，默认 120）、「单项目记忆上限（0 = 不限）」输入、全局定时调度（含下次预计）、全局默认提炼规则与界面语言（自动 / 简体中文 / English）。全局与本项目的定时调度卡片均内置「准实时防抖整理」子区块：开关、新增条数阈值、空闲静默分钟、冷却分钟与自然语言摘要（如 `准实时已开：满 3 条或空闲 20 分钟触发（冷却 30 分钟）`）。界面内置简体中文与 English 双语，默认自动跟随 Orca / 系统语言。

## 截图画廊

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/screenshots/01-memories.png" alt="Project Memory 记忆页：三类分区、搜索筛选、到期倒计时与展开的 Why / How 卡片" />
      <br/><sub><strong>记忆</strong> — 稳定事实 / 团队约定 / 临时记忆分色微点，到期倒计时、即时搜索与可展开的 Why / How 卡片。</sub>
    </td>
    <td width="50%" valign="top">
      <img src="assets/screenshots/02-consolidate-diff.png" alt="Project Memory 整理页：Dry Run 预览勾选、底部应用已选操作条、红绿 Git Diff 与回滚" />
      <br/><sub><strong>整理与历史</strong> — Dry Run 逐条勾选、底部「应用已选落盘」（不重复调模型）、柔和红绿 Git Diff 与一键回滚。</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/screenshots/03-runs-cost.png" alt="Project Memory 运行记录与消耗页：2×2 指标卡、按项目占比、下次定时与异步流水" />
      <br/><sub><strong>记录与消耗</strong> — 真实调用 vs 0-Token 跳过、精确 Token 消耗、失败统计、按项目占比、下次预计触发与异步流水。</sub>
    </td>
    <td width="50%" valign="top">
      <img src="assets/screenshots/04-two-layer-settings.png" alt="Project Memory 两层设置：左侧本项目覆写页与右侧全局默认设置页并排" />
      <br/><sub><strong>两层边界</strong> — 本项目覆写与全局默认设置分屏对照：执行引擎、休眠感知调度与提炼规则各归其位。</sub>
    </td>
  </tr>
</table>

## 安装

要求：Orca `>= 1.4.248`，Orca 宿主机 Node `>= 22`（Orca 会为插件提供内置 Node）。

在 Orca 插件界面安装，或使用 CLI：

```sh
orca plugin install liujunGH/orca-project-memory
# 根据输出提示带 --approve <fingerprint> 重新执行；插件以 trusted-worker 运行，
# 仅申请 storage:own 与 workspace:read 两项最小权限。
```

本地开发：

```sh
git clone https://github.com/liujunGH/orca-project-memory.git
cd orca-project-memory
orca plugin validate .
orca plugin test .
orca plugin check .
orca plugin dev watch .
```

## 快速上手

1. 在 Orca 右侧边栏打开 **Project Memory**（或运行命令 **Project Memory: Open Panel**）。
2. 在 **记忆** 顶栏下拉选择项目（只显示纯净项目名），在下方状态栏右侧拨动「定时整理」开关：开启时圆点亮绿并显示条数与 `继承全局（每天 03:00）` 或 `本项目（每周一 05:00）` 摘要；关闭时显示灰点与 `仅手动`。
3. 点击顶栏 **全局** 进入全局默认设置：配置执行引擎（OpenAI 兼容接口 Base URL/探测/模型/脱敏 API Key，或本机已安装 Agent CLI 且无 Claude）、**模型超时（秒）**（30–7200，默认 120）、全局定时调度（含下次预计时间与可选的准实时防抖整理）、全局默认提炼规则与界面语言；设置自动保存，点「返回项目」回到项目视角。
4. 在 **整理** 点击「预览整理（Dry Run）」逐条审阅并勾选要落盘的建议，可把噪点「忽略并拒绝」，再点底部「应用已选落盘」（也可直接点「直接整理落盘」）；点击「巡检存量（预览）」可通过同一套审阅/应用闭环清理污染、重复、矛盾或过时的存量笔记。点击快捷入口或顶栏 **记录** 进入全局运行记录与 Token 消耗页（今日/近 7 天/全部、项目与触发源筛选、按项目消耗分布），并查看红绿 Diff 与内联确认回滚。
5. 在 **本项目** 设置当前项目级模型、定时频率（含准实时防抖覆写）、提炼规则覆写（关闭即恢复继承全局），管理本项目拒绝名单并清理过期临时记忆。
6. 在 **记忆** 点击「复制接入提示词」，把 `<project-memory-index>` 块拼入 Worker 的 `--spec-file`，或让智能体自行调用 `pmem`。该块跟随当前面板语言（简体中文或 English），开头是精简的 `MEMORY.md` 索引，并附两条可执行规则：**开工先查**（`index` / `read`，历史记忆与最新代码冲突时以代码为准）与**收口实时记**（仅当产生防错型长期规则、权威坐标或短期发版技术门禁时才 `save`，严禁写验收战报、`/tmp/` 临时待办、瞬时环境状态或密钥；没有就不写）。

每次整理都会重建 `MEMORY.md`、在项目 Git 历史中留下提交，把 Token 消耗与 commit hash 记录到 `watermark.json`，并向 `<root>/runs.json` 追加一条跨项目运行记录供全局「记录」视图汇总。

## 轻量 CLI 助手

Worker 启动时会把 `scripts/pmem.mjs` 原子同步到 `~/.orca/project-memory/bin/pmem.mjs`。所有子命令都是一次性执行、秒退；`index`（别名 `list`）会按项目生效的 `maxNotes` 从 topics 直接渲染完整索引，`read` 的 slug 既可位置传参（`pmem read <slug> --project <path>`）也可用 `--slug`；`index` / `read` / `search` / `save` / `prompt-block` 未显式传 `--project` 时，会从当前目录向上匹配已存储项目路径（含 worktree），优先最长前缀匹配；笔记超过 16384 字节时会提示拆分为单主题笔记或删去具体单号与大段清单：

```sh
# 输出项目记忆索引（list 是 index 的别名）
node ~/.orca/project-memory/bin/pmem.mjs index --project /path/to/repo

# 读取某条完整主题（--slug 或位置参数 slug 均可）
node ~/.orca/project-memory/bin/pmem.mjs read --project /path/to/repo --slug some-topic
node ~/.orca/project-memory/bin/pmem.mjs read some-topic --project /path/to/repo

# 关键词检索标题、slug、摘要、Why/How 与正文（默认 --limit 10，可加 --json）
node ~/.orca/project-memory/bin/pmem.mjs search --project /path/to/repo --query "构建 缓存" --limit 10

# 保存一条手动记忆（与面板相同的护栏、历史折叠与 Git 提交）
node ~/.orca/project-memory/bin/pmem.mjs save --project /path/to/repo \
  --title "构建统一使用 pnpm" --category convention \
  --description "工作区安装依赖统一使用 pnpm" \
  --why "仓库锁文件为 pnpm-lock.yaml，npm install 会破坏依赖解析" \
  --how "构建或测试前先在仓库根目录执行 pnpm install"

# 输出可拼入 Worker --spec-file 的精简 <project-memory-index> 块（--lang auto|zh-CN|en，默认自动跟随 LANG）
node ~/.orca/project-memory/bin/pmem.mjs prompt-block --project /path/to/repo --lang zh-CN

# 清理到期的 [temp] 记忆并重建索引
node ~/.orca/project-memory/bin/pmem.mjs sweep --project /path/to/repo
```

## 存储结构

默认根目录：`~/.orca/project-memory/`（可用环境变量 `ORCA_PROJECT_MEMORY_HOME` 覆盖）。

```
~/.orca/project-memory/
├── config.json                 # 全局规则、执行器、调度、记忆上限与巡检自动落盘配置（绝不放 API Key）
├── secrets.json                # 可选 API Key，权限 0600
├── runs.json                   # 全局异步运行记录（最近 200 条，按时间倒序）
├── bin/pmem.mjs                # 同步的轻量 CLI 助手
└── <projectId>/                # <safe-ascii-name>-<sha256(repoPath)[0:8]>
    ├── .git/                   # 独立本地历史，局部 user 配置
    ├── project.json            # 项目元信息、启用开关、单项目覆盖
    ├── MEMORY.md               # 自动生成的精简索引
    ├── rejected.json           # 拒绝名单（标题/摘要指纹）
    ├── trash/                  # 7 天回收站（<trashId>.json + <trashId>.md）
    ├── watermark.json          # 已处理 ID（保留最近 500）+ 最近 20 次运行记录
    └── topics/<slug>.md        # 单主题笔记
```

记忆以纯文件保存，便于备份、评审或用任意编辑器阅读。API Key 与 `config.json` 分离保存，面板只显示脱敏值。

### 记忆分类

| 分类 | 用途 | 说明 |
| --- | --- | --- |
| `reference` | 稳定事实：架构、入口、接口契约、命令、数据模型、环境约束 | 不过期 |
| `convention` | 团队约定：命名/目录规范、评审与提交流程、业务口径、已确认决策及理由 | 不过期 |
| `temp` | 短期上下文：临时开关、绕过方案、待移除兼容层 | 需设置 `expiresAt`，到期自动清理 |

### 硬性限制

- **默认不设活跃记忆硬上限**：可在全局 `config.json` 或单项目 `project.json` 配置 `maxNotes`（`0` 表示不限，正整数范围 20–1000）。设为不限或远大于 80 时，活跃达到 80 条后仅显示不阻塞的软提醒；可运行存量巡检合并去重。
- 单篇渲染后最多 **16384 UTF-8 字节（16 KB）**，超限会明确报错拒绝。
- 写入前拦截明显凭据（`sk-...`、`ghp_...`、`gho_...`、`AKIA...`、`Bearer ...`、`-----BEGIN ... PRIVATE KEY-----` 等），错误信息绝不回显密钥原文。
- 模型 `add` 提供语义化英文 kebab-case slug；本地兜底：纯中文标题生成 `topic-<8位sha256>`，中英混合标题若 ASCII 主干 ≤ 8 字符自动拼接 `-<6位sha256>`，撞名自动追加 `-2`、`-3`……
- `watermark.json` 被项目仓库忽略，Git 历史只记录记忆内容变更。

## 权限与隐私说明

- **申请的权限**：仅 `storage:own`（插件自身的 `~/.orca/project-memory/` 目录）与 `workspace:read`（列出已注册 Orca 项目及其名称/路径，用于按项目隔离记忆，并接收启动/切换工作区时的轻量 `workspace.changed` 唤醒事件）；不启动任何 MCP 服务或网络服务。
- **本地 SQLite 只读访问**：为采集最近工作，Worker 会通过 Node 内置 `node:sqlite` 的 `DatabaseSync(..., { readOnly: true })` 严格只读打开 Orca 的两个本地数据库——`orchestration.db`（已完成任务与 `worker_done` 结论）与 `agent-session-domain.db`（配对的所有者拍板与项目/Bot 对话），并把采集放在独立的短生命周期 worker 线程中执行，避免阻塞面板 RPC。之所以直接读取，是因为 Orca 目前暂无公开的 Host API 暴露这部分数据；待官方公开任务与对话历史的 Host API 后，采集器将迁移至公开 API 并移除直接数据库读取。
- **本地子进程清单**：插件只会启动以下本地子进程，均带 `windowsHide: true`，除不携带不可信参数的已验证 Windows `.cmd`/`.bat` 包装脚本外不经过 shell：
  - `git`：在 `~/.orca/project-memory/<projectId>/` 内维护单项目记忆版本历史与无损回滚提交（绝不使用 `git reset --hard`）。
  - `orca agent models`：在刷新模型发现时列出本机已安装的 Agent CLI 模型。
  - 用户显式选择的本地 Agent CLI（`kimi`、`codex` 或 `opencode`）：仅在选用 `Agent CLI` 执行模式时运行；支持 stdin 的 CLI 通过 stdin 传入提示词，模型名在调用前会严格校验。
- **凭据保护**：API Key 仅保存在 `~/.orca/project-memory/secrets.json`（权限 `0600`），不写入 `config.json`、日志或面板明文，面板只显示脱敏值；模型探测时，已保存的密钥只会发送到与显式配置 Base URL 完全同源的地址，绝不发给兜底本地网关端口；Base URL 仅允许 `http://` 或 `https://`。

## 采集来源

- **Orca 编排库**：自动探测 `~/Library/Application Support/orca/orchestration.db`（macOS）、`~/.config/orca/orchestration.db`（Linux）或 `%LOCALAPPDATA%\orca\orchestration.db`（Windows），使用 Node 内置 `node:sqlite` 的 `DatabaseSync(..., { readOnly: true })` 严格只读打开。仅匹配当前项目及其 worktree 的已完成任务，提取任务标题、spec 前 400 字与 `worker_done` 结论前 1200 字；任何失败都会静默降级跳过。项目发现会过滤 `~/.orca/bots/*` 内部 Bot 目录（仅显式已存储时展示）；解析 `orca agent models` 时会过滤 Claude / Anthropic 相关条目，以符合 MITNC-1.0。
- **Kimi Code 本地会话（可选）**：按 `~/.kimi-code/projects.json` 的 `root` 匹配项目目录，只读每个会话极小的 `state.json`（标题、最后提示词、时间戳），绝不读取完整会话或 bash 日志。
- **关联 Orca Bot 与项目/worktree 手开 Chat**：从 `~/.orca/bots/*/bot.json` 的 `skillProjects` 自动发现项目 Bot（未配置时才走受保护的 `SOUL.md` 兜底），并以 `DatabaseSync(..., { readOnly: true })` 严格只读查询 Orca `agent-session-domain.db`，同时匹配关联 Bot 工作区与当前项目/所有关联 worktree 的会话。会话级水位线会跳过无变化的聊天；有变化的会话按 `sequence > lastSeenSequence` 增量读取，prompt 与 prose 分别命中 Orca 部分索引并补齐边界行后在内存合并。仅采集真实所有者消息（`hidden = 0 AND prompt = 1` 且 `body.from IS NULL`），配对下一条消息前的最后一条 `assistant_prose` 回复；标题区分 `[所有者拍板 · <botName>]` 与 `[项目对话 · <projectName>]`，Bot 与项目对话共享对话预算池（10 条 / 8KB，按时间倒序混合分配）；Agent Mail、Worker 模板/汇报与工具日志被天然排除；失败时静默降级。

## 定时调度

Worker 每 60 秒轮询一次，调度默认关闭。可配置周期（`daily` / `every-2-days` / `weekly`）、本地时区时间 `timeOfDay`（`HH:MM`）、`weekday`（`0` 周日 ~ `6` 周六）以及休眠漏跑策略：

- `catch-up`：Mac 休眠醒来后补跑一次，即使错过原定时间点。
- `skip`：错过时间点（超过 15 分钟宽限窗口）后跳过本次，等待下一个周期。

调度仅处理已存储且 `enabled` 的项目，按顺序依次执行；`project.json` 中的单项目调度覆盖、模型覆盖或记忆上限覆盖仍可进一步细化或关闭。插件 `deactivate` 时会清理所有定时器。Orca 启动或切换工作区时，声明的 `workspace.changed` 事件会唤醒 Worker，确保重启后 60 秒定时器（含定时巡检补跑与准实时防抖）继续运行。

### 存量记忆健康巡检

凌晨 `scheduled` 定时整理与 `catch-up` 补跑默认开启 `auditExisting: true` 且**自动落盘**（合规删除与合并直接执行并只做 1 次 Git 提交）；仅当 `config.json` 显式设置 `"auditAutoDelete": false` 时才降级为持久化预览（默认 `true`）。同时存在新增量时，先用常规单阶段增量消费新条目，再对更新后的存量跑两阶段审计：**阶段 1** 只发送全部现有笔记的极薄索引（`slug | category | title | description ≤160 字 | expiresAt`，绝不传 `why`/`how` 正文）与提炼规则，要求输出 `deletes`（带非空 `reason` 的污染条目、单点细节与冗余碎片）和每组 2~8 条的 `mergeGroups`；**阶段 2** 每次只读取一组的完整原文并输出 1 条精炼合并笔记（≤16 KB、凭据扫描），只有合法且通过全部校验才更新 `targetSlug` 并把 `sourceSlugs` 软删进 7 天回收站，某组失败/超时/超 16 KB 时绝不删除该组源笔记，记为跳过并继续其他组。硬护栏始终保留：未到期 `temp` 豁免、删除必须带非空 `reason`、普通非审计运行保留近 3 天更新条保护、提交失败不推进水位线；deletes 与 mergeGroups 重叠的 slug 自动去重、未知 slug 自动剔除；被删除的笔记（含被合并删除的冗余源条）进入 7 天回收站，可一键找回；Dry Run 预览携带完整两阶段计划，可直接勾选落盘且不重调模型。白天准实时 `debounce` 与手动整理默认保持轻量增量，仅在显式传入 `auditExisting: true` 时巡检。巡检运行会在 `runs.json` 与项目水位线中标记 `auditExisting: true`，旧记录无此字段仍完全兼容。

### 准实时防抖整理（可选）

可在全局或单项目开启 `schedule.realtime`：

```json
{
  "enabled": true,
  "minItems": 3,
  "idleMinutes": 20,
  "cooldownMinutes": 30
}
```

- 复用现有 60 秒轮询定时器，每 2 分钟对已启用项目跑一次纯本地只读增量计数（0 Token，绝不调模型）；
- 新增条目达到 `minItems`，或存在至少 1 条新增且距最新一条已空闲 `idleMinutes` 时触发；冷却期内不会连续自动整理；
- 无新增或未达条件的安静探针绝不向 `runs.json` 写入 `skipped` 记录；真正触发时以 `debounce` 记入账单，并继续受项目级互斥锁保护，避免与定时/手动整理并发撞车。

## 链接

- Agent 操作与维护指南：[docs/AGENT-GUIDE.zh-CN.md](./docs/AGENT-GUIDE.zh-CN.md)（[English](./docs/AGENT-GUIDE.md)）
- 更新日志：[CHANGELOG.md](./CHANGELOG.md)
- 仓库地址：https://github.com/liujunGH/orca-project-memory
- Orca 插件开发文档：https://github.com/stablyai/orca/blob/main/docs/reference/plugin-authoring.md

## 协议

[LicenseRef-MITNC-1.0](./LICENSE) — MIT + NO CLAUDE License（MITNC-1.0）。除第 2 条定义的排除对象（Anthropic 及其关联方，包括 Claude 与 Claude Code）外，授予宽松的 MIT 式权利。本插件不依赖 Claude Code；可选的 `Agent CLI` 执行器支持 `kimi`、`codex`、`opencode` 等本机 CLI。
