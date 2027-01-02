const {select}=require('../portable/build.cjs')
module.exports=function probe(raw,loader,v){
 const n=+v.split('.')[1],neo=loader==='neoforge'&&n>=21
 let src=raw
 if(v==='1.21.1')src=src.replace('server.getRecipeManager().get(RegistryKey.of(RegistryKeys.RECIPE,id("recipe1")))','server.getRecipeManager().get(id("recipe1"))')
   .replace('type.create(world,SpawnReason.COMMAND)','type.create(world)')
   .replace('blankType.create(world,SpawnReason.COMMAND)','blankType.create(world)')
 if(loader==='fabric')return select(src,n)
 const api=neo?'net.neoforged':'net.minecraftforge'
 const bus=neo?api+'.neoforge.common.NeoForge.EVENT_BUS':api+'.common.MinecraftForge.EVENT_BUS'
 const tick=api+'.event.TickEvent.'
 const client=neo?api+'.neoforge.client.event.ClientTickEvent.Post':tick+'ClientTickEvent'+(n===21?'.Post':'')
 const server=neo?api+'.neoforge.event.tick.ServerTickEvent.Post':tick+'ServerTickEvent'+(n===21?'.Post':'')
 const guard=n===21?'':'if(e.phase!='+tick+'Phase.END)return;'
 const pkg=n===18?'':n===17?'fmllegacy.':'fml.'
 const srv=n>=19?'(MinecraftServer)(Object)e.getServer()':'(MinecraftServer)(Object)net.minecraftforge.'+pkg+'server.ServerLifecycleHooks.getCurrentServer()'
 src=src.replace(/^import net\.fabricmc.*\n/gm,'')
   .replace('public final class Check implements ClientModInitializer','@'+api+'.fml.common.Mod("mlcheck")\npublic final class Check')
   .replace(/    @Override public void onInitializeClient[^]*/,[
     '    public Check(){',
     '        '+bus+'.addListener(this::game);',
     '        '+bus+'.addListener(this::level);',
     '        log("started");',
     '    }',
     '    private void game('+client+' e){',
     '        '+guard,
     '        if(!done)try{client(MinecraftClient.getInstance());}catch(Throwable t){fail(t);}',
     '    }',
     '    private void level('+server+' e){',
     '        '+guard,
     '        if(!done)try{server('+srv+');}catch(Throwable t){fail(t);}',
     '    }',
     '}'].join('\n'))
 if(n<16)src=src.replace(/for\(ServerWorld d:server.getWorlds\(\)\)if\(id\("dimension1"\).*?\{ \/\/ @\.\.15/,
   'net.minecraft.world.dimension.DimensionType dim=net.minecraft.world.dimension.DimensionType.byId(id("dimension1"));\n        if(dim!=null){\n            ServerWorld d=server.getWorld(dim);')
 return select(src,n)
}
module.exports.advanced=src=>src.replace('int ticks,frames;',[
  'int ticks,frames,elapsed;',
  '    volatile boolean answered;',
  '    net.minecraft.client.option.KeyBinding key;'
].join('\n')).replace('||done||entity>=0)return;',[
  '||done||answered)return;',
  '        if(entity>=0){',
  '            var p=server.getPlayerManager().getPlayerList().get(0);',
  '            var tags=p.getCommandTags();',
  '            if(++elapsed>300)throw new AssertionError("Timeout, player tags "+tags);',
  '            if(tags.containsAll(java.util.List.of("ml_spawn","ml_key","ml_reply","ml_command"))){',
  '                require(true,"playerSpawn, command, key, client-server-client-server "+tags);',
  '                answered=true;',
  '            }',
  '            return;',
  '        }'
].join('\n')).replace('require(dimension,"dimension");',[
  'require(dimension,"dimension");',
  '        boolean islands=false;',
  '        for(var d:server.getWorlds())if(d.getRegistryKey().getValue().equals(id("isles"))){',
  '            d.getChunk(0,0);',
  '            islands=d.getChunkManager().getChunkGenerator().getClass().getName().equals("org.modlattice.items.Terrain");',
  '        }',
  '        require(islands,"custom terrain");',
  '        server.getCommandManager().executeWithPrefix(player.getCommandSource(),"mlsugar:check");'
].join('\n')).replace('Entity e=mc.world.getEntityById(entity);',[
  'if(key==null){',
  '            for(var k:mc.options.allKeys)if(k.getTranslationKey().equals("key.modlattice.mlsugar.mlsugar/check"))key=k;',
  '            require(key!=null,"key mapping");',
  '            key.setPressed(true);',
  '            return;',
  '        }',
  '        key.setPressed(false);',
  '        if(!answered)return;',
  '        Entity e=mc.world.getEntityById(entity);'
].join('\n'))
