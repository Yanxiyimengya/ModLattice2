const fs=require('node:fs'),path=require('node:path')
const {unzipSync}=require('fflate')
const {brotliCompressSync}=require('node:zlib')
const {root}=require('../portable/prepare.cjs')
const targets=require('../../electron/application/javaTargets.json')
const classes={}
for(const [v,pin] of Object.entries(targets)){
 if((v==='1.21.4')!==process.argv.includes('--baseline'))continue
 for(const loader of Object.keys(pin.loaders)){
   const key=loader+'-'+v
   const jar=path.join(root,'loaders',key,pin.pack<15?'extended.jar':'runtime.jar')
   const files=unzipSync(fs.readFileSync(jar))
   const names=Object.keys(files).filter(k=>k.endsWith('.class')).sort()
   if(!names.length||names.some(k=>!k.startsWith('org/modlattice/')))throw Error('Unexpected classes '+key)
   classes[v==='1.21.4'?loader:key]=Object.fromEntries(names.map(k=>[k,Buffer.from(files[k]).toString('base64')]))
   console.log(key,names.length)
 }
}
const baseline=process.argv.includes('--baseline')
const output=path.join(__dirname,'../../electron/platforms/java/',baseline?'classes.json':'variants.json')
const digest=require('node:crypto').createHash('sha256')
if(baseline)for(const name of require('../1.21.4/sources.json'))
 digest.update(fs.readFileSync(path.join(__dirname,'../1.21.4/'+name+'.java'),'utf8').replaceAll('\r\n','\n'))
const source=baseline?digest.digest('hex'):undefined
if(process.argv.includes('--check')){
  const archive=JSON.parse(fs.readFileSync(output,'utf8'))
  if(baseline&&archive.source!==source)throw Error('Stale baseline')
  const previous=JSON.parse(require('node:zlib').brotliDecompressSync(Buffer.from(archive.packed,'base64')))
  const changed=[]
  for(const k of new Set([...Object.keys(previous),...Object.keys(classes)])){
    const expected=previous[k]??{},rebuilt=classes[k]??{}
    for(const name of new Set([...Object.keys(expected),...Object.keys(rebuilt)])){
      if(expected[name]!==rebuilt[name])changed.push(k+'/'+name)
    }
  }
  if(changed.length)throw Error(changed.length+' changed classes: '+changed.slice(0,12).join(', '))
  console.log('Verified class bytes for',Object.keys(classes).length,'targets')
}else{
  const packed=brotliCompressSync(Buffer.from(JSON.stringify(classes)),{params:{[require('node:zlib').constants.BROTLI_PARAM_QUALITY]:7}}).toString('base64')
  fs.writeFileSync(output,JSON.stringify({source,packed},null,baseline?2:0)+'\n')
}
