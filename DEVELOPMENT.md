# PulseDeck 项目开发规范

本规范沉淀自本项目实际跨平台部署与运行经验，适用于功能迭代、缺陷修复、多机发布与 AI 辅助协作。核心目标：**线上业务零误伤、跨 Windows / Linux 长期稳定运行**。

---

## 1. 系统架构与设计原则

- **中心端与 Agent 严格解耦**：各主机业务进程由本地 `agent` 独立看护，不依赖中心端 `server` 存活。中心端升级或重启期间，各节点业务服务不得中断。
- **单向反向连接**：所有 Agent 通过 WebSocket 主动连接中心端 `ws://<CENTER_IP>:8787/ws/agent`，无需在被监控主机开放入站端口。
- **纯旁路零代理**：PulseDeck 只管进程生命周期、日志收集和指标采集，绝不代理业务流量，保证业务服务零额外延迟。

### 典型多节点拓扑

| 角色 | 系统 | 托管 / 监控方式 | 自启方式 |
|---|---|---|---|
| 中心端 + 本机 Agent | Windows | Server (`:8787`) + 托管本地 Web / CMD 服务 | `pythonw.exe` 交互式登录计划任务 |
| 远端 Windows 节点 | Windows | 托管 Web / CMD 服务、定时脚本、Docker 容器、影刀 RPA | `pythonw.exe` 交互式登录计划任务（禁止 Session 0） |
| Linux / Ubuntu 节点 | Ubuntu | 旁路监控 `systemd` / `supervisor` / `docker` / `process_match`（如 Frappe） | `systemd` (`pulsedeck-agent.service`) |

---

## 2. 目录结构与职责边界

```text
├── server/                 # 中心端 (FastAPI + SQLite + WebSocket Hub)
│   ├── config.py           # 读取 configs/server.yaml 与环境变量
│   ├── models.py           # Pydantic 请求/响应/状态模型
│   ├── database.py         # SQLite WAL 持久化（节点、事件、任务记录、告警通道）
│   ├── event_bus.py        # 统一事件总线 + AlertChannel 告警插件抽象
│   ├── hub.py              # Agent/UI WebSocket 连接管理、RPC、心跳看门狗
│   └── main.py             # FastAPI 路由、WebSocket 入口与 web/dist 静态托管
├── agent/                  # 跨平台 Agent（严格仅依赖 websockets / psutil / pyyaml）
│   ├── config.py           # 读取并原子回写 agent-*.yaml
│   ├── main.py             # WebSocket 自动重连、心跳循环、指令分发
│   ├── service_manager.py  # 统一编排托管服务、外部服务、日志订阅与热同步
│   ├── process_runner.py   # web_service / daemon_script / job_script 执行与定时调度
│   ├── external_driver.py  # process_match / supervisor / systemd / docker 外部驱动与日志 tail
│   ├── win_job.py          # Windows Job Object 内核级子进程树守护
│   ├── health.py           # TCP / HTTP 健康检查（强制绕过系统代理）
│   ├── metrics.py          # 主机指标、进程树资源、TCP 活跃连接数与客户端 IP 采集
│   └── log_buffer.py       # 内存环形日志缓冲 + 滚动文件落盘 + UTF-8/GB18030 解码
├── web/                    # 前端 (React 19 + TypeScript + Vite + Tailwind v4 + motion/react)
│   └── src/
│       ├── App.tsx         # 主界面（多机实时曲线 + 服务列表 + 右侧常驻日志/事件）
│       ├── components/     # 业务与通用组件
│       ├── lib/            # api / motion / ansi / schedule / telemetryStore
│       ├── types/          # 与后端对齐的 TypeScript 类型定义
│       └── demo/           # 多风格对比预览页（/demo.html，非主业务入口）
├── configs/                # 配置模板 (*.example.yaml)；本地实际 *.yaml 已被 gitignore
├── scripts/                # 启动、静默控制、自启注册、服务扫描与安装脚本
├── tests/                  # 自动化单元测试与端到端集成测试
└── dist/                   # 本地分发压缩包输出目录（已被 gitignore）
```

**边界约束：**
- `agent/` **禁止**引入 `fastapi`、`uvicorn`、`httpx` 等重型依赖，严格保持仅依赖 `requirements-agent.txt` 中的 3 个包。
- `server/` 不直接操作远端进程，所有控制与配置写入必须通过 `hub.send_agent_rpc()` 交给目标 Agent 执行。
- 新增告警通知渠道必须继承 `server/event_bus.py` 中的 `AlertChannel`，禁止在业务路由中硬编码第三方推送。

