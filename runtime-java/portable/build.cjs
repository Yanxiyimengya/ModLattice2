const fs=require('node:fs'),path=require('node:path')
const read=f=>fs.readFileSync(path.resolve(__dirname,f),'utf8').replaceAll('\r\n','\n')
// A suffix restricts a declaration to the versions where its mapped signature applies.
function select(text,n){
 if(n<16)text=text.replaceAll('getMaxHealth()', 'getMaximumHealth()')
 return text.split('\n').map(line=>{
   const m=line.match(/\s*\/\/ @(\d+)?\.\.(\d+)?\s*$/)
   return !m?line:n>=Number(m[1]||0)&&n<=Number(m[2]||99)?line.slice(0,m.index):''
 }).join('\n')
}
// Keep the animation evaluator identical. Older Gson needs mutable objects in place of records.
function motion(){
 return read('../1.21.4/Motion.java')
   .replace('org.modlattice.items','org.modlattice.portable').replace('var keys=', 'Key[] keys=')
   .replace(/record (\w+)\(([^)]+)\) \{\}/g,(_,name,args)=>'static class '+name+' { '+args.split(',').join('; ')+'; }')
   .replace('var a=points','double[] a=points').replace('var b=points','double[] b=points').replace('Variable var:', 'Variable variable:').replaceAll('var.','variable.')
   .replace('token instanceof Number num','token instanceof Number').replace('num.doubleValue()','((Number)token).doubleValue()')
   .replace('double r=switch(op)','double r; switch(op)').replace('yield switch(op)','switch(op)')
   .replace(/case ("[^"]+") -> ([^;{]+);/g,'case $1: r=$2; break;')
   .replace('yield a+(b-a)*c;', 'r=a+(b-a)*c;break;').replaceAll(' -> ',': ')
   .replace(/};\n( +(?:}|stack\[))/g,'}\n$1')
}
module.exports={select,motion}
