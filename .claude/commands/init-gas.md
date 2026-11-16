---
description: Initialise le projet Apps Script (clasp + squelette d'app conforme aux bonnes pratiques)
argument-hint: "[description courte de l'app]"
---

# /init-gas — squelette du projet

Contexte donné : `$ARGUMENTS`

À faire **une seule fois**. Si `src/Code.js` existe déjà, s'arrêter et le dire.

## 1. Questions (une seule fois, regroupées)

Poser en un seul message, avec une recommandation pour chacune :
1. **Mode** : standalone (`openById`, IDs en ScriptProperties — recommandé, comme tes autres apps)
   ou lié à un classeur ?
2. **Accès web app** : `DOMAIN` (compte Workspace) / `ANYONE` (compte Google) / `ANYONE_ANONYMOUS` (public) ?
   et `executeAs` : `USER_DEPLOYING` (recommandé) ou `USER_ACCESSING` ?
3. **Projet Apps Script** : en créer un nouveau (`clasp create`) ou lier un existant (scriptId) ?
4. **Données** : quelles feuilles au départ (ex. Equipes, Joueurs, Matchs, _Users) ?

## 2. Créer

- `.clasp.json` avec `"rootDir": "src"` (via `clasp create --type webapp --title "<Nom du projet>" --rootDir src`
  ou `clasp clone <scriptId> --rootDir src`). Vérifier ensuite que `rootDir` vaut bien `src`.
- `src/appsscript.json` : V8, `Europe/Paris`, `exceptionLogging: STACKDRIVER`, section `webapp`
  selon les réponses, `oauthScopes` minimaux et explicites.
- Squelette, en suivant **à la lettre** `.claude/reference/gas-bonnes-pratiques.md` §2-4 :
  - `AUtils.js` (`withLock_`, `sanitizeText_`, `isValidEmail_`, `toIso_`)
  - `Config.js` (`CONFIG` : `TZ`, `PROPS` (clés ScriptProperties), `SHEETS`, `COLS` base 0, `CACHE`, `LIMITS`)
  - `CacheManager.js` (chunking), `DataService.js` (seul accès Sheets, mémo `openById`, lecture batch,
    écriture sous lock, compteur d'ID), `AccessControl.js` (`requireAccess_`, `requireAdmin_` via feuille `_Users`)
  - `Code.js` (`doGet`, `include_`, `loadInitialData` gardée), `Setup.js` (`setup_()` : crée les feuilles
    + en-têtes, idempotent ; `setProps_()` documenté)
  - `Index.html`, `Styles.html`, `Utils.html` (`el`, `escapeHtml`, `showToast`, `debounce`), `Store.html`,
    `App.html` (chargement initial en 1 RPC, gestion d'erreur)
- `tests/` : un test par module serveur créé (au minimum CacheManager chunking, DataService lecture/écriture,
  refus d'accès d'une RPC).
- `docs/ARCHITECTURE.md` et `docs/SCHEMA_DONNEES.md` initiaux ; compléter la section **Projet** de `CLAUDE.md`.

## 3. Vérifier

`npm run check` vert. Lister ensuite à l'utilisateur les étapes manuelles :
ScriptProperties à renseigner, `setup_()` à exécuter une fois depuis l'éditeur, `clasp push`, ouvrir /dev.
