#!/usr/bin/env bash
# End-to-end reproduction: the real T3 server stops answering HTTP when directory listings stall.
#
# Linux with FUSE (fuse3, libfuse2, python3 + fusepy, /dev/fuse). No root needed.
#
#   apps/server/scripts/stalled-mount/repro.sh
#
# What it does, with the real server (`node src/bin.ts serve`) and no mocks:
#   1. mounts a filesystem whose directories can be stat'ed but, once switched, never opened
#      (what a pending macOS privacy prompt, a hung NFS export or a dead FUSE mount do to opendir);
#   2. adds six projects rooted on that mount, then switches the stall on;
#   3. reads the projects (`thread list`); the server re-scans each project's folders, the scan lists
#      the project root and that listing never returns, so six listings pin its four libuv threads;
#   4. asks the server for a static file (`/`: stat, open, read: every one needs a libuv thread),
#      for a project list, and for a SIGTERM shutdown.
#
# Exit status: 0 when the server stayed healthy and shut down, 1 when it wedged (the bug), 2 on a
# setup problem. The last line is a one-line RESULT summary.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
server_dir="$(cd "$here/../.." && pwd)"

work="$(mktemp -d "${TMPDIR:-/tmp}/t3-stalled-XXXXXX")"
port="${T3_REPRO_PORT:-$((20000 + RANDOM % 20000))}"
mount_dir="$work/stalled"
home_dir="$work/home"
mkdir -p "$mount_dir" "$home_dir"
server_pid=""
fuse_pid=""
# The server serves apps/web/dist/index.html for `/` when it exists.
web_dist="$server_dir/../web/dist"
made_index=""
if [ ! -e "$web_dist/index.html" ]; then
  mkdir -p "$web_dist" && echo '<!doctype html><title>t3 repro</title>' >"$web_dist/index.html" && made_index=1
fi

cleanup() {
  touch "$mount_dir.release" 2>/dev/null
  [ -n "$server_pid" ] && kill -9 "$server_pid" 2>/dev/null
  fusermount3 -uz "$mount_dir" 2>/dev/null || fusermount -uz "$mount_dir" 2>/dev/null
  [ -n "$fuse_pid" ] && kill "$fuse_pid" 2>/dev/null
  [ -n "$made_index" ] && rm -f "$web_dist/index.html" && rmdir "$web_dist" 2>/dev/null
  rm -rf "$work"
}
trap cleanup EXIT

fail_setup() { echo "setup: $*" >&2; echo "RESULT setup-error"; exit 2; }
t3() { (cd "$server_dir" && timeout -s KILL "$1" node src/bin.ts "${@:2}" --base-dir "$home_dir" 2>&1); }

command -v python3 >/dev/null || fail_setup "python3 missing"
{ python3 -c "import fuse" || python3 -c "import fusepy"; } 2>/dev/null || fail_setup "python3 fusepy missing"
[ -e /dev/fuse ] || fail_setup "/dev/fuse missing"

python3 "$here/stalled_fs.py" "$mount_dir" >"$work/fuse.log" 2>&1 &
fuse_pid=$!
for _ in $(seq 1 50); do mountpoint -q "$mount_dir" && break; sleep 0.1; done
mountpoint -q "$mount_dir" || fail_setup "FUSE mount did not come up: $(cat "$work/fuse.log")"

probe() { # probe <label> <path>: prints "<label> <http-code|TIMEOUT> <seconds>"
  local out
  out="$(curl -s -o /dev/null -m 4 -w '%{http_code} %{time_total}' "http://127.0.0.1:$port$2" 2>/dev/null)"
  [ $? -eq 0 ] && echo "$1 $out" || echo "$1 TIMEOUT 4.0"
}

(cd "$server_dir" && exec node src/bin.ts serve --port "$port" --base-dir "$home_dir" --no-browser \
  >"$work/server.log" 2>&1) &
server_pid=$!   # `exec` makes this node itself
up=0
for _ in $(seq 1 120); do
  [ "$(curl -s -o /dev/null -m 2 -w '%{http_code}' "http://127.0.0.1:$port/" 2>/dev/null)" = 200 ] && { up=1; break; }
  kill -0 "$server_pid" 2>/dev/null || break
  sleep 0.5
done
[ "$up" = 1 ] || { tail -20 "$work/server.log" >&2; fail_setup "server did not come up"; }
echo "server up: pid=$server_pid port=$port"
probe "before: environment" /.well-known/t3/environment
probe "before: static /   " /

# Six projects whose roots are directories on the mount, added while it still lists normally.
ids=()
for i in 1 2 3 4 5 6; do
  ids+=("$(t3 30 project add "$mount_dir/d$i" | sed -n 's/^Added project \([^ ]*\) .*/\1/p')")
done
[ -n "${ids[5]:-}" ] || fail_setup "could not add the projects"
echo "added ${#ids[@]} projects rooted on the mount"

# Stall on. A detached `ls` shows it from outside: it never returns.
touch "$mount_dir.stall"
ls "$mount_dir/d1" >/dev/null 2>&1 &
ls_pid=$!
sleep 1
kill -0 "$ls_pid" 2>/dev/null || fail_setup "listing the stalled mount returned"
echo "mount: stat answers, ls blocks (as intended)"

# The server re-reads a project's folders when a client reads the project, at most every 30 s
# (ProjectService.hydrate -> syncFolders -> WorkspaceFolders.scan). The scan's first step lists the
# project root, and that listing never returns: six projects pin the server's four libuv threads.
echo "waiting for the folder re-scans to come due (31 s)..."
sleep 31
for id in "${ids[@]}"; do
  (t3 25 thread list --project "$id" >/dev/null) &
done
sleep 3

wedged=0
for second in 1 2 3 4 5 6 7 8 9 10 11 12; do
  sleep 1
  environment="$(probe "t+${second}s environment" /.well-known/t3/environment)"
  static="$(probe "t+${second}s static /   " /)"
  echo "$environment | $static"
  case "$static" in *TIMEOUT*) wedged=1 ;; esac
done

echo "listings blocked in the stalled mount:"; grep -c opendir "$work/fuse.log" | sed 's/^/  /'
echo "server threads (comm state wchan), libuv workers only:"
for t in /proc/"$server_pid"/task/*; do
  [ "$(cat "$t/comm" 2>/dev/null)" = libuv-worker ] || continue
  echo "  libuv-worker $(awk '{print $3}' "$t/stat") $(cat "$t/wchan")"
done | sort | uniq -c

control_start=$SECONDS
mkdir -p "$work/clean"; t3 20 project add "$work/clean" >"$work/control.log"; control_exit=$?
echo "control (project add of an ordinary directory) exit=$control_exit after $((SECONDS - control_start))s"
[ "$control_exit" = 0 ] || wedged=1

shutdown="exited"
kill -TERM "$server_pid" 2>/dev/null
for _ in $(seq 1 30); do kill -0 "$server_pid" 2>/dev/null || break; sleep 0.5; done
if kill -0 "$server_pid" 2>/dev/null; then shutdown="HUNG(15s after SIGTERM)"; wedged=1; fi
echo "shutdown: $shutdown"
last="$(echo "$static" | awk '{print $(NF-1)}')"
if [ "$wedged" = 1 ]; then echo "RESULT wedged static=$last control-exit=$control_exit shutdown=$shutdown"; exit 1; fi
echo "RESULT healthy static=$last control-exit=$control_exit shutdown=$shutdown"
exit 0
