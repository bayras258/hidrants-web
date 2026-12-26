console.log('app.js v3 loaded');

const OWNER = CONFIG.GITHUB_OWNER;
const REPO = CONFIG.GITHUB_REPO;
const TOKEN = CONFIG.GITHUB_TOKEN;
const API = 'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents';

let dataSha = null;
let hydrants = [];
let map = null;
let currentUser = null;
let editing = null;
let lastMarkerClick = 0;
const markerRefs = {};

const statusConfig = {
  working:    { label: 'Рабочий',         color: '#16a34a' },
  repair:     { label: 'Требует ремонта', color: '#f59e0b' },
  dismantled: { label: 'Демонтирован',   color: '#6b7280' }
};

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, function(c) {
    return { '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c];
  });
}

function normalizeCode(code) {
  const d = String(code || '').replace(/\D/g, '');
  return d ? ('ПГ-' + parseInt(d, 10)) : (code || '');
}

function codeNumber(code) {
  const d = String(code || '').replace(/\D/g, '');
  return d ? parseInt(d, 10) : null;
}

async function fetchTimeout(url, options, ms) {
  ms = ms || 15000;
  const controller = new AbortController();
  const timer = setTimeout(function() { controller.abort(); }, ms);
  try {
    const opts = Object.assign({}, options || {}, { signal: controller.signal });
    return await fetch(url, opts);
  } finally {
    clearTimeout(timer);
  }
}

async function ghGet(path) {
  const res = await fetchTimeout(API + '/' + path + '?t=' + Date.now(), {
    headers: { Authorization: 'Bearer ' + TOKEN, Accept: 'application/vnd.github+json' }
  });
  if (!res.ok) throw new Error('GitHub GET ' + path + ': ' + res.status + ' ' + await res.text());
  return res.json();
}

