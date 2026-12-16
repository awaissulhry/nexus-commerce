#!/bin/bash
# Prepares a fresh Debian 13 (trixie) or Ubuntu 24.04 / 26.04 LTS server (x86_64 or arm64) for compose.yml. Run it ONCE as root, then
# `--check` whenever you like. Safe to run again: every step looks first and changes only what is not right yet.
# How to use it, and what it does not do: README.md § Set up the server (bootstrap.sh).
#
#   bash bootstrap.sh ADMIN      set the server up; ADMIN is the name of the non-root admin user it makes (e.g. ops)
#   bash bootstrap.sh --check    print a PASS / WARN / FAIL table of the result; exit 1 on any FAIL
#
# What it does, in this order:
#   apt update + full-upgrade; unattended-upgrades for SECURITY updates only, automatic reboot OFF (a reboot stops the
#   shop: a daily timer logs "reboot pending" to the journal instead, and --check warns) · time zone UTC, NTP on
#   (chrony when installed, else systemd-timesyncd) · the admin user: root's authorized_keys copied, sudo without a
#   password (the SSH key is the login) · sshd: keys only, no root login, no password, checked with `sshd -t` before a
#   reload (a reload keeps the sessions that are open) · ufw: deny in, allow out, SSH only · fail2ban for sshd · a 4 GB
#   swapfile, vm.swappiness=10 · Docker Engine + compose plugin from Docker's apt repository (key fingerprint checked),
#   log rotation and published ports on 127.0.0.1 by default (daemon.json), the admin in the group `docker` · restic
#   (release binary: signature + checksum) and cloudflared (Cloudflare's apt repository: key fingerprint checked),
#   installed only · /opt/commerce-server (admin, 750) and /opt/commerce-server/secrets (admin, 700) for the settings
#   and secrets files.
#
# It never writes, prints or reads a secret, never makes a tunnel, never initialises a backup repository: those need
# the Owner. Docker publishes ports past ufw (its own iptables rules), so ufw alone does not protect a published port:
# compose.yml publishes on 127.0.0.1 only, daemon.json makes 127.0.0.1 the default, and --check FAILS on any container
# port published on 0.0.0.0 / [::] and on any public TCP listener but SSH.
#
# In a container (a test run) the parts that need systemd or the kernel are skipped and said so: services, ufw enable,
# swap, sysctl, the Docker daemon.
set -Eeuo pipefail
umask 022
export LC_ALL=C

# Another app on a server of its own sets SERVER_DIR (the factory: SERVER_DIR=/opt/factory-server), also for --check.
readonly COMMERCE_DIR=${SERVER_DIR:-/opt/commerce-server}
readonly SECRETS_DIR=$COMMERCE_DIR/secrets
readonly LOG_FILE=/var/log/commerce-bootstrap.log
readonly SWAPFILE=/swapfile
readonly SWAP_BYTES=$((4 * 1024 * 1024 * 1024))
readonly SWAPPINESS=10

# Docker's apt key, the same for Debian and Ubuntu (https://docs.docker.com/engine/install/debian/, …/ubuntu/).
readonly DOCKER_KEY_FPR=9DC858229FC7DD38854AE2D88D81803C0EBFCD88
# Cloudflare's package key (https://pkg.cloudflare.com/index.html), "CloudFlare Software Packaging 2025".
readonly CLOUDFLARE_KEY_URL=https://pkg.cloudflare.com/cloudflare-public-v2.gpg
readonly CLOUDFLARE_KEY_FPR=CC94B39C77AE7342A68B89628A682D308D4E5E73
# restic release (https://github.com/restic/restic/releases), signed with Alexander Neumann's release key
# (https://restic.net/gpg-key-alex.asc). To move to a newer release: change the version and both checksums (from the
# release's SHA256SUMS, after its signature checks out).
readonly RESTIC_VERSION=0.20.0
readonly RESTIC_SHA256_AMD64=0ccd9fa7885074a24603b051e01bf9bd8b5e45d6a1791e9d9887e9e9372107f7
readonly RESTIC_SHA256_ARM64=1188daded239bccb5952a01d2ad33e77a0d3dc34f9d9fc1e7fdda618d44938ef
readonly RESTIC_KEY_URL=https://restic.net/gpg-key-alex.asc
readonly RESTIC_KEY_FPR=CF8F18F2844575973F79D4E191A6868BD3F7A907

export DEBIAN_FRONTEND=noninteractive
export NEEDRESTART_MODE=l # list only: needrestart must not restart Docker (and the shop) on a later run

log() { printf '%s bootstrap: %s\n' "$(date -u +%H:%M:%S)" "$*"; }
skip() { log "SKIPPED $* (container test run)"; }
die() {
	printf 'bootstrap: STOPPED: %s\n' "$*" >&2
	exit 1
}
have() { command -v "$1" >/dev/null 2>&1; }
in_container() {
	[[ -f /.dockerenv || -f /run/.containerenv ]] && return 0
	have systemd-detect-virt && systemd-detect-virt --container --quiet && return 0
	return 1
}
has_systemd() { [[ -d /run/systemd/system ]]; }
fetch() { curl -fsSL --proto '=https' --tlsv1.2 --retry 3 -o "$2" "$1"; }
apt_get() { apt-get -y -q -o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "$@"; }
pkg_installed() { [[ $(dpkg-query -W -f='${Status}' "$1" 2>/dev/null) == 'install ok installed' ]]; }
in_group() { id -nG "$1" 2>/dev/null | tr ' ' '\n' | grep -x -- "$2" >/dev/null; }

