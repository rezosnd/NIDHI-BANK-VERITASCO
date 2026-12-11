const express = require('express');
const pool = require('../config/db');
const requireAdmin = require('../middleware/requireAdmin');

const router = express.Router();
const documentNames = { '32': 'Aadhaar Card', '7': 'PAN Card', '10': 'Driving Licence', '6': 'Voter ID Card' };

async function initKycReviews() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS customer_kyc_reviews (
            customer_id INTEGER NOT NULL REFERENCES customers(id),
            document_id INTEGER NOT NULL CHECK (document_id IN (6, 7, 10, 32)),
            evidence_reference VARCHAR(120) NOT NULL,
            reviewed_by INTEGER NOT NULL REFERENCES users(id),
            reviewed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (customer_id, document_id)
        );
    `);
}

function documentName(value) {
    return typeof value === 'string' && Object.hasOwn(documentNames, value) ? documentNames[value] : null;
}

router.get('/kyc/verify/:memberId', requireAdmin, async (req, res, next) => {
    const { memberId } = req.params;
    const { documentId } = req.query;
    const name = documentName(documentId);
    if (!name) return res.status(400).json({ error: 'Select a valid document type.' });
    try {
        const { rows: [record] } = await pool.query(`
            SELECT c.cif_number, c.first_name, c.last_name, r.reviewed_at
            FROM customers c LEFT JOIN customer_kyc_reviews r ON r.customer_id = c.id AND r.document_id = $2
            WHERE c.cif_number = UPPER($1)
        `, [memberId.trim(), Number(documentId)]);
        if (!record) return res.status(404).json({ error: 'Member ID not found.' });
        res.json({
            success: true,
            member_id: record.cif_number,
            memberName: [record.first_name, record.last_name].filter(Boolean).join(' '),
            document_id: documentId,
            verified: Boolean(record.reviewed_at),
            reviewed_at: record.reviewed_at,
            message: record.reviewed_at ? `${name} review is recorded.` : `${name} review is pending.`,
        });
    } catch (error) {
        next(error);
    }
});

router.put('/kyc/verify/:memberId', requireAdmin, async (req, res, next) => {
    const { memberId } = req.params;
    const { document_id, evidence_reference, reviewed } = req.body ?? {};
    const name = documentName(document_id);
    if (!name || reviewed !== true || typeof evidence_reference !== 'string' || !evidence_reference.trim() || evidence_reference.trim().length > 120) {
        return res.status(400).json({ error: 'Confirm document review and enter the internal evidence reference.' });
    }
    const reference = evidence_reference.trim();
    try {
        const { rows: [record] } = await pool.query(`
            INSERT INTO customer_kyc_reviews (customer_id, document_id, evidence_reference, reviewed_by)
            SELECT id, $2, $3, $4 FROM customers WHERE cif_number = UPPER($1)
            ON CONFLICT (customer_id, document_id) DO UPDATE SET evidence_reference = customer_kyc_reviews.evidence_reference
            WHERE customer_kyc_reviews.evidence_reference = EXCLUDED.evidence_reference
            RETURNING reviewed_at
        `, [memberId.trim(), Number(document_id), reference, req.user.id]);
        if (!record) return res.status(409).json({ error: 'The member is unavailable or this document already has a recorded review with a different reference.' });
        res.json({ success: true, verified: true, reviewed_at: record.reviewed_at, message: `${name} review is recorded.` });
    } catch (error) {
        next(error);
    }
});

router.get('/kyc/pending-documents', requireAdmin, async (req, res, next) => {
    try {
        const { rows } = await pool.query(`
            SELECT c.id, c.cif_number, c.first_name, c.last_name, c.phone_number, c.created_at::date::text AS registered,
                   ARRAY(SELECT document_id FROM customer_kyc_reviews WHERE customer_id = c.id ORDER BY document_id) AS reviewed
            FROM customers c ORDER BY c.created_at DESC, c.id DESC
        `);
        res.json(rows.map((customer, index) => ({
            id: customer.id,
            slNo: index + 1,
            memberId: customer.cif_number ?? '',
            name: [customer.first_name, customer.last_name].filter(Boolean).join(' '),
            regDate: customer.registered?.split('-').reverse().join('/') ?? '',
            registeredDate: customer.registered ?? '',
            contactNo: customer.phone_number ?? '',
            totalKyc: customer.reviewed.length,
            uploadedKyc: customer.reviewed.map(id => documentNames[id]).join(', '),
            uploadedKycCount: customer.reviewed.length,
            status: customer.reviewed.length ? 'Reviewed' : 'Pending',
        })));
    } catch (error) {
        next(error);
    }
});

module.exports = { router, initKycReviews };
