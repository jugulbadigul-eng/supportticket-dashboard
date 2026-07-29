/* ===========================
   SESSION & AUTH
=========================== */
function checkSession() {
  const user = localStorage.getItem('currentUser');
  if (!user) {
    window.location.href = 'login.html';
    return false;
  }
  return true;
}

function logout() {
  localStorage.removeItem('currentUser');
  window.location.href = 'login.html';
}

/* ===========================
   APP STATE
=========================== */
const STORAGE_KEY = 'hilman_complaints_v2'; // localStorage fallback cache
const DB_TABLE = 'supportticket';         // Supabase table

let complaints = [];
let filteredComplaints = [];
let currentPage = 'dashboard';
let selectMode = false;
let selectedIds = new Set();
let deleteTargetId = null;
let attachmentFiles = [];   // New Case page
let dAttachmentFiles = [];   // Edit modal
let followUpHistory = [];    // New Case page follow-ups
let dFollowUpHistory = [];   // Edit modal follow-ups

/* ── DB helpers ── */

/** Map app complaint object → supportticket DB row */
function toDbRow(c) {
  const metaObj = {
    _meta: true,
    receivedChannel: c.receivedChannel || 'email',
    followUpHistory: Array.isArray(c.followUpHistory) ? c.followUpHistory : []
  };
  const filesOnly = Array.isArray(c.attachments) ? c.attachments.filter(a => !a || typeof a !== 'object' || !a._meta) : [];
  const attachmentsPayload = [metaObj, ...filesOnly];

  return {
    username: 'TICKET_' + c.id,
    ticket_id: c.id,
    status: c.status || 'OPEN',
    customer: c.customer || null,
    unit: c.unit || null,
    description: c.description || null,
    date_received: c.dateReceived ? c.dateReceived : null,
    date_email: c.dateEmail ? c.dateEmail : null,
    dermalog: c.dermalog || null,
    date_refusal: c.dateRefusal ? c.dateRefusal : null,
    date_resolved: c.dateResolved ? c.dateResolved : null,
    attachments: attachmentsPayload,
    created_at: c.createdAt || new Date().toISOString(),
  };
}

/** Map supportticket DB row → app complaint object */
function fromDbRow(r) {
  const rawAtt = Array.isArray(r.attachments) ? r.attachments : [];
  const metaObj = rawAtt.find(a => a && typeof a === 'object' && a._meta) || {};
  const filesOnly = rawAtt.filter(a => !a || typeof a !== 'object' || !a._meta);

  return {
    id: r.ticket_id || String(r.id),
    status: r.status || 'OPEN',
    customer: r.customer || '',
    unit: r.unit || '',
    description: r.description || '',
    dateReceived: r.date_received || '',
    dateEmail: r.date_email || '',
    dermalog: r.dermalog || '',
    dateRefusal: r.date_refusal || '',
    dateResolved: r.date_resolved || '',
    receivedChannel: metaObj.receivedChannel || 'email',
    followUpHistory: Array.isArray(metaObj.followUpHistory) ? metaObj.followUpHistory : [],
    attachments: filesOnly,
    createdAt: r.created_at || '',
  };
}

/** Load only ticket rows from supportticket (excludes user-account rows) */
async function loadComplaints() {
  const { data, error } = await _supabase
    .from(DB_TABLE)
    .select('*')
    .not('ticket_id', 'is', null)   // skip user-account rows (no ticket_id)
    .order('created_at', { ascending: false });

  let dbComplaints = [];
  if (error) {
    console.error('Supabase load error:', error.message);
  } else {
    dbComplaints = (data || []).map(fromDbRow);
  }

  // Check localStorage for any local complaints created prior to sync or offline
  let localComplaints = [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    localComplaints = raw ? JSON.parse(raw) : [];
  } catch (e) {
    localComplaints = [];
  }

  // Sync any local-only tickets up to Supabase if Supabase is connected
  if (!error && localComplaints.length > 0) {
    const dbIdSet = new Set(dbComplaints.map(c => c.id));
    const missingInDb = localComplaints.filter(c => c && c.id && !dbIdSet.has(c.id));
    if (missingInDb.length > 0) {
      for (const c of missingInDb) {
        await upsertComplaint(c);
        dbComplaints.unshift(c);
      }
    }
  }

  const finalResult = (!error && dbComplaints.length > 0) ? dbComplaints : localComplaints;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(finalResult));
  return finalResult;
}

/** Upsert a single ticket into supportticket */
async function upsertComplaint(c) {
  const { error } = await _supabase
    .from(DB_TABLE)
    .upsert(toDbRow(c), { onConflict: 'ticket_id' });
  if (error) console.error('Supabase upsert error:', error.message);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(complaints));
}

/** Delete a ticket from supportticket by ticket_id */
async function deleteComplaint(id) {
  const { error } = await _supabase.from(DB_TABLE).delete().eq('ticket_id', id);
  if (error) console.error('Supabase delete error:', error.message);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(complaints));
}

/** Delete multiple tickets from supportticket */
async function deleteComplaints(ids) {
  const { error } = await _supabase.from(DB_TABLE).delete().in('ticket_id', [...ids]);
  if (error) console.error('Supabase bulk delete error:', error.message);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(complaints));
}

/** Sync all complaints to Supabase (also mirrors to localStorage) */
function saveComplaints() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(complaints));
  complaints.forEach(c => {
    _supabase.from(DB_TABLE).upsert(toDbRow(c), { onConflict: 'ticket_id' })
      .then(({ error }) => { if (error) console.error('sync err:', error.message); });
  });
}


