require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const Admin = require('./models/admin');

(async () => {
    const { MONGODB_URI, ADMIN_USERNAME, ADMIN_PASSWORD } = process.env;

    if (!MONGODB_URI || !ADMIN_USERNAME || !ADMIN_PASSWORD) {
        console.error('Set MONGODB_URI, ADMIN_USERNAME and ADMIN_PASSWORD in .env first.');
        process.exit(1);
    }
    if (ADMIN_PASSWORD.length < 8) {
        console.error('ADMIN_PASSWORD must be at least 8 characters.');
        process.exit(1);
    }

    await mongoose.connect(MONGODB_URI);

    const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 10);
    await Admin.deleteMany({});                     // keeps it to one admin
    await Admin.create({ username: ADMIN_USERNAME, passwordHash });

    console.log('Admin "' + ADMIN_USERNAME.toLowerCase() + '" created');
    await mongoose.disconnect();
})();