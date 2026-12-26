const API_BASE = 'https://smart-attendance-system-5zmq.onrender.com/api';
let currentUser = null;
let authToken = null;
let selectedRole = 'student';
let minThreshold = 75;
let lastReportRows = [];
let trendChart = null;

const authView = document.getElementById('auth-view');
const dashboardView = document.getElementById('dashboard-view');
const contentArea = document.getElementById('content-area');
const pageTitle = document.getElementById('page-title');
const exportBtn = document.getElementById('export-csv-btn');
const sidebar = document.getElementById('sidebar');
const overlay = document.getElementById('sidebar-overlay');

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), 2600);
}

async function apiFetch(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}), ...options.headers }
  });
  return res.json();
}

// --- Auth UI Controls ---
document.getElementById('tab-login').onclick = () => {
  document.getElementById('tab-login').classList.add('active');
  document.getElementById('tab-register').classList.remove('active');
  document.getElementById('login-form').classList.remove('hidden');
  document.getElementById('register-form').classList.add('hidden');
  document.getElementById('admin-role-pill').classList.remove('hidden');
};
document.getElementById('tab-register').onclick = () => {
  document.getElementById('tab-register').classList.add('active');
  document.getElementById('tab-login').classList.remove('active');
  document.getElementById('register-form').classList.remove('hidden');
  document.getElementById('login-form').classList.add('hidden');
  document.getElementById('admin-role-pill').classList.add('hidden');
  if (selectedRole === 'admin') {
    selectedRole = 'student';
    document.querySelectorAll('#role-pills button').forEach(b => b.classList.toggle('active', b.dataset.role === 'student'));
  }
};
document.querySelectorAll('#role-pills button').forEach(btn => {
  btn.onclick = () => {
    selectedRole = btn.dataset.role;
    document.querySelectorAll('#role-pills button').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
  };
});

// Login
document.getElementById('login-form').onsubmit = async (e) => {
  e.preventDefault();
  const data = await apiFetch('/login', {
    method: 'POST',
    body: JSON.stringify({
      email: document.getElementById('login-email').value.trim(),
      password: document.getElementById('login-password').value,
      role: selectedRole
    })
  });
  if (data.error) { document.getElementById('auth-error').textContent = data.error; return; }
  authToken = data.token;
  currentUser = data.user;
  localStorage.setItem('att_token', authToken);
  localStorage.setItem('att_user', JSON.stringify(currentUser));
  initDashboard();
};

// Register (Student / Teacher)
document.getElementById('register-form').onsubmit = async (e) => {
  e.preventDefault();
  const data = await apiFetch('/register', {
    method: 'POST',
    body: JSON.stringify({
      name: document.getElementById('reg-name').value.trim(),
      email: document.getElementById('reg-email').value.trim(),
      department: document.getElementById('reg-dept').value.trim(),
      roll_or_emp_id: document.getElementById('reg-id').value.trim(),
      password: document.getElementById('reg-password').value,
      role: selectedRole
    })
  });
  if (data.error) { document.getElementById('reg-error').textContent = data.error; return; }
  authToken = data.token;
  currentUser = data.user;
  localStorage.setItem('att_token', authToken);
  localStorage.setItem('att_user', JSON.stringify(currentUser));
  showToast('Account created! Welcome to AttendX.');
  initDashboard();
};

// Mobile Sidebar & Theme
document.getElementById('menu-btn').onclick = () => { sidebar.classList.toggle('open'); overlay.classList.toggle('hidden'); };
overlay.onclick = () => { sidebar.classList.remove('open'); overlay.classList.add('hidden'); };
document.getElementById('theme-toggle').onclick = () => document.body.classList.toggle('dark');
document.getElementById('logout-btn').onclick = () => {
  localStorage.clear(); authToken = null; currentUser = null;
  dashboardView.classList.add('hidden'); authView.classList.remove('hidden');
};

