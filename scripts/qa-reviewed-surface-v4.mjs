import {redirectAlias,exactComposerGap} from './qa-r21-surface-proof.mjs';
import {pairedGuideDelta} from './qa-guide-pair-review.mjs';
import {exactTakeoutEdit} from './qa-takeout-review.mjs';
// First release of this exact execution policy goes through full checks.
// Later vetted small diffs must descend from that reviewed deployed baseline.
export const reviewedSurfaceBase='c0d70d8d291872aa3fdd75bb1a9406da5fb0e9dd';
export const reviewedSurfacePlan='b3eebd9722e2ca803af5f3b8a52b0dd67759fcfc';
// This reviewed pair adds only the file-ticket route and its regression.
// Both blobs must already exist on the live base. Never grant a fast path
// to changes introducing the classifier, its tests, or their dependencies.
export const fileTicketPlan='f1d9bb17bb5194e260af0b0c9419eb7ea1730d3b';
const fileTicketTest='bec0748fd9300cdcf2fe12d42291c05f81810896';
const planPath='scripts/qa-release-plan.mjs';
const testPath='tests/chat-file-label.browser.mjs';
const r21='chat/v21/r21.html';
function pinned(git,rev,path,id){
  return git('ls-tree',rev,'--',path)==='100644 blob '+id+'\t'+path+'\n';
}
const common=[
  "scripts/qa-direct-release.mjs",
  "scripts/qa-release-plan.mjs",
  "scripts/qa-install-webkit.mjs",
  "scripts/qa-timings.mjs",
  "package.json",
  "package-lock.json",
  "scripts/postbuild.mjs",
  "vite.config.js",
  "tests/helpers",
  "tests/qa-release-plan.test.mjs",
  "tests/account-cutover-guard.test.mjs",
  "tests/storage-quota-reliability.test.mjs",
  "tests/qa-surface-policy.test.mjs",
  "tests/pwa-navigation-cache.test.mjs",
  "tests/desktop-app-navigation.browser.mjs",
  "tests/desktop-icon-geometry.browser.mjs",
  "scripts/qa-postupload-readiness.mjs",
  "scripts/qa-snapshot-policy.mjs",
  ".github/workflows/tutorial-regression.yml",
  "tests/tutorial-page-contract.test.mjs"
];
const coverage={
  "chat/v21/r21.html": [
    "tests/chat-composer-button-boundary.browser.mjs",
    "tests/chat-r21-settings.browser.mjs",
    "tests/group-image-archive.browser.mjs",
    "tests/r6-contacts-pinyin.browser.test.mjs",
    "tests/qa-local-search.browser.mjs"
  ],
  "chat/chat/chat-search.html": [
    "tests/qa-local-search.browser.mjs",
    "tests/chat-composer-button-boundary.browser.mjs"
  ],
  "chat/v21/home.html": [
    "tests/chat-home-workbench-detail.browser.mjs",
    "tests/r34-deferred-search.browser.mjs",
    "tests/chat-composer-button-boundary.browser.mjs"
  ],
  "chat/chat/chat-settings.html": [
    "tests/chat-r21-settings.browser.mjs",
    "tests/group-settings-home.browser.test.mjs"
  ],
  "chat/chat/group-play.html": [
    "tests/group-settings-home.browser.test.mjs",
    "tests/group-file-archive.browser.mjs"
  ],
  "chat/moments/moments.html": [
    "tests/moments-publication.browser.mjs",
    "tests/moments-nine-grid.browser.mjs"
  ],
  "chat/moments/my-moments.html": [
    "tests/moments-nine-grid.browser.mjs",
    "tests/moments-publication.browser.mjs"
  ],
  "desktop/css/styles.css": [
    "tests/desktop-personalization.browser.mjs",
    "tests/desktop-app-navigation.browser.mjs"
  ],
  "desktop/widgets.html": [
    "tests/desktop-personalization.browser.mjs",
    "tests/desktop-app-navigation.browser.mjs"
  ],
  "settings/settings.html": [
    "tests/settings-r3-entry-links.browser.mjs",
    "tests/settings-inert-layout.browser.mjs"
  ],
  "worldbook/worldbook/worldbook.html": [
    "tests/worldbook-import-encoding.browser.test.mjs",
    "tests/chat-worldbook-picker.browser.mjs"
  ],
  "forum/forum.html": [
    "tests/forum-detail-viewport.browser.mjs",
    "tests/forum-mobile-nav-viewport.browser.mjs"
  ],
  "forum/forum-detail.html": [
    "tests/forum-detail-viewport.browser.mjs"
  ],
  "couple/couple.html": [
    "tests/couple-mobile-fit-1227.browser.mjs",
    "tests/couple-growth.browser.mjs"
  ],
  "chat/footprint/footprint.html": [
    "tests/footprint-persona-mobile.browser.test.mjs",
    "tests/inspect-visible-viewport.browser.mjs"
  ],
  "inspect-phone/phone.html": [
    "tests/inspect-visible-viewport.browser.mjs",
    "tests/inspect-phone-gesture.test.mjs"
  ],
  "inspect-phone/select.html": [
    "tests/inspect-visible-viewport.browser.mjs"
  ],
  "chat/date/journey.html": [
    "tests/date-viewport-keyboard.browser.mjs"
  ],
  "beauty/beauty.html": [
    "tests/beauty-workbench-shell.browser.mjs",
    "tests/settings-r3-entry-links.browser.mjs"
  ],
  "theme-store/theme-store.html": [
    "tests/theme-store-bottom-clearance.browser.mjs",
    "tests/settings-r3-entry-links.browser.mjs"
  ],
  "games/games.html": [
    "tests/games-storage.browser.mjs",
    "tests/games-remediation.browser.mjs"
  ],
  "wallet/wallet.html": [
    "tests/wallet-transaction.browser.mjs"
  ],
  "novel/workshop.html": [
    "tests/novel-workshop-core.browser.mjs"
  ],
  "music/music.html": [
    "tests/music-mobile-browser.mjs",
    "tests/music-storage.browser.mjs",
    "tests/music-collection-search.browser.mjs"
  ],
  "library/library.html": [
    "tests/reading-coreading-mobile.browser.mjs",
    "tests/library-storage.browser.mjs"
  ],
  "diary/diary.html": [
    "tests/diary-storage.browser.mjs"
  ],
  "games/cooking.html": [
    "tests/games-storage.browser.mjs",
    "tests/cooking-interaction.browser.mjs"
  ],
  "games/css/cooking.css": [
    "tests/games-storage.browser.mjs",
    "tests/cooking-interaction.browser.mjs"
  ],
  "wallet/takeout.html": [
    "tests/takeout-add-button.browser.mjs",
    "tests/wallet-transaction.browser.mjs",
    "tests/chat-reply-bubbles-browser.mjs"
  ]
};
const searchDeps=['tests/group-social-settings-contract.test.mjs','tests/chat-light-surfaces.test.mjs','tests/chat-search-index-parity.test.mjs'];
const musicDeps=['tests/music-duration-display.test.mjs','tests/music-data-integrity.test.mjs'];
function verifiedRows(git,rev,paths){
  const rows=git('ls-tree',rev,'--',...paths).trimEnd().split('\n');
  if(rows.length!==paths.length)return null;
  const seen=new Set();
  for(const row of rows){
    const m=/^(100644 blob|040000 tree) [0-9a-f]{40}\t([^\t\r\n]+)$/.exec(row);
    if(!m||!paths.includes(m[2])||seen.has(m[2])||(m[1]==='040000 tree')!==(m[2]==='tests/helpers'))return null;
    seen.add(m[2]);
  }
  return rows.sort().join('\n');
}
export function trustedGuideSurface(base,head,git,withFilePlan=false){
  git('merge-base','--is-ancestor',reviewedSurfaceBase,base);
  const raw=git('diff','--no-renames','--name-status','-z',base,head).split('\0');
  if(raw.pop()!==''||!raw.length||raw.length>8||raw.length%2)return false;
  const changed=[],business=[],evidence=new Set(common);
  if(withFilePlan){
    if(![base,head].every(r=>pinned(git,r,planPath,fileTicketPlan)&&pinned(git,r,testPath,fileTicketTest)))return false;
    // The original reviewed base has the prior policy. Compare all other
    // common rows to that base and check the replacement policy above.
    evidence.delete(planPath);
  }
  for(let i=0;i<raw.length;i+=2){
    const p=raw[i+1];if(raw[i]!=='M'||changed.includes(p))return false;
    changed.push(p);
    for(const rev of [base,head]){const row=git('ls-tree',rev,'--',p);if(!/^100644 blob [0-9a-f]{40}\t/.test(row)||!row.endsWith('\t'+p+'\n'))return false;}
    if(p==='tutorial/tutorial.js')continue;
    if(!Object.hasOwn(coverage,p)||redirectAlias(p))return false;
    business.push(p);for(const t of coverage[p])evidence.add(t);
    if(coverage[p].includes('tests/qa-local-search.browser.mjs'))searchDeps.forEach(t=>evidence.add(t));
    if(coverage[p].includes('tests/music-storage.browser.mjs'))musicDeps.forEach(t=>evidence.add(t));
    if(p==='chat/chat/chat-settings.html'||p==='chat/chat/group-play.html')evidence.add('tests/qa-chat-switch-copy.browser.test.mjs');
  }
  // The PR tutorial requirement must not be treated as a way to ship code.
  if(!business.length||business.length>3||!changed.includes('tutorial/tutorial.js'))return false;
  if(business.includes(r21)){
    if(business.length!==1)return false;
    const ticket=withFilePlan &&
      pinned(git,base,r21,'51d3e31292416e25d313af09c971eb77006f9cfd') &&
      pinned(git,head,r21,'899873bb68f962095118c136093528ba6697a88a');
    if(ticket){
      for(const path of [
        'tests/chat-image-reload.browser.test.mjs','tests/group-file-archive.browser.mjs',
        'shared/js/chat-v21-bridge.js','shared/js/chat-v21-chat-runtime.js',
        'shared/js/chat-v21-p0.js','scripts/transpile-chrome61.mjs'
      ])evidence.add(path);
    }else if(!exactComposerGap(base,head,git))return false;
  }
  if(!pairedGuideDelta(git('show',base+':tutorial/tutorial.js'),git('show',head+':tutorial/tutorial.js')))return false;
  const paths=[...evidence].sort(),expected=verifiedRows(git,reviewedSurfaceBase,paths);
  if(!expected||![base,head].every(r=>verifiedRows(git,r,paths)===expected))return false;
  if(business.includes('wallet/takeout.html'))return business.length===1&&exactTakeoutEdit(base,head,git,'040000 tree bb2035a3c39e9e21cb02902b33e7cb13c69f9f2d');
  // The reviewed product still classifies the exact before/after code. This
  // only makes that classifier available; arbitrary JS or global CSS stays full.
  return true;
}
