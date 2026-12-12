const express = require('express');
const Product = require('../models/product');
const requireAdmin = require('../middleware/auth');
const router = express.Router();
const CATEGORIES = ['kitchen', 'house', 'workspace'];

function parseId(value) {
    const id = Number(value);
    return Number.isInteger(id) && id >= 1 ? id : null;
}

// Checks the incoming body and returns only the fields we allow
function cleanProduct(body) {
    const b = body && typeof body === 'object' ? body : {};
    const data = {};
    const errors = [];

    if (typeof b.name !== 'string' || !b.name.trim() || b.name.trim().length > 100) {
        errors.push('name must be text, 1 to 100 characters');
    } else data.name = b.name.trim();

    if (!CATEGORIES.includes(b.category)) {
        errors.push('category must be one of: ' + CATEGORIES.join(', '));
    } else data.category = b.category;

    if (typeof b.price !== 'number' || !Number.isFinite(b.price) || b.price < 0) {
        errors.push('price must be a number, 0 or more');
    } else data.price = b.price;

    if (typeof b.stock !== 'number' || !Number.isInteger(b.stock) || b.stock < 0) {
        errors.push('stock must be a whole number, 0 or more');
    } else data.stock = b.stock;

    // Optional text fields: only checked if sent
    [['image', 200], ['alt', 200], ['description', 1000]].forEach(([field, max]) => {
        if (b[field] === undefined) return;
        if (typeof b[field] !== 'string' || b[field].length > max) {
            errors.push(field + ' must be text, up to ' + max + ' characters');
        } else data[field] = b[field].trim();
    });

    if (b.details !== undefined) {
        const d = b.details;
        const isObject = typeof d === 'object' && d !== null && !Array.isArray(d);
        if (!isObject || Object.keys(d).some(k => k.startsWith('$') || k.includes('.'))) {
            errors.push('details must be a simple object, for example { "material": "Ceramic" }');
        } else data.details = d;
    }

    return { data, errors };
}

// ---------- Public routes ----------

router.get('/', async (req, res) => {
    try {
        const products = await Product.find({}, '-_id -__v').sort({ id: 1 });
        res.json(products);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Could not load products' });
    }
});

router.get('/:id', async (req, res) => {
    try {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid product id' });

        const product = await Product.findOne({ id }, '-_id -__v');
        if (!product) return res.status(404).json({ error: 'Product not found' });
        res.json(product);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Could not load product' });
    }
});

// ---------- Admin-only routes ----------

router.post('/', requireAdmin, async (req, res) => {
    try {
        const { data, errors } = cleanProduct(req.body);
        if (errors.length) {
            return res.status(400).json({ error: 'Validation failed', details: errors });
        }

        const last = await Product.findOne().sort({ id: -1 }).select('id');
        data.id = last ? last.id + 1 : 1;

        const created = await Product.create(data);
        const product = created.toObject();
        delete product._id;
        delete product.__v;
        res.status(201).json(product);
    } catch (err) {
        if (err.code === 11000) {
            return res.status(409).json({ error: 'A product with this id already exists' });
        }
        console.error(err);
        res.status(500).json({ error: 'Could not create product' });
    }
});

router.put('/:id', requireAdmin, async (req, res) => {
    try {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid product id' });

        const { data, errors } = cleanProduct(req.body);
        if (errors.length) {
            return res.status(400).json({ error: 'Validation failed', details: errors });
        }

        const product = await Product.findOneAndUpdate(
            { id },
            data,
            { new: true, runValidators: true, projection: '-_id -__v' }
        );
        if (!product) return res.status(404).json({ error: 'Product not found' });
        res.json(product);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Could not update product' });
    }
});

router.delete('/:id', requireAdmin, async (req, res) => {
    try {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid product id' });

        const deleted = await Product.findOneAndDelete({ id });
        if (!deleted) return res.status(404).json({ error: 'Product not found' });
        res.status(204).end();
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Could not delete product' });
    }
});

module.exports = router;