---

## 3. 通信协议与向后兼容规范

### 3.1 协议通道
- **Agent 上行 (`/ws/agent?token=...`)**：`hello`、`heartbeat`、`service_event`、`job_run`、`log_chunk`、`command_result`。
- **中心端下行 (`/ws/agent`)**：`welcome`、`action`、`subscribe_logs`、`unsubscribe_logs`、`get_logs`、`upsert_service`、`delete_service`。
- **前端通道 (`/ws/ui`)**：`snapshot`、`node_update`、`event`、`job_run_update`、`log_chunk`、`alert_channels_update`。
- **外部/影刀回调 (`POST /api/hooks/report`)**：接收影刀流程或外部脚本上报的运行记录。

### 3.2 跨版本兼容红线
多台机器的 Agent 通常分批升级，因此必须保证服务端、前端和 Agent 之间向后兼容：
1. 服务端与前端新增状态字段（如 `listen_ports`、`conn_count`、`conn_peers`）时，**必须提供安全默认值**，旧版 Agent 不上报时不能导致报错或白屏。
2. Agent 新增 RPC 参数（如 `start_now`）时，服务端与 Agent 必须设定安全的默认行为。
3. 修改服务配置结构时，必须在 `agent/config.py` 的 `normalize_service_dict()` 中完成缺省字段补齐，确保旧配置文件零改动兼容。

---

## 4. Python 后端与 Agent 开发规范（红线清单）

### 4.1 进程与异步安全
1. **Windows 必须绑定 Job Object**：托管子进程必须通过 `WindowsJobGuard` 绑定 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`，停止时配合 `terminate_process_tree` + `taskkill /F /T`，防止强关窗口或崩溃后残留僵尸进程占端口。
2. **禁止在 `__init__` 中调用 `asyncio.create_task()`**：文件/Docker 日志追踪器、定时调度器等必须统一在 `start()` / `start_all_autostart()`（事件循环已就绪）阶段启动。
3. **后台循环必须隔离异常**：心跳采集、看门狗、健康检查循环与日志追踪内部必须包裹 `try/except Exception`（放行 `asyncio.CancelledError`），且 `psutil` 扫描等阻塞调用放入 `asyncio.to_thread()`。
4. **外部命令优先使用 `create_subprocess_exec`**：调用 `docker inspect`、`docker stats`、`docker logs` 等命令时传参数列表，禁止在 Windows `cmd.exe` 下拼单引号和 `|` 管道符。

### 4.2 网络、环境与静默运行
5. **局域网通信强制绕过系统代理**：Windows 机器常开启系统 HTTP 代理，所有局域网 HTTP 检查必须使用 `ProxyHandler({})`，WebSocket 连接必须传 `proxy=None`。
6. **兼容 `pythonw.exe` 无控制台模式**：入口必须先调用 `_ensure_stdio_for_pythonw()`，防止 `sys.stdout` / `sys.stderr` 为 `None` 时 `uvicorn` / `logging` 崩溃。
7. **虚拟环境隔离不串味**：启动外部业务服务时按 `显式 VIRTUAL_ENV` > `<cwd>/.venv` 或 `<cwd>/venv` > 默认 `PATH` 顺序激活，**绝不把监控项目自身的 `.venv` 注入外部业务项目**。
8. **桌面应用 / RPA 主机禁止 Session 0**：需操作桌面 UI 的主机必须采用用户登录交互会话（`LogonType Interactive`）自启，禁止注册为普通 Windows Service。

### 4.3 线上业务保护
9. **保存配置与启动解耦**：`upsert_service` 默认 `start_now=False`。录入新服务或编辑运行中服务配置时，默认仅保存配置，不自动暴力启动或重启在用服务。
10. **低噪探活**：对会记录每次 HTTP 请求访问日志的服务，优先推荐使用 `TCP 端口检查` 或调大 `interval_sec`，避免刷爆业务日志。
11. **SQLite 并发安全**：统一开启 `WAL`、`synchronous=NORMAL`、`busy_timeout=10000`，所有写操作经 `self._lock` 串行化。
12. **编码与调度**：控制台字节流统一经 `decode_console_bytes()` 解码（UTF-8 优先，回退 GB18030）；定时调度表达式统一使用 `every:<N><s|m|h|d>`、`daily:HH:MM`、`weekly:1,3,5@HH:MM` 并同步维护 `tests/test_schedule.py`。

---

## 5. 前端开发与 UI / 文案规范

### 5.1 视觉与布局体系
- **深色高密度分屏**：底色 `#080A0E` / `#0E1117` / `#131822` + `1px` 细网格线 `#1D2430`；语义色仅用于数据与状态（青色 `#38BDF8`、琥珀 `#F59E0B`、翡翠绿、猩红）。
- **紧凑倒角与等宽数字**：`2px`～`4px` 工业倒角；所有数字、IP、PID、端口、延迟、时间使用 `font-mono-num`（`tabular-nums`）避免数值跳动。

