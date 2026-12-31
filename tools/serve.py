#!/usr/bin/env python3
"""本地静态服务器：禁缓存（改代码后刷新即生效），并自动打开浏览器。
用法：python3 tools/serve.py [端口，默认 5174]
"""
import functools, http.server, os, socket, socketserver, sys, threading, webbrowser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()
    def log_message(self, fmt, *args):  # 安静一点
        pass

class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

def free_port(start=5174):
    p = start
    while p < start + 50:
        with socket.socket() as s:
            try:
                s.bind(('127.0.0.1', p)); return p
            except OSError:
                p += 1
    raise SystemExit('找不到空闲端口')

def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else free_port()
    handler = functools.partial(Handler, directory=ROOT)
    httpd = Server(('127.0.0.1', port), handler)
    url = f'http://127.0.0.1:{port}/index.html'
    print(f'\n  求职助手 Demo 已启动：{url}\n  关掉这个终端窗口（或按 Ctrl+C）就停止。\n')
    threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print('\n已停止。')

if __name__ == '__main__':
    main()
