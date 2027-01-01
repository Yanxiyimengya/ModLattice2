// Extend the shared world factory with the Forge registration events used before data packs.
const fs=require('node:fs')
const {select}=require('../portable/build.cjs')
const read=name=>fs.readFileSync(__dirname+'/'+name+'.java','utf8').replaceAll('\r','')
function shared(file){
 return read('../portable/'+file).replace(/^import net.fabricmc.*\n/gm,'').replace(/ implements (Client)?ModInitializer/,'')
}
function world(){
 return shared('LegacyWorld').replace('static void register(){',[
   'static final java.util.Map<Identifier,net.minecraftforge.common.ModDimension> worlds=new java.util.LinkedHashMap<>();',
   '    static void register(net.minecraftforge.eventbus.api.IEventBus bus){',
   '        bus.addGenericListener(Biome.class,LegacyWorld::biomes);',
   '        bus.addGenericListener(net.minecraftforge.common.ModDimension.class,LegacyWorld::dimensions);',
   '        net.minecraftforge.common.MinecraftForge.EVENT_BUS.addListener(LegacyWorld::load);',
   '    }',
   '    static void load(net.minecraftforge.event.world.RegisterDimensionsEvent event){',
   '        worlds.forEach((id,dim)->{if(DimensionType.byId(id)==null)net.minecraftforge.common.DimensionManager.registerDimension(id,dim,null,true);});',
   '    }',
   '    static void biomes(net.minecraftforge.event.RegistryEvent.Register<Biome> event){'
 ].join('\n'))
 .replace('Registry.register(Registry.BIOME,id,new Biome(settings){});','event.getRegistry().register(new Biome(settings){}.setRegistryName(id));')
 .replace(/        Content.each\("dimensions"[^]*?\.factory\(\(w,key\)/,[
   '    }',
   '    static void dimensions(net.minecraftforge.event.RegistryEvent.Register<net.minecraftforge.common.ModDimension> event){',
   '        Content.each("dimensions",(id,s)->{',
   '            net.minecraftforge.common.ModDimension dim=net.minecraftforge.common.ModDimension.withFactory((w,key)'
 ].join('\n'))
 .replace('}).buildAndRegister(id));','});\n            worlds.put(id,dim);\n            event.getRegistry().register(dim.setRegistryName(id));\n        });')
}
module.exports=n=>select(world(),n)
