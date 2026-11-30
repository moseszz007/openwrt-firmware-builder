#!/usr/bin/env bash
# Сборка прошивки OpenWrt через ImageBuilder.
#
# Параметры (env):
#   VERSION TARGET SUBTARGET PROFILE PACKAGES APPS ROOTFS_SIZE EXTRAS
#
# APPS   — через запятую: koka, detector, zerotier, dnsproxy, forkop, awg
# EXTRAS — через запятую: ipv6off, fixapk
#
# Свои приложения скачиваются из GitHub Releases (всегда latest, кроме
# AmneziaWG — там тег под версию OpenWrt) и кладутся в образ как локальные
# пакеты. Ставятся при первом запуске через /etc/uci-defaults/99-koka-apps.

set -euo pipefail

VERSION="${VERSION:?VERSION is required}"
TARGET="${TARGET:?TARGET is required}"
SUBTARGET="${SUBTARGET:?SUBTARGET is required}"
PROFILE="${PROFILE:?PROFILE is required}"
PACKAGES="${PACKAGES:-}"
APPS="${APPS:-}"
EXTRAS="${EXTRAS:-}"
ROOTFS_SIZE="${ROOTFS_SIZE:-1024}"

GH_ORG="${GH_ORG:-moseszz007}"
OUT="${OUT:-out}"
WORK="${WORK:-$PWD/.work}"

