/***** STATE *****/
const state = {
  authUser: null,
  role: 'lab',            // 'lab' | 'central'
  labId: 'LAB-E203',
  route: '#/dashboard',
  data: {
    itemTypes: [
      { id: 'type-LAP', name: 'Laptop' },
      { id: 'type-OSC', name: 'Oscilloscope' },
      { id: 'type-PSU', name: 'Power Supply' }
    ],
    items: [], loans: [], labRequests: [], shipments: [],
    labs: []
  }
};


// lưu danh sách phiếu báo hỏng
state.data.repairs = state.data.repairs || [];

// ==== imgbb config ====
const IMGBB_API_KEY = "3a64577a183050c0486922bd0ee90e3f";   // 🔥 key thật của bạn


// Thêm sau khối const state = { ... } hiện có:
state.importBatch = {
  step: 1,           // bước đang ở trong wizard import
  rawLines: [],      // dữ liệu đọc từ Excel, mỗi dòng = 1 asset group
  expandedItems: []  // sau này step 2 sẽ bung từng thiết bị lẻ
};

state.ui = state.ui || {};
state.ui.shipGroupsOpen = state.ui.shipGroupsOpen || { 'ship-1': false, 'ship-2': false, 'ship-3': false };


state.ui = state.ui || {};
state.ui.labRequestCart = state.ui.labRequestCart || [];  // mỗi phần tử: {groupKey, name, qty}


state.data.activities = state.data.activities || [];
state.ui = state.ui || { activityFilter: 'all' };
try {
  const cache = JSON.parse(localStorage.getItem('ef_activities') || '[]');
  if (Array.isArray(cache)) state.data.activities = cache;
} catch { }
state.ui = state.ui || {};
state.ui.pendingSerial = state.ui.pendingSerial || '';
state.ui.centralStockGroup = state.ui.centralStockGroup || null;

state.ui.pendingReturnSerial = state.ui.pendingReturnSerial || '';
state.ui.scanTarget = state.ui.scanTarget || 'auto'; // 'loan' | 'return' | 'auto'


// ===== Activity pagination state =====
state.ui = state.ui || {};
state.ui.activityPage = state.ui.activityPage || { lab: 1, central: 1 };
state.ui.activityPageSize = state.ui.activityPageSize || 6; // số dòng mỗi trang

// ===== Lab inventory filter =====
state.ui = state.ui || {};
state.ui.labInvGroup = state.ui.labInvGroup || ''; // dạng "asset_code||asset_name" hoặc '' = tất cả
state.ui.labInvSearch = state.ui.labInvSearch || '';
state.ui.labInvPage = state.ui.labInvPage || 1;
state.ui.labInvPageSize = 10;   // mỗi trang 10 dòng, đổi nếu thích

// ===== Receive checklist state =====
state.ui = state.ui || {};
state.ui.receiveChecks = state.ui.receiveChecks || {};

// Load từ localStorage nếu có
try {
  const cache = JSON.parse(localStorage.getItem('receiveChecks') || '{}');
  if (cache && typeof cache === 'object') {
    state.ui.receiveChecks = cache;
  }
} catch (e) {
  console.warn("Không load được receiveChecks:", e);
}


function initReceiveChecklist(shp) {
  if (!shp) return;
  const map = state.ui.receiveChecks[shp.id] || {};
  (shp.item_ids || []).forEach(id => { if (!(id in map)) map[id] = null; });
  state.ui.receiveChecks[shp.id] = map;
}
function markReceive(shipmentId, itemId, val) {
  state.ui.receiveChecks[shipmentId] = state.ui.receiveChecks[shipmentId] || {};
  state.ui.receiveChecks[shipmentId][itemId] = val; // 'ok' | 'bad' | null
  renderPage();
}
function resetReceiveChecklist(shipmentId) {
  const map = state.ui.receiveChecks[shipmentId] || {};
  Object.keys(map).forEach(k => map[k] = null);
  renderPage();
}
function getReceiveProgress(shp) {
  const checks = state.ui.receiveChecks[shp.id] || {};
  const ids = shp.item_ids || [];
  const total = ids.length;
  const ok = ids.filter(id => checks[id] === 'ok').length;
  const bad = ids.filter(id => checks[id] === 'bad').length;
  const allOk = total > 0 && ok === total;
  return { total, ok, bad, allOk };
}
function getReceiveArrays(shp) {
  // đảm bảo state.ui.receiveChecks tồn tại
  const checked = (state.ui?.receiveChecks?.[shp.id]) || {};

  // lọc danh sách item ✓ (ok) và ✗ (bad)
  const goodIds = Object.keys(checked).filter(k => checked[k] === 'ok');
  const badIds = Object.keys(checked).filter(k => checked[k] === 'bad');

  return { goodIds, badIds };
}








/***** HELPERS *****/

function getShipmentHandleState(shp) {
  if (!shp || !Array.isArray(shp.item_ids)) return 'none';

  const checks = state.ui?.receiveChecks?.[shp.id] || {};
  const total = shp.item_ids.length;

  // số item có dấu ✓ hoặc ✗
  const done = shp.item_ids.filter(id => checks[id] === 'ok' || checks[id] === 'bad').length;

  if (done === 0) return 'none';
  if (done < total) return 'partial';
  return 'all';
}


// --- QR helpers: nạp jsQR chỉ một lần ---
async function loadJsQR() {
  if (window.jsQR) return;
  await new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://unpkg.com/jsqr@1.4.0/dist/jsQR.js'; // đúng tên file: jsQR.js
    s.onload = () => res();
    s.onerror = () => rej(new Error('Không tải được jsQR'));
    document.head.appendChild(s);
  });
}

// --- State dùng cho scanner ---
let _qrStream = null;
let _qrRaf    = 0;
let _qrShpId  = null;
let _qrFacing = 'environment';



function stopQrScanner() {
  cancelAnimationFrame(_qrRaf);
  _qrRaf = 0;
  if (_qrStream) {
    _qrStream.getTracks().forEach(t => t.stop());
    _qrStream = null;
  }
  document.getElementById('qrModal')?.classList.add('hidden');
  _qrShpId = null;
}

async function switchQrCamera() {
  _qrFacing = _qrFacing === 'environment' ? 'user' : 'environment';
  // mở lại với cam đối diện
  if (_qrShpId) openQrScanner(_qrShpId);
}

// Vòng lặp đọc khung hình & decode
function _qrTick() {
  const video  = document.getElementById('qrVideo');
  const canvas = document.getElementById('qrCanvas');
  const res    = document.getElementById('qrResult');
  if (!video || !canvas) return;

  if (!_qrStream) return; // chưa có stream
  if (video.readyState !== video.HAVE_ENOUGH_DATA) {
    _qrRaf = requestAnimationFrame(_qrTick);
    return;
  }

  const vw = video.videoWidth;
  const vh = video.videoHeight;  // ✅ đúng: videoHeight (không phải Heigth)
  if (!vw || !vh) {
    _qrRaf = requestAnimationFrame(_qrTick);
    return;
  }

  // vẽ khung hiện tại lên canvas offscreen
  canvas.width = vw;
  canvas.height = vh;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0, vw, vh);

  const img = ctx.getImageData(0, 0, vw, vh);
  const code = window.jsQR && jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });

  if (code && code.data) {
    const payload = String(code.data).trim();
    const info = parseQrPayload(payload);                 // dùng hàm đã gửi trước đó
    const ok   = matchQrWithShipment(_qrShpId, info);     // dùng hàm đã gửi trước đó

    if (ok?.matched) {
      res.innerHTML = `<div class="pill ok" style="display:inline-block">Khớp: ${ok.label}</div>`;
      if (typeof markReceive === 'function') markReceive(_qrShpId, ok.itemId, 'ok'); // auto ✓
      if (navigator.vibrate) try { navigator.vibrate(40); } catch {}
    } else {
      res.innerHTML = `<div class="pill bad" style="display:inline-block">Không khớp: ${escapeHtml(payload).slice(0,120)}</div>`;
    }
  }

  _qrRaf = requestAnimationFrame(_qrTick);
}


// So khớp không dấu + không phân biệt hoa thường
function _norm(text) {
  return String(text || '')
    .normalize('NFD')                // tách dấu
    .replace(/[\u0300-\u036f]/g, '') // bỏ dấu
    .toLowerCase().trim();
}



// gom tên thiết bị trong 1 shipment để Lab hiển thị
function getShipmentItemNamesForLab(s, allItems) {
  // nếu bạn đã chuẩn hoá bằng itemsOf khi load
  const items = Array.isArray(s.items)
    ? s.items
    : (s.items && typeof s.items === 'object' ? Object.values(s.items) : []);

  if (items.length) {
    return items.map(it => {
      // thử match lại
      let found = null;
      if (it.id) found = allItems.find(x => x.id === it.id);
      else if (it.serial) found = allItems.find(x => x.serial === it.serial);

      return (
        (found && (found.asset_name || found.name || found.model || found.serial)) ||
        it.asset_name ||
        it.name ||
        it.serial ||
        it.id ||
        '(Không rõ)'
      );
    });
  }

  // nếu chỉ có item_ids
  if (Array.isArray(s.item_ids) && s.item_ids.length) {
    return s.item_ids.map(id => {
      const found = allItems.find(x => x.id === id);
      return (
        (found && (found.asset_name || found.name || found.model || found.serial)) ||
        id ||
        '(Không rõ)'
      );
    });
  }

  return ['(Không rõ)'];
}


function toggleShipmentGroup(id) {
  const box = document.getElementById(id);
  if (!box) return;
  box.classList.toggle('hidden');
}

function _filterActivitiesFor(scope, typeFilter = 'all') {
  const list = (state.data.activities || []).filter(a =>
    scope === 'central' ? (a.scope === 'central') : (a.lab_id === state.labId)
  );
  return (typeFilter === 'all') ? list : list.filter(a => a.type === typeFilter);
}

function _paginate(list, page, pageSize) {
  const total = Math.max(1, Math.ceil(list.length / pageSize));
  const cur = Math.min(Math.max(1, page), total);
  const start = (cur - 1) * pageSize;
  return {
    page: cur,
    total,
    slice: list.slice(start, start + pageSize)
  };
}

function setActivityPage(scope, delta = 0) {
  const key = (scope === 'central') ? 'central' : 'lab';
  const pageSize = state.ui.activityPageSize || 6;
  const filter = (scope === 'central') ? state.ui.centralActivityFilter : state.ui.activityFilter;
  const list = _filterActivitiesFor(scope, filter);
  const cur = state.ui.activityPage[key] || 1;
  const total = Math.max(1, Math.ceil(list.length / pageSize));
  state.ui.activityPage[key] = Math.min(Math.max(1, cur + delta), total);
  refreshDashboardActivityCard();
}

/* ==== Checklist nhận shipment (Lab) ==== */
// state
state.ui = state.ui || {};
state.ui.receiveChecks = state.ui.receiveChecks || {}; // { [shipment_id]: { [item_id]: 'ok'|'bad'|null } }

// khởi tạo map cho 1 shipment
function initReceiveChecklist(shp) {
  if (!shp) return;
  const map = state.ui.receiveChecks[shp.id] || {};
  (shp.item_ids || []).forEach(id => { if (!(id in map)) map[id] = null; });
  state.ui.receiveChecks[shp.id] = map;
}

function markReceive(shpId, itemId, mark) {
  // --- đảm bảo state.ui.receiveChecks tồn tại ---
  state.ui = state.ui || {};
  state.ui.receiveChecks = state.ui.receiveChecks || {};
  state.ui.receiveChecks[shpId] = state.ui.receiveChecks[shpId] || {};

  // --- cập nhật dấu cho item ---
  state.ui.receiveChecks[shpId][itemId] = mark; // 'ok' hoặc 'bad'

  

  // --- hiệu ứng nhấn nút ---
  try {
    const btn = event?.currentTarget;
    if (btn) {
      btn.classList.add('pulse');
      setTimeout(() => btn.classList.remove('pulse'), 180);
    }
  } catch {}

  // --- render lại nội dung trong popup, KHÔNG reload toàn trang ---
  const modalContent = document.getElementById('shipmentModalContent');
  const shp = (state.data.shipments || []).find(x => x.id === shpId);
  if (modalContent && shp) {
    modalContent.innerHTML = renderShipmentDetailWithChecklist(shp);
  }

  // --- rung nhẹ khi tick ---
  if (navigator.vibrate) try { navigator.vibrate(20); } catch {}
  

  // --- 🔒 Lưu trạng thái vào localStorage ---
  try {
    localStorage.setItem('receiveChecks', JSON.stringify(state.ui.receiveChecks));
  } catch (e) {
    console.warn('Không thể lưu receiveChecks vào localStorage', e);
  }

  // --- cập nhật số liệu tổng ---
  if (shp) {
    const prog = getReceiveProgress(shp);
    console.log(`✓ ${prog.ok}/${prog.total} · ✗ ${prog.bad}`);
  }
}






// reset dấu ✓/✗
function resetReceiveChecklist(shipmentId) {
  const map = state.ui.receiveChecks[shipmentId] || {};
  Object.keys(map).forEach(k => map[k] = null);
  renderPage();
}

// đếm tiến độ
function getReceiveProgress(shp) {
  const checks = state.ui.receiveChecks[shp.id] || {};
  const ids = shp.item_ids || [];
  const total = ids.length;
  const ok = ids.filter(id => checks[id] === 'ok').length;
  const bad = ids.filter(id => checks[id] === 'bad').length;
  const allOk = total > 0 && ok === total;
  return { total, ok, bad, allOk };
}

// nút có xác nhận (tuỳ bạn đã có chưa)
function labReceiveShipmentConfirm(shpId) {
  if (!confirm('Xác nhận nhận TẤT CẢ thiết bị trong shipment này?')) return;
  if (typeof labReceiveShipment === 'function') labReceiveShipment(shpId);
}
function labReceiveShipmentPartialConfirm(shpId) {
  if (!confirm('Nhận PHẦN ĐÚNG (đã ✓) và giữ lại các món chưa đúng?')) return;
  if (typeof labReceiveShipmentPartial === 'function') labReceiveShipmentPartial(shpId);
}
function submitShipmentDiscrepancyConfirm(shpId) {
  if (!confirm('Gửi báo cáo SAI KHÁC (các món ✗) về Central?')) return;
  if (typeof submitShipmentDiscrepancy === 'function') submitShipmentDiscrepancy(shpId);
}

// ========== RENDER POPUP CHI TIẾT SHIPMENT + CHECKLIST ==========
function renderShipmentDetailWithChecklist(shp) {
  if (!shp) return '<div class="muted-2">Không tìm thấy shipment.</div>';

  // đảm bảo state.ui.receiveChecks tồn tại
  state.ui = state.ui || {};
  state.ui.receiveChecks = state.ui.receiveChecks || {};
  if (!state.ui.receiveChecks[shp.id]) state.ui.receiveChecks[shp.id] = {};

  const checks = state.ui.receiveChecks[shp.id];
  const allItems = state.data.items || [];

  // build rows
  const rows = (shp.item_ids || []).map((id, i) => {
    const it = allItems.find(x => x.id === id) || {};
    const name = it.asset_name || it.name || '(Không rõ)';
    const serial = it.serial || id;
    const mark = checks[id]; // 'ok' | 'bad' | undefined
    const receivedState = shp.received_items?.[id]; // từ Firebase nếu có

    // 💡 trạng thái hiển thị trong cột mới
    const statusText =
      receivedState === 'received'
        ? '<span class="pill ok">Đã nhận</span>'
        : mark === 'bad'
          ? '<span class="pill warn">Đã báo hỏng</span>'
          : '<span class="pill ghost">Chưa thực hiện</span>';

    const okCls = mark === 'ok' ? 'primary' : 'ghost';
    const badCls = mark === 'bad' ? 'danger' : 'ghost';
    const display =
      receivedState === 'received'
        ? `<span class="pill ok">Đã nhận</span>`
        : `<div class="toolbar">
             <button class="btn ${okCls}" title="Đúng" onclick="markReceive('${shp.id}','${id}','ok')">✓</button>
             <button class="btn ${badCls}" title="Sai" onclick="markReceive('${shp.id}','${id}','bad')">✗</button>
           </div>`;

    return `
      <tr data-shipment="${shp.id}" data-item="${id}">
        <td style="width:36px">${i + 1}</td>
        <td style="white-space:nowrap">${serial}</td>
        <td style="max-width:360px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${name}</td>
        <td style="width:140px;text-align:center">${statusText}</td>
        <td style="width:150px;text-align:center" class="check-cell">${display}</td>
      </tr>`;
  }).join('');

  // meta
  const kind = shp.repair_id ? '🛠️ Hàng sửa trả về' : '📦 Cấp từ kho trung tâm';
  const created = shp.created_at
    ? (typeof shp.created_at === 'number'
        ? new Date(shp.created_at).toLocaleString('vi-VN')
        : shp.created_at)
    : '';

  // progress
  const prog = getReceiveProgress(shp);
  const goodCount = prog.ok;
  const total = prog.total;

  return `
    <h2>Shipment ${shp.id}</h2>
    <div class="muted-2" style="margin:6px 0 10px">
      Loại: ${kind} • Trạng thái: ${shp.status || '-'} • Tạo lúc: ${created}
    </div>

    <table class="w-100">
      <thead>
        <tr>
          <th>#</th>
          <th>Serial</th>
          <th>Thiết bị</th>
          <th>Trạng thái</th>
          <th>Đánh dấu</th>
        </tr>
      </thead>
      <tbody>${rows || `<tr><td colspan="5" class="muted-2">Không có item</td></tr>`}</tbody>
    </table>

    <div class="muted-2" style="font-size:12px;margin-top:6px">
      Đã ✓: <b>${prog.ok}/${prog.total}</b> · ✗: <b>${prog.bad}</b>
    </div>

    <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:12px;flex-wrap:wrap">
      <button class="btn" onclick="resetReceiveChecklist('${shp.id}')" title="Xoá toàn bộ dấu ✓/✗">Xoá dấu</button>
      <button class="btn" onclick="openShipmentQr('${shp.id}')">Quét QR</button>
      <button class="btn" onclick="labReceiveShipmentPartialConfirm('${shp.id}')">
        Nhận phần đúng (${goodCount}/${total})
      </button>
      <button class="btn danger ${prog.bad>0 ? '' : 'ghost'}" ${prog.bad>0 ? '' : 'disabled'}
        onclick="submitShipmentDiscrepancy && submitShipmentDiscrepancy('${shp.id}')">
        Báo sai khác (${prog.bad})
      </button>
      <button class="btn primary ${prog.allOk ? '' : 'ghost'}" ${prog.allOk ? '' : 'disabled'}
        onclick="labReceiveShipment && labReceiveShipment('${shp.id}')">
        Nhận tất cả ✓
      </button>
      <button class="btn success" style="margin-left:auto"
        onclick="labReceiveShipment && labReceiveShipment('${shp.id}')">
        🚚 Nhận hàng
      </button>
    </div>
  `;
}



async function labReceiveShipmentPartialConfirm(shpId) {
  try {
    const { db, ref, update } = window._firebase;
    const shp = (state.data.shipments || []).find(x => x.id === shpId);
    if (!shp) return toast('Không tìm thấy shipment');

    const checks = state.ui?.receiveChecks?.[shpId] || {};
    const goodIds = Object.keys(checks).filter(id => checks[id] === 'ok');
    const badIds  = Object.keys(checks).filter(id => checks[id] === 'bad');

    if (!goodIds.length && !badIds.length)
      return toast('Vui lòng chọn ✓ hoặc ✗ ít nhất một thiết bị.');

    const updates = {};
    const labId = shp.to_lab_id;

    // 🔹 1. Cập nhật shipment
    for (const id of goodIds) {
      updates[`shipments/${shp.id}/received_items/${id}`] = 'received_ok';
    }
    for (const id of badIds) {
      updates[`shipments/${shp.id}/received_items/${id}`] = 'reported_wrong';
    }
    updates[`shipments/${shp.id}/received_partial`] = true;
    updates[`shipments/${shp.id}/received_at`] = Date.now();

    // 🔹 2. Thiết bị nhận đúng
    goodIds.forEach(id => {
      updates[`items/${id}/state`] = 'available@lab';
      updates[`items/${id}/lab_id`] = labId;
      updates[`items/${id}/current_lab`] = labId;
      updates[`items/${id}/last_received_at`] = Date.now();
      updates[`items/${id}/source_shipment`] = shp.id;
      updates[`labs/${labId}/inventory/${id}`] = {
        status: 'available@lab',
        added_at: Date.now(),
        source_shipment: shp.id
      };
    });

    // 🔹 3. Thiết bị báo sai khác (✗)
badIds.forEach(id => {
  updates[`items/${id}/state`] = 'wrong@lab';
  updates[`items/${id}/lab_id`] = labId;
  updates[`items/${id}/current_lab`] = labId;
  updates[`items/${id}/wrong_flagged_at`] = Date.now();
  updates[`items/${id}/source_shipment`] = shp.id;
  updates[`labs/${labId}/inventory/${id}`] = {
    status: 'wrong@lab',
    added_at: Date.now(),
    source_shipment: shp.id
  };
});
// 🔹 4. Ghi thông tin về Central (để hiển thị hàng sai trong kho trung tâm)
badIds.forEach(id => {
  const centralNote = {
    status: 'wrong@lab',
    from_lab: labId,
    reported_at: Date.now(),
    shipment_id: shp.id,
    note: 'Thiết bị được Lab báo sai khác'
  };
  updates[`centrals/central_inventory/${id}`] = centralNote;
});


    await update(ref(db), updates);

    // 🔹 4. Cập nhật UI
    goodIds.forEach(id => {
      const row = document.querySelector(`tr[data-item="${id}"]`);
      if (row) row.querySelector('.check-cell').innerHTML =
        `<span class="pill ok">Đã nhận</span>`;
    });
    badIds.forEach(id => {
      const row = document.querySelector(`tr[data-item="${id}"]`);
      if (row) row.querySelector('.check-cell').innerHTML =
        `<span class="pill bad">Sai khác</span>`;
    });

    const btn = document.querySelector(`button[onclick*="labReceiveShipmentPartialConfirm('${shp.id}')"]`);
    if (btn) {
      btn.disabled = true;
      btn.classList.add('ghost');
      btn.innerText = 'Đã nhận phần đúng';
    }

    toast(`✅ Đã nhận ${goodIds.length} thiết bị đúng · Báo sai khác ${badIds.length}`);
  } catch (err) {
    console.warn('Lỗi khi nhận phần đúng:', err);
    toast('⚠️ Lỗi khi xử lý nhận phần đúng');
  }
}

window.labReceiveShipmentPartialConfirm = labReceiveShipmentPartialConfirm;











/* ==== QR SCANNER (ĐÃ GỘP & SỬA HOÀN CHỈNH) ==== */

// Tải thư viện jsQR nếu chưa có
async function ensureJsQR() {
  if (window.jsQR) return;
  await new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://unpkg.com/jsqr@1.4.0/dist/jsQR.js";
    s.onload = resolve;
    s.onerror = () => reject("Không tải được jsQR");
    document.head.appendChild(s);
  });
}

// Biến toàn cục cho scanner
window._qrStream = null;
window._qrRaf = 0;
window._qrFacing = 'environment';
window._qrShpId = null;
window._qrWhitelistIds = new Set();
window._qrWhitelistSerials = new Set();

// Tạo modal scanner (nếu chưa có)
function buildShipmentQrModal() {
  if (document.getElementById('qrModal')) return;
  const div = document.createElement('div');
  div.id = 'qrModal';
  div.className = 'modal hidden';
  div.innerHTML = `
    <div class="modal-body" style="max-width:760px">
      <div class="modal-header">
        <h2>Quét QR thiết bị</h2>
        <button class="btn" onclick="stopShipmentScan(); document.getElementById('qrModal').classList.add('hidden')">Đóng</button>
      </div>

      <div class="grid cols-2" style="gap:12px;align-items:start">
        <video id="qrVideo" autoplay playsinline muted
               style="width:100%;min-height:260px;border-radius:10px;background:#0b0f14"></video>
        <div>
          <div class="muted-2" style="margin-bottom:8px">
            Đưa QR vào khung hình. Khi nhận dạng được, hệ thống sẽ đối chiếu với shipment.
          </div>
          <div id="qrOut" class="muted-2">Đang khởi động camera…</div>
          <div class="toolbar" style="margin-top:12px">
            <button class="btn" onclick="switchShipmentCamera()">Đổi camera</button>
            <button class="btn" onclick="stopShipmentScan(); startShipmentScan()">Khởi động lại</button>
            <button id="qrManualPlay" class="btn hidden" onclick="qrShipmentManualPlay()">Bật camera</button>
            <button class="btn" onclick="stopShipmentScan(); document.getElementById('qrModal').classList.add('hidden')">Dừng</button>
          </div>
        </div>
      </div>
    </div>`;
  document.body.appendChild(div);
}

// Mở scanner cho shipment
async function openShipmentQr(shpId) {
  window._qrShpId = shpId;
  if (typeof buildShipmentQrModal === 'function') buildShipmentQrModal();

  const modal = document.getElementById('qrModal');
  const out = document.getElementById('qrOut');
  if (out) out.textContent = 'Đang khởi động camera...';
  if (modal) modal.classList.remove('hidden');

  // Chuẩn bị whitelist các item để so khớp
  const shp = (state.data.shipments || []).find(x => x.id === shpId);
  if (shp) {
    window._qrWhitelistIds = new Set(shp.item_ids || []);
    window._qrWhitelistSerials = new Set(
      (state.data.items || [])
        .filter(it => (shp.item_ids || []).includes(it.id))
        .map(it => String(it.serial || '').toLowerCase())
    );
  }

  await startShipmentScan();
}

// Bắt đầu camera + decode loop
async function startShipmentScan() {
  const video = document.getElementById('qrVideo');
  const out = document.getElementById('qrOut');
  if (!video || !out) return;

  cancelAnimationFrame(window._qrRaf || 0);
  if (window._qrStream) {
    try { window._qrStream.getTracks().forEach(t => t.stop()); } catch { }
    window._qrStream = null;
  }

  await ensureJsQR();

  try {
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
    const preferred = cams.find(c => /back|environment/i.test(c.label));
    const deviceId = preferred ? preferred.deviceId : (cams[0]?.deviceId);
    const facing = window._qrFacing || 'environment';

    window._qrStream = await navigator.mediaDevices.getUserMedia({
      video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: facing } },
      audio: false
    });

    video.muted = true;
    video.setAttribute('playsinline', '');
    video.srcObject = window._qrStream;

    try {
      await video.play();
      out.textContent = 'Camera đã sẵn sàng. Đang tìm QR…';
      beginShipmentDecode(video, out);
    } catch (e) {
      out.innerHTML = 'Bấm <b>Bật camera</b> để tiếp tục.';
      document.getElementById('qrManualPlay')?.classList.remove('hidden');
    }

  } catch (err) {
    console.error('[QR Shipment] start error:', err);
    out.textContent = 'Không mở được camera: ' + (err.message || err.name || err);
  }
}

// Nếu autoplay bị chặn → cho phép manual play
async function qrShipmentManualPlay() {
  const v = document.getElementById('qrVideo');
  const out = document.getElementById('qrOut');
  try {
    await v.play();
    out.textContent = 'Camera đã sẵn sàng. Đang tìm QR…';
    beginShipmentDecode(v, out);
    document.getElementById('qrManualPlay')?.classList.add('hidden');
  } catch (e) {
    out.textContent = 'Không bật được camera: ' + (e.message || e);
  }
}

// Dừng quét
function stopShipmentScan() {
  cancelAnimationFrame(window._qrRaf || 0);
  window._qrRaf = 0;
  if (window._qrStream) {
    try { window._qrStream.getTracks().forEach(t => t.stop()); } catch { }
    window._qrStream = null;
  }
}

// Đổi camera trước/sau
function switchShipmentCamera() {
  window._qrFacing = window._qrFacing === 'environment' ? 'user' : 'environment';
  stopShipmentScan();
  startShipmentScan();
}

// Vòng lặp decode
function beginShipmentDecode(video, outEl) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const tick = () => {
    if (!window._qrStream) return;
    const out = document.getElementById('qrOut');
    if (!out) { stopShipmentScan(); return; }

    if (video.videoWidth && video.videoHeight) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);

      const code = window.jsQR && jsQR(img.data, canvas.width, canvas.height, {
        inversionAttempts: 'attemptBoth'
      });

      if (code && code.data) {
        handleShipmentQrPayload(code.data);
      } else {
        out.textContent = 'Đang tìm QR… (giữ mã trong khung, đủ sáng)';
      }
    }
    window._qrRaf = requestAnimationFrame(tick);
  };

  window._qrRaf = requestAnimationFrame(tick);
}




// Modal có sẵn video + chỗ hiển thị trạng thái + nút fallback
function ensureQrModal() {
  if (document.getElementById('qrModal')) return;
  const div = document.createElement('div');
  div.id = 'qrModal';
  div.className = 'modal hidden';
  div.innerHTML = `
    <div class="modal-body" style="max-width:760px">
      <div class="modal-header">
        <h2>Quét QR thiết bị</h2>
        <button class="btn" onclick="stopScan(); document.getElementById('qrModal').classList.add('hidden')">Đóng</button>
      </div>

      <div class="grid cols-2" style="gap:12px;align-items:start">
        <video id="qrVideo" autoplay playsinline muted
               style="width:100%;min-height:260px;border-radius:10px;background:#0b0f14;display:block"></video>
        <div>
          <div class="muted-2" style="margin-bottom:8px">
            Đưa QR vào khung hình. Khi nhận dạng được, hệ thống sẽ đối chiếu với shipment.
          </div>
          <div id="qrOut" class="muted-2">Đang khởi động camera…</div>
          <div class="toolbar" style="margin-top:12px">
            <button class="btn" onclick="switchCamera()">Đổi camera</button>
            <button class="btn" onclick="stopScan(); startScan()">Khởi động lại</button>
            <button id="qrManualPlay" class="btn hidden" onclick="qrManualPlayOnce()">Bật camera</button>
            <button class="btn" onclick="stopScan(); document.getElementById('qrModal').classList.add('hidden')">Dừng</button>
          </div>
        </div>
      </div>
    </div>`;
  document.body.appendChild(div);
}


