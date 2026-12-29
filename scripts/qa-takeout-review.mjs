// Narrow pilot only. The source shape is taken from a reviewed immutable Git
// blob, not from the submitted candidate. No paths or content go to public logs.
export const reviewedPilotBase='a5f6939dd5488907084d7955b160c2c772a37908';
const originalTakeout='61fe6361263828c41e844ed82d16351bf8b740f7';
const evidence=[
  ['tests','040000 tree bd4cea33bfd1e02c14f635b6dcc00b37cfefcff9'],
  ['package.json','100644 blob c37f61f186b3be01878fd5fe02d98a15916863e4'],
  ['package-lock.json','100644 blob 92a936cc47742775e6f39c54946878fdb8def6eb'],
  ['tests/takeout-add-button.browser.mjs','100644 blob de9b4a430d7e2f2c7070bc1819edc6aa7efa3946'],
  ['tests/wallet-transaction.browser.mjs','100644 blob ac743e6a517e566aacff13ebc41e6d5ef022947a'],
  ['tests/chat-reply-bubbles-browser.mjs','100644 blob bbdff46856b83fbf9aea426044c7cd6608167661'],
  ['tests/helpers/pwa-built-server.mjs','100644 blob b1e2cf9e21ccdc584c7ecb69cbb85802e20c5181']
];
// Exactly the static header eyebrow and two existing list gaps. Restrict the
// values as well as their locations. All other bytes, including executable
// code, transaction labels, prices, links, global CSS and markup, must match.
const slots=[
  /<div class="brand-title">外卖<small>(?:TAKEOUT|FOOD|外卖|点餐)<\/small><\/div>/g,
  /  \.shop-list \{ padding: 0 20px; display: flex; flex-direction: column; gap: (?:10|12|14|16)px; \}/g,
  /  \.dish-list \{ padding: 0 20px; display: flex; flex-direction: column; gap: (?:10|12|14|16)px; \}/g
];
function shape(text){
  if(typeof text!=='string'||text.length>100000||/[\u0000\ufffd]/.test(text))return null;
  for(let i=0;i<slots.length;i++){
    let n=0;
    text=text.replace(slots[i],()=>{n++;return '\u0000'+i+'\u0000';});
    if(n!==1)return null;
  }
  return text;
}
export function exactTakeoutEdit(base,head,git,reviewedTests=null){
  for(const rev of [base,head]) for(const [path,expected] of evidence) {
    if(git('ls-tree',rev,'--',path)!==(path==='tests'&&reviewedTests?reviewedTests:expected)+'\t'+path+'\n')return false;
  }
  const path='wallet/takeout.html',approved=shape(git('cat-file','blob',originalTakeout));
  if(!approved)return false;
  const old=git('show',base+':'+path),next=git('show',head+':'+path);
  return old!==next&&shape(old)===approved&&shape(next)===approved;
}
