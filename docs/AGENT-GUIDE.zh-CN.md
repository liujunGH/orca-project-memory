# Agent 操作与维护指南（Project Memory）

本指南面向在 Orca 中协助用户运维 **Project Memory** 插件的协调 Agent、项目 Bot 及开发/验收 Worker。全篇不依赖任何 MCP 常驻进程，也不写入全局 `~/.agents/skills/` 或业务仓库 `AGENTS.md`，对其他自带记忆系统的外部工具保持零干扰。

---

## 1. 角色分工与记忆边界

| 角色 | 负责内容 | 严禁越界 |
|---|---|---|
| **协调 Agent（插件运维）** | 配置全局/项目参数、检查异步运行与 Token 账单、预览/审阅离线提炼、查看 Git Diff 与回滚、调优规则、为项目 Bot 接入规范 | 不直接修改业务仓库代码；不把个人协作偏好混进项目记忆；不泄露密钥 |
| **项目 Bot** | 自身 `MEMORY.md` 仅存用户个人协作偏好；派发新 Worker 时在 `--spec` 附带项目记忆读写指引 | 不把单次任务流水账写入项目记忆 |
| **开发 / 验收 Worker** | 开工前扫项目记忆索引按需 `read`；发 `worker_done` 前按「防错价值」门槛调用 `pmem.mjs save` 实时落盘 | 历史记忆与最新代码冲突时以代码为准；不写验收战报、`/tmp/` 待办或凭据 |
| **只读盲审 / 质检 Worker** | 开工前只读查索引避开已拍板非缺陷口径 | 严禁写入或修改项目记忆 |

---

## 2. 存储结构（仓库外，零 Git 污染）

默认根目录为 `~/.orca/project-memory/`（支持环境变量 `ORCA_PROJECT_MEMORY_HOME` 覆盖）：

```text
~/.orca/project-memory/
├── config.json                # 全局默认配置（执行引擎、默认调度、记忆上限、巡检自动落盘、全局规则）
├── secrets.json               # 脱敏受限存储的 API 密钥（0600，绝不输出或入库）
├── runs.json                  # 跨项目全局异步运行与 Token 消耗账单（最近 200 条）
├── bin/pmem.mjs               # 零依赖一次性 CLI（用完即退，非 MCP 常驻进程）
└── <projectId>/               # 按项目隔离（自带独立 .git 版本库）
    ├── project.json           # 单项目开关与模型/调度/规则/记忆上限覆写
    ├── MEMORY.md              # 自动生成的精简索引（勿手工编辑）
    ├── topics/<slug>.md       # 单主题笔记（≤16KB，含 Why / How to apply）
    ├── rejected.json          # 拒绝名单（离线整理永不重提）
    ├── trash/                 # 7 天回收站（<trashId>.json 元数据 + <trashId>.md 备份）
    └── watermark.json         # 增量采集水位线（被本地 .git 忽略）
```

---

## 3. Bot 与 Worker 日常读写（`pmem.mjs` CLI）

`pmem.mjs` 由插件自动同步至 `~/.orca/project-memory/bin/pmem.mjs`，所有 Agent/Worker 均可直接调用（零常驻进程）：

```bash
# 1) 查看项目记忆索引（开工先查；list 是 index 的别名）
node ~/.orca/project-memory/bin/pmem.mjs index --project '<repo-path>'

# 2) 按需读取单条主题详情（--slug 或位置参数 slug 均可）
node ~/.orca/project-memory/bin/pmem.mjs read --project '<repo-path>' --slug '<slug>'
node ~/.orca/project-memory/bin/pmem.mjs read '<slug>' --project '<repo-path>'

# 3) 按关键词检索记忆（多词、大小写不敏感，标题/slug/摘要/Why/How/正文加权打分）
node ~/.orca/project-memory/bin/pmem.mjs search --project '<repo-path>' --query '<关键词>' [--limit 10] [--json]

# 4) 实时写入或原地更新一条高价值记忆（自动校验脱敏、重建索引并 git commit）
node ~/.orca/project-memory/bin/pmem.mjs save \
  --project '<repo-path>' \
  --title '<简短明确标题>' \
  --category '<reference|convention|temp>' \
  --description '<一句话摘要>' \
  --why '<为什么重要/不遵守会踩什么坑>' \
  --how '<后续 Worker 具体怎么应用或检查>' \
  [--slug '<semantic-kebab-slug>'] \
  [--expires '<ISO-8601，仅 temp 必填>']

# 5) 生成带索引与门槛指引的提示词块（支持 --lang zh-CN|en|auto）
node ~/.orca/project-memory/bin/pmem.mjs prompt-block --project '<repo-path>' --lang zh-CN

# 6) 清理已到期的 temp 临时记忆
node ~/.orca/project-memory/bin/pmem.mjs sweep --project '<repo-path>' --json
```