async function initDashboard() {
  authView.classList.add('hidden');
  dashboardView.classList.remove('hidden');
  const settings = await apiFetch('/settings');
  minThreshold = settings.min_attendance_percent || 75;
  document.getElementById('institution-label').textContent = settings.institution_name || 'Smart Attendance';
  document.getElementById('user-card').innerHTML = `<strong>${currentUser.name}</strong><span>${currentUser.email}</span><div class="role-tag">${currentUser.role.toUpperCase()}</div>`;

  const nav = document.getElementById('sidebar-nav');
  nav.innerHTML = '';
  const menus = {
    admin: [
      { label: 'Overview & Analytics', fn: loadReportsView },
      { label: 'Mark / Edit Attendance', fn: loadMarkAttendanceView },
      { label: 'Manage Users', fn: loadUsersView },
      { label: 'Classes & Subjects', fn: loadClassesView },
      { label: 'System Settings', fn: loadSettingsView }
    ],
    teacher: [
      { label: 'Mark Daily Attendance', fn: loadMarkAttendanceView },
      { label: 'Reports & Alerts', fn: loadReportsView }
    ],
    student: [
      { label: 'My Attendance & Stats', fn: loadStudentView }
    ]
  };
  menus[currentUser.role].forEach((m, i) => {
    const btn = document.createElement('button');
    btn.className = `nav-btn ${i === 0 ? 'active' : ''}`;
    btn.textContent = m.label;
    btn.onclick = () => {
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      sidebar.classList.remove('open'); overlay.classList.add('hidden');
      m.fn();
    };
    nav.appendChild(btn);
  });
  menus[currentUser.role][0].fn();
}

function renderTrendChart(canvasId, trends) {
  const ctx = document.getElementById(canvasId);
  if (!ctx || typeof Chart === 'undefined') return;
  if (trendChart) trendChart.destroy();
  trendChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: trends.map(t => t.date.slice(5)),
      datasets: [
        { label: 'Present', data: trends.map(t => t.present), backgroundColor: '#16a34a', borderRadius: 6 },
        { label: 'Absent', data: trends.map(t => t.absent), backgroundColor: '#ef4444', borderRadius: 6 }
      ]
    },
    options: { responsive: true, plugins: { legend: { position: 'bottom' } }, scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } } }
  });
}

