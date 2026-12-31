# AGENTS.md — PulseDeck 仓库协作须知

修改本仓库前，请先阅读完整开发规范 [DEVELOPMENT.md](./DEVELOPMENT.md)。以下是最高优先级的硬性约束：

1. **严禁误伤线上运行中的业务服务**
   - 本机可能在后台运行 PulseDeck 中心端 (`8787`)、本机 Agent 及托管业务服务。
   - **仅修改前端 `web/` 时，只需 `cd web && npm run build`，不要重启中心端或 Agent**。
   - **绝对不要**在非用户明确要求的情况下重启或终止用户自行启动的中心端、本机 Agent 或任何业务进程；不要在普通短命 shell 命令中拉起常驻进程（命令退出会被回收）。
2. **保护配置安全与不覆盖远端配置**
   - `configs/*.yaml` 已被 `.gitignore` 忽略，禁止把真实内网 IP、密钥或个人配置提交进 Git 仓库（只维护 `configs/*.example.yaml` 模板）。
   - 给已有远端 Windows 主机打包升级时，必须生成**不含 `configs/`** 的补丁包，防止覆盖线上配置。
   - 网页端新增/保存服务默认 `start_now=False`，禁止未确认就暴力启动或重启在用服务。
3. **Windows 跨平台硬性细节**
   - 内网 HTTP 检查必须 `ProxyHandler({})`，WebSocket 必须 `proxy=None`（绕过系统代理）。
   - Windows 托管进程必须绑定 `agent/win_job.py` 的 `WindowsJobGuard`。
   - 外部命令（Docker 等）优先用 `asyncio.create_subprocess_exec` 传列表，禁止在 Windows `cmd.exe` 下拼单引号和 `|`。
   - 不在 `__init__` 中调用 `asyncio.create_task()`；兼容 `pythonw.exe` 无控制台模式。
   - `.bat` 保持纯英文薄入口 + CRLF；`.ps1` 保持 UTF-8 with BOM + CRLF 并用 Windows PowerShell 5.1 做 AST 语法校验；`.sh` 保持 LF。
4. **前端文案说人话**
   - 全部使用简洁直白中文，拒绝“战情”“驾驶舱”“赋能”等浮夸词和多余英文缩写表头。
5. **变更必测**
   - 改 Python 后跑 `.\.venv\Scripts\python.exe -m pytest -v tests\test_schedule.py tests\test_e2e.py`。
   - 改前端后跑 `cd web && npm run build`。