// Bị chặn autoplay → bấm 1 cái để play video rồi decode
async function qrManualPlayOnce() {
  const v = document.getElementById('qrVideo');
  const out = document.getElementById('qrOut');
  try {
    await v.play();
    out.textContent = 'Camera đã sẵn sàng. Đang tìm QR…';
    beginQrDecode(v, out);
    document.getElementById('qrManualPlay')?.classList.add('hidden');
  } catch (e) {
    out.textContent = 'Không bật được camera: ' + (e.message || e);
  }
}


// Shipment hiện tại để auto-đánh dấu ✓ khi quét khớp
if (typeof window._qrShpId === 'undefined') window._qrShpId = null;

// Mở scanner cho đúng shipment (an toàn với DOM)
function openShipmentQr(shpId) {
  // nhớ shipment đang kiểm tra
  window._qrShpId = shpId;

  // đảm bảo modal (chứa #qrVideo, #qrOut) đã có
  if (typeof ensureQrModal === 'function') ensureQrModal();

  // lấy lại phần tử sau khi ensure
  const modal = document.getElementById('qrModal');
  const out   = document.getElementById('qrOut');

  if (out)   out.textContent = 'Đang khởi động camera...';
  if (modal) modal.classList.remove('hidden');

  // khởi chạy vòng quét
  if (typeof startScan === 'function') startScan();
}











// Mở popup xem shipment (checklist ✓/✗ + nút nhận + nút Quét QR nếu có)
function openShipmentPopup(shId) {
  const shp = (state.data.shipments || []).find(x => x.id === shId);
  if (!shp) return;

  // Đảm bảo state.ui / receiveChecks có sẵn (nếu helper không làm)
  state.ui = state.ui || {};
  state.ui.receiveChecks = state.ui.receiveChecks || {};
  if (!state.ui.receiveChecks[shp.id]) state.ui.receiveChecks[shp.id] = {};

  // Nếu bạn có helper khởi tạo, gọi luôn
  if (typeof initReceiveChecklist === 'function') initReceiveChecklist(shp);

  const modal   = document.getElementById('shipmentModal');
  const title   = document.getElementById('shipmentModalTitle');
  const content = document.getElementById('shipmentModalContent');

  if (title)   title.textContent = `Shipment ${shp.id}`;
  if (content) {
    if (typeof renderShipmentDetailWithChecklist === 'function') {
      content.innerHTML = renderShipmentDetailWithChecklist(shp);
    } else {
      content.innerHTML = `
        <p class="muted-2">Thiếu hàm <code>renderShipmentDetailWithChecklist(shp)</code>.</p>
        <p>Hãy dán hàm render đó vào cuối <code>app.js</code> để hiển thị checklist.</p>
      `;
    }
  }

  if (modal) modal.classList.remove('hidden');
}




// đóng popup
function closeShipmentPopup() {
  const el = document.getElementById('shipmentModal');
  if (el) el.classList.add('hidden');
}

// Chọn 'TEXT' | 'URL' | 'JSON'
const QR_MODE = 'URL';

function buildQrPayload(it) {
  if (QR_MODE === 'URL') return `${location.origin}/#/item?id=${it.id}`;
  if (QR_MODE === 'JSON') return JSON.stringify({ id: it.id, serial: it.serial, type: it.type_id });
  // TEXT (mặc định)
  return [
    `ID: ${it.id}`,
    `Serial: ${it.serial}`,
    `Type: ${typeName(it.type_id) || it.type_id}`,
    `State: ${it.state || ''}`
  ].join('\n');
}

async function generateItemQR(it) {
  const payload = buildQrPayload(it);
  try {
    if (window.QRCode?.toDataURL) it.qr_png = await QRCode.toDataURL(payload, { margin: 1, scale: 6 });
    else if (window.QRCode?.toCanvas) {
      const c = document.createElement('canvas');
      await QRCode.toCanvas(c, payload, { margin: 1, scale: 6 });
      it.qr_png = c.toDataURL('image/png');
    } else {
      it.qr_png = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=10&data=' + encodeURIComponent(payload);
    }
  } catch {
    it.qr_png = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=10&data=' + encodeURIComponent(payload);
  }
}

// ===== Helper: build URL to item by serial =====
function buildItemUrlBySerial(serial) {
  const base = (location.origin && location.origin !== 'null')
    ? (location.origin + location.pathname)
    : location.href.split('#')[0];
  return `${base}#/item?serial=${encodeURIComponent(serial)}`;
}
// ===== Helper: build QR text payload (để quét là thấy đầy đủ thông tin) =====
function buildItemQrText(it) {
  const lines = [
    'EquipFlow • Asset Card',
    `Serial: ${it.serial || ''}`,
    it.asset_name ? `Tên TS: ${it.asset_name}` : '',
    it.asset_code ? `Số hiệu TS: ${it.asset_code}` : '',
    it.mfg ? `Hãng: ${it.mfg}` : '',
    it.model ? `Model: ${it.model}` : '',
    it.condition ? `Tình trạng: ${it.condition}` : '',
    it.source ? `Nguồn: ${it.source}` : '',
    it.specs ? `Thông số: ${String(it.specs).trim()}` : '',
    it.notes ? `Ghi chú: ${String(it.notes).trim()}` : ''
  ].filter(Boolean);

  return lines.join('\n');
}



// [ADD] ===== Activity helpers =====
function fmtTimeAgo(ts) {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s trước`;
  const m = Math.floor(s / 60); if (m < 60) return `${m}m trước`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h trước`;
  const d = Math.floor(h / 24); return `${d} ngày trước`;
}

const ACT_ICONS = {
  loan: '📦',
  return: '↩️',
  request: '📝',
  shipment_sent: '🚚',
  shipment_received: '✅',
  item_added: '➕',
  item_removed: '🗑️'
};

// Ghi activity cho Central (ghi chung vào state.data.activities)
async function logCentral(evt) {
  return logActivity({
    scope: 'central',
    ...evt
  });
}

// Ghi 1 bản ghi activity (client-side; có thể sync Firebase sau)
async function logActivity(evt) {
  const rec = {
    id: (typeof genId === 'function') ? genId('ACT') : `ACT-${Date.now()}`,
    lab_id: state.labId,
    by: state.authUser || { email: 'demo@local' },
    ts: Date.now(),
    ...evt
  };
  state.data.activities.unshift(rec);
  state.data.activities = state.data.activities.slice(0, 200);
  // TODO: khi dùng Firebase:
  await set(ref(db, `${DB_ACTIVITIES}/${rec.id}`), rec);
  try { localStorage.setItem('ef_activities', JSON.stringify(state.data.activities)); } catch { }
  refreshDashboardActivityCard();
}

function setActivityFilter(t) {
  state.ui.activityFilter = t;
  refreshDashboardActivityCard();
}


state.ui.centralActivityFilter = state.ui.centralActivityFilter || 'all';
function setCentralActivityFilter(t) {
  state.ui.centralActivityFilter = t;
  refreshDashboardActivityCard();
}

function setCentralStockGroup(key) {
  // key bây giờ là dạng "asset_code||asset_name"
  state.ui.centralStockGroup = key || null;
  renderPage();
}

function clearCentralStockGroup() {
  state.ui.centralStockGroup = null;
  renderPage();
}


function renderCentralActivity(_unused = 12, typeFilter = 'all') {
  const filter = typeFilter;
  const pageKey = 'central';
  const pageSize = state.ui.activityPageSize || 6;

  const full = _filterActivitiesFor('central', filter);
  const { page, total, slice } = _paginate(full, state.ui.activityPage[pageKey] || 1, pageSize);
  if (!slice.length) return `<p class="muted">Chưa có hoạt động nào ở Central.</p>`;

  const rows = slice.map(a => {
    const icon = ACT_ICONS[a.type] || '•';
    let line = '';
    switch (a.type) {
      case 'request_approved':
        line = `Duyệt yêu cầu <b>${a.meta?.request_id}</b> (${a.meta?.qty_total || 0} món)`; break;
      case 'shipment_created':
        line = `Tạo shipment <b>${a.shipment_id}</b> đến ${a.to_lab_id} (${a.meta?.qty || (a.item_ids?.length || 0)} món)`; break;
      case 'item_added':
        line = `Thêm thiết bị <b>${a.item_serial || a.item_id}</b> (${typeName(a.type_id) || '-'})`; break;
      case 'item_removed':
        line = `Xoá thiết bị <b>${a.item_serial || a.item_id}</b>`; break;
      default:
        line = a.type;
    }
    return `
      <div style="display:flex;gap:10px;padding:8px 0;border-bottom:1px dashed rgba(255,255,255,.06)">
        <div style="width:28px;text-align:center">${icon}</div>
        <div style="flex:1;min-width:0">
          <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${line}</div>
          <div class="muted-2" style="font-size:12px">${fmtTimeAgo(a.ts)} • ${a.by?.email || 'system'}</div>
        </div>
      </div>`;
  }).join('');

  const pager = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px">
      <div class="muted-2" style="font-size:12px">Trang ${page} / ${total} · Tổng ${full.length}</div>
      <div class="toolbar">
        <button class="btn" onclick="setActivityPage('central', -1)">← Trước</button>
        <button class="btn" onclick="setActivityPage('central', +1)">Sau →</button>
      </div>
    </div>`;

  const filterBar = `
    <div class="toolbar" style="margin-bottom:8px">
      <button class="btn" onclick="setCentralActivityFilter('all')">Tất cả</button>
      <button class="btn" onclick="setCentralActivityFilter('request_approved')">Duyệt YC</button>
      <button class="btn" onclick="setCentralActivityFilter('shipment_created')">Shipment</button>
      <button class="btn" onclick="setCentralActivityFilter('item_added')">Thêm thiết bị</button>
      <button class="btn" onclick="setCentralActivityFilter('item_removed')">Xoá thiết bị</button>
    </div>`;

  return filterBar + rows + pager;
}

function renderRecentActivity(_unused = 12, typeFilter = 'all') {
  const filter = typeFilter;
  const pageKey = 'lab';
  const pageSize = state.ui.activityPageSize || 6;

  const full = _filterActivitiesFor('lab', filter);
  const { page, total, slice } = _paginate(full, state.ui.activityPage[pageKey] || 1, pageSize);
  if (!slice.length) return `<p class="muted">Chưa có hoạt động nào. Hãy thử mượn/trả hoặc nhận shipment.</p>`;

  const rows = slice.map(a => {
    const icon = ACT_ICONS[a.type] || '•';
    let line = '';
    switch (a.type) {
      case 'loan': line = `Mượn <b>${a.item_serial || a.item_id}</b> (${a.item_id})`; break;
      case 'return': line = `Trả <b>${a.item_serial || a.item_id}</b> (${a.item_id})`; break;
      case 'request': line = `Gửi yêu cầu (<b>${typeName(a.meta?.type_id) || '-'}</b>, SL ${a.meta?.qty || 1})`; break;
      case 'shipment_received': line = `Nhận shipment <b>${a.shipment_id}</b> (${a.meta?.qty || (a.item_ids?.length || 0)} món)`; break;
      case 'shipment_sent': line = `Gửi shipment <b>${a.shipment_id}</b> (${a.meta?.qty || (a.item_ids?.length || 0)} món)`; break;
      case 'item_added': line = `Thêm thiết bị <b>${a.item_serial || a.item_id}</b>`; break;
      case 'item_removed': line = `Xoá thiết bị <b>${a.item_serial || a.item_id}</b>`; break;
      case 'lab_discrepancy':
  line = `Báo sai khác <b>${a.item_serial || a.item_id}</b> trong shipment <b>${a.shipment_id}</b>`;
  break;
      default: line = a.type;
    }
    return `
      <div style="display:flex;align-items:flex-start;gap:10px;padding:8px 0;border-bottom:1px dashed rgba(255,255,255,.06)">
        <div style="width:28px;text-align:center">${icon}</div>
        <div style="flex:1;min-width:0">
          <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${line}</div>
          <div class="muted-2" style="font-size:12px">${fmtTimeAgo(a.ts)} • ${a.by?.email || 'system'}</div>
        </div>
        ${a.item_id ? `<button class="btn" onclick="viewCentralItem && viewCentralItem('${a.item_id}')">Xem</button>` : ''}
      </div>`;
  }).join('');

  const pager = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px">
      <div class="muted-2" style="font-size:12px">Trang ${page} / ${total} · Tổng ${full.length}</div>
      <div class="toolbar">
        <button class="btn" onclick="setActivityPage('lab', -1)">← Trước</button>
        <button class="btn" onclick="setActivityPage('lab', +1)">Sau →</button>
      </div>
    </div>`;

  const filterBar = `
    <div class="toolbar" style="margin-bottom:8px">
      <button class="btn" onclick="setActivityFilter('all')">Tất cả</button>
      <button class="btn" onclick="setActivityFilter('loan')">Mượn</button>
      <button class="btn" onclick="setActivityFilter('return')">Trả</button>
      <button class="btn" onclick="setActivityFilter('request')">Yêu cầu</button>
      <button class="btn" onclick="setActivityFilter('shipment_received')">Nhận hàng</button>
    </div>`;

  return filterBar + rows + pager;
}


function itemsOf(s) {
  // nếu đã là mảng thì dùng luôn
  if (Array.isArray(s.items)) return s.items;

  // nếu firebase trả về object {0:{},1:{}} thì convert sang array
  if (s.items && typeof s.items === 'object') {
    return Object.values(s.items);
  }

  // nếu không có gì thì trả mảng rỗng
  return [];
}

// Convert file → base64
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload  = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });
}

// Upload lên imgbb → trả về URL public
async function uploadToImgbb(file) {
  if (!IMGBB_API_KEY) throw new Error("IMGBB_API_KEY missing");

  const b64 = await fileToBase64(file);
  const form = new FormData();
  form.append("key", IMGBB_API_KEY);
  form.append("image", b64);

  const res = await fetch("https://api.imgbb.com/1/upload", {
    method: "POST",
    body: form
  });
  const json = await res.json();

  if (!json?.success) {
    console.warn("imgbb", json);
    throw new Error("Upload imgbb fail");
  }
  return json.data?.display_url || json.data?.url;
}


// ===== End Activity helpers =====


const $ = s => document.querySelector(s);
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2200); }
function now() { return new Date().toLocaleString('vi-VN'); }
setInterval(() => $('#clock') && ($('#clock').textContent = now()), 1000);

/***** FIREBASE (RTDB) *****/
const { db, ref, set, get, update, onValue } = window._firebase;   // ✅ thêm update
const LS_SESSION = 'ef_session';
const DB_ACTIVITIES = 'activities';
const DB_USERS = "users",
      DB_ITEMS = "items",
      DB_LOANS = "loans",
      DB_REQUESTS = "requests",
      DB_SHIPMENTS = "shipments",
      DB_LABS = "labs",
      DB_LAB_REQUESTS = 'labRequests';


/***** CRYPTO + USER HELPERS *****/
async function sha256(text) { const enc = new TextEncoder().encode(text); const buf = await crypto.subtle.digest('SHA-256', enc); return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function saveUserToDB(user) { await set(ref(db, `${DB_USERS}/${user.id}`), user); }
async function getAllUsers() { const snap = await get(ref(db, DB_USERS)); return snap.exists() ? Object.values(snap.val()) : []; }
async function getUserByEmail(email) { const users = await getAllUsers(); return users.find(u => u.email === email); }

function setSession(u) { state.authUser = u; localStorage.setItem(LS_SESSION, JSON.stringify({ email: u.email })); }
async function sessionUser() { const s = JSON.parse(localStorage.getItem(LS_SESSION) || 'null'); if (!s) return null; return await getUserByEmail(s.email); }
function clearSession() { localStorage.removeItem(LS_SESSION); state.authUser = null; }

function showAuth() { $('#auth').classList.remove('hidden'); $('#appRoot').classList.add('hidden'); }
function showApp() { $('#auth').classList.add('hidden'); $('#appRoot').classList.remove('hidden'); }

/***** DATA HELPERS (Firebase) *****/
async function saveData(path, id, obj) { await set(ref(db, `${path}/${id}`), obj); }
async function deleteData(path, id) { await set(ref(db, `${path}/${id}`), null); }
async function getAll(path) { const snap = await get(ref(db, path)); return snap.exists() ? snap.val() : {}; }

/***** AUTH FORMS *****/
function bindAuth() {
  const tLogin = $('#tabLogin'), tReg = $('#tabRegister'), fLogin = $('#loginForm'), fReg = $('#registerForm');
  tLogin.onclick = () => { tLogin.classList.add('active'); tReg.classList.remove('active'); fLogin.classList.add('visible'); fReg.classList.remove('visible'); };
  tReg.onclick = () => { tReg.classList.add('active'); tLogin.classList.remove('active'); fReg.classList.add('visible'); fLogin.classList.remove('visible'); };

  fLogin.addEventListener('submit', async e => {
    e.preventDefault();
    const email = $('#loginEmail').value.trim().toLowerCase(), pass = $('#loginPass').value;
    const u = await getUserByEmail(email);
    if (!u) { toast('Email không tồn tại'); return; }
    if (await sha256(pass) !== u.pass) { toast('Mật khẩu sai'); return; }
    setSession(u); afterLogin(u); startRealtimeOnce();

  });

  fReg.addEventListener('submit', async e => {
    e.preventDefault();
    const name = $('#regName').value.trim(), email = $('#regEmail').value.trim().toLowerCase();
    const pass = $('#regPass').value, pass2 = $('#regPass2').value, role = $('#regRole').value;
    const labId = $('#regLab').value.trim() || 'LAB-E203';
    if (pass !== pass2) { toast('Xác nhận mật khẩu không khớp'); return; }
    if (await getUserByEmail(email)) { toast('Email đã tồn tại'); return; }
    const passHash = await sha256(pass);
    const u = { id: 'u-' + Math.random().toString(36).slice(2, 7), name, email, pass: passHash, defaultRole: role, ...(role === 'lab' ? { labId } : {}) };
    await saveUserToDB(u);
    toast('Đăng ký thành công'); tLogin.click();
  });
}

/***** NAV + ROUTER *****/
const NAVS = {
  lab: [
    { href: '#/dashboard', icon: '📊', label: 'Tổng quan' },
    { href: '#/lab-inventory', icon: '📦', label: 'Tồn kho Lab' },
    { href: '#/lab-handover', icon: '🧾', label: 'Giao phát (mượn)' },
    { href: '#/lab-returns', icon: '↩️', label: 'Thu hồi (trả)' },
    { href: '#/lab-requests', icon: '📨', label: 'Yêu cầu nhận hàng' },
    { href: '#/shipments-receive', icon: '📥', label: 'Nhận shipment' },
    { href: '#/lab-wrong-items', icon: '🚫', label: 'Sai khác của Lab' },
    { href: '#/lab-repairs', icon: '🛠️', label: 'Báo hỏng' }
  ],
  central: [
    { href: '#/dashboard', icon: '📊', label: 'Tổng quan' },
    { href: '#/labs', icon: '🏫', label: 'Phòng Lab' },
    { href: '#/central-stock', icon: '🏢', label: 'Kho trung tâm' },
    { href: '#/central-requests', icon: '📝', label: 'Duyệt yêu cầu' },
    { href: '#/central-shipments', icon: '🚚', label: 'Tạo/Quản lý shipment' },
    { href: '#/central-repairs', icon: '🛠️', label: 'Báo hỏng' },
    { href: '#/central-discrepancies', icon: '📦', label: 'Báo sai khác' },
    { href: '#/reports', icon: '📈', label: 'Báo cáo nhanh' }
    
  ]
};


// ===== Realtime listeners (Firebase) =====
function _asArray(v) {
  if (Array.isArray(v)) return v;
  return (v && typeof v === 'object') ? Object.values(v) : [];
}

// tránh render dồn dập
let _rtRaf = 0;
function _rtRender() {
  cancelAnimationFrame(_rtRaf);
  _rtRaf = requestAnimationFrame(() => {
    // Dashboard có card hoạt động tự refresh theo route hiện tại
    renderPage();                       // hàm này đã có sẵn trong app của bạn:contentReference[oaicite:1]{index=1}
  });
}

let _rtInited = false;
function startRealtimeOnce() {
  if (_rtInited) return;
  _rtInited = true;

  try {

    // Activities (nếu có lưu trên RTDB)
onValue(ref(db, `activities/${state.labId}`), (snap) => {
  const obj = snap.val() || {};
  state.data.activities = Object.values(obj)
    .sort((a, b) => (b.ts || 0) - (a.ts || 0))
    .slice(0, 200);
  _rtRender();
});

    // Items (thiết bị)
    onValue(ref(db, 'items'), (snap) => {
      state.data.items = _asArray(snap.val());
      _rtRender();
    });

    // Requests của Lab
    onValue(ref(db, 'labRequests'), (snap) => {
      state.data.labRequests = _asArray(snap.val());
      _rtRender();
    });

    // Shipments
    onValue(ref(db, 'shipments'), (snap) => {
      state.data.shipments = _asArray(snap.val());
      _rtRender();
    });

    // Loans (mượn/trả)
    onValue(ref(db, 'loans'), (snap) => {
      state.data.loans = _asArray(snap.val());
      _rtRender();
    });

    // Labs (danh sách phòng)
    onValue(ref(db, 'labs'), (snap) => {
      state.data.labs = _asArray(snap.val());
      _rtRender();
    });

    // (tuỳ chọn) Repairs nếu bạn đã bật
    onValue(ref(db, 'repairs'), (snap) => {
   state.data.repairs = _asArray(snap.val());
  _rtRender();
 });

    // (Nếu có bảng activities lưu trên DB thì bật thêm, hiện tại bạn đang cache local):contentReference[oaicite:2]{index=2}

    console.log('[Realtime] listeners attached');
  } catch (e) {
    console.warn('Realtime init failed:', e);
  }
}
window._startRealtimeOnce = startRealtimeOnce; // để nơi khác có thể gọi



function baseRoute(r) {
  return (r || '').split('?')[0];
}
const LAB_ROUTES = ['#/lab-inventory', '#/lab-handover', '#/lab-returns', '#/lab-requests', '#/shipments-receive'];
const CENTRAL_ROUTES = ['#/labs', '#/lab-view', '#/central-stock', '#/central-requests', '#/central-shipments', '#/central-import', '#/reports'];

function canAccess(routeRaw) {
  const route = baseRoute(routeRaw);

  if (route && route.startsWith('#/item')) return true;
  if (route === '#/dashboard') return true;
  if (LAB_ROUTES.includes(route)) return state.role === 'lab';
  if (CENTRAL_ROUTES.includes(route)) return state.role === 'central';
  return true;
}
function renderNav() {
  const nav = $('#nav');
  if (!nav) return;
  nav.innerHTML = '';

  const cur = baseRoute(state.route);

  for (const item of NAVS[state.role]) {
    const el = document.createElement('div');
    el.className = 'nav-item';
    el.dataset.href = item.href;
    el.innerHTML = `<span>${item.icon}</span><span>${item.label}</span>`;
    if (cur === item.href) el.classList.add('active');
    el.onclick = () => navigate(item.href);
    nav.appendChild(el);
  }
}

function __handleItemDeepLink() {
  const q = location.hash.split('?')[1];
  if (!q) return;
  const params = new URLSearchParams(q);
  const id = params.get('id') || params.get('item');   // ⬅️ thêm get('id')
  if (!id) return;
  const item = state.data.items.find(it => it.id === id);
  if (item) viewCentralItem(item.id);
}




function refreshDashboardActivityCard() {
  if (state.route !== '#/dashboard') return;
  const el = document.getElementById('recentActivityCard');
  if (!el) return;
  const body = (state.role === 'lab')
    ? renderRecentActivity(12, state.ui.activityFilter)
    : renderCentralActivity(12, state.ui.centralActivityFilter);
  el.innerHTML = `
    <h1>Hoạt động gần đây</h1>
    <div class="muted" style="margin-bottom:6px">Cập nhật khi bạn thao tác mượn/trả/duyệt.</div>
    ${body}
  `;
}

let _navInternal = false;

function navigate(route) {
  if (!canAccess(route)) { toast('Bạn không có quyền truy cập trang này'); return; }
  const from = state.route;
  if (from === '#/scan') { try { stopScan(); } catch { } }

  _navInternal = true;                 // ✅ báo hiệu "đang navigate nội bộ"
  state.route = route;
  location.hash = route;               // sẽ kích hoạt hashchange
}

window.addEventListener('hashchange', () => {
  const wasInternal = _navInternal;
  state.route = location.hash || '#/dashboard';

  if (!canAccess(state.route)) {
    navigate('#/dashboard');
    return;
  }

  renderNav();
  renderPage();
  __handleItemDeepLink();



  if (wasInternal) _navInternal = false;
});



$('#roleSelect')?.addEventListener('change', (e) => {
  const fixed = state.authUser?.defaultRole || 'lab';
  e.target.value = fixed;
  state.role = fixed;
  toast('Vai trò cố định theo tài khoản.');
  renderNav(); renderPage();
});

/***** DATA + INVENTORY HELPERS *****/
function typeName(id) { return state.data.itemTypes.find(t => t.id === id)?.name || id; }
function centralAvailableByType(t) { return state.data.items.filter(x => x.type_id === t && x.state === 'available@central').length; }
function pickFromCentral(t, qty) {
  const picked = []; for (const it of state.data.items) {
    if (picked.length >= qty) break;
    if (it.type_id === t && it.state === 'available@central') { it.state = 'in_transit'; picked.push(it); }
  }
  return picked;
}
function pickFromCentralGroup(groupKey, qty) {
  const [code, name] = groupKey.split('||');
  const picked = [];
  for (const it of state.data.items) {
    if (picked.length >= qty) break;
    if (it.state !== 'available@central') continue;

    const itCode = it.asset_code || '-';
    const itName = it.asset_name || it.name || '(chưa đặt tên)';

    if (itCode === code && itName === name) {
      it.state = 'in_transit';     // giống logic cũ
      picked.push(it);
    }
  }
  return picked;
}

function centralAvailableByGroup(groupKey) {
  if (!groupKey) return 0;
  const [code, name] = groupKey.split('||');
  return state.data.items.filter(it => {
    if (it.state !== 'available@central') return false;
    const itCode = it.asset_code || '-';
    const itName = it.asset_name || it.name || '(chưa đặt tên)';
    return itCode === code && itName === name;
  }).length;
}


// Gom nhóm theo asset_code||asset_name cho tồn kho của 1 Lab
function getLabAvailableGroups(labId) {
  const groups = {};
  for (const it of (state.data.items || [])) {
    if (!it || it.lab_id !== labId) continue;

    // nhóm theo cặp code + name để đúng demo của bạn
    const code = it.asset_code || '-';
    const name = it.asset_name || it.name || '(chưa đặt tên)';
    const key  = code + '||' + name;

    if (!groups[key]) {
      groups[key] = { key, asset_code: code, asset_name: name, count: 0 };
    }
    groups[key].count++;
  }
  // nhiều nhóm → nhóm nhiều thiết bị lên đầu
  return Object.values(groups).sort((a, b) => b.count - a.count);
}

// Debounce + giữ focus cho ô tìm kiếm tồn kho Lab
function setLabInvSearch(v) {
  // Lưu nguyên text người dùng (KHÔNG lowerCase ở đây)
  state.ui.labInvSearch = String(v || '');
  state.ui.labInvPage = 1; // gõ thì luôn về trang 1

  // Hủy timer cũ nếu đang chờ
  if (state.ui._labInvSearchTimer) clearTimeout(state.ui._labInvSearchTimer);

  // Lấy vị trí con trỏ hiện tại (nếu có)
  let caret = null;
  try {
    const el = document.getElementById('labInvSearch');
    if (el) caret = el.selectionStart;
  } catch {}

  // Debounce render để tránh re-render mỗi phím bấm
  state.ui._labInvSearchTimer = setTimeout(() => {
    renderPage();
    // Sau khi render, focus lại input + khôi phục caret
    requestAnimationFrame(() => {
      const el = document.getElementById('labInvSearch');
      if (el) {
        el.focus();
        try {
          const pos = Number.isFinite(caret) ? caret : el.value.length;
          el.setSelectionRange(pos, pos);
        } catch {}
      }
    });
  }, 220); // 200–300ms tuỳ ý
}

function setLabInvGroup(key) {
  state.ui.labInvGroup = key || '';
  state.ui.labInvPage = 1; // đổi nhóm thì về trang 1
  renderPage();
}
function setLabInvPage(delta) {
  const size = state.ui.labInvPageSize || 10;
  const total = state.ui._labInvCount || 0;
  const maxPage = Math.max(1, Math.ceil(total / size));
  const cur = state.ui.labInvPage || 1;
  state.ui.labInvPage = Math.min(Math.max(1, cur + delta), maxPage);
  renderPage();
}




// Gom nhóm các thiết bị đang còn ở kho trung tâm, để Lab chọn khi gửi yêu cầu
function getCentralAvailableGroups() {
  const groups = {};
  for (const it of state.data.items) {
    if (!it || it.state !== 'available@central') continue;

    const code = it.asset_code || '-';
    const name = it.asset_name || it.name || '(chưa đặt tên)';
    const key = code + '||' + name;

    if (!groups[key]) {
      groups[key] = {
        key,
        asset_code: code,
        asset_name: name,
        count: 0
      };
    }
    groups[key].count++;
  }
  return Object.values(groups).sort((a, b) => b.count - a.count);
}


// Chuẩn hoá items của shipment (array/object -> array)
// Chuẩn hoá danh sách item trong shipment (hỗ trợ cả định dạng cũ và mới)
// Chuẩn hoá danh sách item bên trong 1 shipment
function itemsOf(s) {
  // đã là mảng rồi → dùng luôn
  if (Array.isArray(s.items)) return s.items;

  // Firebase thường trả về dạng { "0": {...}, "1": {...} } → convert sang mảng
  if (s.items && typeof s.items === 'object') {
    return Object.values(s.items);
  }

  // không có gì
  return [];
}


function countItems(s) {
  return itemsOf(s).length;
}


// Sinh ID/serial khi thêm item central
const SERIAL_BASE = { 'type-LAP': 1000, 'type-OSC': 2000, 'type-PSU': 3000 };
const SERIAL_PREFIX = { 'type-LAP': 'LAP-', 'type-OSC': 'OSC-', 'type-PSU': 'PSU-' };
function nextCentralId(typeId) {
  const short = (typeId || '').replace('type-', ''); const re = new RegExp(`^C-${short}-([0-9]+)$`);
  const nums = state.data.items.map(i => i.id.match(re)?.[1]).map(n => parseInt(n, 10)).filter(Number.isFinite);
  const next = (nums.length ? Math.max(...nums) : 0) + 1; return `C-${short}-${next}`;
}
function nextSerial(typeId) {
  const prefix = SERIAL_PREFIX[typeId] || (typeId.replace('type-', '') + '-');
  const base = SERIAL_BASE[typeId] ?? 1;
  const nums = state.data.items.filter(i => i.type_id === typeId && i.serial?.startsWith(prefix))
    .map(i => parseInt(i.serial.slice(prefix.length), 10)).filter(Number.isFinite);
  const next = (nums.length ? Math.max(...nums) : base) + 1; return `${prefix}${next}`;
}
// Đếm số thiết bị hiện đang available@lab trong 1 phòng lab cụ thể
function labAvailableById(labId) {
  return state.data.items.filter(i =>
    i.state === 'available@lab' &&
    i.lab_id === labId
  ).length;
}

// Tạo danh sách phòng Lab mặc định trong DB nếu chưa có
async function seedLabsIfEmpty() {
  const current = await getAll(DB_LABS);
  // nếu DB_LABS đã có rồi thì thôi khỏi seed
  if (current && Object.keys(current).length) return;

  const defaults = [
    { id: 'LAB-E201', name: 'Phòng Lab E201' },
    { id: 'LAB-E202', name: 'Phòng Lab E202' },
    { id: 'LAB-E203', name: 'Phòng Lab E203' }
  ];

  for (const L of defaults) {
    await saveData(DB_LABS, L.id, L);
  }
}




// Tải thư viện decode QR (jsQR) khi cần
async function loadJs(url) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = url; s.onload = res; s.onerror = rej; document.head.appendChild(s);
  });
}

