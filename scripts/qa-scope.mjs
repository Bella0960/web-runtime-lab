import {redirectAlias,exactComposerGap} from './qa-r21-surface-proof.mjs';
import {liveSha} from './qa-candidate-pull.mjs';
import {reviewedPilotBase,exactTakeoutEdit} from './qa-takeout-review.mjs';
import {trustedGuideSurface,reviewedSurfacePlan} from './qa-reviewed-surface-v4.mjs';
import {trustedFileTicketPolicy,fileTicketRunner,fileTicketPlan} from './qa-file-ticket-review.mjs';
import {execFileSync} from 'node:child_process';

// Keep approval of both executable policy blobs on the controller side.
// A policy update must first ship under full regression.
const reviewed = new Map([
  ['scripts/qa-direct-release.mjs','4c431fd0b50085d867534f99755132914b5ca792'],
  ['scripts/qa-release-plan.mjs','d07d31196f99533ca9fa525140efe3a8a945dea8']
]);
const secondReview = new Map([
  ['scripts/qa-direct-release.mjs','cd7abe00ed7c1a03f58eff75e40d177721194c69'],
  ['scripts/qa-release-plan.mjs','14faf233c141133a9c4cdf88f8b39a2bebe691db'],
  ['scripts/qa-timings.mjs','4ffd439d0466dba43fd361e342167a7ad54d8c03']
]);
const thirdReview = new Map([
  ['scripts/qa-direct-release.mjs','32324f697bd70af7d9b6e5e251df975cd4303fcb'],
  ['scripts/qa-release-plan.mjs','14faf233c141133a9c4cdf88f8b39a2bebe691db'],
  ['scripts/qa-timings.mjs','4ffd439d0466dba43fd361e342167a7ad54d8c03'],
  ['scripts/qa-install-webkit.mjs','37d431af02da84f86310074462c9db6a8fa05f56']
]);
// Fourth review: the risk-lane policy that already shipped under the full
// standard suite. Both base and head must carry these exact blobs (the
// WebKit installer is unchanged from the third review); any policy drift
// falls back to full regression.
const fourthReview = new Map([
  ['scripts/qa-direct-release.mjs','5f31bf6886eccef17bb86ecdd36709d3454cff98'],
  ['scripts/qa-release-plan.mjs','63e00b3081b00e1a67ab1a285cddd38960eff4e8'],
  ['scripts/qa-timings.mjs','d93899328779915216c980d36e9e32e0994bdc04'],
  ['scripts/qa-install-webkit.mjs','37d431af02da84f86310074462c9db6a8fa05f56']
]);
// Keep the Edge-dependent takeout route and routes depending on obsolete
// chat-detail / studio DOM probes on the full path until independently fixed.
const entries=new Set([
  "chat/v21/r21.html",
  "chat/chat/chat-search.html",
  "chat/v21/home.html",
  "chat/chat/chat-settings.html",
  "chat/chat/group-play.html",
  "chat/moments/moments.html",
  "chat/moments/my-moments.html",
  "desktop/css/styles.css",
  "desktop/widgets.html",
  "settings/settings.html",
  "worldbook/worldbook/worldbook.html",
  "forum/forum.html",
  "forum/forum-detail.html",
  "couple/couple.html",
  "chat/footprint/footprint.html",
  "inspect-phone/phone.html",
  "inspect-phone/select.html",
  "chat/date/journey.html",
  "beauty/beauty.html",
  "theme-store/theme-store.html",
  "games/games.html",
  "wallet/wallet.html",
  "novel/workshop.html",
  "music/music.html",
  "library/library.html",
  "diary/diary.html",
  "games/cooking.html",
  "games/css/cooking.css"
]);
export function trustedScope(base, head, git) {
  if (![base,head].every(x=>typeof x==='string' && /^[a-f0-9]{40}$/.test(x)) || base===head) return false;
  try {
    git('merge-base','--is-ancestor',base,head);
    const runner='scripts/qa-direct-release.mjs';
    const runnerRow=git('ls-tree',head,'--',runner);
    if(runnerRow==='100644 blob '+fileTicketRunner+'\t'+runner+'\n'){
      if(git('ls-tree',head,'--','scripts/qa-release-plan.mjs')!=='100644 blob '+fileTicketPlan+'\tscripts/qa-release-plan.mjs\n')return false;
      return trustedFileTicketPolicy(base,head,git);
    }
    const fourth=runnerRow==='100644 blob '+fourthReview.get(runner)+'\t'+runner+'\n';
    const third=runnerRow==='100644 blob '+thirdReview.get(runner)+'\t'+runner+'\n';
    if(third && git('ls-tree',head,'--','scripts/qa-release-plan.mjs')==='100644 blob '+reviewedSurfacePlan+'\tscripts/qa-release-plan.mjs\n')return trustedGuideSurface(base,head,git);
    const next=fourth||third||runnerRow==='100644 blob '+secondReview.get(runner)+'\t'+runner+'\n';
    if(third||fourth)git('merge-base','--is-ancestor',reviewedPilotBase,base);
    for (const [path,id] of fourth?fourthReview:third?thirdReview:next?secondReview:reviewed) {
      for (const rev of [head,base]) {
        if (git('ls-tree',rev,'--',path)!=='100644 blob '+id+'\t'+path+'\n') return false;
      }
    }
    const files=git('diff','--no-renames','--name-status','-z',base,head).split('\0');
    if(next){
      if(files.pop()!=='' || !files.length || files.length%2 || files.length>6)return false;
      for(let i=0;i<files.length;i+=2){
        const path=files[i+1];
        if(files[i]!=='M'||redirectAlias(path))return false;
        if(path==='chat/v21/r21.html' && (files.length!==2||!exactComposerGap(base,head,git)))return false;
        if(path==='wallet/takeout.html'){
          // One reviewed page alone; mixed changes never borrow this pilot.
          if(!(third||fourth)||files.length!==2||!exactTakeoutEdit(base,head,git))return false;
        }else if(!entries.has(path))return false;
        for(const rev of [base,head]){
          const row=git('ls-tree',rev,'--',path);
          if(!/^100644 blob [0-9a-f]{40}\t/.test(row)||!row.endsWith('\t'+path+'\n'))return false;
        }
      }
      return true;
    }
    // Only independently covered entry points. Never infer safety from a suffix.
    return files.length===3 && files[0]==='M' && files[2]==='' &&
      /^(?:music\/music\.html|library\/library\.html|diary\/diary\.html|games\/cooking\.html|games\/css\/cooking\.css)$/.test(files[1]);
  } catch { return false; }
}