`index`（别名 `list`）/ `read` / `search` / `save` / `prompt-block` 在当前目录位于已存储项目或 worktree 内时可省略 `--project`，`pmem` 会自动匹配最长前缀路径。生效的 `maxNotes` 为 `0`（默认不限）时 `index` 会列出全部活跃笔记、不再截断 50 条；正数上限按该值展示，并在末尾附 `Showing X of Y` 一行提示用 `search` 查其余条目。

### 3.1 写入准入门槛（防错价值原则）

- **允许写入（4 类硬货）**：
  - `reference`（环境/构建/部署/数据分片/发布暗坑，以及代码仓之外的权威系统与文档坐标）；
  - `convention`（跨模块全局架构红线）；
  - `convention`（代码里看不出的反直觉设计取舍/死代码分水岭，以及反复纠偏后的团队硬约定与已拍板“不算缺陷”的边界）；
  - `temp`（真正阻断部署或发布的短期技术门禁，如上线前必须执行的 DDL/配置切换，**必须带 `expiresAt`**）。
- **严禁写入**：
  - 源码/文档可直接查到的单点细节：单个指标公式、单个列颜色/表头/留空/样式、单个按钮正常业务逻辑、单个接口字段增删、已合入代码的单次 Bug 修复流水账；
  - 任何 API Key、Token、密码、Cookie、私钥或带凭据的连接串；
  - 单次验收战报与统计数字、`/tmp/` 临时报告路径、一次性项目管理待办清单；
  - 瞬时环境运行状态快照（如“某服务当前停用”“某环境目前无表”）；
  - 一次性探针/调试实验，或随手在代码里能搜到的易变实现细节。
- **`noop` 是常态**：日常编码、单点需求与普通修 Bug 绝大多数应返回 `noop`；同一业务模块最多收敛 1~2 条高层主题，新知优先 `update` 合并，过时/重复旧条主动 `delete`（全部进 7 天回收站可找回）。

> 提示：`prompt-block` 生成的「开工先查」指引同时包含 `read --slug` 与 `search --query` 示例，Worker 可先用关键词检索快速定位相关主题，再按需读取完整内容。

---

## 4. 协调 Agent 维护插件（RPC 与运维命令）

当插件以开发模式加载（`local.project-memory`）时，协调 Agent 可直接通过 `orca plugin dev request <plugin-key> <method> --data '<json>' --json` 运维所有配置与账单（正式安装版建议在 Orca 侧栏面板操作，或通过 `pmem.mjs` 读写笔记）：

### 4.1 查看全局与项目状态
```bash
# 查看已发现项目、全局配置与默认项目详情
orca plugin dev request local.project-memory pm.overview --json

# 查看指定项目详情（笔记、覆盖项、Git 历史、拒绝名单）
orca plugin dev request local.project-memory pm.getProject \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>"}' --json
```

