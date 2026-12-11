const express = require('express');
const pool = require('../config/db');
const requireAdmin = require('../middleware/requireAdmin');

const router = express.Router();
const accountTypes = ['Asset', 'Liability', 'Equity', 'Income', 'Expense'];
router.use(requireAdmin);

async function initAccounting() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS ledger_accounts (
            id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            code VARCHAR(24) NOT NULL UNIQUE,
            name VARCHAR(150) NOT NULL,
            account_type VARCHAR(12) NOT NULL CHECK (account_type IN ('Asset', 'Liability', 'Equity', 'Income', 'Expense'))
        );
        CREATE TABLE IF NOT EXISTS ledger_journals (
            id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            posting_date DATE NOT NULL,
            memo VARCHAR(255) NOT NULL,
            created_by INTEGER NOT NULL REFERENCES users(id),
            request_id UUID NOT NULL UNIQUE,
            request_data JSONB NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS ledger_lines (
            journal_id INTEGER NOT NULL REFERENCES ledger_journals(id),
            account_id INTEGER NOT NULL REFERENCES ledger_accounts(id),
            line_number INTEGER NOT NULL,
            debit BIGINT NOT NULL CHECK (debit >= 0),
            credit BIGINT NOT NULL CHECK (credit >= 0),
            CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)),
            PRIMARY KEY (journal_id, line_number)
        );
        CREATE INDEX IF NOT EXISTS ledger_lines_account_idx ON ledger_lines (account_id, journal_id);
        CREATE INDEX IF NOT EXISTS ledger_journals_date_idx ON ledger_journals (posting_date, id);
    `);
}

router.get('/accounts', async (req, res, next) => {
    try {
        const { rows } = await pool.query('SELECT id, code, name, account_type FROM ledger_accounts ORDER BY code');
        res.json(rows);
    } catch (error) {
        next(error);
    }
});

router.post('/accounts', async (req, res, next) => {
    const { code, name, account_type } = req.body ?? {};
    if (typeof code !== 'string' || !/^[A-Z0-9-]{1,24}$/i.test(code.trim()) ||
        typeof name !== 'string' || !name.trim() || name.trim().length > 150 || !accountTypes.includes(account_type)) {
        return res.status(400).json({ error: 'Enter a valid ledger code, name, and account type.' });
    }
    try {
        const { rows: [account] } = await pool.query(`
            INSERT INTO ledger_accounts (code, name, account_type) VALUES ($1, $2, $3)
            RETURNING id, code, name, account_type
        `, [code.trim().toUpperCase(), name.trim(), account_type]);
        res.status(201).json(account);
    } catch (error) {
        if (error.code === '23505') return res.status(409).json({ error: 'This ledger code is already used.' });
        next(error);
    }
});

function isIsoDate(text) {
    if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    const date = new Date(`${text}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text && !text.startsWith('0000');
}

function parsePaise(text) {
    if (typeof text !== 'string' || !/^\d{1,12}(\.\d{1,2})?$/.test(text)) return null;
    const [rupees, paise = ''] = text.split('.');
    return BigInt(rupees) * 100n + BigInt(paise.padEnd(2, '0'));
}

