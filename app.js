'use strict';

/* Конструктор прошивок OpenWrt.
 * Страница статическая: форма собирает параметры и запускает workflow
 * в GitHub Actions. Токен хранится только в localStorage браузера. */

const REPO = 'moseszz007/openwrt-firmware-builder';
const BRANCH = 'main';
const API = 'https://api.github.com';
const DL = 'https://downloads.openwrt.org';
const LS_KEY = 'koka-fw-builder';

const START_SETUP_PACKAGES =
	'nano unzip ttyd luci-app-ttyd luci-i18n-ttyd-ru luci-app-filemanager ' +
	'luci-i18n-filemanager-ru luci-i18n-base-ru luci-ssl ca-bundle curl';

const TARGETS = [
	{ id: 'rockchip/armv8', label: 'Rockchip ARMv8 — NanoPi R2S / R3S / R4S / R5S', rootfs: 1024, note: 'Загрузка с SD/eMMC: 1024 МБ — хороший запас.' },
	{ id: 'x86/64', label: 'x86-64 — ПК, ноутбук, виртуалка', rootfs: 1024, note: 'Диск или виртуалка: 1024 МБ и больше.' },
	{ id: 'mediatek/filogic', label: 'MediaTek Filogic — Wi-Fi 6 роутеры', rootfs: 256, nand: true, note: 'Обычно NAND 128 МБ: ставьте 128–256, больше флеша не влезет.' },
	{ id: 'ramips/mt7621', label: 'MediaTek MT7621', rootfs: 256, nand: true, note: 'Обычно NAND 128 МБ: 128–256.' },
	{ id: 'ath79/generic', label: 'Atheros / ath79', rootfs: 128, nand: true, note: 'Обычно 16–32 МБ флеша: параметр часто игнорируется.' },
	{ id: 'bcm27xx/bcm2711', label: 'Raspberry Pi 4', rootfs: 1024, note: 'SD-карта: 1024 МБ и больше.' },
	{ id: 'bcm27xx/bcm2712', label: 'Raspberry Pi 5', rootfs: 1024, note: 'SD-карта: 1024 МБ и больше.' },
	{ id: 'mvebu/cortexa9', label: 'Marvell Armada (cortexa9)', rootfs: 512, nand: true, note: 'NAND или SD: 512–1024, смотрите объём флеша.' },
	{ id: 'sunxi/cortexa53', label: 'Allwinner (cortexa53)', rootfs: 1024, note: 'SD/eMMC: 1024 МБ и больше.' },
	{ id: 'ipq40xx/generic', label: 'Qualcomm IPQ40xx', rootfs: 256, nand: true, note: 'Обычно NAND 128–256 МБ: ставьте 256.' },
	{ id: 'qualcommax/ipq807x', label: 'Qualcomm IPQ807x', rootfs: 256, nand: true, note: 'Обычно NAND 128–256 МБ: ставьте 256.' }
];

const APPS = [
	{
		id: 'koka', title: 'Тема Koka', desc: 'Оформление LuCI, дашборд, карточки',
		repo: 'moseszz007/luci-theme-koka', prefixes: ['luci-theme-koka'], def: true, theme: true
	},
	{
		id: 'detector', title: 'Internet Detector', desc: 'Статус интернета, DNS, VPN и Wi-Fi',
		repo: 'moseszz007/luci-app-internet-detector', prefixes: ['luci-app-internet-detector'], def: true
	},
	{
		id: 'zerotier', title: 'ZeroTier', desc: 'Панель ZeroTier и пакет zerotier',
		repo: 'moseszz007/luci-app-zerotier', prefixes: ['luci-app-zerotier'], def: true, packages: ['zerotier']
	},
	{
		id: 'dnsproxy', title: 'DNS-прокси', desc: 'UI dnsproxy: DoH/DoT, списки, кэш',
		repo: 'moseszz007/luci-app-dnsproxy', prefixes: ['luci-app-dnsproxy'], def: true, packages: ['dnsproxy']
	},
	{
		id: 'forkop', title: 'Forkop', desc: 'Маршрутизация трафика по правилам',
		repo: 'ushan0v/forkop', prefixes: ['forkop', 'luci-app-forkop', 'luci-i18n-forkop-ru'], def: false
	},
	{
		id: 'awg', title: 'AmneziaWG', desc: 'Kmod + tools + LuCI под вашу версию OpenWrt',
		repo: 'Slava-Shchipunov/awg-openwrt', prefixes: ['kmod-amneziawg', 'amneziawg-tools', 'luci-proto-amneziawg', 'luci-i18n-amneziawg-ru'],
		def: false, tagVersion: true, packages: ['kmod-udptunnel4', 'kmod-udptunnel6']
	},
	{
		id: 'zapretpkg', title: 'Zapret + LuCI', desc: 'Пакеты zapret и LuCI (remittor) — установка при первом запуске',
		repo: 'remittor/zapret-openwrt', custom: 'zapretzip', def: false,
		packages: ['nftables', 'curl', 'gzip', 'coreutils', 'coreutils-sort', 'coreutils-sleep',
			'kmod-nft-nat', 'kmod-nft-offload', 'kmod-nft-queue', 'libnetfilter-queue1',
			'libmnl0', 'libcap', 'zlib']
	},
	{
		id: 'zapret', title: 'Zapret Manager', desc: 'Обход блокировок — установка после первого запуска',
		repo: 'StressOzz/Zapret-Manager', post: true, def: false
	},
	{
		id: 'splify', title: 'Splify2', desc: 'Маршрутизация трафика — установка после первого запуска',
		url: 'https://gitlab.com/xyzmean/splify2', post: true, def: false
	}
];

