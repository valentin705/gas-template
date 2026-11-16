# {{NOM_DU_PROJET}}

## Projet

> **À compléter au premier échange** : objectif de l'app, utilisateurs, modules, classeurs Google
> Sheets utilisés. Garder cette section courte (10-15 lignes) ; le détail va dans `docs/`.

- **Type** : Google Apps Script, web app (mode à confirmer : standalone `openById` ou lié à un classeur)
- **Langue** : français pour l'UI, les données et la doc ; anglais pour les noms de fonctions techniques
- **Timezone** : Europe/Paris

## Mode de travail

**Début de session** : le hook `SessionStart` (`scripts/hooks/session-sync.mjs`) synchronise le repo
(`git pull --ff-only` seulement si la copie est propre et en retard). S'il remonte un message `[Synchro git]`
avec ⚠️, le signaler à l'utilisateur **avant toute autre action** et attendre sa décision.

L'utilisateur donne des fonctionnalités, des bugs ou des changements en langage naturel.
Tu les implémentes **directement**, sans attendre de commande :

1. Lire les fichiers concernés (et `docs/ARCHITECTURE.md` s'il existe) avant de modifier.
2. Fonctionnalité non triviale → annoncer un plan de 3 à 6 lignes (fichiers touchés, flux de données), puis coder.
   Bug → trouver la **cause racine** avant de corriger ; fix minimal, pas de refactoring en même temps.
3. Respecter les règles ci-dessous et `.claude/reference/gas-bonnes-pratiques.md`.
4. Après chaque modif de code : `npm run check` (lint GAS + tests). Corriger ce qui casse.
5. Fin de tâche : 2-3 lignes sur ce qui a changé + ce qu'il faut vérifier à la main. Pas de long rapport :
   l'audit complet, la doc et la QA se font avec **`/audit`**.

Si une demande est ambiguë sur le **métier** (règle de calcul, droits, contenu affiché), poser
la question. Si c'est technique, choisir l'option conforme aux règles et le dire.

## Commandes

| Commande | Rôle |
|---|---|
| `/audit` | Fin de cycle : audit (sécurité, fiabilité, perf GAS) → corrections sûres → tests auto → doc → **liste de tests QA manuels**. Périmètre par défaut : tout ce qui n'est pas commité. `/audit complet` = tout `src/`. `/audit src/X.js` = ce fichier. |
| `/deploy` | Vérifications + `clasp push` + mise à jour du déploiement (demande confirmation). |
| `/init-gas` | Une seule fois : génère le squelette d'app (Config, Code, DataService, CacheManager, Store…). |

`npm run check` = `npm run lint:gas` (`scripts/gas-lint.mjs`) + `npm test` (`node --test`, zéro dépendance).

## Structure

```
src/            code poussé par clasp (rootDir) — .js serveur + .html client + appsscript.json
tests/          tests Node (node:test) — tests/gas-env.mjs simule le runtime GAS
scripts/        gas-lint.mjs (règles GAS statiques), hooks Claude
docs/           ARCHITECTURE.md, SCHEMA_DONNEES.md, GUIDE_UTILISATEUR.md, audits/
.claude/        agents/, commands/, reference/gas-bonnes-pratiques.md
```

## Règles (non négociables)

1. **Ne jamais modifier `.clasp.json` ni `src/appsscript.json`** (scopes, accès webapp) sans demander.
2. **Ne jamais `clasp push` / deploy, `git commit` / push** sans demande explicite.
3. **Module IIFE** pour tout module : `const X = (() => { ...; return { api }; })();`
4. **Aucune fonction globale `_xxx()`**. Les fonctions globales sans suffixe `_` sont des RPC publiques
   → elles commencent par un **contrôle d'accès**. Helpers globaux non exposés → suffixe `_`.
5. **Constantes → `Config.js`** (noms de feuilles, index de colonnes, TTL, libellés, statuts). Pas de magic string.
6. **`SpreadsheetApp` uniquement dans `DataService.js`**. Logique métier dans `*Engine.js` (pure, testable). UI dans `*Components.html`.
7. **Lectures batch** (`getValues` une fois) via `CacheManager.getOrCompute` ; **écritures batch** (`setValues`) ; jamais d'I/O Sheets dans une boucle.
8. **LockService** pour tout read-modify-write, puis invalidation ciblée du cache.
9. **IDs de classeurs, emails, secrets → PropertiesService**, jamais en dur dans `src/`.
10. **XSS** : `textContent` ou `Utils.escapeHtml()` pour tout contenu dynamique. Pas d'`eval`.
11. **Validation serveur** de toute entrée RPC (type, longueur, liste blanche) ; préfixer `'` les saisies commençant par `= + - @`.
12. **Optimistic update** sur tout CRUD client (patch Store → re-render → serveur en fond → rollback sur échec).
13. **Limites GAS** : 6 min/exécution, 100 Ko/clé de cache (chunking), ~256 Ko de payload RPC, 50 000 caractères/cellule, 20 triggers. Pas de limite de 50 fichiers.
14. **Pas de dépendance externe côté serveur** ; côté client, vanilla JS (CDN seulement si indispensable, version figée).
15. **Tests** : toute logique métier ajoutée dans un `*Engine.js` a un test dans `tests/`.

## Documentation

- CLAUDE.md reste **court (< 200 lignes)** : règles et carte du projet seulement.
  Le détail d'un module, d'une feuille ou d'une décision va dans `docs/` (lien depuis ici si utile).
- `CHANGELOG.md` : section `## Non publié` complétée par `/audit`, vidée au `/deploy`.
