const express = require('express');
const pool = require('../config/db');
const requireAdmin = require('../middleware/requireAdmin');
const { getStaffMenus, isServiceCenterUser } = require('../middleware/staffMenuRights');

const router = express.Router();

async function initMemberRegistration() {
    await pool.query(`
        ALTER TABLE customers ADD COLUMN IF NOT EXISTS branch_id INTEGER REFERENCES branches(id) ON DELETE SET NULL;
        ALTER TABLE customers ADD COLUMN IF NOT EXISTS service_center_id INTEGER REFERENCES service_centers(id) ON DELETE SET NULL;
        CREATE INDEX IF NOT EXISTS customers_office_phone_idx ON customers (branch_id, service_center_id, phone_number);
        CREATE TABLE IF NOT EXISTS member_registration_details (
            request_id INTEGER PRIMARY KEY REFERENCES member_requests(id),
            submitted_by INTEGER NOT NULL REFERENCES users(id),
            first_name VARCHAR(100) NOT NULL,
            last_name VARCHAR(100) NOT NULL,
            mobile VARCHAR(10) NOT NULL,
            email VARCHAR(255) NOT NULL,
            address TEXT NOT NULL,
            customer_id INTEGER UNIQUE REFERENCES customers(id),
            decided_by INTEGER REFERENCES users(id),
            decided_at TIMESTAMPTZ,
            decision_note VARCHAR(500)
        );
    `);
}

function authorizeMenu(name) {
    return async (req, res, next) => {
        try {
            const menus = await getStaffMenus(req.user);
            if (menus && !menus.some(menu => menu.trim().toLowerCase() === name.toLowerCase())) {
                return res.status(403).json({ error: 'This action is outside your assigned menu rights.' });
            }
            next();
        } catch (error) {
            next(error);
        }
    };
}

function officeScope(user, alias) {
    if (user.role === 'Admin') return { sql: 'TRUE', values: [] };
    if (isServiceCenterUser(user)) return { sql: `${alias}.service_center_id = $1`, values: [user.service_center_id ?? null] };
    return { sql: `${alias}.branch_id = $1`, values: [user.branch_id ?? null] };
}

const isId = (value) => Number.isInteger(value) && value > 0 && value <= 2147483647;

router.post('/', authorizeMenu('Customer Registration Request'), async (req, res, next) => {
    const { first_name, last_name = '', mobile, email = '', address, request_key, branch_id } = req.body ?? {};
    if (typeof first_name !== 'string' || !first_name.trim() || first_name.trim().length > 100 ||
        typeof last_name !== 'string' || last_name.trim().length > 100 ||
        typeof mobile !== 'string' || !/^\d{10}$/.test(mobile) ||
        typeof email !== 'string' || email.length > 255 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
        typeof address !== 'string' || !address.trim() || address.trim().length > 2000 ||
        typeof request_key !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(request_key)) {
        return res.status(400).json({ error: 'Enter the applicant’s name, 10-digit mobile number, and address.' });
    }

    const centerUser = req.user.role !== 'Admin' && isServiceCenterUser(req.user);
    const centerId = centerUser ? req.user.service_center_id : null;
    let branchId = req.user.role === 'Admin' ? branch_id : req.user.branch_id;
    let client;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        if (centerUser) {
            const { rows: [center] } = await client.query('SELECT branch_id FROM service_centers WHERE id = $1 FOR SHARE', [centerId]);
            branchId = center?.branch_id;
        }
        if (!isId(branchId)) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'A valid branch assignment is required.' });
        }
        const number = `REG-${request_key.toLowerCase()}`;
        const name = [first_name.trim(), last_name.trim()].filter(Boolean).join(' ');
        const contact = [first_name.trim(), last_name.trim(), mobile, email.trim(), address.trim()];
        const { rows: [created] } = await client.query(`
            INSERT INTO member_requests (request_no, branch_id, service_center_id, member_name, record_type, request_type, created_by, status)
            VALUES ($1, $2, $3, $4, 'Registration', 'Customer Registration', $5, 'Pending')
            ON CONFLICT (request_no) DO NOTHING RETURNING id, request_no
        `, [number, branchId, centerId, name, req.user.username]);
        if (created) {
            await client.query(`
                INSERT INTO member_registration_details (request_id, submitted_by, first_name, last_name, mobile, email, address)
                VALUES ($1, $2, $3, $4, $5, $6, $7)
            `, [created.id, req.user.id, ...contact]);
        } else {
            const { rowCount } = await client.query(`
                SELECT 1 FROM member_requests r JOIN member_registration_details d ON d.request_id = r.id
                WHERE r.request_no = $1 AND r.branch_id = $2 AND r.service_center_id IS NOT DISTINCT FROM $3
                  AND d.submitted_by = $4 AND d.first_name = $5 AND d.last_name = $6
                  AND d.mobile = $7 AND d.email = $8 AND d.address = $9
            `, [number, branchId, centerId, req.user.id, ...contact]);
            if (!rowCount) {
                await client.query('ROLLBACK');
                return res.status(409).json({ error: 'This submission reference is already in use.' });
            }
        }
        await client.query('COMMIT');
        res.status(created ? 201 : 200).json({ request_no: number });
    } catch (error) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (error.code === '23503') return res.status(400).json({ error: 'The selected office is no longer available.' });
        next(error);
    } finally {
        client?.release();
    }
});

