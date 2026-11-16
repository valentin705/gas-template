---
description: Fin de cycle — audit GAS (sécurité, fiabilité, perf), corrections sûres, tests auto, documentation, checklist QA manuelle
argument-hint: "[complet | chemin/vers/fichier]  (défaut : tout le travail non commité)"
---

# /audit — contrôle qualité de fin de cycle

Argument reçu : `$ARGUMENTS`

Enchaîne : **cadrer → vérifier → auditer → corriger → tester → documenter → rapporter**.
Remplace le message qu'on retape à chaque fin de feature.

## Règles non négociables

1. **Ne commite pas, ne pousse pas, ne fais pas `clasp push`.** L'utilisateur le fait après lecture du rapport.
2. **Ne corrige que ce qui est sûr** : un changement de contrat RPC, de règle métier, de schéma de feuille,
   de scopes/manifest, ou hors périmètre se **signale** dans « À décider », il ne s'applique pas.
3. Chaque correction appliquée porte un commentaire d'une ligne qui dit **pourquoi**.
4. Rapporter fidèlement : un test rouge reste rouge dans le rapport, avec la sortie.

## Étape 1 — Cadrer le périmètre

- Argument vide → tout le travail non commité :
  `git status --short` (les `??` comptent : un nouveau fichier est souvent le cœur du travail) + `git diff HEAD --stat`.
  Si rien n'est modifié : le dire et demander quel périmètre auditer (proposer `complet`).
  Si le repo n'a encore aucun commit : périmètre = `src/` entier.
- `complet` → tout `src/`.
- Un chemin → ce chemin uniquement.

Garder la liste des fichiers du périmètre (`src/`, `tests/`, autres) et un résumé d'une phrase de l'intention
du changement (déduite du diff et de la conversation).

## Étape 2 — Vérifications automatiques (baseline)

```bash
npm run lint:gas -- --json      # règles GAS statiques + syntaxe .js et <script> des .html
npm test                        # tests existants
```
Noter les erreurs/avertissements du lint **sur le périmètre** et les tests rouges.

## Étape 3 — Audit

Dimensionner selon la taille :
- **Petit périmètre** (≤ 2 fichiers et < ~150 lignes de diff) : faire l'audit toi-même en suivant
  les checklists de `.claude/agents/gas-auditor.md` et `.claude/agents/gas-perf.md`. Pas de sous-agent.
- **Sinon** : lancer **en parallèle, dans un seul message**, les agents `gas-auditor` et `gas-perf`.
  Leur prompt contient : la liste exacte des fichiers du périmètre, l'intention du changement, la sortie
  JSON du lint sur ces fichiers. Ils sont en lecture seule.

Relire chaque finding renvoyé contre le code avant de l'accepter (un agent peut se tromper avec assurance).

## Étape 4 — Corriger

Appliquer les findings **CONFIRMÉS** marqués « sûr à appliquer », du plus grave au moins grave,
plus les erreurs de lint du périmètre. Tenir deux listes :
- **Corrigé** : fichier:ligne — problème — effet de la correction.
- **À décider** : constat, gravité, pourquoi non appliqué, option recommandée.

Relancer `npm run lint:gas` après les corrections.

## Étape 5 — Tests + documentation (en parallèle)

Lancer dans un seul message :
- `gas-tester` : périmètre + corrections faites + intention. Il écrit/lance les tests et rend la checklist QA manuelle.
- `gas-documenter` : périmètre + intention + liste « Corrigé ». Il met à jour `CHANGELOG.md` (section
  `## Non publié`) et les fichiers de `docs/` concernés.

Petit périmètre : faire les deux toi-même en suivant ces deux fichiers d'agent.

Puis relancer `npm run check` : il doit être vert. Sinon, corriger ou le rapporter tel quel.

## Étape 6 — Rapport

Écrire le rapport complet dans `docs/audits/AAAA-MM-JJ-<sujet-court>.md`, puis afficher dans le chat
**uniquement** ce résumé :

```
## Audit — <sujet> (<n> fichiers)

**Verdict** : ✅ prêt à pousser | ⚠️ prêt avec réserves | ❌ à reprendre

### Corrigé (<n>)
- src/X.js:42 — <problème> → <correction>

### À décider (<n>)
- [MAJEUR] <constat> — recommandation : <option>

### Tests automatisés
- npm run check : <X tests passés, lint OK> | <détail de l'échec>
- Ajoutés : tests/x.test.mjs (+n)

### QA manuelle à faire
<checklist du testeur — numérotée, action → attendu>

### Ensuite
1. Faire la QA manuelle ci-dessus sur /dev (après `clasp push`)
2. `git add -A && git commit -m "..."` (message proposé : « ... »)
3. `/deploy` quand la QA est OK
```

Rapport détaillé : lien vers le fichier `docs/audits/...`.