/* ✅ Chỉ khai báo 1 lần — tránh trùng biến */
if (typeof window._qrStream === 'undefined') {
  window._qrStream = null;
  window._qrRaf    = 0;
  window._qrShpId  = null;
  window._qrFacing = 'environment';
}

/* ✅ KHÔNG cần `let _qrStream = null, _raf = 0;` nữa */

async function startScan() {
  try {
    await ensureJsQR();   // loader jsQR @1.4 (bạn đã có)

    const video = document.getElementById('qrVideo');
    const out   = document.getElementById('qrOut');

    // dọn stream cũ
    cancelAnimationFrame(window._qrRaf || 0);
    window._qrRaf = 0;
    if (window._qrStream) {
      try { window._qrStream.getTracks().forEach(t => t.stop()); } catch {}
      window._qrStream = null;
    }

    // mở camera (ưu tiên camera sau)
    const facing = window._qrFacing || 'environment';
    window._qrStream = await navigator.mediaDevices.getUserMedia({
      video : { facingMode: { ideal: facing } },
      audio : false
    });

    // chống chặn autoplay
    video.muted = true;
    video.setAttribute('playsinline', '');
    video.srcObject = window._qrStream;
    await video.play();

    // canvas đọc ảnh: bật willReadFrequently để jsQR nhanh/ổn định
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    // throttle cập nhật UI để khỏi spam DOM (mượt hơn)
    let lastUi = 0;

    const tick = () => {
      if (!window._qrStream) return;

      if (video.videoWidth && video.videoHeight) {
        canvas.width  = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        const img  = ctx.getImageData(0, 0, canvas.width, canvas.height);
        // tăng khả năng nhận: thử cả 2 hướng đảo màu
        const code = window.jsQR && jsQR(img.data, canvas.width, canvas.height, {
          inversionAttempts: 'attemptBoth'
        });

        if (code && code.data) {
          // cho người dùng biết đã thấy QR
          if (out && (performance.now() - lastUi > 150)) {
            out.textContent = 'Đã đọc: ' + String(code.data).slice(0, 150);
            lastUi = performance.now();
          }
          // đối chiếu shipment & tick
          handleShipmentQrPayload(code.data);
        } else {
          if (out && (performance.now() - lastUi > 400)) {
            out.textContent = 'Đang tìm QR… (giữ thẳng mã / tiến gần hơn / tăng sáng)';
            lastUi = performance.now();
          }
        }
      }
      window._qrRaf = requestAnimationFrame(tick);
    };

    window._qrRaf = requestAnimationFrame(tick);

  } catch (e) {
    console.error('scan error', e);
    const out = document.getElementById('qrOut');
    if (out) out.textContent = 'Không mở được camera. Hãy kiểm tra quyền truy cập camera.';
  }
}

// Trích xuất serial / itemId từ chuỗi QR (linh hoạt nhiều format)
function extractQrKey(str) {
  if (!str) return '';

  // TH1: JSON {"serial":"M-12","id":"ITEM-123"}
  try {
    const o = JSON.parse(str);
    if (o && (o.serial || o.id)) return (o.serial || o.id) + '';
  } catch {}

  // TH2: Chuỗi có dạng "EF|serial|id" hoặc "available@central|serial|id"
  const parts = String(str).split('|');
  if (parts.length >= 2) {
    // ưu tiên serial ở cột 2, nếu fail dùng id ở cột 3
    return (parts[1] || parts[2] || '').trim();
  }

  // TH3: fallback — lấy “từ” dài nhất có chữ/số/dấu gạch
  const m = String(str).match(/[A-Za-z0-9\-_]{3,}/g);
  if (m && m.length) return m.sort((a,b)=>b.length-a.length)[0];

  return '';
}



// vòng lặp decode QR (có guard nếu modal đóng)
function beginQrDecode(video, outEl) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently:true });

  const tick = () => {
    if (!window._qrStream) return;
    const out = document.getElementById('qrOut');
    if (!out) { stopScan(); return; } // modal đóng

    if (video.videoWidth && video.videoHeight) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const img  = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = window.jsQR && jsQR(img.data, canvas.width, canvas.height, {
        inversionAttempts: 'attemptBoth'
      });

      if (code && code.data) {
        out.textContent = 'Đã đọc: ' + String(code.data).slice(0, 150);
        if (typeof handleShipmentQrPayload === 'function') handleShipmentQrPayload(code.data);
      } else {
        out.textContent = 'Đang tìm QR… (tiến gần hơn / tăng sáng / giữ thẳng mã)';
      }
    }
    window._qrRaf = requestAnimationFrame(tick);
  };
  window._qrRaf = requestAnimationFrame(tick);
}




/* ===== QR scan core: thay bản robust hơn ===== */
function stopScan() {
  cancelAnimationFrame(window._qrRaf || 0); window._qrRaf = 0;
  if (window._qrStream) { try { window._qrStream.getTracks().forEach(t => t.stop()); } catch {} window._qrStream = null; }
}

function switchCamera() {
  window._qrFacing = window._qrFacing === 'environment' ? 'user' : 'environment';
  stopScan(); startScan();
}





// ok ok ĐỔI TÊN: trước đây là function handleQrPayload(data) { ... đối chiếu shipment ... }
function handleShipmentQrPayload(rawData) {
  const raw = String(rawData || '').trim();
  let id = raw, serial = raw;

  // --- Bảo vệ null: luôn có out để hiển thị ---
  let out = document.getElementById('qrOut');
  if (!out) {
    const modalBody = document.querySelector('#qrModal .modal-body');
    out = document.createElement('div');
    out.id = 'qrOut';
    out.className = 'muted-2';
    out.textContent = '(QR fallback created)';
    if (modalBody) modalBody.appendChild(out);
  }

  // --- 1️⃣ Nếu là URL (vd: http://...#/item?id=ITM-123) ---
  try {
    const u = new URL(raw);
    id = u.searchParams.get('id') || id;
    serial = u.searchParams.get('serial') || serial || u.pathname.split('/').pop();
  } catch {}

  // --- 2️⃣ Nếu là JSON (vd: {"id":"ITM-123","serial":"M-30"}) ---
  try {
    const o = JSON.parse(raw);
    id = o.id || o.item_id || id;
    serial = o.serial || serial || o.sn;
  } catch {}

  // --- 3️⃣ Nếu là chuỗi text mô tả (vd: EquipFlow • Asset Card Serial: M-30 ...) ---
  if (!/https?:/i.test(raw) && /Asset\s*Card\s*Serial\s*:\s*([A-Za-z0-9\-]+)/i.test(raw)) {
    const m = raw.match(/Asset\s*Card\s*Serial\s*:\s*([A-Za-z0-9\-]+)/i);
    if (m && m[1]) serial = m[1].trim();
  }

  // --- Đối chiếu với danh sách shipment ---
  let matchedId = null;
  const shp = (state.data.shipments || []).find(x => x.id === window._qrShpId);
  const items = state.data.items || [];

  // Nếu ID nằm trong whitelist → khớp
  if (window._qrWhitelistIds && window._qrWhitelistIds.has(id)) {
    matchedId = id;
  } else {
    // So serial giữa các item trong shipment
    for (const _id of (shp?.item_ids || [])) {
      const it = items.find(x => x.id === _id);
      if ((it?.serial || '').toLowerCase() === String(serial).toLowerCase()) {
        matchedId = _id;
        break;
      }
    }
  }

  // --- Hiển thị kết quả ---
if (!out) return;

if (matchedId) {
  // ✅ Khi QR khớp
  const it = items.find(x => x.id === matchedId) || {};
  const label = (it.serial || it.id) + ' – ' + (it.asset_name || it.name || '');
  out.innerHTML = `<span class="pill ok">Khớp: ${label}</span>`;
  console.log('✅ markReceive OK', window._qrShpId, matchedId);
  if (typeof markReceive === 'function') markReceive(window._qrShpId, matchedId, 'ok');
  if (navigator.vibrate) try { navigator.vibrate(40); } catch {}
} else {
  // ❌ Khi QR KHÔNG khớp
  out.innerHTML = `<span class="pill bad">Không khớp: ${raw.slice(0, 180)}</span>`;

  const shp = (state.data.shipments || []).find(x => x.id === window._qrShpId);
  const items = state.data.items || [];
  let foundInShipment = false;

  if (shp && typeof markReceive === 'function') {
    for (const _id of (shp.item_ids || [])) {
      const it = items.find(x => x.id === _id);
      if ((it?.serial || '').toLowerCase() === String(serial).toLowerCase()) {
        console.log('❌ markReceive FAIL', window._qrShpId, _id, serial);
        markReceive(window._qrShpId, _id, 'fail');
        foundInShipment = true;
        break;
      }
    }

    // ⚠️ Nếu không có trong shipment → tạo dòng "ngoài shipment"
    if (!foundInShipment) {
      console.warn('⚠️ Thiết bị ngoài shipment:', serial);

      const tableBody = document.querySelector('#shipmentModalContent tbody');
      if (tableBody) {
        const existing = tableBody.querySelector(`tr[data-extra='${serial}']`);
        if (!existing) {
          tableBody.insertAdjacentHTML('beforeend', `
            <tr data-extra="${serial}" class="fail" style="background:rgba(255,107,107,.1);">
              <td>*</td>
              <td>${serial}</td>
              <td colspan="2">(Thiết bị ngoài shipment)</td>
            </tr>
          `);
        }
      }
    }
  } else {
    console.warn('⚠️ Không tìm thấy shipment hoặc markReceive chưa định nghĩa');
  }
}

}






function stopScan() {
  if (_raf) cancelAnimationFrame(_raf), _raf = 0;
  if (_qrStream) { _qrStream.getTracks().forEach(t => t.stop()); _qrStream = null; }
}

function handleQrPayload(text) {
  const fillAndGo = (serial) => {
    if (!serial) { toast('Không tìm được serial từ QR'); return; }
    const s = String(serial).trim();

    // ưu tiên target do người dùng chọn trước khi vào scan
    const target = state.ui.scanTarget || 'auto';

    if (target === 'return') {
      state.ui.pendingReturnSerial = s;
      navigate('#/lab-returns');
    } else if (target === 'loan') {
      state.ui.pendingSerial = s;
      navigate('#/lab-handover');
    } else {
      // auto: nếu đang ở returns thì trả, ngược lại mượn
      if (state.route === '#/lab-returns') {
        state.ui.pendingReturnSerial = s;
        navigate('#/lab-returns');
      } else {
        state.ui.pendingSerial = s;
        navigate('#/lab-handover');
      }
    }
  };

  // URL: http(s)://.../#/item?id=...
  if (/^https?:\/\//i.test(text || '')) {
    try {
      const u = new URL(text);
      let id = null;
      const m = (u.hash || '').match(/#\/item\?id=([^&]+)/);
      if (m) id = decodeURIComponent(m[1]);
      if (!id) id = u.searchParams.get('id');
      if (id) {
        const it = state.data.items.find(i => i.id === id);
        if (it?.serial) { fillAndGo(it.serial); return; }
        navigate(`#/item?id=${id}`); return;
      }
    } catch { }
  }

  // JSON: {"id":"...","serial":"..."}
  try {
    const j = JSON.parse(text);
    if (j.serial) { fillAndGo(j.serial); return; }
    if (j.id) {
      const it = state.data.items.find(i => i.id === j.id);
      if (it?.serial) { fillAndGo(it.serial); return; }
      navigate(`#/item?id=${j.id}`); return;
    }
  } catch { }

  // TEXT nhiều dòng: “Serial: …”
  const s = String(text || '');
  const mSerial = s.match(/Serial\s*:\s*([A-Za-z0-9\-]+)/i);
  if (mSerial) { fillAndGo(mSerial[1]); return; }

  const mId = s.match(/ID\s*:\s*([A-Za-z0-9\-]+)/i);
  if (mId) {
    const it = state.data.items.find(i => i.id === mId[1]);
    if (it?.serial) { fillAndGo(it.serial); return; }
  }

  // cuối cùng coi như 1 token là serial
  if (!/\n/.test(s) && /\w/.test(s)) { fillAndGo(s.trim()); return; }

  toast('QR không hợp lệ hoặc không nhận dạng được.');
}

function goScan(target = 'auto') {
  state.ui.scanTarget = target;        // nhớ mục tiêu: loan/return/auto
  navigate('#/scan');
}

/***** URL QUERY HELPERS *****/
function getQuery() { try { return Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || '')); } catch (e) { return {}; } }

