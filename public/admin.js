/* ==========================================================
   Savory-X: admin.js
   Talks to the same API as before:
     POST /api/auth/login      GET /api/auth/me
     GET/POST /api/products    PUT/DELETE /api/products/:id
   ========================================================== */
(function () {
    'use strict';

    var TOKEN_KEY = 'savoryx-admin-token';
    var CART_KEY = 'savoryx-cart';
    var LOW_STOCK = 5;

    var token = null;        // the login token
    var products = [];       // the list from the server
    var editing = null;      // the product in the form, or null when adding
    var deleting = null;     // the product waiting for delete confirmation
    var filters = { term: '', cat: 'all' };
    var stateAction = null;  // what the empty/error state button does
    var previewTimer = null;
    var finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    function $(id) { return document.getElementById(id); }

    function reducedMotion() {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }

    function wait(ms) {
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function capitalise(text) {
        text = String(text || '');
        return text.charAt(0).toUpperCase() + text.slice(1);
    }

    function money(n) {
        return '₦' + Math.round(Number(n)).toLocaleString('en-NG');
    }

    /* ---------- 1. Header cart badge (the shop's JS is not loaded here) ---------- */
    // Where the API lives. On Vercel the pages and the API are on different
    // hosts, so calls go to Render. On localhost or Render itself they stay relative.
    var RENDER_API = 'https://savory-x.onrender.com';   
    var API_BASE = /^(localhost|127\.0\.0\.1)$|\.onrender\.com$/.test(location.hostname) ? '' : RENDER_API;

    function paintCartCount() {
        var count = 0;
        try {
            var items = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
            if (Array.isArray(items)) {
                count = items.filter(function (line) { return Number(line.qty) > 0; }).length;
            }
        } catch (e) { count = 0; }
        var badge = $('cart-count');
        if (!badge) return;   // this page's header has no cart badge
        badge.textContent = count;
        badge.hidden = count === 0;
    }

    /* ---------- 2. Token storage ---------- */
    // sessionStorage forgets the token when the tab is closed
    function saveToken(value) {
        token = value;
        try {
            if (value) sessionStorage.setItem(TOKEN_KEY, value);
            else sessionStorage.removeItem(TOKEN_KEY);
        } catch (e) { /* storage blocked: the login just will not survive a refresh */ }
    }

    function loadToken() {
        try { return sessionStorage.getItem(TOKEN_KEY); } catch (e) { return null; }
    }

    /* ---------- 3. Talking to the server ---------- */
    async function api(path, options) {
        options = options || {};
        var headers = {};
        if (options.body) headers['Content-Type'] = 'application/json';
        if (token) headers['Authorization'] = 'Bearer ' + token;

        var res;
        try {
            res = await fetch(API_BASE + path, { method: options.method || 'GET', headers: headers, body: options.body });
        } catch (e) {
            throw new Error('Could not reach the server. Check your connection and try again.');
        }

        var data = null;
        if (res.status !== 204) {
            try { data = await res.json(); } catch (e) { /* no JSON body */ }
        }

        // Token missing, wrong or expired: back to the sign-in screen
        if (res.status === 401 && token) {
            showLogin('Your session has ended. Please sign in again.', true);
            var expired = new Error('unauthorized');
            expired.handled = true;
            throw expired;
        }

        if (!res.ok) {
            var err = new Error((data && data.error) || 'Something went wrong (' + res.status + ')');
            err.details = data && data.details;
            err.status = res.status;
            throw err;
        }
        return data;
    }

    /* ---------- 4. Small UI helpers ---------- */
    function setLabel(button, text) {
        var label = button.querySelector('.adm-submit-label');
        label.textContent = text;
        label.dataset.orig = text;
    }

    function setLoading(button, loading, loadingText) {
        var label = button.querySelector('.adm-submit-label');
        if (!label.dataset.orig) label.dataset.orig = label.textContent;
        button.disabled = loading;
        button.classList.toggle('is-loading', loading);
        label.textContent = loading ? loadingText : label.dataset.orig;
    }

    function toast(text, type) {
        var box = $('toasts');
        var item = el('p', 'adm-toast' + (type === 'error' ? ' is-error' : ''), text);
        item.style.margin = '0';
        box.appendChild(item);
        setTimeout(function () {
            item.classList.add('is-leaving');
            setTimeout(function () { item.remove(); }, 350);
        }, 4200);
    }

    function closeDialogs() {
        ['product-dialog', 'confirm-dialog'].forEach(function (id) {
            var dialog = $(id);
            if (dialog.open) dialog.close();
        });
    }

    /* ---------- 5. Sign in ---------- */
    function loginMessage(text, isInfo) {
        var box = $('login-error');
        box.textContent = text;
        box.classList.toggle('is-info', !!isInfo);
        box.hidden = false;
        if (!isInfo) {
            var panel = document.querySelector('.adm-login-panel');
            panel.classList.remove('is-shaking');
            void panel.offsetWidth;                  // restart the shake
            panel.classList.add('is-shaking');
        }
    }

    function hideLoginMessage() {
        $('login-error').hidden = true;
    }

    function resetLoginView() {
        $('login-card').classList.remove('is-leaving');
        $('lock').classList.remove('is-open');
    }

    function showLogin(message, isInfo) {
        saveToken(null);
        products = [];
        editing = null;
        closeDialogs();
        $('dashboard').hidden = true;
        resetLoginView();
        $('login-view').hidden = false;
        document.body.classList.add('adm-login-mode');
        if (message) loginMessage(message, isInfo); else hideLoginMessage();
    }

    $('reveal-btn').addEventListener('click', function () {
        var input = $('password');
        var show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        this.setAttribute('aria-pressed', show ? 'true' : 'false');
        this.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });

    $('login-form').addEventListener('submit', async function (event) {
        event.preventDefault();
        var username = $('username').value.trim();
        var password = $('password').value;

        if (!username || !password) {
            loginMessage('Enter your username and password.');
            (username ? $('password') : $('username')).focus();
            return;
        }

        hideLoginMessage();
        setLoading($('login-btn'), true, 'Signing in…');
        try {
            var result = await api('/api/auth/login', {
                method: 'POST',
                body: JSON.stringify({ username: username, password: password })
            });
            saveToken(result.token);
            $('password').value = '';
            $('lock').classList.add('is-open');                 // the padlock opens
            await wait(reducedMotion() ? 0 : 600);
            await showDashboard(username, true);
        } catch (err) {
            if (!err.handled) loginMessage(err.message);
        } finally {
            setLoading($('login-btn'), false);
        }
    });

    $('logout-btn').addEventListener('click', function () {
        showLogin('You have been signed out.', true);
        $('username').focus();
    });

    /* ---------- 6. Dashboard ---------- */
    async function showDashboard(username, fromLogin) {
        $('admin-name').textContent = capitalise(username);
        filters.term = '';
        filters.cat = 'all';
        $('filter').value = '';
        syncChips();
        renderSkeleton();

        var loading = fetchProducts();       // starts now, while the card turns away

        if (fromLogin) {
            $('login-card').classList.add('is-leaving');
            await wait(reducedMotion() ? 0 : 650);
        }

        $('login-view').hidden = true;
        resetLoginView();
        $('dashboard').hidden = false;
        document.body.classList.remove('adm-login-mode');
        window.scrollTo(0, 0);
        $('dashboard-heading').focus({ preventScroll: true });

        var result = await loading;
        if (result.handled) return;
        if (result.ok) renderAll(true);
        else showState('We could not load your products', result.error, 'Try again', reload);
    }

    async function fetchProducts() {
        try {
            products = await api('/api/products');
            return { ok: true };
        } catch (err) {
            return { ok: false, handled: !!err.handled, error: err.message };
        }
    }

    async function reload() {
        renderSkeleton();
        var result = await fetchProducts();
        if (result.handled) return;
        if (result.ok) renderAll(true);
        else showState('We could not load your products', result.error, 'Try again', reload);
    }

    // Reload quietly after a save or delete (no skeleton flash)
    async function refresh() {
        var result = await fetchProducts();
        if (result.handled) return false;
        if (!result.ok) {
            toast(result.error, 'error');
            return false;
        }
        renderStats(true);
        renderList(false);
        return true;
    }

    /* ---------- 7. Summary tiles ---------- */
    function countTo(node, target, kind, animate) {
        var from = Number(node.dataset.value || 0);
        var format = kind === 'money' ? money : function (n) { return Math.round(n).toLocaleString('en-NG'); };
        node.dataset.value = target;
        if (node._raf) cancelAnimationFrame(node._raf);

        if (!animate || reducedMotion() || from === target) {
            node.textContent = format(target);
            return;
        }

        var start = performance.now();
        var duration = 900;
        function tick(now) {
            var t = Math.min(1, (now - start) / duration);
            var eased = 1 - Math.pow(1 - t, 3);
            node.textContent = format(from + (target - from) * eased);
            if (t < 1) node._raf = requestAnimationFrame(tick);
            else node.textContent = format(target);
        }
        node._raf = requestAnimationFrame(tick);
    }

    function renderStats(animate) {
        var units = 0;
        var value = 0;
        var low = 0;
        products.forEach(function (p) {
            units += p.stock;
            value += p.price * p.stock;
            if (p.stock <= LOW_STOCK) low += 1;
        });
        countTo($('stat-products'), products.length, 'number', animate);
        countTo($('stat-units'), units, 'number', animate);
        countTo($('stat-value'), value, 'money', animate);
        countTo($('stat-low'), low, 'number', animate);
        $('stat-low').closest('.adm-stat').classList.toggle('has-alert', low > 0);
    }

    /* ---------- 8. Product list ---------- */
    function visibleProducts() {
        var term = filters.term.toLowerCase();
        return products.filter(function (p) {
            var inCategory = filters.cat === 'all' || p.category === filters.cat;
            var matches = !term ||
                p.name.toLowerCase().indexOf(term) !== -1 ||
                p.category.toLowerCase().indexOf(term) !== -1;
            return inCategory && matches;
        });
    }

    function stockInfo(stock) {
        if (stock <= 0) return { text: 'Out of stock', cls: 'is-out' };
        if (stock <= LOW_STOCK) return { text: 'Only ' + stock + ' left', cls: 'is-low' };
        return { text: stock + ' in stock', cls: '' };
    }

    function makeButton(text, className, label, onClick) {
        var button = el('button', className, text);
        button.type = 'button';
        button.setAttribute('aria-label', label);
        button.addEventListener('click', onClick);
        return button;
    }

    function buildCard(product, index) {
        var li = el('li', 'adm-card');
        li.dataset.id = product.id;
        li.style.setProperty('--i', Math.min(index, 14));

        var thumb = el('div', 'adm-thumb');
        if (product.image) {
            var img = document.createElement('img');
            img.alt = product.alt || '';
            img.loading = 'lazy';
            img.decoding = 'async';
            img.referrerPolicy = 'no-referrer';
            img.addEventListener('error', function () { thumb.classList.add('no-img'); });
            img.src = product.image;
            thumb.appendChild(img);
        } else {
            thumb.classList.add('no-img');
        }
        thumb.appendChild(el('span', 'adm-chip', product.category));
        thumb.appendChild(el('span', 'adm-id', '#' + product.id));

        var body = el('div', 'adm-card-body');
        var stock = stockInfo(product.stock);
        body.appendChild(el('h3', '', product.name));
        body.appendChild(el('p', 'adm-price', money(product.price)));
        body.appendChild(el('p', 'adm-stock ' + stock.cls, stock.text));

        var actions = el('div', 'adm-card-actions');
        actions.appendChild(makeButton('Edit', 'btn adm-ghost', 'Edit ' + product.name, function () {
            openProductDialog(product);
        }));
        actions.appendChild(makeButton('Delete', 'btn adm-delete-btn', 'Delete ' + product.name, function () {
            askDelete(product);
        }));

        li.append(thumb, body, actions);
        return li;
    }

    function renderSkeleton() {
        var list = $('product-list');
        list.textContent = '';
        list.classList.remove('is-entering');
        list.setAttribute('aria-busy', 'true');
        $('product-count').textContent = '';
        hideState();
        for (var i = 0; i < 6; i += 1) {
            var item = el('li', 'adm-skel');
            item.setAttribute('aria-hidden', 'true');
            list.appendChild(item);
        }
    }

    function renderList(animate) {
        var list = $('product-list');
        var shown = visibleProducts();
        list.textContent = '';
        list.removeAttribute('aria-busy');
        list.classList.remove('is-entering');

        var filtering = filters.cat !== 'all' || filters.term !== '';
        $('product-count').textContent = products.length
            ? '(' + (filtering ? shown.length + ' of ' + products.length : products.length) + ')'
            : '';

        if (!products.length) {
            showState('No products yet', 'Add your first product to start filling your shop.', 'Add product', function () {
                openProductDialog(null);
            });
        } else if (!shown.length) {
            showState('Nothing matches', 'Try a different search or category.', 'Clear filters', clearFilters);
        } else {
            hideState();
        }

        shown.forEach(function (product, index) { list.appendChild(buildCard(product, index)); });

        if (animate && shown.length && !reducedMotion()) {
            list.classList.add('is-entering');
            setTimeout(function () { list.classList.remove('is-entering'); }, 1500);
        }
    }

    function renderAll(animate) {
        renderStats(animate);
        renderList(animate);
    }

    function showState(title, text, buttonText, action) {
        $('product-list').textContent = '';
        $('product-list').removeAttribute('aria-busy');
        $('state-title').textContent = title;
        $('state-text').textContent = text;
        var button = $('state-btn');
        button.hidden = !buttonText;
        if (buttonText) button.textContent = buttonText;
        stateAction = action || null;
        $('list-state').hidden = false;
    }

    function hideState() {
        $('list-state').hidden = true;
        stateAction = null;
    }

    $('state-btn').addEventListener('click', function () {
        if (stateAction) stateAction();
    });

    /* ---------- 9. Search and category filter ---------- */
    function syncChips() {
        document.querySelectorAll('.adm-chip-btn').forEach(function (chip) {
            chip.setAttribute('aria-pressed', chip.dataset.cat === filters.cat ? 'true' : 'false');
        });
    }

    function clearFilters() {
        filters.term = '';
        filters.cat = 'all';
        $('filter').value = '';
        syncChips();
        renderList(false);
    }

    $('filter').addEventListener('input', function () {
        filters.term = this.value.trim();
        renderList(false);
    });

    document.querySelectorAll('.adm-chip-btn').forEach(function (chip) {
        chip.addEventListener('click', function () {
            filters.cat = chip.dataset.cat;
            syncChips();
            renderList(false);
        });
    });

    /* ---------- 10. Add / edit dialog ---------- */
    var FIELD_IDS = ['name', 'category', 'price', 'stock'];

    function showFormError(headline, details) {
        var box = $('form-error');
        box.textContent = headline;
        if (details && details.length) {
            var ul = document.createElement('ul');
            details.forEach(function (line) { ul.appendChild(el('li', '', line)); });
            box.appendChild(ul);
        }
        box.hidden = false;
        box.focus();
    }

    function clearFormError() {
        $('form-error').hidden = true;
        $('form-error').textContent = '';
        FIELD_IDS.forEach(function (id) { $(id).removeAttribute('aria-invalid'); });
    }

    function updatePreview() {
        var value = $('image').value.trim();
        var box = $('preview');
        var img = $('preview-img');
        if (!value) {
            box.classList.add('is-empty');
            img.removeAttribute('src');
            return;
        }
        box.classList.remove('is-empty');
        img.referrerPolicy = 'no-referrer';
        img.src = value;
    }

    $('preview-img').addEventListener('error', function () {
        $('preview').classList.add('is-empty');
    });

    $('image').addEventListener('input', function () {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(updatePreview, 300);
    });

    FIELD_IDS.forEach(function (id) {
        $(id).addEventListener('input', function () { this.removeAttribute('aria-invalid'); });
        $(id).addEventListener('change', function () { this.removeAttribute('aria-invalid'); });
    });

    function openProductDialog(product) {
        editing = product || null;
        $('product-form').reset();
        clearFormError();

        $('dialog-title').textContent = product ? 'Edit product #' + product.id : 'Add a product';
        setLabel($('save-btn'), product ? 'Save changes' : 'Add product');

        if (product) {
            var details = product.details || {};
            $('name').value = product.name;
            $('category').value = product.category;
            $('price').value = product.price;
            $('stock').value = product.stock;
            $('image').value = product.image || '';
            $('alt').value = product.alt || '';
            $('description').value = product.description || '';
            $('material').value = details.material || '';
            $('size').value = details.size || '';
        }
        updatePreview();

        $('product-dialog').showModal();
        $('name').focus();
    }

    function setOrRemove(object, key, value) {
        if (value) object[key] = value; else delete object[key];
    }

    function readForm() {
        var priceText = $('price').value;
        var stockText = $('stock').value;

        var body = {
            name: $('name').value.trim(),
            category: $('category').value,
            price: priceText === '' ? null : Number(priceText),
            stock: stockText === '' ? null : Number(stockText),
            alt: $('alt').value.trim(),
            description: $('description').value.trim()
        };

        // An empty image is left out: a new product gets the placeholder,
        // an edited product keeps the image it already has
        var image = $('image').value.trim();
        if (image) body.image = image;

        // Keep any other details the product already has, then apply material and size
        var details = Object.assign({}, editing && editing.details ? editing.details : {});
        setOrRemove(details, 'material', $('material').value.trim());
        setOrRemove(details, 'size', $('size').value.trim());
        body.details = details;

        return body;
    }

    // Same rules as the server, so mistakes are caught before sending
    function validate(body) {
        var errors = [];
        var bad = [];
        if (!body.name) { errors.push('Enter a name.'); bad.push('name'); }
        if (!body.category) { errors.push('Choose a category.'); bad.push('category'); }
        if (body.price === null || !isFinite(body.price) || body.price < 0) {
            errors.push('Enter a price of 0 or more.');
            bad.push('price');
        }
        if (body.stock === null || !Number.isInteger(body.stock) || body.stock < 0) {
            errors.push('Enter the stock as a whole number, 0 or more.');
            bad.push('stock');
        }
        return { errors: errors, bad: bad };
    }

    $('product-form').addEventListener('submit', async function (event) {
        event.preventDefault();
        clearFormError();

        var body = readForm();
        var check = validate(body);
        if (check.errors.length) {
            check.bad.forEach(function (id) { $(id).setAttribute('aria-invalid', 'true'); });
            showFormError('Please fix the following:', check.errors);
            $(check.bad[0]).focus();
            $('form-error').scrollIntoView({ block: 'nearest' });
            return;
        }

        var wasEdit = editing !== null;
        var path = wasEdit ? '/api/products/' + editing.id : '/api/products';

        setLoading($('save-btn'), true, wasEdit ? 'Saving…' : 'Adding…');
        try {
            var saved = await api(path, { method: wasEdit ? 'PUT' : 'POST', body: JSON.stringify(body) });

            $('product-dialog').close();
            editing = null;

            // Make sure the new or changed card is not hidden by a filter
            filters.term = '';
            filters.cat = 'all';
            $('filter').value = '';
            syncChips();

            if (await refresh()) {
                toast((wasEdit ? 'Saved changes to “' : 'Added “') + saved.name + '”.');
                flashCard(saved.id);
            }
        } catch (err) {
            if (!err.handled) showFormError(err.message, err.details);
        } finally {
            setLoading($('save-btn'), false);
        }
    });

    function flashCard(id) {
        var card = document.querySelector('.adm-card[data-id="' + id + '"]');
        if (!card) {
            $('list-heading').focus();
            return;
        }
        card.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
        card.classList.add('is-flash');
        setTimeout(function () { card.classList.remove('is-flash'); }, 1800);
        card.querySelector('button').focus({ preventScroll: true });
    }

    $('add-btn').addEventListener('click', function () { openProductDialog(null); });
    $('dialog-close').addEventListener('click', function () { $('product-dialog').close(); });
    $('cancel-btn').addEventListener('click', function () { $('product-dialog').close(); });

    /* ---------- 11. Delete confirmation ---------- */
    function askDelete(product) {
        deleting = product;
        $('confirm-title').textContent = 'Delete this product?';
        $('confirm-text').textContent =
            '“' + product.name + '” will be removed from your shop. This cannot be undone.';
        $('confirm-dialog').showModal();
        $('confirm-cancel').focus();
    }

    $('confirm-cancel').addEventListener('click', function () { $('confirm-dialog').close(); });

    // A click on the dim backdrop closes this small dialog
    $('confirm-dialog').addEventListener('click', function (event) {
        if (event.target === this) this.close();
    });

    $('confirm-ok').addEventListener('click', async function () {
        if (!deleting) return;
        var product = deleting;
        setLoading(this, true, 'Deleting…');
        try {
            await api('/api/products/' + product.id, { method: 'DELETE' });
            $('confirm-dialog').close();
            deleting = null;
            if (await refresh()) toast('Deleted “' + product.name + '”.');
            $('list-heading').focus();
        } catch (err) {
            if (!err.handled) {
                $('confirm-dialog').close();
                toast(err.message, 'error');
            }
        } finally {
            setLoading(this, false);
        }
    });

    /* ---------- 12. 3D tilt (mouse only, off when motion is reduced) ---------- */
    function canTilt(event) {
        return finePointer && event.pointerType === 'mouse' && !reducedMotion();
    }

    // The login card leans gently towards the pointer
    var loginView = $('login-view');
    var loginCard = $('login-card');
    var cardFrame = null;

    function setCardTilt(rx, ry) {
        loginCard.style.setProperty('--rx', rx.toFixed(2) + 'deg');
        loginCard.style.setProperty('--ry', ry.toFixed(2) + 'deg');
    }

    loginView.addEventListener('pointermove', function (event) {
        if (!canTilt(event) || loginCard.classList.contains('is-leaving')) return;
        // Stay flat while someone is typing, so the form is easy to use
        if (loginCard.matches(':focus-within')) {
            setCardTilt(0, 0);
            return;
        }
        if (cardFrame) return;
        cardFrame = requestAnimationFrame(function () {
            cardFrame = null;
            var rect = loginView.getBoundingClientRect();
            var px = (event.clientX - rect.left) / rect.width - 0.5;
            var py = (event.clientY - rect.top) / rect.height - 0.5;
            loginCard.classList.add('is-tilting');
            setCardTilt(-py * 8, px * 10);
        });
    });

    loginView.addEventListener('pointerleave', function () {
        loginCard.classList.remove('is-tilting');
        setCardTilt(0, 0);
    });/

    loginCard.addEventListener('focusin', function () { setCardTilt(0, 0); });

    // Summary tiles and product cards tilt and catch the light
    var tiltNode = null;
    var tiltFrame = null;

    function resetTilt(node) {
        if (!node) return;
        node.classList.remove('is-tilting');
        node.style.setProperty('--rx', '0deg');
        node.style.setProperty('--ry', '0deg');
    }

    document.addEventListener('pointermove', function (event) {
        if (!canTilt(event)) return;
        var node = event.target.closest ? event.target.closest('.adm-stat, .adm-card') : null;

        if (tiltNode && tiltNode !== node) resetTilt(tiltNode);
        tiltNode = node;
        if (!node || tiltFrame) return;

        tiltFrame = requestAnimationFrame(function () {
            tiltFrame = null;
            if (!tiltNode) return;
            var rect = tiltNode.getBoundingClientRect();
            var px = (event.clientX - rect.left) / rect.width;
            var py = (event.clientY - rect.top) / rect.height;
            var max = tiltNode.classList.contains('adm-stat') ? 7 : 6;
            tiltNode.classList.add('is-tilting');
            tiltNode.style.setProperty('--ry', ((px - 0.5) * 2 * max).toFixed(2) + 'deg');
            tiltNode.style.setProperty('--rx', ((0.5 - py) * 2 * max).toFixed(2) + 'deg');
            tiltNode.style.setProperty('--mx', (px * 100).toFixed(1) + '%');
            tiltNode.style.setProperty('--my', (py * 100).toFixed(1) + '%');
        });
    });

    document.documentElement.addEventListener('pointerleave', function () {
        resetTilt(tiltNode);
        tiltNode = null;
    });

    /* ---------- 13. Start ---------- */
    async function init() {
        $('year').textContent = new Date().getFullYear();
        paintCartCount();
        window.addEventListener('storage', paintCartCount);

        token = loadToken();
        if (!token) return;                 // the sign-in screen is already showing

        $('login-view').hidden = true;      // avoid a flash of the sign-in card
        try {
            var me = await api('/api/auth/me');   // is the saved token still valid?
            await showDashboard(me.username, false);
        } catch (err) {
            if (!err.handled) {
                showLogin(err.message, false);
            }
        }
    }

    init();
})();