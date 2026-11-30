# Конструктор прошивок OpenWrt

Веб-интерфейс и GitHub Actions-сборка образов OpenWrt с вашими приложениями.
Больше не нужно после каждой переустановки ставить одни и те же пакеты вручную.

**Сайт конструктора:** https://moseszz007.github.io/openwrt-firmware-builder/

## Что уже включено

- **Тема Koka** — оформление LuCI из `luci-theme-koka`.
- **Internet Detector** — статус интернета, DNS, VPN и Wi-Fi.
- **ZeroTier** — панель и пакет `zerotier`.
- **DNS-прокси** — UI `luci-app-dnsproxy` (для 24.10, где есть бинарник `dnsproxy`).
- Любые официальные пакеты OpenWrt — вписываются в поле «Пакеты».

Версия по умолчанию — **25.12.6** (последняя стабильная), профиль — **NanoPi R3S**.
Версию, платформу, устройство и размер rootfs можно выбрать в форме.

## Как собрать

1. Откройте сайт конструктора.
2. Выберите версию, платформу и устройство.
3. Отметьте приложения и при необходимости добавьте пакеты.
4. Вставьте GitHub-токен:
   - Fine-grained token, только для репозитория `openwrt-firmware-builder`;
   - права: **Actions — Read and write**, **Contents — Read**.
   Токен хранится в localStorage браузера и уходит только на `api.github.com`.
5. Нажмите «Собрать прошивку». Через 10–20 минут ссылка на релиз появится в статусе.
6. Скачайте `*sysupgrade*` и прошейте роутер.

Сборка также доступна вручную: **Actions → build → Run workflow**.

## Как это устроено

```
index.html, app.js, style.css   — статический конструктор (GitHub Pages)
.github/workflows/build.yml     — запуск сборки и публикация релиза
scripts/build.sh                — ImageBuilder: фиды, свои пакеты, образ
```

1. Workflow скачивает официальный ImageBuilder выбранной версии.
2. Для 24.10 добавляется фид `repo.owfeed.org` (бинарник `dnsproxy`).
3. Ваши приложения скачиваются из GitHub Releases:
   - 24.10 → `.ipk`, 25.x → `.apk`;
   - кладутся в образ в `/root/koka-pkgs`.
4. При первом запуске роутера `/etc/uci-defaults/99-koka-apps`:
   - устанавливает эти пакеты (`opkg`/`apk`), добавляет ключи;
   - включает тему Koka и русский язык;
   - удаляет временные файлы.
5. Готовые образы публикуются в релизе `fw-<номер сборки>`.

## Ограничения

- **DNS-прокси на 25.x** пока недоступен: в фиде нет бинарника `dnsproxy` для apk.
  На 25.x ставьте его после прошивки скриптом `Start_setup_OpenWrt`.
- **Zapret Manager** ставится скриптом (не пакетом), поэтому в образ не входит.
  После прошивки запустите `Start_setup_OpenWrt.sh` — он поставит менеджер и обновит тему.
- Сборка использует официальные фиды OpenWrt; сторонние пакеты добавляются
  только через ваши GitHub-релизы и фид owfeed.

## Локальная проверка

```sh
VERSION=25.12.6 TARGET=rockchip SUBTARGET=armv8 PROFILE=friendlyarm_nanopi-r3s \
PACKAGES="luci-ssl ca-bundle curl" APPS="koka,detector,zerotier" \
bash scripts/build.sh
```
