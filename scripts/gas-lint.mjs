#!/usr/bin/env node
// Lint statique des règles Google Apps Script du projet (zéro dépendance).
//
//   node scripts/gas-lint.mjs                 → tout src/
//   node scripts/gas-lint.mjs src/Code.js     → ces fichiers seulement
//   node scripts/gas-lint.mjs --json          → sortie machine (utilisée par /audit)
//
// Ignorer une ligne : commentaire `gas-lint-ignore` sur la ligne, ou `gas-lint-ignore-next-line` au-dessus.
// Réglages : scripts/gas-lint.config.json
// Sortie en erreur (code 1) s'il reste au moins une erreur.

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DEFAULT_CONFIG = {
  srcDir: 'src',
  standalone: true,                     // interdit getActiveSpreadsheet / getUi
  spreadsheetAllowedIn: ['DataService', 'Setup'], // préfixes de fichiers autorisés à appeler SpreadsheetApp
  publicRpcAllowlist: [],               // RPC volontairement publiques (sans contrôle d'accès)
  accessCheckPattern: '\\b(require\\w*|check\\w*Access\\w*|assert\\w*Access\\w*)\\s*\\(',
  maxLinesInfo: 3000,
  maxLinesWarn: 5000,
};
const TRIGGER_FUNCTIONS = new Set(['doGet', 'doPost', 'onOpen', 'onEdit', 'onInstall', 'onFormSubmit', 'onChange', 'onSelectionChange']);

function loadConfig() {
  const p = path.join(ROOT, 'scripts', 'gas-lint.config.json');
  return fs.existsSync(p) ? { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(p, 'utf8')) } : DEFAULT_CONFIG;
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (/\.(js|gs|html|json)$/.test(e.name)) out.push(p);
  }
  return out;
}

const rel = p => path.relative(ROOT, p).replace(/\\/g, '/');

/** Compile pour vérifier la syntaxe ; renvoie null ou { line, message }. */
function syntaxError(code, filename) {
  try { new vm.Script(code, { filename }); return null; }
  catch (e) {
    const escaped = filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const line = Number((String(e.stack).match(new RegExp(`${escaped}:(\\d+)`)) || [])[1]) || 1;
    return { line, message: e.message };
  }
}

/** Retire chaînes et commentaires d'une ligne (heuristique, pour compter les accolades). */
function stripLine(line) {
  return line
    .replace(/\\./g, '')
    .replace(/'[^']*'|"[^"]*"|`[^`]*`/g, '""')
    .replace(/\/\/.*$/, '');
}

function isIgnored(lines, i) {
  return /gas-lint-ignore(?!-next-line)/.test(lines[i]) || (i > 0 && /gas-lint-ignore-next-line/.test(lines[i - 1]));
}

