# PulseDeck 服务监控

面向 **Windows** 与 **Ubuntu / Linux** 的轻量级局域网跨平台服务监控与进程管理工具。

> 二次开发、架构约定、避坑红线与发布流程请阅读 **[DEVELOPMENT.md](./DEVELOPMENT.md)**。

### 核心能力
- **托管 Web / CMD 服务**：后台启停与重启、Windows Job Object 内核级进程树清理、崩溃指数退避自动拉起、TCP/HTTP 健康检查、实时活跃连接数与来访客户端 IP、ANSI 彩色实时日志（自动兼容 UTF-8 / GB18030）。
- **常驻脚本 / 定时脚本**：支持无端口常驻脚本，以及「仅手动 / 固定间隔 / 每天定时 / 每周定时」可视化调度的脚本任务与运行记录。
- **Linux 服务 & Docker 容器旁路监控**：原生适配 `systemd` / `supervisor` / `docker` / `process_match`（适用于 Frappe OS 等多进程系统与容器化应用），自动对接 `docker logs` 与本地滚动日志文件。
- **影刀 RPA / 外部应用**：Windows Agent 支持用户桌面交互会话静默自启（避开 Session 0 隔离），支持进程监控、日志追踪，并提供极简 `POST /api/hooks/report` 回调接口记录单次执行结果与耗时。
- **高密度暗黑分屏面板**：基于 React + TypeScript + `motion/react` 构建，集成顶部多机实时曲线、全网服务矩阵、右侧常驻日志/事件分屏与 `Ctrl + K` 全局搜索。
- **告警接口预留**：所有事件经统一 `EventBus` 落库，预留 `AlertChannel` 抽象插件位与通用 Webhook 开关。

---

## 一、快速开始（中心端 + 本机 Agent）

### 1. 准备配置文件（仓库默认仅含 `.example.yaml` 模板）
```bat
copy configs\server.example.yaml configs\server.yaml
copy configs\agent-windows.example.yaml configs\agent-local.yaml
```
编辑两份文件中的 `token`（保持一致）与 `server_url`（将 `192.168.1.10` 替换为中心端主机的局域网 IP）。

### 2. 安装依赖并构建前端
```bat
python -m venv .venv
.venv\Scripts\pip install -r requirements-server.txt

cd web
npm install
npm run build
cd ..
```

### 3. 启动
- **无黑框一键静默启动（推荐）**：双击 `scripts\start_all_silent.bat`（自动后台拉起中心端 + 本机 Agent 并打开浏览器）。
- **仅重启中心端网页（不影响业务服务）**：双击 `scripts\restart_server_only.bat`。
- **全部停止**：双击 `scripts\stop_all.bat`。
- **调试查看控制台输出**：分别运行 `scripts\start_server.bat` 与 `scripts\start_agent.bat configs\agent-local.yaml`。
- **开机登录静默自启（Windows 管理员 PowerShell）**：
  ```powershell
  .\scripts\install_win_autostart.ps1 -Role both -AgentConfig "configs\agent-local.yaml"
  ```

---

## 二、接入其他 Windows 主机

1. 将本项目的 `agent/`、`requirements-agent.txt`、`scripts/` 以及基于 `configs/agent-windows.example.yaml` 修改好的 `configs/agent-win.yaml` 复制到目标主机。
2. 双击 `scripts\setup_windows_agent.bat`（自动创建 `.venv`、安装 3 个轻量依赖、静默启动 Agent 并可选注册交互式登录自启，兼容影刀 RPA）。
3. 回到中心端网页即可看到主机上线，直接点击主机卡片右上角 **「+ 添加」** 录入服务配置（默认仅保存不立即启动，避免与现有窗口抢占端口）。

---

## 三、接入 Ubuntu / Linux 主机（含 Frappe / Docker）

1. 将 `agent/`、`requirements-agent.txt`、`scripts/install_ubuntu_agent.sh` 以及基于 `configs/agent-ubuntu-frappe.example.yaml` 改好的 `configs/agent-ubuntu.yaml` 传到目标机（例如 `/opt/pulsedeck`）。
2. 一键创建隔离虚拟环境并注册 `systemd` 开机自启：
   ```bash
   cd /opt/pulsedeck
   chmod +x scripts/install_ubuntu_agent.sh
   sudo ./scripts/install_ubuntu_agent.sh configs/agent-ubuntu.yaml
   ```

---

## 四、影刀 RPA / 外部脚本回调上报（可选）

在任意影刀流程或外部脚本中发起一次 HTTP 请求，即可在「脚本 / 影刀」页实时查看历次运行状态、耗时与日志摘要：

- **URL**：`http://<CENTER_IP>:8787/api/hooks/report`
- **Method**：`POST` (`Content-Type: application/json`)
- **Body**：
  ```json
  {
    "node_id": "win-node-01",
    "app_name": "财务对账同步流程",
    "kind": "rpa",
    "status": "success",
    "trigger": "manual",
    "summary": "同步 128 条单据成功",
    "duration_ms": 14200
  }
  ```

---

## 五、本地二次开发与测试

```bash
# 后端单元测试 + 端到端集成测试
.venv/Scripts/python.exe -m pytest -v tests/test_schedule.py tests/test_e2e.py

# 前端热重载开发（自动代理 /api 和 /ws 到 8787）
cd web && npm run dev

# 构建生产静态包（中心端自动托管 web/dist，无需重启中心端）
cd web && npm run build
```
