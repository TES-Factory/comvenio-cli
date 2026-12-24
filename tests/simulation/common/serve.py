"""One service of a code copy, unchanged, on 127.0.0.1. An audit hook refuses every host but this machine and writes each
host once. Arguments: code folder, port, file for the hosts."""
import os
import sys

code, port, hosts = sys.argv[1], int(sys.argv[2]), open(sys.argv[3], "a", encoding="utf-8")
LOCAL, seen = {"127.0.0.1", "localhost", "::1", "0.0.0.0", "", None}, set()


def watch(event, args):
    if event == "socket.getaddrinfo":
        host, target = args[0].decode() if isinstance(args[0], bytes) else args[0], args[1]
    elif event == "socket.connect" and isinstance(args[1], tuple):
        host, target = args[1][0], args[1][1]
    else:
        return
    if (event, host, target) not in seen:
        seen.add((event, host, target))
        hosts.write(f"{event} {host}:{target} {'local' if host in LOCAL else 'REFUSED'}\n")
        hosts.flush()
    if host not in LOCAL:
        raise OSError(f"simulation: {host} refused")


sys.addaudithook(watch)
os.chdir(code)
sys.path[0] = code

import uvicorn  # noqa: E402

# Kept connections outlive the pauses of the driver, else its next call is reset.
uvicorn.run("app.main:app", host="127.0.0.1", port=port, timeout_keep_alive=600)