/* ===========================
   ROUTING
=========================== */
function showPage(page) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  currentPage = page;
  document.getElementById('page-' + page).classList.add('active');

  const navId = page === 'new-complaint' ? 'nav-new' : 'nav-' + page;
  const navEl = document.getElementById(navId);
  if (navEl) navEl.classList.add('active');

  if (page === 'dashboard') renderDashboard();
  if (page === 'complaints') { filteredComplaints = [...complaints]; renderComplaints(); }
  if (page === 'done') renderDone();
  if (page === 'new-complaint') resetForm();

  return false;
}

/* ===========================
   SIDEBAR
=========================== */
document.getElementById('sidebarToggle').addEventListener('click', () => {
  document.querySelector('.sidebar').classList.toggle('collapsed');
});

/* ===========================
   DASHBOARD
=========================== */
function renderDashboard() {
  const total = complaints.length;
  const open = complaints.filter(c => c.status === 'OPEN').length;
  const done = complaints.filter(c => c.status === 'DONE').length;
  const pend = complaints.filter(c => c.status === 'PEND/KIV').length;

  document.getElementById('statTotal').textContent = total;
  document.getElementById('statOpen').textContent = open;

  document.getElementById('statDone').textContent = done;
  document.getElementById('statPend').textContent = pend;

  // Recent list (latest 5)
  const sorted = [...complaints].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const recent = sorted.slice(0, 5);
  const recentEl = document.getElementById('recentList');
  if (recent.length === 0) {
    recentEl.innerHTML = '<p class="empty-state">No cases yet.</p>';
  } else {
    recentEl.innerHTML = recent.map(c => `
      <div class="recent-item" onclick="editComplaint('${c.id}')">
        <div class="ticket-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 5H19a2 2 0 012 2v12a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h4"/><rect x="9" y="3" width="6" height="4" rx="1"/></svg></div>
        <div class="ticket-info">
          <div class="ticket-id">${esc(c.id)}</div>
          <div class="ticket-customer">${esc(c.customer || '—')}</div>
        </div>
        <div class="ticket-meta">
          <span class="status-badge status-${statusKey(c.status)}">${esc(c.status)}</span>
          <span class="ticket-date">${formatDate(c.dateReceived)} <span class="channel-badge channel-${c.receivedChannel || 'email'}">${(c.receivedChannel || 'email') === 'whatsapp' ? 'WhatsApp' : 'Email'}</span></span>
        </div>
      </div>
    `).join('');
  }

  // Latest detail
  const latest = sorted[0];
  const latestEl = document.getElementById('latestDetail');
  if (!latest) {
    latestEl.innerHTML = '<p class="latest-empty">No data yet.</p>';
  } else {
    latestEl.innerHTML = `
      <div class="latest-field"><div class="latest-field-label">Ticket ID</div><div class="latest-field-value">${esc(latest.id)}</div></div>
      <div class="latest-field"><div class="latest-field-label">Customer</div><div class="latest-field-value">${esc(latest.customer || '—')}</div></div>
      <div class="latest-field"><div class="latest-field-label">Date Received</div><div class="latest-field-value">${formatDate(latest.dateReceived)} <span class="channel-badge channel-${latest.receivedChannel || 'email'}">${(latest.receivedChannel || 'email') === 'whatsapp' ? 'Via WhatsApp' : 'Via email'}</span></div></div>
      <div class="latest-field"><div class="latest-field-label">Case Description</div><div class="latest-field-value" style="font-weight:400;font-size:13px;">${esc(latest.description || '—')}</div></div>
      <div class="latest-field"><div class="latest-field-label">Dermalog Ticket</div><div class="latest-field-value">${esc(latest.dermalog || '—')}</div></div>
      <span class="status-badge status-${statusKey(latest.status)}">${esc(latest.status)}</span>
    `;
  }
}

function dashSearch() {
  const q = document.getElementById('dashSearchInput').value.toLowerCase();
  const items = document.querySelectorAll('#recentList .recent-item');
  items.forEach(item => {
    item.style.display = item.textContent.toLowerCase().includes(q) ? '' : 'none';
  });
}

/* ===========================
   CASES PAGE
=========================== */
function toggleSelectRow(e, id) {
  if (selectMode && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'INPUT') {
    toggleSelect(id);
    const cb = document.getElementById('chk-' + id);
    if (cb) cb.checked = selectedIds.has(id);
  }
}

