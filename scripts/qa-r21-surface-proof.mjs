// Two historical entries immediately replace the document with the shared
// Moments route. Their dead styles are not the user-visible business surface.
export const redirectAlias=p=>p==='chat/moments/moments.html'||p==='chat/moments/my-moments.html';
const reviewedR21='51d3e31292416e25d313af09c971eb77006f9cfd';
const file='chat/v21/r21.html';
// This document contains many apps. Match the audited composer style block,
// never arbitrary text/css elsewhere or a combination with another surface.
function shape(s){
  if(typeof s!=='string'||s.includes('\0')||s.length>1_000_000)return null;
  const slot=/(<\/script><style>\n\/\* Consolidation: approved composer controls, neutral focus and bounded dialogs\. \*\/\n#p-chat \.composer-row\{gap:)(10|12|14)(px\}\n#p-chat #messageInput\{min-width:0;width:0;flex:1 1 0\})/g;
  let n=0;const out=s.replace(slot,(_,l,v,r)=>{n++;return l+'\0'+r;});return n===1?out:null;
}
export function exactComposerGap(base,head,git){
  const canonical=shape(git('cat-file','blob',reviewedR21));if(!canonical)return false;
  const prev=git('show',base+':'+file),next=git('show',head+':'+file);
  return prev!==next&&shape(prev)===canonical&&shape(next)===canonical;
}