# put_file PATH MODE: writes stdin to PATH (owner root) only when the content differs. FILE_CHANGED=1 when it wrote.
FILE_CHANGED=0
put_file() {
	local path=$1 mode=$2 tmp
	tmp=$(mktemp)
	cat >"$tmp"
	if [[ -f $path ]] && cmp -s "$tmp" "$path"; then
		FILE_CHANGED=0
	else
		install -D -m "$mode" -o root -g root "$tmp" "$path"
		FILE_CHANGED=1
	fi
	rm -f "$tmp"
	chmod "$mode" "$path"
}

# primary_fprs FILE: the primary-key fingerprints in an OpenPGP key file, one per line (a throwaway GnuPG home).
primary_fprs() {
	local home
	home=$(mktemp -d)
	gpg --homedir "$home" --batch --show-keys --with-colons "$1" 2>/dev/null |
		awk -F: '$1=="pub"{p=1; next} p && $1=="fpr"{print $10; p=0}'
	rm -rf "$home"
}
# install_apt_key URL FPR DEST: downloads a repository key and installs it only when its ONE primary key is FPR.
install_apt_key() {
	local url=$1 fpr=$2 dest=$3 tmp got
	tmp=$(mktemp)
	fetch "$url" "$tmp"
	got=$(primary_fprs "$tmp" | sort -u | tr '\n' ' ')
	[[ $got == "$fpr " ]] || {
		rm -f "$tmp"
		die "the key from $url has the fingerprint(s) '$got', expected '$fpr'. Nothing installed from it."
	}
	install -D -m 644 -o root -g root "$tmp" "$dest"
	rm -f "$tmp"
	log "key $fpr checked and installed at $dest"
}

ssh_port() { sshd -T 2>/dev/null | awk '$1=="port"{print $2; exit}'; }
admin_from_dir() { [[ -d $COMMERCE_DIR ]] && stat -c %U "$COMMERCE_DIR"; }
admin_home() { getent passwd "$1" | cut -d: -f6; }

# ---------------------------------------------------------------------------------------------------------------------
preflight() {
	[[ $EUID -eq 0 ]] || die "run it as root (sudo bash bootstrap.sh $ADMIN)"
	[[ $ADMIN =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || die "'$ADMIN' is not a valid user name (lower case, digits, - and _)"
	case $ADMIN in root | daemon | bin | sys | sync | nobody | ubuntu | debian | docker | sshd | syslog) die "'$ADMIN' is a system name; pick another" ;; esac
	# shellcheck source=/dev/null
	. /etc/os-release
	DISTRO=${ID:-unknown}
	case $DISTRO:${VERSION_ID:-} in
	debian:13 | ubuntu:24.04 | ubuntu:26.04) ;;
	debian:* | ubuntu:*) log "WARNING: written for Debian 13 and Ubuntu 24.04 / 26.04 LTS, this is $DISTRO ${VERSION_ID:-unknown}; going on" ;;
	*) die "this is for Debian or Ubuntu (found '$DISTRO')" ;;
	esac
	DOCKER_URL=https://download.docker.com/linux/$DISTRO
	CODENAME=${VERSION_CODENAME:?no VERSION_CODENAME in /etc/os-release}
	ARCH=$(dpkg --print-architecture)
	case $ARCH in amd64 | arm64) ;; *) die "architecture $ARCH is not supported (amd64 or arm64)" ;; esac
	# Never lock anyone out: root must log in with a key today, because root login and passwords are switched off below.
	[[ -s /root/.ssh/authorized_keys ]] || die "/root/.ssh/authorized_keys is empty or missing: put your public key there first (the provider's panel or ssh-copy-id), log in with it, then run this again"
	if in_container; then log "container detected: systemd, kernel and firewall parts are skipped"; fi
	log "${PRETTY_NAME:-$DISTRO ${VERSION_ID:-?}} ($CODENAME, $ARCH), admin user '$ADMIN'"
}

packages() {
	log "apt update + full-upgrade"
	apt_get update
	apt_get full-upgrade
	apt_get install ca-certificates curl gnupg bzip2 tzdata sudo openssh-server ufw fail2ban python3-systemd \
		unattended-upgrades iproute2 procps
}

