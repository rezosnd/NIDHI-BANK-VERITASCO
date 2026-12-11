const express = require('express');
const pool = require('../config/db');
const requireAdmin = require('../middleware/requireAdmin');

const router = express.Router();
router.use(requireAdmin);

async function initLoanProducts() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS loan_products (
            id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            code VARCHAR(24) NOT NULL UNIQUE,
            name VARCHAR(150) NOT NULL,
            category VARCHAR(60) NOT NULL,
            terms TEXT NOT NULL,
            minimum_amount NUMERIC(14,2) NOT NULL CHECK (minimum_amount > 0),
            maximum_amount NUMERIC(14,2) NOT NULL CHECK (maximum_amount >= minimum_amount),
            minimum_months INTEGER NOT NULL CHECK (minimum_months > 0),
            maximum_months INTEGER NOT NULL CHECK (maximum_months >= minimum_months),
            created_by INTEGER NOT NULL REFERENCES users(id),
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
    `);
}

router.get('/', async (req, res, next) => {
    try {
        const { rows } = await pool.query(`
            SELECT id, code, name, category, terms, minimum_amount, maximum_amount, minimum_months, maximum_months
            FROM loan_products ORDER BY category, code
        `);
        res.json(rows);
    } catch (error) {
        next(error);
    }
});

function paise(value) {
    if (typeof value !== 'string' || !/^\d{1,12}(\.\d{1,2})?$/.test(value)) return 0n;
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

router.post('/', async (req, res, next) => {
    const { code, name, category, terms, minimum_amount, maximum_amount, minimum_months, maximum_months } = req.body ?? {};
    const minimum = paise(minimum_amount);
    const maximum = paise(maximum_amount);
    if (typeof code !== 'string' || !/^[A-Z0-9-]{1,24}$/i.test(code.trim()) ||
        typeof name !== 'string' || !name.trim() || name.trim().length > 150 ||
        typeof category !== 'string' || !category.trim() || category.trim().length > 60 ||
        typeof terms !== 'string' || !terms.trim() || terms.trim().length > 2000 ||
        minimum <= 0n || maximum < minimum ||
        !Number.isInteger(minimum_months) || !Number.isInteger(maximum_months) ||
        minimum_months < 1 || maximum_months < minimum_months || maximum_months > 2147483647) {
        return res.status(400).json({ error: 'Enter a valid product code, name, category, approved terms, amount range, and tenure range.' });
    }
    const values = [code.trim().toUpperCase(), name.trim(), category.trim(), terms.trim(), minimum_amount,
        maximum_amount, minimum_months, maximum_months, req.user.id];
    try {
        const { rows: [product] } = await pool.query(`
            INSERT INTO loan_products (code, name, category, terms, minimum_amount, maximum_amount, minimum_months, maximum_months, created_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            ON CONFLICT (code) DO UPDATE SET code = loan_products.code
            WHERE (loan_products.name, loan_products.category, loan_products.terms, loan_products.minimum_amount,
                   loan_products.maximum_amount, loan_products.minimum_months, loan_products.maximum_months)
                = (EXCLUDED.name, EXCLUDED.category, EXCLUDED.terms, EXCLUDED.minimum_amount,
                   EXCLUDED.maximum_amount, EXCLUDED.minimum_months, EXCLUDED.maximum_months)
            RETURNING id, code
        `, values);
        if (!product) return res.status(409).json({ error: 'This product code is already used with different terms.' });
        res.status(201).json(product);
    } catch (error) {
        next(error);
    }
});

module.exports = { router, initLoanProducts };