export async function allowScope(cwd, url, force) {
  if (force || !url) return false;
  try {
    const sourceCommit=await liveSha(url);
    const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:'pipe',timeout:15000});
    return trustedScope(sourceCommit,git('rev-parse','HEAD').trim(),git);
  } catch { return false; }
}

// Strictly bounded diagnostics. Never relay a test title, path, arbitrary
// string or assertion value from a candidate into the public workflow log.
export function timingReader(known,emit) {
  let tail='', count=0;
  return chunk=>{
    const lines=(tail+chunk).split('\n');
    tail=lines.pop().slice(-160);
    for(const line of lines){
      if(count>=2000)return;
      const match=line.match(/^# QA_TIME:(CASE|FILE):([a-f0-9]{16}):(\d{1,7}):(\d{1,7})$/);
      if(match && known.has(match[2])){
        emit('QA_TIME:'+match.slice(1).join(':'));
        count++;
      }
      const install=line.match(/^QA_WEBKIT_INSTALL_ATTEMPT:([12]):(success|nonzero-exit|timeout|spawn-error)$/);
      if(install){emit('QA_WEBKIT_INSTALL_ATTEMPT:'+install.slice(1).join(':'));count++;}
      // Only the fixed lane/budget pairs escape; lane reasons may carry
      // candidate paths and stay sealed.
      const lane=line.match(/^QA_TEST_LANE:(express budgetMin=1-3|normal budgetMin=3-5|core budgetMin=8-15)$/);
      if(lane){emit('QA_TEST_LANE:'+lane[1]);count++;}
    }
  };
}

// Only fixed phase names and elapsed times escape the sealed log. Do not
// infer a cache hit when download progress is missing.
export function webkitPhases(emit) {
  let next=0;
  const stages=[['dependencies',/Installing dependencies\.\.\./],
    ['download',/Downloading WebKit\b/],
    ['downloaded',/WebKit [^\r\n]{1,120}downloaded to /]];
  return (chunk,elapsed)=>{
    for(let i=next;i<stages.length;i++){
      if(stages[i][1].test(chunk)){
        emit('QA_WEBKIT_PHASE:'+stages[i][0]+':'+Math.round(elapsed)+'ms');
        next=i+1;
      }
    }
  };
}
