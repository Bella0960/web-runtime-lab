// Independent controller-side gate. This is a finite data grammar, not a JS parser.
// It permits one appended catalogue record only. It never executes tutorial.js.
export function pairedGuideDelta(oldText,newText){
  if(typeof oldText!=='string'||typeof newText!=='string'||oldText.length>2_000_000||
    newText.length<=oldText.length||newText.length-oldText.length>2048)return false;
  const anchor='var GUIDE_UPDATES = [\n',at=oldText.indexOf(anchor);
  if(at<0||oldText.indexOf(anchor,at+1)!==-1)return false;
  const pos=at+anchor.length,extra=newText.length-oldText.length;
  if(newText.slice(0,pos)!==oldText.slice(0,pos)||newText.slice(pos+extra)!==oldText.slice(pos))return false;
  const inserted=newText.slice(pos,pos+extra),ws='[ \\t\\r\\n]*';
  // Values exclude markup, escapes, line terminators and executable delimiters.
  const words="[^'\"\\\\<>\\x00-\\x1f\\x7f{}\\[\\]\x60$&;\\u2028\\u2029]{1,360}";
  const gid="'[a-z0-9][a-z0-9-]{0,79}'";
  const ls=(token,max)=>'\\['+ws+token+'(?:'+ws+','+ws+token+'){0,'+(max-1)+'}'+ws+'\\]';
  const tok=x=>ws+x+ws;
  const pattern='^'+tok('\\{')+tok('date:')+"'(\\d{4}-\\d{2}-\\d{2})'"+tok(',')+tok('pr:')+'([1-9]\\d{0,7})'+tok(',')+tok('taskId:')+"'[A-Z][A-Z0-9-]{1,63}'"+tok(',')+tok('guideIds:')+'('+ls(gid,8)+')'+tok(',')+tok('title:')+"'"+words+"'"+tok(',')+tok('status:')+"'qa-pending'"+tok(',')+tok('highlights:')+ls("'"+words+"'",6)+tok('\\}')+tok(',')+'$';
  const m=inserted.match(new RegExp(pattern,'u'));if(!m)return false;
  const date=new Date(m[1]+'T00:00:00Z');if(!Number.isFinite(+date)||date.toISOString().slice(0,10)!==m[1])return false;
  const start=oldText.indexOf('var GUIDES = ['),end=oldText.indexOf('\n  ];',start);
  if(start<0||end<start)return false;
  const catalog=oldText.slice(start,end),ids=[...m[3].matchAll(/'([a-z0-9-]+)'/g)].map(x=>x[1]);
  const hEnd=oldText.indexOf('\n  ];',pos);if(hEnd<pos)return false;
  if(new RegExp('\\bpr\\s*:\\s*'+m[2]+'\\b').test(oldText.slice(pos,hEnd)))return false;
  return ids.length>0&&new Set(ids).size===ids.length&&ids.every(id=>catalog.includes("id: '"+id+"'")||catalog.includes('"id": "'+id+'"'));
}