function renderComplaints() {
  const list = document.getElementById('complaintsList');
  const label = document.getElementById('showingLabel');

  if (filteredComplaints.length === 0) {
    list.innerHTML = '<tr><td colspan="11" class="done-empty">No cases match your filters.</td></tr>';
    label.textContent = '';
    return;
  }

  list.innerHTML = filteredComplaints.map(c => {
    const followUpsText = (c.followUpHistory && c.followUpHistory.length > 0)
      ? `<span style="font-size:12px; font-weight:600; color:var(--color-primary);" title="${c.followUpHistory.map(f => `${formatDate(f.date)}: ${esc(f.note || '')}`).join('\n')}">📅 ${c.followUpHistory.length} record(s)</span>`
      : '<span style="color:#aaa;">—</span>';

    return `
    <tr class="done-row ${selectedIds.has(c.id) ? 'selected' : ''}" id="ci-${c.id}">
      <td class="col-checkbox" style="display:${selectMode ? 'table-cell' : 'none'};">
        <input type="checkbox" class="complaint-checkbox" id="chk-${c.id}" onchange="toggleSelect('${c.id}')" ${selectedIds.has(c.id) ? 'checked' : ''} style="display:block; margin:0 auto;"/>
      </td>
      <td class="done-id" onclick="toggleSelectRow(event, '${c.id}')">${esc(c.id)}</td>
      <td onclick="toggleSelectRow(event, '${c.id}')">
        <div>${formatDate(c.dateReceived)}</div>
        <span class="channel-badge channel-${c.receivedChannel || 'email'}">${(c.receivedChannel || 'email') === 'whatsapp' ? 'Via WhatsApp' : 'Via email'}</span>
      </td>
      <td onclick="toggleSelectRow(event, '${c.id}')">${esc(c.customer || '—')}</td>
      <td onclick="toggleSelectRow(event, '${c.id}')">${esc(c.unit || '—')}</td>
      <td class="done-desc" onclick="toggleSelectRow(event, '${c.id}')" title="${esc(c.description || '')}">${esc(c.description || '—')}</td>
      <td onclick="toggleSelectRow(event, '${c.id}')">${formatDate(c.dateEmail)}</td>
      <td onclick="toggleSelectRow(event, '${c.id}')">${esc(c.dermalog || '—')}</td>
      <td onclick="toggleSelectRow(event, '${c.id}')">${followUpsText}</td>
      <td onclick="toggleSelectRow(event, '${c.id}')">${formatDate(c.dateRefusal)}</td>
      <td onclick="toggleSelectRow(event, '${c.id}')"><span class="status-badge status-${statusKey(c.status)}">${esc(c.status)}</span></td>
      <td>
        <div class="row-actions">
          <button class="qbtn-row qbtn-row-edit" onclick="openDrawer('${c.id}')" title="Edit">✏️ Edit</button>
          <button class="qbtn-row qbtn-row-done" onclick="quickStatusRow('${c.id}','DONE')" title="Done">✓ Done</button>
          <button class="qbtn-row qbtn-row-pend" onclick="quickStatusRow('${c.id}','PEND/KIV')" title="Pend">⏳ Pend/KIV</button>
          <button class="qbtn-row qbtn-row-delete" onclick="openDeleteModal('${c.id}')" title="Delete">🗑</button>
        </div>
      </td>
    </tr>
  `;
  }).join('');

  label.textContent = `Showing ${filteredComplaints.length} ticket${filteredComplaints.length !== 1 ? 's' : ''}`;
}

function applyFilters() {
  const search = document.getElementById('filterSearch').value.toLowerCase();
  const status = document.getElementById('filterStatus').value;
  const from = document.getElementById('filterFrom').value;
  const to = document.getElementById('filterTo').value;

  filteredComplaints = complaints.filter(c => {
    const matchSearch = !search ||
      c.id.toLowerCase().includes(search) ||
      (c.customer || '').toLowerCase().includes(search) ||
      (c.unit || '').toLowerCase().includes(search) ||
      (c.dermalog || '').toLowerCase().includes(search) ||
      (c.description || '').toLowerCase().includes(search);
    const matchStatus = !status || c.status === status;
    const matchFrom = !from || (c.dateReceived && c.dateReceived >= from);
    const matchTo = !to || (c.dateReceived && c.dateReceived <= to);
    return matchSearch && matchStatus && matchFrom && matchTo;
  });

  renderComplaints();
}

/* ===========================
   SELECT MODE
=========================== */
function toggleSelectMode() {
  selectMode = true;
  selectedIds.clear();
  document.querySelectorAll('.col-checkbox').forEach(el => el.style.display = 'table-cell');
  document.getElementById('bulkBar').style.display = 'flex';
  updateSelectedCount();
}
function cancelSelectMode() {
  selectMode = false;
  selectedIds.clear();
  document.querySelectorAll('.col-checkbox').forEach(el => el.style.display = 'none');
  document.getElementById('bulkBar').style.display = 'none';
  document.querySelectorAll('.complaint-checkbox').forEach(cb => { cb.checked = false; });
  document.querySelectorAll('.done-row').forEach(el => el.classList.remove('selected'));
}
function toggleSelect(id) {
  if (selectedIds.has(id)) { selectedIds.delete(id); document.getElementById('ci-' + id).classList.remove('selected'); }
  else { selectedIds.add(id); document.getElementById('ci-' + id).classList.add('selected'); }
  updateSelectedCount();
}
function updateSelectedCount() {
  document.getElementById('selectedCount').textContent = `${selectedIds.size} selected`;
}

/* ===========================
   FOLLOW UP HISTORY
=========================== */
function addFollowUpRecord() {
  const dateInput = document.getElementById('fFollowUpDate');
  const noteInput = document.getElementById('fFollowUpNote');
  const dateVal = dateInput.value || new Date().toISOString().split('T')[0];
  const noteVal = noteInput.value.trim();

  followUpHistory.push({ date: dateVal, note: noteVal });
  noteInput.value = '';
  renderFollowUpList();
}

function removeFollowUpRecord(index) {
  followUpHistory.splice(index, 1);
  renderFollowUpList();
}

function renderFollowUpList() {
  const container = document.getElementById('fFollowUpList');
  if (!container) return;
  if (followUpHistory.length === 0) {
    container.innerHTML = '<div class="followup-empty">No follow-up dates recorded yet.</div>';
    return;
  }
  container.innerHTML = followUpHistory.map((item, i) => `
    <div class="followup-item">
      <div class="followup-item-left">
        <span class="followup-date-badge">${formatDate(item.date)}</span>
        <span class="followup-note-text">${esc(item.note || 'Follow-up email to Dermalog')}</span>
      </div>
      <button type="button" class="followup-del-btn" onclick="removeFollowUpRecord(${i})" title="Delete">✕</button>
    </div>
  `).join('');
}