const $ = (sel) => document.querySelector(sel);

let state = {
	version: '25.12.6',
	target: TARGETS[0].id,
	profile: 'friendlyarm_nanopi-r3s',
	rootfs: 1024,
	rootfsTouched: false,
	apps: {},
	extras: { dnsproxyconfig: false, ipv6off: false, fixapk: false },
	packages: START_SETUP_PACKAGES
};

let pollTimer = null;

function loadPrefs() {
	try {
		const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
		if (saved && typeof saved === 'object') {
			state = Object.assign(state, saved);
			state.extras = Object.assign({ dnsproxyconfig: false, ipv6off: false, fixapk: false }, saved.extras || {});
		}
	} catch (e) {}
}

function savePrefs() {
	try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) {}
}

function currentTarget() {
	return TARGETS.find((t) => t.id === state.target) || TARGETS[0];
}

function renderRootfsHint() {
	const el = $('#rootfsHint');
	if (!el) return;
	const t = currentTarget();
	el.textContent = (t.note ? t.note + ' ' : '') +
		'rootfs — размер раздела под систему, пакеты и логи; на ОЗУ не влияет.' +
		(t.nand ? ' На NAND это не увеличивает физический флеш: если сток даёт 40 МБ — столько и останется.' : '');
}

function renderRootfsChips() {
	document.querySelectorAll('#rootfsPresets .chip').forEach((b) => {
		b.classList.toggle('active', parseInt(b.dataset.size, 10) === state.rootfs);
	});
}

function setRootfs(v, touched) {
	state.rootfs = v;
	state.rootfsTouched = !!touched;
	const input = $('#rootfs');
	if (input) input.value = v;
	renderRootfsChips();
	renderRootfsHint();
	savePrefs();
	updateCommand();
}