/***** PAGES *****/
const PAGES = {
  '#/dashboard': () => {
    const centralStock = state.data.items.filter(i => i.state === 'available@central').length;
    const labStockMine = state.data.items.filter(i => i.state === 'available@lab' && i.lab_id === state.labId).length;
    const labsStockAll = state.data.items.filter(i => i.state === 'available@lab').length;
    const loansOpen = state.data.loans.filter(l => !l.returned_at).length;
    const quick = state.role === 'lab'
      ? `<button class="btn" onclick="navigate('#/lab-handover')">➕ Tạo loan</button>
         <button class="btn" onclick="navigate('#/lab-requests')">📝 Yêu cầu hàng</button>`
      : `<button class="btn" onclick="navigate('#/central-requests')">✅ Duyệt yêu cầu</button>
         <button class="btn" onclick="navigate('#/central-shipments')">🚚 Quản lý shipment</button>`;
    const secondCard = (state.role === 'lab')
      ? `<div class="card sm-4"><div class="kpi"><div class="num">${labStockMine}</div><div><div class="tag">Lab ${state.labId}</div><div class="muted-2">Items available</div></div></div></div>`
      : `<div class="card sm-4" style="cursor:pointer" onclick="navigate('#/labs')">
          <div class="kpi"><div class="num">${labsStockAll}</div>
          <div><div class="tag">Phòng Lab</div><div class="muted-2">Items available</div></div>
          </div>
          </div>`;
    return `
    <div class="cards">
      <div class="card sm-4"><div class="kpi"><div class="num">${centralStock}</div><div><div class="tag">Kho trung tâm</div><div class="muted-2">Items available</div></div></div></div>
      ${secondCard}
       <div class="card sm-4"><div class="kpi"><div class="num">${loansOpen}</div><div><div class="tag">Đang mượn</div><div class="muted-2">Loans open</div></div></div></div>
      <div class="card sm-8" id="recentActivityCard">
        <h1>Hoạt động gần đây</h1>
        <div class="muted" style="margin-bottom:6px">Cập nhật khi bạn thao tác mượn/trả/duyệt.</div>
        ${state.role === 'lab'
        ? renderRecentActivity(12, state.ui.activityFilter)
        : renderCentralActivity(12, state.ui.centralActivityFilter)
      }
      </div>
      <div class="card sm-4"><h2>Nhanh</h2><div class="toolbar">${quick}</div></div>
    </div>`;
  },


"#/lab-wrong-items": () => {
  const items = state.data.items || [];
  const labId = state.labId;

  // Lọc ra tất cả thiết bị mà Lab đã đánh dấu X
  const wrongItems = items.filter(it =>
    it.state === "wrong@lab" &&
    it.lab_id === labId
  );

  // Nếu không có sai khác
  if (!wrongItems.length) {
    return `
      <div class="page">
        <h1>Sai khác của Lab</h1>
        <p class="muted">Không có thiết bị sai khác nào.</p>
      </div>
    `;
  }

  // Build HTML rows
  const rows = wrongItems.map((it, idx) => {
    const discId = `DISC-${it.id}`;
    const shp = it.source_shipment || "-";
    const time = it.wrong_flagged_at
      ? new Date(it.wrong_flagged_at).toLocaleString('vi-VN')
      : "-";

    return `
      <tr>
        <td>${discId}</td>
        <td>${shp}</td>
        <td>${it.asset_name || it.name || '(Không rõ)'}</td>
        <td>${it.serial || '-'}</td>
        <td>${time}</td>
        <td><span class="pill warn">pending</span></td>
        <td>-</td>
      </tr>
    `;
  }).join('');

  return `
    <div class="page">
      <h1>Sai khác của Lab</h1>
      <table>
        <thead>
          <tr>
            <th>Mã báo</th>
            <th>Shipment</th>
            <th>Thiết bị</th>
            <th>Serial</th>
            <th>Thời gian</th>
            <th>Trạng thái</th>
            <th>Hành động</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
},



  '#/lab-inventory': () => {
  const labId = state.labId;
  const all = state.data.items || [];

  // ===== nhóm cho dropdown + search nhóm
  let groups = getLabAvailableGroups(labId);
  const kwRaw = state.ui.labInvSearch || '';
  const kw = _norm(kwRaw);             // <<< CHANGED >>>

  if (kw) {
    groups = groups.filter(g =>
      _norm(g.asset_code).includes(kw) ||
      _norm(g.asset_name).includes(kw)
    );
  }

  const sel = state.ui.labInvGroup || '';

  // ===== filter theo chọn nhóm (nếu có)
  const itemsBase = all.filter(it =>
  it.state === 'available@lab' &&
  (it.lab_id === labId || it.current_lab === labId)
);

  const itemsByGroup = !sel ? itemsBase : itemsBase.filter(it => { // <<< CHANGED >>>
    const [code, name] = sel.split('||');
    const itCode = it.asset_code || '-';
    const itName = it.asset_name || it.name || '(chưa đặt tên)';
    return itCode === code && itName === name;
  });

  // ===== filter theo từ khoá cho BẢNG (serial/mã/tên/model/loại)  <<< CHANGED >>>
  const items = kw
    ? itemsByGroup.filter(it => {
        const hay = [
          it.serial,
          it.asset_code,
          it.asset_name,
          it.name,
          it.model,
          typeName(it.type_id)
        ].map(_norm).join(' ');
        return hay.includes(kw);
      })
    : itemsByGroup;

  // ===== pagination
  const size = state.ui.labInvPageSize || 10;
  const page = state.ui.labInvPage || 1;
  const total = items.length;
  state.ui._labInvCount = total;
  const maxPage = Math.max(1, Math.ceil(total / size));
  const safePage = Math.min(Math.max(1, page), maxPage);
  if (safePage !== page) state.ui.labInvPage = safePage;
  const start = (safePage - 1) * size;
  const visibleRows = items.slice(start, start + size);

  // ===== options dropdown
  const opts = [
    `<option value="">(Tất cả thiết bị của Lab)</option>`,
    ...groups.map(g => {
      const labelCode = g.asset_code && g.asset_code !== '-' ? (g.asset_code + ' – ') : '';
      return `<option value="${g.key}" ${g.key === sel ? 'selected' : ''}>${labelCode}${g.asset_name} (${g.count})</option>`;
    })
  ].join('');

  // ===== hàng bảng
  const rows = (visibleRows.length
    ? visibleRows.map(it => {
        const name = it.asset_name || it.name || it.description || '(Chưa đặt tên)';
        const pill =
  it.state === 'available@lab' ? 'ok' :
  it.state === 'wrong@lab' ? 'bad' :
  (it.state && String(it.state).includes('in_transit')) ? 'warn' :
  'muted';

        return `
          <tr>
            <td>${it.serial || ''}</td>
            <td>${name}</td>
            <td>${typeName(it.type_id)}</td>
            <td><span class="pill ${pill}">${it.state || ''}</span></td>
            <td><button class="btn" onclick="openDeviceDetail && openDeviceDetail('${it.id||''}','${it.serial||''}')">Xem</button></td>
          </tr>`;
      }).join('')
    : `<tr><td colspan="5" class="muted-2" style="text-align:center">(Không có thiết bị phù hợp)</td></tr>`
  );

  // ===== thống kê THEO NHÓM (hoặc toàn Lab nếu chưa chọn)
  const inLab = itemsBase; // đã lọc theo labId ở trên                  // <<< CHANGED >>>
  const inGroup = sel
    ? inLab.filter(it => {
        const [code, name] = sel.split('||');
        const itCode = it.asset_code || '-';
        const itName = it.asset_name || it.name || '(chưa đặt tên)';
        return itCode === code && itName === name;
      })
    : inLab;

  const totalSel     = inGroup.length;
  const availableSel = inGroup.filter(i => i.state === 'available@lab').length;
  const loaningSel   = inGroup.filter(i => i.state === 'loaned').length;

  const headerNote = sel
    ? `Nhóm: <b>${sel.replace('||',' – ')}</b>`
    : `(Tất cả thiết bị của Lab)${kw ? ` · Từ khoá: "${kwRaw}"` : ''}`; // <<< CHANGED >>>

  // ===== view
  return `
    <div class="cards">
      <div class="card">
        <h1>Tồn kho Lab ${labId}</h1>
        <div class="muted-2" style="margin-bottom:10px">
          ${headerNote} · Tổng: <b>${totalSel}</b> · available@lab: <b>${availableSel}</b> · đang mượn: <b>${loaningSel}</b>
        </div>

        <div class="grid cols-3" style="margin: 6px 0 14px">
          <div>
            <label>Tìm thiết bị</label>
            <input
              id="labInvSearch"
              placeholder="Gõ để lọc..."
              value="${state.ui.labInvSearch || ''}"
              oninput="setLabInvSearch(this.value)"
            />
          </div>
          <div>
            <label>Chọn thiết bị</label>
            <select id="labInvSelect" onchange="setLabInvGroup(this.value)">
              ${opts}
            </select>
          </div>
          <div></div>
        </div>

        <table>
          <thead>
            <tr>
              <th>Serial</th>
              <th>Tên thiết bị</th>
              <th>Loại</th>
              <th>Trạng thái</th>
              <th></th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px">
          <div class="muted-2" style="font-size:12px">
            Trang ${safePage} / ${maxPage} — Tổng ${total}
          </div>
          <div class="toolbar">
            <button class="btn" onclick="setLabInvPage(-1)">← Trước</button>
            <button class="btn" onclick="setLabInvPage(+1)">Sau →</button>
          </div>
        </div>
      </div>
    </div>

    <!-- popup xem thiết bị -->
    <div id="deviceModal" class="modal hidden">
      <div class="modal-body">
        <div class="modal-header">
          <h2 id="deviceModalTitle">Thiết bị</h2>
          <button class="btn" onclick="closeDeviceDetail && closeDeviceDetail()">Đóng</button>
        </div>
        <div id="deviceModalContent"></div>
      </div>
    </div>
  `;
},





  '#/lab-handover': () => `
  <div class="cards">
    <div class="card sm-6">
      <h1>Giao phát (mượn)</h1>

      <div class="grid cols-2">
        <div>
          <label>MSSV</label>
          <input id="hv_mssv" placeholder="VD: 20123456" />
        </div>
        <div>
          <label>QR thiết bị (serial)</label>
          <input id="hv_serial" placeholder="VD: LAP-1001" />
        </div>
      </div>

      <div class="grid cols-2" style="margin-top:10px">
        <div>
          <label>Hạn trả (ngày)</label>
          <input id="hv_days" type="number" min="1" max="30" value="7" />
        </div>
        <div>
          <label>Ghi chú</label>
          <input id="hv_note" placeholder="(tuỳ chọn)" />
        </div>
      </div>

      <div class="toolbar" style="margin-top:12px">
        <button class="btn" onclick="goScan('loan')">📷 Quét QR</button>
        <button class="btn primary" onclick="createLoan()">Xác nhận mượn</button>
      </div>
    </div>

    <div class="card sm-6">
      <h2>Loans đang mở</h2>
      <div id="loansOpen"></div>
    </div>
  </div>
`,


  '#/lab-returns': () => `
    <div class="cards">
      <div class="card sm-6">
        <h1>Thu hồi (trả)</h1>
        <div class="grid cols-2">
          <div><label>QR thiết bị (serial)</label><input id="rt_serial" placeholder="VD: LAP-1001" /></div>
          <div><label>&nbsp;</label><button class="btn" onclick="goScan('return')">📷 Quét QR</button></div>
        </div>
        <div class="toolbar" style="margin-top:12px">
          <button class="btn primary" onclick="returnLoan()">Xác nhận trả</button>
        </div>
      </div>
      <div class="card sm-6">
        <h2>Lịch sử gần đây</h2>
        <div id="loansHistory"></div>
      </div>
    </div>
  `,



'#/lab-requests': () => {
  // giỏ tạm để gửi nhiều nhóm cùng lúc
  state.ui = state.ui || {};
  state.ui.labRequestCart = state.ui.labRequestCart || [];

  // 1) Lấy danh sách nhóm đang available ở central
  const groups = getCentralAvailableGroups(); // bạn đã có hàm này
  const options = groups.length
    ? groups.map(g => {
        const labelCode = g.asset_code && g.asset_code !== '-' ? g.asset_code + ' – ' : '';
        return `<option value="${g.key}">${labelCode}${g.asset_name} (còn ${g.count})</option>`;
      }).join('')
    : `<option value="">(Kho trung tâm hiện không còn thiết bị nào)</option>`;

  // 2) Bảng giỏ tạm (các món lab chọn nhưng chưa gửi)
  const cart = state.ui.labRequestCart;
  const cartRows = cart.length
    ? cart.map((it, idx) => `
        <tr>
          <td>${idx + 1}</td>
          <td>${it.label}</td>
          <td style="text-align:center">${it.qty}</td>
          <td><button class="btn" onclick="labReqRemoveFromCart(${idx})">Xoá</button></td>
        </tr>
      `).join('')
    : `<tr><td colspan="4" class="muted-2" style="text-align:center">Chưa có nhóm nào trong danh sách</td></tr>`;

  // 3) Bảng yêu cầu của lab (giữ nguyên như cũ)
  const rows = (state.data.labRequests || [])
    .filter(r => r.lab_id === state.labId)
    .map(r => {
      const lines = (r.lines || []).map(l => {
        // nếu là request kiểu mới (theo group central)
        if (l.central_group_key) {
          const [code, name] = l.central_group_key.split('||');
          return `${code !== '-' ? code + ' – ' : ''}${name}: 
                  <b>${l.qty_requested}</b> yêu cầu, 
                  <b>${l.qty_approved || 0}</b> duyệt`;
        }
        // fallback: kiểu cũ theo type_id
        return `${typeName(l.type_id)}: 
                <b>${l.qty_requested}</b> yêu cầu, 
                <b>${l.qty_approved || 0}</b> duyệt`;
      }).join(' · ');

      return `
        <tr>
          <td>${r.id}</td>
          <td>${r.status || 'pending'}</td>
          <td>${lines}</td>
          <td>${r.created_at || '-'}</td>
          <td>${r.approved_at || '-'}</td>
        </tr>`;
    }).join('') || `<tr><td colspan="5" class="muted-2">(Chưa có yêu cầu)</td></tr>`;

  // 4) Trả về HTML
  return `
  <div class="cards">
    <div class="card sm-6">
      <h1>Tạo yêu cầu nhận hàng</h1>

      <!-- form tạo yêu cầu -->
      <div class="req-form">
        <div class="req-row">
          <div class="req-field">
  <label>Nhóm thiết bị trong kho trung tâm</label>
<input id="rq_search" class="input" placeholder="Nhập để tìm..." oninput="filterRqGroups()" />
<select id="rq_group" style="margin-top:6px;">${options}</select>


</div>

          <div class="req-field req-qty">
            <label>Số lượng</label>
            <input id="rq_qty" type="number" min="1" value="1" />
          </div>
          <div class="req-actions">
            <button class="btn secondary" onclick="labReqAddToCart()">Thêm</button>
            <button class="btn primary" onclick="labReqSendCart()">Gửi yêu cầu</button>
          </div>
        </div>
        <p class="muted-2" style="margin-top:8px">
          * Danh sách trên chỉ hiển thị các nhóm hiện còn trạng thái <b>available@central</b>.
        </p>
      </div>

      <h3 style="margin-top:16px;">Danh sách sẽ gửi</h3>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Nhóm</th>
            <th>SL</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${cartRows}</tbody>
      </table>
    </div>

    <div class="card sm-6">
      <h2>Yêu cầu của Lab ${state.labId}</h2>
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>Trạng thái</th>
            <th>Chi tiết</th>
            <th>Thời gian yêu cầu</th>
            <th>Thời gian duyệt</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </div>
`;

},



  '#/shipments-receive': () => {
  const labId = state.labId;
  const allItems = state.data.items || [];
  const allDiscrepancies = state.data.discrepancies || [];

  const rows = (state.data.shipments || [])
    .filter(s => s.to_lab_id === labId && s.status !== 'received')
    .map(s => {
      // ===== gom tên để hiển thị ngắn =====
      const itemNames = getShipmentItemNamesForLab(s, allItems);
      const namesShort =
        itemNames.length > 2
          ? itemNames.slice(0, 2).join(', ') + '…'
          : itemNames.join(', ');

      const kind = s.repair_id
        ? '🛠️ Hàng sửa trả về'
        : '📦 Cấp từ kho trung tâm';

      const count =
        Array.isArray(s.item_ids) && s.item_ids.length
          ? s.item_ids.length
          : (Array.isArray(s.items) ? s.items.length : 0);

      const created = s.created_at
        ? (typeof s.created_at === 'number'
            ? new Date(s.created_at).toLocaleString('vi-VN')
            : s.created_at)
        : '';

      // ===== trạng thái nhận hàng của Lab =====
      // ===== trạng thái nhận hàng của Lab (mới) =====
        const hasDiscrepancy = allDiscrepancies.some(d => d.shipment_id === s.id);
        const handleState = getShipmentHandleState(s);

        let labReceiveStatus = '';

        if (s.status === 'received') {
          labReceiveStatus = '<span class="pill ok">Đã nhận</span>';
        } 
        else if (hasDiscrepancy) {
          labReceiveStatus = '<span class="pill warn">Đã báo sai khác</span>';
        }
        else {
          if (handleState === 'all') {
            labReceiveStatus = '<span class="pill ok">Đã xử lý</span>';
          } 
          else if (handleState === 'partial') {
            labReceiveStatus = '<span class="pill warn">Đang xử lý</span>';
          } 
          else {
            labReceiveStatus = '<span class="pill ghost">Chưa xử lý</span>';
          }
        }


      return `
        <tr>
          <td>${s.id}</td>
          <td>${s.status}</td>
          <td>
            <div><b>${namesShort}</b></div>
            <div class="muted-2">${kind}</div>
          </td>
          <td>${count} item${count > 1 ? 's' : ''}</td>
          <td>${created}</td>
          <td>${labReceiveStatus}</td>
          <td class="toolbar" style="gap:6px">
            <button class="btn" onclick="openShipmentPopup('${s.id}')">Xem</button>
          </td>
        </tr>
      `;
    })
    .join('') || `<tr><td colspan="7" class="muted-2">(Không có shipment chờ nhận)</td></tr>`;

  return `
    <div class="card">
      <h1>Nhận Shipment</h1>
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>Trạng thái</th>
            <th>Thiết bị / Loại</th>
            <th>Số lượng</th>
            <th>Tạo lúc</th>
            <th>Trạng thái nhận</th>
            <th>Thao tác</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>

    <!-- popup view shipment -->
    <div id="shipmentModal" class="modal hidden">
      <div class="modal-body">
        <div class="modal-header">
          <h2 id="shipmentModalTitle">Shipment</h2>
          <button class="btn" onclick="closeShipmentPopup()">Đóng</button>
        </div>
        <div id="shipmentModalContent"></div>
      </div>
    </div>
  `;
},





  


'#/central-add': () => {
  if (state.role !== 'central') {
    return `
      <div class="card">
        <h1>Thêm thiết bị</h1>
        <p class="muted">Chỉ Central Admin có quyền.</p>
      </div>`;
  }

  return `
    <div class="cards">
      <!-- CỘT TRÁI: FORM NHẬP -->
      <div class="card sm-6">
        <h1>Thêm tài sản vào kho trung tâm</h1>

        <!-- PHẦN 1: Định danh thiết bị -->
        <div style="margin-top:16px">
          <div class="muted-2" style="font-size:12px;font-weight:600;margin-bottom:6px">
            Định danh
          </div>

          <div class="grid cols-1" style="gap:12px">
            <div>
              <label>Serial / Mã duy nhất (để trống sẽ tự sinh)</label>
              <input id="addd_serial" placeholder="VD: EQ-1001" />
            </div>
          </div>
        </div>

        <!-- PHẦN 2: Thông tin ghi sổ -->
        <div style="border-top:1px solid rgba(255,255,255,.07);padding-top:16px;margin-top:16px">
          <div class="muted-2" style="font-size:12px;font-weight:600;margin-bottom:6px">
            Thông tin ghi sổ
          </div>

          <div class="grid cols-2" style="gap:12px">
            <div>
              <label>Số hiệu tài sản</label>
              <input id="addd_assetcode" placeholder="VD: 10401" />
            </div>

            <div>
              <label>Năm sử dụng</label>
              <input id="addd_year" placeholder="2019" />
            </div>
          </div>

          <div class="grid cols-2" style="gap:12px">
           <div>
            <label>Tên tài sản</label>
            <input id="addd_name" placeholder="Máy tính bộ LCD 22&quot; Asus" />
          </div>
          <div>
            <label>Số lượng (tạo bao nhiêu chiếc giống nhau)</label>
            <input id="addd_qty" type="number" min="1" value="1" />
          </div>
          </div>
        </div>

        <!-- PHẦN 3: Thông tin kỹ thuật -->
        <div style="border-top:1px solid rgba(255,255,255,.07);padding-top:16px;margin-top:16px">
          <div class="muted-2" style="font-size:12px;font-weight:600;margin-bottom:6px">
            Thông tin kỹ thuật
          </div>

          <div class="grid cols-2" style="gap:12px">
            <div>
              <label>Hãng sản xuất</label>
              <input id="addd_mfg" placeholder="Dell / Tektronix / Canon..." />
            </div>

            <div>
              <label>Model</label>
              <input id="addd_model" placeholder="Latitude 5520 / TBS1102B..." />
            </div>
          </div>

          <div class="grid cols-2" style="gap:12px; margin-top:12px">
            <div>
              <label>Tình trạng / % hao mòn</label>
              <input id="addd_condition" placeholder="Mới / hao mòn 10%" />
            </div>

            <div>
              <label>Nguồn</label>
              <input id="addd_source" placeholder="DA / Đề án / Viện trợ..." />
            </div>
          </div>

          <div style="margin-top:12px">
            <label>Thông số</label>
            <textarea id="addd_specs" placeholder="Core i7, DDR4 8GB, HDD 1TB, Việt Nam..."></textarea>
          </div>

          <div style="margin-top:12px">
            <label>Ghi chú</label>
            <input id="addd_notes" placeholder="Giao cho bộ môn A..." />
          </div>
        </div>

        <div class="toolbar" style="margin-top:16px">
          <button class="btn primary" onclick="addCentralItemDetailed()">
            Thêm & tạo QR
          </button>
        </div>
      </div>

      <!-- CỘT PHẢI: QR preview -->
      <div class="card sm-6">
        <h2>QR xem nhanh (sinh sau khi thêm)</h2>
        <div id="qrPreviewAdd"
             style="display:flex; gap:14px; align-items:flex-start; flex-wrap:wrap"></div>
      </div>
    </div>`;
},



  '#/item': () => {
    const q = getQuery();
    const id = q.id || null, serial = q.serial || null;
    let it = null;
    if (id) it = state.data.items.find(x => x.id === id);
    if (!it && serial) it = state.data.items.find(x => x.serial === serial);
    if (!it) return `<div class="card"><h1>Thiết bị</h1><p class="muted">Không tìm thấy thiết bị.</p></div>`;
    const meta = `
      <table>
        <tr><th style="width:180px">Serial</th><td>${it.serial || ''}</td></tr>
        <tr><th>Loại</th><td>${typeName(it.type_id)}</td></tr>
        <tr><th>Tên/Mô tả</th><td>${it.name || ''}</td></tr>
        <tr><th>Hãng</th><td>${it.mfg || ''}</td></tr>
        <tr><th>Model</th><td>${it.model || ''}</td></tr>
        <tr><th>Tình trạng</th><td>${it.condition || ''}</td></tr>
        <tr><th>Thông số</th><td>${(it.specs || '').replaceAll('\\n', '<br/>')}</td></tr>
        <tr><th>Ngày mua</th><td>${it.purchase_date || ''}</td></tr>
        <tr><th>Hết BH</th><td>${it.warranty_end || ''}</td></tr>
        <tr><th>Ghi chú</th><td>${it.notes || ''}</td></tr>
        <tr><th>Trạng thái kho</th><td>${it.state || ''}${it.lab_id ? (' • Lab: ' + it.lab_id) : ''}</td></tr>
      </table>`;
    const qr = it.qr_png ? `<img src="${it.qr_png}" alt="QR" style="width:180px;height:180px;border:1px solid rgba(255,255,255,.12); border-radius:10px; padding:8px;background:#0c121d"/>` : '<span class="muted-2">(Chưa có QR)</span>';
    return `<div class="cards">
      <div class="card sm-8">
        <h1>Thông tin thiết bị</h1>
        ${meta}
      </div>
      <div class="card sm-4">
        <h2>Mã QR</h2>
        ${qr}
        <p class="muted">Quét mã để mở trang này trên điện thoại.</p>
      </div>
    </div>`;
  },

'#/central-stock': () => {
  // Gom nhóm theo CẶP (asset_code + asset_name)
  // để tránh trường hợp cùng số hiệu nhưng tên tài sản khác nhau
  const groups = {};

  for (const it of state.data.items) {
    if (!it) continue;

    const code = it.asset_code || '-';
    const name = it.asset_name || it.name || '(chưa đặt tên)';

    // key duy nhất cho "mã + tên"
    const key = code + '||' + name;

    if (!groups[key]) {
      groups[key] = {
        key,               // "1070411||Bộ cảm biến y sinh..."
        asset_code: code,  // 1070411
        asset_name: name,  // Bộ cảm biến y sinh...
        central: 0,
        in_transit: 0,
      };
    }

    if (it.state === 'available@central') {
      groups[key].central++;
    } else if (it.state === 'in_transit') {
      groups[key].in_transit++;
    }
  }

  // Bảng tóm tắt ở trên
  const sumRows = Object.values(groups).map(grp => {
    const isActive = (state.ui.centralStockGroup === grp.key);

    // cần escape dấu ' trong onclick để không vỡ chuỗi
    const safeKey = grp.key.replace(/'/g, "\\'");

    return `
      <tr class="row-click${isActive ? ' active' : ''}"
          style="cursor:pointer"
          onclick="setCentralStockGroup('${safeKey}')">
        <td>${grp.asset_code}</td>
        <td>${grp.asset_name}</td>
        <td>${grp.central}</td>
        <td>${grp.in_transit}</td>
      </tr>
    `;
  }).join('');

  // Tách lại cặp code + name từ lựa chọn hiện tại
  let selCode = null;
  let selName = null;
  if (state.ui.centralStockGroup) {
    const parts = state.ui.centralStockGroup.split('||');
    selCode = parts[0] || '';
    selName = parts[1] || '';
  }

    // Danh sách item cụ thể bên dưới:
  // - Nếu đã chọn nhóm: chỉ hiện nhóm đó
  // - Nếu chưa chọn nhóm: hiện TẤT CẢ thiết bị available@central
  const filteredItems = state.data.items.filter(it => {
    if (!it) return false;
    if (it.state !== 'available@central') return false;

    // chưa chọn nhóm nào => show tất cả hàng còn trong kho trung tâm
    if (!state.ui.centralStockGroup) {
      return true;
    }

    // đã chọn nhóm => khớp cả code + name
    const code = it.asset_code || '-';
    const name = it.asset_name || it.name || '(chưa đặt tên)';
    return (code === selCode && name === selName);
  });





  const itemRows = filteredItems.map(it => `
    <tr>
      <td>${it.serial}</td>
      <td>${it.asset_name || it.name || ''}</td>
      <td>${it.id}</td>
      <td class="toolbar">
        <button class="btn" onclick="viewCentralItem('${it.id}')">Xem</button>
        <button class="btn danger" onclick="deleteCentralItem('${it.id}')">Xoá</button>
      </td>
    </tr>
  `).join('') || `
    <tr>
      <td colspan="4" class="muted-2">(Không có thiết bị phù hợp)</td>
    </tr>
  `;

  // Tiêu đề khối dưới
  let detailTitle = 'Thiết bị trong kho trung tâm';
  if (selCode || selName) {
    detailTitle = `Thiết bị của nhóm “${selName || '(không tên)'}” (Số hiệu ${selCode || '-'})`;
  }

  const clearBtn = state.ui.centralStockGroup
    ? `<button class="btn" style="margin-left:8px" onclick="clearCentralStockGroup()">← Tất cả nhóm</button>`
    : '';

  return `
    <div class="cards">

      <div class="card sm-12">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px">
          <h1>Kho trung tâm (theo nhóm tài sản)</h1>
          <div class="toolbar">
            <button class="btn" onclick="navigate('#/central-import')">📥 Import</button>
            <button class="btn primary" onclick="navigate('#/central-add')">+ Thêm</button>
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th>Số hiệu tài sản</th>
              <th>Tên tài sản</th>
              <th>Available</th>
              <th>In transit</th>
            </tr>
          </thead>
          <tbody>${sumRows}</tbody>
        </table>

        <div class="muted-2" style="font-size:12px;margin-top:6px">
          Nhấp 1 dòng để xem các thiết bị cụ thể thuộc cùng nhóm.
        </div>
      </div>

      <div class="card sm-6">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <h2 style="margin:0">${detailTitle}</h2>
          ${clearBtn}
        </div>

        <table>
          <thead>
            <tr>
              <th>Serial</th>
              <th>Tên tài sản</th>
              <th>ID nội bộ</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>${itemRows}</tbody>
        </table>
      </div>

    </div>
  `;
},




  '#/central-requests': () => {
    if (state.role !== 'central') {
      return `<div class="card"><h1>Duyệt yêu cầu</h1><p class="muted">Chỉ Central xem được.</p></div>`;
    }

    const showStatuses = new Set(['pending', 'approved', 'partially_approved']);

    const pending = state.data.labRequests
      .filter(r => showStatuses.has((r.status ?? 'pending')) && !r.shipment_id);

    const rows = pending.map(r => {
      const lines = (r.lines || []).map(l => {
  // nếu là request kiểu MỚI: theo nhóm tài sản ở central
  if (l.central_group_key) {
    const [code, name] = l.central_group_key.split('||');
    const avail = centralAvailableByGroup(l.central_group_key);
    const maxApprove = Math.min(l.qty_requested, avail);

    return `
      <div class="grid cols-3" style="align-items:end">
        <div>
          <label>${code !== '-' ? code + ' – ' : ''}${name} – yêu cầu</label>
          <input type="number" value="${l.qty_requested}" disabled/>
        </div>

        <div>
          <label>Approve (tối đa ${avail})</label>
          <input
            data-req="${r.id}"
            data-group="${l.central_group_key}"
            class="appr-input"
            type="number"
            min="0"
            max="${avail}"
            value="${maxApprove}"
            ${r.status === 'approved' || r.status === 'partially_approved' ? 'disabled' : ''}
          />
        </div>

        <div style="display:flex;align-items:flex-end;gap:8px">
          <span class="pill">Central available: ${avail}</span>
        </div>
      </div>
    `;
  }

  // ====== fallback: kiểu CŨ theo type_id ======
  const avail = centralAvailableByType(l.type_id);
  return `
    <div class="grid cols-3" style="align-items:end">
      <div>
        <label>${typeName(l.type_id)} – yêu cầu</label>
        <input type="number" value="${l.qty_requested}" disabled/>
      </div>

      <div>
        <label>Approve (tối đa ${avail})</label>
        <input
          data-req="${r.id}"
          data-type="${l.type_id}"
          class="appr-input"
          type="number"
          min="0"
          max="${avail}"
          value="${Math.min(l.qty_requested, avail)}"
          ${r.status === 'approved' || r.status === 'partially_approved' ? 'disabled' : ''}
        />
      </div>

      <div style="display:flex;align-items:flex-end;gap:8px">
        <span class="pill">Central available: ${avail}</span>
      </div>
    </div>
  `;
}).join('');


      const approveBtn = (
        r.status === 'approved' || r.status === 'partially_approved'
      )
        ? ''
        : `<button class="btn primary" onclick="approveRequest('${r.id}')">Duyệt</button>`;

      return `
      <div class="card">
        <h2>
          Yêu cầu #${r.id} • ${r.lab_id}
          • <span class="pill warn">${r.status || 'pending'}</span>
        </h2>

        <div class="muted-2" style="font-size:12px; margin-bottom:10px">
          Gửi lúc: ${r.created_at || '-'}
          ${r.approved_at ? `• Duyệt lúc: ${r.approved_at}` : ''}
        </div>

        ${lines}

        <div class="toolbar" style="margin-top:12px">
          ${approveBtn}
          <button class="btn" onclick="createShipmentFromRequest('${r.id}')">Tạo shipment</button>
        </div>
      </div>`;
    }).join('') || `
    <div class="card">
      <h1>Duyệt yêu cầu</h1>
      <p class="muted">Không có yêu cầu cần duyệt.</p>
    </div>`;

    return rows;
  },

  

  '#/central-shipments': () => {
  const list = state.data.shipments || [];

  // --- Nhóm dữ liệu ---
  const centralToLab = list.filter(s => !s.from_lab_id && s.to_lab_id);
  const labToCentral = list.filter(s => s.from_lab_id && (!s.to_lab_id || s.to_lab_id === 'central'));
  const repairShipments = list.filter(s => s.repair_id);

  // --- Hàm render từng dòng ---
  function renderRows(arr, withAction = true) {
    return arr.map(s => {
      const isFromLab = !!s.from_lab_id;
      const labName = s.to_lab_id || s.from_lab_id || '—';

      // Gom tất cả id món hàng trong shipment
      const allItemIds = [];

      if (Array.isArray(s.item_ids) && s.item_ids.length) {
        allItemIds.push(...s.item_ids);
      } else if (Array.isArray(s.items) && s.items.length) {
        s.items.forEach(it => {
          if (it.id) allItemIds.push(it.id);
          else if (it.item_id) allItemIds.push(it.item_id);
          else if (it.serial) {
            const found = (state.data.items || []).find(x => x.serial === it.serial);
            if (found) allItemIds.push(found.id);
          }
        });
      }

      if (s.item_id && !allItemIds.includes(s.item_id)) {
        allItemIds.push(s.item_id);
      }

      // Lấy tên hiển thị
      const itemsInState = state.data.items || [];
      let itemNamesList = [];

      if (allItemIds.length) {
        itemNamesList = allItemIds.map(id => {
          const it = itemsInState.find(x => x.id === id);
          return it
            ? (it.asset_name || it.name || it.description || it.model || it.serial || id)
            : '(Không rõ)';
        });
      } else if (Array.isArray(s.items) && s.items.length) {
        itemNamesList = s.items.map(it => {
          if (it.serial) {
            const found = itemsInState.find(x => x.serial === it.serial);
            return found
              ? (found.asset_name || found.name || found.description || found.model || found.serial)
              : it.serial;
          }
          return '(Không rõ)';
        });
      }

      const itemNamesFull = itemNamesList.length ? itemNamesList.join(', ') : '(Không rõ)';
      const itemNamesShort =
        itemNamesList.length
          ? (itemNamesList.slice(0, 2).join(', ') + (itemNamesList.length > 2 ? '…' : ''))
          : '(Không rõ)';

      const count =
        (Array.isArray(s.item_ids) && s.item_ids.length)
          ? s.item_ids.length
          : (Array.isArray(s.items) && s.items.length ? s.items.length : 0);

      const createdAt = s.created_at
        ? (typeof s.created_at === 'number'
            ? new Date(s.created_at).toLocaleString('vi-VN')
            : s.created_at)
        : '-';

      const receivedAt = s.received_at
        ? (typeof s.received_at === 'number'
            ? new Date(s.received_at).toLocaleString('vi-VN')
            : s.received_at)
        : '';

      const direction = isFromLab ? '🟦 Lab → Central' : '🟩 Central → Lab';
      const actionBtn =
        withAction && isFromLab && s.status === 'in_transit'
          ? `<button class="btn" onclick="centralReceiveShipmentFromLab('${s.id}')">Đã nhận</button>`
          : '';

      return `
        <tr>
          <td>${s.id}</td>
          <td>${labName}</td>
          <td><span title="${itemNamesFull.replace(/"/g, '&quot;')}">${itemNamesShort}</span></td>
          <td style="text-align:center">${count}</td>
          <td>${s.status} ${actionBtn ? '<br/>' + actionBtn : ''}</td>
          <td>${direction}</td>
          <td>${createdAt}</td>
          <td>${receivedAt}</td>
        </tr>
      `;
    }).join('');
  }

  // --- Hàm render bảng ---
  function renderTable(title, id, rowsHtml, count, colorClass) {
    return `
      <div class="ship-group">
        <div class="ship-head" onclick="toggleShipmentGroup('${id}'); (state.ui.shipGroupsOpen['${id}'] = !state.ui.shipGroupsOpen['${id}']);">
          <div class="left">
            <span class="dot ${colorClass}"></span>
            <b>${title}</b>
          </div>
          <div class="right muted-2">${count} shipment</div>
        </div>
        <div id="${id}" class="ship-body ${state.ui.shipGroupsOpen[id] ? '' : 'hidden'}">
          <table class="w-100">
            <thead>
              <tr>
                <th>ID</th>
                <th>Lab</th>
                <th>Thiết bị</th>
                <th>Số lượng</th>
                <th>Trạng thái</th>
                <th>Chiều</th>
                <th>Tạo lúc</th>
                <th>Nhận lúc</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  // --- Render toàn trang ---
  return `
    <div class="cards">
      <div class="card">
        <h1>Shipments</h1>
        <p class="muted-2">Nhấn vào từng nhóm để thu gọn / mở ra danh sách.</p>

        ${renderTable('🟩 Central → Lab', 'ship-1', centralToLab.length ? renderRows(centralToLab) : `<tr><td colspan="8" class="muted-2">(Không có)</td></tr>`, centralToLab.length, 'dot-green')}

        ${renderTable('🟦 Lab → Central', 'ship-2', labToCentral.length ? renderRows(labToCentral) : `<tr><td colspan="8" class="muted-2">(Không có)</td></tr>`, labToCentral.length, 'dot-blue')}

        ${renderTable('🛠️ Shipment liên quan sửa chữa', 'ship-3', repairShipments.length ? renderRows(repairShipments) : `<tr><td colspan="8" class="muted-2">(Chưa có shipment sửa chữa)</td></tr>`, repairShipments.length, 'dot-orange')}
      </div>
    </div>
  `;
},


  '#/reports': () => `
  <div class="cards">
    <div class="card sm-6">
      <h1>Báo cáo nhanh</h1>
      <p class="muted-2" style="margin-bottom:12px">
        Xuất nhanh dữ liệu hiện có trong hệ thống (theo quyền Central).
      </p>
      <div class="toolbar" style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn" onclick="exportInventoryReport()">
          📄 Xuất tồn kho (.xlsx)
        </button>
        <button class="btn" onclick="exportRepairReport()">
          🛠 Xuất báo hỏng (.xlsx)
        </button>
      </div>
      <p class="muted-2" style="margin-top:12px;font-size:12px">
        * File sẽ được tải trực tiếp xuống trình duyệt của bạn.
      </p>
    </div>
  </div>
`
};





function labReqAddToCart() {
  const sel = document.getElementById('rq_group');
  const qtyEl = document.getElementById('rq_qty');
  if (!sel || !qtyEl) return;

  const key = sel.value;
  const qty = parseInt(qtyEl.value, 10) || 1;
  if (!key) {
    toast && toast('Chọn nhóm thiết bị trước đã');
    return;
  }

  // label để hiển thị
  const label = sel.options[sel.selectedIndex].text;

  state.ui = state.ui || {};
  state.ui.labRequestCart = state.ui.labRequestCart || [];

  // nếu đã có thì cộng dồn
  const ex = state.ui.labRequestCart.find(x => x.key === key);
  if (ex) {
    ex.qty += qty;
  } else {
    state.ui.labRequestCart.push({ key, label, qty });
  }

  renderPage();
}

function labReqRemoveFromCart(idx) {
  state.ui = state.ui || {};
  state.ui.labRequestCart = state.ui.labRequestCart || [];
  state.ui.labRequestCart.splice(idx, 1);
  renderPage();
}

async function labReqSendCart() {
  state.ui = state.ui || {};
  const cart = state.ui.labRequestCart || [];
  if (!cart.length) {
    toast && toast('Danh sách gửi đang trống');
    return;
  }

  const labId = state.labId || 'lab';
  const id = genId('LRQ');
  const nowTs = now ? now() : Date.now();

  // chuyển cart → lines đúng với format bạn đang dùng
  const lines = cart.map(c => {
    return {
      central_group_key: c.key,   // ví dụ: "EQP-001||Máy tính bộ LCD 22 in"
      qty_requested: c.qty,
      qty_approved: 0
    };
  });

  const req = {
    id,
    lab_id: labId,
    status: 'pending',
    created_at: nowTs,
    approved_at: '',
    lines
  };

  // lưu vào state
  state.data.labRequests = state.data.labRequests || [];
  state.data.labRequests.push(req);

  // clear giỏ
  state.ui.labRequestCart = [];

  // lưu Firebase
  try {
    await saveData(DB_LAB_REQUESTS, id, req);
  } catch (err) {
    console.warn('save lab request fail', err);
  }

  toast && toast('Đã gửi yêu cầu tới kho trung tâm');
  renderPage();
}

// 🔧 Helper: sinh mã ID tự động cho yêu cầu
function genId(prefix = 'ID') {
  const rnd = Math.random().toString(36).slice(2, 7).toUpperCase();
  const ts = new Date();
  const d = ts.getFullYear().toString()
          + (ts.getMonth() + 1).toString().padStart(2, '0')
          + ts.getDate().toString().padStart(2, '0');
  return `${prefix}-${d}-${rnd}`;
}



PAGES['#/scan'] = () => `
  <div class="card">
    <h1>Quét QR</h1>
    <video id="qrVideo" playsinline style="width:100%;max-width:480px;border-radius:12px"></video>
    <div class="toolbar" style="margin-top:10px">
      <button class="btn primary" onclick="startScan()">Bắt đầu</button>
      <button class="btn" onclick="stopScan()">Dừng</button>
      <button class="btn" onclick="navigate('#/lab-handover')">← Về mượn</button>
    </div>
    <pre id="qrOut" class="muted-2" style="margin-top:8px"></pre>
  </div>
`;



// ===== Trang báo hỏng (Lab) =====
PAGES['#/lab-repairs'] = () => {
  const labId = state.labId;
  const itemsAll = state.data.items || [];
  const labItems = itemsAll.filter(it => it && it.lab_id === labId);

  // ===== Danh sách phiếu của Lab (mới nhất trước)
  const mine = (state.data.repairs || [])
    .filter(r => r && r.lab_id === labId)
    .sort((a,b) => (b.reported_at || b.ts || 0) - (a.reported_at || a.ts || 0));

  const rows = (mine.length ? mine : []).map(r => {
    // Nút hành động: Central duyệt gửi về kho → Lab tạo shipment
    const actionBtn = (r.status === 'approved_send_to_central')
      ? `<button class="btn" onclick="createShipmentFromRepair('${r.id}')">Gửi về Central</button>`
      : '';

    // Pill trạng thái
    const pillCls =
      r.status === 'in_transit_to_central' ? 'warn' :
      r.status === 'closed' ? 'ok' :
      r.status === 'approved_send_to_central' ? 'ok' : 'bad';

    // Tên thiết bị
    const item = itemsAll.find(x => x && (x.id === r.item_id || x.serial === r.serial)) || {};
    const devName = item.asset_name || item.name || r.title || '(không rõ)';

    return `
      <tr>
        <td><code>${r.id || '-'}</code></td>
        <td>${r.serial || r.item_id || '-'}</td>
        <td style="max-width:280px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${devName}</td>
        <td>${renderRepairImages ? renderRepairImages(r) : ''}</td>
        <td>
          <span class="pill ${pillCls}">${r.status || 'open'}</span>
          ${actionBtn ? '<div style="margin-top:6px">' + actionBtn + '</div>' : ''}
        </td>
        <td>${r.reported_at ? new Date(r.reported_at).toLocaleString('vi-VN') : ''}</td>
      </tr>
    `;
  }).join('') || `<tr><td colspan="6" class="muted-2" style="text-align:center">(Chưa có báo hỏng)</td></tr>`;

  // ===== Dropdown chọn thiết bị (chỉ thiết bị đang ở Lab & còn tại Lab)
  const itemOpts = labItems
    .filter(it => it.state && it.state.startsWith('available@lab'))
    .map(it => `<option value="${it.id}">${it.serial || it.id} – ${it.asset_name || it.name || typeName(it.type_id)}</option>`)
    .join('') || `<option value="" disabled>(Lab chưa có thiết bị khả dụng)</option>`;

  // ===== VIEW 2 CỘT: trái = form, phải = bảng phiếu
  return `
    <div class="cards">
      <!-- Cột trái: Form báo hỏng -->
      <div class="card sm-6">
        <h1>Báo hỏng thiết bị</h1>
        <div class="grid cols-1" style="gap:10px">
          <div>
            <label>Chọn thiết bị</label>
            <select id="rp_item">${itemOpts}</select>
          </div>

          <div>
            <label>Mô tả lỗi</label>
            <textarea id="rp_desc" placeholder="Thiết bị không lên, có mùi khét..."></textarea>
          </div>

          <div>
            <label>Ảnh minh họa</label>
            <div style="display:flex; gap:12px; align-items:flex-start; flex-wrap:wrap">
              <div style="min-width:220px">
                <input id="rp_img" placeholder="https://..." onchange="renderRepairImagePreview && renderRepairImagePreview(this.value)" />
                <small class="muted-2">Bạn có thể dán link sẵn, hoặc chọn ảnh từ máy.</small>
              </div>
              <div>
                <input type="file" id="rp_img_file" accept="image/*" onchange="uploadRepairImageFromLab && uploadRepairImageFromLab(event)" />
                <div id="rp_img_preview" style="margin-top:6px;"></div>
              </div>
            </div>
          </div>

          <div>
            <label>Gợi ý / ghi chú</label>
            <input id="rp_note" placeholder="Có thể do nguồn, nhờ central kiểm tra"/>
          </div>

          <div class="toolbar">
            <button class="btn primary" onclick="createRepairTicketFromLab && createRepairTicketFromLab()">Gửi báo hỏng</button>
          </div>
        </div>
      </div>

      <!-- Cột phải: Danh sách phiếu -->
      <div class="card sm-6">
        <h2>Phiếu báo hỏng của Lab ${labId}</h2>
        <table>
          <thead>
            <tr>
              <th style="width:120px">ID</th>
              <th style="width:100px">Thiết bị</th>
              <th>Tiêu đề/Thiết bị</th>
              <th style="width:120px">Ảnh</th>
              <th style="width:160px">Trạng thái</th>
              <th style="width:140px">Thời gian</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>
  `;
};


