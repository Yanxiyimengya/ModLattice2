package org.modlattice.items;

import java.util.*;
import net.minecraft.client.Minecraft;
import net.minecraft.client.model.PlayerModel;
import net.minecraft.client.renderer.entity.state.PlayerRenderState;
import net.minecraft.client.player.AbstractClientPlayer;
import com.mojang.blaze3d.vertex.PoseStack;

public final class PlayerPoses {
    private record Pose(long start,Motion motion){}
    private static final Map<AbstractClientPlayer,Pose> active=new WeakHashMap<>();
    private static final Map<String,Motion.Program> clips=new HashMap<>();
    static void play(String body){
        var level=Minecraft.getInstance().level;
        String[] p=body.split(" ",3);
        if(level==null||p.length!=3)return;
        try{
            if(!(level.getPlayerByUUID(UUID.fromString(p[0])) instanceof AbstractClientPlayer player))return;
            var program=clips.computeIfAbsent(p[1],key->{
                for(var source:Items.sources.values())if(source.has("poses")){
                    var poses=source.getAsJsonObject("poses");
                    if(poses.has(key))return Motion.parse(poses.getAsJsonObject(key));
                }
                return null;
            });
            if(program==null)return;
            var motion=new Motion(program,6);
            if(Effect.DEBUG)System.out.println("[MLFX] pose "+p[0]+" "+p[1]+" 0");
            active.put(player,new Pose(Long.parseLong(p[2]),motion));
        }catch(IllegalArgumentException ignored){}
    }
    public static void apply(PlayerModel model,PlayerRenderState state){
        if(active.isEmpty())return;
        var level=Minecraft.getInstance().level;
        if(level==null||!(level.getEntity(state.id) instanceof AbstractClientPlayer player))return;
        Pose action=active.get(player);
        if(action==null)return;
        double t=(level.getGameTime()-action.start+state.ageInTicks%1)/20d;
        Motion motion=action.motion;
        var clip=motion.program.clips()[0];
        if(t>clip.length()||!player.isAlive()){active.remove(player);return;}
        motion.advance(t);
        var v=motion.pose;
        Visuals.apply(model.head,v,0);Visuals.apply(model.body,v,9);
        Visuals.apply(model.rightArm,v,18);Visuals.apply(model.leftArm,v,27);
        Visuals.apply(model.rightLeg,v,36);Visuals.apply(model.leftLeg,v,45);
    }
    static void attach(PlayerModel model,String socket,PoseStack stack){
        var part=switch(socket){
            case "rightHand"->model.rightArm;
            case "leftHand"->model.leftArm;
            case "rightFoot"->model.rightLeg;
            case "leftFoot"->model.leftLeg;
            case "head"->model.head;
            default->model.body;
        };
        part.translateAndRotate(stack);
        switch(socket){
            case "head"->stack.translate(0,-.25,0);
            case "back"->stack.translate(0,.35,.2);
            case "body"->stack.translate(0,.35,0);
            case "rightHand","leftHand"->stack.translate(0,.625,0);
            default->stack.translate(0,.75,0);
        }
    }
}