router.get('/', authorizeMenu('View Registration Request'), async (req, res, next) => {
    const { sql, values } = officeScope(req.user, 'r');
    const { status = 'Pending' } = req.query;
    if (!['Pending', 'Approved', 'Reject', 'All'].includes(status)) return res.status(400).json({ error: 'Select a valid status.' });
    try {
        const { rows } = await pool.query(`
            SELECT r.id, r.request_no, r.request_date::text, r.member_name, r.status, r.member_id,
                   b.name AS branch_name, s.name AS service_center_name, d.decision_note,
                   d.mobile, d.email, d.address
            FROM member_requests r JOIN member_registration_details d ON d.request_id = r.id
            LEFT JOIN branches b ON b.id = r.branch_id
            LEFT JOIN service_centers s ON s.id = r.service_center_id
            WHERE ${sql} AND ($${values.length + 1}::text = 'All' OR r.status = $${values.length + 1})
            ORDER BY r.id DESC LIMIT 200
        `, [...values, status]);
        res.json(rows);
    } catch (error) {
        next(error);
    }
});

router.patch('/:id/decision', requireAdmin, async (req, res, next) => {
    const id = Number(req.params.id);
    const { decision, note = '' } = req.body ?? {};
    if (!/^\d+$/.test(req.params.id) || !isId(id) || !['Approved', 'Reject'].includes(decision) ||
        typeof note !== 'string' || note.trim().length > 500 || (decision === 'Reject' && !note.trim())) {
        return res.status(400).json({ error: 'Select a valid decision and enter a reason for rejection.' });
    }
    let client;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        const { rows: [request] } = await client.query(`
            SELECT r.status, r.member_id, r.branch_id, r.service_center_id, d.first_name, d.last_name,
                   d.mobile, d.email, d.address, d.decision_note
            FROM member_requests r JOIN member_registration_details d ON d.request_id = r.id
            WHERE r.id = $1 FOR UPDATE OF r
        `, [id]);
        if (!request || (request.status !== 'Pending' && (request.status !== decision || request.decision_note !== note.trim()))) {
            await client.query('ROLLBACK');
            return res.status(409).json({ error: 'The registration is unavailable or already decided.' });
        }
        if (request.status !== 'Pending') {
            await client.query('COMMIT');
            return res.json({ status: request.status, member_id: request.member_id });
        }

        let memberId = null;
        let customerId = null;
        if (decision === 'Approved') {
            if (!request.branch_id) {
                await client.query('ROLLBACK');
                return res.status(409).json({ error: 'The registration no longer has an assigned branch.' });
            }
            memberId = `VER-REG-${id}`;
            const { rows: [customer] } = await client.query(`
                INSERT INTO customers (cif_number, first_name, last_name, phone_number, email, address, branch_id, service_center_id)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id
            `, [memberId, request.first_name, request.last_name, request.mobile, request.email, request.address,
                request.branch_id, request.service_center_id]);
            customerId = customer.id;
        }
        await client.query('UPDATE member_requests SET status = $2, member_id = $3 WHERE id = $1', [id, decision, memberId]);
        await client.query(`
            UPDATE member_registration_details SET customer_id = $2, decided_by = $3,
                decided_at = CURRENT_TIMESTAMP, decision_note = $4 WHERE request_id = $1
        `, [id, customerId, req.user.id, note.trim()]);
        await client.query('COMMIT');
        res.json({ status: decision, member_id: memberId });
    } catch (error) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        next(error);
    } finally {
        client?.release();
    }
});

router.get('/customers', authorizeMenu('View Customer Enrollment'), async (req, res, next) => {
    const query = req.query.search;
    if (typeof query !== 'string' || !query.trim() || query.trim().length > 100) {
        return res.status(400).json({ error: 'Enter a member ID or mobile number.' });
    }
    const { sql, values } = officeScope(req.user, 'c');
    const field = `$${values.length + 1}`;
    try {
        const { rows } = await pool.query(`
            SELECT c.id, c.cif_number, c.first_name, c.last_name, b.name AS branch_name,
                   s.name AS service_center_name, c.created_at::date::text AS enrollment_date
            FROM customers c LEFT JOIN branches b ON b.id = c.branch_id
            LEFT JOIN service_centers s ON s.id = c.service_center_id
            WHERE ${sql} AND (c.cif_number = UPPER(${field}) OR c.phone_number = ${field})
            ORDER BY c.id DESC LIMIT 30
        `, [...values, query.trim()]);
        res.json(rows);
    } catch (error) {
        next(error);
    }
});

module.exports = { router, initMemberRegistration };