// ==================================================
// 🔧 EQUIPFLOW MODULE: Xử lý Báo sai khác & Thu hồi
// ==================================================

// 🧩 1. Realtime listener cho discrepancies
onValue(ref(db, 'discrepancies'), (snap) => {
  state.data.discrepancies = _asArray(snap.val());
  _rtRender();
});


// để có thể gọi từ HTML onclick
window.labReceiveShipmentPartialConfirm = labReceiveShipmentPartialConfirm;


// ⚙️ 2. Lab gửi báo sai khác
async function submitShipmentDiscrepancy(shpId) {
  try {
    const { db, ref, set, update } = window._firebase;
    const shp = (state.data.shipments || []).find(x => x.id === shpId);
    if (!shp) return toast('Không tìm thấy shipment');

    const { badIds } = getReceiveArrays(shp);
    if (!badIds.length) return toast('Chưa có thiết bị nào đánh dấu ✗');

    for (const itemId of badIds) {
      const it = (state.data.items || []).find(x => x.id === itemId);
      const disc = {
        id: `DISC-${Date.now().toString(36)}-${itemId}`,
        shipment_id: shp.id,
        item_id: itemId,
        serial: it?.serial || '(Không rõ)',
        asset_name: it?.asset_name || it?.name || '(Không rõ)',
        lab_id: shp.to_lab_id,
        from_lab: shp.to_lab_name || '',
        created_at: Date.now(),
        status: 'pending',
        note: 'Thiết bị nhận sai hoặc hư hỏng'
      };

      // 🔹 1. Lưu log discrepancy
      await set(ref(db, `discrepancies/${disc.id}`), disc);

      // 🔹 2. Cập nhật trạng thái thiết bị trong DB_ITEMS
      try {
        const updates = {};
        updates[`items/${id}/status`] = 'in_transit';
// KHÔNG gán current_lab ở bước này
updates[`items/${id}/pending_lab`] = to_lab_id;

        updates[`items/${itemId}/last_reported_fault`] = Date.now(); // thời gian báo lỗi
        await update(ref(db), updates);
      } catch (err2) {
        console.warn(`Không thể cập nhật item ${itemId} thành faulty`, err2);
      }
    }

    toast(`📦 Đã gửi báo sai khác (${badIds.length}) thiết bị tới Central`);
  } catch (e) {
    console.warn('Lỗi khi tạo báo sai khác', e);
    toast('⚠️ Lỗi khi gửi báo sai khác');
  }
}

// 👇 Dòng này rất quan trọng — giúp nút onclick trong HTML gọi được hàm
window.submitShipmentDiscrepancy = submitShipmentDiscrepancy;


// ========== 🔄 Lắng nghe realtime TỒN KHO LAB ==========
function watchLabInventory() {
  const { db, ref, onValue } = window._firebase;
  const itemsRef = ref(db, 'items');

  // Debounce render để tránh giật khi nhiều update nhỏ
  let renderTimer = null;
  const scheduleRender = () => {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(() => {
      // đang đứng ở trang Tồn kho Lab thì render lại bảng
      if (state.route === '#/lab-inventory' && typeof renderLabInventory === 'function') {
        renderLabInventory();
      } else if (typeof renderPage === 'function') {
        // fallback chung (nếu bạn dùng router renderPage)
        renderPage();
      }
      // cập nhật phần tổng quan nếu có
      if (typeof updateLabSummary === 'function') updateLabSummary();
    }, 50);
  };

  onValue(itemsRef, snap => {
    if (!snap.exists()) {
      state.data.items = [];
      scheduleRender();
      return;
    }

    const allItems = Object.values(snap.val());
    const labId = state.session?.lab_id || '';   // lab hiện tại

    // Lọc đúng lab (nếu labId rỗng thì giữ nguyên tất cả)
    state.data.items = labId ? allItems.filter(it => it.current_lab === labId) : allItems;

    scheduleRender();
  });
}
// 🔔 Gọi khi app khởi động
watchLabInventory();


// Hiển thị badge trạng thái đẹp gọn
function statusPill(status) {
  const map = {
    available : { text: 'Sẵn sàng',       cls: 'ok'     },
    in_transit: { text: 'Đang vận chuyển',cls: 'warn'   },
    faulty    : { text: 'Đã báo hỏng',    cls: 'danger' },
    repairing : { text: 'Đang sửa chữa',  cls: 'info'   },
  };
  const s = map[status] || { text: (status || '—'), cls: 'ghost' };
  return `<span class="pill ${s.cls}">${s.text}</span>`;
}
window.statusPill = statusPill; // nếu bạn gọi trong template





// 🏢 3. Trang Central xem và xử lý báo sai khác
PAGES['#/central-discrepancies'] = function() {
  const list = state.data.discrepancies || [];
  if (!list.length)
    return `<h1>Báo sai khác</h1><p class="muted">Chưa có báo sai khác nào.</p>`;

  const rows = list.sort((a,b)=>b.created_at - a.created_at).map(d => `
    <tr>
      <td>${d.id}</td>
      <td>${d.shipment_id}</td>
      <td>${d.asset_name || '(Không rõ)'}</td>
      <td>${d.serial || '-'}</td>
      <td>${d.from_lab || d.lab_id}</td>
      <td>${new Date(d.created_at).toLocaleString('vi-VN')}</td>
      <td><span class="pill ${d.status==='pending'?'warn':d.status==='recalled'?'ok':'bad'}">${d.status}</span></td>
      <td>
        ${d.status === 'pending'
          ? `<button class="btn" onclick="centralRecallDiscrepancy('${d.id}')">Thu hồi</button>`
          : d.status === 'recalled'
            ? `<button class="btn" onclick="centralResolveDiscrepancy('${d.id}')">Hoàn tất</button>`
            : '-'
        }
      </td>
    </tr>
  `).join('');

  return `
    <h1>Danh sách báo sai khác</h1>
    <table>
      <thead><tr>
        <th>Mã</th><th>Shipment</th><th>Thiết bị</th><th>Serial</th>
        <th>Lab báo</th><th>Thời gian</th><th>Trạng thái</th><th>Hành động</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  `;
};


// 🚚 4. Central xử lý hành động Thu hồi & Hoàn tất
async function centralRecallDiscrepancy(id) {
  const disc = (state.data.discrepancies || []).find(x => x.id === id);
  if (!disc) return;
  if (!confirm(`Thu hồi thiết bị ${disc.serial}?`)) return;

  // cập nhật trạng thái
  await set(ref(db, `discrepancies/${id}/status`), 'recalled');

  // tạo shipment thu hồi (Lab→Central)
  const shp = {
    id: `SHP-RC-${Date.now().toString(36)}`,
    from_lab: disc.from_lab,
    from_lab_id: disc.lab_id,
    to_lab_name: 'Central',
    to_lab_id: 'CENTRAL',
    item_ids: [disc.item_id],
    created_at: Date.now(),
    type: 'recall',
    status: 'in_transit'
  };
  await set(ref(db, `shipments/${shp.id}`), shp);

  toast('Đã tạo shipment thu hồi');
}

async function centralResolveDiscrepancy(id) {
  if (!confirm('Đánh dấu đã xử lý báo sai khác này?')) return;
  await set(ref(db, `discrepancies/${id}/status`), 'resolved');
  toast('Đã đánh dấu hoàn tất');
}




// ===== Trang central xử lý báo hỏng =====
PAGES['#/central-repairs'] = () => {
  const list = state.data.repairs || [];

  const rows = list.map(r => {
    // --- tìm tên thiết bị giống như trong popup ---
    let itemName = r.item_name || '';
    if (!itemName) {
      const allItems = state.data.items || [];
      let found = null;

      if (r.item_id) {
        found = allItems.find(it => it.id === r.item_id);
      }
      if (!found && r.serial) {
        found = allItems.find(it => it.serial === r.serial);
      }
      if (found) {
        itemName = found.item_name || found.name || found.asset_name || '';
      }
    }
    if (!itemName) itemName = '(Chưa có tên)';

    // ✅ chỉ hiện nút khi CHƯA gửi về lab
    // tức là đang nằm ở central và chờ trả
    const canReturnToLab = r.status === 'in_repair_at_central';

    return `
  <tr>
    <td>${r.id}</td>
    <td>${r.serial || r.item_id || ''}</td>
    <td>${itemName}</td>
    <td>${renderRepairImages(r)}</td>   <!-- ✅ THÊM DÒNG NÀY -->
    <td>${r.lab_id || ''}</td>
    <td>${r.status || ''}</td>
    <td style="display:flex; gap:6px;">
      <button class="btn" onclick="selectRepair('${r.id}'); openRepairPopup('${r.id}')">Xem</button>
      ${canReturnToLab
        ? `<button class="btn btn-primary" onclick="centralReturnRepairedDevice('${r.id}')">Gửi về Lab</button>`
        : ''
      }
    </td>
  </tr>
    `;
  }).join('') || `<tr><td colspan="6" class="muted-2">(Chưa có báo hỏng)</td></tr>`;

  return `
    <div class="cards">
      <div class="card">
        <h1>Xử lý báo hỏng</h1>
        <table>
          <thead>
  <tr>
    <th>ID</th>
    <th>Thiết bị</th>
    <th>Tên thiết bị</th>
    <th>Ảnh</th>        <!-- ✅ THÊM DÒNG NÀY -->
    <th>Lab</th>
    <th>Trạng thái</th>
    <th>Hành động</th>
  </tr>
</thead>

          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>

    <!-- POPUP xem báo hỏng -->
    <div id="repairModal" class="modal hidden">
      <div class="modal-body">
        <div class="modal-header">
          <h2 id="repairModalTitle">Báo hỏng</h2>
          <button class="btn" onclick="closeRepairPopup()">Đóng</button>
        </div>
        <div id="repairModalContent"></div>
      </div>
    </div>
  `;
};


// == Upload từ Lab lên ImgBB (đúng tên bạn đang dùng trong onchange)
async function uploadRepairImageFromLab(evt) {
  const file = evt?.target?.files?.[0];
  if (!file) return;

  const btn = document.querySelector('#rp_btn_upload') || evt.target;
  const old = btn.innerText || 'Chọn tệp';
  try {
    if ('innerText' in btn) { btn.innerText = 'Đang tải ảnh...'; btn.disabled = true; }

    const url = await uploadToImgbb(file);     // dùng helper đã có
    state.ui = state.ui || {};
    state.ui.repairImageUrl = url;

    const urlInput = document.getElementById('rp_img');
    if (urlInput) urlInput.value = url;

    // preview
    const prev = document.getElementById('rp_img_preview');
    if (prev) prev.innerHTML = `<img src="${url}" style="max-width:180px;border-radius:8px;border:1px solid rgba(255,255,255,.08)" />`;
  } catch (e) {
    console.warn(e);
    alert('Upload ảnh thất bại, thử lại nhé.');
  } finally {
    if ('innerText' in btn) { btn.innerText = old; btn.disabled = false; }
  }
}



