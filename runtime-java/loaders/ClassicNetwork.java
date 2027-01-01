package org.modlattice.portable;

import io.netty.buffer.ByteBuf;
import java.nio.charset.StandardCharsets;
import net.minecraft.entity.player.EntityPlayerMP;
import net.minecraftforge.fml.common.network.simpleimpl.*; // @..12
import net.minecraftforge.fml.common.network.NetworkRegistry; // @..12
import net.minecraftforge.fml.relauncher.Side; // @..12
import net.minecraftforge.fml.network.*; // @13..
import net.minecraftforge.fml.network.simple.SimpleChannel; // @13..

// Only the transport differs. The same ScriptProtocol validates on each endpoint.
// In 1.12 FML channel names are capped at 20 characters.
public final class ScriptNetwork {
    private static SimpleNetworkWrapper channel; // @..12
    private static SimpleChannel channel; // @13..
    public static final class Wire implements IMessage { // @..12
    public static final class Wire { // @13..
        private ScriptProtocol.Packet packet;
        public Wire(){}
        Wire(ScriptProtocol.Packet value){packet=value;}
        ScriptProtocol.Packet packet(){return packet;}
        private static String read(ByteBuf in,int limit){
            int n=in.readUnsignedShort();
            if(n>limit||n>in.readableBytes())throw new IllegalArgumentException("Invalid field length");
            return in.readCharSequence(n,StandardCharsets.UTF_8).toString();
        }
        private static void write(ByteBuf out,String text,int limit){
            byte[] data=text.getBytes(StandardCharsets.UTF_8);
            if(data.length>limit)throw new IllegalArgumentException("Field too long");
            out.writeShort(data.length);out.writeBytes(data);
        }
        public void fromBytes(ByteBuf in){
            packet=new ScriptProtocol.Packet(read(in,64),read(in,96),in.readInt(),read(in,4096));
            if(in.isReadable())throw new IllegalArgumentException("Unexpected trailing data");
        }
        public void toBytes(ByteBuf out){
            write(out,packet.owner(),64);write(out,packet.id(),96);out.writeInt(packet.version());write(out,packet.body(),4096);
        }
    }
    static void start(){
        channel=NetworkRegistry.INSTANCE.newSimpleChannel("ml_channel_anchor"); // @..12
        channel.registerMessage(Incoming.class,Wire.class,0,Side.SERVER); // @..12
        channel.registerMessage(Incoming.class,Wire.class,0,Side.CLIENT); // @..12
        channel=NetworkRegistry.newSimpleChannel(new net.minecraft.util.ResourceLocation(ForgeContent.MOD,"messages"),()->"1","1"::equals,"1"::equals); // @13..
        channel.registerMessage(0,Wire.class,Wire::toBytes,in->{Wire w=new Wire();w.fromBytes(in);return w;},(wire,get)->{ // @13..
            NetworkEvent.Context ctx=get.get(); // @13..
            if(ctx.getDirection()==NetworkDirection.PLAY_TO_SERVER){ // @13..
                EntityPlayerMP sender=ctx.getSender(); // @13..
                if(sender!=null)ctx.enqueueWork(()->ClassicScripts.receive(sender,wire.packet())); // @13..
            }else if(ctx.getDirection()==NetworkDirection.PLAY_TO_CLIENT)ctx.enqueueWork(()->ClientScripts.receive(wire)); // @13..
            ctx.setPacketHandled(true); // @13..
        }); // @13..
    }
    public static final class Incoming implements IMessageHandler<Wire,IMessage>{ // @..12
        public IMessage onMessage(Wire message,MessageContext ctx){ // @..12
            if(ctx.side==Side.SERVER){ // @..12
                EntityPlayerMP sender=ctx.getServerHandler().player; // @..12
                sender.getServerWorld().addScheduledTask(()->ClassicScripts.receive(sender,message.packet())); // @..12
            }else ClientScripts.enqueue(message); // @..12
            return null; // @..12
        } // @..12
    } // @..12
    static void toServer(Wire data){channel.sendToServer(data);}
    static void send(EntityPlayerMP p,ScriptProtocol.Packet data){
        channel.sendTo(new Wire(data),p); // @..12
        channel.send(PacketDistributor.PLAYER.with(()->p),new Wire(data)); // @13..
    }
}
