const fs = require('fs');
const path = require('path');
const vm = require('vm');

const file = path.resolve(__dirname, './pdfTemplateList.js');
let src = fs.readFileSync(file, 'utf8');

// Convert ESM export to CommonJS compatible wrapper for testing
src = src.replace('export function createPDFTemplateListHTML', 'function createPDFTemplateListHTML');
src = src + '\nmodule.exports = { createPDFTemplateListHTML };';

const script = new vm.Script(src, { filename: file });
const sandbox = { module: {}, exports: {}, require, console };
vm.createContext(sandbox);
script.runInContext(sandbox);
const { createPDFTemplateListHTML } = sandbox.module.exports;

function assert(cond, msg){ if(!cond) throw new Error(msg); }

// Case: checked + empty fields saved as '-' -> should become '特になし'
const flights = [{ date:'2026-01-04', pilot:'T', postLanding: { noIssues: true, flightSquawk: '-', correctiveAction: '-', actionDate: '-' } }];
const html = createPDFTemplateListHTML({ flights, droneCode: 'X' });
console.log('HTML snippet:', html.slice(0, 500));
assert(html.indexOf('特になし') !== -1, 'Expected 特になし present for checked empty fields');
console.log('Checked-empty test OK');

// Also test checked with spaces/dashes
const flights2 = [{ date:'2026-01-04', pilot:'T', postLanding: { noIssues: true, flightSquawk: ' - ', correctiveAction: '---', actionDate: '   ' } }];
const html2 = createPDFTemplateListHTML({ flights: flights2, droneCode: 'X' });
assert(html2.indexOf('特になし') !== -1, 'Expected 特になし for spaced/dash values');
console.log('Spaced/dash test OK');

console.log('All node-run tests passed');