function openRepairPopup(repId) {
  const list = state.data.repairs || [];
  const r = list.find(x => x.id === repId);
  if (!r) {
    toast && toast('Không tìm thấy báo hỏng này');
    return;
  }

  // === Bước 3: Tìm tên thiết bị nếu chưa có ===

let itemName = r.item_name || '';
if (!itemName) {
  const allItems = state.data.items || [];
  let found = null;

  // Ưu tiên tìm theo item_id
  if (r.item_id) {
    found = allItems.find(it => it.id === r.item_id);
  }

  // Nếu chưa thấy và có serial → tìm theo serial
  if (!found && r.serial) {
    found = allItems.find(it => it.serial === r.serial);
  }

  // Lấy tên từ object tìm thấy
  if (found) {
    itemName = found.item_name || found.name || found.asset_name || '';
  }
}
if (!itemName) itemName = '(Không có)';


  const modal = document.getElementById('repairModal');
  const titleEl = document.getElementById('repairModalTitle');
  const contentEl = document.getElementById('repairModalContent');

  // Gom ảnh: ưu tiên mảng r.images, fallback r.image_url đơn
  const imgs = Array.isArray(r.images)
    ? r.images.filter(Boolean)
    : (r.image_url ? [r.image_url] : []);

  const imgHtml = imgs.length
    ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
         ${imgs.map(u => `
           <a href="${u}" target="_blank" rel="noopener">
             <img src="${u}"
                  style="max-width:120px;max-height:120px;border-radius:10px;border:1px solid rgba(255,255,255,.08)"/>
           </a>
         `).join('')}
       </div>`
    : `<div class="muted-2">(Không có ảnh minh hoạ)</div>`;

    // ===== phần lịch sử gộp lại =====
  const historyId = `hist-${r.id}`;
  const historyHtml = `
    <div class="history-box">
      <div class="history-head" onclick="toggleHistoryBox('${historyId}')">
        <span>🕓 Lịch sử</span>
        <small>${(r.history || []).length ? r.history.length + ' mục' : 'Nhấn để xem'}</small>
      </div>
      <div id="${historyId}" class="history-body">
        ${(r.history || []).length
          ? r.history.map(h => {
              // lấy nội dung chính
              const main =
                h.msg ||
                h.note ||
                h.action ||
                h.status ||
                (h.from_state || h.to_state
                  ? `Trạng thái: ${h.from_state || '?'} → ${h.to_state || '?'}`
                  : '-');

              // format time
              const timeStr = h.time
                ? h.time
                : (h.ts ? new Date(h.ts).toLocaleString('vi-VN') : '');

              return `
                <div style="margin-bottom:6px">
                  <div><b>${main}</b></div>
                  <div class="muted-2" style="font-size:12px">
                    ${timeStr ? timeStr + ' • ' : ''}${h.by || ''}
                  </div>
                </div>
              `;
            }).join('')
          : '<div class="muted-2">Chưa có lịch sử</div>'
        }
      </div>
    </div>
  `;


  if (titleEl) {
    titleEl.textContent = `Báo hỏng ${r.id}`;
  }

  if (contentEl) {
    contentEl.innerHTML = `
      <p class="muted-2" style="margin-bottom:10px">
  ID phiếu: <b>${r.id}</b><br>
  Thiết bị: <b>${r.serial || r.item_id || '(Không rõ)'}</b><br>
  Tên thiết bị: <b>${itemName}</b><br>
  Lab báo: <b>${r.lab_id || '(Không rõ)'}</b><br>
  Trạng thái: <b>${r.status || '-'}</b>
</p>


      <div class="grid cols-2" style="gap:16px">
        <div>
          <h3>Mô tả lỗi</h3>
          <p>${(r.desc || r.description || '(Không có)').replaceAll('\n', '<br/>')}</p>

          <h3 style="margin-top:16px">Hành động</h3>
<div class="toolbar" style="gap:6px;flex-wrap:wrap">
  <button class="btn" onclick="centralApproveRepairSendToCentral('${r.id}')">
    Duyệt: Gửi về Central
  </button>
  <button class="btn" onclick="centralApproveRepairOnSite('${r.id}')">
    Duyệt: Cử người xuống
  </button>
  <button class="btn" onclick="centralApproveRepairExternal('${r.id}')">
    Duyệt: Gửi bảo hành
     <!-- ✅ nút mới: chỉ dùng sau khi central đã sửa xong -->
  </button>
  <button class="btn danger" onclick="centralRejectRepair('${r.id}')">
    Từ chối
  </button>
</div>

        </div>
        <div>
          <h3>Ảnh minh hoạ</h3>
          ${imgHtml}

          <h3 style="margin-top:16px">Lịch sử</h3>
          ${historyHtml}
        </div>
      </div>
    `;
  }

  if (modal) modal.classList.remove('hidden');
}


function closeRepairPopup() {
  const modal = document.getElementById('repairModal');
  if (modal) modal.classList.add('hidden');
}


function selectRepair(id) {
  state.ui = state.ui || {};
  state.ui.selectedRepairId = id;
  renderPage();
}



// ===== Khi bấm nút "Xem" =====
function showRepairDetail(repId) {
  const list = state.data.repairs || [];
  const r = list.find(x => x.id === repId);
  if (!r) return toast('Không tìm thấy báo hỏng này');

  // render chi tiết
  const imgHtml = r.image_url
    ? `<img src="${r.image_url}" alt="Ảnh báo hỏng" style="max-width:200px;border-radius:10px;margin-top:8px">`
    : `<div class="muted-2">(Không có ảnh minh họa)</div>`;

  const historyHtml = (r.history || [])
    .map(h => `<li>${new Date(h.ts).toLocaleString('vi-VN')} — ${h.by || 'N/A'}: ${h.msg || ''}</li>`)
    .join('') || '<li class="muted-2">(Chưa có lịch sử)</li>';

  const detailHtml = `
    <h2>Chi tiết báo hỏng</h2>
    <p><b>Mã phiếu:</b> ${r.id}</p>
    <p><b>Thiết bị:</b> ${r.item_name || r.serial || r.item_id || '(Không rõ)'}</p>
    <p><b>Lab báo:</b> ${r.lab_id || '(Không rõ)'}</p>
    <p><b>Trạng thái hiện tại:</b> ${r.status || '(Không rõ)'}</p>
    <p><b>Mô tả lỗi:</b><br>${r.desc || r.description || '(Không có)'}</p>
    <p><b>Ảnh minh họa:</b><br>${imgHtml}</p>

    <h3>Hành động</h3>
    <div class="toolbar" style="gap:8px;flex-wrap:wrap">
      <button class="btn" onclick="centralRepairSendToCenter('${r.id}')">Duyệt: Gửi về Central</button>
      <button class="btn" onclick="centralRepairOnsite('${r.id}')">Duyệt: Cử người xuống</button>
      <button class="btn" onclick="centralRepairSendToWarranty('${r.id}')">Duyệt: Gửi bảo hành</button>
      <button class="btn danger" onclick="centralRepairReject('${r.id}')">Từ chối</button>
    </div>

    <h3 style="margin-top:16px">Lịch sử xử lý</h3>
    <ul style="padding-left:16px">${historyHtml}</ul>
  `;

  // chèn nội dung vào panel chi tiết
  const pane = document.getElementById('repair-detail-pane');
  if (pane) pane.innerHTML = detailHtml;
}

function selectRepair(id) {
  state.ui = state.ui || {};
  state.ui.selectedRepairId = id;
  renderPage();
}





function renderPage() {
  const page = $('#page');
  const curBase = baseRoute(state.route);

  page.innerHTML = (PAGES[curBase] || PAGES['#/dashboard'])();

  // Báo cáo nhanh → vẽ chart
  if (curBase === '#/reports') {
    setTimeout(renderReportsChart, 0);
  }

  // ✅ Báo hỏng → bind upload
  if (curBase === '#/lab-repairs') {
    const fileInput = document.getElementById('rp_file');
    if (fileInput && !fileInput._imgbbBound) {
      fileInput._imgbbBound = true;
      fileInput.addEventListener('change', onRepairFileChosen);
    }
  }

  if (curBase === '#/lab-handover') {
    if (state.ui && state.ui.pendingSerial) {
      const el = document.getElementById('hv_serial');
      if (el) el.value = state.ui.pendingSerial;
      state.ui.pendingSerial = '';
    }
    renderLoansOpen();
  } else if (curBase === '#/lab-returns') {
    if (state.ui && state.ui.pendingReturnSerial) {
      const el = document.getElementById('rt_serial');
      if (el) el.value = state.ui.pendingReturnSerial;
      state.ui.pendingReturnSerial = '';
    }
    renderLoansHistory();
  }
}

async function onRepairFileChosen(evt) {
  const file = evt.target?.files?.[0];
  if (!file) return;

  try {
    // Feedback UI (tuỳ chọn)
    const btn = document.querySelector('#rp_btn_upload') || evt.target;
    const old = btn.innerText;
    btn.innerText = "Đang tải ảnh...";
    btn.disabled = true;

    // Upload
    const url = await uploadToImgbb(file);

    // Lưu tạm vào state.ui để submit
    state.ui = state.ui || {};
    state.ui.repairImageUrl = url;

    // Gán vào input link (nếu có)
    const urlInput = document.getElementById('rp_img');
    if (urlInput) urlInput.value = url;

    // Preview
    if (typeof renderRepairImagePreview === 'function') {
      renderRepairImagePreview(url);
    } else {
      const prev = document.getElementById('rp_img_preview');
      if (prev) prev.innerHTML = `<img src="${url}" style="max-width:180px;border-radius:8px;border:1px solid #555"/>`;
    }

  } catch (err) {
    alert("Upload ảnh thất bại");
    console.warn(err);

  } finally {
    const btn = document.querySelector('#rp_btn_upload') || evt.target;
    btn.innerText = old;
    btn.disabled = false;
  }
}




// ====== Generator KHÔNG cần phân loại ======

// ID nội bộ kiểu "C-EQ-1", "C-EQ-2", ...
function nextCentralId_NoType() {
  const re = /^C-EQ-(\d+)$/;
  const nums = state.data.items
    .map(i => {
      const m = String(i.id || '').match(re);
      return m ? parseInt(m[1], 10) : null;
    })
    .filter(Number.isFinite);

  const next = (nums.length ? Math.max(...nums) : 0) + 1;
  return `C-EQ-${next}`;
}

// Serial auto kiểu "EQ-1001", "EQ-1002", ...
function nextSerial_NoType() {
  const prefix = 'EQ-';
  const base = 1000;

  const nums = state.data.items
    .filter(i => i.serial && i.serial.startsWith(prefix))
    .map(i => {
      const n = parseInt(i.serial.slice(prefix.length), 10);
      return Number.isFinite(n) ? n : null;
    })
    .filter(Number.isFinite);

  const next = (nums.length ? Math.max(...nums) : base) + 1;
  return `${prefix}${next}`;
}

function toggleHistoryBox(id) {
  const box = document.getElementById(id);
  if (!box) return;
  box.classList.toggle('show');
}



/***** LAB ACTIONS *****/
function renderLoansOpen() {
  const host = $('#loansOpen'); if (!host) return;
  const rows = state.data.loans.filter(l => !l.returned_at && l.lab_id === state.labId).map(l => `<tr>
    <td>${l.id}</td><td>${l.student_id}</td><td>${l.serial}</td><td>${l.due_date}</td><td><span class="pill warn">open</span></td>
  </tr>`).join('') || `<tr><td colspan="5" class="muted-2">(Chưa có loan)</td></tr>`;
  host.innerHTML = `<table><thead><tr><th>ID</th><th>MSSV</th><th>Serial</th><th>Hạn</th><th>Trạng thái</th></tr></thead><tbody>${rows}</tbody></table>`;
}
function renderLoansHistory() {
  const host = $('#loansHistory'); if (!host) return;
  const rows = state.data.loans.slice(-12).reverse().map(l => {
    const st = l.returned_at ? `<span class="pill ok">returned</span>` : `<span class="pill warn">open</span>`;
    return `<tr><td>${l.id}</td><td>${l.student_id}</td><td>${l.serial}</td><td>${l.due_date}</td><td>${st}</td></tr>`;
  }).join('') || `<tr><td colspan="5" class="muted-2">(Chưa có dữ liệu)</td></tr>`;
  host.innerHTML = `<table><thead><tr><th>ID</th><th>MSSV</th><th>Serial</th><th>Hạn</th><th>Trạng thái</th></tr></thead><tbody>${rows}</tbody></table>`;
}

async function createLoan() {
  if (state.role !== 'lab') { toast('Chỉ Lab Admin mới tạo loan'); return; }
  const mssv = $('#hv_mssv').value.trim(), serial = $('#hv_serial').value.trim();
  const days = Math.max(1, parseInt($('#hv_days').value || '7', 10));
  if (!mssv || !serial) { toast('Điền MSSV và Serial'); return; }
  const item = state.data.items.find(i => i.serial === serial && i.state === 'available@lab' && i.lab_id === state.labId);
  if (!item) { toast('Thiết bị không available@lab này'); return; }
  const due = new Date(Date.now() + days * 24 * 3600 * 1000).toLocaleDateString('vi-VN');
  const loanId = 'L-' + Math.random().toString(36).slice(2, 7).toUpperCase();
  const loan = { id: loanId, lab_id: state.labId, student_id: mssv, serial, due_date: due, created_at: now() };
  state.data.loans.push(loan); item.state = 'on_loan'; item.current_holder = mssv;
  await saveData(DB_LOANS, loanId, loan); await saveData(DB_ITEMS, item.id, item);
  await logActivity({
    type: 'loan',
    item_id: item.id,
    item_serial: item.serial,
    meta: { loan_id: loan.id, to: mssv || 'N/A' }
  });
  toast('Đã tạo loan'); renderLoansOpen();
}

async function returnLoan() {
  if (state.role !== 'lab') { toast('Chỉ Lab được trả thiết bị'); return; }
  const serial = $('#rt_serial').value.trim(); if (!serial) { toast('Nhập serial'); return; }
  const item = state.data.items.find(i => i.serial === serial && i.state === 'on_loan'); if (!item) { toast('Không tìm thấy loan đang mở'); return; }
  const loan = state.data.loans.find(l => l.serial === serial && !l.returned_at);
  loan.returned_at = now(); item.state = 'available@lab'; delete item.current_holder;
  await saveData(DB_LOANS, loan.id, loan); await saveData(DB_ITEMS, item.id, item);
  await logActivity({
    type: 'return',
    item_id: item.id,
    item_serial: item.serial,
    meta: { loan_id: loan.id }
  });
  toast('Đã trả'); renderLoansHistory();
}

async function createLabRequest() {
  // ưu tiên kiểu mới: chọn group từ central
  const selGroup = document.getElementById('rq_group');
  const qtyEl = document.getElementById('rq_qty');
  const qty = parseInt(qtyEl.value, 10) || 1;

  const id = 'RQ-' + Math.random().toString(36).slice(2, 7).toUpperCase();
  const nowStr = new Date().toLocaleString('vi-VN');

  // nếu có chọn group (kiểu mới)
  if (selGroup && selGroup.value) {
    const rq = {
      id,
      lab_id: state.labId,
      status: 'pending',
      created_at: nowStr,
      lines: [
        {
          central_group_key: selGroup.value, // ví dụ: "1070411||Bộ cảm biến ..."
          qty_requested: qty,
          qty_approved: 0
        }
      ]
    };

    state.data.labRequests.push(rq);
    // lưu Firebase nếu muốn
    try { await saveData(DB_LAB_REQUESTS, rq.id, rq); } catch (e) { console.warn(e); }

    toast('Đã gửi yêu cầu tới Central');
    renderPage();
    return;
  }

  // fallback: kiểu cũ (chọn theo type)
  const typeSel = document.getElementById('rq_type');
  if (typeSel) {
    const rq = {
      id,
      lab_id: state.labId,
      status: 'pending',
      created_at: nowStr,
      lines: [
        {
          type_id: typeSel.value,
          qty_requested: qty,
          qty_approved: 0
        }
      ]
    };
    state.data.labRequests.push(rq);
    try { await saveData(DB_LAB_REQUESTS, rq.id, rq); } catch (e) { }
    toast('Đã gửi yêu cầu tới Central (theo loại)');
    renderPage();
  }
}
// ====== LAB: tạo phiếu báo hỏng ======
async function createRepairTicketFromLab() {
  const itemId = document.getElementById('rp_item').value;
  const desc   = document.getElementById('rp_desc').value.trim();
  const imgInp = document.getElementById('rp_img');                    // ✅
  const img    = imgInp ? (imgInp.value || '').trim() : '';            // ✅
  const note   = document.getElementById('rp_note').value.trim();

  if (!itemId) { toast('Chọn thiết bị'); return; }
  const it = state.data.items.find(x => x.id === itemId);
  if (!it) { toast('Không tìm thấy thiết bị'); return; }

  // ✅ Ghép URL ảnh: ưu tiên ảnh vừa upload lên Imgbb
  const fromUpload = state.ui?.repairImageUrl || '';                   // ✅
  const images = [];                                                   // ✅
  if (fromUpload) images.push(fromUpload);                             // ✅
  if (img && img !== fromUpload) images.push(img);                     // ✅

  const id = 'REP-' + Math.random().toString(36).slice(2, 7).toUpperCase();
  const rec = {
    id,
    item_id: it.id,
    serial: it.serial,
    lab_id: state.labId,
    reported_by: state.authUser ? { email: state.authUser.email, name: state.authUser.name } : null,
    reported_at: Date.now(),
    title: `Báo hỏng: ${it.asset_name || it.name || it.serial}`,
    description: desc,
    images,                                                            // ✅ dùng mảng đã ghép
    // (tuỳ chọn) image_url: images[0] || '',                          // nếu muốn có field tắt
    suggestion: note,
    status: 'reported',
    history: [
      { ts: Date.now(), by: state.authUser?.email || 'lab', msg: 'Lab báo hỏng' }
    ]
  };

  // lưu Firebase
  await set(ref(db, `repairs/${id}`), rec);

  // cập nhật local
  state.data.repairs.unshift(rec);

  // chuyển trạng thái thiết bị sang repair + nhớ lại trạng thái cũ
  it.prev_state = it.state;
  it.prev_lab_id = it.lab_id;
  it.state = 'repair';
  await set(ref(db, `${DB_ITEMS}/${it.id}`), it);

  // log activity
  await logActivity({
    type: 'repair_reported',
    item_id: it.id,
    item_serial: it.serial,
    meta: { repair_id: id, imagesCount: images.length }                // ✅ thêm số ảnh (tuỳ thích)
  });

  // ✅ dọn trạng thái tạm & input
  if (state.ui) state.ui.repairImageUrl = '';
  if (imgInp) imgInp.value = '';
  const fileInp = document.getElementById('rp_file');
  if (fileInp) fileInp.value = '';
  const prev = document.getElementById('rp_img_preview');
  if (prev) prev.innerHTML = '';

  toast('Đã gửi báo hỏng lên Central');
  renderPage();
}

function renderRepairImages(rp) {
  const arr = Array.isArray(rp.images) ? rp.images : (rp.image_url ? [rp.image_url] : []);
  if (!arr.length) return '';
  return arr.map(u => `
    <a href="${u}" target="_blank" rel="noopener">
      <img src="${u}" style="max-width:80px;max-height:80px;border-radius:8px;border:1px solid rgba(255,255,255,.08);margin-right:6px"/>
    </a>
  `).join('');
}


function showRepairDetail(repId) {
  const r = (state.data.repairs || []).find(x => x.id === repId);
  const pane = document.getElementById('repair-detail-pane');
  if (!pane) return;

  if (!r) {
    pane.innerHTML = `<p class="muted-2">Không tìm thấy phiếu ${repId}</p>`;
    return;
  }

  const imagesHtml = (r.images && r.images.length)
    ? r.images.map(url => `<img src="${url}" style="max-width:140px;max-height:140px;border-radius:12px;border:1px solid rgba(255,255,255,.05);margin-right:8px;margin-bottom:8px;" />`).join('')
    : '<span class="muted-2">(Không có ảnh minh họa)</span>';

  const historyHtml = (r.history && r.history.length)
    ? r.history
        .sort((a, b) => (a.ts || 0) - (b.ts || 0))
        .map(h => `
          <li>
            <strong>${new Date(h.ts).toLocaleString('vi-VN')}</strong>
            – ${h.by || 'hệ thống'}: ${h.msg || ''}
          </li>
        `).join('')
    : '<li class="muted-2">(Chưa có lịch sử)</li>';

  const isAtCentral = r.status === 'in_repair_at_central';

  // ✅ luôn hiện đủ 4 nút cơ bản
  let actionsHtml = `
    <button class="btn" onclick="centralApproveRepairSendToCentral('${r.id}')">Duyệt: Gửi về Central</button>
    <button class="btn" onclick="centralApproveRepairOnSite('${r.id}')">Duyệt: Cử người xuống</button>
    <button class="btn" onclick="centralApproveRepairExternal('${r.id}')">Duyệt: Gửi bảo hành/hãng</button>
    <button class="btn danger" onclick="centralRejectRepair('${r.id}')">Từ chối</button>
  `;

  // ✅ nếu đang ở central rồi thì thêm nút gửi lại lab
  if (isAtCentral) {
    actionsHtml += `
      <button class="btn primary" onclick="centralReturnRepairedDevice('${r.id}')">
        Gửi lại Lab (đã sửa)
      </button>
    `;
  }

  pane.innerHTML = `
    <h2>Chi tiết báo hỏng</h2>
    <div class="grid cols-2" style="gap:14px">
      <div>
        <p><b>Mã phiếu:</b> ${r.id}</p>
        <p><b>Thiết bị:</b> ${r.serial || r.item_id || '(không rõ)'}</p>
        <p><b>Lab báo:</b> ${r.lab_id || ''}</p>
        <p><b>Trạng thái hiện tại:</b> ${r.status || ''}</p>
        <p><b>Mô tả lỗi:</b><br/>${r.description ? r.description.replace(/\n/g, '<br/>') : '<span class="muted-2">(Lab không mô tả)</span>'}</p>
        <p><b>Gợi ý / ghi chú:</b><br/>${r.suggestion || '<span class="muted-2">(Không có)</span>'}</p>
      </div>
      <div>
        <p><b>Ảnh minh họa:</b></p>
        <div style="display:flex;flex-wrap:wrap">${imagesHtml}</div>
      </div>
    </div>

    <div style="margin-top:16px">
      <p><b>Hành động:</b></p>
      <div style="display:flex;flex-wrap:wrap;gap:8px">
        ${actionsHtml}
      </div>
    </div>

    <div style="margin-top:16px">
      <p><b>Lịch sử:</b></p>
      <ul style="padding-left:18px">${historyHtml}</ul>
    </div>
  `;
}


function createShipmentFromRepair(repairObj) {
  // đảm bảo dữ liệu shipment tồn tại
  state.data = state.data || {};
  state.data.shipments = state.data.shipments || [];

  // tạo id shipment
  const shipId = 'SHP-' + Math.random().toString(36).substring(2, 6).toUpperCase();

  // ghép shipment
  const ship = {
    id: shipId,
    from_lab_id: repairObj.lab_id,        // lab nào báo hỏng → lab đó gửi
    to_lab_id: 'central',                 // đích là central
    status: 'pending',                    // lab sẽ thấy để gửi
    repair_id: repairObj.id,              // liên kết với báo hỏng này
    item_ids: repairObj.item_id ? [repairObj.item_id] : [],  // nếu phiếu có item_id
    items: repairObj.serial ? [{ serial: repairObj.serial }] : [],
    created_at: Date.now()
  };

  // đẩy vào list
  state.data.shipments.push(ship);

  // nếu bạn có firebase thì set lên đây
  // firebase.database().ref('shipments/' + shipId).set(ship);

  toast('Đã tạo shipment để Lab gửi thiết bị về Central');
}



// ====== CENTRAL: xem & duyệt báo hỏng ======
function openRepairDetail(id) {
  const r = (state.data.repairs || []).find(x => x.id === id);
  if (!r) { toast('Không tìm thấy phiếu'); return; }

  const choice = prompt(
    `Phiếu ${r.id} - ${r.serial}\n` +
    `Lab: ${r.lab_id}\n` +
    `Mô tả: ${r.description || ''}\n\n` +
    `Chọn hành động:\n` +
    `1 = Yêu cầu gửi về Central\n` +
    `2 = Cử người xuống sửa\n` +
    `3 = Gửi bảo hành/hãng\n` +
    `4 = Từ chối`
  );

  if (choice === '1') return centralApproveRepairSendToCentral(r.id);
  if (choice === '2') return centralApproveRepairOnSite(r.id);
  if (choice === '3') return centralApproveRepairExternal(r.id);
  if (choice === '4') return centralRejectRepair(r.id);
}

async function centralApproveRepairSendToCentral(repId) {
  const r = state.data.repairs.find(x => x.id === repId);
  if (!r) return;
  r.status = 'approved_send_to_central';
  r.history.push({ ts: Date.now(), by: state.authUser?.email || 'central', msg: 'Duyệt: gửi về central' });
  r.central_actor = state.authUser?.email || 'central';
  await set(ref(db, `repairs/${r.id}`), r);
  await logCentral({ type: 'repair_approved', meta: { repair_id: r.id, action: 'send_to_central' } });
  toast('Đã duyệt: gửi về central');
  renderPage();
}

async function centralApproveRepairOnSite(repId) {
  const r = state.data.repairs.find(x => x.id === repId);
  if (!r) return;
  r.status = 'approved_on_site';
  r.history.push({ ts: Date.now(), by: state.authUser?.email || 'central', msg: 'Duyệt: cử người xuống' });
  r.central_actor = state.authUser?.email || 'central';
  await set(ref(db, `repairs/${r.id}`), r);
  await logCentral({ type: 'repair_approved', meta: { repair_id: r.id, action: 'on_site' } });
  toast('Đã duyệt: cử người xuống');
  renderPage();
}

async function centralApproveRepairExternal(repId) {
  const r = state.data.repairs.find(x => x.id === repId);
  if (!r) return;
  r.status = 'external_service';
  r.history.push({ ts: Date.now(), by: state.authUser?.email || 'central', msg: 'Duyệt: gửi bảo hành/hãng' });
  r.central_actor = state.authUser?.email || 'central';
  await set(ref(db, `repairs/${r.id}`), r);
  await logCentral({ type: 'repair_approved', meta: { repair_id: r.id, action: 'external' } });
  toast('Đã duyệt: gửi bảo hành/hãng');
  renderPage();
}

async function centralRejectRepair(repId) {
  const r = state.data.repairs.find(x => x.id === repId);
  if (!r) return;
  r.status = 'rejected';
  r.history.push({ ts: Date.now(), by: state.authUser?.email || 'central', msg: 'Từ chối báo hỏng' });
  r.central_actor = state.authUser?.email || 'central';
  await set(ref(db, `repairs/${r.id}`), r);
  await logCentral({ type: 'repair_rejected', meta: { repair_id: r.id } });
  toast('Đã từ chối');
  renderPage();
}

// CENTRAL: đánh dấu đã sửa xong và gửi thiết bị về lại Lab
async function centralReturnRepairedToLab(repId) {
  const repairs = state.data.repairs || [];
  const r = repairs.find(x => x.id === repId);
  if (!r) {
    toast('Không tìm thấy báo hỏng');
    return;
  }

  // 1. cập nhật trạng thái phiếu
  r.status = 'returned_after_repair';
  r.history = Array.isArray(r.history) ? r.history : [];
  r.history.unshift({
    ts: Date.now(),
    by: state.authUser?.email || 'central',
    msg: 'Central đã sửa xong và gửi thiết bị về lại Lab'
  });

  // 2. lưu lên Firebase nếu có
  if (window._firebase && window._firebase.db && window._firebase.set && window._firebase.ref) {
    const { db, set, ref } = window._firebase;
    try {
      await set(ref(db, `repairs/${r.id}`), r);
    } catch (err) {
      console.warn('save repair back-to-lab fail', err);
    }
  }

  // 3. (tùy chọn) tạo shipment central → lab để lab nhận lại
  // nếu bạn muốn auto tạo thì bỏ comment 3 dòng dưới
  // if (typeof createShipmentFromRepair === 'function') {
  //   createShipmentFromRepair(r.id || r);
  // }

  toast('Đã đánh dấu gửi thiết bị đã sửa về Lab');
  renderPage();
  // mở lại popup để thấy lịch sử mới
  openRepairPopup(repId);
}



async function createRepairTicketFromLab() {
  const itemId = document.getElementById('rp_item').value;
  const desc = document.getElementById('rp_desc').value.trim();
  const img = document.getElementById('rp_img').value.trim();
  const note = document.getElementById('rp_note').value.trim();

  if (!itemId) { toast('Chọn thiết bị'); return; }

  const it = state.data.items.find(x => x.id === itemId);
  if (!it) { toast('Không tìm thấy thiết bị'); return; }

  const id = 'REP-' + Math.random().toString(36).slice(2, 7).toUpperCase();

  const rec = {
    id,
    item_id: it.id,
    serial: it.serial,
    lab_id: state.labId,
    reported_by: state.authUser ? { email: state.authUser.email, name: state.authUser.name } : null,
    reported_at: Date.now(),
    title: `Báo hỏng: ${it.asset_name || it.name || it.serial}`,
    description: desc,
    images: img ? [img] : [],
    suggestion: note,
    status: 'reported',
    history: [
      { ts: Date.now(), by: state.authUser?.email || 'lab', msg: 'Lab báo hỏng' }
    ]
  };

  // lưu Firebase
  await set(ref(db, `repairs/${id}`), rec);

  // cập nhật local
  state.data.repairs.unshift(rec);

  // chuyển trạng thái thiết bị sang repair + nhớ lại trạng thái cũ
  it.prev_state = it.state;
  it.prev_lab_id = it.lab_id;
  it.state = 'repair';
  await set(ref(db, `${DB_ITEMS}/${it.id}`), it);

  // log activity
  await logActivity({
    type: 'repair_reported',
    item_id: it.id,
    item_serial: it.serial,
    meta: { repair_id: id }
  });

  toast('Đã gửi báo hỏng lên Central');
  renderPage();
}
async function createShipmentFromRepair(repairId) {
  const r = (state.data.repairs || []).find(x => x.id === repairId);
  if (!r) { toast('Không tìm thấy phiếu báo hỏng'); return; }

  // tìm thiết bị
  const it = state.data.items.find(x => x.id === r.item_id);
  if (!it) { toast('Không tìm thấy thiết bị'); return; }

  // tạo id shipment
  const shipId = 'SHP-' + Math.random().toString(36).slice(2, 6).toUpperCase();

  const ship = {
    id: shipId,
    from_lab_id: r.lab_id,       // đi từ lab này
    to: 'central',               // đích là central
    created_at: Date.now(),
    status: 'in_transit',
    items: [
      {
        item_id: it.id,
        serial: it.serial,
        qty: 1
      }
    ],
    // gắn để central biết đây là hàng sửa
    repair_id: r.id,
    note: `Hàng gửi về central để sửa từ phiếu ${r.id}`
  };

  // lưu shipment
  await set(ref(db, `shipments/${shipId}`), ship);

  // cập nhật local
  state.data.shipments.unshift(ship);

  // cập nhật trạng thái phiếu sửa
  r.status = 'in_transit_to_central';
  r.history = r.history || [];
  r.history.push({ ts: Date.now(), by: state.authUser?.email || r.lab_id, msg: 'Lab đã tạo shipment gửi về central' });
  await set(ref(db, `repairs/${r.id}`), r);

  // cho thiết bị sang trạng thái vận chuyển
  it.state = 'in_transit';
  await set(ref(db, `${DB_ITEMS}/${it.id}`), it);

  // log activity
  await logActivity({
    type: 'shipment_created_from_repair',
    item_id: it.id,
    item_serial: it.serial,
    meta: { shipment_id: shipId, repair_id: r.id }
  });

  toast('Đã tạo shipment gửi về Central');
  renderPage();
}

function openRepairDetail(id) {
  const r = (state.data.repairs || []).find(x => x.id === id);
  if (!r) { toast('Không tìm thấy phiếu'); return; }

  // cách nhanh nhất: mở 1 modal tạm bằng prompt
  const choice = prompt(
    `Phiếu ${r.id} - ${r.serial}\n` +
    `Lab: ${r.lab_id}\n` +
    `Mô tả: ${r.description || ''}\n\n` +
    `Chọn hành động:\n` +
    `1 = Yêu cầu gửi về Central\n` +
    `2 = Cử người xuống sửa\n` +
    `3 = Gửi bảo hành/hãng\n` +
    `4 = Từ chối`
  );

  if (choice === '1') return centralApproveRepairSendToCentral(r.id);
  if (choice === '2') return centralApproveRepairOnSite(r.id);
  if (choice === '3') return centralApproveRepairExternal(r.id);
  if (choice === '4') return centralRejectRepair(r.id);
}
async function centralApproveRepairSendToCentral(repId) {
  const r = state.data.repairs.find(x => x.id === repId);
  if (!r) return;
  r.status = 'approved_send_to_central';
  r.history.push({ ts: Date.now(), by: state.authUser?.email || 'central', msg: 'Duyệt: gửi về central' });
  r.central_actor = state.authUser?.email || 'central';
  await set(ref(db, `repairs/${r.id}`), r);
  await logCentral({ type: 'repair_approved', meta: { repair_id: r.id, action: 'send_to_central' } });
  toast('Đã duyệt: gửi về central');
  renderPage();
}

// CENTRAL: tạo shipment gửi trả hàng đã sửa về Lab
async function centralReturnRepairedDevice(repairId) {
  const r = (state.data.repairs || []).find(x => x.id === repairId);
  if (!r) { toast('Không tìm thấy phiếu sửa'); return; }

  const it = state.data.items.find(x => x.id === r.item_id);
  if (!it) { toast('Không tìm thấy thiết bị'); return; }

  const shipId = 'SHP-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const ship = {
    id: shipId,
    from_lab_id: null,          // từ central
    to_lab_id: r.lab_id,        // trả về lab cũ
    created_at: now(),
    status: 'in_transit',
    item_ids: [it.id],
    repair_id: r.id,
    note: `Trả thiết bị đã sửa cho ${r.lab_id} từ phiếu ${r.id}`
  };

  // lưu shipment
  await saveData(DB_SHIPMENTS, shipId, ship);
  state.data.shipments.unshift(ship);

  // cập nhật phiếu
  r.status = 'returned_after_repair';
  r.history = r.history || [];
  r.history.push({ ts: Date.now(), by: state.authUser?.email || 'central', msg: 'Đã gửi hàng sửa về Lab' });
  await set(ref(db, `repairs/${r.id}`), r);

  await logCentral({ type: 'shipment_created', shipment_id: shipId, meta: { repair_id: r.id, to_lab_id: r.lab_id, qty: 1 } });
  toast('Đã tạo shipment trả hàng sửa về Lab');
  renderPage();
}




async function centralApproveRepairOnSite(repId) {
  const r = state.data.repairs.find(x => x.id === repId);
  if (!r) return;
  r.status = 'approved_on_site';
  r.history.push({ ts: Date.now(), by: state.authUser?.email || 'central', msg: 'Duyệt: cử người xuống' });
  r.central_actor = state.authUser?.email || 'central';
  await set(ref(db, `repairs/${r.id}`), r);
  await logCentral({ type: 'repair_approved', meta: { repair_id: r.id, action: 'on_site' } });
  toast('Đã duyệt: cử người xuống');
  renderPage();
}

async function centralApproveRepairExternal(repId) {
  const r = state.data.repairs.find(x => x.id === repId);
  if (!r) return;
  r.status = 'external_service';
  r.history.push({ ts: Date.now(), by: state.authUser?.email || 'central', msg: 'Duyệt: gửi bảo hành/hãng' });
  r.central_actor = state.authUser?.email || 'central';
  await set(ref(db, `repairs/${r.id}`), r);
  await logCentral({ type: 'repair_approved', meta: { repair_id: r.id, action: 'external' } });
  toast('Đã duyệt: gửi bảo hành/hãng');
  renderPage();
}

async function centralRejectRepair(repId) {
  const r = state.data.repairs.find(x => x.id === repId);
  if (!r) return;
  r.status = 'rejected';
  r.history.push({ ts: Date.now(), by: state.authUser?.email || 'central', msg: 'Từ chối báo hỏng' });
  r.central_actor = state.authUser?.email || 'central';
  await set(ref(db, `repairs/${r.id}`), r);
  await logCentral({ type: 'repair_rejected', meta: { repair_id: r.id } });
  toast('Đã từ chối');
  renderPage();
}

// CENTRAL: nhận shipment do Lab gửi lên (thường là hàng sửa)
async function centralReceiveShipmentFromLab(shId) {
  const s = (state.data.shipments || []).find(x => x.id === shId);
  if (!s) { toast('Không tìm thấy shipment'); return; }

  // chỉ nhận những shipment đang đi đường
  if (s.status === 'received') {
    toast('Shipment này đã được nhận rồi');
    return;
  }

  // ===== LẤY DANH SÁCH ITEM TRONG SHIPMENT (giữ lại hết) =====
  // ưu tiên item_ids, nếu không có thì lấy từ s.items (kể cả kiểu chỉ có serial)
  const itemIds = (Array.isArray(s.item_ids) && s.item_ids.length)
    ? s.item_ids.slice()
    : (Array.isArray(s.items) ? s.items.map(x => x.id).filter(Boolean) : []);

  // ===== CẬP NHẬT TÌNH TRẠNG THIẾT BỊ =====
  for (const id of itemIds) {
    const idx = state.data.items.findIndex(x => x.id === id);
    if (idx < 0) continue;
    const cur = state.data.items[idx];
    const upd = {
      ...cur,
      state: 'in_repair_at_central',
      lab_id: null,
      updated_at: now()
    };
    state.data.items[idx] = upd;
    try {
      await saveData(DB_ITEMS, id, upd);
    } catch (e) {
      console.warn('save item fail', id, e);
    }
  }

  // ===== ĐÁNH DẤU SHIPMENT ĐÃ NHẬN =====
  // 👉 KHÔNG XÓA s.items để bảng còn tên/serial
  const newShipment = {
    ...s,
    status: 'received',
    received_at: now(),
  };

  // nếu shipment ban đầu không có item_ids mà chỉ có items → ta thêm item_ids vào, chứ không xóa items
  if (itemIds.length) {
    newShipment.item_ids = itemIds;
  }

  // lưu lại vào state
  const all = state.data.shipments || [];
  const idxSh = all.findIndex(x => x.id === s.id);
  if (idxSh !== -1) {
    all[idxSh] = newShipment;
    state.data.shipments = all;
  }

  try {
    // dùng set cũng được vì ta set cả object đầy đủ
    await saveData(DB_SHIPMENTS, newShipment.id, newShipment);
  } catch (e) {
    console.warn('save shipment fail', newShipment.id, e);
  }

  // ===== CẬP NHẬT PHIẾU SỬA NẾU CÓ =====
  if (newShipment.repair_id) {
    const r = (state.data.repairs || []).find(x => x.id === newShipment.repair_id);
    if (r) {
      r.status = 'in_repair_at_central';
      r.history = r.history || [];
      r.history.push({
        ts: Date.now(),
        by: state.authUser?.email || 'central',
        msg: `Central đã nhận shipment ${newShipment.id} (hàng sửa)`
      });
      try {
        await set(ref(db, `repairs/${r.id}`), r);
      } catch (e) {
        console.warn('save repair fail', r.id, e);
      }
    }
  }

  // log
  await logCentral({
    type: 'shipment_received_from_lab',
    shipment_id: newShipment.id,
    meta: { item_ids: itemIds, repair_id: newShipment.repair_id || null }
  });

  toast(`Đã nhận shipment ${newShipment.id} từ Lab`);
  renderPage();
}



async function receiveShipment(shId) {
  if (state.role !== 'lab') { toast('Chỉ Lab được nhận shipment'); return; }

  const s = state.data.shipments.find(x => x.id === shId);
  if (!s) { toast('Không tìm thấy shipment'); return; }
  if (s.to_lab_id !== state.labId) { toast('Shipment không thuộc lab của bạn'); return; }
  if (s.received_at) { toast('Shipment đã nhận trước đó'); return; }

  // Lấy danh sách item-id trong shipment
  const itemIds = (s.item_ids && s.item_ids.length)
    ? s.item_ids
    : (s.items || []).map(x => x.id).filter(Boolean);

  // Ghi activity
  await logActivity({
    type: 'shipment_received',
    shipment_id: s.id,
    item_ids: itemIds,
    meta: { qty: itemIds.length }
  });

  // Cập nhật từng item: in_transit -> available@lab
  for (const id of itemIds) {
    const idx = state.data.items.findIndex(x => x.id === id);
    if (idx < 0) continue;

    const cur = state.data.items[idx];
    const upd = { ...cur, state: 'available@lab', lab_id: s.to_lab_id, updated_at: now() };
    state.data.items[idx] = upd;

    // Nếu có DB thì ghi lại
    try { await saveData(DB_ITEMS, id, upd); } catch (e) { console.warn('save item fail', id, e); }
  }

  // Đánh dấu shipment đã nhận
  s.status = 'received';
  s.received_at = now();
  s.item_ids = itemIds;
  delete s.items;

  // ✅ ĐOẠN MỚI: nối với luồng sửa chữa
  if (s.repair_id) {
    const r = (state.data.repairs || []).find(x => x.id === s.repair_id);
    if (r) {
      r.history = r.history || [];
      // Nếu shipment này đi từ LAB (tức lab gửi lên central để sửa)
      if (s.from_lab_id && s.from_lab_id === r.lab_id) {
        // thiết bị đã tới central, đang sửa
        r.status = 'in_repair_at_central';
        r.history.push({
          ts: Date.now(),
          by: state.authUser?.email || state.labId,
          msg: `Thiết bị đã tới Central để sửa (shipment ${s.id})`
        });
      } else {
        // shipment này từ central gửi NGƯỢC về lab sau khi sửa
        r.status = 'returned_after_repair';
        r.history.push({
          ts: Date.now(),
          by: state.authUser?.email || state.labId,
          msg: `Lab đã nhận lại thiết bị sau sửa (shipment ${s.id})`
        });
      }
      try { await set(ref(db, `repairs/${r.id}`), r); } catch (e) { console.warn('save repair fail', r.id, e); }
    }
  }

  try { await saveData(DB_SHIPMENTS, s.id, s); } catch (e) { console.warn('save shipment fail', s.id, e); }

  toast(`Đã nhận shipment ${s.id}`);
  renderPage();
  navigate('#/lab-inventory');
}
window.labReceiveShipment = receiveShipment;


// ====== Xuất báo cáo tồn kho -> Excel ======
function exportInventoryReport() {
  const items = state.data?.items || [];

  const rows = items.map(it => ({
    'Mã / Số hiệu': it.asset_code || it.serial || it.id || '',
    'Tên thiết bị': it.asset_name || it.name || '',
    'Loại': it.type_id || '',
    'Thuộc lab': it.lab_id || '-',
    'Trạng thái': it.state || it.status || '-',
    'Hãng': it.manufacturer || it.brand || '',
    'Model': it.model || '',
    'Ngày mua': it.purchase_date || '',
    'Hết bảo hành': it.warranty_expiry || ''
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Ton_kho');

  XLSX.writeFile(wb, 'BaoCao_TonKho.xlsx');
  if (typeof toast === 'function') toast('Đã xuất báo cáo tồn kho');
}

// ====== Xuất báo cáo báo hỏng -> Excel ======
function exportRepairReport() {
  const repairs = state.data?.repairs || [];

  const rows = repairs.map(r => ({
    'ID báo hỏng': r.id || '',
    'Thiết bị': r.item_id || r.serial || '',
    'Lab': r.lab_id || '',
    'Mô tả lỗi': r.description || '',
    'Gợi ý / ghi chú': r.suggestion || '',
    'Trạng thái': r.status || 'reported',
    'Người báo': (r.reported_by && (r.reported_by.name || r.reported_by.email)) || '',
    'Thời gian báo': r.reported_at ? new Date(r.reported_at).toLocaleString() : ''
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Bao_hong');

  XLSX.writeFile(wb, 'BaoCao_BaoHong.xlsx');
  if (typeof toast === 'function') toast('Đã xuất báo cáo báo hỏng');
}

// ===== LAB: upload ảnh báo hỏng (Firebase 10 module) =====
async function uploadRepairImageFromLab(evt) {
  const file = evt.target.files && evt.target.files[0];
  if (!file) {
    console.warn('[repair-upload] không có file');
    return;
  }

  const fb = window._firebase;
  console.log('[repair-upload] _firebase =', fb);

  if (!fb) {
    toast('Chưa khởi tạo Firebase (window._firebase)');
    return;
  }
  if (!fb.storage) {
    console.warn('[repair-upload] fb.storage =', fb.storage);
    toast('Không tìm thấy Firebase Storage');
    return;
  }
  if (!fb.storageTools) {
    console.warn('[repair-upload] fb.storageTools =', fb.storageTools);
    toast('StorageTools chưa sẵn sàng');
    return;
  }

  const { storage, storageTools } = fb;
  const { sref, uploadBytes, getDownloadURL } = storageTools;

  try {
    const ts = Date.now();
    const lab = (window.state && state.labId) ? state.labId : 'lab';
    const path = `repairs/${lab}/${ts}_${file.name}`;
    console.log('[repair-upload] upload to', path);

    const fileRef = sref(storage, path);
    await uploadBytes(fileRef, file);
    const url = await getDownloadURL(fileRef);
    console.log('[repair-upload] uploaded url =', url);

    // gán vào input để gửi cùng phiếu
    const inp = document.getElementById('rp_img');
    if (inp) inp.value = url;

    // hiển thị lên UI
    renderRepairImagePreview(url);

    toast('Đã tải ảnh lên');
  } catch (err) {
    console.error('[repair-upload] error', err);
    toast('Tải ảnh thất bại');
  }
}

function centralRepairSendToCenter(id) {
  console.log('send to center', id);
  toast && toast('Đã đánh dấu gửi về Central (demo)');
}

function centralRepairSendToWarranty(id) {
  console.log('send to warranty', id);
  toast && toast('Đã đánh dấu gửi bảo hành/hãng (demo)');
}

function centralRepairOnsite(id) {
  console.log('onsite', id);
  toast && toast('Đã đánh dấu cử người xuống (demo)');
}

function centralRepairReject(id) {
  console.log('reject', id);
  toast && toast('Đã từ chối báo hỏng (demo)');
}


function renderRepairImagePreview(url) {
  const prev = document.getElementById('rp_img_preview');
  if (!prev) return;

  if (!url) {
    prev.innerHTML = '<span class="muted-2">(Chưa có ảnh)</span>';
    return;
  }

  prev.innerHTML = `
    <div style="position:relative;display:inline-block">
      <img src="${url}" style="max-width:130px;max-height:130px;border-radius:10px;border:1px solid rgba(255,255,255,.05)" />
      <button type="button"
        onclick="clearRepairImage()"
        style="position:absolute;top:-8px;right:-8px;width:26px;height:26px;border:none;border-radius:9999px;background:#0f172a;box-shadow:0 3px 12px rgba(0,0,0,.4);color:#fff;cursor:pointer">
        ×
      </button>
    </div>
  `;
}

function clearRepairImage() {
  const inp = document.getElementById('rp_img');
  if (inp) inp.value = '';
  const prev = document.getElementById('rp_img_preview');
  if (prev) prev.innerHTML = '<span class="muted-2">(Chưa có ảnh)</span>';
}




function renderRepairImagePreview(url) {
  const prev = document.getElementById('rp_img_preview');
  if (!prev) return;

  if (!url) {
    prev.innerHTML = '<span class="muted-2">(Chưa có ảnh)</span>';
    return;
  }

  prev.innerHTML = `
    <div style="position:relative;display:inline-block">
      <img src="${url}" style="max-width:130px;max-height:130px;border-radius:10px;border:1px solid rgba(255,255,255,.05)" />
      <button type="button"
        onclick="clearRepairImage()"
        style="position:absolute;top:-8px;right:-8px;width:26px;height:26px;border:none;border-radius:9999px;background:#0f172a;box-shadow:0 3px 12px rgba(0,0,0,.4);color:#fff;cursor:pointer">
        ×
      </button>
    </div>
  `;
}

function clearRepairImage() {
  const inp = document.getElementById('rp_img');
  if (inp) inp.value = '';
  const prev = document.getElementById('rp_img_preview');
  if (prev) prev.innerHTML = '<span class="muted-2">(Chưa có ảnh)</span>';
  // nếu bạn muốn xoá luôn file đã upload trên storage thì phải gọi deleteObject ở đây,
  // nhưng thường để dev thì không cần, chỉ cần xoá khỏi phiếu là đủ.
}


// Gọi hàm này sau khi trang #/central-import vừa render
function initCentralImportPage() {
  state.importBatch.step = 1;
  renderImportStep1();
}

// Step 1 UI: chọn file Excel và xem preview rawLines
function renderImportStep1() {
  const host = document.getElementById('importStep');
  if (!host) return;

  host.innerHTML = `
    <div class="card sm-12" style="background:#0f1726;border:1px solid rgba(255,255,255,.08);margin-top:12px">
      <h2 style="margin-top:0">Bước 1 • Chọn file Excel</h2>
      <p class="muted-2" style="font-size:13px">
        File cần có các cột ví dụ: "Số hiệu tài sản", "Tên tài sản", "Quy cách", "Năm sử dụng", "Số lượng".
      </p>

      <input type="file" id="excelFile" accept=".xlsx,.xls" style="margin-bottom:12px;background:#0c121d;color:#e7eefc" />

      <div id="rawPreview" style="max-height:240px;overflow:auto;border:1px solid rgba(255,255,255,.06);border-radius:8px;padding:8px;font-size:13px;color:#c7d1e0;background:#0c121d;">
        (Chưa có dữ liệu)
      </div>

      <div class="toolbar" style="margin-top:12px">
        <button class="btn primary" id="goStep2Btn" disabled>Tiếp tục → Bung số lượng</button>
      </div>
    </div>
  `;

  // gắn event
  const fileInput = document.getElementById('excelFile');
  const btnNext = document.getElementById('goStep2Btn');
  const rawBox = document.getElementById('rawPreview');

  fileInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    // parse excel thành rows[]
    const rows = await parseExcelFile(file);

    // map rows -> state.importBatch.rawLines
    state.importBatch.rawLines = rows.map((r, idx) => {
      return {
        // tên field ở đây bạn chỉnh theo header thực tế trong file Excel của bạn
        rowIndex: idx + 1,
        assetCode: r["Số hiệu Tài sản"] || r["Số hiệu"] || "",
        name: r["Tên tài sản"] || "",
        spec: r["Quy cách, đặc điểm tài sản"] || r["Quy cách"] || "",
        year: r["Năm sử dụng"] || r["Năm"] || "",
        quantity: Number(r["Số lượng"] || r["SL"] || 1)
      };
    });

    // render preview text đơn giản
    if (!state.importBatch.rawLines.length) {
      rawBox.textContent = "(Không đọc được dòng nào)";
      btnNext.disabled = true;
      return;
    }

    const htmlRows = state.importBatch.rawLines.map(line => {
      return `
        <div style="border-bottom:1px dashed rgba(255,255,255,.1);padding:6px 0">
          <div><b>Hàng ${line.rowIndex}</b></div>
          <div>Mã TS: ${line.assetCode}</div>
          <div>Tên: ${line.name}</div>
          <div>Quy cách: ${line.spec}</div>
          <div>Năm: ${line.year}</div>
          <div>Số lượng: ${line.quantity}</div>
        </div>
      `;
    }).join('');

    rawBox.innerHTML = htmlRows;
    btnNext.disabled = false;
  });

  btnNext.addEventListener('click', () => {
    // sau này ta sẽ viết hàm buildExpandedItemsFromRaw() và renderImportStep2()
    buildExpandedItemsFromRaw();
    renderImportStep2();
  });
}

// đọc file Excel -> rows[] (Promise)
function parseExcelFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      const data = new Uint8Array(e.target.result);
      const wb = XLSX.read(data, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      const sheet = wb.Sheets[firstSheet];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      resolve(rows);
    };
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
}

// Tạm placeholder cho step 2, mình sẽ điền khung luôn
function buildExpandedItemsFromRaw() {
  // TODO:
  // - lặp qua state.importBatch.rawLines
  // - tạo từng item riêng lẻ với id/serial duy nhất (nextCentralId / nextSerial)
  // - generate QR -> item.qr_png
  // Hiện tại chỉ khởi tạo mảng rỗng để tránh lỗi
  state.importBatch.expandedItems = [];
}

function filterRqGroups() {
  const inp = document.getElementById('rq_search');
  const sel = document.getElementById('rq_group');
  if (!inp || !sel) return;

  const keyword = inp.value.trim().toLowerCase();

  // lấy danh sách gốc — nếu chưa có thì đọc từ DOM lần đầu
  state.ui = state.ui || {};
  if (!state.ui.rq_allOptions) {
    state.ui.rq_allOptions = Array.from(sel.options).map(o => ({
      value: o.value,
      text: o.text,
    }));
  }

  const allOptions = state.ui.rq_allOptions;
  const filtered = keyword
    ? allOptions.filter(o => o.text.toLowerCase().includes(keyword))
    : allOptions;

  sel.innerHTML = '';
  filtered.forEach(o => {
    const opt = document.createElement('option');
    opt.value = o.value;
    opt.textContent = o.text;
    sel.appendChild(opt);
  });

  // chọn phần tử đầu tiên nếu có
  if (filtered.length) sel.selectedIndex = 0;
}




function renderImportStep2() {
  const host = document.getElementById('importStep');
  if (!host) return;
  host.innerHTML = `
    <div class="card sm-12" style="background:#0f1726;border:1px solid rgba(255,255,255,.08);margin-top:12px">
      <h2 style="margin-top:0">Bước 2 • Bung số lượng → Thiết bị cụ thể</h2>
      <p class="muted-2" style="font-size:13px">
        TODO: hiển thị danh sách từng thiết bị sẽ tạo, mỗi thiết bị 1 serial riêng, kèm QR preview.
      </p>

      <div class="toolbar" style="margin-top:12px">
        <button class="btn" onclick="renderImportStep1()">← Quay lại</button>
        <button class="btn primary" onclick="/* commitImportBatch(); renderImportStep3(); */" disabled>
          Ghi vào kho (chưa bật)
        </button>
      </div>
    </div>
  `;
}

/***** CENTRAL ACTIONS *****/
async function approveRequest(reqId) {
  if (state.role !== 'central') {
    toast('Chỉ Central được duyệt yêu cầu');
    return;
  }

  const r = state.data.labRequests.find(x => x.id === reqId);
  if (!r) return;

  // 1. Kiểm tra trước: tất cả dòng phải đủ hàng
  for (const l of r.lines) {
    const inp = document.querySelector(
      `.appr-input[data-req="${reqId}"][data-type="${l.type_id}"]`
    );

    // số Central muốn cấp cho dòng này (ưu tiên giá trị trong input)
    const want = Math.max(
      0,
      parseInt(inp?.value || l.qty_requested || '0', 10)
    );

    const avail = centralAvailableByType(l.type_id);

    if (want === 0) {
      toast(`Số lượng approve cho ${typeName(l.type_id)} đang là 0. Không thể duyệt.`);
      return;
    }

    if (avail < want) {
      toast(
        `Kho không đủ ${typeName(l.type_id)}. Cần ${want}, chỉ có ${avail}. Không thể duyệt.`
      );
      return;
    }

    // cũng check trường hợp want < qty_requested nếu bạn muốn bắt buộc cấp full đúng yêu cầu
    if (want < l.qty_requested) {
      toast(
        `${typeName(l.type_id)} chưa đủ để cấp toàn bộ yêu cầu (${l.qty_requested}). Không thể duyệt.`
      );
      return;
    }
  }

  // 2. Nếu qua được vòng kiểm tra thì cập nhật qty_approved = want cho từng dòng
  r.lines.forEach(l => {
    const inp = document.querySelector(
      `.appr-input[data-req="${reqId}"][data-type="${l.type_id}"]`
    );
    const want = Math.max(
      0,
      parseInt(inp?.value || l.qty_requested || '0', 10)
    );
    l.qty_approved = want;
  });

  // 3. Trạng thái: luôn "approved", không còn partially_approved
  r.status = 'approved';
  r.approved_at = now(); // lưu thời gian duyệt để hiện ra UI
  await saveData(DB_REQUESTS, r.id, r);

  // 4. Ghi activity
  const qtyTotal = r.lines.reduce((s, l) => s + (l.qty_approved || 0), 0);
  await logCentral({
    type: 'request_approved',
    meta: { request_id: r.id, qty_total: qtyTotal }
  });

  toast(`Đã duyệt yêu cầu #${reqId}`);
  renderPage?.();
  refreshDashboardActivityCard?.();
}



