// ===== State =====
let inventory = [];
let wishlist = [];
let filterText = '';
let sortBy = 'date_added';
let viewMode = 'grid';
let wishlistFilterText = '';
let wishlistSortBy = 'exit_date';
let wishlistViewMode = 'grid';
let addTarget = 'collection'; // 'collection' | 'wishlist'
let scannerActive = false;
let html5QrCode = null;
let searchResults = [];
let selectedResultSetNum = null;
let pendingImageUrl = null;  // auto-loaded image URL from Rebrickable
let useAutoImageFlag = false;
let pendingRetired = null;
let pendingExitDate = null;
let editingId = null;
let toastTimer = null;

// ===== Toast =====
function toast(msg, duration = 3000) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), duration);
}

// ===== Tab Navigation =====
function switchTab(tab) {
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.getElementById(`tab-${tab}`).classList.add('active');
  document.querySelector(`[data-tab="${tab}"]`).classList.add('active');
}

// ===== API Helper =====
async function apiFetch(method, path, body) {
  const opts = { method, headers: {} };
  if (body instanceof FormData) {
    opts.body = body;
  } else if (body) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || res.statusText);
  }
  return res.json();
}

// ===== Collection Loading & Rendering =====
async function loadInventory() {
  try {
    inventory = await apiFetch('GET', '/api/inventory');
    renderCollection();
    updateCount();
  } catch (e) {
    toast(`Failed to load inventory: ${e.message}`);
  }
}

async function loadWishlist() {
  try {
    wishlist = await apiFetch('GET', '/api/wishlist');
    renderWishlist();
    updateWishlistCount();
  } catch (e) {
    toast(`Failed to load wishlist: ${e.message}`);
  }
}

function updateWishlistCount() {
  const cnt = document.getElementById('wishlist-count');
  cnt.textContent = wishlist.length;
  cnt.style.display = wishlist.length > 0 ? '' : 'none';
}

function updateCount() {
  const cnt = document.getElementById('collection-count');
  const total = inventory.reduce((s, i) => s + i.quantity, 0);
  cnt.textContent = total;
  cnt.style.display = total > 0 ? '' : 'none';
}

function getFilteredSorted() {
  let items = [...inventory];
  if (filterText) {
    const q = filterText.toLowerCase();
    items = items.filter(i =>
      i.name.toLowerCase().includes(q) ||
      i.set_number.toLowerCase().includes(q) ||
      (i.theme || '').toLowerCase().includes(q) ||
      (i.notes || '').toLowerCase().includes(q)
    );
  }
  items.sort((a, b) => {
    switch (sortBy) {
      case 'name':      return a.name.localeCompare(b.name);
      case 'year':      return (b.year || 0) - (a.year || 0);
      case 'pieces':    return (b.piece_count || 0) - (a.piece_count || 0);
      case 'set_num':   return a.set_number.localeCompare(b.set_number);
      default:          return new Date(b.date_added) - new Date(a.date_added);
    }
  });
  return items;
}

function renderCollection() {
  const grid = document.getElementById('collection-grid');
  const items = getFilteredSorted();

  if (!items.length) {
    const msg = filterText
      ? `<div class="empty"><div class="empty-icon">🔍</div><p>No sets match "${filterText}"</p></div>`
      : `<div class="empty"><div class="empty-icon">🧱</div><p>No sets yet — add some from the Add Set tab!</p></div>`;
    grid.innerHTML = msg;
    return;
  }

  grid.innerHTML = items.map(s => makeSetCard(s)).join('');
}

function condClass(cond) {
  const map = {
    sealed: 'cond-sealed', complete: 'cond-complete', built: 'cond-built',
    display: 'cond-display', incomplete: 'cond-incomplete', parts: 'cond-parts'
  };
  return map[cond] || 'cond-complete';
}

function condLabel(cond) {
  const map = {
    sealed: 'Sealed', complete: 'Complete', built: 'Built',
    display: 'Display', incomplete: 'Incomplete', parts: 'Parts Only'
  };
  return map[cond] || cond;
}