// --- TEACHER / ADMIN: Mark Daily Attendance ---
async function loadMarkAttendanceView() {
  pageTitle.textContent = 'Mark Daily Attendance';
  exportBtn.classList.add('hidden');
  const [classes, students] = await Promise.all([apiFetch('/classes'), apiFetch('/users?role=student')]);
  const today = new Date().toISOString().split('T')[0];

  contentArea.innerHTML = `
    <div class="card">
      <div class="grid-2">
        <div>
          <label>Class & Subject</label>
          <select id="att-class">${classes.map(c => `<option value="${c.id}">${c.class_name} — ${c.subject_name}</option>`).join('')}</select>
        </div>
        <div>
          <label>Date</label>
          <input type="date" id="att-date" value="${today}" />
        </div>
      </div>
      <div class="toolbar">
        <strong>${students.length} Students</strong>
        <div style="display:flex;gap:0.5rem;">
          <button type="button" id="all-present-btn" class="btn-secondary">Mark All Present</button>
          <button type="button" id="all-absent-btn" class="btn-secondary">Mark All Absent</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Roll ID</th><th>Student Name</th><th>Dept</th><th>Status</th></tr></thead>
          <tbody>
            ${students.map(s => `
              <tr>
                <td>${s.roll_or_emp_id || '-'}</td>
                <td><strong>${s.name}</strong></td>
                <td>${s.department || '-'}</td>
                <td>
                  <div class="toggle-group" data-student="${s.id}" data-status="Present">
                    <button type="button" class="toggle-btn present active">Present</button>
                    <button type="button" class="toggle-btn absent">Absent</button>
                  </div>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <button id="save-att-btn" class="btn-primary" style="margin-top:1.1rem;width:auto;">Save Attendance</button>
    </div>
  `;

  document.querySelectorAll('.toggle-group').forEach(grp => {
    grp.querySelectorAll('button').forEach(btn => {
      btn.onclick = () => {
        grp.querySelectorAll('button').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        grp.dataset.status = btn.classList.contains('present') ? 'Present' : 'Absent';
      };
    });
  });

  document.getElementById('all-present-btn').onclick = () => {
    document.querySelectorAll('.toggle-group').forEach(g => {
      g.dataset.status = 'Present';
      g.querySelector('.present').classList.add('active');
      g.querySelector('.absent').classList.remove('active');
    });
  };
  document.getElementById('all-absent-btn').onclick = () => {
    document.querySelectorAll('.toggle-group').forEach(g => {
      g.dataset.status = 'Absent';
      g.querySelector('.absent').classList.add('active');
      g.querySelector('.present').classList.remove('active');
    });
  };

  document.getElementById('save-att-btn').onclick = async () => {
    const records = Array.from(document.querySelectorAll('.toggle-group')).map(g => ({
      student_id: Number(g.dataset.student),
      status: g.dataset.status
    }));
    const res = await apiFetch('/attendance', {
      method: 'POST',
      body: JSON.stringify({
        class_id: Number(document.getElementById('att-class').value),
        date: document.getElementById('att-date').value,
        records
      })
    });
    showToast(res.message || res.error);
  };
}

// --- ADMIN / TEACHER: Analytics, Reports & Low Attendance ---
async function loadReportsView() {
  pageTitle.textContent = 'Overview & Attendance Analytics';
  exportBtn.classList.remove('hidden');
  const [rows, summary, trends] = await Promise.all([
    apiFetch('/attendance'), apiFetch('/attendance/summary'), apiFetch('/attendance/trends')
  ]);
  const presentTotal = rows.filter(r => r.status === 'Present').length;
  const overallRate = rows.length ? Math.round((presentTotal / rows.length) * 100) : 0;
  const lowList = summary.filter(s => s.total_classes > 0 && s.percentage < minThreshold);
  lastReportRows = rows;

  contentArea.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">Overall Attendance Rate</div><div class="kpi-value">${overallRate}%</div></div>
      <div class="kpi-card"><div class="kpi-label">Total Records Logged</div><div class="kpi-value">${rows.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">Low Attendance Alerts (&lt;${minThreshold}%)</div><div class="kpi-value" style="color:var(--danger);">${lowList.length}</div></div>
    </div>
    <div class="card">
      <h3>Recent Attendance Trend</h3>
      <canvas id="admin-trend-chart" height="90" style="margin-top:0.75rem;"></canvas>
    </div>
    ${lowList.length ? `
      <div class="alert-banner">
        <strong>Low Attendance Alert:</strong> ${lowList.length} student-subject record(s) are below ${minThreshold}% threshold.
      </div>
    ` : ''}
    <div class="card">
      <div class="grid-2">
        <input id="rep-search" placeholder="Search by student, roll ID, or subject..." />
        <select id="rep-status"><option value="">All Statuses</option><option value="Present">Present</option><option value="Absent">Absent</option></select>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Student</th><th>Subject</th><th>Status</th></tr></thead>
          <tbody id="rep-tbody"></tbody>
        </table>
      </div>
    </div>
  `;
  renderTrendChart('admin-trend-chart', trends);

  function render() {
    const q = document.getElementById('rep-search').value.toLowerCase();
    const st = document.getElementById('rep-status').value;
    const filtered = rows.filter(r => (!st || r.status === st) && (r.student_name.toLowerCase().includes(q) || r.subject_name.toLowerCase().includes(q)));
    lastReportRows = filtered;
    document.getElementById('rep-tbody').innerHTML = filtered.slice(0, 60).map(r => `
      <tr>
        <td>${r.date}</td>
        <td><strong>${r.student_name}</strong> (${r.roll_or_emp_id || '-'})</td>
        <td>${r.subject_name}</td>
        <td><span class="${r.status === 'Present' ? 'pill-present' : 'pill-absent'}">${r.status}</span></td>
      </tr>
    `).join('');
  }
  render();
  document.getElementById('rep-search').oninput = render;
  document.getElementById('rep-status').onchange = render;
}