async function createShipmentFromRequest(reqId) {
  if (state.role !== 'central') {
    toast('Chỉ Central được tạo shipment');
    return;
  }

  const r = (state.data.labRequests || []).find(x => x.id === reqId);
  if (!r) return;

  const pickedItems = [];
  const lines = r.lines || [];

  // ✅ duyệt từng dòng yêu cầu
  for (const line of lines) {
    // ưu tiên số đã được duyệt, nếu chưa duyệt thì lấy số yêu cầu
    const need = typeof line.qty_approved === 'number' && line.qty_approved >= 0
      ? line.qty_approved
      : line.qty_requested;

    if (!need || need <= 0) continue;

    let items = [];

    if (line.central_group_key) {
      // ✅ kiểu mới: bốc hàng theo nhóm thiết bị central
      items = pickFromCentralGroup(line.central_group_key, need);
    } else if (line.type_id) {
      // ✅ kiểu cũ: bốc hàng theo loại
      items = pickFromCentral(line.type_id, need);
    }

    if (items && items.length) {
      // gắn thông tin group vào từng item để dễ debug
      items.forEach(it => {
        it.__from_group = line.central_group_key || null;
      });
      pickedItems.push(...items);
    }
  }

  // nếu không bốc được món nào -> báo
  if (!pickedItems.length) {
    toast('Không có item nào đủ để tạo shipment');
    return;
  }

  // 👇 đảm bảo request có mốc thời gian duyệt
  if (!r.approved_at) {
    r.approved_at = now();
  }

  // ✅ tạo shipment
  const sid = 'SHP-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const item_ids = pickedItems.map(i => i.id);

  const shipment = {
    id: sid,
    to_lab_id: r.lab_id,
    status: 'shipped',
    item_ids,
    // lưu kèm bản items để bảng shipments hiển thị được tên, serial
    items: pickedItems.map(i => ({
      id: i.id,
      serial: i.serial || '',
      asset_name: i.asset_name || i.name || ''
    })),
    created_at: now()
  };

  // đưa vào state
  state.data.shipments = state.data.shipments || [];
  state.data.shipments.push(shipment);

  // cập nhật trạng thái item trong kho trung tâm: đưa sang in_transit
  for (const it of pickedItems) {
    const idx = state.data.items.findIndex(x => x.id === it.id);
    if (idx !== -1) {
      const upd = {
        ...state.data.items[idx],
        state: 'in_transit',
        lab_id: r.lab_id,
        updated_at: now()
      };
      state.data.items[idx] = upd;
      try {
        await saveData(DB_ITEMS, upd.id, upd);
      } catch (err) {
        console.warn('save item in transit fail', upd.id, err);
      }
    }
  }

  // ✅ lưu shipment
  try {
    await saveData(DB_SHIPMENTS, sid, shipment);
  } catch (err) {
    console.warn('save shipment fail', sid, err);
  }

  // ✅ cập nhật request: nếu tất cả line đều cấp đủ thì fulfilled, còn không thì partially_approved
  const stillNeed = (r.lines || []).some(line => {
    const need = line.qty_requested || 0;
    const approved = typeof line.qty_approved === 'number' ? line.qty_approved : need;
    // nếu kho không cấp đủ (do pickFromCentralGroup trả về ít hơn) thì đánh dấu còn thiếu
    const pickedForThisLine = pickedItems.filter(it => (it.__from_group || '') === (line.central_group_key || '')).length;
    return pickedForThisLine < approved;
  });

  r.shipment_id = sid;
  r.fulfilled_at = now();
  r.status = stillNeed ? 'partially_approved' : 'fulfilled';

  // ✅ LƯU VÀO BẢNG MỚI (QUAN TRỌNG)
  try {
    await saveData(DB_LAB_REQUESTS, r.id, r);
  } catch (err) {
    console.warn('save lab request (after shipment) fail', err);
    // fallback: giữ lại cách cũ để không lỗi
    try {
      await saveData(DB_REQUESTS, r.id, r);
    } catch (err2) {
      console.warn('fallback save to old requests also failed', err2);
    }
  }

  // ✅ log
  await logCentral({
    type: 'shipment_created_from_request',
    shipment_id: sid,
    to_lab_id: r.lab_id,
    item_ids,
    meta: { qty: item_ids.length, request_id: r.id }
  });

  toast(`Đã tạo shipment #${sid} → ${r.lab_id}`);
  renderPage?.();
  refreshDashboardActivityCard?.();
  navigate('#/central-shipments');
}


async function approveRequest(reqId) {
  const r = (state.data.labRequests || []).find(x => x.id === reqId);
  if (!r) return;

  // lấy tất cả input approve trên màn hình
  const inputs = document.querySelectorAll(`input.appr-input[data-req="${reqId}"]`);
  const newLines = (r.lines || []).map(line => {
    // tìm input tương ứng
    const sel = Array.from(inputs).find(inp => {
      // kiểu mới: theo central_group_key
      if (line.central_group_key) {
        return inp.dataset.group === line.central_group_key;
      }
      // kiểu cũ: theo type_id
      if (line.type_id) {
        return inp.dataset.type === line.type_id;
      }
      return false;
    });

    const approved = sel ? parseInt(sel.value, 10) || 0 : 0;
    return {
      ...line,
      qty_approved: approved
    };
  });

  // xác định trạng thái chung
  const allApproved = newLines.every(l => (l.qty_approved || 0) >= (l.qty_requested || 0));
  r.lines = newLines;
  r.status = allApproved ? 'approved' : 'partially_approved';
  r.approved_at = now();

  // lưu vào state
  const idx = state.data.labRequests.findIndex(x => x.id === reqId);
  if (idx !== -1) {
    state.data.labRequests[idx] = r;
  }

  // lưu firebase
  try {
    await saveData(DB_LAB_REQUESTS, reqId, r);
  } catch (err) {
    console.warn('approveRequest save fail', err);
  }

  toast && toast('Đã duyệt yêu cầu');
  renderPage();
}




// ====== Central: thêm thiết bị chi tiết + QR TEXT ======
async function addCentralItemDetailed() {
  if (state.role !== 'central') {
    toast('Chỉ Central được thêm thiết bị');
    return;
  }

  const val = sel => (document.querySelector(sel)?.value || '').trim();

  // KHÔNG còn type_id
  let   serialBase   = val('#addd_serial');         // có thể trống
  const qty          = Math.max(1, parseInt(val('#addd_qty') || '1', 10));

  const asset_code   = val('#addd_assetcode');      // Số hiệu tài sản
  const asset_year   = val('#addd_year');           // Năm sử dụng
  const asset_name   = val('#addd_name');           // Tên tài sản (rất quan trọng sau này)
  const mfg          = val('#addd_mfg');
  const model        = val('#addd_model');
  const condition    = val('#addd_condition');
  const source       = val('#addd_source');
  const specs        = val('#addd_specs');
  const notes        = val('#addd_notes');

  if (!asset_name) {
    toast('Nhập Tên tài sản');
    return;
  }

  let createdCount = 0;
  let lastItem = null;

  // lặp theo số lượng cần tạo
  for (let i = 0; i < qty; i++) {

    // 1. quyết định serial cho chiếc này
    let serial = serialBase;
    if (qty > 1 && serialBase) {
      // VD user gõ "PC-10401" và qty=3 -> PC-10401-1,2,3
      serial = `${serialBase}-${i + 1}`;
    }
    if (!serial) {
      // nếu không nhập serial -> auto chung hệ EQ-...
      serial = nextSerial_NoType();
    }
    // Nếu trùng serial đã có -> xin lại auto
    if (state.data.items.some(x => x.serial === serial)) {
      serial = nextSerial_NoType();
    }

    // 2. sinh id nội bộ
    const id = nextCentralId_NoType();

    // 3. dựng object item
    const it = {
      id,
      serial,
      // giữ field type_id rỗng để code chỗ khác không crash
      type_id: '',

      state: 'available@central',

      // thông tin quản trị/ghi sổ
      asset_code: asset_code,
      asset_name: asset_name,   // đây là nhãn chính để Lab yêu cầu sau này
      asset_year: asset_year,

      // mô tả kỹ thuật
      name: asset_name,         // để cho trang /item hiển thị đẹp
      mfg,
      model,
      condition,
      source,
      specs,
      notes
    };

    // 4. tạo QR TEXT từ buildItemQrText(it)
    const payload = buildItemQrText(it);
    try {
      if (window.QRCode?.toDataURL) {
        it.qr_png = await QRCode.toDataURL(payload, { margin: 1, scale: 6 });
      } else if (window.QRCode?.toCanvas) {
        const c = document.createElement('canvas');
        await QRCode.toCanvas(c, payload, { margin: 1, scale: 6 });
        it.qr_png = c.toDataURL('image/png');
      } else {
        it.qr_png =
          'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=10&data=' +
          encodeURIComponent(payload);
      }
    } catch (e) {
      it.qr_png =
        'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=10&data=' +
        encodeURIComponent(payload);
    }

    // 5. lưu vào state + Firebase
    state.data.items.push(it);
    await saveData(DB_ITEMS, id, it);

    // 6. log activity để hiện ở dashboard
    await logCentral({
      type: 'item_added',
      item_id: it.id,
      item_serial: it.serial,
      // vẫn gửi type_id (rỗng) cho an toàn backward
      type_id: it.type_id
    });

    createdCount++;
    lastItem = it;
  }

  // 7. preview cái cuối cùng vừa nhập
  if (lastItem) {
    const payload = buildItemQrText(lastItem);
    const host = document.getElementById('qrPreviewAdd');
    if (host) {
      host.innerHTML = '';

      const img = new Image();
      img.width = 200;
      img.height = 200;
      img.src = lastItem.qr_png || '';
      img.style.border = '1px solid rgba(255,255,255,.12)';
      img.style.borderRadius = '10px';
      img.style.padding = '8px';
      img.style.background = '#0c121d';

      const meta = document.createElement('div');
      meta.innerHTML = `
        <div><b>${lastItem.serial}</b></div>
        <div class="muted-2" style="white-space:pre-line">${payload}</div>
      `;

      const a = document.createElement('a');
      a.className = 'btn';
      a.download = `QR_\${lastItem.serial}.png`;
      a.textContent = 'Tải QR PNG';
      a.href = lastItem.qr_png || '#';

      host.append(img, meta, a);
    }
  }

  toast(`Đã thêm \${createdCount} thiết bị`);
  refreshDashboardActivityCard?.();
}




/***** Utility: regenerate all item QR as TEXT *****/
async function regenAllItemQrAsText() {
  for (const it of state.data.items) {
    const payload = buildItemQrText(it);
    try {
      if (window.QRCode?.toDataURL) {
        it.qr_png = await QRCode.toDataURL(payload, { margin: 1, scale: 6 });
      } else if (window.QRCode?.toCanvas) {
        const c = document.createElement('canvas');
        await QRCode.toCanvas(c, payload, { margin: 1, scale: 6 });
        it.qr_png = c.toDataURL('image/png');
      } else {
        it.qr_png = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=10&data=' + encodeURIComponent(payload);
      }
      await saveData(DB_ITEMS, it.id, it);
    } catch (e) {
      console.warn('Regen QR fail', it.serial, e);
    }
  }
  toast('Đã chuyển tất cả QR sang TEXT.');
}

// Central: thêm/xoá thiết bị
async function addCentralItem() {
  if (state.role !== 'central') { toast('Chỉ Central được thêm thiết bị'); return; }
  const typeEl = $('#add_type'), serialEl = $('#add_serial');
  const type = typeEl?.value;
  if (!type) { toast('Chọn loại'); return; }

  let serial = (serialEl?.value || '').trim();
  if (!serial) serial = nextSerial(type);
  if (state.data.items.some(i => i.serial === serial)) { toast('Serial đã tồn tại'); return; }

  const id = nextCentralId(type);
  const it = { id, serial, type_id: type, state: 'available@central' };

  state.data.items.push(it);
  await generateItemQR(it);
  await saveData(DB_ITEMS, id, it);

  // ✅ ĐÚNG biến
  await logCentral({
    type: 'item_added',
    item_id: it.id,
    item_serial: it.serial,
    type_id: it.type_id
  });

  toast(`Đã thêm ${serial}`);
  // renderPage() có thể không tồn tại -> dùng render hoặc refresh card
  if (typeof refreshDashboardActivityCard === 'function') refreshDashboardActivityCard();
  else if (typeof render === 'function') render();
}

async function deleteCentralItem(id) {
  if (state.role !== 'central') { toast('Chỉ Central được xoá thiết bị'); return; }
  const it = state.data.items.find(i => i.id === id);
  if (!it) { toast('Không tìm thấy thiết bị'); return; }
  if (it.state !== 'available@central') { toast('Chỉ xoá thiết bị đang available@central'); return; }

  // Giữ snapshot trước khi xoá để log
  const removed = { ...it };

  await deleteData(DB_ITEMS, id);
  state.data.items = state.data.items.filter(i => i.id !== id);

  // ✅ ĐÚNG biến
  await logCentral({
    type: 'item_removed',
    item_id: removed.id,
    item_serial: removed.serial,
    type_id: removed.type_id
  });
  refreshDashboardActivityCard?.();

  toast(`Đã xoá ${removed.serial}`);
  if (typeof refreshDashboardActivityCard === 'function') refreshDashboardActivityCard();
  else if (typeof render === 'function') render();
}

/***** SEED ITEMS LẦN ĐẦU *****/
async function seedItemsIfEmpty() {
  const items = await getAll(DB_ITEMS);
  const reps = await getAll('repairs');
state.data.repairs = reps ? Object.values(reps) : [];

  if (Object.keys(items).length) return;
  const defaults = [
    ...Array.from({ length: 18 }).map((_, i) => ({ id: `C-LAP-${i + 1}`, serial: `LAP-${1000 + i}`, type_id: 'type-LAP', state: 'available@central' })),
    ...Array.from({ length: 6 }).map((_, i) => ({ id: `C-OSC-${i + 1}`, serial: `OSC-${2000 + i}`, type_id: 'type-OSC', state: 'available@central' })),
    ...Array.from({ length: 8 }).map((_, i) => ({ id: `C-PSU-${i + 1}`, serial: `PSU-${3000 + i}`, type_id: 'type-PSU', state: 'available@central' }))
  ];
  for (const it of defaults) { await saveData(DB_ITEMS, it.id, it); }
}

/***** LOAD SAU LOGIN *****/
async function afterLogin(u) {
  const reps = await getAll('repairs');
state.data.repairs = reps ? Object.values(reps) : [];
 
  // Gắn role cố định theo tài khoản đăng nhập
  state.role = u.defaultRole || 'lab';
  state.labId = u.labId || state.labId;

  // Khoá dropdown role + header info
  const rs = $('#roleSelect');
  if (rs) {
    if (state.role === 'lab') {
      rs.innerHTML = `<option value="lab">Lab Admin – ${state.labId}</option>`;
      rs.value = 'lab';
    } else {
      rs.innerHTML = `<option value="central">Central Admin</option>`;
      rs.value = 'central';
    }
    rs.disabled = true;
  }

  $('#profileBox').textContent =
    `${u.name} • ${u.email} • ${state.role === 'lab' ? 'Lab ' + state.labId : 'Central'}`;

  showApp();

  // ❌ KHÔNG seed items demo nữa
  // await seedItemsIfEmpty();

  // ✅ vẫn seed phòng lab nếu DB_LABS trống (tuỳ bạn muốn giữ hay không)
  await seedLabsIfEmpty();

    // Tải dữ liệu thực tế từ DB (sau khi bạn đã xoá sạch items demo)
  const [items, loans, oldReqs, ships, labs, labReqs] = await Promise.all([
    getAll(DB_ITEMS),
    getAll(DB_LOANS),
    getAll(DB_REQUESTS),     // bảng cũ "requests" – giữ lại để không hỏng chỗ khác
    getAll(DB_SHIPMENTS),
    getAll(DB_LABS),
    getAll(DB_LAB_REQUESTS)  // 👈 bảng mới "labRequests" mà Lab vừa save
  ]);

  state.data.items = Object.values(items || {});
  state.data.loans = Object.values(loans || {});

  // Ưu tiên dùng bảng mới nếu có
  const newOnes = Object.values(labReqs || {});
  if (newOnes.length) {
    state.data.labRequests = newOnes;
  } else {
    // fallback về bảng cũ như logic cũ của bạn
    state.data.labRequests = Object.values(oldReqs || {}).map(r =>
      (r.shipment_id && r.status !== 'fulfilled')
        ? ({ ...r, status: 'fulfilled' })
        : r
    );
  }

  state.data.shipments = Object.values(ships || {}).map(s => ({ ...s, items: itemsOf(s) }));
  state.data.labs = Object.values(labs || {});

  state.route = location.hash || '#/dashboard';
  renderNav();
  renderPage();

  __handleItemDeepLink();

}


$('#logoutBtn').addEventListener('click', () => { clearSession(); toast('Đã đăng xuất'); showAuth(); });

/***** INIT *****/
async function init() {
  bindAuth();
  $('#globalSearch')?.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); e.currentTarget.focus(); } });
  const s = await sessionUser();
if (s) { setSession(s); afterLogin(s); startRealtimeOnce(); } else showAuth();

}
init();


/***** Utility: regenerate all item QR as URL *****/
async function regenAllItemQrAsUrl() {
  for (const it of state.data.items) {
    const url = buildItemUrlBySerial(it.serial);
    try {
      if (window.QRCode?.toDataURL) {
        it.qr_png = await QRCode.toDataURL(url, { margin: 1, scale: 6 });
      } else if (window.QRCode?.toCanvas) {
        const c = document.createElement('canvas');
        await QRCode.toCanvas(c, url, { margin: 1, scale: 6 });
        it.qr_png = c.toDataURL('image/png');
      } else {
        it.qr_png = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=10&data=' + encodeURIComponent(url);
      }
      await saveData(DB_ITEMS, it.id, it);
    } catch (e) {
      console.warn('Regen QR fail', it.serial, e);
    }
  }
  toast('Đã chuyển tất cả QR sang URL.');
}


function filterRqGroups() {
  const inp = document.getElementById('rq_search');
  const sel = document.getElementById('rq_group');
  if (!inp || !sel) return;

  const keyword = inp.value.trim().toLowerCase();

  // chuẩn bị chỗ để nhớ lại danh sách gốc
  state.ui = state.ui || {};

  // lần đầu gọi -> lấy toàn bộ option gốc ra lưu lại
  if (!state.ui.rq_allOptions) {
    state.ui.rq_allOptions = Array.from(sel.options).map(o => ({
      value: o.value,
      text: o.text
    }));
  }

  const allOptions = state.ui.rq_allOptions;

  // lọc theo chữ gõ vào
  const filtered = keyword
    ? allOptions.filter(o => o.text.toLowerCase().includes(keyword))
    : allOptions;

  // render lại select
  sel.innerHTML = '';
  filtered.forEach(o => {
    const opt = document.createElement('option');
    opt.value = o.value;
    opt.textContent = o.text;
    sel.appendChild(opt);
  });

  // nếu có kết quả thì chọn dòng đầu
  if (filtered.length) {
    sel.selectedIndex = 0;
  }
}