unattended() {
	local origins
	log "unattended-upgrades: security only, automatic reboot off"
	# The security pockets, as each distribution names them (apt-cache policy shows o=/a=/n=/l=).
	# ${distro_codename} and ${distro_id} are unattended-upgrades' own placeholders, not shell variables.
	# shellcheck disable=SC2016
	if [[ $DISTRO == debian ]]; then
		origins='Unattended-Upgrade::Origins-Pattern {
        "origin=Debian,codename=${distro_codename}-security,label=Debian-Security";
        "origin=Debian,codename=${distro_codename},label=Debian-Security";
};'
	else
		origins='Unattended-Upgrade::Allowed-Origins {
        "${distro_id}:${distro_codename}-security";
        "${distro_id}ESMApps:${distro_codename}-apps-security";
        "${distro_id}ESM:${distro_codename}-infra-security";
};'
	fi
	put_file /etc/apt/apt.conf.d/20auto-upgrades 644 <<-'EOF'
		// bootstrap.sh: refresh the lists and run unattended-upgrades once a day.
		APT::Periodic::Update-Package-Lists "1";
		APT::Periodic::Unattended-Upgrade "1";
		APT::Periodic::AutocleanInterval "7";
	EOF
	# Sorts after 50unattended-upgrades: #clear empties the lists it set, then only the security pockets come back.
	# Docker, cloudflared and restic are updated by hand (a Docker update restarts every container).
	put_file /etc/apt/apt.conf.d/52commerce-unattended-upgrades 644 <<-EOF
		// bootstrap.sh: SECURITY updates only, and never an automatic reboot (it would stop the shop).
		// A pending reboot is logged daily (commerce-reboot-pending.timer) and shown by \`bootstrap.sh --check\`.
		#clear Unattended-Upgrade::Allowed-Origins;
		#clear Unattended-Upgrade::Origins-Pattern;
		$origins
		Unattended-Upgrade::Automatic-Reboot "false";
		Unattended-Upgrade::Automatic-Reboot-WithUsers "false";
	EOF
	put_file /usr/local/sbin/commerce-reboot-pending 755 <<-'EOF'
		#!/bin/sh
		# bootstrap.sh: logs (journal, tag commerce-reboot-pending) when an update waits for a reboot. Reboot by hand,
		# at a quiet hour: the shop stops while the server restarts. --print: print the reason instead (empty = none).
		# Ubuntu marks a pending reboot in /run/reboot-required; Debian does not, so a newer kernel in /boot counts too.
		reason=''
		if [ -f /run/reboot-required ]; then
		        reason="$(tr '\n' ' ' </run/reboot-required.pkgs 2>/dev/null)(reboot-required)"
		fi
		newest=''
		for k in /boot/vmlinuz-*; do
		        [ -e "$k" ] || continue
		        v=${k#/boot/vmlinuz-}
		        newest=$(printf '%s\n%s\n' "$newest" "$v" | sort -V | tail -n 1)
		done
		running=$(uname -r)
		if [ -n "$newest" ] && [ "$newest" != "$running" ]; then
		        reason="${reason:+$reason; }kernel $newest installed, $running running"
		fi
		[ -n "$reason" ] || exit 0
		if [ "${1:-}" = --print ]; then
		        echo "$reason"
		else
		        logger -p user.warning -t commerce-reboot-pending "a reboot is pending: $reason; reboot by hand at a quiet hour"
		fi
	EOF
	put_file /etc/systemd/system/commerce-reboot-pending.service 644 <<-'EOF'
		# bootstrap.sh
		[Unit]
		Description=Log when an update waits for a reboot (no automatic reboot on this server)

		[Service]
		Type=oneshot
		ExecStart=/usr/local/sbin/commerce-reboot-pending
	EOF
	put_file /etc/systemd/system/commerce-reboot-pending.timer 644 <<-'EOF'
		# bootstrap.sh
		[Unit]
		Description=Daily check for a pending reboot

		[Timer]
		OnCalendar=*-*-* 08:00:00
		Persistent=true

		[Install]
		WantedBy=timers.target
	EOF
	if has_systemd; then
		systemctl daemon-reload
		systemctl enable --now unattended-upgrades.service commerce-reboot-pending.timer apt-daily.timer apt-daily-upgrade.timer
	else skip "enabling unattended-upgrades and the reboot-pending timer"; fi
}

timezone_ntp() {
	log "time zone UTC, NTP on"
	ln -sfn /usr/share/zoneinfo/UTC /etc/localtime
	echo UTC >/etc/timezone
	if ! has_systemd; then
		skip "timedatectl and the NTP service"
		return
	fi
	timedatectl set-timezone UTC
	if pkg_installed chrony; then
		systemctl enable --now chrony.service
	else
		pkg_installed systemd-timesyncd || apt_get install systemd-timesyncd
		timedatectl set-ntp true
	fi
}

