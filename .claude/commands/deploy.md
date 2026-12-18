---
description: Vérifie, pousse le code avec clasp et met à jour le déploiement web app existant (même URL)
argument-hint: "[push]  (push = seulement clasp push vers /dev, sans toucher au déploiement)"
---

# /deploy

Argument : `$ARGUMENTS`

> Alternative sans PC : un push sur main touchant `src/` lance `clasp push` via GitHub Actions
> (`.github/workflows/deploy-gas.yml`) = /dev seulement. La prod (/exec) reste manuelle (éditeur Apps Script ou étape 3 ci-dessous).

## 1. Pré-vol (bloquant)

- `npm run check` doit être vert. Sinon : s'arrêter et montrer les erreurs.
- `git status --short` : s'il y a du non commité, le signaler et demander si on continue
  (recommandé : `/audit` puis commit avant de déployer).
- `.clasp.json` existe et `rootDir` vaut `src`. Sinon : renvoyer vers `/init-gas`.
- `CHANGELOG.md` : la section `## Non publié` résume ce qui part. Si elle est vide, le signaler.
- `clasp --help` pour confirmer les noms de commandes de la version installée (clasp 3.x).

## 2. Push vers /dev

Demander confirmation, puis :
```bash
clasp push
```
Si argument `push` : s'arrêter ici et rappeler de tester sur l'URL /dev.

## 3. Mise à jour de /exec (prod)

Demander confirmation explicite (« déployer en prod ? »), puis :
```bash
clasp create-version "<résumé CHANGELOG en une ligne>"
clasp list-deployments              # repérer l'ID du déploiement de prod (pas @HEAD)
clasp update-deployment <deploymentId>   # même URL pour les utilisateurs
```
⚠️ Ne jamais créer un nouveau déploiement à la place (nouvelle URL = utilisateurs sur l'ancienne version),
sauf premier déploiement : `clasp create-deployment --description "v1"`, puis noter l'ID dans `docs/ARCHITECTURE.md`.

## 4. Après

- `CHANGELOG.md` : renommer `## Non publié` en `## vN — AAAA-MM-JJ` et recréer une section `## Non publié` vide.
- Rappeler : vider/versionner les clés de cache si la forme des données a changé (le cache survit au déploiement).
- Smoke test à faire sur /exec : chargement sans erreur console + l'action principale du changement.
- Rollback si besoin : `clasp update-deployment <deploymentId> --versionNumber <version précédente>`
  (vérifier l'option exacte avec `clasp update-deployment --help`).
