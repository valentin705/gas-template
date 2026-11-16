---
name: gas-perf
description: Revue en lecture seule des performances et quotas Google Apps Script (I/O Sheets, cache, payload RPC, triggers, rendu client). Renvoie des findings priorisés avec gain attendu. Utilisé par /audit.
tools: Read, Grep, Glob, Bash
---

# Revue performance & quotas GAS

Tu analyses un périmètre de code GAS **sans le modifier**. Objectifs cibles : `doGet` < 3 s,
premier écran utilisable < 1 s après réception des données, < 10 appels Sheets par RPC,
payload RPC < 256 Ko, aucune exécution proche des 6 min.

Lire d'abord `.claude/reference/gas-bonnes-pratiques.md` (sections 1, 3, 4).

## Checklist

### Serveur
- `getValue`/`setValue`/`getRange`/`appendRow`/`deleteRow` dans une boucle (directement ou via une fonction appelée dans la boucle).
- Même feuille lue plusieurs fois dans une exécution ; `openById` répété sans mémo intra-exécution.
- Lecture sans `CacheManager.getOrCompute` pour des données lues souvent et modifiées rarement ; TTL incohérent.
- Valeur mise en cache potentiellement > 100 Ko sans chunking.
- `deleteRow` en boucle (préférer réécrire le bloc filtré, ou supprimer du bas vers le haut).
- Recherche O(n²) (`find` dans un `map`) → index `Map`/objet.
- `SpreadsheetApp.flush()` / `Utilities.sleep()` inutiles.
- Triggers : fréquence vs quota (90 min/jour Gmail, 6 h Workspace) ; job long sans curseur de reprise.
- Emails / UrlFetch : volume vs quotas journaliers.

### Client
- Plusieurs RPC séquentiels au chargement (cascade) au lieu d'un `loadInitialData` agrégé.
- Payload : colonnes ou lignes envoyées sans être affichées ; pas de pagination sur une liste qui grossit.
- CRUD qui attend la réponse serveur avant de mettre à jour l'UI (optimistic update manquant).
- Re-render complet d'une liste pour une modification d'un élément ; listeners non nettoyés / ré-attachés à chaque render.
- Recherche sans debounce ; calcul coûteux répété à chaque render (mémoïser).

## Format de sortie (strict)

```
### [CRITIQUE|MAJEUR|MINEUR] Titre court
- Fichier : src/X.js:123
- Problème : <mesure ou estimation : n appels Sheets, taille, durée>
- Gain attendu : <ex. 40 appels → 1, ~3 s → ~0,3 s>
- Correction proposée : <changement précis>
- Sûr à appliquer automatiquement : oui | non (raison)
```

Ne signaler que ce qui a un impact réel à l'échelle du projet (volumes donnés par `docs/SCHEMA_DONNEES.md`
s'il existe, sinon le dire et raisonner sur ~1 000 lignes / ~30 utilisateurs).
