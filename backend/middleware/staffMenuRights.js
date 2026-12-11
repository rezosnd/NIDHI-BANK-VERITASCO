const pool = require('../config/db');

function isServiceCenterUser(user) {
    return user.service_center_id != null || /service.*center/i.test(user.role ?? '');
}

async function initStaffMenuRights() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS branch_user_rights (
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            menu_name VARCHAR(255) NOT NULL,
            PRIMARY KEY (user_id, menu_name)
        );
        CREATE TABLE IF NOT EXISTS sc_user_rights (
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            menu_name VARCHAR(255) NOT NULL,
            PRIMARY KEY (user_id, menu_name)
        );
        CREATE TABLE IF NOT EXISTS staff_menu_configurations (
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            portal TEXT NOT NULL CHECK (portal IN ('branch', 'service-center')),
            PRIMARY KEY (user_id, portal)
        );
    `);
}

async function getStaffMenus(user) {
    if (user.role === 'Admin') return null;
    const serviceCenter = isServiceCenterUser(user);
    const table = serviceCenter ? 'sc_user_rights' : 'branch_user_rights';
    const portal = serviceCenter ? 'service-center' : 'branch';
    const { rows: [result] } = await pool.query(`
        SELECT EXISTS (
            SELECT 1 FROM staff_menu_configurations WHERE user_id = $1 AND portal = $2
        ) AS configured, ARRAY(SELECT menu_name FROM ${table} WHERE user_id = $1 ORDER BY menu_name) AS menus
    `, [user.id, portal]);
    return result.configured || result.menus.length ? result.menus : null;
}

module.exports = { getStaffMenus, initStaffMenuRights, isServiceCenterUser };
