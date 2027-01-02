// JSON instruction layout shared with ScriptVM and ScriptAsync. A function's
// parameter list is data, not another instruction.
export type Instruction=(string|number|boolean|Instruction)[];
export const instruction=(line:number,tag:string,...args:Instruction):Instruction=>[tag,line,...args];

// Check the final wire representation, including generated temporaries,
// template expansions, exports and resumable control flow.
export function checkEncoding(body:Instruction,fail:(why:string)=>never){
  let count=0;
  function visit(n:Instruction,depth:number){
    if(++count>40000||depth>192)fail('portable script L'+n[1]+': exceeds 40000 instructions or nesting depth 192');
    for(let i=2;i<n.length;i++){
      const child=n[i];
      if(!Array.isArray(child))continue;
      if(i===3&&(n[0]==='def'||n[0]==='fn')){
        for(const param of child)if(Array.isArray(param))visit(param,depth+2);
      }else visit(child,depth+1);
    }
  }
  visit(body,1);
}
