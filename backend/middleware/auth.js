const jwt = require('jsonwebtoken');
const pool = require('../config/db');

// Middleware to protect routes via JWT token
const authenticateToken = (req, res, next) => {
    if (req.user) return next();
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) return res.sendStatus(401);

    jwt.verify(token, process.env.JWT_SECRET || 'fallback_secret_key', async (err, user) => {
        if (err) return res.sendStatus(403);
        try {
            const { rows: [current] } = await pool.query(`
                SELECT role, branch_id, service_center_id FROM users
                WHERE id = $1 AND is_active IS DISTINCT FROM FALSE
            `, [user.id]);
            if (!current || current.role !== user.role || current.branch_id !== (user.branch_id ?? null) ||
                current.service_center_id !== (user.service_center_id ?? null)) return res.sendStatus(403);
            req.user = user;
            next();
        } catch (error) {
            next(error);
        }
    });
};

module.exports = authenticateToken;
