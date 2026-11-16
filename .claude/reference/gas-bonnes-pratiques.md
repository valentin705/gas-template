# Google Apps Script — Bonnes pratiques de référence

> Consolidé à partir des projets AppAtelierRegional, Outil_Diag_DTS, AppCycle, Cestas (2025-2026).
> Lu par les agents à la demande. Ne pas dupliquer dans CLAUDE.md : CLAUDE.md ne garde que les règles.

---

## 1. Limites réelles de la plateforme

| Limite | Valeur | Conséquence |
|---|---|---|
| Exécution | **6 min** max (30 s pour custom function / add-on) | Traitement long → découper en lots + trigger de reprise, ou curseur dans PropertiesService |
| `CacheService` | **100 Ko / clé**, TTL max 6 h, 1000 clés `putAll` | Chunking obligatoire au-delà de ~90 Ko |
| `PropertiesService` | **9 Ko / valeur**, 500 Ko / store | Pas de gros JSON dedans. Uniquement IDs, compteurs, petits réglages |
| Payload `google.script.run` | **~256 Ko** pratique | Filtrer/projeter côté serveur, paginer |
| Cellule Sheets | **50 000 caractères** | Garde de taille avant d'écrire un JSON dans une cellule (marge : 45 000) |
| Spreadsheet | 10 M cellules | Archiver les vieilles lignes dans un autre classeur |
| Triggers | **20 / utilisateur / script** | Installation idempotente (supprimer avant de recréer) |
| Exécutions simultanées | 30 / utilisateur | LockService pour les écritures |
| Emails | 100/jour (Gmail) · 1 500/jour (Workspace) | try/catch best-effort + rate-limit + `MailApp.getRemainingDailyQuota()` |
| UrlFetch | 20 000/jour (Gmail) · 100 000/jour (Workspace) | Cache des réponses, `muteHttpExceptions: true` |
| Taille du projet | **≈ 10 Mo** (non officiel) | ⚠️ Il n'y a **pas** de limite de 50 fichiers (le « 50 » de la doc = projets créés par jour). Découper un fichier ne coûte rien |
| Éditeur web | lent au-delà de ~5 000 lignes/fichier | Découper par domaine |

Quotas complets : https://developers.google.com/apps-script/guides/services/quotas

---

## 2. Architecture standard (web app)

```
src/
├── appsscript.json         manifest (V8, timeZone Europe/Paris, webapp, scopes minimaux)
├── AUtils.js               helpers serveur partagés (préfixe A = chargé en premier)
├── Config.js               CONFIG : toutes les constantes, noms de sheets, index colonnes
├── Code.js                 doGet / include_ / RPC exposées (fines : contrôle d'accès → délègue)
├── CacheManager.js         getOrCompute + chunking + invalidation
├── DataService.js          SEUL point d'accès à SpreadsheetApp (lecture batch, écriture sous lock)
├── <Domaine>Engine.js      logique métier pure (testable : pas d'appel GAS direct)
├── Index.html              squelette + include_ des fragments
├── Styles.html             CSS
├── Store.html              état client réactif (get / update / subscribe)
├── Utils.html              helpers DOM (el, escapeHtml, showToast, debounce)
├── App.html                contrôleur client (navigation, chargement initial)
└── <Domaine>Components.html  renderers UI
```

