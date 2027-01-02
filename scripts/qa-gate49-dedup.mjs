// Counting contract for removing the duplicate work between the early
// dedicated gates (1-48) and gate 49's full discovery.
//
// Today 63 *.test.mjs files run in an early gate and again inside gate 49
// (75 executions; full inventory is 574 files, historical floor 3952 tests
// over the 552 baseline files, >=3974 with newer files at floor 1).
// This module is the machine-checked contract that makes removing the
// second run safe: every inventory file must be accounted exactly once
// across (earlier-gate ledger rows + gate49 shard rows), each file's test
// count must meet its historical floor, and the aggregate must meet the
// 3952 baseline. A missing file, a duplicated file, a shrunk count or a
// short aggregate is a hard failure, never a pass.
//
// Wiring note: the formal path may only use this once the trusted
// controller supplies the earlier-gate ledger for the same candidate/run
// (same binding discipline as the shard receipts). Until then gate 49
// keeps running the full inventory unchanged; this contract plus its
// negative tests are the接入准备, not a silent coverage change.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileId} from './qa-gate49-proof.mjs';

export const BASELINE_TESTS = 3952;

export function dedupSplit(inventory, earlierFiles) {
  assert.ok(Array.isArray(inventory) && inventory.length > 0);
  assert.equal(new Set(inventory).size, inventory.length, 'inventory has duplicates');
  const inv = new Set(inventory);
  const earlier = [...new Set(earlierFiles)].filter(f => inv.has(f)).sort();
  const earlierSet = new Set(earlier);
  const gate49 = inventory.filter(f => !earlierSet.has(f)).sort();
  assert.equal(earlier.length + gate49.length, inventory.length);
  return {earlier, gate49};
}

// rows: [{file, tests}] final counts from each side. Both sides together
// must cover the inventory exactly once at or above historical floors.
export function validateDedupCoverage({inventory, minimumCounts, earlierRows, gate49Rows, baselineTests = BASELINE_TESTS}) {
  const seen = new Map();
  for (const [side, rows] of [['earlier', earlierRows], ['gate49', gate49Rows]]) {
    assert.ok(Array.isArray(rows), side + ' rows missing');
    for (const row of rows) {
      assert.ok(row && typeof row.file === 'string' && Number.isSafeInteger(row.tests) && row.tests > 0,
        side + ' row malformed');
      assert.ok(!seen.has(row.file), 'file counted twice: ' + row.file);
      seen.set(row.file, row.tests);
    }
  }
  assert.deepEqual([...seen.keys()].sort(), [...inventory].sort(),
    'coverage must equal inventory exactly: no missing, no extra files');
  let total = 0;
  for (const file of inventory) {
    const floor = minimumCounts[fileId(file)] ?? 1;
    assert.ok(seen.get(file) >= floor, 'historical floor not met: ' + file);
    total += seen.get(file);
  }
  assert.ok(total >= baselineTests, 'aggregate below baseline: ' + total + ' < ' + baselineTests);
  return {files: inventory.length, earlierFiles: earlierRows.length, gate49Files: gate49Rows.length, totalTests: total};
}

// Expand gates 1-48 exactly as the release runner lists them: nested
// `npm run` scripts recursively plus direct node --test file arguments.
export function earlierGateFiles(pkgScripts, entries) {
  assert.ok(pkgScripts && typeof pkgScripts === 'object');
  assert.ok(Array.isArray(entries) && entries.length === 51, 'gate list must be the original 51');
  const expand = (name, seen = new Set()) => {
    if (seen.has(name)) return [];
    seen.add(name);
    const script = pkgScripts[name] || '';
    const files = script.match(/tests\/[\w./-]+\.test\.[cm]js/g) || [];
    for (const nested of script.matchAll(/npm run ([\w:.-]+)/g)) files.push(...expand(nested[1], seen));
    return files;
  };
  const earlier = [];
  for (const [command, args] of entries.slice(0, 48)) {
    if (command === 'npm' && args[0] === 'run') earlier.push(...expand(args[1]));
    else earlier.push(...args.filter(a => /\.test\.[cm]js$/.test(a)));
  }
  return [...new Set(earlier)].sort();
}

