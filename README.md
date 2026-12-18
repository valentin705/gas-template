# gas-template

Modèle de projet Google Apps Script (web app) avec un environnement Claude Code prêt à l'emploi :
agents d'audit, de tests et de doc, commandes `/init-gas`, `/audit`, `/deploy`, lint GAS statique
et simulateur GAS pour les tests Node (aucune dépendance npm).

## Démarrer un nouveau projet

```bash
gh repo create MonProjet --private --template valentin705/gas-template --clone
cd MonProjet
```
Puis, dans Claude Code :
1. Remplacer `{{NOM_DU_PROJET}}` en haut de `CLAUDE.md` (et le titre du `CHANGELOG.md` si besoin).
2. `/init-gas <description courte de l'app>` → questions, puis squelette `src/`, tests et docs.

## Workflow

1. Décrire les fonctionnalités, bugs et changements en langage naturel → Claude implémente.
2. `/audit` en fin de cycle → corrections sûres, tests auto, doc, **liste de QA manuelle**.
3. QA manuelle sur /dev, puis commit.
4. `/deploy` → mise en prod sur la même URL.

## Contenu

| Chemin | Rôle |
|---|---|
| `CLAUDE.md` | Règles du projet (court, < 200 lignes) |
| `.claude/agents/` | `gas-auditor`, `gas-perf`, `gas-tester`, `gas-documenter` |
| `.claude/commands/` | `/init-gas`, `/audit`, `/deploy` |
| `.claude/reference/gas-bonnes-pratiques.md` | Limites, patterns et pièges GAS |
| `.claude/settings.json` | Permissions, hook de synchro git en début de session (pull `--ff-only` si sans risque), hook de lint après chaque édition de `src/` |
| `scripts/gas-lint.mjs` | Lint des règles GAS (`npm run lint:gas`) |
| `tests/gas-env.mjs` | Simulateur GAS pour `node --test` (`npm test`) |

`npm run check` = lint + tests.

## Déploiement automatique (GitHub Actions)

`.github/workflows/deploy-gas.yml` permet de tout faire sans PC (ex. depuis Claude sur mobile) :

- **push sur main** touchant `src/`, `.clasp.json` ou `.claspignore` → `npm run check` puis `clasp push`
  (code de test, URL /dev) ; aussi lançable à la main (Actions → Run workflow) ;
- **la prod (/exec) n'est volontairement pas automatisée** : après la QA sur /dev, mise à jour à la main
  dans l'éditeur Apps Script (Déployer → Gérer les déploiements → nouvelle version) ou avec `/deploy`.

Mise en place, une fois par dépôt : `clasp login` sur un PC, puis copier le contenu de `~/.clasprc.json`
dans le secret `CLASPRC_JSON` (Settings → Secrets and variables → Actions). Ne jamais le committer ni le coller dans un chat.
Si `.clasp.json` n'est pas committé (gitignoré), ajouter aussi la **variable** `GAS_SCRIPT_ID` (même écran, onglet
*Variables*) = ID du script (Apps Script → Paramètres du projet). Le workflow est le même fichier pour tous les projets :
rootDir `src` ou racine détecté seul, `npm run check` lancé seulement s'il existe.

Token expiré ou révoqué (changement de mot de passe, accès retiré, ~6 mois sans usage) : l'Action
affiche « Token clasp expiré » → refaire `clasp login` et remplacer le secret.

## Maintenir le modèle

Quand une amélioration (règle de lint, agent, commande) est faite dans un projet et sert partout,
la reporter ici. Les projets déjà créés ne la reçoivent pas automatiquement.