admin_user() {
	local home keys line n
	if id -u "$ADMIN" >/dev/null 2>&1; then
		log "user $ADMIN exists"
	else
		useradd --create-home --shell /bin/bash --user-group "$ADMIN"
		log "user $ADMIN made"
	fi
	usermod -aG sudo "$ADMIN"
	# No password: '*' (not '!', which some sshd builds treat as a locked account and then refuse the key too).
	case $(getent shadow "$ADMIN" | cut -d: -f2) in '!' | '!!' | '') usermod -p '*' "$ADMIN" ;; esac
	# sudo without a password: the account has none, and root login goes off below, so this is the way to root.
	put_file /etc/sudoers.d/90-commerce-admin 440 <<<"$ADMIN ALL=(ALL:ALL) NOPASSWD:ALL"
	visudo -cf /etc/sudoers.d/90-commerce-admin >/dev/null || {
		rm -f /etc/sudoers.d/90-commerce-admin
		die "the sudoers file did not validate; removed it"
	}

	home=$(admin_home "$ADMIN")
	keys=$home/.ssh/authorized_keys
	install -d -m 700 -o "$ADMIN" -g "$ADMIN" "$home/.ssh"
	[[ -f $keys ]] || install -m 600 -o "$ADMIN" -g "$ADMIN" /dev/null "$keys"
	n=0
	while IFS= read -r line || [[ -n $line ]]; do
		[[ -z ${line// /} || $line == \#* ]] && continue
		# A provider's "please log in as ..." command= option would block the admin: keep the key, drop the options.
		if [[ $line == *command=* ]]; then
			line=$(awk '{for (i = 1; i <= NF; i++) if ($i ~ /^(ssh-(rsa|dss|ed25519)|ecdsa-sha2-nistp(256|384|521)|sk-(ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com)$/) {s = $i; for (j = i + 1; j <= NF; j++) s = s " " $j; print s; exit}}' <<<"$line")
			[[ -n $line ]] || continue
		fi
		if ! grep -qxF -- "$line" "$keys"; then
			printf '%s\n' "$line" >>"$keys"
			n=$((n + 1))
		fi
	done </root/.ssh/authorized_keys
	chown "$ADMIN:$ADMIN" "$keys"
	chmod 600 "$keys"
	ssh-keygen -l -f "$keys" >/dev/null 2>&1 || die "$keys holds no valid public key; ssh was NOT changed"
	log "$n key(s) added to $keys ($(grep -cvE '^\s*(#|$)' "$keys") in all)"
}

ssh_hardening() {
	local conf=/etc/ssh/sshd_config.d/00-commerce-hardening.conf backup='' port
	log "sshd: keys only, no root login, no passwords"
	grep -qE '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config\.d/\*\.conf' /etc/ssh/sshd_config ||
		die "/etc/ssh/sshd_config has no 'Include /etc/ssh/sshd_config.d/*.conf'; ssh was NOT changed"
	ssh-keygen -l -f "$(admin_home "$ADMIN")/.ssh/authorized_keys" >/dev/null 2>&1 ||
		die "the admin has no valid key yet; ssh was NOT changed"
	if [[ -f $conf ]]; then
		backup=$(mktemp)
		cp -p "$conf" "$backup"
	fi
	# 00-: sshd keeps the FIRST value it reads, and the Include sits at the top of sshd_config, so this file wins over
	# the main file and over a provider's 50-cloud-init.conf.
	put_file "$conf" 644 <<-'EOF'
		# bootstrap.sh: keys only, no root login, no passwords. sshd keeps the first value it reads: this file comes first.
		PermitRootLogin no
		PubkeyAuthentication yes
		AuthenticationMethods publickey
		PasswordAuthentication no
		KbdInteractiveAuthentication no
		PermitEmptyPasswords no
		X11Forwarding no
		MaxAuthTries 3
		LoginGraceTime 30
	EOF
	install -d -m 755 /run/sshd
	if ! sshd -t; then
		if [[ -n $backup ]]; then cp -p "$backup" "$conf"; else rm -f "$conf"; fi
		die "sshd -t refused the new settings; the old ones are back and sshd was not reloaded"
	fi
	[[ -n $backup ]] && rm -f "$backup"
	# The effective values, as sshd will use them for the admin and for root.
	[[ $(sshd -T -C "user=$ADMIN,host=example.com,addr=192.0.2.1" | awk '$1=="passwordauthentication"{print $2}') == no ]] ||
		die "PasswordAuthentication is still on (a Match block?): check 'sshd -T'"
	[[ $(sshd -T -C "user=root,host=example.com,addr=192.0.2.1" | awk '$1=="permitrootlogin"{print $2}') == no ]] ||
		die "PermitRootLogin is still on (a Match block?): check 'sshd -T'"
	port=$(ssh_port)
	if [[ $FILE_CHANGED == 1 ]]; then
		if has_systemd; then
			# A reload: sshd reads the new settings for NEW logins; the sessions that are open stay open.
			systemctl reload ssh.service 2>/dev/null || systemctl try-reload-or-restart ssh.service
			log "sshd reloaded (port $port)"
		else skip "the sshd reload"; fi
		SSH_CHANGED=1
	else
		log "sshd settings were already in place (port $port)"
	fi
}

firewall() {
	local port
	port=$(ssh_port)
	log "ufw: deny incoming, allow outgoing, SSH ($port/tcp) only"
	ufw default deny incoming >/dev/null
	ufw default allow outgoing >/dev/null
	ufw allow "$port/tcp" comment 'SSH' >/dev/null
	if in_container; then
		skip "ufw enable (no kernel firewall in a container)"
		return
	fi
	ufw --force enable >/dev/null
	ufw status verbose | sed 's/^/  /'
}

fail2ban_sshd() {
	log "fail2ban: the sshd jail"
	put_file /etc/fail2ban/jail.d/commerce-sshd.local 644 <<-'EOF'
		# bootstrap.sh: ban an address for an hour after 5 failed SSH logins in 10 minutes.
		[sshd]
		enabled = true
		backend = systemd
		maxretry = 5
		findtime = 10m
		bantime = 1h
	EOF
	if has_systemd; then
		fail2ban-client -t >/dev/null || die "fail2ban-client -t refused the configuration"
		systemctl enable fail2ban.service
		systemctl restart fail2ban.service
	else skip "the fail2ban config test and service (it reads the systemd journal)"; fi
}

swap() {
	log "swap: ${SWAPFILE} 4 GB, vm.swappiness=$SWAPPINESS (a safety net, not for normal use)"
	put_file /etc/sysctl.d/90-commerce-swap.conf 644 <<<"vm.swappiness = $SWAPPINESS"
	grep -qE "^${SWAPFILE}[[:space:]]" /etc/fstab || echo "$SWAPFILE none swap sw 0 0" >>/etc/fstab
	if in_container; then
		skip "making and switching on the swapfile and sysctl (the kernel is the host's)"
		return
	fi
	sysctl -q -p /etc/sysctl.d/90-commerce-swap.conf
	if grep -qx "$SWAPFILE" <<<"$(swapon --show=NAME --noheadings)"; then
		log "swapfile already on"
		return
	fi
	if [[ ! -f $SWAPFILE || $(stat -c %s "$SWAPFILE") -ne $SWAP_BYTES ]]; then
		rm -f "$SWAPFILE"
		fallocate -l "$SWAP_BYTES" "$SWAPFILE" 2>/dev/null || dd if=/dev/zero of="$SWAPFILE" bs=1M count=4096 status=none
		chmod 600 "$SWAPFILE"
		mkswap "$SWAPFILE" >/dev/null
	fi
	chmod 600 "$SWAPFILE"
	swapon "$SWAPFILE"
}

docker_engine() {
	local p changed=0
	log "Docker Engine + compose plugin from Docker's apt repository"
	curl -fsSI --proto '=https' "$DOCKER_URL/dists/$CODENAME/Release" >/dev/null ||
		die "Docker has no apt repository for '$CODENAME' yet; Docker was NOT installed (use the newest LTS Docker supports)"
	# Docker's guide: the distribution's own packages clash with docker-ce.
	for p in docker.io docker-doc docker-compose docker-compose-v2 podman-docker containerd runc; do
		if pkg_installed "$p"; then apt_get remove "$p"; fi
	done
	install_apt_key "$DOCKER_URL/gpg" "$DOCKER_KEY_FPR" /etc/apt/keyrings/docker.asc
	put_file /etc/apt/sources.list.d/docker.sources 644 <<-EOF
		# bootstrap.sh: Docker's own repository; the key's fingerprint was checked ($DOCKER_KEY_FPR).
		Types: deb
		URIs: $DOCKER_URL
		Suites: $CODENAME
		Components: stable
		Architectures: $ARCH
		Signed-By: /etc/apt/keyrings/docker.asc
	EOF
	apt_get update
	apt_get install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
	# Log rotation for every container (compose.yml sets its own too), and 127.0.0.1 as the default address of a
	# published port: a `-p 8080:80` typed by hand then stays on this machine instead of going past ufw.
	put_file /etc/docker/daemon.json 644 <<-'EOF'
		{
		  "log-driver": "json-file",
		  "log-opts": { "max-size": "10m", "max-file": "5" },
		  "ip": "127.0.0.1"
		}
	EOF
	changed=$FILE_CHANGED
	usermod -aG docker "$ADMIN"
	if ! has_systemd; then
		skip "starting the Docker daemon"
		return
	fi
	systemctl enable docker.service containerd.service
	if [[ $changed == 1 ]] && systemctl is-active --quiet docker.service; then
		# daemon.json changed: Docker must restart to read it, which restarts every container.
		log "daemon.json changed: restarting Docker (running containers restart too)"
		systemctl restart docker.service
	else
		systemctl start docker.service
	fi
	docker version --format 'Docker {{.Server.Version}}' && docker compose version
}

restic_install() {
	local sum file tmp got
	if have restic && grep -q "^restic $RESTIC_VERSION " <<<"$(restic version 2>/dev/null)"; then
		log "restic $RESTIC_VERSION already installed"
		return
	fi
	log "restic $RESTIC_VERSION: release binary, signature + checksum checked"
	case $ARCH in amd64) sum=$RESTIC_SHA256_AMD64 ;; arm64) sum=$RESTIC_SHA256_ARM64 ;; esac
	file=restic_${RESTIC_VERSION}_linux_${ARCH}.bz2
	tmp=$(mktemp -d)
	fetch "https://github.com/restic/restic/releases/download/v$RESTIC_VERSION/SHA256SUMS" "$tmp/SHA256SUMS"
	fetch "https://github.com/restic/restic/releases/download/v$RESTIC_VERSION/SHA256SUMS.asc" "$tmp/SHA256SUMS.asc"
	fetch "https://github.com/restic/restic/releases/download/v$RESTIC_VERSION/$file" "$tmp/$file"
	fetch "$RESTIC_KEY_URL" "$tmp/key.asc"
	install -d -m 700 "$tmp/gnupg"
	gpg --homedir "$tmp/gnupg" --batch --quiet --import "$tmp/key.asc" 2>/dev/null
	# VALIDSIG's last field is the PRIMARY key that made the signature: it must be the pinned release key.
	got=$(gpg --homedir "$tmp/gnupg" --batch --status-fd 1 --verify "$tmp/SHA256SUMS.asc" "$tmp/SHA256SUMS" 2>/dev/null |
		awk '$2=="VALIDSIG"{print $NF}')
	[[ $got == "$RESTIC_KEY_FPR" ]] || {
		rm -rf "$tmp"
		die "restic's SHA256SUMS is not signed by $RESTIC_KEY_FPR (got '${got:-no valid signature}'); restic NOT installed"
	}
	(cd "$tmp" && grep -E "^[0-9a-f]{64}  $file\$" SHA256SUMS | sha256sum -c --quiet -) ||
		die "$file does not match the signed SHA256SUMS; restic NOT installed"
	(cd "$tmp" && echo "$sum  $file" | sha256sum -c --quiet -) ||
		die "$file does not match the checksum pinned in bootstrap.sh; restic NOT installed"
	bunzip2 -c "$tmp/$file" >"$tmp/restic"
	install -m 755 -o root -g root "$tmp/restic" /usr/local/bin/restic
	rm -rf "$tmp"
	restic version
}

