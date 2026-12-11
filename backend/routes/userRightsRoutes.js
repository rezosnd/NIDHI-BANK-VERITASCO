const express = require('express');
const router = express.Router();
const pool = require('../config/db');
const authorizeAdmin = require('../middleware/requireAdmin');
const { getStaffMenus, isServiceCenterUser } = require('../middleware/staffMenuRights');

router.get('/my-menu-rights', async (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store').json({ menus: await getStaffMenus(req.user) });
    } catch (error) {
        next(error);
    }
});

// ==========================================
// Designations API
// ==========================================

router.get('/designations', async (req, res) => {
    try {
        const result = await pool.query('SELECT * FROM designations ORDER BY COALESCE(parent_id, 0) ASC, id ASC');
        res.json(result.rows);
    } catch (err) {
        console.error('Error fetching designations:', err);
        res.status(500).json({ error: 'Failed to fetch designations' });
    }
});

router.post('/designations', authorizeAdmin, async (req, res) => {
    const { name, parent_id, status, no_of_employee } = req.body;
    if (!name) return res.status(400).json({ error: 'Designation name is required' });
    
    try {
        const result = await pool.query(
            'INSERT INTO designations (name, parent_id, status, no_of_employee) VALUES ($1, $2, $3, $4) RETURNING *',
            [name, parent_id || null, status || 'Active', no_of_employee || 0]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') {
            return res.status(400).json({ error: 'Designation already exists' });
        }
        console.error('Error creating designation:', err);
        res.status(500).json({ error: 'Failed to create designation' });
    }
});

router.put('/designations/:id', authorizeAdmin, async (req, res) => {
    const { id } = req.params;
    const { name, parent_id, status, no_of_employee } = req.body;
    
    try {
        const oldResult = await pool.query('SELECT * FROM designations WHERE id = $1', [id]);
        if (oldResult.rows.length === 0) return res.status(404).json({ error: 'Designation not found' });

        // Prevent self-referencing parent
        if (parseInt(parent_id) === parseInt(id)) {
            return res.status(400).json({ error: 'A designation cannot be its own parent' });
        }

        const result = await pool.query(
            'UPDATE designations SET name = $1, parent_id = $2, status = $3, no_of_employee = $4 WHERE id = $5 RETURNING *',
            [name, parent_id || null, status, no_of_employee || 0, id]
        );
        res.json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') {
            return res.status(400).json({ error: 'Designation name already exists' });
        }
        console.error('Error updating designation:', err);
        res.status(500).json({ error: 'Failed to update designation' });
    }
});

router.delete('/designations/:id', authorizeAdmin, async (req, res) => {
    const { id } = req.params;
    try {
        const oldResult = await pool.query('SELECT * FROM designations WHERE id = $1', [id]);
        if (oldResult.rows.length === 0) return res.status(404).json({ error: 'Designation not found' });

        // Check if it has children
        const childrenResult = await pool.query('SELECT * FROM designations WHERE parent_id = $1', [id]);
        if (childrenResult.rows.length > 0) {
            return res.status(400).json({ error: 'Cannot delete designation with sub-designations. Reassign them first.' });
        }

        await pool.query('DELETE FROM designations WHERE id = $1', [id]);
        res.json({ message: 'Designation deleted successfully' });
    } catch (err) {
        console.error('Error deleting designation:', err);
        res.status(500).json({ error: 'Failed to delete designation' });
    }
});

// Designation Menu Rights API
router.get('/designation-menu-rights/:designationId', authorizeAdmin, async (req, res) => {
    try {
        const { designationId } = req.params;
        const result = await pool.query('SELECT menu_name FROM designation_menu_rights WHERE designation_id = $1', [designationId]);
        res.json(result.rows.map(row => row.menu_name));
    } catch (err) {
        console.error('Error fetching menu rights:', err);
        res.status(500).json({ error: 'Failed to fetch menu rights' });
    }
});

router.post('/designation-menu-rights/:designationId', authorizeAdmin, async (req, res) => {
    const { designationId } = req.params;
    const { menus } = req.body; 
    
    if (!Array.isArray(menus)) {
        return res.status(400).json({ error: 'Menus must be an array of menu names' });
    }

    try {
        await pool.query('BEGIN');
        
        await pool.query('DELETE FROM designation_menu_rights WHERE designation_id = $1', [designationId]);
        
        if (menus.length > 0) {
            const values = [];
            const placeholders = [];
            let i = 1;
            
            for (const menu of menus) {
                placeholders.push(`($1, $${i + 1})`);
                values.push(menu);
                i++;
            }
            
            const query = `INSERT INTO designation_menu_rights (designation_id, menu_name) VALUES ${placeholders.join(', ')}`;
            await pool.query(query, [designationId, ...values]);
        }
        
        await pool.query('COMMIT');
        res.json({ message: 'Menu rights updated successfully' });
    } catch (err) {
        await pool.query('ROLLBACK');
        console.error('Error updating menu rights:', err);
        res.status(500).json({ error: 'Failed to update menu rights' });
    }
});

