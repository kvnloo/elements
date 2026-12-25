#!/usr/bin/env python3
"""A FUSE filesystem whose directories can be stat'ed but never opened.

It reproduces, with real kernel behaviour, what a pending macOS privacy (TCC) approval, a hung NFS
export or a dead network mount does to `opendir()`: the syscall enters the kernel and does not
return. `stat()` of every path answers at once, so only code that lists a directory gets stuck.

    stalled_fs.py MOUNTPOINT [--stall-stat]

Every directory directly below the mount point (`d1` ... `d16`) stalls on OPENDIR until the file `<MOUNTPOINT>.release` exists or the filesystem is unmounted. With
`--stall-stat` GETATTR of anything inside those directories stalls as well (a hard NFS mount behaves this way).
"""

import errno
import os
import stat
import sys
import threading
import time

try:
    from fuse import FUSE, FuseOSError, Operations
except ImportError:  # Debian's python3-fusepy installs the module as `fusepy`
    from fusepy import FUSE, FuseOSError, Operations

TOP = [f"d{i}" for i in range(1, 17)]


class StalledFs(Operations):
    def __init__(self, mountpoint, stall_stat):
        self.release = mountpoint.rstrip("/") + ".release"
        self.stall = mountpoint.rstrip("/") + ".stall"
        self.stall_stat = stall_stat
        self.blocked = 0
        self.lock = threading.Lock()
        self.started = time.time()

    def _wait(self, what, path):
        with self.lock:
            self.blocked += 1
            print(f"stalled_fs: {what} {path} blocked ({self.blocked} waiting)", flush=True)
        while not os.path.exists(self.release):
            time.sleep(0.1)
        raise FuseOSError(errno.EIO)

    def getattr(self, path, fh=None):
        if self.stall_stat and path.count("/") >= 2:
            self._wait("getattr", path)
        now = self.started
        if path == "/" or path.lstrip("/") in TOP:
            return {
                "st_mode": stat.S_IFDIR | 0o755,
                "st_nlink": 2,
                "st_ctime": now,
                "st_mtime": now,
                "st_atime": now,
            }
        raise FuseOSError(errno.ENOENT)

    def opendir(self, path):
        if path != "/" and os.path.exists(self.stall):
            self._wait("opendir", path)
        return 0

    def readdir(self, path, fh):
        if path == "/":
            return [".", ".."] + TOP
        return [".", ".."]


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) != 1:
        sys.exit(__doc__)
    mountpoint = args[0]
    FUSE(
        StalledFs(mountpoint, "--stall-stat" in sys.argv),
        mountpoint,
        foreground=True,
        nothreads=False,
        allow_other=False,
    )