cloudflared_install() {
	log "cloudflared from Cloudflare's apt repository (installed only: no tunnel, no token)"
	install_apt_key "$CLOUDFLARE_KEY_URL" "$CLOUDFLARE_KEY_FPR" /etc/apt/keyrings/cloudflare-public-v2.gpg
	put_file /etc/apt/sources.list.d/cloudflared.sources 644 <<-EOF
		# bootstrap.sh: Cloudflare's own repository; the key's fingerprint was checked ($CLOUDFLARE_KEY_FPR).
		Types: deb
		URIs: https://pkg.cloudflare.com/cloudflared
		Suites: any
		Components: main
		Architectures: $ARCH
		Signed-By: /etc/apt/keyrings/cloudflare-public-v2.gpg
	EOF
	apt_get update
	apt_get install cloudflared
	cloudflared --version
}

commerce_dir() {
	log "$COMMERCE_DIR ($ADMIN, 750) and $SECRETS_DIR ($ADMIN, 700); no secret is written"
	install -d -m 750 -o "$ADMIN" -g "$ADMIN" "$COMMERCE_DIR"
	install -d -m 700 -o "$ADMIN" -g "$ADMIN" "$SECRETS_DIR"
	chown "$ADMIN:$ADMIN" "$COMMERCE_DIR" "$SECRETS_DIR"
	chmod 750 "$COMMERCE_DIR"
	chmod 700 "$SECRETS_DIR"
	# Files already there (a second run): mode 600, contents never opened.
	find "$SECRETS_DIR" -type f ! -perm 600 -exec chmod 600 {} +
}

