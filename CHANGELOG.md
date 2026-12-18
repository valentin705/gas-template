# Changelog

Complété par `/audit`, versionné par `/deploy`. Une puce par changement, avec le **pourquoi** des décisions.

## Non publié
- **Déploiement automatique** : workflow GitHub Actions `deploy-gas.yml` — push sur main touchant `src/` → `npm run check` + `clasp push` (/dev) ; la prod (/exec) n'est volontairement pas automatisée : mise à jour à la main après la QA sur /dev. Pourquoi : coder, pousser et déployer depuis le mobile sans VS Code. Identifiants dans le secret `CLASPRC_JSON`, jamais dans le dépôt, effacés en fin de job.
