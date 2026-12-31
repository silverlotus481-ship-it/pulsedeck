#!/usr/bin/env bash
# Ubuntu / Linux 一键部署并注册 PulseDeck Agent 为 systemd 开机自启服务
# 用法示例：
#   chmod +x scripts/install_ubuntu_agent.sh
#   sudo ./scripts/install_ubuntu_agent.sh configs/agent-ubuntu.yaml
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
CONFIG_REL="${1:-configs/agent-ubuntu.yaml}"
CONFIG_ABS="$(realpath "${PROJECT_DIR}/${CONFIG_REL}")"
SERVICE_USER="${SUDO_USER:-$(whoami)}"

if [[ ! -f "${CONFIG_ABS}" ]]; then
  echo "[ERROR] 配置文件不存在: ${CONFIG_ABS}"
  exit 1
fi

echo "[1/3] 创建隔离 Python 虚拟环境并安装轻量依赖..."
cd "${PROJECT_DIR}"
if [[ ! -d ".venv" ]]; then
  python3 -m venv .venv
fi
.venv/bin/pip install --upgrade pip -q
.venv/bin/pip install -r requirements-agent.txt -q

echo "[2/3] 写入 /etc/systemd/system/pulsedeck-agent.service ..."
cat >/etc/systemd/system/pulsedeck-agent.service <<EOF
[Unit]
Description=PulseDeck Monitor Agent
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
WorkingDirectory=${PROJECT_DIR}
ExecStart=${PROJECT_DIR}/.venv/bin/python -m agent.main --config ${CONFIG_ABS}
Restart=always
RestartSec=5
Environment=PYTHONUNBUFFERED=1

[Install]
WantedBy=multi-user.target
EOF

echo "[3/3] 启动并设置开机自启..."
systemctl daemon-reload
systemctl enable --now pulsedeck-agent.service
systemctl status pulsedeck-agent.service --no-pager -l
