// Vérifie le simulateur GAS lui-même et sert d'exemple d'écriture de tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadGas } from './gas-env.mjs';

const FIXTURE = {
  name: 'fixture/Exemple.js',
  code: `
const CONFIG = { SHEETS: { EQUIPES: 'Equipes' }, COLS: { ID: 0, NOM: 1 } };

const ExempleService = (() => {
  function _sheet() {
    return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SS_ID'))
      .getSheetByName(CONFIG.SHEETS.EQUIPES);
  }
  function getEquipes() {
    const [, ...rows] = _sheet().getDataRange().getValues();
    return rows.filter(r => r[CONFIG.COLS.ID] !== '').map(r => ({ id: r[0], nom: r[1] }));
  }
  function addEquipe(nom) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) throw new Error('Serveur occupé');
    try {
      const props = PropertiesService.getScriptProperties();
      const id = Number(props.getProperty('NEXT_ID') || 1);
      props.setProperty('NEXT_ID', String(id + 1));
      _sheet().appendRow([id, nom]);
      return id;
    } finally { lock.releaseLock(); }
  }
  return { getEquipes, addEquipe };
})();

function whoAmI() { return Session.getActiveUser().getEmail(); }
`,
};

function setup(extra = {}) {
  return loadGas({
    srcDir: null,
    extraSources: [FIXTURE],
    properties: { SS_ID: 'SS1' },
    spreadsheets: { SS1: { Equipes: [['ID', 'Nom'], [1, 'Les Aigles'], ['', ''], ['', '']] } },
    ...extra,
  });
}

test('expose les modules IIFE déclarés en const et les fonctions globales', () => {
  const gas = setup();
  assert.equal(typeof gas.ExempleService.getEquipes, 'function');
  assert.equal(gas.whoAmI(), 'testeur@example.com');
});

test('les objets renvoyés sont comparables avec deepStrictEqual (même realm)', () => {
  const gas = setup();
  assert.deepStrictEqual(gas.ExempleService.getEquipes(), [{ id: 1, nom: 'Les Aigles' }]);
});

test('appendRow écrit après la dernière ligne non vide, sous lock', () => {
  const gas = setup({ properties: { SS_ID: 'SS1', NEXT_ID: '2' } });
  const id = gas.ExempleService.addEquipe('Les Lions');
  assert.equal(id, 2);
  assert.deepStrictEqual(gas.__mocks.sheet('Equipes', 'SS1').data[2], [2, 'Les Lions']);
  assert.equal(gas.__mocks.lock.acquired, 1);
  assert.equal(gas.__mocks.lock.held, false, 'le verrou doit être relâché');
});

test('un verrou indisponible remonte une erreur lisible', () => {
  const gas = setup();
  gas.__mocks.lock.failNext = true;
  assert.throws(() => gas.ExempleService.addEquipe('X'), /Serveur occupé/);
});

test('openById sur un classeur inconnu échoue comme en GAS', () => {
  const gas = setup({ properties: { SS_ID: 'INCONNU' } });
  assert.throws(() => gas.ExempleService.getEquipes(), /introuvable/);
});

test('CacheService refuse une valeur > 100 Ko (oblige au chunking)', () => {
  const gas = loadGas({ srcDir: null, extraSources: [{ name: 'c.js', code: 'function big(){ CacheService.getScriptCache().put("k", "x".repeat(200000)); }' }] });
  assert.throws(() => gas.big(), /100 Ko/);
});

test('Utilities.formatDate respecte le fuseau', () => {
  const gas = loadGas({ srcDir: null, extraSources: [{ name: 'd.js', code: 'function f(d){ return Utilities.formatDate(d, "Europe/Paris", "yyyy-MM-dd HH:mm"); }' }] });
  assert.equal(gas.f(new Date('2026-07-01T22:30:00Z')), '2026-07-02 00:30');
});

test('le code de src/ se charge sans erreur', () => {
  const gas = loadGas();
  assert.ok(Array.isArray(gas.__names));
});
