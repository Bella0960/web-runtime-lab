// Validate only synthetic browser metrics from one exact candidate.
// The eight ordered sizes match the expanded candidate browser suite.
// Keep the original three mobile sizes, require all additional measurements.
const widths = Object.freeze([320, 360, 375, 390, 430, 480, 768, 1024]);
const metrics = Object.freeze([
  'singleChatMemoryQueryMs',
  'syntheticAccountSwitchMs',
  'syntheticAccountIsolationQueryMs'
]);
const checks = Object.freeze([
  'lifeDetailAndMenu', 'firstMeetAndRoute', 'reunionAndReturn',
  'chatMemoryScoped', 'accountIsolationSynthetic'
]);
export function validateEcoPerformanceReceipt(receipt, gitHead) {
  if (!/^[0-9a-f]{40}$/.test(gitHead) || !receipt ||
      receipt.gitHead !== gitHead || receipt.schemaVersion !== 1 ||
      receipt.browser !== 'Chromium' ||
      receipt.scope !== 'synthetic-browser-account-metadata (not real Worker login)' ||
      !Array.isArray(receipt.viewports) || receipt.viewports.length !== widths.length ||
      !widths.every((width, i) => receipt.viewports[i] === width) ||
      !Array.isArray(receipt.errors) || receipt.errors.length !== 0) {
    throw new Error('ECO browser performance receipt missing or candidate mismatched');
  }
  return widths.map(width => {
    for (const check of checks) {
      if (receipt.checked?.[check + width] !== true) {
        throw new Error('ECO browser check missing: ' + check + width);
      }
    }
    const times = metrics.map(key => {
      const value = receipt.timings?.[key + width];
      if (typeof value !== 'number' || !Number.isFinite(value) ||
          value < 0 || value > 120000) {
        throw new Error('ECO browser metric missing: ' + key + width);
      }
      return value.toFixed(3);
    });
    return 'ECO_CHROMIUM_METRIC:' + width +
      ':memory_query_ms=' + times[0] +
      ':synthetic_account_switch_ms=' + times[1] +
      ':synthetic_account_query_ms=' + times[2];
  });
}
