#!/bin/bash
# 双击本文件，会在终端里启动一个本地服务器并自动打开浏览器。
# 本地服务器同时提供「按意向抓取岗位」接口。关掉终端窗口即停止。
cd "$(dirname "$0")" || exit 1
PY="../11_岗位抓取服务/.venv/bin/python"
if [ ! -x "$PY" ]; then PY="$(command -v python3 || true)"; fi
if [ -z "$PY" ] || [ ! -x "$PY" ]; then
  echo "没有找到可用的 Python，请先安装 Python 3。按任意键关闭窗口…"
  read -n 1 -s
  exit 1
fi
"$PY" tools/serve.py
status=$?
if [ $status -ne 0 ]; then
  echo "本地服务启动失败。按任意键关闭窗口…"
  read -n 1 -s
fi
