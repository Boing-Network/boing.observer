#!/bin/sh
# Linux operator tool. Run on the Docker host, never in a public-facing app.
set -eu
umask 077
: "${OBSERVER_ANCHOR:?set the stable container name}"
: "${OBSERVER_STATE:?set a private persistent state directory}"
anchor=$OBSERVER_ANCHOR
state=$OBSERVER_STATE
here=$(CDPATH='' cd "$(dirname "$0")" && pwd)
fail() { echo "$*" >&2; exit 1; }
valid() { case "$1" in ''|[-.]*|*[!a-zA-Z0-9_.-]*) fail 'Invalid release name';; esac; }
valid "$anchor"
test -d "$state" || fail 'Missing state directory'
exec 9>"$state/lock"
flock -n 9 || fail 'Another release is running'
inspect() { docker inspect --type container -f "$1" "$2"; }
test "$(inspect '{{.HostConfig.NetworkMode}}' "$anchor")" = none || fail 'Anchor must have an isolated network'
pid=$(inspect '{{.State.Pid}}' "$anchor")
test "$pid" -gt 1 || fail 'Anchor offline'
# Pin the namespace for this transaction, including rollback. Refuse the host.
exec 8<"/proc/$pid/ns/net"
ns="/proc/$$/fd/8"
test "$(readlink "$ns")" != "$(readlink /proc/self/ns/net)" || fail 'Refusing the host namespace'
test "$(nsenter --net="$ns" ip -o link show | awk -F': ' '{print $2}')" = lo || fail 'Expected loopback only'
nat() { nsenter --net="$ns" iptables -w 3 -t nat "$@"; }
rule() (
  port=$1
  shift
  nat "$@" -o lo -p tcp -d 127.0.0.1 --dport 3000 -m comment --comment observer-cutover -j REDIRECT --to-ports "$port"
)
current() {
  rules=$(nat -S OUTPUT) || return 1
  if test "$rules" = '-P OUTPUT ACCEPT'; then echo 3000; return; fi
  test "$(echo "$rules" | wc -l)" = 2 || fail 'Unexpected routing rules'
  for p in 3101 3102; do
    if rule "$p" -C OUTPUT 2>/dev/null; then echo "$p"; return; fi
  done
  fail 'Unmanaged routing rule'
}
switch_to() {
  before=$(current) || return 1
  test "$before" = "$1" && return 0
  if test "$1" = 3000; then rule "$before" -D OUTPUT
  elif test "$before" = 3000; then rule "$1" -I OUTPUT 1
  else rule "$1" -R OUTPUT 1
  fi
}
prev=$(current)
case "${1:-}" in
  status) echo "New connections: $prev"; exit 0 ;;
  activate) target=${2:?specify a running release} ;;
  restore) test -s "$state/active" || exit 0; target=$(cat "$state/active") ;;
  *) fail 'Usage: observer-rollout.sh status | activate NAME | restore' ;;
esac
valid "$target"
id=$(inspect '{{.Id}}' "$target")
candidate=$(inspect '{{.State.Pid}}' "$id")
test "$candidate" -gt 1 || fail 'Release offline'
test "$(readlink "/proc/$candidate/ns/net")" = "$(readlink "$ns")" || fail 'Release in wrong namespace'
if test "$target" = "$anchor"; then
  port=3000
else
  port=$(inspect '{{index .Config.Labels "observer.port"}}' "$id")
  case "$port" in 3101|3102) ;; *) fail 'Invalid release port';; esac
  test "$(inspect '{{.State.Health.Status}}' "$id")" = healthy || fail 'Release unhealthy'
fi
probe() { docker exec -i "$id" node --input-type=module - "$1" < "$here/observer-ready.mjs"; }
# The original listener also accepts 127.0.0.2, outside the redirect.
if test "$port" = 3000; then probe anchor; else probe "$port"; fi
test "$(current)" = "$prev" || fail 'Release changed during preflight'
rollback() {
  trap - EXIT HUP INT TERM
  echo "Promotion failed, restoring $prev" >&2
  switch_to "$prev" || fail 'Rollback failed'
  exit 1
}
trap rollback EXIT HUP INT TERM
switch_to "$port"
test "$(current)" = "$port"
probe 3000
printf '%s\n' "$target" > "$state/active.new"
mv "$state/active.new" "$state/active"
trap - EXIT HUP INT TERM
echo "Active: $target ($port). Previous port $prev retained for draining."
