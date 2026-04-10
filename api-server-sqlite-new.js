const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const Database = require('better-sqlite3');
const path = require('path');

const app = express();
const PORT = 3000;

app.use(cors());
app.use(bodyParser.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname)));

const db = new Database('maslas_loan_system.db');

// ===== 初始化数据库 =====
function initDatabase() {
    // 报单表（新版）
    db.exec(`
        CREATE TABLE IF NOT EXISTS loan_applications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id TEXT UNIQUE NOT NULL,
            dealer_name TEXT,
            name TEXT NOT NULL,
            phone TEXT NOT NULL,
            id_card TEXT NOT NULL,
            salesperson TEXT NOT NULL,
            staff_id TEXT,
            car_brand TEXT NOT NULL,
            car_model TEXT NOT NULL,
            car_color TEXT,
            car_price REAL NOT NULL,
            down_payment REAL NOT NULL,
            down_ratio INTEGER,
            loan_amount REAL NOT NULL,
            loan_term INTEGER NOT NULL,
            has_gps TEXT DEFAULT 'yes',
            has_mortgage TEXT DEFAULT 'yes',
            notes TEXT,
            reg_cert_photos TEXT,
            person_car_photos TEXT,
            submit_time TEXT NOT NULL,
            status TEXT DEFAULT 'pending',
            risk_level TEXT,
            remarks TEXT,
            approval_time TEXT,
            approver TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // 员工表
    db.exec(`
        CREATE TABLE IF NOT EXISTS staff (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            staff_id TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            phone TEXT,
            status TEXT DEFAULT 'active',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // 业务员表
    db.exec(`
        CREATE TABLE IF NOT EXISTS salespersons (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            phone TEXT UNIQUE NOT NULL,
            status TEXT DEFAULT 'active',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // 审批日志表
    db.exec(`
        CREATE TABLE IF NOT EXISTS approval_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id TEXT NOT NULL,
            action TEXT NOT NULL,
            operator TEXT NOT NULL,
            remarks TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // 通知表
    db.exec(`
        CREATE TABLE IF NOT EXISTS notifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id TEXT NOT NULL,
            recipient TEXT NOT NULL,
            type TEXT NOT NULL,
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            is_read INTEGER DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    `);

    db.exec(`
        CREATE INDEX IF NOT EXISTS idx_order_id ON loan_applications(order_id);
        CREATE INDEX IF NOT EXISTS idx_staff ON loan_applications(staff_id);
        CREATE INDEX IF NOT EXISTS idx_status ON loan_applications(status);
        CREATE INDEX IF NOT EXISTS idx_submit_time ON loan_applications(submit_time);
    `);

    // 插入初始员工（DQYD003起）
    const staffInit = ['DQYD003','DQYD004','DQYD005','DQYD006','DQYD007','DQYD008','DQYD009','DQYD010'];
    const insertStaff = db.prepare('INSERT OR IGNORE INTO staff (staff_id, name) VALUES (?, ?)');
    staffInit.forEach((sid, i) => insertStaff.run(sid, '员工' + (i+3)));

    console.log('✅ 数据库初始化完成（新版）');
}

initDatabase();

// ===== API路由 =====

// 1. 提交报单
app.post('/api/loan-application', (req, res) => {
    try {
        const data = req.body;
        const stmt = db.prepare(`
            INSERT INTO loan_applications (
                order_id, dealer_name, name, phone, id_card, salesperson, staff_id,
                car_brand, car_model, car_color, car_price,
                down_payment, down_ratio, loan_amount, loan_term,
                has_gps, has_mortgage, notes,
                reg_cert_photos, person_car_photos,
                submit_time, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
        `);
        stmt.run(
            data.orderId, data.dealerName, data.name, data.phone, data.idCard,
            data.salesperson, data.staffId,
            data.carBrand, data.carModel, data.carColor || '',
            parseFloat(data.carPrice) || 0,
            parseFloat(data.downPayment) || 0,
            parseInt(data.downRatio) || 0,
            parseFloat(data.loanAmount) || 0,
            parseInt(data.loanTerm) || 0,
            data.hasGPS || 'yes',
            data.hasMortgage || 'yes',
            data.notes || '',
            JSON.stringify(data.regCertPhotos || []),
            JSON.stringify(data.personCarPhotos || []),
            new Date().toISOString()
        );
        res.json({ success: true, message: '报单提交成功', orderId: data.orderId });
    } catch (err) {
        console.error('提交报单失败:', err);
        res.status(500).json({ success: false, message: '提交失败: ' + err.message });
    }
});

// 2. 获取我的报单
app.get('/api/my-orders', (req, res) => {
    try {
        const { salesperson, staffId } = req.query;
        let orders;
        if (staffId) {
            orders = db.prepare('SELECT * FROM loan_applications WHERE staff_id = ? ORDER BY submit_time DESC').all(staffId);
        } else if (salesperson) {
            orders = db.prepare('SELECT * FROM loan_applications WHERE salesperson = ? ORDER BY submit_time DESC').all(salesperson);
        } else {
            orders = db.prepare('SELECT * FROM loan_applications ORDER BY submit_time DESC LIMIT 50').all();
        }
        res.json({ success: true, orders });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 3. 获取所有报单
app.get('/api/all-orders', (req, res) => {
    try {
        const orders = db.prepare('SELECT * FROM loan_applications ORDER BY submit_time DESC').all();
        res.json({ success: true, orders });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 4. 统计数据
app.get('/api/statistics', (req, res) => {
    try {
        const today = new Date().toISOString().split('T')[0];
        const r = db.prepare(`
            SELECT
                COUNT(*) as total,
                SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) as pending,
                SUM(CASE WHEN status='approved' THEN 1 ELSE 0 END) as approved,
                SUM(CASE WHEN status='rejected' THEN 1 ELSE 0 END) as rejected,
                SUM(CASE WHEN DATE(submit_time)=? THEN 1 ELSE 0 END) as today
            FROM loan_applications
        `).get();
        res.json({
            success: true,
            statistics: {
                today: r.today || 0,
                pending: r.pending || 0,
                approved: r.approved || 0,
                rejected: r.rejected || 0,
                total: r.total || 0
            }
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 5. 审批报单
app.post('/api/approve-order', (req, res) => {
    try {
        const { orderId, status, riskLevel, remarks, approver } = req.body;
        db.prepare(`UPDATE loan_applications SET status=?, risk_level=?, remarks=?, approver=?, approval_time=? WHERE order_id=?`)
            .run(status, riskLevel||'low', remarks||'', approver||'管理员', new Date().toISOString(), orderId);
        db.prepare('INSERT INTO approval_logs (order_id, action, operator, remarks) VALUES (?,?,?,?)')
            .run(orderId, status, approver||'管理员', remarks||'');
        res.json({ success: true, message: '审批成功' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 6. 删除报单
app.post('/api/delete-order', (req, res) => {
    try {
        const { orderId, operator } = req.body;
        db.prepare('DELETE FROM loan_applications WHERE order_id = ?').run(orderId);
        db.prepare('INSERT INTO approval_logs (order_id, action, operator, remarks) VALUES (?,?,?,?)')
            .run(orderId, 'deleted', operator||'管理员', '删除报单');
        res.json({ success: true, message: '删除成功' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 7. 获取报单详情
app.get('/api/order/:orderId', (req, res) => {
    try {
        const order = db.prepare('SELECT * FROM loan_applications WHERE order_id = ?').get(req.params.orderId);
        if (!order) return res.status(404).json({ success: false, message: '报单不存在' });
        res.json({ success: true, order });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ===== 员工管理 API =====

// 8. 获取所有员工
app.get('/api/staff', (req, res) => {
    try {
        const staff = db.prepare('SELECT * FROM staff ORDER BY staff_id ASC').all();
        res.json({ success: true, staff });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 9. 添加员工
app.post('/api/staff', (req, res) => {
    try {
        const { staffId, name, phone } = req.body;
        if (!staffId || !name) return res.status(400).json({ success: false, message: '员工号和姓名必填' });
        db.prepare('INSERT INTO staff (staff_id, name, phone) VALUES (?, ?, ?)').run(staffId, name, phone||'');
        res.json({ success: true, message: '员工添加成功' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 10. 删除员工
app.post('/api/staff/delete', (req, res) => {
    try {
        const { staffId } = req.body;
        if (!staffId) return res.status(400).json({ success: false, message: '员工号必填' });
        if (staffId === 'DQYD001' || staffId === 'DQYD002') {
            return res.status(400).json({ success: false, message: '系统管理员不可删除' });
        }
        db.prepare('DELETE FROM staff WHERE staff_id = ?').run(staffId);
        res.json({ success: true, message: '删除成功' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// 11. 获取下一个员工号
app.get('/api/staff/next-id', (req, res) => {
    try {
        const last = db.prepare('SELECT staff_id FROM staff ORDER BY staff_id DESC LIMIT 1').get();
        let nextNum = 3;
        if (last) {
            const match = last.staff_id.match(/DQYD(\d+)/);
            if (match) nextNum = parseInt(match[1]) + 1;
        }
        const nextId = 'DQYD' + String(nextNum).padStart(3, '0');
        res.json({ success: true, nextId });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.listen(PORT, () => {
    console.log('🚀 大秦易购API服务器已启动 - 端口 ' + PORT);
});