export const earlierLedgerDigest = rows =>
  createHash('sha256').update(JSON.stringify(rows.map(r => [r.file, r.tests]))).digest('hex');

// Build the earlier-gate ledger from the timings reporter's per-file
// summaries captured while gates 1-48 ran in this same candidate/run.
// A file executed more than once must report the identical clean count
// every time; a missing file or a dirty summary fails closed.
export function buildEarlierLedger({summaries, earlierFiles, candidate, runId, attempt}) {
  assert.ok(Array.isArray(summaries), 'earlier summaries missing');
  assert.match(candidate || '', /^[0-9a-f]{40}$/);
  assert.ok(Number.isSafeInteger(runId) && runId > 0 && Number.isSafeInteger(attempt) && attempt > 0);
  const byFile = new Map();
  for (const row of summaries) {
    if (!earlierFiles.includes(row?.file)) continue;
    const c = row.counts;
    assert.ok(row.success === true && c && Number.isSafeInteger(c.tests) && c.tests > 0 &&
      c.failed === 0 && c.cancelled === 0 && c.skipped === 0 && c.todo === 0,
      'earlier summary not clean: ' + row.file);
    if (byFile.has(row.file)) assert.equal(byFile.get(row.file), c.tests,
      'earlier count changed between executions: ' + row.file);
    else byFile.set(row.file, c.tests);
  }
  const rows = [...earlierFiles].sort().map(file => {
    assert.ok(byFile.has(file), 'earlier ledger missing file: ' + file);
    return {file, tests: byFile.get(file)};
  });
  return {protocol: 'gate49-earlier-ledger-v1', candidate, runId, attempt,
    listHash: earlierLedgerDigest(rows), rows};
}

// Shadow reconciliation (step 1): gate 49 still ran the full inventory.
// The merged earlier+gate49-excluding-earlier coverage must satisfy the
// dedup contract, every earlier count must equal the same file's gate49
// count, and the merged total must equal the full gate49 total. Any
// mismatch is a hard failure; nothing is enabled by this check alone.
export function verifyShadowLedger({inventory, minimumCounts, ledger, gate49Rows, candidate, runId, attempt, earlierFiles}) {
  assert.equal(ledger?.protocol, 'gate49-earlier-ledger-v1', 'earlier ledger protocol mismatch');
  assert.equal(ledger.candidate, candidate, 'earlier ledger candidate binding mismatch');
  assert.equal(ledger.runId, runId, 'earlier ledger run binding mismatch');
  assert.equal(ledger.attempt, attempt, 'earlier ledger attempt binding mismatch');
  assert.ok(Array.isArray(ledger.rows), 'earlier ledger rows missing');
  assert.deepEqual(ledger.rows.map(r => r.file), [...earlierFiles].sort(),
    'earlier ledger file list mismatch');
  assert.equal(ledger.listHash, earlierLedgerDigest(ledger.rows), 'earlier ledger list hash mismatch');
  const full = new Map(gate49Rows.map(r => [r.file, r.tests]));
  for (const row of ledger.rows)
    assert.equal(full.get(row.file), row.tests, 'shadow count mismatch: ' + row.file);
  const earlierSet = new Set(earlierFiles);
  const merged = validateDedupCoverage({inventory, minimumCounts,
    earlierRows: ledger.rows, gate49Rows: gate49Rows.filter(r => !earlierSet.has(r.file))});
  const fullTotal = gate49Rows.reduce((n, r) => n + r.tests, 0);
  assert.equal(merged.totalTests, fullTotal, 'shadow merged total != full gate49 total');
  return {...merged, earlierTests: ledger.rows.reduce((n, r) => n + r.tests, 0), fullTotal};
}
