import {execFileSync} from 'node:child_process';

// Keep approval of both executable policy blobs on the controller side.
// A policy update must first ship under full regression.
const reviewed = new Map([
  ['scripts/qa-direct-release.mjs','4c431fd0b50085d867534f99755132914b5ca792'],
  ['scripts/qa-release-plan.mjs','d07d31196f99533ca9fa525140efe3a8a945dea8']
]);
export function trustedScope(base, head, git) {
  if (![base,head].every(x=>typeof x==='string' && /^[a-f0-9]{40}$/.test(x)) || base===head) return false;
  try {
    git('merge-base','--is-ancestor',base,head);
    for (const [path,id] of reviewed) {
      for (const rev of [head,base]) {
        if (git('ls-tree',rev,'--',path)!=='100644 blob '+id+'\t'+path+'\n') return false;
      }
    }
    const files=git('diff','--no-renames','--name-status','-z',base,head).split('\0');
    // Only independently covered entry points. Never infer safety from a suffix.
    return files.length===3 && files[0]==='M' && files[2]==='' &&
      /^(?:music\/music\.html|library\/library\.html|diary\/diary\.html|games\/cooking\.html|games\/css\/cooking\.css)$/.test(files[1]);
  } catch { return false; }
}

export async function allowScope(cwd, url, force) {
  if (force || !url) return false;
  try {
    const endpoint=new URL(url);
    if(endpoint.protocol!=='https:' || endpoint.username || endpoint.password) return false;
    endpoint.searchParams.set('baseline',String(Date.now()));
    const response=await fetch(endpoint,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
    if (!response.ok) return false;
    const {sourceCommit}=await response.json();
    const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:'pipe',timeout:15000});
    return trustedScope(sourceCommit,git('rev-parse','HEAD').trim(),git);
  } catch { return false; }
}
