#!/usr/bin/env bash
# Сборка прошивки OpenWrt через ImageBuilder.
#
# Параметры (env): VERSION TARGET SUBTARGET PROFILE PACKAGES APPS ROOTFS_SIZE
# APPS — список через запятую: koka, detector, zerotier, dnsproxy.
#
# Свои приложения скачиваются из GitHub Releases (ipk для 24.10, apk для 25.x)
# и кладутся в образ как локальные пакеты. Устанавливаются при первом запуске
# через /etc/uci-defaults/99-koka-apps — так сборка не зависит от подписи фида.

set -euo pipefail

VERSION="${VERSION:?VERSION is required}"
TARGET="${TARGET:?TARGET is required}"
SUBTARGET="${SUBTARGET:?SUBTARGET is required}"
PROFILE="${PROFILE:?PROFILE is required}"
PACKAGES="${PACKAGES:-}"
APPS="${APPS:-}"
ROOTFS_SIZE="${ROOTFS_SIZE:-1024}"

GH_ORG="${GH_ORG:-moseszz007}"
OUT="${OUT:-out}"
WORK="${WORK:-$PWD/.work}"

# Делаем пути абсолютными: ниже скрипт переходит в каталог ImageBuilder.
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
has_app() { [[ "$APPS_CSV" == *",$1,"* ]]; }

mkdir -p "$WORK" "$OUT"
rm -rf "$WORK"/* "$OUT"/*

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

# --- фид с dnsproxy для 24.10 ---------------------------------------------
PKGS="$PACKAGES"
if has_app dnsproxy && [[ "$VERSION" == 24.10* ]]; then
	echo "src/gz owfeed_packages https://repo.owfeed.org/releases/24.10/$ARCH" >> "$IB/repositories.conf"
	PKGS="$PKGS dnsproxy"
	echo "== Добавлен фид owfeed для dnsproxy"
fi

# --- свои приложения -------------------------------------------------------
FILES="$IB/files"
PKGSTORE="$FILES/root/koka-pkgs"
mkdir -p "$PKGSTORE" "$FILES/etc/uci-defaults"

download_app() {
	local key="$1" repo="$2" prefix="$3" json asset name keyurl
	json="$WORK/app-$key.json"

	curl -fsSL --retry 3 \
		-H "User-Agent: koka-firmware-builder" \
		-H "Accept: application/vnd.github+json" \
		"https://api.github.com/repos/$GH_ORG/$repo/releases/latest" -o "$json"

	asset="$(python3 - "$json" "$prefix" "$PKG_EXT" <<'PY'
import json, sys
data = json.load(open(sys.argv[1]))
prefix, ext = sys.argv[2], sys.argv[3]
for a in data.get('assets', []):
    n = a.get('name', '')
    if n.startswith(prefix) and n.endswith('.' + ext):
        print(a['browser_download_url'])
        break
PY
)"

	if [[ -z "$asset" ]]; then
		echo "!! Для $key нет .$PKG_EXT в последнем релизе $repo" >&2
		return 1
	fi

	name="$(basename "$asset")"
	curl -fsSL --retry 3 "$asset" -o "$PKGSTORE/$name"
	echo "   + $name"

	keyurl="$(python3 - "$json" <<'PY'
import json, sys
for a in json.load(open(sys.argv[1])).get('assets', []):
    if a.get('name', '').endswith('.rsa.pub'):
        print(a['browser_download_url'])
        break
PY
)"
	if [[ -n "$keyurl" ]]; then
		curl -fsSL --retry 3 "$keyurl" -o "$PKGSTORE/$(basename "$keyurl")"
	fi
}

if has_app koka; then download_app koka luci-theme-koka luci-theme-koka || true; fi
if has_app detector; then download_app detector luci-app-internet-detector luci-app-internet-detector || true; fi
if has_app zerotier; then
	download_app zerotier luci-app-zerotier luci-app-zerotier || true
	PKGS="$PKGS zerotier"
fi
if has_app dnsproxy; then
	if [[ "$VERSION" == 24.10* ]]; then
		download_app dnsproxy luci-app-dnsproxy luci-app-dnsproxy || true
	else
		echo "== dnsproxy пропущен: для $VERSION нет пакета dnsproxy в фиде"
	fi
fi

# --- установка при первом запуске ------------------------------------------
THEME=0
has_app koka && THEME=1

cat > "$FILES/etc/uci-defaults/99-koka-apps" <<EOS
#!/bin/sh
[ -d /root/koka-pkgs ] || exit 0

if command -v apk >/dev/null 2>&1; then
	mkdir -p /etc/apk/keys
	for k in /root/koka-pkgs/*.rsa.pub; do
		[ -f "\$k" ] && cp -f "\$k" /etc/apk/keys/
	done
	for f in /root/koka-pkgs/*.apk; do
		[ -f "\$f" ] || continue
		apk add --allow-untrusted "\$f" >/dev/null 2>&1 || true
	done
else
	for f in /root/koka-pkgs/*.ipk; do
		[ -f "\$f" ] || continue
		opkg install "\$f" >/dev/null 2>&1 || opkg install --force-depends "\$f" >/dev/null 2>&1 || true
	done
fi

if [ "$THEME" = 1 ]; then
	uci -q set luci.main.mediaurlbase='/luci-static/koka'
	uci -q set luci.main.lang='ru'
	uci -q commit luci
fi

rm -rf /root/koka-pkgs
exit 0
EOS
chmod 755 "$FILES/etc/uci-defaults/99-koka-apps"

# --- сборка ----------------------------------------------------------------
PKGS="$(printf '%s\n' $PKGS | awk 'NF' | sort -u | tr '\n' ' ')"
echo "== Пакеты: $PKGS"
echo "== Приложения: ${APPS:-нет}"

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
	echo
	echo "Файлы:"
	ls -1 "$OUT"
} > "$OUT/BUILD.txt"

echo "== Готово:"
ls -lh "$OUT"
