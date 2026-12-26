require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('./database');

const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'smart_attendance_secret_change_in_prod';

app.use(cors());
app.use(express.json());

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access denied' });
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid or expired token' });
    req.user = user;
    next();
  });
}

function authorizeRoles(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
}

// Public Login
app.post('/api/login', (req, res) => {
  const { email, password, role } = req.body;
  db.get(`SELECT * FROM users WHERE email = ?`, [email], (err, user) => {
    if (err || !user) return res.status(401).json({ error: 'Account not found. Try registering first.' });
    if (role && user.role !== role) {
      return res.status(403).json({ error: `This account is registered as "${user.role}", not "${role}".` });
    }
    if (!bcrypt.compareSync(password, user.password)) {
      return res.status(401).json({ error: 'Incorrect password.' });
    }
    const token = jwt.sign({ id: user.id, role: user.role, name: user.name }, JWT_SECRET, { expiresIn: '12h' });
    res.json({
      token,
      user: { id: user.id, name: user.name, email: user.email, role: user.role, department: user.department, roll_or_emp_id: user.roll_or_emp_id }
    });
  });
});

// Public Register (Student & Teacher Sign Up)
app.post('/api/register', (req, res) => {
  const { name, email, password, role, department, roll_or_emp_id } = req.body;
  if (!['student', 'teacher'].includes(role)) {
    return res.status(400).json({ error: 'Self-registration is allowed for Students and Teachers only.' });
  }
  const hash = bcrypt.hashSync(password, 10);
  db.run(
    `INSERT INTO users (name, email, password, role, department, roll_or_emp_id) VALUES (?, ?, ?, ?, ?, ?)`,
    [name, email, hash, role, department, roll_or_emp_id],
    function (err) {
      if (err) return res.status(400).json({ error: 'Email already registered.' });
      const token = jwt.sign({ id: this.lastID, role, name }, JWT_SECRET, { expiresIn: '12h' });
      res.status(201).json({
        token,
        user: { id: this.lastID, name, email, role, department, roll_or_emp_id }
      });
    }
  );
});