async function ghPut(path, contentBase64, message, sha) {
  const body = { message: message, content: contentBase64 };
  if (sha) body.sha = sha;

  const res = await fetchTimeout(API + '/' + path, {
    method: 'PUT',
    headers: {
      Authorization: 'Bearer ' + TOKEN,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github+json'
    },
    body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error('GitHub PUT ' + path + ': ' + res.status + ' ' + await res.text());
  return res.json();
}

function toBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach(function(b) { bin += String.fromCharCode(b); });
  return btoa(bin);
}

function fromBase64(b64) {
  const bin = atob(b64.replace(/\n/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function loadData() {
  showLoading(true);
  try {
    const file = await ghGet('data.json');
    dataSha = file.sha;
    hydrants = JSON.parse(fromBase64(file.content));
    if (!Array.isArray(hydrants)) hydrants = [];
  } catch (e) {
    console.error(e);
    if (e.name === 'AbortError') {
      alert('Таймаут при загрузке данных. Проверьте доступ к api.github.com');
    } else if (String(e.message).indexOf('404') !== -1) {
      hydrants = [];
      dataSha = null;
      alert('Файл data.json не найден в репозитории. Создайте его с содержимым []');
    } else {
      alert('Ошибка загрузки данных: ' + e.message);
    }
    hydrants = [];
  } finally {
    showLoading(false);
  }
}

async function saveData(message) {
  const json = JSON.stringify(hydrants, null, 2);
  const b64 = toBase64(json);

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await ghPut('data.json', b64, message, dataSha);
      dataSha = res.content.sha;
      return true;
    } catch (e) {
      console.error('saveData attempt', attempt, e);
      if (String(e.message).indexOf('409') !== -1 || String(e.message).indexOf('422') !== -1) {
        const file = await ghGet('data.json');
        dataSha = file.sha;
        continue;
      }
      throw e;
    }
  }
  throw new Error('Не удалось сохранить после 3 попыток');
}

async function initMap() {
  if (typeof ymaps3 === 'undefined') {
    throw new Error('Яндекс.Карты не загрузились. Проверьте ключ в index.html');
  }
  await Promise.race([
    ymaps3.ready,
    new Promise(function(_, reject) {
      setTimeout(function() { reject(new Error('Таймаут загрузки Яндекс.Карт (15 сек)')); }, 15000);
    })
  ]);
  async function initMap() {
  if (typeof ymaps3 === 'undefined') {
    throw new Error('Яндекс.Карты не загрузились. Проверьте ключ в index.html');
  }
  // Ждём загрузку карт, но не дольше 15 секунд
  await Promise.race([
    ymaps3.ready,
    new Promise(function(_, reject) {
      setTimeout(function() {
        reject(new Error('Таймаут загрузки Яндекс.Карт (15 сек)'));
      }, 15000);
    })
  ]);
  const YMap = ymaps3.YMap;
  const YMapDefaultSchemeLayer = ymaps3.YMapDefaultSchemeLayer;
  const YMapDefaultFeaturesLayer = ymaps3.YMapDefaultFeaturesLayer;
  const YMapMarker = ymaps3.YMapMarker;

  map = new YMap(document.getElementById('map'), {
    location: { center: [60.6, 56.8], zoom: 11 }
  });
  map.addChild(new YMapDefaultSchemeLayer({}));
  map.addChild(new YMapDefaultFeaturesLayer({}));

  map.events.add('click', function(event) {
    if (Date.now() - lastMarkerClick < 300) return;
    const lon = event.coordinates[0];
    const lat = event.coordinates[1];
    openModal({
      lat: lat, lon: lon,
      code: 'ПГ-' + suggestNextNumber(),
      address: '', status: 'working', snow_cleared: false, comment: '', photo: null
    });
  });

  renderAllMarkers();
}

function suggestNextNumber() {
  let max = 0;
  hydrants.forEach(function(h) {
    const n = codeNumber(h.code);
    if (n) max = Math.max(max, n);
  });
  return max + 1;
}

function makeMarkerElement(h) {
  const cfg = statusConfig[h.status] || statusConfig.working;
  const snowClass = h.snow_cleared ? 'cleared' : '';
  const dismantledClass = h.status === 'dismantled' ? 'status-dismantled' : '';
  const code = normalizeCode(h.code);
  const title = h.snow_cleared ? 'Почищен от снега' : 'Не почищен от снега';

  const el = document.createElement('div');
  el.className = 'marker-wrap';
  el.innerHTML =
    '<div class="marker-label">' + escapeHtml(code || 'ПГ-?') + '</div>' +
    '<div class="marker-dot ' + dismantledClass + '" style="background:' + cfg.color + '">' +
      '<span class="snow-badge ' + snowClass + '" title="' + title + '"></span>' +
    '</div>';

  el.addEventListener('click', function(e) {
    e.stopPropagation();
    lastMarkerClick = Date.now();
    openModal(h);
  });
  return el;
}

function renderAllMarkers() {
  if (!map) return;
  Object.values(markerRefs).forEach(function(m) {
    try { map.removeChild(m); } catch (_) {}
  });
  Object.keys(markerRefs).forEach(function(k) { delete markerRefs[k]; });

  hydrants.forEach(function(h) {
    const el = makeMarkerElement(h);
    const marker = new ymaps3.YMapMarker({ coordinates: [h.lon, h.lat] }, el);
    map.addChild(marker);
    markerRefs[h.id] = marker;
  });
}

function renderList() {
  const list = document.getElementById('list');
  const query = (document.getElementById('search-input').value || '').trim().toLowerCase();

  let items = hydrants.slice();
  if (query) {
    items = items.filter(function(h) {
      return normalizeCode(h.code).toLowerCase().indexOf(query) !== -1 ||
             (h.address || '').toLowerCase().indexOf(query) !== -1;
    });
  }
  items.sort(function(a, b) {
    return (codeNumber(a.code) || 999999) - (codeNumber(b.code) || 999999);
  });

  list.innerHTML = items.map(function(h) {
    const cfg = statusConfig[h.status] || statusConfig.working;
    const snowClass = h.snow_cleared ? 'cleared' : '';
    const code = normalizeCode(h.code);
    return '<div class="list-item" data-id="' + h.id + '">' +
      '<span class="dot" style="background:' + cfg.color + '"></span>' +
      '<div class="item-body">' +
        '<div class="item-top">' +
          '<span class="code">' + escapeHtml(code || 'Без номера') + '</span>' +
          '<span class="snow-badge ' + snowClass + '"></span>' +
        '</div>' +
        '<div class="status-text">' + cfg.label + '</div>' +
        (h.address ? '<div class="addr">' + escapeHtml(h.address) + '</div>' : '') +
        (h.comment ? '<div class="comment-preview">💬 ' + escapeHtml(h.comment) + '</div>' : '') +
      '</div></div>';
  }).join('') || '<p style="color:#9ca3af;font-size:13px;">Ничего не найдено</p>';

  list.querySelectorAll('.list-item').forEach(function(el) {
    el.onclick = function() {
      const h = hydrants.find(function(x) { return x.id === parseInt(el.dataset.id); });
      if (h && map) {
        map.setLocation({ center: [h.lon, h.lat], zoom: 17 });
        openModal(h);
      }
    };
  });
}

document.getElementById('search-input').addEventListener('input', renderList);

const modal = document.getElementById('modal');
const form = document.getElementById('hydrant-form');
const commentInput = document.getElementById('h-comment');
const commentCount = document.getElementById('comment-count');

commentInput.addEventListener('input', function() {
  commentCount.textContent = commentInput.value.length;
});

function photoUrl(path) {
  return 'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/main/' + path;
}

function openModal(h) {
  editing = h;
  const num = codeNumber(h.code);
  document.getElementById('modal-title').textContent =
    h.id ? ('Гидрант ' + normalizeCode(h.code)) : 'Новый гидрант';
  document.getElementById('h-id').value = h.id || '';
  document.getElementById('h-number').value = num || '';
  document.getElementById('h-address').value = h.address || '';
  document.getElementById('h-status').value = h.status || 'working';
  document.getElementById('h-snow').checked = !!h.snow_cleared;
  commentInput.value = h.comment || '';
  commentCount.textContent = commentInput.value.length;
  document.getElementById('h-photo').value = '';

  const preview = document.getElementById('h-photo-preview');
  if (h.photo) {
    preview.src = photoUrl(h.photo);
    preview.classList.remove('hidden');
  } else {
    preview.classList.add('hidden');
  }
  document.getElementById('delete-btn').style.display = h.id ? 'inline-block' : 'none';
  modal.classList.remove('hidden');
}

document.getElementById('h-photo').addEventListener('change', function(e) {
  const file = e.target.files[0];
  const preview = document.getElementById('h-photo-preview');
  if (file) {
    preview.src = URL.createObjectURL(file);
    preview.classList.remove('hidden');
  }
});

function closeModal() {
  modal.classList.add('hidden');
  editing = null;
}

document.querySelector('.close').onclick = closeModal;
modal.onclick = function(e) { if (e.target === modal) closeModal(); };

form.onsubmit = async function(e) {
  e.preventDefault();

  const numStr = document.getElementById('h-number').value.trim();
  if (!/^\d+$/.test(numStr)) {
    alert('Введите номер гидранта цифрами (например, 155)');
    return;
  }
  const code = 'ПГ-' + parseInt(numStr, 10);
  const id = document.getElementById('h-id').value;
  const payload = {
    code: code,
    address: document.getElementById('h-address').value.trim(),
    status: document.getElementById('h-status').value,
    snow_cleared: document.getElementById('h-snow').checked,
    comment: commentInput.value.trim().slice(0, 100),
    updated_at: new Date().toISOString()
  };

  const dup = hydrants.find(function(h) {
    return h.id !== Number(id) && normalizeCode(h.code).toLowerCase() === code.toLowerCase();
  });
  if (dup && !confirm('Гидрант ' + code + ' уже есть. Всё равно сохранить?')) return;

  showLoading(true);
  try {
    const file = document.getElementById('h-photo').files[0];
    let photoPath = null;
    if (file) {
      const base64 = await fileToBase64(file);
      const ext = file.name.split('.').pop().toLowerCase();
      const fileName = Date.now() + '.' + ext;
      photoPath = 'photos/' + fileName;
      await ghPut(photoPath, base64.split(',')[1], 'Add photo ' + fileName);
    }

    let h;
    if (id) {
      h = hydrants.find(function(x) { return x.id === Number(id); });
      Object.assign(h, payload);
      if (photoPath) h.photo = photoPath;
    } else {
      const newId = Math.max.apply(null, [0].concat(hydrants.map(function(x) { return x.id || 0; }))) + 1;
      h = {
        id: newId,
        lat: editing.lat,
        lon: editing.lon,
        code: payload.code,
        address: payload.address,
        status: payload.status,
        snow_cleared: payload.snow_cleared,
        comment: payload.comment,
        updated_at: payload.updated_at,
        photo: photoPath,
        user: currentUser.login,
        created_at: new Date().toISOString()
      };
      hydrants.push(h);
    }

    await saveData('Update hydrant ' + code);
    renderAllMarkers();
    renderList();
    closeModal();
  } catch (err) {
    console.error(err);
    if (err.name === 'AbortError') {
      alert('Таймаут сохранения: api.github.com не отвечает.');
    } else {
      alert('Ошибка сохранения: ' + err.message);
    }
  } finally {
    showLoading(false);
  }
};

async function fileToBase64(file) {
  return new Promise(function(resolve, reject) {
    const reader = new FileReader();
    reader.onload = function() { resolve(reader.result); };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

document.getElementById('delete-btn').onclick = async function() {
  const id = Number(document.getElementById('h-id').value);
  const h = hydrants.find(function(x) { return x.id === id; });
  if (!h) return;
  const label = normalizeCode(h.code) || ('#' + id);
  if (!confirm('Удалить гидрант ' + label + '? Это действие необратимо.')) return;

  showLoading(true);
  try {
    hydrants = hydrants.filter(function(x) { return x.id !== id; });
    await saveData('Delete hydrant ' + label);
    renderAllMarkers();
    renderList();
    closeModal();
  } catch (err) {
    console.error(err);
    alert('Ошибка удаления: ' + err.message);
  } finally {
    showLoading(false);
  }
};

document.getElementById('snow-reset-btn').onclick = async function() {
  if (!confirm('Выпал снег. Сбросить отметку «Почищен от снега» у ВСЕХ гидрантов?')) return;
  showLoading(true);
  const backup = hydrants.map(function(h) { return Object.assign({}, h); });
  try {
    hydrants.forEach(function(h) { h.snow_cleared = false; });
    await saveData('Snow fell: reset all snow_cleared flags');
    renderAllMarkers();
    renderList();
    alert('Отметки «почищен» сброшены у всех гидрантов.');
  } catch (err) {
    hydrants = backup;
    console.error(err);
    alert('Ошибка сброса: ' + err.message);
  } finally {
    showLoading(false);
  }
};

document.getElementById('login-form').onsubmit = async function(e) {
  e.preventDefault();
  const login = document.getElementById('login-user').value.trim().toLowerCase();
  const password = document.getElementById('login-password').value;
  const errBox = document.getElementById('login-error');
  errBox.textContent = '';

  const user = CONFIG.USERS[login];
  if (!user || user.password !== password) {
    errBox.textContent = 'Неверный логин или пароль';
    return;
  }
  currentUser = { login: login, role: user.role, name: user.name };
  localStorage.setItem('hydrants_user', JSON.stringify(currentUser));
  showApp();
};

document.getElementById('logout-btn').onclick = function() {
  localStorage.removeItem('hydrants_user');
  location.reload();
};

function showApp() {
  document.getElementById('login-screen').classList.add('hidden');
  document.getElementById('app-screen').classList.remove('hidden');
  if (currentUser.role === 'boss') {
    document.getElementById('snow-reset-btn').classList.remove('hidden');
  }
  initApp();
}

function showLoading(show) {
  let el = document.getElementById('loading');
  if (!el) {
    el = document.createElement('div');
    el.id = 'loading';
    el.className = 'loading';
    el.textContent = 'Загрузка...';
    document.body.appendChild(el);
  }
  el.classList.toggle('hidden', !show);
}

async function initApp() {
  showLoading(true);
  try {
    await loadData();
    await initMap();
    renderList();
    if (hydrants.length && map) {
      const lons = hydrants.map(function(h) { return h.lon; });
      const lats = hydrants.map(function(h) { return h.lat; });
      map.setLocation({
        bounds: [
          [Math.min.apply(null, lons), Math.min.apply(null, lats)],
          [Math.max.apply(null, lons), Math.max.apply(null, lats)]
        ]
      });
    }
  } catch (e) {
    console.error(e);
    alert('Ошибка запуска: ' + e.message);
  } finally {
    showLoading(false);
  }
}

const savedUser = localStorage.getItem('hydrants_user');
if (savedUser) {
  try {
    currentUser = JSON.parse(savedUser);
    showApp();
  } catch (_) {}
}
