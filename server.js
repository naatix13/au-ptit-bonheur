// Au P'tit Bonheur — serveur sans dépendance. Lancer : node server.js
// Mot de passe admin : variable d'environnement ADMIN_PASSWORD (obligatoire en production).
// Mails de réservation (Brevo, gratuit 300/jour) : BREVO_API_KEY + MAIL_FROM (adresse expéditrice validée dans Brevo).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.ADMIN_PASSWORD || 'bonheur';
const DATA = path.join(__dirname, 'data.json');
const PUBLIC = path.join(__dirname, 'public');
// Premier lancement : le vrai data.json (avis, réservations) n'est pas versionné, on part de l'exemple.
if (!fs.existsSync(DATA)) fs.copyFileSync(path.join(__dirname, 'data.example.json'), DATA);
const sessions = new Set(); // shortcut: sessions en mémoire, perdues au redémarrage (il suffit de se reconnecter)

const MAIL_KEY = process.env.BREVO_API_KEY;
const MAIL_FROM = process.env.MAIL_FROM;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function sendMail(to, subject, text) {
  if (!MAIL_KEY || !MAIL_FROM) throw new Error('Envoi de mail non configuré (BREVO_API_KEY / MAIL_FROM).');
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': MAIL_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sender: { email: MAIL_FROM, name: "Au P'tit Bonheur" }, to: [{ email: to }], subject, textContent: text }),
  });
  if (!r.ok) throw new Error('Brevo ' + r.status + ' : ' + (await r.text()));
}

function notifyReservation(data, r) {
  const to = data.reglages?.emailReservations;
  if (!to) return;
  const date = new Date(r.date + 'T00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const text = `Nouvelle demande de réservation\n\n${date} à ${r.heure} — ${r.personnes} personne(s)\nNom : ${r.nom}\nTéléphone : ${r.tel}\nEmail : ${r.email || '—'}\nMessage : ${r.message || '—'}\n\nÀ confirmer dans l'espace admin.`;
  // ne bloque pas le client : la réservation est déjà enregistrée, un échec de mail est juste journalisé
  sendMail(to, `Réservation ${r.date} ${r.heure} — ${r.nom} (${r.personnes} pers.)`, text).catch((e) => console.error('Mail réservation :', e.message));
}

function notifyClient(data, r) {
  const i = data.infos;
  const date = new Date(r.date + 'T00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const signature = `${i.nom}\n${i.adresse}\n${i.telephone}`;
  const [subject, text] = r.statut === 'confirmée'
    ? [`Réservation confirmée — ${i.nom}`, `Bonjour ${r.nom},\n\nVotre réservation est confirmée : ${date} à ${r.heure}, pour ${r.personnes} personne(s).\n\nÀ très bientôt !\n${signature}\n\nUn empêchement ? Merci de nous prévenir par téléphone.`]
    : [`Réservation non disponible — ${i.nom}`, `Bonjour ${r.nom},\n\nNous sommes désolés, nous ne pouvons pas accepter votre réservation du ${date} à ${r.heure} pour ${r.personnes} personne(s).${r.motif ? `\n\nMotif : ${r.motif}` : ''}\n\nN'hésitez pas à nous appeler pour trouver un autre créneau.\n\n${signature}`];
  sendMail(r.email, subject, text).catch((e) => console.error('Mail client :', e.message));
}

const load = () => JSON.parse(fs.readFileSync(DATA, 'utf8'));
function save(d) {
  fs.writeFileSync(DATA + '.tmp', JSON.stringify(d, null, 2));
  // Windows : OneDrive/antivirus verrouillent parfois le fichier un instant (EPERM) → on réessaie
  for (let i = 0; ; i++) {
    try { return fs.renameSync(DATA + '.tmp', DATA); }
    catch (e) { if (i >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); }
  }
}

const send = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
};

const readBody = (req) => new Promise((ok, ko) => {
  let s = '';
  req.on('data', (c) => { s += c; if (s.length > 1e5) { ko(new Error('trop gros')); req.destroy(); } });
  req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch (e) { ko(e); } });
});