function addDrawerFollowUpRecord() {
  const dateInput = document.getElementById('dFollowUpDate');
  const noteInput = document.getElementById('dFollowUpNote');
  const dateVal = dateInput.value || new Date().toISOString().split('T')[0];
  const noteVal = noteInput.value.trim();

  dFollowUpHistory.push({ date: dateVal, note: noteVal });
  noteInput.value = '';
  renderDrawerFollowUpList();
}

function removeDrawerFollowUpRecord(index) {
  dFollowUpHistory.splice(index, 1);
  renderDrawerFollowUpList();
}

function renderDrawerFollowUpList() {
  const container = document.getElementById('dFollowUpList');
  if (!container) return;
  if (dFollowUpHistory.length === 0) {
    container.innerHTML = '<div class="followup-empty">No follow-up dates recorded yet.</div>';
    return;
  }
  container.innerHTML = dFollowUpHistory.map((item, i) => `
    <div class="followup-item">
      <div class="followup-item-left">
        <span class="followup-date-badge">${formatDate(item.date)}</span>
        <span class="followup-note-text">${esc(item.note || 'Follow-up email to Dermalog')}</span>
      </div>
      <button type="button" class="followup-del-btn" onclick="removeDrawerFollowUpRecord(${i})" title="Delete">✕</button>
    </div>
  `).join('');
}

/* ===========================
   FORM (NEW / EDIT)
=========================== */
function generateTicketId() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const dateStr = `${yyyy}${mm}${dd}`;
  const prefix = `TCK${dateStr}-`;

  const todayTickets = complaints.filter(c => c.id && c.id.startsWith(prefix));
  let maxSeq = 0;
  todayTickets.forEach(c => {
    const parts = c.id.split('-');
    if (parts.length === 2) {
      const seq = parseInt(parts[1], 10);
      if (!isNaN(seq) && seq > maxSeq) {
        maxSeq = seq;
      }
    }
  });

  const nextSeq = String(maxSeq + 1).padStart(3, '0');
  return `${prefix}${nextSeq}`;
}

function resetForm() {
  document.getElementById('editId').value = '';
  document.getElementById('formTitle').textContent = 'New Case';
  document.getElementById('formSubtitle').textContent = 'Enter customer case';
  document.getElementById('complaintForm').reset();

  // Reset radio selection
  const defaultRadio = document.querySelector('input[name="fReceivedChannel"][value="email"]');
  if (defaultRadio) defaultRadio.checked = true;

  // Reset follow-ups
  followUpHistory = [];
  const todayStr = new Date().toISOString().split('T')[0];
  const fDateEl = document.getElementById('fFollowUpDate');
  if (fDateEl) fDateEl.value = todayStr;
  renderFollowUpList();

  // Auto-generate ticket ID
  document.getElementById('fTicketId').value = generateTicketId();

  attachmentFiles = [];
  renderAttachments();
}

function editComplaint(id) {
  const c = complaints.find(x => x.id === id);
  if (!c) return;
  showPage('new-complaint');
  document.getElementById('editId').value = c.id;
  document.getElementById('formTitle').textContent = 'Edit Case';
  document.getElementById('formSubtitle').textContent = `Editing ticket: ${c.id}`;
  document.getElementById('fTicketId').value = c.id;
  document.getElementById('fDateReceived').value = c.dateReceived || '';
  
  const ch = c.receivedChannel || 'email';
  const radio = document.querySelector(`input[name="fReceivedChannel"][value="${ch}"]`);
  if (radio) radio.checked = true;

  document.getElementById('fCustomer').value = c.customer || '';
  document.getElementById('fUnit').value = c.unit || '';
  document.getElementById('fDescription').value = c.description || '';
  document.getElementById('fDateEmail').value = c.dateEmail || '';
  document.getElementById('fDermalog').value = c.dermalog || '';
  document.getElementById('fDateRefusal').value = c.dateRefusal || '';
  document.getElementById('fDateResolved').value = c.dateResolved || '';
  
  followUpHistory = Array.isArray(c.followUpHistory) ? [...c.followUpHistory] : [];
  const todayStr = new Date().toISOString().split('T')[0];
  const fDateEl = document.getElementById('fFollowUpDate');
  if (fDateEl) fDateEl.value = todayStr;
  renderFollowUpList();

  attachmentFiles = [];
  renderAttachments();
}

async function saveComplaint(e) {
  e.preventDefault();
  const editId = document.getElementById('editId').value;
  const newId = document.getElementById('fTicketId').value.trim();

  if (!editId) {
    if (complaints.find(c => c.id === newId)) {
      showToast('Ticket ID already exists!', 'error'); return;
    }
  }

  const selectedChannel = document.querySelector('input[name="fReceivedChannel"]:checked')?.value || 'email';

  const data = {
    id: editId || newId,
    status: editId ? (complaints.find(c => c.id === editId)?.status || 'OPEN') : 'OPEN',
    dateReceived: document.getElementById('fDateReceived').value,
    receivedChannel: selectedChannel,
    customer: document.getElementById('fCustomer').value.trim(),
    unit: document.getElementById('fUnit').value.trim(),
    description: document.getElementById('fDescription').value.trim(),
    dateEmail: document.getElementById('fDateEmail').value,
    dermalog: document.getElementById('fDermalog').value.trim(),
    dateRefusal: document.getElementById('fDateRefusal').value,
    dateResolved: document.getElementById('fDateResolved').value,
    followUpHistory: [...followUpHistory],
    attachments: attachmentFiles.map(f => f instanceof File ? { name: f.name, size: f.size, type: f.type } : f),
    createdAt: editId ? (complaints.find(c => c.id === editId)?.createdAt || new Date().toISOString()) : new Date().toISOString()
  };

  // Update local state first
  if (editId) {
    const idx = complaints.findIndex(c => c.id === editId);
    if (idx > -1) complaints[idx] = data;
  } else {
    complaints.unshift(data);
  }

  // Persist to Supabase (awaited so data is saved before any navigation)
  await upsertComplaint(data);

  showToast(editId ? 'Case updated successfully!' : 'Case saved successfully!', 'success');
  showPage('complaints');
}

