const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const bcrypt = require('bcryptjs');

const dbPath = path.resolve(__dirname, 'attendance.db');
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) console.error('Database connection error:', err.message);
  else console.log('Connected to SQLite database.');
});

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT CHECK(role IN ('admin', 'teacher', 'student')) NOT NULL,
    department TEXT,
    roll_or_emp_id TEXT
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS classes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    department TEXT NOT NULL,
    class_name TEXT NOT NULL,
    subject_name TEXT NOT NULL,
    teacher_id INTEGER,
    FOREIGN KEY (teacher_id) REFERENCES users(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    class_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    status TEXT CHECK(status IN ('Present', 'Absent')) NOT NULL,
    marked_by INTEGER,
    UNIQUE(student_id, class_id, date),
    FOREIGN KEY (student_id) REFERENCES users(id),
    FOREIGN KEY (class_id) REFERENCES classes(id)
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    institution_name TEXT DEFAULT 'Dr. B. C. Roy Engineering College',
    min_attendance_percent INTEGER DEFAULT 75
  )`);

  db.run(`INSERT OR IGNORE INTO settings (id, institution_name, min_attendance_percent) VALUES (1, 'Dr. B. C. Roy Engineering College', 75)`);

  // Seed default accounts + realistic sample data if DB is empty
  db.get(`SELECT COUNT(*) AS cnt FROM users`, [], (err, row) => {
    if (err || row.cnt > 0) return;

    const pass = bcrypt.hashSync('123456', 10);
    const adminPass = bcrypt.hashSync('admin123', 10);

    db.run(`INSERT INTO users (name, email, password, role, department, roll_or_emp_id) VALUES
      ('System Admin', 'admin@college.edu', ?, 'admin', 'Administration', 'ADM-001'),
      ('Prof. Ananya Roy', 'ananya@college.edu', ?, 'teacher', 'CSD', 'FAC-101'),
      ('Prof. Rajesh Das', 'rajesh@college.edu', ?, 'teacher', 'CSD', 'FAC-102'),
      ('Taniska Kumari', 'taniska@college.edu', ?, 'student', 'CSD', 'CSD-2024-01'),
      ('Rohan Verma', 'rohan@college.edu', ?, 'student', 'CSD', 'CSD-2024-02'),
      ('Priya Singh', 'priya@college.edu', ?, 'student', 'CSD', 'CSD-2024-03'),
      ('Amit Sharma', 'amit@college.edu', ?, 'student', 'CSD', 'CSD-2024-04'),
      ('Sneha Paul', 'sneha@college.edu', ?, 'student', 'CSD', 'CSD-2024-05')`,
      [adminPass, pass, pass, pass, pass, pass, pass, pass],
      () => {
        db.run(`INSERT INTO classes (department, class_name, subject_name, teacher_id) VALUES
          ('CSD', '3rd Year - 5th Sem', 'Database Management Systems', 2),
          ('CSD', '3rd Year - 5th Sem', 'Web Technology & UI Design', 2),
          ('CSD', '3rd Year - 5th Sem', 'Software Engineering', 3)`,
          () => {
            // Seed last 7 days of attendance so charts & percentages work immediately
            const statuses = ['Present', 'Present', 'Present', 'Absent', 'Present'];
            const stmt = db.prepare(`INSERT OR IGNORE INTO attendance (student_id, class_id, date, status, marked_by) VALUES (?, ?, ?, ?, ?)`);
            for (let d = 0; d < 7; d++) {
              const dt = new Date();
              dt.setDate(dt.getDate() - d);
              const dateStr = dt.toISOString().split('T')[0];
              for (let studentId = 4; studentId <= 8; studentId++) {
                for (let classId = 1; classId <= 3; classId++) {
                  const st = (studentId === 7 && d % 2 === 0) ? 'Absent' : statuses[(studentId + classId + d) % statuses.length];
                  stmt.run(studentId, classId, dateStr, st, classId === 3 ? 3 : 2);
                }
              }
            }
            stmt.finalize();
            console.log('Sample users, classes & 7 days of attendance seeded!');
          }
        );
      }
    );
  });
});

module.exports = db;