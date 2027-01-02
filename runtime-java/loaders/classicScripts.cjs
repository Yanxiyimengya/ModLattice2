const fs=require('node:fs')
const {select}=require('../portable/build.cjs')
const read=f=>fs.readFileSync(__dirname+'/'+f+'.java','utf8').replaceAll('\r','')
const baseline=f=>read('../1.21.4/'+f)
function client(n){
 const fields=n===12?[
   'private static int input(String id){',
   '    if(id.startsWith("key.mouse.")){',
   '        String name=id.substring(10);',
   '        int index=name.equals("left")?0:name.equals("right")?1:name.equals("middle")?2:Integer.parseInt(name)-1;',
   '        if(index<0||index>=16)throw new IllegalArgumentException(id);',
   '        return index-100;',
   '    }',
   '    String name=id.replace("key.keyboard.","").toUpperCase(Locale.ROOT).replace(".","_");',
   '    switch(name){',
   '        case "LEFT_SHIFT":name="LSHIFT";break;case "RIGHT_SHIFT":name="RSHIFT";break;',
   '        case "LEFT_CONTROL":name="LCONTROL";break;case "RIGHT_CONTROL":name="RCONTROL";break;',
   '        case "LEFT_ALT":name="LMENU";break;case "RIGHT_ALT":name="RMENU";break;',
   '        case "ENTER":name="RETURN";break;case "BACKSPACE":name="BACK";break;',
   '        case "PAGE_UP":name="PRIOR";break;case "PAGE_DOWN":name="NEXT";break;',
   '        case "EQUAL":name="EQUALS";break;case "GRAVE_ACCENT":name="GRAVE";break;',
   '        case "LEFT_BRACKET":name="LBRACKET";break;case "RIGHT_BRACKET":name="RBRACKET";break;',
   '    }',
   '    return org.lwjgl.input.Keyboard.getKeyIndex(name);',
   '}',
   'static void enqueue(ScriptNetwork.Wire wire){Minecraft.getMinecraft().addScheduledTask(()->receive(wire));}'
 ]:[]
 return baseline('ClientScripts')
   .replace(/^import (?:com\.mojang|net\.minecraft).*\n/gm,'')
   .replace('final class ClientScripts {',[
      'import net.minecraft.client.Minecraft;',
      'import net.minecraft.client.settings.KeyBinding;',
      'import net.minecraft.client.network.NetHandlerPlayClient;',
      'public final class ClientScripts {',
      '    static void install(){',
      '        register(net.minecraftforge.fml.client.registry.ClientRegistry::registerKeyBinding,ScriptNetwork::toServer);',
      '        net.minecraftforge.common.MinecraftForge.EVENT_BUS.register(new Tick());',
      '    }',
      '    public static final class Tick {',
      '        @'+(n===12?'net.minecraftforge.fml.common.eventhandler':'net.minecraftforge.eventbus.api')+'.SubscribeEvent',
      '        public void poll(net.minecraftforge.fml.common.gameevent.TickEvent.ClientTickEvent event){',
      '            if(event.phase==net.minecraftforge.fml.common.gameevent.TickEvent.Phase.END)tick();',
      '        }',
      '    }',...fields
   ].join('\n'))
   .replaceAll('KeyMapping','KeyBinding').replaceAll('ClientPacketListener','NetHandlerPlayClient')
   .replaceAll('Items.sources','Collections.singletonMap(ForgeContent.MOD,ForgeContent.root)')
   .replace('InputConstants.getKey(',n===12?'input(':'net.minecraft.client.util.InputMappings.getInputByName(')
   .replace('input.getType(),input.getValue()',n===12?'input':'input.getType(),input.getKeyCode()')
   .replaceAll('Minecraft.getInstance()',n===12?'Minecraft.getMinecraft()':'Minecraft.getInstance()')
   .replace('mc.screen==null&&mc.getOverlay()==null&&!mc.isPaused()','mc.currentScreen==null&&!mc.isGamePaused()')
   .replace('key.consumeClick()','key.isPressed()').replaceAll('key.isDown()','key.isKeyDown()')
   .replace('mc.level==null','mc.world==null').replace('mc.isSameThread()','mc.isCallingFromMinecraftThread()')
   .replace('key.getTranslatedKeyMessage().getString()',n===12?'net.minecraft.client.settings.GameSettings.getKeyDisplayString(key.getKeyCode())':'key.getKey().getTranslationKey()')
   .replace('.gui.setOverlayMessage(Component.literal(ScriptForms.string(a[0],256)),false);',
     '.ingameGUI.setOverlayMessage(str(a[0]).substring(0,Math.min(str(a[0]).length(),256)),false);')
}
module.exports=function add(src,n){
 for(const name of ['ScriptVM','ScriptAsync','ScriptValues','ScriptProtocol'])src[name+'.java']=baseline(name)
    .replace('import com.google.gson.Strictness;','').replace('r.setStrictness(Strictness.STRICT)','r.setLenient(false)')
 src['ClientScripts.java']=client(n)
 src['ScriptVM.java']=src['ScriptVM.java'].replace('array.removeLast()','array.remove(array.size()-1)')
 src['ScriptAsync.java']=src['ScriptAsync.java'].replace('jobs.putLast(id,job)','jobs.remove(id);jobs.put(id,job)')
 const terrain=baseline('Terrain')
 const fields=terrain.slice(terrain.indexOf('private record Ore'),terrain.indexOf('private static BlockState block'))
 const sampler=terrain.slice(terrain.indexOf('this.min=min;'),terrain.indexOf('@Override public CompletableFuture'))
   .replace(/(\w+\.getAsJsonArray\("\w+"\))\.asList\(\)\.stream\(\)/g,'java.util.stream.StreamSupport.stream($1.spliterator(),false)')
 src['Terrain.java']=select(read('ClassicTerrain'),n)
   .replace('// SHARED_FIELDS',fields.replaceAll('BlockState','IBlockState'))
   .replace('// SHARED_SAMPLER',sampler.replaceAll('BlockState','IBlockState'))
 src['ScriptNetwork.java']=select(read('ClassicNetwork'),n)
 const world=select(read('ClassicWorld'),n)
 src['ClassicWorld.java']=n===12?world.replaceAll('DayTime(', 'WorldTime('):world
 src['ClassicBox.java']=select(read('ClassicBox'),n)
 src['BlockStorage.java']=baseline('BlockStorage')
 src['Machine.java']=baseline('Machine')
 const timers=baseline('Scripts').split('    double schedule(Object[] args,boolean repeat){')[1].split('    static boolean use(')[0]
 src['ClassicScripts.java']=select(read('ClassicScripts'),n)
   .replace('// SHARED_TIMERS','double schedule(Object[] args,boolean repeat){'+timers.replace('timers.putLast(','timers.put(')
       .replace('integer(args[1],0,Integer.MAX_VALUE)','(int)num(args[1])'))
 if(n===13)src['ClassicScripts.java']=src['ClassicScripts.java'].replaceAll('p.getName()','p.getName().getString()')
 const lifecycle=n===12?[
   '    @Mod.EventHandler public void start(FMLServerStartingEvent e){ClassicScripts.start(e);}',
   '    @Mod.EventHandler public void stop(FMLServerStoppedEvent e){ClassicScripts.stop();}'
 ]:[]
 const register=[
   'ScriptNetwork.start();',
   '        net.minecraftforge.common.MinecraftForge.EVENT_BUS.register(new ClassicScripts());',
   ...n===13?[
     '        MinecraftForge.EVENT_BUS.addListener(ClassicScripts::start);',
     '        MinecraftForge.EVENT_BUS.addListener((net.minecraftforge.fml.event.server.FMLServerStoppedEvent e)->ClassicScripts.stop());'
   ]:[]
 ]
 src['ForgeContent.java']=src['ForgeContent.java']
    .replace('for(JsonElement raw:s.getAsJsonArray("layers")){','if(s.has("terrain"))return new Terrain(world,settings,s);\n            for(JsonElement raw:s.getAsJsonArray("layers")){')
    .replace('    static String key(',lifecycle.join('\n')+'\n    static String key(')
    .replace('        each("entities",(id,s)->{','        '+register.join('\n')+'\n        each("entities",(id,s)->{')
    .replace('Display.register();','{Display.register();ClientScripts.install();}')
 for(const file in src)src[file]=src[file].replaceAll('org.modlattice.items','org.modlattice.portable')
 return src
}