### 4.2 探测模型与配置全局默认（全局视角）
```bash
# 探测本机 OpenAI 兼容网关（如本地代理或 Ollama）的可用模型
orca plugin dev request local.project-memory pm.probeModels \
  --data '{"baseUrl":"http://127.0.0.1:<port>/v1"}' --json

# 探测本机兼容的 Agent CLI（如 kimi / codex / opencode）
orca plugin dev request local.project-memory pm.discoverAgents --json

# 配置全局默认执行引擎与定时调度（示例：每天 03:30，休眠漏跑后补跑；可选 schedule.realtime 准实时防抖）
orca plugin dev request local.project-memory pm.saveGlobalSettings \
  --data '{"execution":{"mode":"openai-http","baseUrl":"http://127.0.0.1:<port>/v1","model":"<model-id>"},"schedule":{"enabled":true,"frequency":"daily","timeOfDay":"03:30","missedRunPolicy":"catch-up","realtime":{"enabled":true,"minItems":3,"idleMinutes":20,"cooldownMinutes":30}}}' --json
```

### 4.3 开启单项目定时与项目级覆写（项目视角）
```bash
# 开启某项目的定时整理（继承全局频率与模型）
orca plugin dev request local.project-memory pm.saveProjectSettings \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","patch":{"enabled":true}}' --json

# 为低频项目单独覆写为每周日 03:30（传 null 即恢复继承全局）
orca plugin dev request local.project-memory pm.saveProjectSettings \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","patch":{"enabled":true,"scheduleOverride":{"enabled":true,"frequency":"weekly","weekday":0,"timeOfDay":"03:30","missedRunPolicy":"catch-up"}}}' --json
```

### 4.4 检查异步运行记录、调度状态与 Token 消耗
```bash
# 查询近 7 天跨项目统计、下次预计运行时间、按项目消耗与详细流水（range: today | 7d | all）
orca plugin dev request local.project-memory pm.runs \
  --data '{"range":"7d"}' --json

# 按指定项目与触发源筛选（trigger: all | scheduled | catch-up | debounce | manual | preview）
orca plugin dev request local.project-memory pm.runs \
  --data '{"range":"all","projectId":"<project-id>","trigger":"scheduled"}' --json
```

### 4.5 预览整理、选择性落盘、Git Diff 与一键回滚
```bash
# 1) 始终优先 Dry Run 预览（不改文件、不推进水位线）
orca plugin dev request local.project-memory pm.consolidate \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","dryRun":true}' \
  --timeout-ms 7200000 --json

# 1b) 存量记忆健康巡检预览（清理污染/重复/矛盾/过时条目）
orca plugin dev request local.project-memory pm.consolidate \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","dryRun":true,"auditExisting":true}' \
  --timeout-ms 7200000 --json

# 2) 查看某次本地 Git 提交的 Diff
orca plugin dev request local.project-memory pm.commitDiff \
  --data '{"projectId":"<project-id>","sha":"<commit-sha>"}' --json

# 3) 发现提炼不准时，安全回滚到指定历史版本（保留完整 Git 历史，不做 reset --hard）
orca plugin dev request local.project-memory pm.rollback \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","sha":"<target-sha>"}' --json

# 4) 删除某条记忆并加入拒绝名单（防止后台整理再次提炼）
orca plugin dev request local.project-memory pm.deleteNote \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","slug":"<slug>","reject":true}' --json

# 5) 7 天内一键恢复已删除记忆，或手动彻底删除单条回收站条目
orca plugin dev request local.project-memory pm.restoreTrash \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","trashId":"<trash-id>"}' --json
orca plugin dev request local.project-memory pm.purgeTrash \
  --data '{"projectId":"<project-id>","path":"<repo-path>","name":"<project-name>","trashId":"<trash-id>"}' --json
```