// --- STUDENT DASHBOARD ---
async function loadStudentView() {
  pageTitle.textContent = 'My Attendance Dashboard';
  exportBtn.classList.add('hidden');
  const [rows, summary, b, trends] = await Promise.all([
    apiFetch('/attendance'), apiFetch('/attendance/summary'), apiFetch('/attendance/breakdown'), apiFetch('/attendance/trends')
  ]);
  const pct = (p, t) => (t ? `${Math.round((p / t) * 100)}%` : '0%');
  const lowAlerts = summary.filter(s => s.total_classes > 0 && s.percentage < minThreshold);

  contentArea.innerHTML = `
    ${lowAlerts.length ? `<div class="alert-banner"><strong>Action Needed:</strong> Attendance below ${minThreshold}% in ${lowAlerts.map(a => `${a.subject_name} (${a.percentage}%)`).join(', ')}.</div>` : ''}
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">Today (Daily)</div><div class="kpi-value">${pct(b.today_present || 0, b.today_total || 0)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Last 7 Days (Weekly)</div><div class="kpi-value">${pct(b.week_present || 0, b.week_total || 0)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Last 30 Days (Monthly)</div><div class="kpi-value">${pct(b.month_present || 0, b.month_total || 0)}</div></div>
    </div>
    <div class="card">
      <h3>My Attendance Trend</h3>
      <canvas id="stu-trend-chart" height="90" style="margin-top:0.75rem;"></canvas>
    </div>
    <div class="kpi-grid">
      ${summary.map(s => `
        <div class="kpi-card">
          <div class="kpi-label">${s.subject_name || 'Overall'}</div>
          <div class="kpi-value" style="color:${s.percentage < minThreshold ? 'var(--danger)' : 'var(--success)'};">${s.percentage}%</div>
          <div class="subtitle-sm">${s.present_count} / ${s.total_classes} classes attended</div>
        </div>
      `).join('')}
    </div>
    <div class="card">
      <h3>Attendance History</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Subject</th><th>Status</th></tr></thead>
          <tbody>
            ${rows.map(r => `<tr><td>${r.date}</td><td>${r.subject_name}</td><td><span class="${r.status === 'Present' ? 'pill-present' : 'pill-absent'}">${r.status}</span></td></tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
  renderTrendChart('stu-trend-chart', trends);
}

// --- ADMIN: Users CRUD ---
async function loadUsersView() {
  pageTitle.textContent = 'Manage Students & Teachers';
  exportBtn.classList.add('hidden');
  const users = await apiFetch('/users');
  contentArea.innerHTML = `
    <div class="card">
      <h3>Add / Update User</h3>
      <form id="u-form" class="grid-2" style="margin-top:0.75rem;">
        <input type="hidden" id="u-edit-id" />
        <input id="u-name" placeholder="Full Name" required />
        <input id="u-email" type="email" placeholder="Email" required />
        <input id="u-pass" type="password" placeholder="Password (new users)" />
        <select id="u-role"><option value="student">Student</option><option value="teacher">Teacher</option></select>
        <input id="u-dept" placeholder="Department" required />
        <input id="u-code" placeholder="Roll No / Emp ID" required />
        <button type="submit" class="btn-primary">Save User</button>
      </form>
    </div>
    <div class="card"><div class="table-wrap">
      <table><thead><tr><th>Name</th><th>Role</th><th>Email</th><th>ID</th><th>Action</th></tr></thead>
      <tbody>${users.map(u => `<tr><td><strong>${u.name}</strong></td><td>${u.role}</td><td>${u.email}</td><td>${u.roll_or_emp_id || '-'}</td><td>${u.role !== 'admin' ? `<button class="btn-danger" onclick="deleteUser(${u.id})">Delete</button>` : ''}</td></tr>`).join('')}</tbody>
      </table>
    </div></div>
  `;
  document.getElementById('u-form').onsubmit = async (e) => {
    e.preventDefault();
    await apiFetch('/users', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('u-name').value, email: document.getElementById('u-email').value,
        password: document.getElementById('u-pass').value, role: document.getElementById('u-role').value,
        department: document.getElementById('u-dept').value, roll_or_emp_id: document.getElementById('u-code').value
      })
    });
    showToast('User added.'); loadUsersView();
  };
}
window.deleteUser = async (id) => { await apiFetch(`/users/${id}`, { method: 'DELETE' }); showToast('User removed.'); loadUsersView(); };