function esc(s) {
	return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function apiHeaders(token) {
	const h = { Accept: 'application/vnd.github+json' };
	if (token)
		h.Authorization = 'Bearer ' + token;
	return h;
}

async function api(path, token, opts) {
	const res = await fetch(API + path, Object.assign({ headers: apiHeaders(token) }, opts || {}));
	if (!res.ok) {
		let msg = res.status + ' ' + res.statusText;
		try { const j = await res.json(); if (j.message) msg = j.message; } catch (e) {}
		throw new Error(msg);
	}
	return res.status === 204 ? null : res.json();
}

/* ---------- версии ---------- */

async function loadVersions() {
	const sel = $('#version');
	let list = ['25.12.6', '24.10.8'];

	try {
		const j = await (await fetch(DL + '/.versions.json')).json();
		if (Array.isArray(j.versions_list))
			list = j.versions_list.filter((v) => !/-rc|-SNAPSHOT/i.test(v));
		if (j.stable_version && list.indexOf(j.stable_version) < 0)
			list.unshift(j.stable_version);
	} catch (e) {}

	if (list.indexOf(state.version) < 0)
		state.version = list[0];

	sel.innerHTML = list.map((v) => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('');
	sel.value = state.version;
}

/* ---------- платформы и устройства ---------- */

function renderTargets() {
	const sel = $('#target');
	sel.innerHTML = TARGETS.map((t) => '<option value="' + esc(t.id) + '">' + esc(t.label) + '</option>').join('');
	sel.value = state.target;
}

function titleOf(p) {
	const t = p && p.titles && p.titles[0];
	if (!t) return '';
	return [t.vendor, t.model].filter(Boolean).join(' ');
}

async function loadProfiles() {
	const [target, subtarget] = state.target.split('/');
	const sel = $('#profile');
	sel.innerHTML = '<option value="">Загружаю устройства…</option>';

	let data = null;
	try {
		const res = await fetch(DL + '/releases/' + encodeURIComponent(state.version) + '/targets/' + target + '/' + subtarget + '/profiles.json');
		if (res.ok)
			data = await res.json();
	} catch (e) {}

	if (!data || !data.profiles) {
		sel.innerHTML = '<option value="' + esc(state.profile) + '">' + esc(state.profile) + '</option>';
		return;
	}

	const ids = Object.keys(data.profiles).sort((a, b) => titleOf(data.profiles[a]).localeCompare(titleOf(data.profiles[b])));

	if (ids.indexOf(state.profile) < 0)
		state.profile = ids.indexOf('friendlyarm_nanopi-r3s') >= 0 ? 'friendlyarm_nanopi-r3s' : ids[0];

	sel.innerHTML = ids.map((id) => {
		const t = titleOf(data.profiles[id]);
		return '<option value="' + esc(id) + '">' + esc(t ? t + ' — ' + id : id) + '</option>';
	}).join('');
	sel.value = state.profile;
}

/* ---------- приложения ---------- */

function appOn(app) {
	return state.apps[app.id] === true || (state.apps[app.id] !== false && app.def);
}

function renderApps() {
	const box = $('#apps');
	box.innerHTML = '';

	APPS.forEach((app) => {
		const on = appOn(app);
		const label = document.createElement('label');
		label.className = 'app';
		label.dataset.app = app.id;

		const url = app.url || (app.repo ? 'https://github.com/' + app.repo : '');
		const link = url
			? '<a class="repolink" href="' + esc(url) + '" target="_blank" rel="noreferrer">репозиторий</a>'
			: '';

		label.innerHTML =
			'<input type="checkbox" data-app="' + esc(app.id) + '"' + (on ? ' checked' : '') + '>' +
			'<span><b>' + esc(app.title) + '</b><span>' + esc(app.desc) + '</span>' +
			'<span class="ver" data-ver="' + esc(app.id) + '">' + esc(app.verText || (app.post ? 'после первого запуска' : '')) + '</span>' +
			link + '</span>';

		label.querySelector('input').addEventListener('change', (ev) => {
			state.apps[app.id] = ev.target.checked;
			savePrefs();
			renderApps();
			updateCommand();
		});

		const repoLink = label.querySelector('.repolink');
		if (repoLink)
			repoLink.addEventListener('click', (ev) => ev.stopPropagation());

		box.appendChild(label);
	});

	updateSelectAllLabel();

	$('#appsHint').textContent =
		'Пакеты берутся из последних релизов ваших репозиториев при каждой сборке. ' +
		'Zapret Manager и Splify2 устанавливаются после первого запуска, когда появится интернет. ' +
		'Zapret + LuCI и Zapret Manager — альтернативы: если выбрать оба, в образ пойдёт пакетный Zapret.';
}

async function loadLatestVersions() {
	let cache = {};
	try {
		const c = JSON.parse(localStorage.getItem('koka-fw-ver-cache') || 'null');
		if (c && Date.now() - c.ts < 3600000 && c.map)
			cache = c.map;
	} catch (e) {}

	let changed = false;

	for (const app of APPS) {
		if (app.tagVersion || app.post)
			continue;

		let tag = cache[app.repo];
		if (!tag) {
			try {
				const rel = await api('/repos/' + app.repo + '/releases/latest', null);
				tag = rel && rel.tag_name;
				if (tag) { cache[app.repo] = tag; changed = true; }
			} catch (e) {}
		}

		if (tag) {
			app.verText = 'последний релиз: ' + tag;
			const el = document.querySelector('[data-ver="' + app.id + '"]');
			if (el)
				el.textContent = app.verText;
		}
	}

	if (changed) {
		try { localStorage.setItem('koka-fw-ver-cache', JSON.stringify({ ts: Date.now(), map: cache })); } catch (e) {}
	}

	const awgApp = APPS.find((a) => a.id === 'awg');
	if (awgApp) {
		awgApp.verText = 'под версию OpenWrt';
		const awg = document.querySelector('[data-ver="awg"]');
		if (awg)
			awg.textContent = awgApp.verText;
	}
}

/* ---------- итоговый список пакетов ---------- */

function selectedApps() {
	return APPS.filter(appOn);
}

function packageList() {
	const base = ($('#packages').value || '').split(/[\s,]+/).filter(Boolean);
	const extra = [];
	selectedApps().forEach((a) => (a.packages || []).forEach((p) => extra.push(p)));
	return Array.from(new Set(base.concat(extra)));
}

function extrasList() {
	const out = [];
	if (state.extras.dnsproxyconfig) out.push('dnsproxy-config');
	APPS.forEach((a) => { if (a.post && appOn(a)) out.push(a.id); });
	if (state.extras.ipv6off) out.push('ipv6off');
	if (state.extras.fixapk) out.push('fixapk');
	return out.join(',');
}

function updateCommand() {
	const [target, subtarget] = state.target.split('/');
	const apps = selectedApps().map((a) => a.title).join(', ') || 'без приложений';
	const extras = extrasList();
	$('#cmd').textContent =
		'# OpenWrt ' + state.version + ' · ' + target + '/' + subtarget + '\n' +
		'make image PROFILE=' + state.profile + ' \\\n' +
		'  PACKAGES="' + packageList().join(' ') + '" \\\n' +
		'  ROOTFS_PARTSIZE=' + state.rootfs + '\n\n' +
		'# свои приложения (' + apps + ') ставятся из локальных пакетов\n' +
		'# при первом запуске: /etc/uci-defaults/99-koka-apps' +
		(extras ? '\n# дополнительно: ' + extras : '');
}

/* ---------- сборка ---------- */

function statusLine(kind, text, link) {
	const el = $('#status');
	const div = document.createElement('div');
	div.className = 'line';
	div.innerHTML = '<span class="dot ' + kind + '"></span><span>' + text +
		(link ? ' <a href="' + esc(link) + '" target="_blank" rel="noreferrer">открыть</a>' : '') + '</span>';
	el.appendChild(div);
}

function clearStatus() { $('#status').innerHTML = ''; }

async function startBuild() {
	const token = ($('#token').value || '').trim();
	if (!token) {
		clearStatus();
		statusLine('bad', 'Вставьте GitHub-токен — без него нельзя запустить сборку.');
		return;
	}
	if (!state.profile) {
		clearStatus();
		statusLine('bad', 'Выберите устройство.');
		return;
	}

	state.rootfs = parseInt($('#rootfs').value, 10) || 1024;
	state.packages = $('#packages').value;
	savePrefs();

	const [target, subtarget] = state.target.split('/');
	const apps = selectedApps().map((a) => a.id).join(',');
	const packages = packageList().join(' ');

	const btn = $('#build');
	btn.disabled = true;
	clearStatus();
	statusLine('run', 'Запускаю сборку в GitHub Actions…');

	const started = Date.now();

	try {
		await api('/repos/' + REPO + '/actions/workflows/build.yml/dispatches', token, {
			method: 'POST',
			headers: Object.assign(apiHeaders(token), { 'Content-Type': 'application/json' }),
			body: JSON.stringify({
				ref: BRANCH,
				inputs: {
					version: state.version,
					target: target,
					subtarget: subtarget,
					profile: state.profile,
					packages: packages,
					apps: apps,
					extras: extrasList(),
					rootfs_size: String(state.rootfs)
				}
			})
		});

		statusLine('ok', 'Запуск принят. Ищу сборку в очереди…');
		pollRun(token, started);
	} catch (e) {
		statusLine('bad', 'Не удалось запустить: ' + esc(e.message));
		btn.disabled = false;
	}
}

function pollRun(token, started) {
	if (pollTimer) clearInterval(pollTimer);

	let announced = false;

	pollTimer = setInterval(async () => {
		try {
			const data = await api('/repos/' + REPO + '/actions/runs?event=workflow_dispatch&per_page=10', token);
			const run = (data.workflow_runs || []).find((r) => new Date(r.created_at).getTime() >= started - 15000);

			if (!run) return;

			if (!announced) {
				announced = true;
				statusLine('run', 'Сборка #' + run.run_number + ' идёт: ' + (run.status || 'queued'), run.html_url);
			}

			if (run.status === 'completed') {
				clearInterval(pollTimer);
				pollTimer = null;
				$('#build').disabled = false;
				$('#status').innerHTML = '';

				const rel = 'https://github.com/' + REPO + '/releases/tag/fw-' + run.run_number;
				if (run.conclusion === 'success') {
					statusLine('ok', 'Готово. Прошивка в релизе:', rel);
				} else {
					statusLine('bad', 'Сборка завершилась с ошибкой (' + esc(run.conclusion) + '). Логи:', run.html_url);
				}
			}
		} catch (e) {
			clearInterval(pollTimer);
			pollTimer = null;
			$('#build').disabled = false;
			statusLine('bad', 'Ошибка опроса: ' + esc(e.message));
		}
	}, 6000);
}

/* ---------- выбрать/снять все ---------- */

function allExtrasOn() {
	return state.extras.dnsproxyconfig && state.extras.ipv6off && state.extras.fixapk;
}

function syncExtras() {
	$('#extraDnsConfig').checked = !!state.extras.dnsproxyconfig;
	$('#extraIpv6').checked = !!state.extras.ipv6off;
	$('#extraFixApk').checked = !!state.extras.fixapk;
}

function updateSelectAllLabel() {
	const b = $('#selectAll');
	if (b)
		b.textContent = (APPS.every(appOn) && allExtrasOn()) ? 'Снять все' : 'Выбрать все';
}

function toggleAllApps() {
	const target = !(APPS.every(appOn) && allExtrasOn());
	APPS.forEach((a) => { state.apps[a.id] = target; });
	state.extras.dnsproxyconfig = target;
	state.extras.ipv6off = target;
	state.extras.fixapk = target;
	savePrefs();
	syncExtras();
	renderApps();
	updateCommand();
}

/* ---------- запуск ---------- */

function bind() {
	$('#version').addEventListener('change', async (ev) => {
		state.version = ev.target.value;
		savePrefs();
		renderApps();
		loadLatestVersions();
		await loadProfiles();
		updateCommand();
	});

	$('#target').addEventListener('change', async (ev) => {
		state.target = ev.target.value;
		if (!state.rootfsTouched) {
			state.rootfs = currentTarget().rootfs;
			$('#rootfs').value = state.rootfs;
		}
		renderRootfsChips();
		renderRootfsHint();
		savePrefs();
		await loadProfiles();
		updateCommand();
	});

	$('#profile').addEventListener('change', (ev) => {
		state.profile = ev.target.value;
		savePrefs();
		updateCommand();
	});

	$('#rootfs').addEventListener('input', (ev) => {
		state.rootfs = parseInt(ev.target.value, 10) || 1024;
		state.rootfsTouched = true;
		renderRootfsChips();
		renderRootfsHint();
		savePrefs();
		updateCommand();
	});

	document.querySelectorAll('#rootfsPresets .chip').forEach((b) => {
		b.addEventListener('click', () => setRootfs(parseInt(b.dataset.size, 10), true));
	});

	$('#packages').addEventListener('input', (ev) => {
		state.packages = ev.target.value;
		savePrefs();
		updateCommand();
	});

	$('#extraDnsConfig').addEventListener('change', (ev) => {
		state.extras.dnsproxyconfig = ev.target.checked;
		if (ev.target.checked && !appOn(APPS.find((a) => a.id === 'dnsproxy'))) {
			state.apps.dnsproxy = true;
			renderApps();
		}
		savePrefs();
		updateSelectAllLabel();
		updateCommand();
	});

	$('#extraIpv6').addEventListener('change', (ev) => {
		state.extras.ipv6off = ev.target.checked;
		savePrefs();
		updateSelectAllLabel();
		updateCommand();
	});

	$('#extraFixApk').addEventListener('change', (ev) => {
		state.extras.fixapk = ev.target.checked;
		savePrefs();
		updateSelectAllLabel();
		updateCommand();
	});

	$('#selectAll').addEventListener('click', toggleAllApps);
	$('#build').addEventListener('click', startBuild);

	try {
		const savedToken = localStorage.getItem('koka-fw-token');
		if (savedToken) $('#token').value = savedToken;
	} catch (e) {}

	$('#token').addEventListener('change', (ev) => {
		try {
			if (ev.target.value) localStorage.setItem('koka-fw-token', ev.target.value.trim());
			else localStorage.removeItem('koka-fw-token');
		} catch (e) {}
	});
}

(async function init() {
	loadPrefs();
	bind();
	await loadVersions();
	renderTargets();
	if (!state.rootfsTouched)
		state.rootfs = currentTarget().rootfs;
	$('#rootfs').value = state.rootfs;
	$('#packages').value = state.packages;
	renderRootfsChips();
	renderRootfsHint();
	syncExtras();
	renderApps();
	loadLatestVersions();
	await loadProfiles();
	updateCommand();
})();
