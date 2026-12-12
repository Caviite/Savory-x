const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const Admin = require('../models/admin');
const requireAdmin = require('../middleware/auth');

const router = express.Router();

const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,   // 15 minutes
    limit: 10,                  // 10 attempts per IP in that time
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many login attempts. Try again later.' }
});

router.post('/login', loginLimiter, async (req, res) => {
    try {
        const { username, password } = req.body || {};

        // Syntactic validation: both must be non-empty strings
        if (typeof username !== 'string' || typeof password !== 'string' ||
            !username.trim() || !password) {
            return res.status(400).json({ error: 'Username and password are required' });
        }

        const admin = await Admin.findOne({ username: username.trim().toLowerCase() });
        const ok = admin && await bcrypt.compare(password, admin.passwordHash);

        // Same message for "no such user" and "wrong password"
        if (!ok) return res.status(401).json({ error: 'Invalid username or password' });

        const token = jwt.sign(
            { sub: admin._id.toString(), username: admin.username, role: 'admin' },
            process.env.JWT_SECRET,
            { expiresIn: '2h' }
        );
        res.json({ token });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Could not log in' });
    }
});

// Lets the admin page check that its saved token is still valid
router.get('/me', requireAdmin, (req, res) => {
    res.json({ username: req.admin.username });
});

module.exports = router;