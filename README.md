# Конструктор прошивок OpenWrt

Веб-интерфейс и GitHub Actions-сборка образов OpenWrt с вашими приложениями.
Больше не нужно после каждой переустановки ставить одни и те же пакеты вручную.

**Сайт конструктора:** https://moseszz007.github.io/openwrt-firmware-builder/

## Что можно включить

| Компонент | Источник | Примечание |
|---|---|---|
| Тема Koka | ваш `luci-theme-koka` | всегда последний релиз |
| Internet Detector | ваш `luci-app-internet-detector` | последний релиз |
| ZeroTier | ваш UI + официальный `zerotier` | последний релиз |
| DNS-прокси | ваш UI + официальный `dnsproxy` | 24.10 и 25.x |
| Forkop | `ushan0v/forkop` | последний релиз, 3 пакета |
| AmneziaWG | `Slava-Shchipunov/awg-openwrt` | kmod + tools + LuCI под выбранную версию |
| Набор Start_setup | официальные фиды | nano, unzip, ttyd, filemanager, русификация |
| Отключить IPv6 | первый запуск | как в Start_setup |
| Фикс локальных пакетов в LuCI | первый запуск | для 25.x (apk) |

Плюс любые официальные пакеты OpenWrt в отдельном поле.

## Про rootfs

`rootfs` — размер раздела, в котором живут система, настройки, пакеты и логи.
Указывается в мегабайтах:

- **256** — минимум, почти без запаса;
- **512** — компактно, но обновления и приложения могут не влезть;
- **1024** — 1 ГБ, рекомендуемое значение для NanoPi R3S и большинства роутеров;
- **2048+** — если планируете много пакетов, Docker, логи или резервные копии.

Менять можно в любой момент: при перепрошивке раздел пересоздаётся.

## Как собрать

1. Откройте сайт конструктора.
2. Выберите версию (по умолчанию 25.12.6), платформу и устройство.
3. Отметьте приложения. Кнопка **«Набор Start_setup»** сразу включает тему,
   детектор, ZeroTier, DNS-прокси и базовые пакеты из скрипта.
4. Вставьте GitHub-токен:
   - Fine-grained token только для `openwrt-firmware-builder`;
   - права: **Actions — Read and write**, **Contents — Read**.
   Токен хранится в localStorage браузера.
5. Нажмите «Собрать прошивку» и дождитесь ссылки на релиз.
6. Скачайте `*sysupgrade.img.gz` и прошейте роутер.

Сборка доступна и вручную: **Actions → build → Run workflow**.

## Как это устроено

```
index.html, app.js, style.css   — конструктор (GitHub Pages)
.github/workflows/build.yml     — запуск сборки, релиз
scripts/build.sh                — ImageBuilder, фиды, свои пакеты
```

1. Workflow скачивает официальный ImageBuilder выбранной версии.
2. Ваши приложения берутся из **последних** GitHub-релизов:
   - 24.10 → `.ipk`, 25.x → `.apk`;
   - AmneziaWG — из релиза с тегом, совпадающим с версией OpenWrt
     (нужен kmod под конкретное ядро).
3. Пакеты кладутся в образ в `/root/koka-pkgs`.
4. При первом запуске `/etc/uci-defaults/99-koka-apps`:
   - устанавливает их (`opkg`/`apk`), добавляет ключи;
   - включает тему Koka, русский язык;
   - применяет выбранные дополнения (IPv6, фикс apk);
   - удаляет временные файлы.
5. Образы публикуются в релизе `fw-<номер>` вместе с `BUILD.txt`,
   где перечислены версии приложений и пакеты.

## Ограничения

- **Zapret Manager** и **Splify2** ставятся скриптами, а не пакетами — после
  прошивки запустите `Start_setup_OpenWrt.sh`.
- **AmneziaWG**: если для выбранной версии нет релиза с kmod, сборка просто
  пропустит его и напишет об этом в логе.
- Сторонние пакеты добавляются только через ваши GitHub-релизы и официальные
  фиды OpenWrt.

## Локальная проверка

```sh
VERSION=25.12.6 TARGET=rockchip SUBTARGET=armv8 PROFILE=friendlyarm_nanopi-r3s \
PACKAGES="nano unzip ttyd luci-app-ttyd luci-ssl ca-bundle curl dnsproxy zerotier" \
APPS="koka,detector,zerotier,dnsproxy,forkop" EXTRAS="fixapk" \
bash scripts/build.sh
```
