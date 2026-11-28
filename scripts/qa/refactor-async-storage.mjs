import ts from 'typescript';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

// One-time, bounded migration helper. Text insertions preserve existing JSX,
// comments and formatting. Review the resulting diff and typecheck afterward.
const root = process.cwd();
async function files(directory) {
  return (await Promise.all((await readdir(directory,{withFileTypes:true})).map(entry => entry.isDirectory() ? files(join(directory,entry.name)) : /\.tsx?$/.test(entry.name) ? [join(directory,entry.name)] : []))).flat();
}
const paths = [...await files(join(root,'app')), join(root,'lib/commerce/api.ts'), join(root,'lib/auth/admin-page.ts')];
const changed=[];
for(const path of paths) {
  if(path.endsWith('CommerceShell.tsx'))continue; // Shared shell currently has another owner.
  let source=await readFile(path,'utf8');
  if(!/\b(getStore|customerApi|adminApi|readAuthenticatedCustomer|customerTrackingItems)\b/.test(source))continue;
  const file=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,path.endsWith('.tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
  const edits=[], asyncFunctions=new Set();
  function markAsync(node) {
    let owner=node.parent;
    while(owner && !ts.isFunctionLike(owner))owner=owner.parent;
    if(!owner || owner.modifiers?.some(item=>item.kind===ts.SyntaxKind.AsyncKeyword))return;
    if(ts.isArrowFunction(owner))asyncFunctions.add(owner.getStart(file));
    else if(ts.isFunctionDeclaration(owner)||ts.isFunctionExpression(owner)) {
      const keyword=owner.getChildren(file).find(item=>item.kind===ts.SyntaxKind.FunctionKeyword);
      if(keyword)asyncFunctions.add(keyword.getStart(file));
    } else throw new Error('Unsupported async function in '+path);
  }
  function rootName(expression) {
    let current=expression;
    while(ts.isPropertyAccessExpression(current)||ts.isElementAccessExpression(current))current=current.expression;
    if(ts.isCallExpression(current)&&ts.isIdentifier(current.expression)&&current.expression.text==='getStore')return 'store';
    return ts.isIdentifier(current)?current.text:'';
  }
  function visit(node) {
    if(ts.isCallExpression(node)) {
      const expression=node.expression;
      const target=ts.isPropertyAccessExpression(expression)&&['store','s'].includes(rootName(expression)) || ts.isIdentifier(expression)&&['readAuthenticatedCustomer','customerTrackingItems','requestAdmin','payment'].includes(expression.text);
      if(target && !ts.isAwaitExpression(node.parent)) {
        edits.push({position:node.getStart(file),text:'(await '},{position:node.end,text:')'});markAsync(node);
      }
    }
    ts.forEachChild(node,visit);
  }
  visit(file);
  for(const position of asyncFunctions)edits.push({position,text:'async '});
  for(const edit of edits.sort((a,b)=>b.position-a.position))source=source.slice(0,edit.position)+edit.text+source.slice(edit.position);
  source=source.replace(/import \{ readAuthenticatedCustomer \} from/g,'import { readAuthenticatedCustomerAsync as readAuthenticatedCustomer } from');
  if(source!==await readFile(path,'utf8')) { if(process.argv.includes('--write'))await writeFile(path,source,'utf8');changed.push({path:path.slice(root.length+1),awaits:edits.length-asyncFunctions.size,functions:asyncFunctions.size}); }
}
console.log(JSON.stringify({write:process.argv.includes('--write'),changed},null,2));