function cancelForm() {
  showPage('complaints');
}

/* ===========================
   ATTACHMENTS
=========================== */

/** Safely escape HTML special chars */
function esc(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Return a colored badge config based on file extension */
function getDocBadge(filename) {
  const ext = String(filename || '').split('.').pop().toLowerCase();
  if (ext === 'pdf') return { label: 'PDF', color: '#dc2626', bg: '#fee2e2' };
  if (['doc', 'docx', 'rtf', 'odt', 'pages'].includes(ext)) return { label: 'DOC', color: '#2563eb', bg: '#dbeafe' };
  if (['xls', 'xlsx', 'csv', 'ods', 'numbers'].includes(ext)) return { label: 'XLS', color: '#16a34a', bg: '#dcfce7' };
  if (['ppt', 'pptx', 'odp', 'key'].includes(ext)) return { label: 'PPT', color: '#ea580c', bg: '#ffedd5' };
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return { label: 'ZIP', color: '#9333ea', bg: '#f3e8ff' };
  if (['msg', 'eml'].includes(ext)) return { label: 'MSG', color: '#4f46e5', bg: '#e0e7ff' };
  if (['txt', 'log', 'md'].includes(ext)) return { label: 'TXT', color: '#4b5563', bg: '#f3f4f6' };
  if (['json', 'xml', 'sql', 'html', 'css', 'js'].includes(ext)) return { label: 'CODE', color: '#0284c7', bg: '#e0f2fe' };
  return { label: ext ? ext.substring(0, 4).toUpperCase() : 'FILE', color: '#0d9488', bg: '#ccfbf1' };
}

/** Human-readable file size */
function formatFileSize(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

/** Is this file (or meta object / filename string) an image? */
function isImageFile(f) {
  if (f instanceof File) {
    if (f.type && f.type.startsWith('image/')) return true;
    const ext = (f.name || '').split('.').pop().toLowerCase();
    return ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext);
  }
  if (f && typeof f === 'object') {
    if (f.type && f.type.startsWith('image/')) return true;
    const name = f.name || '';
    const ext = name.split('.').pop().toLowerCase();
    return ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext);
  }
  if (typeof f === 'string') {
    const ext = f.split('.').pop().toLowerCase();
    return ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext);
  }
  return false;
}

/** Open a document attachment — blob URL for File objects */
function openDocFile(f) {
  if (f instanceof File) {
    const url = URL.createObjectURL(f);
    window.open(url, '_blank');
  } else if (f && f.url) {
    window.open(f.url, '_blank');
  } else {
    const name = (f && f.name) ? f.name : String(f);
    showToast(`Attachment: ${name}`, 'info');
  }
}

function handleFiles(e) {
  const newFiles = Array.from(e.target.files);
  const validFiles = [];
  const maxBytes = 2 * 1024 * 1024;
  let hasOversize = false;
  for (const f of newFiles) {
    if (f.size > maxBytes) { hasOversize = true; }
    else { validFiles.push(f); }
  }
  if (hasOversize) showToast('File limit is 2 MB per file', 'error');
  attachmentFiles = [...attachmentFiles, ...validFiles];
  renderAttachments();
  e.target.value = '';
}

function removeAttachment(index) {
  attachmentFiles.splice(index, 1);
  renderAttachments();
}

function renderAttachments() {
  const preview = document.getElementById('attachmentPreview');
  const placeholder = document.getElementById('attachmentPlaceholder');
  if (!preview || !placeholder) return;

  if (attachmentFiles.length === 0) {
    placeholder.style.display = '';
    preview.innerHTML = '';
    return;
  }

  placeholder.style.display = 'none';
  preview.innerHTML = attachmentFiles.map((f, i) => {
    // Resolve display values from File object, meta object, or plain string
    let fileName, fileSize;
    if (f instanceof File) {
      fileName = f.name;
      fileSize = formatFileSize(f.size);
    } else if (f && typeof f === 'object') {
      fileName = f.name || 'file';
      fileSize = f.size ? formatFileSize(f.size) : '';
    } else {
      fileName = String(f);
      fileSize = '';
    }

    if (isImageFile(f)) {
      const url = f instanceof File ? URL.createObjectURL(f) : (f.url || f);
      return `
        <div class="attachment-item attachment-image-item" title="${esc(fileName)}">
          <img class="attachment-thumb" src="${esc(url)}" alt="${esc(fileName)}"
               onclick="openImageModal('${esc(url)}')" />
          <button type="button" class="attachment-remove-btn"
                  onclick="removeAttachment(${i})" title="Remove">&#10005;</button>
          <span class="attachment-name-overlay">${esc(fileName)}</span>
        </div>`;
    } else {
      const badge = getDocBadge(fileName);
      return `
        <div class="attachment-item attachment-doc-card"
             onclick="openDocFile(attachmentFiles[${i}])"
             title="Click to open ${esc(fileName)}">
          <div class="doc-badge" style="background:${badge.bg};color:${badge.color};">${badge.label}</div>
          <div class="doc-info">
            <span class="doc-name">${esc(fileName)}</span>
            ${fileSize ? `<span class="doc-size">${fileSize}</span>` : ''}
          </div>
          <button type="button" class="attachment-remove-btn doc-remove-btn"
                  onclick="event.stopPropagation();removeAttachment(${i})"
                  title="Remove">&#10005;</button>
        </div>`;
    }
  }).join('');
}

