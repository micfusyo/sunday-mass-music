#!/usr/bin/env python3
"""Double-fork daemonizer: 啟動 serve.py 並徹底脫離目前行程群組，讓它跨工具呼叫存活。

用法：
    python3 tools/daemonize.py [port] [logfile]

預設 port=8123、logfile=/tmp/serve.log；兩者皆可傳參覆寫。
"""
import os
import socket
import sys
import time

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8123
LOG = sys.argv[2] if len(sys.argv) > 2 else "/tmp/serve.log"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

pid = os.fork()
if pid > 0:
    # parent: 等子行程確認伺服器就緒後結束
    for _ in range(50):
        try:
            s = socket.create_connection(("127.0.0.1", PORT), timeout=0.3)
            s.close()
            print(f"OK server up on {PORT}")
            sys.exit(0)
        except OSError:
            time.sleep(0.2)
    print(f"TIMEOUT waiting for server on {PORT}", file=sys.stderr)
    sys.exit(1)

# child
os.setsid()
pid2 = os.fork()
if pid2 > 0:
    os._exit(0)

# grandchild: fully detached
os.chdir(ROOT)
# 把 fd 1/2 重導到 log 檔（dup2 在 exec 後仍有效；只改 sys.stdout/err 會在 exec 時丟失）
log = os.open(LOG, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
os.dup2(log, 1)
os.dup2(log, 2)
os.close(log)
os.execv("/usr/bin/env", ["/usr/bin/env", "python3", "serve.py", str(PORT)])