// Users CRUD
app.get('/api/users', authenticateToken, authorizeRoles('admin', 'teacher'), (req, res) => {
  const role = req.query.role;
  const query = role
    ? `SELECT id, name, email, role, department, roll_or_emp_id FROM users WHERE role = ? ORDER BY name`
    : `SELECT id, name, email, role, department, roll_or_emp_id FROM users ORDER BY role, name`;
  db.all(query, role ? [role] : [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.post('/api/users', authenticateToken, authorizeRoles('admin'), (req, res) => {
  const { name, email, password, role, department, roll_or_emp_id } = req.body;
  const hash = bcrypt.hashSync(password || '123456', 10);
  db.run(
    `INSERT INTO users (name, email, password, role, department, roll_or_emp_id) VALUES (?, ?, ?, ?, ?, ?)`,
    [name, email, hash, role, department, roll_or_emp_id],
    function (err) {
      if (err) return res.status(400).json({ error: 'Email already exists.' });
      res.status(201).json({ id: this.lastID });
    }
  );
});

app.put('/api/users/:id', authenticateToken, authorizeRoles('admin'), (req, res) => {
  const { name, email, department, roll_or_emp_id } = req.body;
  db.run(
    `UPDATE users SET name = ?, email = ?, department = ?, roll_or_emp_id = ? WHERE id = ?`,
    [name, email, department, roll_or_emp_id, req.params.id],
    function (err) {
      if (err) return res.status(400).json({ error: err.message });
      res.json({ updated: this.changes });
    }
  );
});

app.delete('/api/users/:id', authenticateToken, authorizeRoles('admin'), (req, res) => {
  db.run(`DELETE FROM users WHERE id = ?`, [req.params.id], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ deleted: this.changes });
  });
});

// Classes
app.get('/api/classes', authenticateToken, (req, res) => {
  let sql = `SELECT c.*, u.name AS teacher_name FROM classes c LEFT JOIN users u ON c.teacher_id = u.id`;
  const params = [];
  if (req.user.role === 'teacher') {
    sql += ` WHERE c.teacher_id = ?`;
    params.push(req.user.id);
  }
  db.all(sql, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.post('/api/classes', authenticateToken, authorizeRoles('admin'), (req, res) => {
  const { department, class_name, subject_name, teacher_id } = req.body;
  db.run(
    `INSERT INTO classes (department, class_name, subject_name, teacher_id) VALUES (?, ?, ?, ?)`,
    [department, class_name, subject_name, teacher_id || null],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      res.status(201).json({ id: this.lastID });
    }
  );
});

// Attendance Marking & Retrieval
app.post('/api/attendance', authenticateToken, authorizeRoles('teacher', 'admin'), (req, res) => {
  const { class_id, date, records } = req.body;
  const stmt = db.prepare(
    `INSERT INTO attendance (student_id, class_id, date, status, marked_by)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(student_id, class_id, date) DO UPDATE SET status = excluded.status`
  );
  db.serialize(() => {
    records.forEach((r) => stmt.run(r.student_id, class_id, date, r.status, req.user.id));
    stmt.finalize();
    res.json({ message: `Saved attendance for ${records.length} students on ${date}.` });
  });
});

app.get('/api/attendance', authenticateToken, (req, res) => {
  const { class_id, date } = req.query;
  let sql = `
    SELECT a.id, a.student_id, a.class_id, a.date, a.status, u.name AS student_name, u.roll_or_emp_id, c.class_name, c.subject_name
    FROM attendance a
    JOIN users u ON a.student_id = u.id
    JOIN classes c ON a.class_id = c.id
    WHERE 1=1
  `;
  const params = [];
  if (req.user.role === 'student') { sql += ` AND a.student_id = ?`; params.push(req.user.id); }
  if (class_id) { sql += ` AND a.class_id = ?`; params.push(class_id); }
  if (date) { sql += ` AND a.date = ?`; params.push(date); }
  sql += ` ORDER BY a.date DESC, u.name ASC`;
  db.all(sql, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.get('/api/attendance/summary', authenticateToken, (req, res) => {
  const sql = `
    SELECT u.id AS student_id, u.name, u.roll_or_emp_id, c.subject_name,
      COUNT(a.id) AS total_classes,
      SUM(CASE WHEN a.status = 'Present' THEN 1 ELSE 0 END) AS present_count
    FROM users u
    LEFT JOIN attendance a ON u.id = a.student_id
    LEFT JOIN classes c ON a.class_id = c.id
    WHERE u.role = 'student'
    ${req.user.role === 'student' ? 'AND u.id = ?' : ''}
    GROUP BY u.id, c.id
  `;
  db.all(sql, req.user.role === 'student' ? [req.user.id] : [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows.map(r => ({ ...r, percentage: r.total_classes ? Math.round((r.present_count / r.total_classes) * 100) : 0 })));
  });
});

app.get('/api/attendance/trends', authenticateToken, (req, res) => {
  const sql = `
    SELECT date,
      SUM(CASE WHEN status = 'Present' THEN 1 ELSE 0 END) AS present,
      SUM(CASE WHEN status = 'Absent' THEN 1 ELSE 0 END) AS absent
    FROM attendance
    ${req.user.role === 'student' ? 'WHERE student_id = ?' : ''}
    GROUP BY date ORDER BY date ASC LIMIT 10
  `;
  db.all(sql, req.user.role === 'student' ? [req.user.id] : [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.get('/api/attendance/breakdown', authenticateToken, (req, res) => {
  const sql = `
    SELECT
      SUM(CASE WHEN date = date('now') AND status = 'Present' THEN 1 ELSE 0 END) AS today_present,
      SUM(CASE WHEN date = date('now') THEN 1 ELSE 0 END) AS today_total,
      SUM(CASE WHEN date >= date('now', '-7 days') AND status = 'Present' THEN 1 ELSE 0 END) AS week_present,
      SUM(CASE WHEN date >= date('now', '-7 days') THEN 1 ELSE 0 END) AS week_total,
      SUM(CASE WHEN date >= date('now', '-30 days') AND status = 'Present' THEN 1 ELSE 0 END) AS month_present,
      SUM(CASE WHEN date >= date('now', '-30 days') THEN 1 ELSE 0 END) AS month_total
    FROM attendance WHERE student_id = ?
  `;
  db.get(sql, [req.user.id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(row || {});
  });
});

// Settings
app.get('/api/settings', authenticateToken, (req, res) => {
  db.get(`SELECT * FROM settings WHERE id = 1`, [], (err, row) => res.json(row || { institution_name: 'Smart Attendance', min_attendance_percent: 75 }));
});
app.put('/api/settings', authenticateToken, authorizeRoles('admin'), (req, res) => {
  const { institution_name, min_attendance_percent } = req.body;
  db.run(`UPDATE settings SET institution_name = ?, min_attendance_percent = ? WHERE id = 1`, [institution_name, Number(min_attendance_percent)], () => {
    res.json({ message: 'Settings saved successfully.' });
  });
});

app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));