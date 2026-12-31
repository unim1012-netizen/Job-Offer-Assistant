#!/bin/bash
# 双击本文件，会在终端里启动一个本地静态服务器并自动打开浏览器。
# 关掉终端窗口即停止。
cd "$(dirname "$0")"
exec python3 tools/serve.py
