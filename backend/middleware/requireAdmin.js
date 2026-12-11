function requireAdmin(req, res, next) {
    if (req.user?.role !== 'Admin') {
        return res.status(403).json({ error: 'Administrator access is required.' });
    }
    next();
}

module.exports = requireAdmin;