/** Extrait les blocs <script> JS d'un .html avec leur ligne de départ ; neutralise les scriptlets. */
function htmlScripts(content) {
  const blocks = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(content))) {
    const attrs = m[1];
    if (/\bsrc\s*=/.test(attrs)) continue;
    const type = (attrs.match(/\btype\s*=\s*["']([^"']+)/i) || [])[1];
    if (type && !/^(text|application)\/javascript$/i.test(type)) continue;
    const startLine = content.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length;
    // <?= x ?> devient une expression neutre « 0 » ; <? ... ?> disparaît. Les sauts de ligne sont conservés.
    const code = m[2]
      .replace(/<\?!?=[\s\S]*?\?>/g, s => `0${s.slice(1).replace(/[^\n]/g, ' ')}`)
      .replace(/<\?[\s\S]*?\?>/g, s => s.replace(/[^\n]/g, ' '));
    blocks.push({ code, startLine });
  }
  return blocks;
}

export function lint({ files: only = [], config = loadConfig() } = {}) {
  const srcDir = path.join(ROOT, config.srcDir);
  const all = walk(srcDir);
  const findings = [];
  const add = (severity, rule, file, line, message) => findings.push({ severity, rule, file: rel(file), line, message });

  const jsFiles = all.filter(f => /\.(js|gs)$/.test(f));
  const htmlFiles = all.filter(f => f.endsWith('.html'));
  const accessRe = new RegExp(config.accessCheckPattern);
  const globals = new Map(); // nom -> [fichier:ligne]
  let totalBytes = 0;

  // ------------------------------------------------------------ fichiers .js (serveur)
  for (const file of jsFiles) {
    const content = fs.readFileSync(file, 'utf8');
    totalBytes += Buffer.byteLength(content);
    const lines = content.split('\n');
    const base = path.basename(file);

    const jsErr = syntaxError(content, rel(file));
    if (jsErr) { add('error', 'syntax', file, jsErr.line, `Erreur de syntaxe : ${jsErr.message}`); continue; }

    if (lines.length > config.maxLinesWarn) add('warning', 'file-too-long', file, 1, `${lines.length} lignes : l'éditeur GAS ralentit au-delà de ~5 000 — découper par domaine (aucun coût de quota).`);
    else if (lines.length > config.maxLinesInfo) add('info', 'file-too-long', file, 1, `${lines.length} lignes : envisager de découper.`);

    let depth = 0;
    const loopStack = []; // profondeurs d'accolades ouvrant une boucle
    let pendingLoop = false;
    const writeLines = [];
    const spreadsheetAllowed = config.spreadsheetAllowedIn.some(p => base.startsWith(p));

    lines.forEach((raw, i) => {
      const ln = i + 1;
      const ignored = isIgnored(lines, i);
      const code = stripLine(raw);

      // Déclarations globales (colonne 0) → doublons inter-fichiers + RPC publiques
      const decl = raw.match(/^(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)\s*\(|^(?:const|let|var|class)\s+([A-Za-z_$][\w$]*)/);
      if (decl) {
        const name = decl[1] || decl[2];
        if (!globals.has(name)) globals.set(name, []);
        globals.get(name).push({ file, line: ln });
        if (decl[1] && !ignored) {
          if (name.startsWith('_') && !name.endsWith('_')) {
            add('error', 'global-underscore-fn', file, ln, `function ${name}() au scope global est appelable via google.script.run : la mettre dans son IIFE, ou la suffixer « _ ».`);
          } else if (!name.endsWith('_') && !TRIGGER_FUNCTIONS.has(name) && !config.publicRpcAllowlist.includes(name)) {
            const body = lines.slice(i, i + 8).join('\n');
            if (!accessRe.test(body)) add('warning', 'rpc-without-access-check', file, ln, `${name}() est une RPC publique (pas de suffixe « _ ») sans contrôle d'accès en tête. Ajouter requireAccess_(), suffixer « _ », ou l'ajouter à publicRpcAllowlist si c'est voulu.`);
          }
        }
      }

      if (!ignored) {
        if (config.standalone && /\bgetActive(Spreadsheet|Sheet)\s*\(/.test(code)) add('error', 'standalone-active', file, ln, 'getActiveSpreadsheet()/getActiveSheet() en mode standalone : utiliser openById() avec un ID en ScriptProperties.');
        if (config.standalone && /\bgetUi\s*\(/.test(code)) add('error', 'standalone-ui', file, ln, 'SpreadsheetApp.getUi() indisponible en web app standalone.');
        if (/\beval\s*\(|\bnew\s+Function\s*\(/.test(code)) add('error', 'no-eval', file, ln, 'eval / new Function interdits.');
        if (/['"`][A-Za-z0-9_-]{40,}['"`]/.test(raw) && /\d/.test(raw) && !/https?:\/\//.test(raw)) add('error', 'hardcoded-id', file, ln, 'Identifiant long en dur (ID de classeur/fichier/clé ?) : le mettre dans PropertiesService.');
        if (/docs\.google\.com\/(spreadsheets|document)\/d\//.test(raw)) add('error', 'hardcoded-id', file, ln, 'URL de document Google en dur : stocker l\'ID en ScriptProperties.');
        const email = raw.match(/['"`][^'"`\s]+@[A-Za-z0-9-]+\.[A-Za-z.]{2,}['"`]/);
        if (email && !/example\.(com|org)|exemple\./i.test(email[0])) add('warning', 'hardcoded-email', file, ln, `Email en dur ${email[0]} : le mettre en ScriptProperties ou dans une feuille de config.`);
        if (!spreadsheetAllowed && /\bSpreadsheetApp\./.test(code)) add('warning', 'spreadsheet-outside-dataservice', file, ln, `SpreadsheetApp utilisé hors ${config.spreadsheetAllowedIn.join('/')} : passer par DataService.`);
        if (/\.(setValues?|appendRow|deleteRows?|insertRows?\w*|clearContents?)\s*\(/.test(code)) writeLines.push(ln);
      }

      // Heuristique I/O Sheets dans une boucle
      const opensLoop = /\b(for|while)\s*\(|\.(forEach|map|filter|reduce|some|every|find)\s*\(/.test(code);
      if (opensLoop) pendingLoop = true;
      const inLoop = loopStack.length > 0;
      if (inLoop && !ignored && /\.(getValue|setValue|getRange|appendRow|deleteRow|getSheetByName|setFormula|setBackground|getLastRow)\s*\(|\bSpreadsheetApp\.openById\s*\(/.test(code)) {
        add('warning', 'sheets-io-in-loop', file, ln, 'Appel Sheets probablement dans une boucle : lire/écrire en batch (getValues/setValues) hors de la boucle.');
      }
      for (const ch of code) {
        if (ch === '{') {
          depth++;
          if (pendingLoop) { loopStack.push(depth); pendingLoop = false; }
        } else if (ch === '}') {
          if (loopStack.length && loopStack[loopStack.length - 1] === depth) loopStack.pop();
          depth = Math.max(0, depth - 1);
        }
      }
      if (pendingLoop && /;\s*$/.test(code)) pendingLoop = false; // boucle sur une ligne sans accolade
    });

    if (writeLines.length && !/LockService|withLock/i.test(content)) {
      add('warning', 'write-without-lock', file, writeLines[0], `Écritures Sheets (${writeLines.length}) sans LockService dans ce fichier : tout read-modify-write doit être sous lock.`);
    }
    if (/\.newTrigger\s*\(/.test(content) && !/deleteTrigger\s*\(/.test(content)) {
      add('warning', 'trigger-not-idempotent', file, lines.findIndex(l => /newTrigger/.test(l)) + 1, 'Création de trigger sans suppression préalable (limite 20/utilisateur) : rendre l\'installation idempotente.');
    }
    if (/\b(MailApp|GmailApp)\.sendEmail\s*\(/.test(content) && !/getRemainingDailyQuota/.test(content)) {
      add('info', 'mail-quota', file, lines.findIndex(l => /sendEmail/.test(l)) + 1, 'Envoi de mail : vérifier try/catch non bloquant, rate-limit et MailApp.getRemainingDailyQuota().');
    }
    if (/UrlFetchApp\.fetch\s*\(/.test(content) && !/muteHttpExceptions/.test(content)) {
      add('info', 'urlfetch-mute', file, lines.findIndex(l => /UrlFetchApp\.fetch/.test(l)) + 1, 'UrlFetchApp.fetch sans muteHttpExceptions : une réponse 4xx/5xx lève une exception non contrôlée.');
    }
  }

  for (const [name, defs] of globals) {
    if (defs.length > 1) {
      const where = defs.map(d => `${rel(d.file)}:${d.line}`).join(', ');
      defs.forEach(d => add('error', 'duplicate-global', d.file, d.line, `« ${name} » est déclaré plusieurs fois (${where}) : en GAS la dernière déclaration chargée écrase silencieusement les autres.`));
    }
  }

  // ------------------------------------------------------------ fichiers .html (client)
  for (const file of htmlFiles) {
    const content = fs.readFileSync(file, 'utf8');
    totalBytes += Buffer.byteLength(content);
    const lines = content.split('\n');

    for (const { code, startLine } of htmlScripts(content)) {
      const err = syntaxError(code, rel(file));
      if (err) add('error', 'syntax', file, startLine + err.line - 1, `Erreur de syntaxe dans <script> : ${err.message}`);
    }

    lines.forEach((raw, i) => {
      if (isIgnored(lines, i)) return;
      const ln = i + 1;
      if (/(\.innerHTML\s*\+?=|insertAdjacentHTML\s*\()/.test(raw) && /\$\{|\+\s*[A-Za-z_(]/.test(raw) && !/escapeHtml|esc\(/.test(raw)) {
        add('warning', 'xss-innerhtml', file, ln, 'innerHTML avec donnée interpolée sans escapeHtml : risque XSS (utiliser textContent ou Utils.escapeHtml).');
      }
      if (/<\?!=/.test(raw) && !/<\?!=\s*include_?\s*\(/.test(raw)) add('warning', 'unescaped-scriptlet', file, ln, '<?!= ?> n\'échappe pas : réservé à include_(). Utiliser <?= ?>.');
      if (/\beval\s*\(|\bnew\s+Function\s*\(/.test(raw)) add('error', 'no-eval', file, ln, 'eval / new Function interdits.');
      if (/['"`][A-Za-z0-9_-]{40,}['"`]/.test(raw) && /\d/.test(raw) && !/https?:\/\/|data:/.test(raw)) add('error', 'hardcoded-id', file, ln, 'Identifiant long en dur côté client : ne jamais exposer d\'ID de classeur / clé.');
    });
  }

  // ------------------------------------------------------------ manifest
  const manifestPath = path.join(srcDir, 'appsscript.json');
  if (fs.existsSync(manifestPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (m.runtimeVersion !== 'V8') add('error', 'manifest', manifestPath, 1, 'runtimeVersion doit être "V8".');
      if (!m.timeZone) add('warning', 'manifest', manifestPath, 1, 'timeZone absent (Europe/Paris attendu).');
      if (!m.oauthScopes) add('info', 'manifest', manifestPath, 1, 'oauthScopes non déclarés : scopes déduits automatiquement, souvent trop larges. Les déclarer explicitement.');
      if ((m.oauthScopes || []).includes('https://www.googleapis.com/auth/drive')) add('info', 'manifest', manifestPath, 1, 'Scope Drive complet : drive.file ou drive.readonly suffit-il ?');
      if (m.webapp?.access === 'ANYONE_ANONYMOUS') add('warning', 'manifest', manifestPath, 1, 'webapp.access = ANYONE_ANONYMOUS : app publique sans identité utilisateur. Vérifier que c\'est voulu.');
    } catch (e) { add('error', 'manifest', manifestPath, 1, `appsscript.json invalide : ${e.message}`); }
  }
  if (totalBytes > 8 * 1024 * 1024) add('warning', 'project-size', srcDir, 1, `Projet de ${(totalBytes / 1048576).toFixed(1)} Mo : la limite pratique est ~10 Mo.`);

  // ------------------------------------------------------------ filtrage du périmètre
  let scoped = findings;
  if (only.length) {
    const wanted = new Set(only.map(f => rel(path.resolve(ROOT, f))));
    scoped = findings.filter(f => wanted.has(f.file) || f.rule === 'project-size');
  }
  const order = { error: 0, warning: 1, info: 2 };
  scoped.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || order[a.severity] - order[b.severity]);
  const count = s => scoped.filter(f => f.severity === s).length;
  return {
    summary: { files: jsFiles.length + htmlFiles.length, errors: count('error'), warnings: count('warning'), infos: count('info') },
    findings: scoped,
  };
}

function printHuman({ summary, findings }) {
  const icon = { error: '✖', warning: '⚠', info: 'ℹ' };
  let current = '';
  for (const f of findings) {
    if (f.file !== current) { current = f.file; console.log(`\n${f.file}`); }
    console.log(`  ${icon[f.severity]} ${String(f.line).padStart(4)}  ${f.message}  [${f.rule}]`);
  }
  console.log(`\ngas-lint : ${summary.files} fichier(s) — ${summary.errors} erreur(s), ${summary.warnings} avertissement(s), ${summary.infos} info(s)`);
  if (!summary.files) console.log('(src/ est vide : lance /init-gas pour créer le squelette)');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const files = args.filter(a => !a.startsWith('--'));
  const result = lint({ files });
  if (json) console.log(JSON.stringify(result, null, 2));
  else printHuman(result);
  process.exitCode = result.summary.errors ? 1 : 0;
}