function makeSetCard(set) {
  const imgSrc = set.image_path ? `/uploads/${set.image_path}` : null;
  const imgHtml = imgSrc
    ? `<img src="${imgSrc}" alt="${escHtml(set.name)}" loading="lazy">`
    : '🧱';

  const metaParts = [];
  if (set.theme) metaParts.push(`<span class="card-meta-item">${escHtml(set.theme)}</span>`);
  if (set.year)  metaParts.push(`<span class="card-meta-item">📅 ${set.year}</span>`);
  if (set.piece_count) metaParts.push(`<span class="card-meta-item">🧱 ${set.piece_count.toLocaleString()}</span>`);
  if (set.minifig_count) metaParts.push(`<span class="card-meta-item">👷 ${set.minifig_count}</span>`);

  const qtyBadge = set.quantity > 1
    ? `<span class="qty-badge" title="Quantity">×${set.quantity}</span>`
    : '';

  const isRows = viewMode === 'rows';

  return `
    <div class="card" data-id="${set.id}">
      <div class="card-img">${imgHtml}</div>
      <div class="card-body">
        <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:6px;">
          <div class="card-name">${escHtml(set.name)}</div>
          ${qtyBadge}
        </div>
        <div class="card-set-number">${escHtml(set.set_number)}</div>
        ${metaParts.length ? `<div class="card-meta">${metaParts.join('')}</div>` : ''}
        <span class="condition-badge ${condClass(set.condition)}">${condLabel(set.condition)}</span>
        ${set.retired ? '<span class="condition-badge cond-retired">Retired</span>' : (set.exit_date ? `<span class="condition-badge cond-exits" title="Expected retirement date">Retires ${escHtml(fmtExitDate(set.exit_date))}</span>` : '')}
      </div>
      <div class="card-actions">
        ${isRows
          ? `<button class="btn btn-ghost btn-sm icon-btn" onclick="openEditModal(${set.id})" title="Edit">✏️</button>
             <button class="btn btn-danger btn-sm icon-btn" onclick="deleteSet(${set.id})" title="Remove">🗑️</button>`
          : `<button class="btn btn-ghost btn-sm" onclick="openEditModal(${set.id})">✏️ Edit</button>
             <button class="btn btn-danger btn-sm" onclick="deleteSet(${set.id})">🗑️ Remove</button>`}
      </div>
    </div>`;
}