定时与补跑存量巡检（`trigger: "scheduled"` / `"catch-up"`）默认自动落盘合规删除与合并（`auditAutoDelete` 默认 `true`）；仅当 `config.json` 显式设为 `false` 时才降级为持久化 Dry Run 预览。**并发边界（硬约束）**：跨项目整理/审计一律按项目严格**串行**执行，**严禁跨项目并发**（避免同时打爆网关/配额与磁盘锁）；如未来确需提速，最多仅允许在**单个项目内部**（例如单项目阶段 2 独立合并组之间）做有界并发。存量审计采用两阶段：阶段 1 只发送极薄索引（`slug | category | title | description ≤160 字 | expiresAt`，绝不传 `why`/`how`），输出 `deletes` 与每组 2~8 条的 `mergeGroups`；阶段 2 每次只读取一组的完整原文并合并为 1 条笔记（≤16 KB、凭据扫描），只有合并合法才更新 `targetSlug` 并把 `sourceSlugs` 软删进 7 天回收站。失败或超 16 KB 的组会被跳过且绝不删除其源笔记；若同时有新增量，先跑常规增量再审计。被删除的记忆会在 `<project>/trash/` 保留 7 天，可随时一键恢复，过期条目会在加载项目数据与整理结束时自动清理。合规 `delete` 在 `debounce` / `manual` / `scheduled` / `catch-up` 所有整理模式下均可用；护栏保持不变——未到期 `temp` 豁免删除，删除必须带非空 `reason`，deletes 与 mergeGroups 重叠及未知 slug 自动剔除，普通非审计运行保留近 3 天更新条保护（显式 `auditExisting: true` 巡检可清理明显违反规则的近 3 天碎片旧条）。整理收尾会尽力执行一次 `git gc --auto --quiet`，控制松散对象体积且绝不改写历史。

### 4.6 调优规则提示词与排障
```bash
# 更新全局默认提炼规则（或传 projectId + projectRules 仅覆写单项目）
orca plugin dev request local.project-memory pm.saveRules \
  --data '{"globalRules":"<规则文本>"}' --json

# 恢复内置默认规则
orca plugin dev request local.project-memory pm.resetRules --data '{}' --json

# 查看插件运行日志与状态
orca plugin list
orca plugin logs local.project-memory
```

---

## 5. 给 Orca Bot 的 `SOUL.md` 标准接入片段

### 5.1 开发 / 交付型项目 Bot
在项目 Bot 的 `SOUL.md` 中加入一段（替换 `<repo-path>`）：

```markdown
- **项目共享长期记忆（Project Memory）**：Bot 自身 `MEMORY.md` 仅存个人协作偏好；项目技术规则、环境坑与发版门禁统一走 `~/.orca/project-memory/`。新开 Worker 时在 `--spec` 固定附两句：① 开工先运行 `node ~/.orca/project-memory/bin/pmem.mjs index --project '<repo-path>'` 扫一眼索引，相关主题再 `read --slug <slug>`（与最新代码冲突以代码为准）；② 发 `worker_done` 前自查——仅当本轮产生后续 Worker 不知道就会写错代码/踩环境坑/报假 Bug 的长期规则、权威坐标或带 `expiresAt` 的短期发版技术门禁时，才调 `pmem.mjs save` 实时落盘（严禁写验收战报、`/tmp/` 待办、瞬时状态或凭据），没有就不写。
```

### 5.2 纯只读盲审 / 质检 Bot
```markdown
- **只读参考项目记忆**：新开盲审/验收 Worker 时，在 `--spec` 附一句只读核对目标仓库项目记忆索引（`node ~/.orca/project-memory/bin/pmem.mjs index --project '<target-repo-path>'`，相关再 `read`）以避开已拍板不算缺陷的假 Bug，严禁写入修改。
```

---

## 6. 推荐运维 SOP 与安全红线

1. **首次开通 SOP**：配置全局执行引擎 → 用 `pm.probeModels` 验证模型可用 → 对目标项目先跑 1 次 `dryRun: true` 检查提炼质量 → 满意后再开启全局定时总开关与具体项目开关（活跃开发项目建议 `daily`，低频维护项目建议覆写 `weekly`）。
2. **定期体检 SOP**：调用 `pm.runs` 核对定时是否按期触发、0-Token 跳过是否正常、准实时 `debounce` 探针是否安静（无新增时不刷 `skipped`）、Token 消耗有无异常暴涨；抽查最近新增笔记的 Git Diff，发现低价值条目及时「删除并加入拒绝名单」并收紧规则提示词。
3. **安全红线**：
   - 绝不向用户或日志输出 `secrets.json`、API Key、Token 或任何个人隐私；
   - 修改配置或执行非预览落盘前，涉及批量变更先征得用户确认；
   - 不要为了测试去 `disable` 其他运行中插件；
   - 不要擅自 `git push` 插件源码仓库或推送公开版本 tag。
