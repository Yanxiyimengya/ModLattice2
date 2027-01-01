// Static, offline review of the verified archive. Only the selected game capture is displayed.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const assert=require('node:assert/strict')
const {unzipSync}=require('fflate')
const archive=path.resolve(process.argv[2])
const files=unzipSync(fs.readFileSync(archive))
const read=k=>JSON.parse(Buffer.from(files[k]))
const matrix=read('matrix.json'),extra=files['world/matrix.json']?read('world/matrix.json'):[]
const versions=Array.from(new Set(matrix.map(r=>r.mc)))
const loaders={forge:'Forge',fabric:'Fabric',neoforge:'NeoForge'}
const labels={
 item:'物品栈',recipe:'配方注册',trade:'交易工厂','loot event':'独立掉落表','loot blocks/block1':'方块掉落表','loot entities/entity1':'生物掉落表',
 dimension:'平坦维度','custom terrain':'群岛地形',explosion:'爆炸接口',block:'放置方块',mob:'生成生物','key mapping':'注册按键'
}
const color={forge:'#efbc89',fabric:'#89d3ff',neoforge:'#c5b6ff'}
const safe=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const checks=matrix.reduce((n,r)=>n+r.checks,0)
const cards=[]
function cell(row,world=false){
 if(!row)return '<span>—</span>'
 const {loader,mc,version,sha256,project}=row
 const key=loader+'-'+mc,heading=loaders[loader]+' '+version
 const prefix=(world?'world/':'checks/')+key
 const receipt=read(prefix+'.json'),png=Buffer.from(files[prefix+'.png'])
 const jar=(world?'world/':'mods/')+'mlsugar-'+key+'.jar'
 assert.equal(crypto.createHash('sha256').update(files[jar]).digest('hex'),sha256)
 assert.equal(receipt.sha256,sha256)
 assert.equal(receipt.results.length,row.checks)
 assert(receipt.results.every(s=>s.startsWith('PASS ')))
 const list=receipt.results.map(l=>l.substring(5))
 const motion=list.find(s=>s.startsWith('render motion ')).slice(14).split(' .. ').map(Number)
 const marks=list.find(s=>s.startsWith('playerSpawn')).match(/ml_\w+/g)
 const id='run'+cards.length
 cards.push(`<article id="${id}" style="--accent:${color[loader]}">
 <div class="toolbar"><div><small>${safe(project)} · ${world?'专项工程':'共用工程'}</small>
 <h2>Minecraft ${safe(mc)}</h2></div><b>${safe(heading)}</b></div>
 <img width="960" height="540" src="data:image/png;base64,${png.toString('base64')}" alt="${safe(key)} 客户端截图">
 <div class="caption"><strong>${row.checks} 项通过</strong><span>骨骼角度变化 ${(motion[1]-motion[0]).toFixed(2)}°</span></div>
 <ul>${list.map(s=>'<li>'+safe(labels[s]||(s.startsWith('playerSpawn')?'事件、命令与消息往返':s.startsWith('render motion ')?'渲染动画':s))+'</li>').join('')}</ul>
 <details><summary>脚本标记与文件校验</summary><pre>${safe(marks.join('  '))}\n${safe(jar)}\nSHA-256  ${safe(sha256)}</pre></details></article>`)
 return '<a href="#'+id+'">'+row.checks+' / '+row.checks+'</a>'
}
const grid=versions.map(v=>'<strong>'+safe(v)+'</strong>'+Object.keys(loaders).map(l=>cell(matrix.find(r=>r.mc===v&&r.loader===l))).join('')).join('')
const more=extra.map(r=>'<strong>'+safe(r.mc)+'</strong>'+cell(r,true)+'<span class="more">ml_world</span>').join('')
const selection=cards.map((_,i)=>'body:has(#run'+i+':target) a[href="#run'+i+'"]').join(',')
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>ModLattice · Java 版实测记录</title><style>
*{box-sizing:border-box}body{margin:auto;padding:24px;max-width:1220px;background:#101417;color:#eef4f4;font:14px/1.55 "Segoe UI","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
header,.toolbar,.caption{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
header{padding:4px 0 20px}h1,h2,h3{margin:0}h1{font-size:23px}h2{font-size:25px;letter-spacing:-.5px}h3{font-size:14px;margin:18px 0 6px}em{font-style:normal;color:#73e2be}
main{display:grid;grid-template-columns:375px 1fr;gap:20px}nav,article{border-radius:14px;border:1px solid #2b363d;background:#192024;padding:20px;align-self:start}
p,small,header div,summary,.caption{color:#adbdc5}small{font-size:12px}p{margin:10px 0 0;font-size:13px}nav p:first-child{margin:0 0 12px}
.grid{display:grid;grid-template-columns:.9fr repeat(3,1fr);gap:5px;text-align:center;align-items:center;font-size:13px}.grid strong{text-align:left}
a,span{padding:6px 0}a{text-decoration:none;border-radius:6px;background:#233535;color:#9edfc9}a:hover,a:focus-visible{outline:1px solid #7fe0c0}span{color:#798d97}.more{grid-column:span 2}
article{display:none;scroll-margin-top:18px;min-width:0}article:target,body:not(:has(article:target)) article:first-child{display:block}
${selection},body:not(:has(article:target)) a[href="#run0"]{color:#0a2926;background:#87e7c7;font-weight:bold}
img{display:block;width:100%;height:auto;border-radius:8px;margin:14px 0 9px;background:#111}
b{font-size:15px;color:var(--accent)}.caption strong,li:before{color:#78dcbb}.caption span{color:#c4d6df}
ul{display:grid;grid-template-columns:repeat(3,1fr);padding:12px 0;gap:5px 14px;margin:5px 0 10px;list-style:none;border-top:1px solid #2d373f;border-bottom:1px solid #2d373f}
li:before{content:'✓';margin-right:8px}li{font-size:13px}summary{cursor:pointer}pre{overflow-wrap:anywhere;white-space:pre-wrap;font-size:12px;color:#a9e5d4}
@media(min-width:910px){nav{position:sticky;top:14px}}@media(max-width:909px){body{padding:12px}main{grid-template-columns:1fr}nav,article{padding:14px}ul{grid-template-columns:repeat(2,1fr)}}
</style><body><header><h1><em>ModLattice</em>　Java 版实测记录</h1><div>${versions.length} 个游戏版本　·　${matrix.length} 个组合　·　<em>${checks} 项通过</em></div></header>
<main><nav><p>选择表格内的数字查看游戏截图与检查项。</p>
<div class="grid"><strong>版本</strong><strong style="color:${color.forge};text-align:center">Forge</strong><strong style="color:${color.fabric};text-align:center">Fabric</strong><strong style="color:${color.neoforge};text-align:center">NeoForge</strong>${grid}</div>
${more?'<h3>附加测试 · 经典版世界读写</h3><div class="grid">'+more+'</div><p>脚本枚举维度，放置红色羊毛后读回并复原。两次专项测试独立统计。</p>':''}
<h3>测试范围</h3><p>Windows 单人集成服务器。自动触发游戏按键绑定，验证脚本消息往返。未验证独立服务器、多人联机或全部 API。详细边界见示例包内的 versions.md。</p></nav>
<section>${cards.join('')}</section></main></body></html>`
const file=path.join(path.dirname(archive),'verification.html')
fs.writeFileSync(file,html)
console.log(file,cards.length,'captures')