// --- ADMIN: Classes ---
async function loadClassesView() {
  pageTitle.textContent = 'Classes & Subjects';
  exportBtn.classList.add('hidden');
  const [classes, teachers] = await Promise.all([apiFetch('/classes'), apiFetch('/users?role=teacher')]);
  contentArea.innerHTML = `
    <div class="card">
      <form id="c-form" class="grid-2">
        <input id="c-dept" placeholder="Department" required />
        <input id="c-name" placeholder="Class / Semester" required />
        <input id="c-sub" placeholder="Subject Name" required />
        <select id="c-tea"><option value="">Assign Teacher</option>${teachers.map(t => `<option value="${t.id}">${t.name}</option>`).join('')}</select>
        <button type="submit" class="btn-primary">Create Class</button>
      </form>
    </div>
    <div class="card"><div class="table-wrap">
      <table><thead><tr><th>Department</th><th>Class</th><th>Subject</th><th>Teacher</th></tr></thead>
      <tbody>${classes.map(c => `<tr><td>${c.department}</td><td>${c.class_name}</td><td><strong>${c.subject_name}</strong></td><td>${c.teacher_name || 'Unassigned'}</td></tr>`).join('')}</tbody>
      </table>
    </div></div>
  `;
  document.getElementById('c-form').onsubmit = async (e) => {
    e.preventDefault();
    await apiFetch('/classes', {
      method: 'POST',
      body: JSON.stringify({
        department: document.getElementById('c-dept').value, class_name: document.getElementById('c-name').value,
        subject_name: document.getElementById('c-sub').value, teacher_id: document.getElementById('c-tea').value || null
      })
    });
    showToast('Class created.'); loadClassesView();
  };
}

// --- ADMIN: Settings ---
async function loadSettingsView() {
  pageTitle.textContent = 'System Settings';
  exportBtn.classList.add('hidden');
  const s = await apiFetch('/settings');
  contentArea.innerHTML = `
    <div class="card" style="max-width:460px;">
      <form id="s-form">
        <label>Institution Name</label><input id="s-inst" value="${s.institution_name || ''}" required />
        <label>Low Attendance Threshold (%)</label><input id="s-min" type="number" value="${s.min_attendance_percent || 75}" required />
        <button type="submit" class="btn-primary">Save Settings</button>
      </form>
    </div>
  `;
  document.getElementById('s-form').onsubmit = async (e) => {
    e.preventDefault();
    const res = await apiFetch('/settings', { method: 'PUT', body: JSON.stringify({ institution_name: document.getElementById('s-inst').value, min_attendance_percent: document.getElementById('s-min').value }) });
    showToast(res.message || 'Saved');
  };
}

// Export CSV
exportBtn.onclick = () => {
  if (!lastReportRows.length) return;
  const csv = 'Date,Student,Roll ID,Class,Subject,Status\n' + lastReportRows.map(r => `${r.date},${r.student_name},${r.roll_or_emp_id || ''},${r.class_name},${r.subject_name},${r.status}`).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'attendance-report.csv'; a.click();
};

const savedToken = localStorage.getItem('att_token');
const savedUser = localStorage.getItem('att_user');
if (savedToken && savedUser) { authToken = savedToken; currentUser = JSON.parse(savedUser); initDashboard(); }