function openImageModal(url) {
  document.getElementById('imageModalImg').src = url;
  document.getElementById('imageModal').style.display = 'flex';
}
function closeImageModal() {
  document.getElementById('imageModal').style.display = 'none';
  document.getElementById('imageModalImg').src = '';
}

/* ===========================
   DELETE
=========================== */
function openDeleteModal(id) {
  deleteTargetId = id;
  document.getElementById('deleteModal').style.display = 'flex';
}
function closeDeleteModal() {
  deleteTargetId = null;
  document.getElementById('deleteModal').style.display = 'none';
}
async function confirmDelete() {
  if (!deleteTargetId) return;
  const id = deleteTargetId;
  complaints = complaints.filter(c => c.id !== id);
  filteredComplaints = filteredComplaints.filter(c => c.id !== id);
  closeDeleteModal();
  renderComplaints();
  await deleteComplaint(id);  // awaited – persisted before user can log out
  showToast('Case deleted.', 'success');
}
async function deleteSelected() {
  if (selectedIds.size === 0) { showToast('No items selected.', 'error'); return; }
  const ids = new Set(selectedIds);
  const count = ids.size;
  complaints = complaints.filter(c => !ids.has(c.id));
  filteredComplaints = filteredComplaints.filter(c => !ids.has(c.id));
  cancelSelectMode();
  renderComplaints();
  await deleteComplaints(ids);  // awaited
  showToast(`${count} case(s) deleted.`, 'success');
}

/* ===========================
   DONE PAGE
=========================== */
let doneFiltered = [];

function renderDone() {
  doneFiltered = complaints.filter(c => c.status === 'DONE');
  applyDoneFilters(true);
}

function applyDoneFilters(skipRead) {
  const search = (document.getElementById('doneSearch')?.value || '').toLowerCase();
  const from = document.getElementById('doneFrom')?.value || '';
  const to = document.getElementById('doneTo')?.value || '';

  const base = complaints.filter(c => c.status === 'DONE');
  doneFiltered = base.filter(c => {
    const matchSearch = !search ||
      c.id.toLowerCase().includes(search) ||
      (c.customer || '').toLowerCase().includes(search) ||
      (c.dermalog || '').toLowerCase().includes(search) ||
      (c.description || '').toLowerCase().includes(search);
    const matchFrom = !from || (c.dateReceived && c.dateReceived >= from);
    const matchTo = !to || (c.dateReceived && c.dateReceived <= to);
    return matchSearch && matchFrom && matchTo;
  });

  renderDoneTable();
}

