'use strict';

/* Конструктор прошивок OpenWrt.
 * Страница статическая: форма собирает параметры и запускает workflow
 * в GitHub Actions. Токен хранится только в localStorage браузера. */

const REPO = 'moseszz007/openwrt-firmware-builder';
const BRANCH = 'main';
const API = 'https://api.github.com';
const DL = 'https://downloads.openwrt.org';
const LS_KEY = 'koka-fw-builder';

const TARGETS = [
	{ id: 'rockchip/armv8', label: 'Rockchip ARMv8 — NanoPi R2S / R3S / R4S / R5S' },
	{ id: 'x86/64', label: 'x86-64 — ПК, ноутбук, виртуалка' },
	{ id: 'mediatek/filogic', label: 'MediaTek Filogic — Wi-Fi 6 роутеры' },
	{ id: 'ramips/mt7621', label: 'MediaTek MT7621' },
	{ id: 'ath79/generic', label: 'Atheros / ath79' },
	{ id: 'bcm27xx/bcm2711', label: 'Raspberry Pi 4' },
	{ id: 'bcm27xx/bcm2712', label: 'Raspberry Pi 5' },
	{ id: 'mvebu/cortexa9', label: 'Marvell Armada (cortexa9)' },
	{ id: 'sunxi/cortexa53', label: 'Allwinner (cortexa53)' },
	{ id: 'ipq40xx/generic', label: 'Qualcomm IPQ40xx' },
	{ id: 'qualcommax/ipq807x', label: 'Qualcomm IPQ807x' }
];

const APPS = [
	{
		id: 'koka', title: 'Тема Koka', desc: 'Оформление LuCI, дашборд, карточки',
		repo: 'luci-theme-koka', prefix: 'luci-theme-koka', def: true, theme: true
	},
	{
		id: 'detector', title: 'Internet Detector', desc: 'Статус интернета, DNS, VPN и Wi-Fi',
		repo: 'luci-app-internet-detector', prefix: 'luci-app-internet-detector', def: true
	},
	{
		id: 'zerotier', title: 'ZeroTier', desc: 'Панель ZeroTier и пакет zerotier',
		repo: 'luci-app-zerotier', prefix: 'luci-app-zerotier', def: true, packages: ['zerotier']
	},
	{
		id: 'dnsproxy', title: 'DNS-прокси', desc: 'DoH/DoT, списки и кэш (только 24.10)',
		repo: 'luci-app-dnsproxy', prefix: 'luci-app-dnsproxy', def: true, minVersion: '24.10'
	}
];

const $ = (sel) => document.querySelector(sel);

let state = {
	version: '25.12.6',
	target: TARGETS[0].id,
	profile: 'friendlyarm_nanopi-r3s',
	rootfs: 1024,
	apps: {},
	packages: 'luci-ssl ca-bundle curl luci-app-ttyd'
};

let pollTimer = null;

function loadPrefs() {
	try {
		const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
		if (saved && typeof saved === 'object')
			state = Object.assign(state, saved);
	} catch (e) {}
}

function savePrefs() {
	try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) {}
}

function esc(s) {
	return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function featuresVersion(version) {
	return version.replace(/\..*$/, '.x');
}

function appAvailable(app, version) {
	if (!app.minVersion)
		return true;
	return version.indexOf(app.minVersion) === 0;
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

	const ids = Object.keys(data.profiles).sort((a, b) => {
		const ta = titleOf(data.profiles[a]);
		const tb = titleOf(data.profiles[b]);
		return ta.localeCompare(tb);
	});

	if (ids.indexOf(state.profile) < 0)
		state.profile = ids.indexOf('friendlyarm_nanopi-r3s') >= 0 ? 'friendlyarm_nanopi-r3s' : ids[0];

	sel.innerHTML = ids.map((id) => {
		const p = data.profiles[id];
		const t = titleOf(p);
		return '<option value="' + esc(id) + '">' + esc(t ? t + ' — ' + id : id) + '</option>';
	}).join('');
	sel.value = state.profile;
}

function titleOf(p) {
	const t = p && p.titles && p.titles[0];
	if (!t) return '';
	return [t.vendor, t.model].filter(Boolean).join(' ');
}

/* ---------- приложения ---------- */

function renderApps() {
	const box = $('#apps');
	box.innerHTML = '';

	APPS.forEach((app) => {
		const on = appAvailable(app, state.version)
			? (state.apps[app.id] !== false && (state.apps[app.id] === true || app.def))
			: false;

		const label = document.createElement('label');
		label.className = 'app' + (appAvailable(app, state.version) ? '' : ' disabled');
		label.innerHTML =
			'<input type="checkbox" data-app="' + esc(app.id) + '"' + (on ? ' checked' : '') +
			(appAvailable(app, state.version) ? '' : ' disabled') + '>' +
			'<span><b>' + esc(app.title) + '</b><span>' + esc(app.desc) + '</span></span>';

		label.querySelector('input').addEventListener('change', (ev) => {
			state.apps[app.id] = ev.target.checked;
			savePrefs();
			updateCommand();
		});

		box.appendChild(label);
	});

	const blocked = APPS.filter((a) => !appAvailable(a, state.version));
	$('#appsHint').textContent = blocked.length
		? 'Для ' + state.version + ' недоступно: ' + blocked.map((a) => a.title).join(', ') +
		  '. DNS-прокси для 25.x пока не собран в фиде — ставьте через Start_setup после прошивки.'
		: 'Все приложения будут установлены автоматически при первом запуске роутера.';
}

/* ---------- итоговый список пакетов ---------- */

function selectedApps() {
	return APPS.filter((a) => appAvailable(a, state.version) &&
		(state.apps[a.id] === true || (state.apps[a.id] !== false && a.def)));
}

function packageList() {
	const base = ($('#packages').value || '').split(/[\s,]+/).filter(Boolean);
	const extra = [];
	selectedApps().forEach((a) => (a.packages || []).forEach((p) => extra.push(p)));
	return Array.from(new Set(base.concat(extra)));
}

function updateCommand() {
	const [target, subtarget] = state.target.split('/');
	const apps = selectedApps().map((a) => a.title).join(', ') || 'без приложений';
	const pkgs = packageList();
	$('#cmd').textContent =
		'# OpenWrt ' + state.version + ' · ' + target + '/' + subtarget + '\n' +
		'make image PROFILE=' + state.profile + ' \\\n' +
		'  PACKAGES="' + pkgs.join(' ') + '" \\\n' +
		'  ROOTFS_PARTSIZE=' + state.rootfs + '\n\n' +
		'# свои приложения (' + apps + ') ставятся из локальных пакетов\n' +
		'# при первом запуске: /etc/uci-defaults/99-koka-apps';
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

/* ---------- запуск ---------- */

function bind() {
	$('#version').addEventListener('change', async (ev) => {
		state.version = ev.target.value;
		savePrefs();
		renderApps();
		await loadProfiles();
		updateCommand();
	});

	$('#target').addEventListener('change', async (ev) => {
		state.target = ev.target.value;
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
		savePrefs();
		updateCommand();
	});

	$('#packages').addEventListener('input', (ev) => {
		state.packages = ev.target.value;
		savePrefs();
		updateCommand();
	});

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
	$('#rootfs').value = state.rootfs;
	$('#packages').value = state.packages;
	renderApps();
	await loadProfiles();
	updateCommand();
})();
