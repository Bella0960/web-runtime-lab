// Cache only official pinned Playwright binaries, never candidate files or credentials.
import {readFileSync,mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir,homedir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
export const version='1.64.1';
const pins={playwright:'sha512-HCrVhHr5QQuwYoswEUGTb7gGp522yflbv/ST8nF4sFWGuLjQCt17Q/EubpGGSNKYn1tsTCPZxqHhHCfVURu7UA==','playwright-core':'sha512-BC4s8y6SEVA6Q1rSxZTto8hI1KUI3xXlHGZgvGqP4IqPdI/a6FX9H29IDNz7vKo9l21b6LfYosScPL6M3xxyDQ=='};
export function approvedLock(lock){
  return Object.entries(pins).every(([name,integrity])=>{
    const p=lock?.packages?.['node_modules/'+name];
    return p?.version===version&&p.integrity===integrity&&p.resolved==='https://registry.npmjs.org/'+name+'/-/'+name+'-'+version+'.tgz';
  });
}
function run(command,args,env,timeout){
  const r=spawnSync(command,args,{env,timeout,stdio:'inherit',shell:false});
  if(r.status!==0||r.error)throw Error('Pinned browser provisioning failed');
}
if(process.argv[2]==='select'){
  const lock=JSON.parse(readFileSync(process.argv[3],'utf8'));
  appendFileSync(process.env.GITHUB_OUTPUT,'enabled='+String(process.platform==='linux'&&process.arch==='x64'&&approvedLock(lock))+'\n');
}else if(process.argv[2]==='install'){
  const root=mkdtempSync(join(tmpdir(),'qa-browser-pin-'));
  const cache=join(homedir(),'.cache','ms-playwright');
  const env={...process.env,PLAYWRIGHT_BROWSERS_PATH:cache,PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT:'45000',npm_config_registry:'https://registry.npmjs.org/'};
  // No deployment or cross-repository tokens are supplied to this pre-candidate step.
  try{
    run('npm',['install','--ignore-scripts','--no-audit','--no-fund','--prefix',root,'playwright@'+version],env,90000);
    if(!approvedLock(JSON.parse(readFileSync(join(root,'package-lock.json'),'utf8'))))throw Error('Pinned package integrity mismatch');
    mkdirSync(cache,{recursive:true});
    // Browser dependency installation is still executed by the original mandatory gates.
    // A failed warm-up is a hard failure before building/testing, never a skipped gate.
    run(process.execPath,[join(root,'node_modules/playwright/cli.js'),'install','chromium','webkit'],env,480000);
    console.log('Pinned Chromium and WebKit prepared; original full browser checks remain required.');
  }finally{rmSync(root,{recursive:true,force:true});}
}