function fmtExitDate(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function exitUrgency(exitDateStr, retired) {
  if (retired) return { label: 'Retired', cls: 'urgency-retired', banner: true };
  if (!exitDateStr) return null;
  const days = Math.ceil((new Date(exitDateStr) - new Date()) / 86400000);
  if (days <= 0)   return { label: 'Retired', cls: 'urgency-retired', banner: true };
  if (days <= 90)  return { label: `Retires in ${days} day${days === 1 ? '' : 's'} — buy soon!`, cls: 'urgency-urgent', banner: true };
  if (days <= 365) return { label: `Retires ${fmtExitDate(exitDateStr)}`, cls: 'urgency-warning', banner: true };
  return { label: `Retires ${fmtExitDate(exitDateStr)}`, cls: 'urgency-normal', banner: false };
}

function getWishlistFilteredSorted() {
  let items = [...wishlist];
  if (wishlistFilterText) {
    const q = wishlistFilterText.toLowerCase();
    items = items.filter(i =>
      i.name.toLowerCase().includes(q) ||
      i.set_number.toLowerCase().includes(q) ||
      (i.theme || '').toLowerCase().includes(q) ||
      (i.notes || '').toLowerCase().includes(q)
    );
  }
  items.sort((a, b) => {
    switch (wishlistSortBy) {
      case 'name':     return a.name.localeCompare(b.name);
      case 'year':     return (b.year || 0) - (a.year || 0);
      case 'pieces':   return (b.piece_count || 0) - (a.piece_count || 0);
      case 'set_num':  return a.set_number.localeCompare(b.set_number);
      default: { // exit_date: soonest first, nulls last
        if (!a.exit_date && !b.exit_date) return 0;
        if (!a.exit_date) return 1;
        if (!b.exit_date) return -1;
        return a.exit_date.localeCompare(b.exit_date);
      }
    }
  });
  return items;
}

function isInCollection(setNumber) {
  return inventory.some(i => i.set_number === setNumber);
}

function makeWishlistCard(set) {
  const imgSrc = set.image_path ? `/uploads/${set.image_path}` : null;
  const imgHtml = imgSrc
    ? `<img src="${imgSrc}" alt="${escHtml(set.name)}" loading="lazy">`
    : '🧱';

  const urgency = exitUrgency(set.exit_date, set.retired);
  const urgencyHtml = urgency
    ? `<div class="wishlist-urgency ${urgency.cls}">${escHtml(urgency.label)}</div>`
    : '<div class="wishlist-urgency urgency-unknown">No retirement date known</div>';

  const ownedBadge = isInCollection(set.set_number)
    ? '<div class="owned-badge">✓ Already in your collection</div>'
    : '';

  const metaParts = [];
  if (set.theme) metaParts.push(`<span class="card-meta-item">${escHtml(set.theme)}</span>`);
  if (set.year)  metaParts.push(`<span class="card-meta-item">📅 ${set.year}</span>`);
  if (set.piece_count) metaParts.push(`<span class="card-meta-item">🧱 ${set.piece_count.toLocaleString()}</span>`);
  if (set.minifig_count) metaParts.push(`<span class="card-meta-item">👷 ${set.minifig_count}</span>`);

  const isRows = wishlistViewMode === 'rows';

  if (isRows) {
    return `
      <div class="card card-rows-wl" data-id="${set.id}">
        <div class="card-img">${imgHtml}</div>
        <div class="card-body">
          <div class="card-name">${escHtml(set.name)}</div>
          <div class="card-set-number">${escHtml(set.set_number)}</div>
          ${urgencyHtml}
          ${ownedBadge}
        </div>
        <div class="card-actions">
          <button class="btn btn-primary btn-sm" onclick="moveToCollection(${set.id})">🧱 Move</button>
          <button class="btn btn-ghost btn-sm icon-btn" onclick="openEditModal(${set.id})" title="Edit">✏️</button>
          <button class="btn btn-danger btn-sm icon-btn" onclick="removeWishlistItem(${set.id})" title="Remove">🗑️</button>
        </div>
      </div>`;
  }

  return `
    <div class="card" data-id="${set.id}">
      <div class="card-img">${imgHtml}</div>
      <div class="card-body">
        <div class="card-name">${escHtml(set.name)}</div>
        <div class="card-set-number">${escHtml(set.set_number)}</div>
        ${metaParts.length ? `<div class="card-meta">${metaParts.join('')}</div>` : ''}
        ${urgencyHtml}
        ${ownedBadge}
      </div>
      <div class="card-actions">
        <button class="btn btn-primary btn-sm" onclick="moveToCollection(${set.id})">🧱 Move to Collection</button>
        <button class="btn btn-ghost btn-sm icon-btn" onclick="openEditModal(${set.id})" title="Edit">✏️</button>
        <button class="btn btn-danger btn-sm icon-btn" onclick="removeWishlistItem(${set.id})" title="Remove">🗑️</button>
      </div>
    </div>`;
}

function renderWishlist() {
  const grid = document.getElementById('wishlist-grid');
  const items = getWishlistFilteredSorted();
  if (!items.length) {
    const msg = wishlistFilterText
      ? `<div class="empty"><div class="empty-icon">🔍</div><p>No sets match "${wishlistFilterText}"</p></div>`
      : `<div class="empty"><div class="empty-icon">⭐</div><p>Your wishlist is empty — add sets from the Add tab!</p></div>`;
    grid.innerHTML = msg;
    return;
  }
  grid.innerHTML = items.map(s => makeWishlistCard(s)).join('');
}

function setWishlistFilter(q) {
  wishlistFilterText = q;
  renderWishlist();
}

function setWishlistSort(s) {
  wishlistSortBy = s;
  localStorage.setItem('brickbank_wl_sort', s);
  renderWishlist();
}

function setWishlistView(v) {
  wishlistViewMode = v;
  document.querySelectorAll('[id^="wl-view-btn-"]').forEach(b => b.classList.remove('active'));
  document.getElementById(`wl-view-btn-${v}`).classList.add('active');
  const grid = document.getElementById('wishlist-grid');
  grid.classList.remove('grid-compact', 'grid-rows');
  if (v === 'compact') grid.classList.add('grid-compact');
  if (v === 'rows')    grid.classList.add('grid-rows');
  renderWishlist();
  localStorage.setItem('brickbank_wl_view', v);
}

async function moveToCollection(id) {
  const item = wishlist.find(i => i.id === id);
  if (!item) return;

  const existing = inventory.find(i => i.set_number === item.set_number);
  if (existing) {
    if (!confirm(`You already have "${existing.name}" ×${existing.quantity} in your collection. Add to quantity instead?`)) return;
    try {
      const fd = new FormData();
      fd.append('quantity', existing.quantity + 1);
      const updated = await apiFetch('PATCH', `/api/inventory/${existing.id}`, fd);
      const idx = inventory.findIndex(i => i.id === existing.id);
      if (idx >= 0) inventory[idx] = updated;
      await apiFetch('DELETE', `/api/inventory/${id}`);
      wishlist = wishlist.filter(i => i.id !== id);
      renderCollection();
      renderWishlist();
      updateCount();
      updateWishlistCount();
      toast(`Quantity updated: "${updated.name}" ×${updated.quantity}`);
    } catch (e) {
      toast(`Error: ${e.message}`);
    }
    return;
  }

  try {
    const updated = await apiFetch('POST', `/api/inventory/${id}/move-to-collection`);
    wishlist = wishlist.filter(i => i.id !== id);
    inventory.unshift(updated);
    renderWishlist();
    renderCollection();
    updateCount();
    updateWishlistCount();
    toast(`"${updated.name}" moved to collection`);
  } catch (e) {
    toast(`Error: ${e.message}`);
  }
}

async function removeWishlistItem(id) {
  const item = wishlist.find(i => i.id === id);
  if (!item) return;
  try {
    await apiFetch('DELETE', `/api/inventory/${id}`);
    wishlist = wishlist.filter(i => i.id !== id);
    renderWishlist();
    updateWishlistCount();
    toast(`"${item.name}" removed from wishlist`);
  } catch (e) {
    toast(`Error: ${e.message}`);
  }
}

// ===== Add target toggle =====
function setAddTarget(target) {
  addTarget = target;
  document.getElementById('target-collection').classList.toggle('active', target === 'collection');
  document.getElementById('target-wishlist').classList.toggle('active', target === 'wishlist');
  document.getElementById('add-target').value = target;
  const btn = document.getElementById('add-submit-btn');
  if (btn) btn.textContent = target === 'wishlist' ? '⭐ Add to Wishlist' : '🧱 Add to Collection';
}

function escHtml(str) {
  return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function setFilter(q) {
  filterText = q;
  renderCollection();
}

function setSort(s) {
  sortBy = s;
  renderCollection();
}

function setView(v) {
  viewMode = v;
  document.querySelectorAll('.view-btn').forEach(b => b.classList.remove('active'));
  document.getElementById(`view-btn-${v}`).classList.add('active');
  const grid = document.getElementById('collection-grid');
  grid.classList.remove('grid-compact', 'grid-rows');
  if (v === 'compact') grid.classList.add('grid-compact');
  if (v === 'rows')    grid.classList.add('grid-rows');
  renderCollection();
  localStorage.setItem('brickbank_view', v);
}

// ===== Delete =====
async function deleteSet(id) {
  try {
    const res = await apiFetch('DELETE', `/api/inventory/${id}`);
    if (res.quantity > 0) {
      const idx = inventory.findIndex(i => i.id === id);
      if (idx >= 0) inventory[idx].quantity = res.quantity;
      toast('Quantity decreased');
    } else {
      inventory = inventory.filter(i => i.id !== id);
      toast('Set removed from collection');
    }
    renderCollection();
    updateCount();
  } catch (e) {
    toast(`Error: ${e.message}`);
  }
}

// ===== Edit Modal =====
function openEditModal(id) {
  const set = inventory.find(i => i.id === id) || wishlist.find(i => i.id === id);
  if (!set) return;
  editingId = id;

  document.getElementById('edit-set-number').value = set.set_number;
  document.getElementById('edit-name').value = set.name;
  document.getElementById('edit-theme').value = set.theme || '';
  document.getElementById('edit-year').value = set.year || '';
  document.getElementById('edit-pieces').value = set.piece_count || '';
  document.getElementById('edit-minifigs').value = set.minifig_count || '';
  document.getElementById('edit-condition').value = set.condition;
  document.getElementById('edit-quantity').value = set.quantity;
  document.getElementById('edit-notes').value = set.notes || '';

  const imgWrap = document.getElementById('edit-current-img-wrap');
  const imgEl = document.getElementById('edit-current-img-el');
  if (set.image_path) {
    imgEl.src = `/uploads/${set.image_path}`;
    imgWrap.style.display = '';
  } else {
    imgWrap.style.display = 'none';
  }

  clearEditImage();
  updateEditRetirementInfo(set);
  document.getElementById('edit-modal').style.display = 'flex';
}

function updateEditRetirementInfo(set) {
  const el = document.getElementById('edit-retirement-info');
  if (set.retired) {
    el.textContent = 'Retired';
    el.className = 'edit-retirement-info retired';
    el.style.display = '';
  } else if (set.exit_date) {
    el.textContent = `Retires ${fmtExitDate(set.exit_date)}`;
    el.className = 'edit-retirement-info exits';
    el.style.display = '';
  } else {
    el.style.display = 'none';
  }
}

function closeEditModal() {
  document.getElementById('edit-modal').style.display = 'none';
  editingId = null;
}

async function refreshSetMeta() {
  if (!editingId) return;
  const btn = document.getElementById('edit-refresh-btn');
  btn.disabled = true;
  btn.textContent = '↻ Refreshing…';
  try {
    const updated = await apiFetch('POST', `/api/inventory/${editingId}/refresh`);
    const idx = inventory.findIndex(i => i.id === editingId);
    if (idx >= 0) inventory[idx] = updated;
    renderCollection();
    updateEditRetirementInfo(updated);
    toast('Retirement data updated');
  } catch (e) {
    toast(`Refresh failed: ${e.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '↻ Refresh';
  }
}

function handleEditModalOverlayClick(e) {
  if (e.target === document.getElementById('edit-modal')) closeEditModal();
}

async function saveEdit() {
  if (!editingId) return;
  const btn = document.getElementById('edit-save-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Saving…';

  try {
    const fd = new FormData();
    fd.append('set_number', document.getElementById('edit-set-number').value.trim());
    fd.append('name', document.getElementById('edit-name').value.trim());
    fd.append('theme', document.getElementById('edit-theme').value.trim());
    const year = document.getElementById('edit-year').value;
    if (year) fd.append('year', year);
    const pieces = document.getElementById('edit-pieces').value;
    if (pieces) fd.append('piece_count', pieces);
    const minifigs = document.getElementById('edit-minifigs').value;
    if (minifigs) fd.append('minifig_count', minifigs);
    fd.append('condition', document.getElementById('edit-condition').value);
    fd.append('quantity', document.getElementById('edit-quantity').value);
    fd.append('notes', document.getElementById('edit-notes').value);
    const imgFile = document.getElementById('edit-image-input').files[0];
    if (imgFile) fd.append('image', imgFile);

    const updated = await apiFetch('PATCH', `/api/inventory/${editingId}`, fd);
    const invIdx = inventory.findIndex(i => i.id === editingId);
    const wlIdx  = wishlist.findIndex(i => i.id === editingId);
    if (invIdx >= 0) inventory[invIdx] = updated;
    if (wlIdx >= 0)  wishlist[wlIdx]   = updated;
    renderCollection();
    renderWishlist();
    closeEditModal();
    toast('Set updated');
  } catch (e) {
    toast(`Error: ${e.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save Changes';
  }
}

// Edit image
function clearEditImage() {
  document.getElementById('edit-image-input').value = '';
  document.getElementById('edit-upload-preview').style.display = 'none';
  document.getElementById('edit-preview-img').src = '';
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('edit-image-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      document.getElementById('edit-preview-img').src = ev.target.result;
      document.getElementById('edit-upload-preview').style.display = '';
    };
    reader.readAsDataURL(file);
  });
});

// ===== Scanner =====
async function toggleScanner() {
  if (scannerActive) {
    await stopScanner();
  } else {
    await startScanner();
  }
}

async function startScanner() {
  const container = document.getElementById('scanner-container');
  const btn = document.getElementById('scan-btn');
  container.style.display = 'block';
  btn.textContent = '⏹️ Stop Scanner';
  scannerActive = true;

  try {
    html5QrCode = new Html5Qrcode('reader');
    const formats = [
      Html5QrcodeSupportedFormats.EAN_13,
      Html5QrcodeSupportedFormats.EAN_8,
      Html5QrcodeSupportedFormats.UPC_A,
      Html5QrcodeSupportedFormats.UPC_E,
      Html5QrcodeSupportedFormats.CODE_128,
      Html5QrcodeSupportedFormats.CODE_39,
    ];
    await html5QrCode.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: { width: 280, height: 120 }, formatsToSupport: formats },
      onBarcodeScanned,
      () => {}  // silence frame-level errors
    );
  } catch (e) {
    container.style.display = 'none';
    btn.textContent = '📷 Scan Barcode';
    scannerActive = false;
    toast(`Camera error: ${e.message || 'Could not access camera'}`);
  }
}