/***** MODAL: Xem thông tin thiết bị + QR (Central) *****/
function viewCentralItem(id) {
  const it = state.data.items.find(x => x.id === id);
  if (!it) { toast('Không tìm thấy thiết bị'); return; }

  const content = `
    <h1 style="margin-top:0">${it.serial || it.id}</h1>

    <table>
      <tr>
        <th style="width:200px">Số hiệu tài sản</th>
        <td>${it.asset_code || ''}</td>
      </tr>

      <tr>
        <th>Năm sử dụng</th>
        <td>${it.asset_year || ''}</td>
      </tr>

      <tr>
        <th>Tên tài sản</th>
        <td>${it.asset_name || ''}</td>
      </tr>

      <tr>
        <th>Hãng sản xuất</th>
        <td>${it.mfg || ''}</td>
      </tr>

      <tr>
        <th>Model</th>
        <td>${it.model || ''}</td>
      </tr>

      <tr>
        <th>Tình trạng / % hao mòn</th>
        <td>${it.condition || ''}</td>
      </tr>

      <tr>
        <th>Nguồn</th>
        <td>${it.source || ''}</td>
      </tr>

      <tr>
        <th>Thông số</th>
        <td>${(it.specs || '').replaceAll('\n', '<br/>')}</td>
      </tr>

      <tr>
        <th>Ghi chú</th>
        <td>${it.notes || ''}</td>
      </tr>

      <tr>
        <th>Trạng thái kho</th>
        <td>
          ${it.state || ''}
          ${it.lab_id ? (' • Lab: ' + it.lab_id) : ''}
        </td>
      </tr>
    </table>

    <div style="margin-top:16px;display:flex;justify-content:center">
      ${
        it.qr_png
          ? `<img src="${it.qr_png}"
                  alt="QR"
                  style="
                    width:200px;
                    height:200px;
                    border:1px solid rgba(255,255,255,.1);
                    border-radius:10px;
                    padding:8px;
                    background:#0c121d
                  "/>`
          : '<span class="muted-2">(Chưa có QR)</span>'
      }
    </div>
  `;

  const host = document.getElementById('itemModalContent');
  if (host) host.innerHTML = content;
  const modal = document.getElementById('itemModal');
  if (modal) modal.classList.remove('hidden');
}

function closeItemModal() { document.getElementById('itemModal')?.classList.add('hidden'); }

// ===== Trang liệt kê phòng Lab (Central) =====
PAGES['#/labs'] = () => {
  if (state.role !== 'central') {
    return `<div class="card"><h1>Phòng Lab</h1><p class="muted">Chỉ Central xem được.</p></div>`;
  }
  const rows = (state.data.labs || []).map(L => `
    <tr>
      <td>${L.id}</td>
      <td>${L.name || '-'}</td>
      <td>${labAvailableById(L.id)}</td>
      <td><button class="btn" onclick="navigate('#/lab-view?lab=${encodeURIComponent(L.id)}')">Xem kho</button></td>
    </tr>
  `).join('') || `<tr><td colspan="4" class="muted-2">(Chưa có phòng Lab)</td></tr>`;

  return `<div class="card"><h1>Danh sách Phòng Lab</h1>
    <table>
      <thead><tr><th>Mã</th><th>Tên</th><th>Items available</th><th></th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
};


// ===== Trang xem thiết bị public qua QR =====
PAGES['#/device'] = () => {
  // lấy query từ URL
  const q = state.route.split('?')[1] || '';
  const params = new URLSearchParams(q);
  const serial = params.get('serial');
  const itemId = params.get('id');

  const allItems = state.data.items || [];
  let item = null;

  if (itemId) {
    item = allItems.find(it => it.id === itemId);
  } else if (serial) {
    item = allItems.find(it => it.serial === serial);
  }

  if (!item) {
    return `
      <div class="cards">
        <div class="card">
          <h1>Thiết bị</h1>
          <p class="muted-2">Không tìm thấy thiết bị (serial/id không đúng hoặc chưa đồng bộ).</p>
        </div>
      </div>
    `;
  }

  const isLoggedIn = !!state.authUser;
  const isLabUser = state.role && state.role.toLowerCase().includes('lab');

  return `
    <div class="cards">
      <div class="card">
        <h1>${item.asset_name || item.name || item.description || item.serial || 'Thiết bị'}</h1>
        <p class="muted-2">Serial: <b>${item.serial || '-'}</b></p>
        <p class="muted-2">Mã: <b>${item.id || '-'}</b></p>
        <p class="muted-2">Hãng: <b>${item.manufacturer || item.brand || '-'}</b></p>
        <p class="muted-2">Model: <b>${item.model || '-'}</b></p>
        <p class="muted-2">Thuộc lab: <b>${item.current_lab || item.lab_id || '-'}</b></p>
        <p class="muted-2">Trạng thái: ${statusPill(item.status)}</p>

        ${
          isLoggedIn && isLabUser
            ? `<div style="margin-top:16px;">
                 <button class="btn primary"
                   onclick="openQuickRepairFromDevice('${item.id || ''}', '${item.serial || ''}', '${(item.asset_name || item.name || item.description || '').replace(/'/g, "\\'")}')">
                   Báo hỏng
                 </button>
               </div>`
            : `<p class="muted-2" style="margin-top:16px;">Chế độ xem công khai (chỉ đọc).</p>`
        }
      </div>
    </div>
  `;
};



// ===== Trang xem kho của 1 Lab (Central) =====
PAGES['#/lab-view'] = () => {
  if (state.role !== 'central') {
    return `<div class="card"><h1>Kho Lab</h1><p class="muted">Chỉ Central xem được.</p></div>`;
  }
  const q = getQuery(); const labId = q.lab || '';
  const info = (state.data.labs || []).find(x => x.id === labId);
  const rows = state.data.items
    .filter(i => i.lab_id === labId && i.state === 'available@lab')
    .map(i => `<tr>
        <td>${i.serial}</td><td>${typeName(i.type_id)}</td><td>${i.id}</td>
        <td><button class="btn" onclick="viewCentralItem('${i.id}')">Xem</button></td>
      </tr>`).join('')
    || `<tr><td colspan="4" class="muted-2">(Chưa có hàng)</td></tr>`;

  return `<div class="card">
    <h1>Kho ${info?.name || labId || '(Không xác định)'}</h1>
    <table><thead><tr><th>Serial</th><th>Loại</th><th>ID</th><th>Thao tác</th></tr></thead><tbody>${rows}</tbody></table>
  </div>`;
};

// ====== Trang Import (Central) ======
PAGES['#/central-import'] = () => `
  <div class="cards">
    <div class="card sm-4">
      <h1>Import thiết bị (Excel)</h1>

      <p class="muted">
        File .xlsx/.xls/.csv với các cột:
        <b>Serial</b> (có thể để trống để hệ thống tự sinh),
        <b>Số hiệu tài sản</b>,
        <b>Năm sử dụng</b>,
        <b>Tên tài sản</b>,
        <b>Hãng</b>,
        <b>Model</b>,
        <b>Tình trạng</b>,
        <b>Nguồn</b>,
        <b>Ngày mua</b>,
        <b>Hết BH</b>,
        <b>Thông số</b>,
        <b>Ghi chú</b>,
        <b>Số lượng</b> (SL).
      </p>

      <div class="grid cols-1">
        <div>
          <label>Chọn file</label>
          <input id="imp_file" type="file" accept=".xlsx,.xls,.csv"
                 onchange="handleImportFile(this.files && this.files[0])" />
        </div>

        <div class="toolbar" style="margin-top:8px">
          <button class="btn" onclick="downloadImportTemplate()">Tải template (Excel)</button>
          <button class="btn primary" onclick="startCentralImport()">Bắt đầu nhập</button>
        </div>
      </div>
    </div>

    <div class="card sm-8">
      <h2>Xem trước</h2>
      <div id="imp_preview" class="muted-2">(Chưa có dữ liệu)</div>
      <div id="imp_summary" class="muted" style="margin-top:8px"></div>
    </div>
  </div>
`;



function openDeviceDetail(itemId, serial) {
  const all = state.data.items || [];
  let it = null;

  // tìm theo id trước
  if (itemId) it = all.find(x => x.id === itemId);
  // nếu không có thì tìm theo serial
  if (!it && serial) it = all.find(x => x.serial === serial);

  const modal = document.getElementById('deviceModal');
  const title = document.getElementById('deviceModalTitle');
  const content = document.getElementById('deviceModalContent');

  if (!it) {
    if (content) {
      content.innerHTML = `<p class="muted-2">Không tìm thấy thiết bị.</p>`;
    }
    if (modal) modal.classList.remove('hidden');
    return;
  }

  // link để quét / share
  // đổi '#/item' -> '#/device' nếu bạn muốn xem public
  const qrUrl = `${location.origin}${location.pathname}#/item?id=${it.id}`;
  const niceName =
    it.asset_name ||
    it.name ||
    it.description ||
    it.serial ||
    'Thiết bị';

  if (title) title.textContent = niceName;

  if (content) {
    content.innerHTML = `
  <div class="grid cols-2" style="gap:16px;align-items:flex-start">
    <div>
      <p class="muted-2">Serial: <b>${it.serial || '-'}</b></p>
      <p class="muted-2">Mã: <b>${it.id || '-'}</b></p>
      <p class="muted-2">Loại: <b>${typeName(it.type_id)}</b></p>
      <p class="muted-2">Thuộc lab: <b>${it.lab_id || '-'}</b></p>
      <p class="muted-2">Trạng thái: <b>${it.state || it.status || '-'}</b></p>
      <p class="muted-2">Hãng: <b>${it.manufacturer || it.brand || '-'}</b></p>
      <p class="muted-2">Model: <b>${it.model || '-'}</b></p>
      <p class="muted-2">Ghi chú: <b>${it.notes || it.note || '-'}</b></p>
    </div>
  </div>
        <div style="text-align:center">
          <h3 style="margin-bottom:6px;">Mã QR</h3>
          <div id="devqr-box"
            style="
              width:150px;
              height:150px;
              background:rgba(0,0,0,.15);
              border-radius:12px;
              display:flex;
              align-items:center;
              justify-content:center;
              margin:0 auto;
              overflow:hidden;
              cursor:pointer;
            "
            title="Bấm để sao chép link"
          ></div>
          <p class="muted-2" style="margin-top:6px;font-size:12px">
            Quét để mở trang thiết bị
          </p>
          <button class="btn secondary" style="margin-top:8px"
            onclick="downloadQR('${it.id}')">
            Tải QR
          </button>
        </div>
      </div>
    `;
  }

  if (modal) modal.classList.remove('hidden');

  // vẽ QR sau khi đã render
  setTimeout(() => {
    const box = document.getElementById('devqr-box');
    if (!box) return;

    // nếu có thư viện -> vẽ bằng canvas
    if (window.QRCode && typeof QRCode.toCanvas === 'function') {
      box.innerHTML = '';
      QRCode.toCanvas(qrUrl, { width: 150 }, (err, canvas) => {
        if (!err) {
          box.appendChild(canvas);
        } else {
          box.innerHTML = '<small class="muted-2">QR lỗi</small>';
        }
      });
    } else {
      // fallback ảnh online
      const img = document.createElement('img');
      img.src = 'https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=' + encodeURIComponent(qrUrl);
      img.width = 150;
      img.height = 150;
      img.alt = 'QR';
      box.innerHTML = '';
      box.appendChild(img);
    }

    // bấm vào QR -> copy link
    box.onclick = () => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(qrUrl).then(() => {
          if (typeof toast === 'function') toast('Đã sao chép link thiết bị');
        });
      } else {
        // fallback
        if (typeof toast === 'function') toast('Link: ' + qrUrl);
      }
    };
  }, 80);
}

function downloadQR(id) {
  const it = state.data.items.find(x => x.id === id);
  if (!it?.qr_png) return toast('Chưa có mã QR');

  // Tạo link ẩn để tải về trực tiếp
  const a = document.createElement('a');
  a.href = it.qr_png;
  a.download = `${it.serial || it.id}.png`;
  a.target = '_blank';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}



function downloadQR(itemId) {
  // tạo link giống bên trên
  const url = `${location.origin}${location.pathname}#/item?id=${itemId}`;
  // dùng API QR public để xuất ảnh 300x300
  const downloadLink = 'https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=' + encodeURIComponent(url);

  const a = document.createElement('a');
  a.href = downloadLink;
  a.download = `QR_${itemId}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  if (typeof toast === 'function') {
    toast('Đang tải QR...');
  }
}



function closeDeviceDetail() {
  const modal = document.getElementById('deviceModal');
  if (modal) modal.classList.add('hidden');
}


let _impRows = [];  // dữ liệu đã chuẩn hoá & validate

function downloadImportTemplate() {
  if (!window.XLSX) { toast('Thiếu thư viện Excel'); return; }

  const headers = [
    'Serial',
    'Số hiệu tài sản',
    'Năm sử dụng',
    'Tên tài sản',
    'Hãng',
    'Model',
    'Tình trạng',
    'Nguồn',
    'Ngày mua',
    'Hết BH',
    'Thông số',
    'Ghi chú',
    'SL'
  ];

  const sample = [
    [
      'EQ-1001',          // Serial (có thể bỏ trống)
      '10401',            // Số hiệu tài sản
      '2019',             // Năm sử dụng
      'Máy tính bộ LCD 22" Asus', // Tên tài sản
      'Dell',             // Hãng
      '5520',             // Model
      'Mới / hao mòn 10%',// Tình trạng
      'DA',               // Nguồn
      '2024-09-01',       // Ngày mua
      '2027-09-01',       // Hết BH
      'Core i7 / 16GB / 512GB SSD', // Thông số
      'Giao cho bộ môn A',          // Ghi chú
      1                   // SL
    ]
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([headers, ...sample]);
  XLSX.utils.book_append_sheet(wb, ws, 'Import');
  XLSX.writeFile(wb, 'equipflow_import_template.xlsx');
}


// map header -> key chuẩn
function mapHeader(h) {
  const raw = String(h || '').trim();
  const s = raw.toLowerCase();

  // serial / mã duy nhất
  if ([
    'serial', 's/n', 'sn', 'mã', 'ma', 'mã thiết bị', 'ma thiet bi'
  ].includes(s)) return 'serial';

  // số hiệu tài sản (ghi sổ)
if ([
  'số hiệu tài sản','so hieu tai san',
  'mã ts','ma ts',
  'mã số tài sản','ma so tai san',
  'mã số hiệu','ma so hieu',
  'mã / số hiệu','ma / so hieu','mã/số hiệu','ma/so hieu',
  'số hiệu','so hieu',
  'mã tài sản','ma tai san',
  'asset code','asset_code','asset number','asset_number','asset id','asset_id'
].includes(s)) return 'asset_code';



  // năm sử dụng
  if ([
    'năm sử dụng', 'nam su dung',
    'năm', 'nam',
    'year'
  ].includes(s)) return 'asset_year';

  // tên tài sản / mô tả
  if ([
    'tên', 'ten',
    'tên tài sản', 'ten tai san',
    'tên/mô tả', 'ten/mo ta',
    'name',
    'mô tả', 'mo ta',
    'description', 'mota'
  ].includes(s)) return 'name';

  // hãng
  if ([
    'hãng', 'hang',
    'mfg', 'manufacturer'
  ].includes(s)) return 'mfg';

  // model
  if (['model', 'mdl'].includes(s)) return 'model';

  // tình trạng (nhiều kiểu header khác nhau)
  // ví dụ: "Tình trạng / % hao mòn", "Tình trạng/ % hao mòn", "Tình trạng % hao mòn"
  // => mình bắt bằng .includes cho chắc
  if (
    s.includes('tình trạng') ||
    s.includes('tinh trang') ||
    s.includes('hao mòn') ||
    s.includes('hao mon')
  ) {
    return 'condition';
  }

  // nguồn
  if ([
    'nguồn', 'nguon',
    'source', 'funding'
  ].includes(s)) return 'source';

  // ngày mua
  if ([
    'ngày mua', 'ngay mua',
    'purchase', 'purchase_date', 'purchased'
  ].includes(s)) return 'purchase_date';

  // hết bh
  if ([
    'hết bh', 'het bh',
    'warranty', 'warranty_end', 'warranty end'
  ].includes(s)) return 'warranty_end';

  // thông số
  if (
    s.includes('thông số') ||
    s.includes('thong so') ||
    s.includes('quy cách') ||
    s.includes('quy cach') ||
    s.includes('đặc điểm') ||
    s.includes('dac diem') ||
    ['spec', 'specs'].includes(s)
  ) {
    return 'specs';
  }

  // ghi chú
  if ([
    'ghi chú', 'ghi chu',
    'notes', 'note'
  ].includes(s)) return 'notes';

  // số lượng
  if ([
    'số lượng', 'so luong',
    'qty', 'sl'
  ].includes(s)) return 'qty';

  return null;
}

function renderLabWrongItems() {
  const all = state.data.items || [];

  // lấy những thiết bị bị báo sai tại lab
  const list = all.filter(it =>
    it.state === 'wrong@lab' &&
    it.lab_id === state.labId
  );

  if (!list.length) {
    return `
      <div class="page">
        <h1>Sai khác của Lab</h1>
        <p class="muted-2">(Không có thiết bị sai khác nào)</p>
      </div>
    `;
  }

  const rows = list.map((it, i) => `
    <tr>
      <td>${i + 1}</td>
      <td>${it.serial || '-'}</td>
      <td><b>${it.asset_name || '-'}</b></td>
      <td>${new Date(it.wrong_flagged_at).toLocaleString('vi-VN')}</td>
      <td><span class="pill warn">Sai khác</span></td>
    </tr>
  `).join('');

  return `
    <div class="page">
      <h1>Sai khác của Lab</h1>

      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Serial</th>
            <th>Thiết bị</th>
            <th>Thời gian</th>
            <th>Trạng thái</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}


function openDeviceDetail(itemId, serial) {
  const all = state.data.items || [];
  let it = null;

  if (itemId) it = all.find(x => x.id === itemId);
  if (!it && serial) it = all.find(x => x.serial === serial);

  const modal = document.getElementById('deviceModal');
  const title = document.getElementById('deviceModalTitle');
  const content = document.getElementById('deviceModalContent');

  if (!it) {
    if (content) content.innerHTML = `<p class="muted-2">Không tìm thấy thiết bị.</p>`;
    if (modal) modal.classList.remove('hidden');
    return;
  }

  const qrUrl = `${location.origin}${location.pathname}#/item?id=${it.id}`;
  const niceName =
    it.asset_name || it.name || it.description || it.serial || 'Thiết bị';

  if (title) title.textContent = niceName;

  if (content) {
    content.innerHTML = `
  <div class="grid cols-2" style="gap:16px;align-items:flex-start">
    <div>
      <p class="muted-2">Serial: <b>${it.serial || '-'}</b></p>
      <p class="muted-2">Mã: <b>${it.id || '-'}</b></p>
      <p class="muted-2">Loại: <b>${typeName(it.type_id)}</b></p>
      <p class="muted-2">Thuộc lab: <b>${it.lab_id || '-'}</b></p>
      <p class="muted-2">Trạng thái: <b>${it.state || it.status || '-'}</b></p>
      <p class="muted-2">Hãng: <b>${it.manufacturer || it.brand || '-'}</b></p>
      <p class="muted-2">Model: <b>${it.model || '-'}</b></p>
      <p class="muted-2">Ghi chú: <b>${it.notes || it.note || '-'}</b></p>
    </div>

    <div style="text-align:center">
      <h3 style="margin-bottom:6px">Mã QR</h3>
      <div class="qr-box">
        <img src="${it.qr_png}" alt="QR thiết bị">
      </div>
      <p class="muted-2" style="margin-top:6px;font-size:12px">
        Quét để mở trang chi tiết
      </p>
      <button class="btn ghost" style="margin-top:8px" onclick="downloadQR('${it.id}')">Tải QR</button>
    </div>
  </div>
`;

  }

  if (modal) modal.classList.remove('hidden');

  // vẽ QR
  setTimeout(() => {
    const box = document.getElementById('devqr-box');
    if (!box) return;

    // ưu tiên dùng thư viện
    if (window.QRCode && typeof QRCode.toCanvas === 'function') {
      box.innerHTML = '';
      QRCode.toCanvas(qrUrl, { width: 150 }, (err, canvas) => {
        if (!err) box.appendChild(canvas);
        else box.innerHTML = '<small class="muted-2">QR lỗi</small>';
      });
    } else {
      // fallback ảnh
      const img = document.createElement('img');
      img.src = 'https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=' + encodeURIComponent(qrUrl);
      img.width = 150;
      img.height = 150;
      box.innerHTML = '';
      box.appendChild(img);
    }

    // click để copy link
    box.onclick = () => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(qrUrl);
        if (typeof toast === 'function') toast('Đã sao chép link thiết bị');
      } else {
        if (typeof toast === 'function') toast(qrUrl);
      }
    };
  }, 60);
}



function closeDeviceDetail() {
  const modal = document.getElementById('deviceModal');
  if (modal) modal.classList.add('hidden');
}



function openQuickRepairFromDevice(itemId, serial, itemName) {
  state.ui = state.ui || {};
  state.ui.preFillRepair = {
    item_id: itemId || '',
    serial: serial || '',
    item_name: itemName || ''
  };
  navigateTo('#/lab-repairs');   // hoặc đúng route lab báo hỏng của bạn
}


// sau khi render xong
setTimeout(() => {
  if (state.ui && state.ui.preFillRepair) {
    const pre = state.ui.preFillRepair;
    const inpSerial = document.getElementById('rp_serial');
    const inpName = document.getElementById('rp_item_name');

    if (inpSerial && pre.serial) inpSerial.value = pre.serial;
    if (inpName && pre.item_name) inpName.value = pre.item_name;

    // nếu bạn có input hidden cho item_id thì set luôn
    const inpItemId = document.getElementById('rp_item_id');
    if (inpItemId && pre.item_id) inpItemId.value = pre.item_id;

    // dùng xong thì xoá để lần sau không dính
    state.ui.preFillRepair = null;
  }
}, 0);




// tìm id loại từ tên hiển thị hoặc id
function mapTypeToId(val) {
  const raw = String(val || '').trim();
  if (!raw) return '';
  // nếu đã là id dạng type-... thì giữ nguyên
  if (/^type-\w+/i.test(raw)) return raw;
  // so theo tên (case-insensitive)
  const t = (state.data.itemTypes || []).find(x => (x.name || '').toLowerCase() === raw.toLowerCase());
  return t ? t.id : '';
}


function normalizeRow(rawRow) {
  // B1: chuẩn hoá key từ header -> key chuẩn bằng mapHeader
  const M = {};
  for (const [k, v] of Object.entries(rawRow || {})) {
    const key = mapHeader(k) || String(k || '').trim().toLowerCase();
    if (!key) continue;
    M[key] = v;
  }

  // B2: lấy giá trị có ưu tiên, kèm fallback
  const qty = parseInt(M.qty || M['số lượng'] || M.sl || '1', 10) || 1;

  const out = {
    serial:       String(M.serial || '').trim(),
    asset_code:   String(M.asset_code || '').trim(),
    asset_year:   String(M.asset_year || M.year || '').trim(),
    name:         String(M.name || '').trim(),
    mfg:          String(M.mfg || '').trim(),
    model:        String(M.model || '').trim(),
    condition:    String(M.condition || '').trim(),
    source:       String(M.source || '').trim(),
    purchase_date:String(M.purchase_date || '').trim(),
    warranty_end: String(M.warranty_end || '').trim(),
    specs:        String(M.specs || '').trim(),
    notes:        String(M.notes || '').trim(),
    qty
  };

  // Fallback nhẹ: nếu asset_code trống, lấy tạm từ serial (tuỳ nhu cầu)
  if (!out.asset_code && out.serial) out.asset_code = out.serial;

  // Validate đơn giản để hiển thị preview
  out._errors = [];
  if (!out.name) out._errors.push('Thiếu tên tài sản');
  if (!out.asset_code) out._errors.push('Thiếu số hiệu tài sản');
  out._status = out._errors.length ? 'ERR' : 'OK';

  return out;
}




function validateImportRows(rows) {
  const existing = new Set(
    (state.data.items || [])
      .map(i => String(i.serial || '').trim())
      .filter(Boolean)
  );

  for (const r of rows) {
    r._errors = [];

    // bắt buộc tên tài sản để hiển thị trong kho
    if (!r.name) {
      r._errors.push('Thiếu Tên tài sản');
    }

    // số lượng phải >= 1
    if (!r.qty || r.qty < 1) {
      r._errors.push('Số lượng không hợp lệ');
    }

    // nếu chỉ nhập 1 chiếc và có serial sẵn thì check trùng
    if (r.qty === 1 && r.serial && existing.has(r.serial)) {
      r._errors.push('Serial đã tồn tại');
    }

    r._status = r._errors.length ? 'ERROR' : 'OK';
  }
}



function renderImportPreview(rows) {
  const host = document.getElementById('imp_preview');
  const sum  = document.getElementById('imp_summary');
  if (!host) return;

  if (!rows.length) {
    host.innerHTML = '<p class="muted-2">(Không có dữ liệu)</p>';
    if (sum) sum.textContent = '';
    return;
  }

  const head = `
    <thead>
      <tr>
        <th>#</th>
        <th>Serial</th>
        <th>Số hiệu tài sản</th>
        <th>Tên tài sản</th>
        <th>Hãng</th>
        <th>Model</th>
        <th>Tình trạng</th>
        <th>SL</th>
        <th>Trạng thái</th>
      </tr>
    </thead>`;

  const body = rows.map((r, i) => `
    <tr>
      <td>${i + 1}</td>

      <td>${r.serial
        ? r.serial
        : '<i class="muted-2">(auto)</i>'}
      </td>

      <td>${r.asset_code || ''}</td>

      <td>${r.name || ''}</td>

      <td>${r.mfg || ''}</td>

      <td>${r.model || ''}</td>

      <td>${r.condition || ''}</td>

      <td style="text-align:center">${r.qty}</td>

      <td>${
        r._status === 'OK'
          ? '<span class="pill ok">OK</span>'
          : '<span class="pill bad">Lỗi: ' + r._errors.join('; ') + '</span>'
      }</td>
    </tr>`).join('');

  host.innerHTML = `<table>${head}<tbody>${body}</tbody></table>`;

  const ok = rows.filter(r => r._status === 'OK').length;
  if (sum) {
    sum.textContent =
      `Tổng dòng: ${rows.length} • Hợp lệ: ${ok} • Lỗi: ${rows.length - ok}`;
  }
}

async function downloadQR(id) {
  const it = state.data.items.find(x => x.id === id);
  if (!it?.qr_png) return toast('Chưa có mã QR');

  try {
    // Tải dữ liệu ảnh QR về dạng blob
    const res = await fetch(it.qr_png);
    const blob = await res.blob();

    // Tạo link ẩn để tải về
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${it.serial || it.id}.png`;
    document.body.appendChild(a);
    a.click();

    // Dọn rác
    setTimeout(() => {
      URL.revokeObjectURL(url);
      document.body.removeChild(a);
    }, 500);

    toast('Đang tải QR về máy...');
  } catch (err) {
    console.error('Tải QR thất bại:', err);
    toast('Không thể tải mã QR');
  }
}



async function handleImportFile(file) {
  if (!file) return;
  try {
    if (!window.XLSX) { toast('Thiếu thư viện Excel'); return; }
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    let raw = XLSX.utils.sheet_to_json(ws, { defval: '' }); // [{Header:Value,...}]
    raw = raw.filter(r => Object.values(r).some(v => String(v).trim() !== ''));
    const rows = raw.map(normalizeRow);
    validateImportRows(rows);
    _impRows = rows;
    renderImportPreview(rows);
  } catch (e) {
    console.error(e);
    toast('Không đọc được file. Vui lòng kiểm tra định dạng.');
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  try {
    bindAuth?.();
    const u = await sessionUser?.();
    if (u) {
      setSession(u);
      showApp?.();
      renderNav?.();
      renderPage?.();
      startRealtimeOnce(); // gắn tất cả listeners 1 lần
    } else {
      showAuth?.();
    }
  } catch (e) {
    console.warn('init error', e);
  }
});



function inferTypeFromSerial(serialLike) {
  const s = String(serialLike || '').trim();
  // Lấy cụm chữ cái đầu (trước dấu -) làm prefix. VD "EQ-1001" -> "EQ"
  const m = s.match(/^([A-Za-z]+)[-_]?/);
  const prefix = m ? m[1].toUpperCase() : 'GEN'; // fallback GEN nếu không đoán được
  return 'type-' + prefix; // ra kiểu "type-EQ", "type-GEN"
}

async function startCentralImport() {
  if (state.role !== 'central') {
    toast('Chỉ Central được import');
    return;
  }

  const okRows = _impRows.filter(r => r._status === 'OK');
  if (!okRows.length) {
    toast('Không có dòng hợp lệ để nhập');
    return;
  }

  let ok = 0, fail = 0;

  for (const r of okRows) {
    for (let idx = 1; idx <= r.qty; idx++) {
      try {
        // 1. xác định serial cuối cùng
        let serialFinal = '';
        if (r.serial) {
          // nếu SL>1 thì tạo serial-1, serial-2,...
          serialFinal = (r.qty > 1)
            ? `${r.serial}-${idx}`
            : r.serial;
        }

        // đoán prefix nội bộ từ serial (hoặc fallback GEN)
        let tmpTypeId = inferTypeFromSerial(serialFinal || r.name || r.asset_code);

        // nếu serial đang trống -> tự sinh bằng prefix đó
        if (!serialFinal) {
          serialFinal = nextSerial(tmpTypeId); // ví dụ "EQ-1002" hoặc "GEN-1"
        }

        // nếu serialFinal đụng cái đã tồn tại thì sinh cái mới
        if (state.data.items.some(i => i.serial === serialFinal)) {
          serialFinal = nextSerial(tmpTypeId);
        }

        // 2. sinh ID nội bộ cho item (C-EQ-1 ...)
        const newId = nextCentralId(tmpTypeId);

        // 3. đóng gói object thiết bị
        const it = {
          id: newId,
          serial: serialFinal,
          type_id: tmpTypeId,          // chỉ dùng nội bộ để sinh ID/serial
          state: 'available@central',

          asset_code: r.asset_code || '',
          asset_year: r.asset_year || '',
          asset_name: r.name || '',    // dùng để nhóm theo "Số hiệu tài sản" + tên

          name: r.name || '',
          mfg: r.mfg || '',
          model: r.model || '',
          condition: r.condition || '',
          source: r.source || '',
          specs: r.specs || '',
          purchase_date: r.purchase_date || '',
          warranty_end: r.warranty_end || '',
          notes: r.notes || ''
        };

        // 4. tạo QR TEXT
        const payload = buildItemQrText(it);
        it.qr_png =
          'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=10&data=' +
          encodeURIComponent(payload);

        // 5. lưu state + Firebase
        state.data.items.push(it);
        await saveData(DB_ITEMS, newId, it);

        // 6. ghi activity để dashboard thấy ngay
        await logCentral({
          type: 'item_added',
          item_id: it.id,
          item_serial: it.serial,
          type_id: it.type_id
        });

        ok++;
      } catch (e) {
        console.warn('import err', e);
        fail++;
      }
    }
  }

  toast(`Import xong: OK ${ok}${fail ? `, lỗi ${fail}` : ''}`);
  refreshDashboardActivityCard?.();
  navigate('#/central-stock');
}
