const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const DB_FILE = path.join(__dirname, 'data.json');

// ---------- Simple JSON Database ----------
function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    const initial = {
      admins: [],
      materials: [],
      transactions: [],
      nextMaterialId: 1,
      nextTransactionId: 1
    };

    const defaultAdmins = [
      { username: 'admin1', password: 'Admin@123' },
      { username: 'admin2', password: 'Admin@123' },
      { username: 'admin3', password: 'Admin@123' },
      { username: 'admin4', password: 'Admin@123' },
      { username: 'admin5', password: 'Admin@123' }
    ];

    defaultAdmins.forEach(a => {
      initial.admins.push({
        username: a.username,
        password_hash: bcrypt.hashSync(a.password, 10)
      });
    });

    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function saveDB(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

// ---------- Middleware ----------
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(session({
  secret: process.env.SESSION_SECRET || 'construction-materials-secret-key-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 24 * 60 * 60 * 1000 } // 1 day
}));

function requireLogin(req, res, next) {
  if (!req.session.adminUsername) {
    return res.redirect('/login');
  }
  next();
}

// ---------- Routes ----------
app.get('/', (req, res) => {
  if (req.session.adminUsername) return res.redirect('/dashboard');
  res.redirect('/login');
});

app.get('/login', (req, res) => {
  res.render('login', { error: null });
});

app.post('/login', (req, res) => {
  const { username, password } = req.body;
  const db = loadDB();
  const admin = db.admins.find(a => a.username === username);

  if (admin && bcrypt.compareSync(password, admin.password_hash)) {
    req.session.adminUsername = admin.username;
    return res.redirect('/dashboard');
  }
  res.render('login', { error: 'Invalid username or password' });
});

app.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/login');
});

app.get('/dashboard', requireLogin, (req, res) => {
  const db = loadDB();
  const totalMaterials = db.materials.length;
  const lowStock = db.materials
    .filter(m => m.quantity <= m.min_stock)
    .sort((a, b) => a.quantity - b.quantity);
  const recent = db.transactions
    .slice()
    .reverse()
    .slice(0, 10)
    .map(t => {
      const mat = db.materials.find(m => m.id === t.material_id);
      return { ...t, material_name: mat ? mat.name : 'Unknown' };
    });

  res.render('dashboard', {
    username: req.session.adminUsername,
    totalMaterials,
    lowStock,
    recent
  });
});

app.get('/materials', requireLogin, (req, res) => {
  const db = loadDB();
  res.render('materials', {
    username: req.session.adminUsername,
    materials: db.materials,
    message: req.query.message || null
  });
});

app.get('/materials/add', requireLogin, (req, res) => {
  res.render('add_material', { username: req.session.adminUsername });
});

app.post('/materials/add', requireLogin, (req, res) => {
  const db = loadDB();
  const { name, unit, quantity, min_stock, location } = req.body;

  db.materials.push({
    id: db.nextMaterialId++,
    name: name.trim(),
    unit: unit.trim(),
    quantity: parseFloat(quantity) || 0,
    min_stock: parseFloat(min_stock) || 10,
    location: location ? location.trim() : '',
    created_at: new Date().toISOString()
  });

  saveDB(db);
  res.redirect('/materials?message=Material added successfully');
});

app.get('/materials/:id/edit', requireLogin, (req, res) => {
  const db = loadDB();
  const material = db.materials.find(m => m.id === parseInt(req.params.id));
  if (!material) return res.redirect('/materials');
  res.render('edit_material', { username: req.session.adminUsername, material });
});

app.post('/materials/:id/edit', requireLogin, (req, res) => {
  const db = loadDB();
  const id = parseInt(req.params.id);
  const material = db.materials.find(m => m.id === id);
  if (!material) return res.redirect('/materials');

  material.name = req.body.name.trim();
  material.unit = req.body.unit.trim();
  material.min_stock = parseFloat(req.body.min_stock) || 10;
  material.location = req.body.location ? req.body.location.trim() : '';

  saveDB(db);
  res.redirect('/materials?message=Material updated');
});

app.post('/materials/:id/delete', requireLogin, (req, res) => {
  const db = loadDB();
  const id = parseInt(req.params.id);
  db.materials = db.materials.filter(m => m.id !== id);
  saveDB(db);
  res.redirect('/materials?message=Material deleted');
});

app.post('/materials/:id/stock', requireLogin, (req, res) => {
  const db = loadDB();
  const id = parseInt(req.params.id);
  const { action, quantity, note } = req.body;
  const qty = parseFloat(quantity);

  if (!qty || qty <= 0) {
    return res.redirect('/materials?message=Quantity must be greater than 0');
  }

  const material = db.materials.find(m => m.id === id);
  if (!material) return res.redirect('/materials');

  if (action === 'OUT' && material.quantity < qty) {
    return res.redirect('/materials?message=Not enough stock!');
  }

  material.quantity = action === 'IN' ? material.quantity + qty : material.quantity - qty;

  db.transactions.push({
    id: db.nextTransactionId++,
    material_id: id,
    type: action,
    quantity: qty,
    note: note || '',
    admin_username: req.session.adminUsername,
    created_at: new Date().toISOString()
  });

  saveDB(db);
  res.redirect('/materials?message=Stock ' + action + ' recorded successfully');
});

app.get('/history', requireLogin, (req, res) => {
  const db = loadDB();
  const transactions = db.transactions
    .slice()
    .reverse()
    .map(t => {
      const mat = db.materials.find(m => m.id === t.material_id);
      return { ...t, material_name: mat ? mat.name : 'Deleted Material' };
    });

  res.render('history', {
    username: req.session.adminUsername,
    transactions
  });
});

// ---------- Start ----------
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
