(async function(){
  const assert = require('assert');
  const path = require('path');
  const { pathToFileURL } = require('url');
  const modPath = path.resolve(__dirname, './pdfTemplateList.js');

  // dynamic import for ESM export support (use file:// URL on Windows)
  const mod = await import(pathToFileURL(modPath).href);
  const createPDFTemplateListHTML = mod.createPDFTemplateListHTML;

  function hasAll(html, arr) {
    return arr.every(a => html.indexOf(a) !== -1);
  }

  // Case 1: checked (noIssues true) and empty fields => should show 特になし
  const flights1 = [{
    date: '2026-01-04',
    pilot: 'Test Pilot',
    postLanding: { noIssues: true }
  }];
  const html1 = createPDFTemplateListHTML({ flights: flights1, droneCode: 'DRONE1' });
  assert(html1.indexOf('特になし') !== -1, 'Case1: expected 特になし present');
  console.log('Case1 OK');

  // Case 2: checked and fields provided => should show provided values (not 特になし)
  const flights2 = [{
    date: '2026-01-04',
    pilot: 'Test Pilot',
    postLanding: { noIssues: true, comment: 'landingCommentValue', flightSquawk: 'squawkVal', actionDate: '2026-01-05', correctiveAction: 'fix it' }
  }];
  const html2 = createPDFTemplateListHTML({ flights: flights2, droneCode: 'DRONE1' });
  assert(html2.indexOf('landingCommentValue') !== -1, 'Case2: should include landing comment');
  assert(html2.indexOf('squawkVal') !== -1, 'Case2: should include squawk');
  assert(html2.indexOf('2026.01.05') !== -1, 'Case2: should include formatted date');
  assert(html2.indexOf('fix it') !== -1, 'Case2: should include corrective action');
  console.log('Case2 OK');

  // Case 3: unchecked (noIssues false or absent) and empty fields => should show "-"
  const flights3 = [{
    date: '2026-01-04',
    pilot: 'Test Pilot',
    postLanding: { noIssues: false }
  }];
  const html3 = createPDFTemplateListHTML({ flights: flights3, droneCode: 'DRONE1' });
  // Ensure we see '-' cells in report region (we look for a pattern: table cell with '-')
  assert(html3.indexOf('<td style="border:0.5px solid #000; padding:4px;">-</td>') !== -1, 'Case3: expected - present');
  console.log('Case3 OK');

  // Case 4: unchecked and fields provided => should show provided values
  const flights4 = [{
    date: '2026-01-04',
    pilot: 'Test Pilot',
    postLanding: { noIssues: false, comment: 'cmt', flightSquawk: 'squawkVal', actionDate: '2026-01-06', correctiveAction: 'fix2' }
  }];
  const html4 = createPDFTemplateListHTML({ flights: flights4, droneCode: 'DRONE1' });
  assert(html4.indexOf('cmt') !== -1, 'Case4: comment exists');
  assert(html4.indexOf('squawkVal') !== -1, 'Case4: squawk exists');
  assert(html4.indexOf('2026.01.06') !== -1, 'Case4: action date formatted');
  assert(html4.indexOf('fix2') !== -1, 'Case4: corrective action exists');
  console.log('Case4 OK');

  console.log('All tests passed');
})();