# ---------------------------------------------------------------------------------------------------------------------
FAILS=0
WARNS=0
# row always returns 0, so `test && row PASS … || row FAIL …` below is a true if-then-else.
# shellcheck disable=SC2015
row() {
	printf '%-5s %-30s %s\n' "$1" "$2" "$3"
	case $1 in FAIL) FAILS=$((FAILS + 1)) ;; WARN) WARNS=$((WARNS + 1)) ;; esac
}
# shellcheck disable=SC2015 # see row
check() {
	local admin port out v k rules bad line addr lport tz ntp sync size mode owner swappiness
	[[ $EUID -eq 0 ]] || die "run --check as root (sudo): it reads sshd's and ufw's settings"
	set +e # every check decides its own row; one that cannot run is a FAIL row, not a stop
	admin=$(admin_from_dir || true)
	printf '%-5s %-30s %s\n' STATE CHECK DETAIL
	printf '%-5s %-30s %s\n' ----- ------------------------------ ------------------------------------------

	# --- SSH
	if have sshd && sshd -t 2>/dev/null; then
		port=$(ssh_port)
		v=$(sshd -T -C "user=root,host=example.com,addr=192.0.2.1" | awk '$1=="permitrootlogin"{print $2}')
		[[ $v == no ]] && row PASS "ssh: root login" "off" || row FAIL "ssh: root login" "PermitRootLogin $v"
		out=$(sshd -T -C "user=${admin:-nobody},host=example.com,addr=192.0.2.1")
		v=$(awk '$1=="passwordauthentication"{print $2}' <<<"$out")
		k=$(awk '$1=="kbdinteractiveauthentication"{print $2}' <<<"$out")
		[[ $v == no && $k == no ]] && row PASS "ssh: passwords" "off (password + keyboard-interactive)" ||
			row FAIL "ssh: passwords" "PasswordAuthentication $v, KbdInteractiveAuthentication $k"
		v=$(awk '$1=="pubkeyauthentication"{print $2}' <<<"$out")
		[[ $v == yes ]] && row PASS "ssh: keys" "on, port $port" || row FAIL "ssh: keys" "PubkeyAuthentication $v"
	else
		port=22
		row FAIL "ssh: sshd" "sshd missing or 'sshd -t' fails"
	fi

	# --- the admin user
	if [[ -z $admin || $admin == root ]]; then
		row FAIL "admin user" "$COMMERCE_DIR missing or owned by root: run bootstrap.sh ADMIN"
	else
		in_group "$admin" sudo && row PASS "admin: $admin sudo" "in group sudo" ||
			row FAIL "admin: $admin sudo" "not in group sudo"
		ssh-keygen -l -f "$(admin_home "$admin")/.ssh/authorized_keys" >/dev/null 2>&1 &&
			row PASS "admin: $admin keys" "$(grep -cvE '^\s*(#|$)' "$(admin_home "$admin")/.ssh/authorized_keys") key(s)" ||
			row FAIL "admin: $admin keys" "no valid authorized_keys: do not log out of root yet"
	fi

	# --- firewall
	if have ufw && out=$(ufw status verbose 2>/dev/null) && grep -q '^Status: active' <<<"$out"; then
		grep -q 'Default: deny (incoming), allow (outgoing)' <<<"$out" &&
			row PASS "ufw: defaults" "deny incoming, allow outgoing" ||
			row FAIL "ufw: defaults" "$(grep '^Default:' <<<"$out")"
		rules=$(awk '/^--/{r=1; next} r && NF' <<<"$out")
		bad=$(grep -E 'ALLOW|LIMIT' <<<"$rules" | grep -vE "^(OpenSSH|$port/tcp|$port)( \(v6\))?[[:space:]]" || true)
		[[ -z $bad ]] && row PASS "ufw: open inbound" "SSH only ($(grep -cE 'ALLOW|LIMIT' <<<"$rules") rule(s) incl. v6)" ||
			row FAIL "ufw: open inbound" "more than SSH: $(tr -s ' ' <<<"$bad" | tr '\n' ';')"
	else
		row FAIL "ufw" "not active"
	fi
	have fail2ban-client && fail2ban-client status sshd >/dev/null 2>&1 &&
		row PASS "fail2ban: sshd jail" "$(fail2ban-client status sshd | awk -F'\t' '/Currently banned/{gsub(/[^0-9]/,"",$2); print $2 " banned now"}')" ||
		row FAIL "fail2ban: sshd jail" "not running"

	# --- updates
	out=$(apt-config dump 2>/dev/null || true)
	v=$(grep -cE '^Unattended-Upgrade::(Allowed-Origins|Origins-Pattern):: ' <<<"$out" || true)
	bad=$(grep -E '^Unattended-Upgrade::(Allowed-Origins|Origins-Pattern):: ' <<<"$out" | grep -vi -- 'security' || true)
	if grep -q '^APT::Periodic::Unattended-Upgrade "1";' <<<"$out" && [[ $v -gt 0 && -z $bad ]] &&
		grep -q '^Unattended-Upgrade::Automatic-Reboot "false";' <<<"$out"; then
		row PASS "updates: unattended" "security only, automatic reboot off"
	else
		row FAIL "updates: unattended" "not security-only, off, or reboots by itself (apt-config dump | grep -i unattended)"
	fi
	if [[ ! -x /usr/local/sbin/commerce-reboot-pending ]]; then
		row FAIL "updates: reboot pending" "/usr/local/sbin/commerce-reboot-pending missing"
	elif v=$(/usr/local/sbin/commerce-reboot-pending --print) && [[ -n $v ]]; then
		row WARN "updates: reboot pending" "$v - reboot by hand at a quiet hour"
	else
		row PASS "updates: reboot pending" "none"
	fi

	# --- Docker
	if have docker && v=$(docker version --format '{{.Server.Version}}' 2>/dev/null); then
		row PASS "docker: engine" "$v"
		v=$(docker compose version --short 2>/dev/null) && row PASS "docker: compose plugin" "$v" ||
			row FAIL "docker: compose plugin" "missing"
		if [[ $(docker info --format '{{.LoggingDriver}}' 2>/dev/null) == json-file ]] &&
			grep -q '"max-size"' /etc/docker/daemon.json 2>/dev/null; then
			row PASS "docker: log rotation" "json-file, $(grep -o '"max-size": *"[^"]*"' /etc/docker/daemon.json | grep -o '[0-9][0-9]*[kmg]') x $(grep -o '"max-file": *"[^"]*"' /etc/docker/daemon.json | grep -o '[0-9][0-9]*')"
		else
			row FAIL "docker: log rotation" "no json-file max-size in /etc/docker/daemon.json"
		fi
		grep -qE '"ip": *"127\.0\.0\.1"' /etc/docker/daemon.json 2>/dev/null &&
			row PASS "docker: default bind" "127.0.0.1" || row WARN "docker: default bind" "not 127.0.0.1 in daemon.json"
		bad=$(docker ps --format '{{.Names}} {{.Ports}}' | grep -E '(^| |,)(0\.0\.0\.0|\[::\]|::):[0-9]+(-[0-9]+)?->' || true)
		[[ -z $bad ]] && row PASS "docker: no 0.0.0.0 ports" "$(docker ps -q | wc -l | tr -d ' ') container(s) running, none published publicly" ||
			row FAIL "docker: no 0.0.0.0 ports" "published past ufw: $(tr '\n' ';' <<<"$bad")"
		if [[ -n $admin ]]; then
			in_group "$admin" docker && row PASS "docker: group" "$admin in group docker" ||
				row FAIL "docker: group" "$admin not in group docker"
		fi
	else
		row FAIL "docker: engine" "docker missing or the daemon does not answer"
	fi
	# Every public TCP listener must be SSH (ufw would block the rest, but Docker goes past ufw).
	if have ss; then
		bad=''
		while read -r line; do
			addr=${line%:*}
			lport=${line##*:}
			addr=${addr%%%*}
			[[ $addr =~ ^127\. || $addr == '[::1]' || $lport == "$port" ]] && continue
			bad+="$line "
		done < <(ss -H -tln | awk '{print $4}')
		[[ -z $bad ]] && row PASS "ports: public listeners" "SSH ($port) only" ||
			row FAIL "ports: public listeners" "listening beyond SSH: $bad"
	fi

	# --- swap and time
	size=$(swapon --show=NAME,SIZE --noheadings --bytes 2>/dev/null | awk -v f="$SWAPFILE" '$1==f{print $2}')
	[[ -n $size && $size -ge $((SWAP_BYTES - 1048576)) ]] && row PASS "swap: $SWAPFILE" "on, $((size / 1024 / 1024)) MB" ||
		row FAIL "swap: $SWAPFILE" "not on, or under 4 GB"
	swappiness=$(cat /proc/sys/vm/swappiness 2>/dev/null || echo '?')
	[[ $swappiness == "$SWAPPINESS" ]] && row PASS "swap: swappiness" "$swappiness" || row FAIL "swap: swappiness" "$swappiness (want $SWAPPINESS)"
	if has_systemd; then
		tz=$(timedatectl show -p Timezone --value 2>/dev/null)
		ntp=$(timedatectl show -p NTP --value 2>/dev/null)
		sync=$(timedatectl show -p NTPSynchronized --value 2>/dev/null)
	else
		tz=$(readlink /etc/localtime | sed 's#.*/zoneinfo/##')
		ntp='?'
		sync='?'
	fi
	[[ $tz == UTC || $tz == Etc/UTC ]] && row PASS "time: zone" "$tz" || row FAIL "time: zone" "${tz:-unknown}"
	if [[ $ntp == yes && $sync == yes ]]; then row PASS "time: NTP" "on, synchronised"
	elif [[ $ntp == yes ]]; then row WARN "time: NTP" "on, not synchronised yet"
	else row FAIL "time: NTP" "off"; fi

	# --- tools the Owner sets up later
	if have restic; then
		v=$(restic version | awk '{print $2}')
		[[ $(printf '%s\n0.17.0\n' "$v" | sort -V | head -1) == 0.17.0 ]] && row PASS "restic" "$v (repository: Owner's step)" ||
			row FAIL "restic" "$v is older than 0.17"
	else
		row FAIL "restic" "missing"
	fi
	if have cloudflared; then
		v=$(cloudflared --version 2>/dev/null | awk '{print $3; exit}')
		row PASS "cloudflared" "${v:-?} installed"
		if has_systemd && systemctl is-active --quiet cloudflared.service; then
			row PASS "cloudflared: service" "running"
		else
			row WARN "cloudflared: service" "not set up yet (the tunnel token is the Owner's step)"
		fi
	else
		row FAIL "cloudflared" "missing"
	fi

	# --- the settings folder (modes only; no file is opened)
	if [[ -d $COMMERCE_DIR ]]; then
		read -r owner mode < <(stat -c '%U %a' "$COMMERCE_DIR")
		[[ $owner != root && $mode == 750 ]] && row PASS "folder: $COMMERCE_DIR" "$owner, $mode" ||
			row FAIL "folder: $COMMERCE_DIR" "$owner, $mode (want the admin, 750)"
		read -r owner mode < <(stat -c '%U %a' "$SECRETS_DIR" 2>/dev/null || echo 'missing -')
		[[ $owner == "$admin" && $mode == 700 ]] && row PASS "folder: secrets" "$owner, $mode" ||
			row FAIL "folder: secrets" "$owner, $mode (want $admin, 700)"
		bad=$(find "$SECRETS_DIR" -type f ! -perm 600 2>/dev/null | tr '\n' ' ')
		[[ -z $bad ]] && row PASS "folder: secrets files" "$(find "$SECRETS_DIR" -type f 2>/dev/null | wc -l | tr -d ' ') file(s), all 600" ||
			row FAIL "folder: secrets files" "not 600: $bad"
	else
		row FAIL "folder: $COMMERCE_DIR" "missing"
	fi

	printf '\n%d FAIL, %d WARN\n' "$FAILS" "$WARNS"
	[[ $FAILS -eq 0 ]]
}

usage() {
	sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
	exit 2
}

# ---------------------------------------------------------------------------------------------------------------------
main() {
	case ${1:-} in
	--check)
		check
		return
		;;
	'' | -h | --help) usage ;;
	-*) usage ;;
	esac
	ADMIN=$1
	SSH_CHANGED=0
	[[ $EUID -eq 0 ]] || die "run it as root"
	exec > >(tee -a "$LOG_FILE") 2>&1
	trap 'echo "bootstrap: FAILED at line $LINENO (exit $?); fix it and run again: every step is safe to repeat" >&2' ERR
	log "start ($(date -u +%FT%TZ)); log: $LOG_FILE"
	preflight
	packages
	unattended
	timezone_ntp
	admin_user
	ssh_hardening
	firewall
	fail2ban_sshd
	swap
	docker_engine
	restic_install
	cloudflared_install
	commerce_dir
	trap - ERR
	log "done; the check:"
	echo
	check || true
	cat <<-EOF

		NEXT, before you close this root session:
		  1. In a NEW terminal: ssh $ADMIN@server.example.com   then   sudo -v   (both must work)
		  2. Only then log out of root. Root can no longer log in over SSH$([[ $SSH_CHANGED == 1 ]] && echo ' (changed just now)').
		  3. A reboot pending above is fine to do now, while nothing runs yet: sudo reboot
		  4. Then: README.md § What you need first (settings + secrets in $COMMERCE_DIR, mode 600).
	EOF
}

main "$@"
