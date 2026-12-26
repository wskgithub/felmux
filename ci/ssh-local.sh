#!/usr/bin/env bash
# 仅本地 stdio，sshd -i 不监听端口。用一次性身份与固定主机公钥，不使用用户配置。
set -euo pipefail
root=$(mktemp -d /tmp/term-ssh.XXXXXXXX)
trap 'rm -rf -- "$root"' EXIT
umask 077
ssh-keygen -q -t ed25519 -N '' -f "$root/host"
ssh-keygen -q -t ed25519 -N '' -f "$root/client"
echo "term-fixture $(cat "$root/host.pub")" > "$root/known_hosts"
cat > "$root/echo" <<'EOF'
#!/bin/sh
echo LOCAL_AUTHENTICATED
while read -r line; do
  [ "$line" != exit ] || break
  printf 'RECEIVED_%s\n' "$line"
done
EOF
cat > "$root/server.conf" <<EOF
HostKey $root/host
AuthorizedKeysFile $root/client.pub
# Allow the randomly named, private fixture below the shared /tmp parent.
StrictModes no
PasswordAuthentication no
KbdInteractiveAuthentication no
AuthenticationMethods publickey
DisableForwarding yes
ForceCommand $root/echo
EOF
cat > "$root/client.conf" <<EOF
Host term-fixture
  BatchMode yes
  StrictHostKeyChecking yes
  IdentityAgent none
  IdentitiesOnly yes
  IdentityFile $root/client
  UserKnownHostsFile $root/known_hosts
  ProxyCommand /usr/sbin/sshd -i -f $root/server.conf -E $root/server.log
EOF
cat > "$root/ssh" <<'EOF'
#!/bin/bash
set -eu
[[ $* == '-o ServerAliveInterval=30 -o ServerAliveCountMax=3 -- term-fixture' ]]
exec /usr/bin/ssh -T -F "$TM_SSH_FIXTURE/client.conf" "$@"
EOF
chmod 700 "$root/echo" "$root/ssh"
export TM_SSH_FIXTURE="$root" PATH="$root:$PATH"
unset SSH_AUTH_SOCK
if ! node_modules/.bin/electron "${TM_ENTRY:-out/main/index.js}" --no-sandbox --e2e-workbench --e2e-quit; then
  tail -10 "$root/server.log" || true
  exit 1
fi
