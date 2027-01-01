// Backport the common wire records to pre-payload FriendlyByteBuf transports.
// Decode on the network thread, release the buffer, dispatch on the correct game thread.
module.exports=function net20(src,loader){
 for(const file of ['ScriptNetwork.java','ScriptForms.java'])src[file]=src[file]
   .replace(/^import net\.minecraft\.network\.(?:codec|protocol).*;\n/gm,'')
   .replace(' implements CustomPacketPayload','')
   .replace(/static final Type<Wire> TYPE=new Type<>\((.+)\);/,'static final ResourceLocation TYPE=$1;')
   .replace('StreamCodec<FriendlyByteBuf,Wire> CODEC=StreamCodec.of','Channel CODEC=new Channel')
   .replace('@Override public Type<Wire> type(){return TYPE;}',[
     'record Channel(BiConsumer<FriendlyByteBuf,Wire> write,java.util.function.Function<FriendlyByteBuf,Wire> read){',
     '    void encode(FriendlyByteBuf b,Wire w){write.accept(b,w);}',
     '    Wire decode(FriendlyByteBuf b){return read.apply(b);}',
     '}',
     'FriendlyByteBuf buffer(){var b=new FriendlyByteBuf(io.netty.buffer.Unpooled.buffer());CODEC.encode(b,this);return b;}'
    ].join('\n        '))
 if(loader==='forge'){
   src['ForgeItems.java']=src['ForgeItems.java']
    .replace('ForgeItems(FMLJavaModLoadingContext context) {','ForgeItems() {\n        var context=FMLJavaModLoadingContext.get();')
    .replace(/net\.minecraftforge\.network\.ChannelBuilder\.named\("([^"]+)"\).simpleChannel\(\)/g,
      'net.minecraftforge.network.NetworkRegistry.newSimpleChannel(new net.minecraft.resources.ResourceLocation("$1"),()->"1","1"::equals,"1"::equals)')
    .replaceAll('Wire.class)','Wire.class,0)').replaceAll('wire,ctx)->{','wire,supplier)->{\n                var ctx=supplier.get();')
    .replaceAll('PLAYER.with(p)','PLAYER.with(()->p)')
    .replace(/\.send\((data|wire),(net\.minecraftforge\.network\.PacketDistributor\.(?:SERVER\.noArg\(\)|PLAYER\.with\(\(\)->p\)))\)/g,'.send($2,$1)')
    .replaceAll('TickEvent.Post event){','TickEvent event){if(event.phase!=net.minecraftforge.event.TickEvent.Phase.END)return;')
 }else{
   src['FabricItems.java']=src['FabricItems.java']
    .replace(/^ .*PayloadTypeRegistry.*\n/gm,'')
    .replace(/\(wire,ctx\)->(Script\w+).receive\(ctx.player\(\),wire\)/g,
      '(server,player,listener,buf,reply)->{var wire=$1.Wire.CODEC.decode(buf);server.execute(()->$1.receive(player,wire));}')
    .replace(/(Script\w+).send=\(p,wire\)->(.+).send\(p,wire\);/g,'$1.send=(p,wire)->$2.send(p,$1.Wire.TYPE,wire.buffer());')
    .replace('ClientPlayNetworking.send(wire)','ClientPlayNetworking.send(ScriptNetwork.Wire.TYPE,wire.buffer())')
    .replace('(wire,ctx)->ClientScripts.receive(wire)','(client,listener,buf,reply)->{var wire=ScriptNetwork.Wire.CODEC.decode(buf);client.execute(()->ClientScripts.receive(wire));}')
    .replace('(wire,ctx)->FormScreen.open(wire,data->net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking.send(data))',
      '(client,listener,buf,reply)->{var wire=ScriptForms.Wire.CODEC.decode(buf);client.execute(()->FormScreen.open(wire,data->net.fabricmc.fabric.api.client.networking.v1.ClientPlayNetworking.send(ScriptForms.Wire.TYPE,data.buffer())));}')
    .replace(/\(offers,rebalanced\)->\{[^]*?\}\)\);/,'offers->offers.add(offer)));')
    .replace(/^ .*ServerLivingEntityEvents.AFTER_DAMAGE.*\n/m,'')
   src['DamageMixin.java']=require('node:fs').readFileSync(__dirname+'/DamageMixin.java','utf8')
 }
}
