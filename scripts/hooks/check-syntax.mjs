#!/usr/bin/env node
// Hook PostToolUse (Edit/Write) : après chaque modification d'un fichier de src/, lance gas-lint sur ce
// fichier. Les ERREURS sont renvoyées à Claude (exit 2) pour correction immédiate ; les avertissements
// restent pour /audit. Ne bloque jamais sur une panne du hook lui-même.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lint } from '../gas-lint.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

let input = '';
process.stdin.on('data', c => { input += c; });
process.stdin.on('end', () => {
  try {
    const { tool_input: t = {} } = JSON.parse(input || '{}');
    const file = t.file_path || t.path;
    if (!file || !/\.(js|gs|html|json)$/.test(file)) return;
    const relPath = path.relative(ROOT, path.resolve(ROOT, file)).replace(/\\/g, '/');
    if (!relPath.startsWith('src/')) return;
    const { findings } = lint({ files: [relPath] });
    const errors = findings.filter(f => f.severity === 'error');
    if (errors.length) {
      process.stderr.write(`gas-lint — à corriger dans ${relPath} :\n${errors.map(e => `  ligne ${e.line} : ${e.message} [${e.rule}]`).join('\n')}\n`);
      process.exitCode = 2;
    }
  } catch {
    // hook best-effort : ne jamais bloquer l'édition
  }
});