const readRaw = (req, max) => new Promise((ok, ko) => {
  const chunks = []; let n = 0;
  req.on('data', (c) => { n += c.length; if (n > max) { ko(new Error('trop gros')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => ok(Buffer.concat(chunks)));
});

const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);

function validReservation(b) {
  const r = {
    nom: str(b.nom, 80), tel: str(b.tel, 30), email: str(b.email, 120),
    date: str(b.date, 10), heure: str(b.heure, 5), personnes: parseInt(b.personnes, 10),
    message: str(b.message, 500),
  };
  if (!r.nom || !r.tel) return 'Nom et téléphone obligatoires.';
  if (r.email && !EMAIL_RE.test(r.email)) return 'Adresse email invalide.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !/^\d{2}:\d{2}$/.test(r.heure)) return 'Date ou heure invalide.';
  if (r.date < new Date().toISOString().slice(0, 10)) return 'La date est passée.';
  if (!(r.personnes >= 1 && r.personnes <= 30)) return 'Nombre de personnes entre 1 et 30.';
  return r;
}

function validPlat(b) {
  const p = { nom: str(b.nom, 100), description: str(b.description, 400), prix: Number(b.prix), categorie: str(b.categorie, 50), image: str(b.image, 500), une: b.une === true || b.une === 'on' };
  if (!p.nom || !p.categorie || !(p.prix >= 0)) return null;
  if (p.image && !/^https?:\/\//.test(p.image) && !/^\/uploads\/[a-f0-9]+\.jpg$/.test(p.image)) p.image = '';
  return p;
}

async function api(req, res, url) {
  const m = req.method;
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  // corps lu AVANT de charger les données : entre load() et save() plus aucun await, donc pas d'écriture perdue entre deux requêtes
  const body = (m === 'POST' || m === 'PUT') && url.pathname !== '/api/upload' ? await readBody(req) : {};
  const data = load();

  // --- public ---
  if (m === 'GET' && url.pathname === '/api/site') {
    const { reservations, reglages, ...pub } = data;
    return send(res, 200, pub);
  }
  if (m === 'POST' && url.pathname === '/api/reservations') {
    const r = validReservation(body);
    if (typeof r === 'string') return send(res, 400, { error: r });
    data.reservations.push({ id: crypto.randomUUID(), statut: 'en attente', creeLe: new Date().toISOString(), ...r });
    save(data);
    notifyReservation(data, r);
    return send(res, 201, { ok: true });
  }
  if (m === 'POST' && url.pathname === '/api/login') {
    const { password } = body;
    const a = Buffer.from(String(password || '')), b = Buffer.from(PASSWORD);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return send(res, 401, { error: 'Mot de passe incorrect.' });
    const token = crypto.randomBytes(24).toString('hex');
    sessions.add(token);
    return send(res, 200, { token });
  }

  // --- admin ---
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  if (!sessions.has(token)) return send(res, 401, { error: 'Non connecté.' });

  if (m === 'GET' && url.pathname === '/api/admin') return send(res, 200, { ...data, mailActif: !!(MAIL_KEY && MAIL_FROM) });

  if (m === 'PUT' && url.pathname === '/api/reglages') {
    const email = str(body.emailReservations, 120);
    if (email && !EMAIL_RE.test(email)) return send(res, 400, { error: 'Adresse email invalide.' });
    data.reglages = { ...data.reglages, emailReservations: email };
    save(data);
    return send(res, 200, data.reglages);
  }
  if (m === 'POST' && url.pathname === '/api/reglages/test') {
    const to = data.reglages?.emailReservations;
    if (!to) return send(res, 400, { error: "Enregistrez d'abord une adresse." });
    try { await sendMail(to, "Test — Au P'tit Bonheur", 'Les notifications de réservation fonctionnent.'); }
    catch (e) { return send(res, 502, { error: e.message }); }
    return send(res, 200, { ok: true });
  }

  // photo envoyée depuis l'admin : l'admin la convertit en JPEG avant l'envoi, on n'accepte donc que du JPEG
  if (m === 'POST' && url.pathname === '/api/upload') {
    let buf;
    try { buf = await readRaw(req, 3e6); } catch { return send(res, 413, { error: 'Image trop lourde (3 Mo max).' }); }
    if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return send(res, 400, { error: 'Image JPEG attendue.' });
    const dir = path.join(PUBLIC, 'uploads');
    fs.mkdirSync(dir, { recursive: true });
    const name = crypto.randomBytes(12).toString('hex') + '.jpg';
    fs.writeFileSync(path.join(dir, name), buf);
    return send(res, 201, { url: '/uploads/' + name }); // shortcut: les anciennes photos remplacées restent sur le disque, à nettoyer si le dossier grossit
  }

  if (parts[1] === 'plats') {
    if (m === 'POST') {
      const p = validPlat(body);
      if (!p) return send(res, 400, { error: 'Nom, catégorie et prix obligatoires.' });
      data.plats.push({ id: crypto.randomUUID(), ...p });
    } else {
      const i = data.plats.findIndex((p) => p.id === parts[2]);
      if (i < 0) return send(res, 404, { error: 'Plat introuvable.' });
      if (m === 'PUT') {
        const p = validPlat(body);
        if (!p) return send(res, 400, { error: 'Nom, catégorie et prix obligatoires.' });
        data.plats[i] = { id: parts[2], ...p };
      } else if (m === 'DELETE') data.plats.splice(i, 1);
    }
    save(data);
    return send(res, 200, data.plats);
  }

  if (parts[1] === 'reservations' && parts[2]) {
    const i = data.reservations.findIndex((r) => r.id === parts[2]);
    if (i < 0) return send(res, 404, { error: 'Réservation introuvable.' });
    if (m === 'PUT') {
      const { statut } = body;
      if (!['en attente', 'confirmée', 'refusée'].includes(statut)) return send(res, 400, { error: 'Statut invalide.' });
      const r = data.reservations[i];
      const change = r.statut !== statut;
      r.statut = statut;
      if (statut === 'refusée') r.motif = str(body.motif, 300);
      if (change && statut !== 'en attente' && r.email) notifyClient(data, r); // un mail par changement vers « confirmée » ou « refusée »
    } else if (m === 'DELETE') data.reservations.splice(i, 1);
    save(data);
    return send(res, 200, data.reservations);
  }

  // horaires, infos, avis : remplacement complet de la section
  if (m === 'PUT' && ['horaires', 'infos', 'avis'].includes(parts[1])) {
    const b = body;
    if (parts[1] === 'horaires') {
      if (!Array.isArray(b)) return send(res, 400, { error: 'Format invalide.' });
      data.horaires = b.slice(0, 7).map((h) => ({ jour: str(h.jour, 20), midi: str(h.midi, 30), soir: str(h.soir, 30) }));
    } else if (parts[1] === 'avis') {
      if (!Array.isArray(b)) return send(res, 400, { error: 'Format invalide.' });
      data.avis = b.slice(0, 30).map((a) => ({ auteur: str(a.auteur, 60), note: Math.min(5, Math.max(1, parseInt(a.note, 10) || 5)), texte: str(a.texte, 600) })).filter((a) => a.auteur && a.texte);
    } else {
      for (const k of Object.keys(data.infos)) if (k in b) data.infos[k] = str(b[k], 4000);
    }
    save(data);
    return send(res, 200, data[parts[1]]);
  }

  send(res, 404, { error: 'Introuvable.' });
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    const p = url.pathname.replace(/\/$/, '') || '/';
    const page = ['/', '/carte', '/histoire', '/avis', '/infos', '/reserver'].includes(p) ? 'index.html' : p === '/admin' ? 'admin.html' : p;
    let file = path.normalize(path.join(PUBLIC, page));
    if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('Page introuvable'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(buf);
    });
  } catch (e) {
    console.error(req.method, url.pathname, e.message);
    if (e instanceof SyntaxError || e.message === 'trop gros') send(res, 400, { error: 'Requête invalide.' });
    else send(res, 500, { error: 'Erreur du serveur, réessayez.' });
  }
}).listen(PORT, () => {
  console.log(`Au P'tit Bonheur → http://localhost:${PORT}  (admin : /admin)`);
  if (!process.env.ADMIN_PASSWORD) console.warn('⚠ ADMIN_PASSWORD non défini : mot de passe par défaut "bonheur".');
});