# Абсолютные пути: ниже скрипт переходит в каталог ImageBuilder.
case "$OUT" in /*) ;; *) OUT="$PWD/$OUT" ;; esac
case "$WORK" in /*) ;; *) WORK="$PWD/$WORK" ;; esac

DL="https://downloads.openwrt.org"
IB_BASE="$DL/releases/$VERSION/targets/$TARGET/$SUBTARGET"

if [[ "$VERSION" == 24.10* ]]; then
	PKG_EXT="ipk"
else
	PKG_EXT="apk"
fi

APPS_CSV=",${APPS// /},"
EXTRAS_CSV=",${EXTRAS// /},"
has_app() { [[ "$APPS_CSV" == *",$1,"* ]]; }
has_extra() { [[ "$EXTRAS_CSV" == *",$1,"* ]]; }

mkdir -p "$WORK" "$OUT"
rm -rf "$WORK"/* "$OUT"/*
: > "$WORK/app-versions.txt"

echo "== OpenWrt $VERSION · $TARGET/$SUBTARGET · $PROFILE"

# --- профиль и архитектура -------------------------------------------------
curl -fsSL --retry 3 "$IB_BASE/profiles.json" -o "$WORK/profiles.json"
ARCH="$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['arch_packages'])" "$WORK/profiles.json")"
python3 - "$WORK/profiles.json" "$PROFILE" <<'PY'
import json, sys
data = json.load(open(sys.argv[1]))
prof = sys.argv[2]
if prof not in data.get('profiles', {}):
    sys.exit(f"Профиль {prof} не найден для этой платформы")
print("   устройство:", prof)
PY
echo "   архитектура: $ARCH"

# --- ImageBuilder ----------------------------------------------------------
IB_ARCHIVE="$WORK/imagebuilder.tar.zst"
IB_URL="$IB_BASE/openwrt-imagebuilder-${VERSION}-${TARGET}-${SUBTARGET}.Linux-x86_64.tar.zst"
if ! curl -fL --retry 3 --retry-delay 2 "$IB_URL" -o "$IB_ARCHIVE"; then
	IB_ARCHIVE="$WORK/imagebuilder.tar.xz"
	IB_URL="$IB_BASE/openwrt-imagebuilder-${VERSION}-${TARGET}-${SUBTARGET}.Linux-x86_64.tar.xz"
	curl -fL --retry 3 --retry-delay 2 "$IB_URL" -o "$IB_ARCHIVE"
fi

mkdir -p "$WORK/ib"
case "$IB_ARCHIVE" in
	*.zst) tar --zstd -xf "$IB_ARCHIVE" -C "$WORK/ib" --strip-components=1 ;;
	*)     tar -xf "$IB_ARCHIVE" -C "$WORK/ib" --strip-components=1 ;;
esac
IB="$WORK/ib"
echo "== ImageBuilder распакован"

# --- свои приложения -------------------------------------------------------
FILES="$IB/files"
PKGSTORE="$FILES/root/koka-pkgs"
mkdir -p "$PKGSTORE" "$FILES/etc/uci-defaults"

# download_app <key> <owner/repo> <префиксы через пробел> [тег] [фильтр в имени]
download_app() {
	local key="$1" repo="$2" prefixes="$3" tag="${4:-}" match="${5:-}"
	local json="$WORK/app-$key.json" api files

	if [[ -n "$tag" ]]; then
		api="https://api.github.com/repos/$repo/releases/tags/$tag"
	else
		api="https://api.github.com/repos/$repo/releases/latest"
	fi

	if ! curl -fsSL --retry 3 \
		-H "User-Agent: koka-firmware-builder" \
		-H "Accept: application/vnd.github+json" \
		"$api" -o "$json"; then
		echo "!! $key: релиз не найден ($api)" >&2
		return 1
	fi

	files="$(python3 - "$json" "$prefixes" "$PKG_EXT" "$match" <<'PY'
import json, sys
data = json.load(open(sys.argv[1]))
prefixes = sys.argv[2].split()
ext = sys.argv[3]
match = sys.argv[4]
seen = set()
for a in data.get('assets', []):
    n = a.get('name', '')
    if not n.endswith('.' + ext):
        continue
    if match and match not in n:
        continue
    if not any(n.startswith(p) for p in prefixes):
        continue
    if n in seen:
        continue
    seen.add(n)
    print(a['browser_download_url'])
PY
)"

	if [[ -z "$files" ]]; then
		echo "!! $key: нет .$PKG_EXT для $ARCH/$TARGET/$SUBTARGET" >&2
		return 1
	fi

	local tag_name
	tag_name="$(python3 -c "import json,sys;print(json.load(open(sys.argv[1])).get('tag_name','?'))" "$json")"
	echo "$key=$tag_name" >> "$WORK/app-versions.txt"

	while IFS= read -r url; do
		[[ -z "$url" ]] && continue
		curl -fsSL --retry 3 "$url" -o "$PKGSTORE/$(basename "$url")"
		echo "   + $(basename "$url")"
	done <<< "$files"

	local keyurl
	keyurl="$(python3 - "$json" <<'PY'
import json, sys
for a in json.load(open(sys.argv[1])).get('assets', []):
    if a.get('name', '').endswith('.rsa.pub'):
        print(a['browser_download_url'])
        break
PY
)"
	[[ -n "$keyurl" ]] && curl -fsSL --retry 3 "$keyurl" -o "$PKGSTORE/$(basename "$keyurl")"

	return 0
}

if has_app koka; then
	download_app koka "$GH_ORG/luci-theme-koka" "luci-theme-koka" || true
fi
if has_app detector; then
	download_app detector "$GH_ORG/luci-app-internet-detector" "luci-app-internet-detector" || true
fi
if has_app zerotier; then
	download_app zerotier "$GH_ORG/luci-app-zerotier" "luci-app-zerotier" || true
	PACKAGES="$PACKAGES zerotier"
fi
if has_app dnsproxy; then
	download_app dnsproxy "$GH_ORG/luci-app-dnsproxy" "luci-app-dnsproxy" || true
	PACKAGES="$PACKAGES dnsproxy"
fi
if has_app forkop; then
	download_app forkop "ushan0v/forkop" "forkop luci-app-forkop luci-i18n-forkop-ru" || true
fi
if has_app awg; then
	# AmneziaWG собирается под конкретную версию OpenWrt и ядро.
	if download_app awg "Slava-Shchipunov/awg-openwrt" \
		"kmod-amneziawg amneziawg-tools luci-proto-amneziawg luci-i18n-amneziawg-ru" \
		"v$VERSION" "_${ARCH}_${TARGET}_${SUBTARGET}"; then
		PACKAGES="$PACKAGES kmod-udptunnel4 kmod-udptunnel6"
	else
		echo "== AmneziaWG: для $VERSION / $TARGET/$SUBTARGET пакетов нет — пропускаю"
		sed -i '/^awg=/d' "$WORK/app-versions.txt" 2>/dev/null || true
	fi
fi

# --- установка при первом запуске ------------------------------------------
THEME=0
has_app koka && THEME=1
IPV6_OFF=0
has_extra ipv6off && IPV6_OFF=1
FIX_APK=0
has_extra fixapk && FIX_APK=1

cat > "$FILES/etc/uci-defaults/99-koka-apps" <<EOS
#!/bin/sh
[ -d /root/koka-pkgs ] || exit 0

if command -v apk >/dev/null 2>&1; then
	mkdir -p /etc/apk/keys
	for k in /root/koka-pkgs/*.rsa.pub; do
		[ -f "\$k" ] && cp -f "\$k" /etc/apk/keys/
	done
	if ! apk add --allow-untrusted /root/koka-pkgs/*.apk >/dev/null 2>&1; then
		for f in /root/koka-pkgs/*.apk; do
			[ -f "\$f" ] && apk add --allow-untrusted "\$f" >/dev/null 2>&1 || true
		done
	fi
else
	if ! opkg install /root/koka-pkgs/*.ipk >/dev/null 2>&1; then
		for f in /root/koka-pkgs/*.ipk; do
			[ -f "\$f" ] && { opkg install "\$f" >/dev/null 2>&1 || opkg install --force-depends "\$f" >/dev/null 2>&1 || true; }
		done
	fi
fi

if [ "$THEME" = 1 ]; then
	uci -q set luci.main.mediaurlbase='/luci-static/koka'
	uci -q set luci.main.lang='ru'
	uci -q commit luci
fi

if [ "$IPV6_OFF" = 1 ]; then
	uci set network.lan.ipv6='0'
	uci set network.wan.ipv6='0'
	uci set network.lan.delegate='0'
	uci -q delete dhcp.lan.dhcpv6
	uci -q delete dhcp.lan.ra
	uci -q delete dhcp.lan.ra_slaac
	uci -q delete network.globals.ula_prefix
	uci set dhcp.@dnsmasq[0].filter_aaaa='1'
	uci commit network
	uci commit dhcp
	[ -x /etc/init.d/odhcpd ] && { /etc/init.d/odhcpd disable; /etc/init.d/odhcpd stop; }
fi

if [ "$FIX_APK" = 1 ] && [ -f /usr/libexec/package-manager-call ]; then
	sed -i 's/action="add"/action="add --allow-untrusted"/g' /usr/libexec/package-manager-call
fi

rm -rf /root/koka-pkgs
exit 0
EOS
chmod 755 "$FILES/etc/uci-defaults/99-koka-apps"

# --- сборка ----------------------------------------------------------------
PKGS="$(printf '%s\n' $PACKAGES | awk 'NF' | sort -u | tr '\n' ' ')"
echo "== Пакеты: $PKGS"
echo "== Приложения: ${APPS:-нет}"
[[ -n "$EXTRAS" ]] && echo "== Дополнительно: $EXTRAS"

cd "$IB"
make image \
	PROFILE="$PROFILE" \
	PACKAGES="$PKGS" \
	FILES="files" \
	ROOTFS_PARTSIZE="$ROOTFS_SIZE" \
	-j"$(nproc)"

# --- результат -------------------------------------------------------------
ROOTFS_SQ="$(find "$IB/build_dir" -name 'root.squashfs' -print -quit 2>/dev/null || true)"
if [ -n "$ROOTFS_SQ" ] && command -v unsquashfs >/dev/null 2>&1; then
	if unsquashfs -l "$ROOTFS_SQ" 2>/dev/null | grep -q 'root/koka-pkgs'; then
		echo "== Пакеты приложений внутри образа: да"
	else
		echo "!! Пакеты приложений не попали в образ (/root/koka-pkgs)" >&2
		exit 1
	fi
fi

TARGET_DIR="$IB/bin/targets/$TARGET/$SUBTARGET"
find "$TARGET_DIR" -maxdepth 1 -type f \
	\( -name '*sysupgrade*' -o -name '*factory*' -o -name '*.manifest' -o -name 'sha256sums' \) \
	-exec cp -f {} "$OUT/" \;

{
	echo "OpenWrt $VERSION"
	echo "target: $TARGET/$SUBTARGET"
	echo "profile: $PROFILE"
	echo "rootfs: $ROOTFS_SIZE MB"
	echo "packages: $PKGS"
	echo "apps: ${APPS:-none}"
	echo "extras: ${EXTRAS:-none}"
	echo
	echo "Версии приложений:"
	cat "$WORK/app-versions.txt" 2>/dev/null || true
	echo
	echo "Файлы:"
	ls -1 "$OUT"
} > "$OUT/BUILD.txt"

echo "== Готово:"
ls -lh "$OUT"
