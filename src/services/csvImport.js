// Import CSV en deux phases : preview (validation sans ecriture) puis commit (re-validation + insertion en transaction).
const db = require('../database/db');
const qs = require('./questionService');

// Parseur CSV minimal gerant les champs quotes, virgules et sauts de ligne.
function parseCsv(text) {
  const rows = [];
  let field = '', row = [], inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(c => c.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); if (row.some(c => c.trim() !== '')) rows.push(row); }
  return rows;
}

const HEADER = ['question', 'choix_a', 'choix_b', 'choix_c', 'choix_d', 'choix_e', 'choix_f',
  'bonne_reponse', 'explication', 'categorie', 'difficulte', 'source_url', 'duree_s'];

function rowToInput(cells, headerMap) {
  const get = (name) => {
    const idx = headerMap[name];
    return idx === undefined ? '' : (cells[idx] ?? '').trim();
  };
  return {
    text: get('question'),
    options: ['a','b','c','d','e','f'].map(l => get('choix_' + l)),
    bonne_reponse: get('bonne_reponse'),
    explanation: get('explication'),
    category: get('categorie'),
    difficulty: get('difficulte'),
    source_url: get('source_url'),
    duration_s: get('duree_s'),
  };
}

// Retourne { rows: [{line, input, errors}], errors: [strings globales] }
function previewCsv(text) {
  const errors = [];
  const rows = parseCsv(text.replace(/^﻿/, '')); // retire BOM UTF-8
  if (rows.length < 2) return { rows: [], errors: ['Fichier vide ou sans donnees'] };
  const header = rows[0].map(h => h.trim().toLowerCase());
  const headerMap = {};
  header.forEach((h, i) => { headerMap[h] = i; });
  for (const required of HEADER) {
    if (!(required in headerMap)) errors.push(`Colonne manquante : ${required}`);
  }
  if (errors.length) return { rows: [], errors };

  // index des enonces existants pour detection de doublons
  const existing = new Set(db.all('SELECT lower(trim(text)) AS k FROM questions').map(r => r.k));
  const seenInFile = new Set();
  const out = [];
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i];
    const line = i + 1;
    if (cells.length !== header.length) {
      out.push({ line, input: null, errors: [`Nombre de colonnes invalide (${cells.length} au lieu de ${header.length})`] });
      continue;
    }
    const input = rowToInput(cells, headerMap);
    const { question, errors: qErrors } = qs.normalizeQuestion({ ...input, status: 'valide' });
    const key = question.text.toLowerCase().replace(/\s+/g, ' ').trim();
    if (existing.has(key) || seenInFile.has(key)) qErrors.push('Doublon detecte');
    seenInFile.add(key);
    out.push({ line, input, errors: qErrors });
  }
  return { rows: out, errors };
}

// Commit : re-valide chaque ligne puis insere en transaction. Ignorer les lignes en erreur.
function commitCsv(rowsPayload) {
  const results = { inserted: 0, skipped: 0, errors: [] };
  db.tx(() => {
    for (const item of rowsPayload) {
      const { question, errors } = qs.normalizeQuestion({ ...item.input, status: 'valide' });
      if (errors.length) { results.skipped++; results.errors.push(`ligne ${item.line}: ${errors.join(', ')}`); continue; }
      try {
        qs.insertQuestion(question);
        results.inserted++;
      } catch (e) {
        results.skipped++;
        results.errors.push(`ligne ${item.line}: ${e.message}`);
      }
    }
  });
  return results;
}

module.exports = { parseCsv, previewCsv, commitCsv, HEADER };
