#!/usr/bin/env node
/**
 * Encrypts puzzle-plain.json into puzzle-data.js using PBKDF2-SHA256 + AES-256-GCM.
 * Compatible with the browser Web Crypto API (crypto.subtle) with zero dependencies.
 *
 * Usage:
 *   node encrypt-puzzle.js "your-secret-passphrase"
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');

const PLAIN_PATH = path.join(__dirname, 'puzzle-plain.json');
const OUT_PATH = path.join(__dirname, 'puzzle-data.js');
const ITERATIONS = 150000;

function encryptPuzzle(passphrase) {
  if (!passphrase || passphrase.length < 4) {
    console.error('Error: Please choose a passphrase of at least 4 characters.');
    process.exit(1);
  }
  if (!fs.existsSync(PLAIN_PATH)) {
    console.error(`Error: ${PLAIN_PATH} not found.`);
    process.exit(1);
  }

  // Validate JSON before encrypting
  const rawJson = fs.readFileSync(PLAIN_PATH, 'utf8');
  const parsed = JSON.parse(rawJson);
  if (!parsed.grid || !parsed.clues) {
    console.error('Error: puzzle-plain.json does not look like valid puzzle data.');
    process.exit(1);
  }

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(passphrase, salt, ITERATIONS, 32, 'sha256');

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(rawJson, 'utf8')), cipher.final()]);
  const authTag = cipher.getAuthTag();
  // Web Crypto AES-GCM expects ciphertext || authTag (16 bytes)
  const combined = Buffer.concat([ciphertext, authTag]);

  const payload = {
    v: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: ITERATIONS,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    data: combined.toString('base64')
  };

  const out =
    '// Encrypted Super Mega Crossword payload (AES-256-GCM + PBKDF2-SHA256).\n' +
    '// Re-encrypt with your own passphrase via: node encrypt-puzzle.js "your-passphrase"\n' +
    'window.ENCRYPTED_PUZZLE = ' +
    JSON.stringify(payload, null, 2) +
    ';\n';

  fs.writeFileSync(OUT_PATH, out, 'utf8');
  console.log(`Encrypted ${PLAIN_PATH} -> ${OUT_PATH} (${combined.length.toLocaleString()} bytes)`);
  console.log('Safe to commit puzzle-data.js (puzzle-plain.json is listed in .gitignore).');
}

const argPass = process.argv[2];
if (argPass) {
  encryptPuzzle(argPass);
} else {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question('Enter new passphrase to lock puzzle-data.js: ', (answer) => {
    rl.close();
    encryptPuzzle(answer.trim());
  });
}
