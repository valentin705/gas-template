#!/usr/bin/env node
// Hook SessionStart : vérifie que le repo local est à jour avec le distant.
// - Copie de travail propre + simplement en retard → git pull --ff-only (aucun merge possible).
// - Sinon (modifs locales, commits non poussés, divergence, hors ligne) → pas de pull, on prévient.
// Le texte écrit sur stdout est ajouté au contexte de Claude, qui le signale en début de session.
// Ne bloque jamais la session.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const git = (args, timeout = 5000) => execFileSync('git', args, {
  cwd: ROOT, timeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
}).trim();
const say = (msg) => console.log(`[Synchro git] ${msg}`);

try {
  try { git(['rev-parse', '--is-inside-work-tree']); } catch { process.exit(0); }

  let upstream;
  try { upstream = git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']); }
  catch { say('Pas de dépôt distant suivi pour cette branche : synchro ignorée.'); process.exit(0); }

  try { git(['fetch', '--quiet', '--prune'], 15000); }
  catch { say(`Impossible de contacter ${upstream} (hors ligne ?) : état local non vérifié. À signaler à l'utilisateur.`); process.exit(0); }

  const [ahead, behind] = git(['rev-list', '--left-right', '--count', `HEAD...${upstream}`]).split(/\s+/).map(Number);
  const dirty = git(['status', '--porcelain']).split('\n').filter(Boolean);
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);

  if (!ahead && !behind) {
    say(`${branch} est à jour avec ${upstream}.${dirty.length ? ` (${dirty.length} fichier(s) modifié(s) localement, non commités.)` : ''}`);
  } else if (behind && !ahead && !dirty.length) {
    const log = git(['log', '--oneline', `HEAD..${upstream}`]);
    git(['pull', '--ff-only', '--quiet'], 30000);
    say(`Mis à jour automatiquement : ${behind} commit(s) récupéré(s) depuis ${upstream} :\n${log}\nSignaler ces commits à l'utilisateur en une ligne.`);
  } else if (behind && !ahead) {
    say(`⚠️ ${upstream} a ${behind} commit(s) d'avance, mais ${dirty.length} fichier(s) sont modifiés localement : pull NON fait. Avant de travailler, demander à l'utilisateur s'il veut commiter/stasher puis puller.`);
  } else if (ahead && !behind) {
    say(`${ahead} commit(s) local(aux) pas encore poussé(s) sur ${upstream}. Le mentionner à l'utilisateur (git push quand il le souhaite).`);
  } else {
    say(`⚠️ Branches divergentes : ${ahead} commit(s) local(aux) et ${behind} distant(s). Pull NON fait. Avant de travailler, le signaler et proposer \`git pull --rebase\` (après confirmation).`);
  }
} catch (e) {
  say(`Vérification impossible (${e.message.split('\n')[0]}). Ignoré.`);
}