async function stopScanner() {
  const container = document.getElementById('scanner-container');
  const btn = document.getElementById('scan-btn');
  if (html5QrCode) {
    try {
      await html5QrCode.stop();
      html5QrCode.clear();
    } catch (_) {}
    html5QrCode = null;
  }
  container.style.display = 'none';
  btn.textContent = '📷 Scan Barcode';
  scannerActive = false;
}

async function onBarcodeScanned(code) {
  await stopScanner();

  const resultEl = document.getElementById('scanner-result');
  document.getElementById('scanner-result-code').textContent = code;
  resultEl.classList.add('visible');

  // EAN-13, EAN-8, UPC-A are product barcodes — need barcode→set lookup
  const isProductBarcode = /^\d{8}$|^\d{12}$|^\d{13}$/.test(code);

  if (isProductBarcode) {
    toast('Barcode scanned — looking up set…');
    try {
      const data = await apiFetch('GET', `/api/lookup/barcode?code=${encodeURIComponent(code)}`);
      // Barcode resolved to a set number — now look up full details
      document.getElementById('set-search-input').value = data.set_num;
      selectResult(data);
      toast(`Found: ${data.name}`);
    } catch (e) {
      if (e.message.includes('not configured')) {
        toast('Add BRICKSET_API_KEY to .env to enable barcode lookup. Enter set number manually.');
      } else if (e.message.includes('No set found')) {
        toast('Barcode not found. Enter the set number printed on the box.');
      } else {
        toast(`Barcode lookup failed: ${e.message}`);
      }
      // Leave the input empty so user can type the set number
      document.getElementById('set-search-input').value = '';
      document.getElementById('set-search-input').focus();
    }
  } else {
    // Looks like a set number or other code — search directly
    document.getElementById('set-search-input').value = code;
    toast(`Scanned: ${code}`);
    doSearch();
  }
}