### 5.2 Motion 动效规范
- 统一从 `web/src/lib/motion.ts` 引入高阻尼 `SPRINGS` 与 `PAGE_VARIANTS`，根组件包裹 `<MotionConfig reducedMotion="user">` 与 `<LayoutGroup>`。
- 动效只服务于状态反馈和空间连续性，避免过度弹跳和装饰性动画。

### 5.3 文案规范（说人话）
- 全部使用简洁直白的日常中文（如 `服务总览`、`添加`、`连接数`、`延迟`、`实时日志`、`详情与配置`、`最近事件`）。
- 禁止使用“战情”、“驾驶舱”、“赋能”等浮夸词，避免在中文表头堆砌生硬英文缩写（通用词 `CPU`、`PID`、`IP`、`HTTP`、`TCP`、`Docker` 除外）。

### 5.4 前端工程约束
- 变更必须通过 `cd web && npm run build`（`tsc -b && vite build`），零 TypeScript 错误。
- 禁止调用 `element.scrollIntoView()`（改用容器 `scrollTop` 控制滚动）。
- 仅修改前端时只需重新构建 `web/dist`，**无需重启中心端或任何 Agent**。

---

## 6. 脚本编写与跨机发布规范

### 6.1 脚本编码与换行符红线

| 文件类型 | 编码要求 | 换行符 | 强制要求 |
|---|---|---|---|
| `*.bat` | **纯 ASCII 英文**（短入口） | **CRLF** | 仅负责调用 `.ps1`，禁止在 `.bat` 内写复杂中文逻辑 |
| `*.ps1` | **UTF-8 with BOM** | **CRLF** | 每次修改必须通过系统自带 **Windows PowerShell 5.1 AST 语法校验** |
| `*.sh` | UTF-8（无 BOM） | **LF** | 部署到 Linux 前确保无 `\r` |

PowerShell 5.1 语法校验命令：
```powershell
C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -Command "
foreach (`$f in Get-ChildItem scripts\*.ps1) {
    `$errs = `$null
    [System.Management.Automation.Language.Parser]::ParseFile(`$f.FullName, [ref]`$null, [ref]`$errs) | Out-Null
    if (`$errs.Count -gt 0) { throw (`$f.Name + ': ' + (`$errs -join '; ')) }
    Write-Host ('OK: ' + `$f.Name)
}"
```

### 6.2 进程匹配与分级发布
- PowerShell 查找/停止进程必须同时限定进程名（`$_.Name -match '^pythonw?\.exe$'`），避免把查询脚本自身误匹配。
- **严禁提交真实节点配置与密钥**：`configs/*.yaml` 已在 `.gitignore` 中忽略，仓库仅维护脱敏后的 `configs/*.example.yaml`。
- **分级发布**：
  - 仅改前端 → `cd web && npm run build`（零中断）
  - 改中心端 → `scripts\restart_server_only.bat`（零中断）
  - 改 Linux Agent → 同步 `agent/*.py` 并重启 `pulsedeck-agent.service`（旁路监控零中断）
  - 改远端 Windows Agent → 打包**不含 `configs/`** 的补丁包覆盖更新，避免覆盖线上已录入的配置文件。

---

## 7. 变更验证清单

1. Python 单元测试 + 端到端测试：
   ```powershell
   .\.venv\Scripts\python.exe -m pytest -v tests\test_schedule.py tests\test_e2e.py
   ```
2. 前端类型检查与生产构建：
   ```powershell
   cd web && npm run build
   ```
3. 若改动 `scripts/`：执行 6.1 节 PowerShell 5.1 AST 语法检查并核对行尾编码。
4. 确认未意外影响或终止线上运行中的中心端、Agent 及托管业务进程。
