# Changelog

Complété par `/audit`, versionné par `/deploy`. Une puce par changement, avec le **pourquoi** des décisions.

## Non publié
- **Déploiement automatique** : workflow GitHub Actions `deploy-gas.yml` — push sur main touchant `src/` → `npm run check` + `clasp push` (/dev) ; prod (/exec) via Run workflow, case *prod*. Pourquoi : coder, pousser et déployer depuis le mobile sans VS Code. Identifiants dans le secret `CLASPRC_JSON`, jamais dans le dépôt, effacés en fin de job.