router.post('/journals', async (req, res, next) => {
    const { posting_date, memo, request_id, lines } = req.body ?? {};
    if (!isIsoDate(posting_date) || typeof memo !== 'string' || !memo.trim() || memo.trim().length > 255 ||
        typeof request_id !== 'string' || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(request_id) ||
        !Array.isArray(lines) || lines.length < 2 || lines.length > 40) {
        return res.status(400).json({ error: 'Enter a valid date, reference, and at least two journal lines.' });
    }
    let debits = 0n;
    let credits = 0n;
    const entries = [];
    for (const line of lines) {
        const { account_id, debit, credit } = line ?? {};
        const debitPaise = parsePaise(debit);
        const creditPaise = parsePaise(credit);
        if (!Number.isInteger(account_id) || account_id < 1 || account_id > 2147483647 ||
            debitPaise === null || creditPaise === null || (debitPaise === 0n) === (creditPaise === 0n)) {
            return res.status(400).json({ error: 'Each journal line needs a ledger and one positive amount.' });
        }
        debits += debitPaise;
        credits += creditPaise;
        entries.push({ account_id, debit: debitPaise.toString(), credit: creditPaise.toString() });
    }
    if (debits !== credits || new Set(entries.map(entry => entry.account_id)).size < 2) {
        return res.status(400).json({ error: 'Debit and credit totals must match across at least two ledgers.' });
    }

    const description = memo.trim();
    const requestData = JSON.stringify({ posting_date, memo: description, lines: entries });
    let client;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        const { rows: [journal] } = await client.query(`
            INSERT INTO ledger_journals (posting_date, memo, created_by, request_id, request_data)
            VALUES ($1::date, $2, $3, $4::uuid, $5::jsonb) ON CONFLICT (request_id) DO NOTHING RETURNING id
        `, [posting_date, description, req.user.id, request_id, requestData]);
        if (!journal) {
            const { rows: [original] } = await client.query(`
                SELECT id FROM ledger_journals WHERE request_id = $1::uuid AND created_by = $2 AND request_data = $3::jsonb
            `, [request_id, req.user.id, requestData]);
            await client.query('COMMIT');
            if (!original) return res.status(409).json({ error: 'This journal submission reference has already been used.' });
            return res.json(original);
        }
        await client.query(`
            INSERT INTO ledger_lines (journal_id, account_id, line_number, debit, credit)
            SELECT $1, line.account_id, item.position::integer, line.debit, line.credit
            FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS item(value, position)
            CROSS JOIN LATERAL jsonb_to_record(item.value) AS line(account_id integer, debit bigint, credit bigint)
        `, [journal.id, JSON.stringify(entries)]);
        await client.query('COMMIT');
        res.status(201).json(journal);
    } catch (error) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (error.code === '23503') return res.status(400).json({ error: 'A selected ledger is no longer available.' });
        next(error);
    } finally {
        client?.release();
    }
});

router.get('/entries', async (req, res, next) => {
    const { from, to, account } = req.query;
    if ((from && !isIsoDate(from)) || (to && !isIsoDate(to)) || (from && to && from > to) ||
        (account && (!/^\d+$/.test(account) || Number(account) < 1 || Number(account) > 2147483647))) {
        return res.status(400).json({ error: 'Select a valid date range and ledger.' });
    }
    try {
        const { rows } = await pool.query(`
            SELECT j.id AS journal_id, j.posting_date::text, j.memo, l.line_number,
                   a.code, a.name, l.debit::text, l.credit::text
            FROM ledger_lines l JOIN ledger_journals j ON j.id = l.journal_id
            JOIN ledger_accounts a ON a.id = l.account_id
            WHERE ($1::date IS NULL OR j.posting_date >= $1) AND ($2::date IS NULL OR j.posting_date <= $2)
              AND ($3::integer IS NULL OR a.id = $3)
            ORDER BY j.posting_date DESC, j.id DESC, l.line_number
        `, [from || null, to || null, account || null]);
        res.json(rows);
    } catch (error) {
        next(error);
    }
});

router.get(['/trial-balance', '/income-statement'], async (req, res, next) => {
    const { from, to } = req.query;
    const incomeOnly = req.path === '/income-statement';
    if ((to && !isIsoDate(to)) || (incomeOnly && from && !isIsoDate(from)) || (incomeOnly && from && to && from > to)) {
        return res.status(400).json({ error: 'Select a valid reporting date range.' });
    }
    try {
        const { rows } = await pool.query(`
            WITH balances AS (
                SELECT l.account_id, SUM(l.debit::numeric - l.credit) AS balance
                FROM ledger_lines l JOIN ledger_journals j ON j.id = l.journal_id
                WHERE ($1::date IS NULL OR j.posting_date <= $1) AND ($2::date IS NULL OR j.posting_date >= $2)
                GROUP BY l.account_id
            )
            SELECT a.id, a.code, a.name, a.account_type,
                   GREATEST(COALESCE(b.balance, 0), 0)::text AS debit,
                   GREATEST(-COALESCE(b.balance, 0), 0)::text AS credit
            FROM ledger_accounts a LEFT JOIN balances b ON b.account_id = a.id
            WHERE NOT $3::boolean OR a.account_type IN ('Income', 'Expense') ORDER BY a.code
        `, [to || null, incomeOnly && from ? from : null, incomeOnly]);
        res.json(rows);
    } catch (error) {
        next(error);
    }
});

module.exports = { router, initAccounting };
