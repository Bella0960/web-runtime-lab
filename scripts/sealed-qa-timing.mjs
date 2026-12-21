// Fixed numeric telemetry from sealed QA logs. This module never forwards raw
// output, test titles, paths, URLs, requests, or exception strings.
const gatePattern = /^QA_GATE_TIMING:([1-9][0-9]{0,2}):([0-9]{1,7})\r?$/;
const maxLine = 72;
const maxElapsedMs = 75 * 60 * 1000;
const deliveryStates = ['upload-started', 'upload-command-returned', 'readback-started', 'verified'];
const readbackReasons = new Set([
  'temporarily-unavailable', 'auth-or-redirect', 'http-rejected',
  'stale-prior-source', 'unexpected-source', 'mixed-pwa-generation',
  'malformed', 'deadline', 'login-or-identity-guard'
]);
const phaseNames = new Set(['preflight', 'regression', 'post-test-guard', 'upload', 'readback', 'origin-check']);

export function createSealedQaTiming() {
  const gates = new Map();
  const phases = new Map();
  let phase = '';
  let start = 0;
  let tail = '';
  let dropping = false;
  let deliveryIndex = -1;
  let readbackReason = '';
  const accept = line => {
    const delivery = /^QA_POSTUPLOAD_STATE:([a-z-]+)\r?$/.exec(line);
    if (delivery) {
      const index = deliveryStates.indexOf(delivery[1]);
      // Advance in witnessed order only. A repeated marker stays harmless.
      if (index === deliveryIndex + 1) deliveryIndex = index;
      return;
    }
    const reason = /^QA_POSTUPLOAD_READBACK:([a-z-]+)\r?$/.exec(line);
    if (reason) {
      if (deliveryIndex >= 1 && readbackReasons.has(reason[1])) readbackReason = reason[1];
      return;
    }
    const match = gatePattern.exec(line);
    if (!match) return;
    const index = Number(match[1]);
    const duration = Number(match[2]);
    if (index <= 128 && duration <= maxElapsedMs && !gates.has(index)) gates.set(index, duration);
  };
  return {
    push(chunk) {
      const lines = String(chunk).split('\n');
      for (let i = 0; i < lines.length; i++) {
        const part = lines[i];
        if (!dropping && tail.length + part.length <= maxLine) tail += part;
        else { tail = ''; dropping = true; }
        if (i < lines.length - 1) {
          if (!dropping) accept(tail);
          tail = '';
          dropping = false;
        }
      }
    },
    stage(next, ms) {
      if (!phaseNames.has(next) || !Number.isFinite(ms) || ms < start || next === phase) return;
      if (phase) phases.set(phase, Math.round(ms - start));
      phase = next;
      start = ms;
    },
    finish(ms) {
      if (!dropping) accept(tail);
      if (phase && Number.isFinite(ms) && ms >= start) phases.set(phase, Math.round(ms - start));
      const slowest = [...gates.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 5);
      const fixedSummary = [...phases].map(([name, duration]) => `SEALED_QA_PHASE_MS:${name}:${duration}`);
      if (deliveryIndex >= 0) fixedSummary.push('SEALED_QA_DELIVERY_STATE:' + deliveryStates[deliveryIndex]);
      if (readbackReason && deliveryIndex < 3) fixedSummary.push('SEALED_QA_READBACK_REASON:' + readbackReason);
      return [
        ...fixedSummary,
        ...slowest.map(([index, duration]) => `SEALED_QA_SLOW_GATE_MS:${index}:${duration}`)
      ];
    }
  };
}
