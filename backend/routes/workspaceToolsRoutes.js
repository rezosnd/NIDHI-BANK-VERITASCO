const express = require('express');
const pool = require('../config/db');
const { getStaffMenus } = require('../middleware/staffMenuRights');

const router = express.Router();

async function initWorkspaceTools() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS staff_workspace_entries (
            id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            owner_id INTEGER NOT NULL REFERENCES users(id),
            kind TEXT NOT NULL CHECK (kind IN ('notes', 'communication', 'broadcast')),
            branch_id INTEGER,
            service_center_id INTEGER,
            title TEXT NOT NULL,
            body TEXT NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS staff_workspace_entries_owner_idx
            ON staff_workspace_entries (owner_id, kind, updated_at DESC);
        CREATE INDEX IF NOT EXISTS staff_workspace_entries_scope_idx
            ON staff_workspace_entries (kind, branch_id, service_center_id, updated_at DESC);
    `);
}

router.param('kind', async (req, res, next, kind) => {
    if (!['notes', 'communication', 'broadcast'].includes(kind)) return res.sendStatus(404);
    if (kind !== 'notes' && req.user.role !== 'Admin' && !req.user.branch_id && !req.user.service_center_id) {
        return res.status(403).json({ error: 'A branch or service center assignment is required.' });
    }
    try {
        const menus = await getStaffMenus(req.user);
        if (menus && !menus.some(menu => menu.trim().toLowerCase() === kind)) {
            return res.status(403).json({ error: 'This module is outside your assigned menu rights.' });
        }
        next();
    } catch (error) {
        next(error);
    }
});

router.get('/:kind', async (req, res, next) => {
    const { id, branch_id, service_center_id, role } = req.user;
    try {
        const { rows } = await pool.query(`
            SELECT e.id, e.title, e.body, e.updated_at, e.owner_id = $2 AS editable,
                   COALESCE(u.contact_name, u.username) AS author
            FROM staff_workspace_entries e JOIN users u ON u.id = e.owner_id
            WHERE e.kind = $1 AND (
                e.owner_id = $2 OR ($1 <> 'notes' AND (
                    (e.branch_id IS NULL AND e.service_center_id IS NULL)
                    OR $5::boolean
                    OR (e.service_center_id IS NOT NULL AND e.service_center_id = $4)
                    OR (e.service_center_id IS NULL AND e.branch_id = $3)
                ))
            )
            ORDER BY e.updated_at DESC, e.id DESC
        `, [req.params.kind, id, branch_id, service_center_id, role === 'Admin']);
        res.json(rows);
    } catch (error) {
        next(error);
    }
});

function readEntry(req, res, next) {
    const { title, body } = req.body ?? {};
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 150 ||
        typeof body !== 'string' || !body.trim() || body.trim().length > 4000) {
        return res.status(400).json({ error: 'Enter a title (up to 150 characters) and text (up to 4,000 characters).' });
    }
    req.entry = { title: title.trim(), body: body.trim() };
    next();
}

router.post('/:kind', readEntry, async (req, res, next) => {
    const { kind } = req.params;
    const { id, branch_id, service_center_id, role } = req.user;
    const sharedLocally = kind !== 'notes' && role !== 'Admin';
    try {
        await pool.query(`
            INSERT INTO staff_workspace_entries (kind, owner_id, branch_id, service_center_id, title, body)
            VALUES ($1, $2, $3, $4, $5, $6)
        `, [kind, id, sharedLocally ? branch_id : null, sharedLocally ? service_center_id : null,
            req.entry.title, req.entry.body]);
        res.sendStatus(201);
    } catch (error) {
        next(error);
    }
});

router.param('id', (req, res, next, value) => {
    const id = Number(value);
    if (!/^\d+$/.test(value) || !Number.isInteger(id) || id <= 0 || id > 2147483647) return res.sendStatus(404);
    next();
});

router.put('/:kind/:id', readEntry, async (req, res, next) => {
    try {
        const { rowCount } = await pool.query(`
            UPDATE staff_workspace_entries SET title = $4, body = $5, updated_at = CURRENT_TIMESTAMP
            WHERE kind = $1 AND id = $2 AND owner_id = $3
        `, [req.params.kind, req.params.id, req.user.id, req.entry.title, req.entry.body]);
        res.sendStatus(rowCount ? 204 : 404);
    } catch (error) {
        next(error);
    }
});

router.delete('/:kind/:id', async (req, res, next) => {
    try {
        const { rowCount } = await pool.query(
            'DELETE FROM staff_workspace_entries WHERE kind = $1 AND id = $2 AND owner_id = $3',
            [req.params.kind, req.params.id, req.user.id]
        );
        res.sendStatus(rowCount ? 204 : 404);
    } catch (error) {
        next(error);
    }
});

module.exports = { router, initWorkspaceTools };