function renderDoneTable() {
  const tbody = document.getElementById('doneTableBody');
  const label = document.getElementById('doneShowingLabel');
  const summary = document.getElementById('doneSummary');

  // Summary strip
  const allDone = complaints.filter(c => c.status === 'DONE').length;
  const allPend = complaints.filter(c => c.status === 'PEND/KIV').length;
  const allClosed = complaints.filter(c => c.status === 'CLOSED').length;
  summary.innerHTML = `
    <div class="done-stat"><span class="done-stat-val">${allDone}</span><span class="done-stat-key">Done</span></div>
    <div class="done-stat done-stat-pend"><span class="done-stat-val">${allPend}</span><span class="done-stat-key">Pend/KIV</span></div>
    <div class="done-stat done-stat-closed"><span class="done-stat-val">${allClosed}</span><span class="done-stat-key">Closed</span></div>
  `;

  if (doneFiltered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="10" class="done-empty">No done cases found.</td></tr>`;
    label.textContent = '';
    return;
  }

  tbody.innerHTML = doneFiltered.map(c => `
    <tr class="done-row">
      <td class="done-id">${esc(c.id)}</td>
      <td>${esc(c.customer || '—')}</td>
      <td><span class="status-badge status-${statusKey(c.status)}">${esc(c.status)}</span></td>
      <td>${formatDate(c.dateReceived)}</td>
      <td>${formatDate(c.dateEmail)}</td>
      <td>${esc(c.dermalog || '—')}</td>
      <td>${formatDate(c.dateRefusal)}</td>
      <td>${formatDate(c.dateResolved)}</td>
      <td class="done-desc">${esc(c.description || '—')}</td>
      <td>
        <button class="qbtn-row qbtn-row-edit" onclick="openDrawer('${c.id}')" title="Edit">✏️</button>
        <button class="qbtn-row qbtn-row-delete" onclick="openDeleteModal('${c.id}')" title="Delete">🗑</button>
      </td>
    </tr>
  `).join('');

  label.textContent = `Showing ${doneFiltered.length} of ${complaints.filter(c => c.status === 'DONE').length} done ticket(s)`;
}

/* ===========================
   EXCEL EXPORT (SheetJS)
=========================== */
function buildExcelRows(data) {
  return data.map(c => ({
    'Ticket ID': c.id,
    'Status': c.status,
    'Customer': c.customer || '',
    'Unit': c.unit || '',
    'Date Received': formatDate(c.dateReceived),
    'Received Via': (c.receivedChannel || 'email') === 'whatsapp' ? 'Via WhatsApp' : 'Via email',
    'Case Description': c.description || '',
    'Date Email to Dermalog': formatDate(c.dateEmail),
    'Dermalog Ticket': c.dermalog || '',
    'Follow Up History': Array.isArray(c.followUpHistory) ? c.followUpHistory.map(f => `${formatDate(f.date)} (${f.note || ''})`).join('; ') : '',
    'Date Respond': formatDate(c.dateRefusal),
    'Date Resolved': formatDate(c.dateResolved),
    'Created At': c.createdAt ? new Date(c.createdAt).toLocaleString() : '',
  }));
}

function exportToExcel(data, filename) {
  if (!data || data.length === 0) { showToast('No data to export.', 'error'); return; }
  const rows = buildExcelRows(data);
  const ws = XLSX.utils.json_to_sheet(rows);

  // Column widths
  ws['!cols'] = [
    { wch: 18 }, { wch: 12 }, { wch: 20 }, { wch: 16 }, { wch: 16 }, { wch: 16 }, { wch: 40 },
    { wch: 22 }, { wch: 18 }, { wch: 30 }, { wch: 16 }, { wch: 16 }, { wch: 22 }
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Cases');
  XLSX.writeFile(wb, filename);
  showToast(`Exported ${data.length} record(s) to Excel!`, 'success');
}

function exportAllToExcel() {
  exportToExcel(complaints, 'cases_all.xlsx');
}
function exportFilteredToExcel() {
  const from = document.getElementById('filterFrom').value;
  const to = document.getElementById('filterTo').value;

  // Always export only DONE and PEND/KIV cases
  const data = complaints.filter(c => {
    const isDoneOrPend = c.status === 'DONE' || c.status === 'PEND/KIV';
    const matchFrom = !from || (c.dateReceived && c.dateReceived >= from);
    const matchTo = !to || (c.dateReceived && c.dateReceived <= to);
    return isDoneOrPend && matchFrom && matchTo;
  });

  if (data.length === 0) {
    showToast('No Done or Pend/KIV cases found for the selected date range.', 'error');
    return;
  }

  // Build a descriptive filename with the date range
  const rangePart = (from || to)
    ? `_${from || 'start'}_to_${to || 'end'}`
    : '';
  exportToExcel(data, `cases_done_pend${rangePart}.xlsx`);
}

function exportSelectedToExcel() {
  const sel = complaints.filter(c => selectedIds.has(c.id));
  exportToExcel(sel, 'cases_selected.xlsx');
}

// Done-page exports
function exportDoneAllToExcel() {
  const done = complaints.filter(c => c.status === 'DONE');
  exportToExcel(done, 'done_cases_all.xlsx');
}
function exportDoneFilteredToExcel() {
  exportToExcel(doneFiltered, 'done_cases_filtered.xlsx');
}
function exportAllComplaintsToExcel() {
  exportToExcel(complaints, 'all_tickets.xlsx');
}

/* ===========================
   TOAST
=========================== */
let toastTimer = null;
function showToast(msg, type = 'success') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast ' + type + ' show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove('show'); }, 3000);
}

/* ===========================
   HELPERS
=========================== */
function esc(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatDate(d) {
  if (!d) return '—';
  try {
    const dt = new Date(d + (d.length === 10 ? 'T00:00:00' : ''));
    return dt.toLocaleDateString('en-MY', { year: 'numeric', month: 'short', day: 'numeric' });
  } catch { return d; }
}

function statusKey(s) {
  if (!s) return 'OPEN';
  return s.replace('/', '').toUpperCase();
}

/* ===========================
   EDIT MODAL (FULL SCREEN)
=========================== */
function openDrawer(id) {
  const c = complaints.find(x => x.id === id);
  if (!c) return;

  // Populate fields
  document.getElementById('dEditId').value = c.id;
  document.getElementById('dStatus').value = c.status || 'OPEN';
  document.getElementById('dTicketId').value = c.id;
  document.getElementById('dCustomer').value = c.customer || '';
  document.getElementById('dUnit').value = c.unit || '';
  document.getElementById('dDateReceived').value = c.dateReceived || '';

  const ch = c.receivedChannel || 'email';
  const radio = document.querySelector(`input[name="dReceivedChannel"][value="${ch}"]`);
  if (radio) radio.checked = true;

  document.getElementById('dDateEmail').value = c.dateEmail || '';
  document.getElementById('dDermalog').value = c.dermalog || '';
  document.getElementById('dDateRefusal').value = c.dateRefusal || '';
  document.getElementById('dDateResolved').value = c.dateResolved || '';
  document.getElementById('dDescription').value = c.description || '';
  document.getElementById('drawerTitle').textContent = 'Edit Case Ticket';
  document.getElementById('drawerSubtitle').textContent = c.id;

  // Follow-up history
  dFollowUpHistory = Array.isArray(c.followUpHistory) ? [...c.followUpHistory] : [];
  const todayStr = new Date().toISOString().split('T')[0];
  const dDateEl = document.getElementById('dFollowUpDate');
  if (dDateEl) dDateEl.value = todayStr;
  renderDrawerFollowUpList();

  // Load existing attachments (stored meta objects or strings)
  dAttachmentFiles = Array.isArray(c.attachments) ? [...c.attachments] : [];
  renderDrawerAttachments();

  updateDrawerBadge(c.status || 'OPEN');
  document.getElementById('editDrawer').classList.add('open');
  document.getElementById('drawerOverlay').classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeDrawer() {
  document.getElementById('editDrawer').classList.remove('open');
  document.getElementById('drawerOverlay').classList.remove('open');
  document.body.style.overflow = '';
  dAttachmentFiles = [];
}

function updateDrawerBadge(status) {
  const badge = document.getElementById('drawerCurrentBadge');
  badge.textContent = status;
  badge.className = `status-badge status-${statusKey(status)}`;
  document.getElementById('dStatus').value = status;

  document.querySelectorAll('.qbtn').forEach(b => b.classList.remove('qbtn-active'));
  const map = { 'OPEN': 'qbtn-open', 'DONE': 'qbtn-done', 'PEND/KIV': 'qbtn-pend', 'CLOSED': 'qbtn-closed' };
  const active = document.querySelector(`.${map[status]}`);
  if (active) active.classList.add('qbtn-active');
}

function quickStatus(status) {
  updateDrawerBadge(status);
}

async function quickStatusRow(id, status) {
  const c = complaints.find(x => x.id === id);
  if (!c) return;
  c.status = status;
  const fc = filteredComplaints.find(x => x.id === id);
  if (fc) fc.status = status;
  renderComplaints();
  renderDashboard();
  renderDone();
  await upsertComplaint(c);  // awaited – status persisted immediately
  showToast(`Ticket ${id} marked as ${status}`, 'success');
}

async function saveDrawer(e) {
  e.preventDefault();
  const id = document.getElementById('dEditId').value;
  const idx = complaints.findIndex(c => c.id === id);
  if (idx === -1) return;

  const selectedChannel = document.querySelector('input[name="dReceivedChannel"]:checked')?.value || 'email';

  complaints[idx] = {
    ...complaints[idx],
    status: document.getElementById('dStatus').value,
    customer: document.getElementById('dCustomer').value.trim(),
    unit: document.getElementById('dUnit').value.trim(),
    dateReceived: document.getElementById('dDateReceived').value,
    receivedChannel: selectedChannel,
    dateEmail: document.getElementById('dDateEmail').value,
    dermalog: document.getElementById('dDermalog').value.trim(),
    dateRefusal: document.getElementById('dDateRefusal').value,
    dateResolved: document.getElementById('dDateResolved').value,
    description: document.getElementById('dDescription').value.trim(),
    followUpHistory: [...dFollowUpHistory],
    attachments: dAttachmentFiles.map(f => f instanceof File ? { name: f.name, size: f.size, type: f.type } : f),
  };

  const fi = filteredComplaints.findIndex(c => c.id === id);
  if (fi > -1) filteredComplaints[fi] = complaints[idx];

  // Await Supabase upsert so data is saved before user closes modal/logs out
  await upsertComplaint(complaints[idx]);

  closeDrawer();
  renderComplaints();
  renderDashboard();
  renderDone();
  showToast('Case ticket saved successfully!', 'success');
}

/* ─── Drawer / Edit Modal attachment helpers ─── */
function handleDrawerFiles(e) {
  const newFiles = Array.from(e.target.files);
  const maxBytes = 2 * 1024 * 1024;
  let hasOversize = false;
  const valid = [];
  for (const f of newFiles) {
    if (f.size > maxBytes) { hasOversize = true; }
    else { valid.push(f); }
  }
  if (hasOversize) showToast('File limit is 2 MB per file', 'error');
  dAttachmentFiles = [...dAttachmentFiles, ...valid];
  renderDrawerAttachments();
  e.target.value = '';
}

function removeDrawerAttachment(index) {
  dAttachmentFiles.splice(index, 1);
  renderDrawerAttachments();
}

function renderDrawerAttachments() {
  const preview = document.getElementById('dAttachmentPreview');
  const placeholder = document.getElementById('dAttachmentPlaceholder');
  if (!preview || !placeholder) return;

  if (dAttachmentFiles.length === 0) {
    placeholder.style.display = '';
    preview.innerHTML = '';
    return;
  }

  placeholder.style.display = 'none';
  preview.innerHTML = dAttachmentFiles.map((f, i) => {
    let fileName, fileSize;
    if (f instanceof File) {
      fileName = f.name;
      fileSize = formatFileSize(f.size);
    } else if (f && typeof f === 'object') {
      fileName = f.name || 'file';
      fileSize = f.size ? formatFileSize(f.size) : '';
    } else {
      fileName = String(f);
      fileSize = '';
    }

    if (isImageFile(f)) {
      const url = f instanceof File ? URL.createObjectURL(f) : (f.url || '');
      return `
        <div class="attachment-item attachment-image-item" title="${esc(fileName)}">
          ${url ? `<img class="attachment-thumb" src="${esc(url)}" alt="${esc(fileName)}" onclick="openImageModal('${esc(url)}')" />` : `<div class="attachment-thumb" style="display:flex;align-items:center;justify-content:center;font-size:10px;color:#888;">No preview</div>`}
          <button type="button" class="attachment-remove-btn" onclick="removeDrawerAttachment(${i})" title="Remove">&#10005;</button>
          <span class="attachment-name-overlay">${esc(fileName)}</span>
        </div>`;
    } else {
      const badge = getDocBadge(fileName);
      return `
        <div class="attachment-item attachment-doc-card"
             onclick="openDocFile(dAttachmentFiles[${i}])"
             title="Click to open ${esc(fileName)}">
          <div class="doc-badge" style="background:${badge.bg};color:${badge.color};">${badge.label}</div>
          <div class="doc-info">
            <span class="doc-name">${esc(fileName)}</span>
            ${fileSize ? `<span class="doc-size">${fileSize}</span>` : ''}
          </div>
          <button type="button" class="attachment-remove-btn doc-remove-btn"
                  onclick="event.stopPropagation();removeDrawerAttachment(${i})"
                  title="Remove">&#10005;</button>
        </div>`;
    }
  }).join('');
}

/* ===========================
   INIT
=========================== */
// 1. Guard – redirect to login if no session
if (!checkSession()) {
  // redirect already triggered
} else {
  // 2. Load complaints from Supabase (falls back to localStorage on error)
  (async () => {
    complaints = await loadComplaints();
    filteredComplaints = [...complaints];
    showPage('dashboard');
  })();
}


