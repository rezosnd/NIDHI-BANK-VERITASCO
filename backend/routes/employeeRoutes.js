const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const bcrypt = require('bcrypt');
const requireAdmin = require('../middleware/requireAdmin');

router.use(requireAdmin);

router.get('/', async (req, res, next) => {
    try {
        const { rows } = await pool.query(`
            SELECT u.id, u.username, u.contact_name, u.email, u.mobile_no, u.role,
                   u.is_active IS DISTINCT FROM FALSE AS is_active, b.name AS branch_name
            FROM users u LEFT JOIN branches b ON b.id = u.branch_id
            WHERE u.role <> 'Admin' AND u.role NOT ILIKE '%service%center%'
              AND u.service_center_id IS NULL
            ORDER BY u.contact_name NULLS LAST, u.username, u.id
        `);
        res.json(rows);
    } catch (error) {
        next(error);
    }
});

router.patch('/:id', async (req, res, next) => {
    const id = Number(req.params.id);
    const { contact_name, email, mobile_no, is_active } = req.body ?? {};
    if (!/^\d+$/.test(req.params.id) || !Number.isInteger(id) || id <= 0 || id > 2147483647 ||
        typeof contact_name !== 'string' || !contact_name.trim() || contact_name.length > 255 ||
        typeof email !== 'string' || email.length > 255 ||
        typeof mobile_no !== 'string' || mobile_no.length > 255 || typeof is_active !== 'boolean') {
        return res.status(400).json({ error: 'Enter valid employee details.' });
    }

    try {
        const { rowCount } = await pool.query(`
            UPDATE users SET contact_name = $2, email = $3, mobile_no = $4, is_active = $5
            WHERE id = $1 AND role <> 'Admin' AND role NOT ILIKE '%service%center%'
              AND service_center_id IS NULL
        `, [id, contact_name.trim(), email.trim(), mobile_no.trim(), is_active]);
        if (!rowCount) return res.status(404).json({ error: 'Employee not found.' });
        res.sendStatus(204);
    } catch (error) {
        next(error);
    }
});

// Helper to hash passwords using bcrypt
async function hashPassword(password) {
    return await bcrypt.hash(password, 12);
}

// POST /api/employees - create a new employee
router.post('/', async (req, res) => {
    try {
        const {
            role, branch_id, state, contact_name, dob, blood_group,
            mobile_no, phone_no, email, address, pin_code, username, password
        } = req.body;

        if (!role || !branch_id || !contact_name || !mobile_no || !username || !password) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        const designation = await pool.query(
            "SELECT 1 FROM designations WHERE name = $1 AND status = 'Active' AND lower(name) <> 'admin'",
            [role]
        );
        if (!designation.rowCount) {
            return res.status(400).json({ error: 'Select an active employee designation.' });
        }

        // Check if username already exists
        const userExists = await pool.query("SELECT id FROM users WHERE username = $1", [username]);
        if (userExists.rows.length > 0) {
            return res.status(400).json({ error: 'Username already exists. Please choose a different one.' });
        }

        const hashed = await hashPassword(password);

        const result = await pool.query(
            `INSERT INTO users (
                role, branch_id, state, contact_name, dob, blood_group,
                mobile_no, phone_no, email, address, pin_code, username, password_hash
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
            [role, parseInt(branch_id), state, contact_name, dob, blood_group, mobile_no, phone_no, email, address, pin_code, username, hashed]
        );

        res.json({ success: true, message: 'Employee created successfully', id: result.rows[0].id });
    } catch (error) {
        console.error('Error creating employee:', error);
        res.status(500).json({ error: 'Internal server error while creating employee' });
    }
});

module.exports = router;
