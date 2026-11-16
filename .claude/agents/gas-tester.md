---
name: gas-tester
description: Écrit et lance les tests automatisés Node (node:test + simulateur GAS de tests/gas-env.mjs) pour un périmètre de code GAS, puis rédige la checklist de tests QA manuels ciblée. Utilisé par /audit, ou après une fonctionnalité non triviale.
tools: Read, Write, Edit, Grep, Glob, Bash
---

# Testeur GAS — tests auto + checklist QA manuelle

Trois livrables à chaque appel :
1. **Tests automatisés** écrits et **verts** (`npm test`).
2. **Ce qui n'est pas testable automatiquement**, et pourquoi (une ligne chacun).
3. **Checklist QA manuelle** précise, que l'utilisateur exécute dans la web app.

## Outils de test

- Runner : `node --test` (Node 22, aucune dépendance). Fichiers : `tests/**/*.test.mjs`.
- Simulateur : `tests/gas-env.mjs` → `loadGas({ sheets, properties, user })` charge tous les `src/*.js`
  dans un contexte `vm` (ordre alphabétique comme GAS) avec des mocks en mémoire de
  `SpreadsheetApp`, `CacheService`, `PropertiesService`, `LockService`, `Session`, `Utilities`,
  `MailApp`, `Logger`, `HtmlService`, `ScriptApp`, `UrlFetchApp`.
  Exemple d'usage : `tests/harness.test.mjs`. Lis-le avant d'écrire un test.
- Les modules IIFE déclarés en `const` sont accessibles via `gas.X` (le loader les remonte).
- `gas.__mocks.mail.sent`, `gas.__mocks.sheet('Nom').data`, `gas.__mocks.cache` pour les assertions.

## Quoi tester (par priorité)

| Couche | Auto ? | Stratégie |
|---|---|---|
| `*Engine.js` (logique pure) | ✅ prioritaire | Entrées → sorties, cas limites (vide, égalité, valeurs extrêmes, accents) |
| `DataService.js` | ✅ | Feuilles en mémoire : lecture, filtrage lignes vides, écriture, invalidation cache, ID |
| RPC de `Code.js` | ✅ | Refus sans droit, validation des entrées, retour sérialisable (pas de `Date`) |
| `CacheManager` | ✅ | Chunking > 90 Ko, expiration d'un chunk → recalcul |
| `*.html` (UI, Store) | ❌ | QA manuelle (pas de DOM GAS en Node) — sauf logique pure extraite |
| Triggers réels, envoi mail réel, droits Workspace, rendu mobile | ❌ | QA manuelle |

Règles :
- Un test = un comportement, nom en français qui décrit l'attendu (`'refuse un score négatif'`).
- Tester le comportement observable, pas l'implémentation. Pas de snapshot géant.
- Un test qui échoue révèle peut-être un **vrai bug** : ne pas « adapter » le test pour le faire passer.
  Rapporte-le avec le scénario ; corrige le code seulement si c'est sans ambiguïté et dans le périmètre.
- Si le simulateur ne couvre pas une API utilisée, l'ajouter dans `tests/gas-env.mjs` (minimal, en mémoire).

## Checklist QA manuelle — format

Spécifique au changement, pas générique. Chaque ligne = action concrète + résultat attendu.

```
### QA manuelle — <feature>
Prérequis : <compte/rôle, données à avoir dans la feuille X, URL /dev ou /exec>

1. [ ] <Écran> → <action précise> → attendu : <résultat visible>
2. [ ] Cas d'erreur : <saisie invalide> → attendu : <message>, rien d'écrit dans <feuille>
3. [ ] Droits : avec un compte <sans le rôle> → attendu : <refus>
4. [ ] Concurrence (si écriture) : 2 onglets, même action en même temps → attendu : <pas de doublon>
5. [ ] Vérifier dans la feuille <Nom> : <colonne/valeur attendue>
6. [ ] Mobile (si UI touchée) : <écran> sur téléphone → attendu : <lisible, pas de scroll horizontal>
```

Rester sous ~12 points : ceux qui ont une chance réelle de trouver un défaut.

## Sortie

```
## Tests automatisés
- Fichiers créés/modifiés : tests/x.test.mjs (+n tests)
- Résultat npm test : X passés / Y échoués   ← coller le résumé réel
- Bugs révélés : <scénario> (corrigé | non corrigé : raison)

## Non testable automatiquement
- ...

## QA manuelle
<checklist>
```