// ============================================================
// Service Center User Rights API
// ============================================================

router.get('/sc-users', authorizeAdmin, async (req, res) => {
    try {
        const { service_center_id } = req.query;
        let query = `SELECT u.id, u.username, u.contact_name, u.role, u.service_center_id, u.is_active
                     FROM users u
                     WHERE u.role <> 'Admin' AND (u.role ILIKE '%service%center%' OR u.service_center_id IS NOT NULL)`;
        const params = [];
        if (service_center_id && service_center_id !== '0') {
            params.push(parseInt(service_center_id));
            query += ` AND u.service_center_id = $${params.length}`;
        }
        query += ` ORDER BY COALESCE(u.contact_name, u.username)`;
        const { rows } = await pool.query(query, params);
        res.json(rows);
    } catch (err) {
        console.error('Error fetching SC users:', err);
        res.status(500).json({ error: 'Failed to fetch service center users' });
    }
});

// ============================================================
// Branch User Rights API
// ============================================================

router.get('/branch-users', authorizeAdmin, async (req, res) => {
    try {
        const { branch_id, designation_id } = req.query;
        let query = `SELECT u.id, u.username, u.contact_name, u.role, u.branch_id, u.is_active FROM users u
                     WHERE u.role NOT ILIKE '%service%center%' AND u.role <> 'Admin' AND u.service_center_id IS NULL`;
        const params = [];
        if (branch_id && branch_id !== '0') {
            params.push(parseInt(branch_id));
            query += ` AND u.branch_id = $${params.length}`;
        }
        if (designation_id && designation_id !== '0') {
            params.push(parseInt(designation_id));
            query += ` AND u.role = (SELECT name FROM designations WHERE id = $${params.length})`;
        }
        query += ` ORDER BY COALESCE(u.contact_name, u.username)`;
        const { rows } = await pool.query(query, params);
        res.json(rows);
    } catch (err) {
        console.error('Error fetching branch users:', err);
        res.status(500).json({ error: 'Failed to fetch branch users' });
    }
});

for (const [path, portal, table] of [
    ['/branch-user-rights/:userId', 'branch', 'branch_user_rights'],
    ['/sc-user-rights/:userId', 'service-center', 'sc_user_rights'],
]) {
    function validateUserId(req, res, next) {
        if (!/^\d+$/.test(req.params.userId) || Number(req.params.userId) < 1 || Number(req.params.userId) > 2147483647) {
            return res.status(400).json({ error: 'Select a valid user.' });
        }
        next();
    }

    router.get(path, authorizeAdmin, validateUserId, async (req, res, next) => {
        try {
            const { rows } = await pool.query(`SELECT menu_name FROM ${table} WHERE user_id = $1 ORDER BY menu_name`, [req.params.userId]);
            res.json(rows.map(row => row.menu_name));
        } catch (error) {
            next(error);
        }
    });

    router.post(path, authorizeAdmin, validateUserId, async (req, res, next) => {
        const { userId } = req.params;
        const { menus } = req.body ?? {};
        if (!Array.isArray(menus) || menus.length > 500 || menus.some(menu => typeof menu !== 'string' || !menu.trim() || menu.trim().length > 255)) {
            return res.status(400).json({ error: 'Enter a valid list of menu names.' });
        }
        const uniqueMenus = [...new Set(menus.map(menu => menu.trim()))];
        let client;
        try {
            client = await pool.connect();
            await client.query('BEGIN');
            const { rows: [target] } = await client.query('SELECT role, service_center_id FROM users WHERE id = $1 FOR UPDATE', [userId]);
            if (!target || target.role === 'Admin' || isServiceCenterUser(target) !== (portal === 'service-center')) {
                await client.query('ROLLBACK');
                return res.status(404).json({ error: 'The user is unavailable in this portal.' });
            }
            await client.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
            if (uniqueMenus.length) {
                await client.query(`INSERT INTO ${table} (user_id, menu_name) SELECT $1, name FROM unnest($2::text[]) AS names(name)`, [userId, uniqueMenus]);
            }
            await client.query(`INSERT INTO staff_menu_configurations (user_id, portal) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, portal]);
            await client.query('COMMIT');
            res.json({ message: 'User rights updated successfully' });
        } catch (error) {
            if (client) await client.query('ROLLBACK').catch(() => {});
            next(error);
        } finally {
            client?.release();
        }
    });
}

module.exports = router;