// ===== Lookup / Search =====
function handleSearchKeydown(e) {
  if (e.key === 'Enter') { e.preventDefault(); doSearch(); }
}

async function doSearch() {
  const query = document.getElementById('set-search-input').value.trim();
  if (!query) return;

  const btn = document.getElementById('search-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner" style="border-top-color:white;"></span>';

  try {
    // Try direct set number lookup first (fast, exact)
    const isSetNum = /^\d{3,}-?\d*$/.test(query);
    if (isSetNum) {
      try {
        const data = await apiFetch('GET', `/api/lookup/set?set_num=${encodeURIComponent(query)}`);
        showSearchResults([{
          set_num: data.set_num,
          name: data.name,
          year: data.year,
          theme: data.theme,
          num_parts: data.num_parts,
          image_url: data.image_url,
        }], 1);
        // Auto-select if exactly one result
        selectResult({
          set_num: data.set_num,
          name: data.name,
          year: data.year,
          theme: data.theme,
          num_parts: data.num_parts,
          num_minifigs: data.num_minifigs,
          image_url: data.image_url,
          retired: data.retired,
          exit_date: data.exit_date,
        });
        return;
      } catch (e) {
        // Fall through to search if set num lookup fails
      }
    }

    // General search
    const data = await apiFetch('GET', `/api/lookup/search?q=${encodeURIComponent(query)}`);
    showSearchResults(data.results, data.count);
    if (data.results.length === 0) {
      toast('No sets found. Try the set number (e.g. 75192) or a different name.');
    }
  } catch (e) {
    if (e.message.includes('not configured')) {
      toast('Rebrickable API key not configured — add REBRICKABLE_API_KEY to .env');
    } else {
      toast(`Lookup failed: ${e.message}`);
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Look Up';
  }
}

function showSearchResults(results, total) {
  const section = document.getElementById('search-results-section');
  const grid = document.getElementById('search-results-grid');
  const countEl = document.getElementById('result-count');

  searchResults = results;

  if (!results.length) {
    section.classList.remove('visible');
    return;
  }

  countEl.textContent = total > results.length
    ? `(showing ${results.length} of ${total})`
    : `(${results.length})`;

  grid.innerHTML = results.map((r, idx) => {
    const imgHtml = r.image_url
      ? `<img src="${escHtml(r.image_url)}" alt="${escHtml(r.name)}" loading="lazy">`
      : '🧱';
    const meta = [r.year, r.num_parts ? `${r.num_parts.toLocaleString()} pcs` : null]
      .filter(Boolean).join(' · ');
    return `
      <div class="result-card" data-idx="${idx}" onclick="selectResult(searchResults[${idx}])" id="result-${idx}">
        <div class="result-card-img">${imgHtml}</div>
        <div class="result-card-body">
          <div class="result-card-name">${escHtml(r.name)}</div>
          <div class="result-card-meta">${escHtml(r.set_num || '')}${meta ? ' · ' + escHtml(meta) : ''}</div>
        </div>
      </div>`;
  }).join('');

  section.classList.add('visible');
}

function selectResult(setData) {
  selectedResultSetNum = setData.set_num;

  // Highlight selected card
  document.querySelectorAll('.result-card').forEach(c => c.classList.remove('selected'));
  const cards = document.querySelectorAll('.result-card');
  searchResults.forEach((r, i) => {
    if (r.set_num === setData.set_num) {
      cards[i]?.classList.add('selected');
    }
  });

  fillFormFromSet(setData);
}

function clearSearch() {
  document.getElementById('search-results-section').classList.remove('visible');
  document.getElementById('search-results-grid').innerHTML = '';
  document.getElementById('scanner-result').classList.remove('visible');
  searchResults = [];
  selectedResultSetNum = null;
}

// ===== Add Form =====
function fillFormFromSet(data) {
  document.getElementById('add-set-number').value = data.set_num || '';
  document.getElementById('add-name').value = data.name || '';
  document.getElementById('add-theme').value = data.theme || '';
  document.getElementById('add-year').value = data.year || '';
  document.getElementById('add-pieces').value = data.num_parts || '';
  document.getElementById('add-minifigs').value = data.num_minifigs || '';

  // Auto-use image if available; user can clear with the X button
  pendingImageUrl = data.image_url || null;
  useAutoImageFlag = false;
  pendingRetired = data.retired ?? null;
  pendingExitDate = data.exit_date ?? null;
  document.getElementById('auto-image-row').classList.remove('visible');
  if (pendingImageUrl) {
    useAutoImage();
  } else {
    clearUploadPreview();
  }

  // Show the form
  const formCard = document.getElementById('add-form-card');
  formCard.style.display = '';
  document.getElementById('add-form-title').textContent = `Add "${data.name || 'Set'}"`;
  formCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function useAutoImage() {
  useAutoImageFlag = true;
  const autoRow = document.getElementById('auto-image-row');
  autoRow.classList.remove('visible');
  // Show the image in the upload preview as confirmation
  if (pendingImageUrl) {
    document.getElementById('preview-img').src = pendingImageUrl;
    document.getElementById('upload-preview').style.display = '';
  }
  toast('Auto-loaded photo will be used');
}

function dismissAutoImage() {
  useAutoImageFlag = false;
  pendingImageUrl = null;
  document.getElementById('auto-image-row').classList.remove('visible');
}

async function submitAddForm(e) {
  e.preventDefault();

  const setNumber = document.getElementById('add-set-number').value.trim();
  const condition = document.getElementById('add-condition').value;

  if (addTarget === 'collection') {
    // Duplicate in collection: same set + condition → offer to increment qty
    const existing = inventory.find(i => i.set_number === setNumber && i.condition === condition);
    if (existing) {
      if (!confirm(`You already have "${existing.name}" (${condLabel(condition)}) ×${existing.quantity} in your collection. Add another?`)) return;
      try {
        const fd = new FormData();
        fd.append('quantity', existing.quantity + 1);
        const updated = await apiFetch('PATCH', `/api/inventory/${existing.id}`, fd);
        const idx = inventory.findIndex(i => i.id === existing.id);
        if (idx >= 0) inventory[idx] = updated;
        renderCollection();
        updateCount();
        resetAddForm();
        toast(`Quantity updated: "${updated.name}" ×${updated.quantity}`);
        switchTab('collection');
      } catch (err) {
        toast(`Error: ${err.message}`);
      }
      return;
    }

    // On wishlist → offer to move it instead of adding a separate entry
    const wishlistMatch = wishlist.find(i => i.set_number === setNumber);
    if (wishlistMatch) {
      if (confirm(`"${wishlistMatch.name}" is already on your wishlist. Move it to your collection instead?`)) {
        await moveToCollection(wishlistMatch.id);
        resetAddForm();
        return;
      }
    }
  }

  if (addTarget === 'wishlist') {
    // Already in collection → warn before adding to wishlist
    const collectionMatch = inventory.find(i => i.set_number === setNumber);
    if (collectionMatch) {
      if (!confirm(`You already have "${collectionMatch.name}" (×${collectionMatch.quantity}) in your collection. Add to wishlist anyway?`)) return;
    }
  }

  const btn = document.getElementById('add-submit-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> Adding…';

  try {
    const fd = new FormData();
    fd.append('set_number', setNumber);
    fd.append('name', document.getElementById('add-name').value.trim());
    fd.append('theme', document.getElementById('add-theme').value.trim());
    const year = document.getElementById('add-year').value;
    if (year) fd.append('year', year);
    const pieces = document.getElementById('add-pieces').value;
    if (pieces) fd.append('piece_count', pieces);
    const minifigs = document.getElementById('add-minifigs').value;
    if (minifigs) fd.append('minifig_count', minifigs);
    fd.append('condition', condition);
    fd.append('quantity', document.getElementById('add-quantity').value);
    fd.append('notes', document.getElementById('add-notes').value);
    if (pendingRetired !== null) fd.append('retired', pendingRetired);
    if (pendingExitDate !== null) fd.append('exit_date', pendingExitDate);
    fd.append('wishlist', addTarget === 'wishlist');

    // Image: uploaded file takes priority, then auto-loaded URL
    const imgFile = document.getElementById('add-image-input').files[0];
    if (imgFile) {
      fd.append('image', imgFile);
    } else if (useAutoImageFlag && pendingImageUrl) {
      fd.append('image_url', pendingImageUrl);
    }

    const added = await apiFetch('POST', '/api/inventory', fd);
    if (added.wishlist) {
      wishlist.push(added);
      wishlist.sort((a, b) => {
        if (!a.exit_date && !b.exit_date) return 0;
        if (!a.exit_date) return 1;
        if (!b.exit_date) return -1;
        return a.exit_date.localeCompare(b.exit_date);
      });
      renderWishlist();
      updateWishlistCount();
      resetAddForm();
      toast(`"${added.name}" added to wishlist!`);
      switchTab('wishlist');
    } else {
      inventory.unshift(added);
      renderCollection();
      updateCount();
      resetAddForm();
      toast(`"${added.name}" added to collection!`);
      switchTab('collection');
    }
  } catch (e) {
    toast(`Error: ${e.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '🧱 Add to Collection';
  }
}

function resetAddForm() {
  document.getElementById('add-form').reset();
  document.getElementById('add-form-card').style.display = 'none';
  document.getElementById('auto-image-row').classList.remove('visible');
  clearUploadPreview();
  clearSearch();
  pendingImageUrl = null;
  useAutoImageFlag = false;
  pendingRetired = null;
  pendingExitDate = null;
  selectedResultSetNum = null;
  setAddTarget('collection');
}

// ===== Image Upload =====
function clearUploadPreview() {
  document.getElementById('add-image-input').value = '';
  document.getElementById('upload-preview').style.display = 'none';
  document.getElementById('preview-img').src = '';
}

function clearImage() {
  clearUploadPreview();
  // If auto-image was pending, re-show it
  if (pendingImageUrl && !useAutoImageFlag) {
    document.getElementById('auto-image-row').classList.add('visible');
  }
  useAutoImageFlag = false;
}

// ===== Init =====
async function init() {
  // Restore collection view/sort preferences
  const savedView = localStorage.getItem('brickbank_view') || 'grid';
  setView(savedView);
  const savedSort = localStorage.getItem('brickbank_sort') || 'date_added';
  sortBy = savedSort;
  const sortEl = document.getElementById('collection-sort');
  if (sortEl) sortEl.value = savedSort;

  // Restore wishlist view/sort preferences
  const savedWlView = localStorage.getItem('brickbank_wl_view') || 'grid';
  setWishlistView(savedWlView);
  const savedWlSort = localStorage.getItem('brickbank_wl_sort') || 'exit_date';
  wishlistSortBy = savedWlSort;
  const wlSortEl = document.getElementById('wishlist-sort');
  if (wlSortEl) wlSortEl.value = savedWlSort;

  // Check API status
  try {
    const status = await apiFetch('GET', '/api/status');
    if (!status.rebrickable_configured) {
      document.getElementById('api-warning').classList.add('visible');
    }
  } catch (_) {}

  // Load inventory and wishlist
  await Promise.all([loadInventory(), loadWishlist()]);

  // Image file input handler
  document.getElementById('add-image-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    // Dismiss auto-image since user chose their own
    dismissAutoImage();
    const reader = new FileReader();
    reader.onload = (ev) => {
      document.getElementById('preview-img').src = ev.target.result;
      document.getElementById('upload-preview').style.display = '';
    };
    reader.readAsDataURL(file);
  });

  // Drag and drop on upload area
  const uploadArea = document.getElementById('upload-area');
  uploadArea.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadArea.classList.add('drag-over');
  });
  uploadArea.addEventListener('dragleave', () => uploadArea.classList.remove('drag-over'));
  uploadArea.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadArea.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (!file || !file.type.startsWith('image/')) return;
    const dt = new DataTransfer();
    dt.items.add(file);
    document.getElementById('add-image-input').files = dt.files;
    document.getElementById('add-image-input').dispatchEvent(new Event('change'));
  });

  // Sort persistence
  document.getElementById('collection-sort').addEventListener('change', (e) => {
    localStorage.setItem('brickbank_sort', e.target.value);
  });

  // Search input — show form button if user types set num pattern manually
  document.getElementById('set-search-input').addEventListener('keydown', handleSearchKeydown);
}

document.addEventListener('DOMContentLoaded', init);
