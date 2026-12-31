// Synthetic path fixture. Only trusted hashed historical count distribution is
// reused; no identifying product paths are stored in the public controller.
import {fileId,trustedHistory} from '../scripts/qa-gate49-proof.mjs';
const names=['tests/animated-beauty.browser.test.mjs','tests/desktop-dock-global-style.browser.test.mjs','tests/workbench-complete-beauty.browser.test.mjs'];
export const files=[];
let seq=0;
export const history={...trustedHistory,parts:trustedHistory.parts.map(part=>({id:part.id,files:part.files.map(row=>{
 const f=names[seq]||'tests/fixture-'+seq+'.test.mjs';seq++;files.push(f);return {id:fileId(f),tests:row.tests};
})}))};