**Ordre de chargement** : les `.js` sont évalués **par ordre alphabétique** dans un scope global
unique. Une constante utilisée au top-level d'un autre fichier doit venir d'un fichier dont le nom
trie avant (d'où `AUtils.js`). Dans les fonctions, l'ordre ne compte pas.

**Séparation des responsabilités**
- `Code.js` : RPC = contrôle d'accès + validation + appel Engine/DataService. Pas de logique.
- `DataService` : I/O Sheets uniquement. Aucun autre fichier n'appelle `SpreadsheetApp`.
- `*Engine` : logique métier pure, reçoit des données, renvoie des données → testable en Node.
- `*Components.html` : rendu uniquement. Lit `Store`, ne parle au serveur que via `App`/actions.

---

## 3. Patterns de code obligatoires

### Module IIFE (serveur et client)
```javascript
const TournoiEngine = (() => {
  function _calculerClassement(matchs) { /* privé */ }
  function getClassement(tournoiId) { /* public */ }
  return { getClassement };
})();
```
Jamais de `function _xxx()` au scope global : toute fonction globale **non suffixée `_`** est
appelable par n'importe quel client via `google.script.run`.

### Suffixe `_` = non exposé
`google.script.run` ignore les fonctions globales dont le nom **finit** par `_`.
Helpers globaux (`include_`, `setup_`, `requireAdmin_`) → suffixe `_`.
Toute fonction globale **sans** suffixe est une RPC publique → elle DOIT commencer par un contrôle d'accès.

### RPC gardée
```javascript
function saveMatch(payload) {
  const user = requireAccess_('tournois');          // 1. contrôle d'accès
  const data = TournoiValidation.match(payload);    // 2. validation / troncature serveur
  return TournoiService.saveMatch(data, user);      // 3. délégation
}
```
- Ne jamais faire confiance au client (rôle, email, IDs) : relire l'identité via
  `Session.getActiveUser().getEmail()` (fiable en domaine Workspace, vide en grand public).
- Renvoyer des objets simples (pas de `Date` → passer en ISO string ; pas d'`undefined` dans les tableaux).
- Erreur métier → `throw new Error('message lisible')` ; le client l'affiche via `withFailureHandler`.

### Lecture batch + cache
```javascript
function getEquipes() {
  return CacheManager.getOrCompute('equipes_v1', CONFIG.CACHE.TTL_COURT, () => {
    const values = _sheet(CONFIG.SHEETS.EQUIPES).getDataRange().getValues();
    const [, ...rows] = values;                         // retirer l'en-tête
    return rows.filter(r => r[0] !== '').map(_rowToEquipe);
  });
}
```
- Un seul `getValues()` par feuille, jamais `getValue()` dans une boucle.
- Filtrer les lignes vides de fin de feuille.
- Clés de cache **versionnées** (`_v2`) quand la forme des objets change : le cache survit au
  déploiement et est partagé entre /dev et /exec.

### Écriture sous lock
```javascript
function _withLock(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('Serveur occupé, réessaie dans un instant.');
  try { return fn(); }
  finally { lock.releaseLock(); }
}
```
- Tout **read-modify-write** (incrément, upsert, suppression par recherche) sous `_withLock`.
- Écritures groupées : `setValues()` sur un bloc, pas `setValue()` en boucle.
- Après écriture : `CacheManager.invalidate(...)` des clés concernées (ciblé, pas tout le cache).
- `SpreadsheetApp.flush()` seulement si une lecture suit immédiatement dans la même exécution.

### IDs
- Jamais « dernière ligne + 1 » (cassé par tri/suppression manuelle).
- Compteur dans `PropertiesService` incrémenté **sous lock**, ou `Utilities.getUuid()`.

### Recherche de ligne par ID
Lire la colonne ID une fois, `indexOf`, puis écrire la ligne : `row = index + 2` (en-tête + base 1).
Toujours re-vérifier l'ID **dans le lock** (la ligne a pu bouger).

### CacheManager avec chunking
```javascript
const CacheManager = (() => {
  const CHUNK = 90 * 1024;
  const cache = () => CacheService.getScriptCache();
  function get(key) {
    const head = cache().get(key);
    if (head === null) return null;
    if (!head.startsWith('__chunks:')) return JSON.parse(head);
    const n = Number(head.slice(9));
    const keys = Array.from({ length: n }, (_, i) => `${key}__${i}`);
    const parts = cache().getAll(keys);
    if (keys.some(k => parts[k] == null)) return null;   // chunk expiré → recalcul
    return JSON.parse(keys.map(k => parts[k]).join(''));
  }
  function put(key, value, ttl) {
    const s = JSON.stringify(value);
    if (s.length <= CHUNK) return cache().put(key, s, ttl);
    const map = {}; let n = 0;
    for (let i = 0; i < s.length; i += CHUNK) map[`${key}__${n++}`] = s.slice(i, i + CHUNK);
    cache().putAll(map, ttl);
    cache().put(key, `__chunks:${n}`, ttl);
  }
  function getOrCompute(key, ttl, compute) {
    const hit = get(key); if (hit !== null) return hit;
    const v = compute(); put(key, v, ttl); return v;
  }
  function invalidate(...keys) { cache().removeAll(keys); }
  return { get, put, getOrCompute, invalidate };
})();
```

### Triggers idempotents
```javascript
function installTriggers_() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'nightlyJob_')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('nightlyJob_').timeBased().everyDays(1).atHour(3).create();
}
```
Traitement long : boucle avec `if (Date.now() - start > 5 * 60 * 1000) { sauver curseur; return; }`.

### Emails
```javascript
try {
  if (MailApp.getRemainingDailyQuota() < 1) throw new Error('quota');
  MailApp.sendEmail({ to, subject, htmlBody });
} catch (e) { console.error('Mail non envoyé', e); }   // jamais bloquant pour l'action principale
```
Rate-limit par utilisateur (compteur `CacheService` avec TTL) sur toute action qui envoie un mail.

---

## 4. Client (HtmlService)

- `doGet` : `HtmlService.createTemplateFromFile('Index').evaluate()
  .setTitle(...).addMetaTag('viewport','width=device-width, initial-scale=1')
  .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT)` (ALLOWALL seulement si iframe voulue).
- `include_(name)` → `HtmlService.createHtmlOutputFromFile(name).getContent()`, utilisé via `<?!= include_('Styles') ?>`.
- `<?= ?>` échappe, `<?!= ?>` n'échappe pas → `<?!= ?>` **uniquement** pour `include_`.
- **XSS** : tout contenu dynamique via `textContent` ou `Utils.escapeHtml()`. `innerHTML` avec
  interpolation de données = défaut.
- **Chargement initial en 1 RPC** (`loadInitialData`) qui agrège tout ce que l'écran d'accueil
  affiche, puis chargement différé du reste. Jamais d'appels RPC séquentiels en cascade.
- **Optimistic update obligatoire sur tout CRUD** :
  1. patch local du Store → fermer la modale → re-render → toast « ✓ »
  2. `google.script.run.withFailureHandler(rollback).rpc(...)` en arrière-plan
  3. rollback = recharger depuis le serveur + toast « ❌ message »
  Si le serveur calcule des champs dérivés, dupliquer le calcul côté client avec le commentaire
  `// DUPLICATION INTENTIONNELLE (client/serveur ne partagent pas de code en GAS) — voir X.js`.
- Désactiver le bouton de soumission pendant l'appel (double clic = double écriture).
- Pas de framework ni de bundler. CDN externe seulement si vraiment nécessaire, version figée.

---

## 5. Sécurité & configuration

- **IDs de spreadsheets, emails perso, clés API → `PropertiesService.getScriptProperties()`**,
  jamais en dur dans le code versionné. `Config.js` ne contient que des clés de propriétés.
- Manifest : `runtimeVersion: V8`, `timeZone: Europe/Paris`, scopes **minimaux** déclarés
  explicitement (`spreadsheets.currentonly` si container-bound, pas `drive` complet si
  `drive.file` suffit).
- `webapp.access` : `DOMAIN` pour un outil interne ; `ANYONE` / `ANYONE_ANONYMOUS` seulement si
  public assumé, et alors aucune RPC ne doit exposer de données sans contrôle.
- `executeAs: USER_DEPLOYING` = tout s'exécute avec les droits du propriétaire → le contrôle
  d'accès applicatif (table `_Users`) est la seule barrière.
- Pas d'`eval`, pas de `new Function`, pas de HTML construit depuis une saisie non échappée.
- Formules : une valeur saisie commençant par `=`, `+`, `-`, `@` écrite dans une cellule devient
  une formule → préfixer par `'` (injection de formule).
- Valeurs numériques-texte (téléphone, code postal, ID long) : forcer le format texte
  (`setNumberFormat('@')`) sinon perte des 0 initiaux / notation scientifique.

---

## 6. Pièges classiques

- `getValues()` renvoie toujours un tableau 2D, même pour une cellule.
- Index de colonnes : `CONFIG.COLS.X` en **base 0** sur le tableau ; `getRange` en **base 1**.
- Dates : les cellules date reviennent en objets `Date` ; formater avec
  `Utilities.formatDate(d, CONFIG.TZ, 'yyyy-MM-dd')`. Le timezone du manifest compte.
- `CacheService` stocke des strings → `JSON.stringify` / `JSON.parse`.
- `google.script.run` est asynchrone et **ne renvoie rien** : tout passe par les handlers.
- Objets `Date` non transmissibles proprement au client → ISO string.
- Une RPC qui lève une exception non attrapée affiche un message technique → message métier.
- `Session.getActiveUser().getEmail()` est vide pour un utilisateur hors domaine en `USER_DEPLOYING`.
- Les deux URL : `/dev` = dernier code poussé (propriétaire seulement), `/exec` = version déployée.
- Classes CSS construites par concaténation (`'badge-' + statut`) : un grep littéral ne les trouve
  pas → ne pas supprimer une règle CSS « inutilisée » sans chercher les concaténations.

---

## 7. Déploiement (clasp 3.x)

```bash
clasp push                     # pousse src/ → HEAD (/dev)
clasp create-version "desc"    # fige une version
clasp list-deployments         # récupérer l'ID du déploiement de prod
clasp update-deployment <id>   # met à jour /exec en gardant la même URL   (vérifier : clasp --help)
```
⚠️ `clasp create-deployment` sans ID crée une **nouvelle URL** : les utilisateurs gardent l'ancienne.
Rollback : redéployer l'ancienne version sur le même ID de déploiement.
