package org.modlattice.portable;

import com.google.gson.*;
import java.util.*;
import net.fabricmc.api.ClientModInitializer;
import net.minecraft.client.model.*;
import net.minecraft.client.render.entity.*;
import net.minecraft.client.render.entity.model.*;
import net.minecraft.client.render.*; // @15..
import net.minecraft.client.util.math.MatrixStack; // @15..
import net.minecraft.entity.passive.PigEntity;
import net.minecraft.util.Identifier;
import net.fabricmc.fabric.api.client.render.EntityRendererRegistry; // @..14
import net.fabricmc.fabric.api.client.rendereregistry.v1.EntityRendererRegistry; // @15..16
import net.fabricmc.fabric.api.client.rendering.v1.EntityRendererRegistry; // @17..

/** Per-renderer geometry, per-entity clocks. Never resolve client symbols on a server. */
public final class Display implements ClientModInitializer {
    @Override public void onInitializeClient(){
        Content.each("blocks",(id,s)->{ // @15..
            String layer=s.get("layer").getAsString(); // @15..
            if(!layer.equals("solid"))net.fabricmc.fabric.api.blockrenderlayer.v1.BlockRenderLayerMap.INSTANCE.putBlock( // @15..
                Content.blocks.get(id),layer.equals("cutout")?RenderLayer.getCutout():RenderLayer.getTranslucent()); // @15..
        }); // @15..
        if(!Content.mobs.isEmpty())EntityRendererRegistry.INSTANCE.register(Content.Actor.class,(ctx,unused)->new Render(ctx)); // @..14
        Content.mobs.forEach((id,type)->{ // @15..
            JsonObject spec=Content.models.get(type); // @15..
            EntityRendererRegistry.INSTANCE.register(type,(ctx,unused)-> // @15..16
            EntityRendererRegistry.register(type,ctx-> // @17..
                spec.has("rig")?new Render(ctx,id,spec.getAsJsonObject("rig")):new PigEntityRenderer(ctx)); // @15..
        }); // @15..
    }
    static class Render extends MobEntityRenderer<PigEntity,EntityModel<PigEntity>> {
        final Map<Object,Identifier> textures=new HashMap<>();
        Render(EntityRenderDispatcher ctx){ // @..14
            super(ctx,new Rig(),.5f); // @..14
            Content.mobs.forEach((id,type)->textures.put(type,Content.models.get(type).has("rig")?texture(id):new Identifier("textures/entity/pig/pig.png"))); // @..14
        } // @..14
        Render(EntityRenderDispatcher ctx,Identifier id,JsonObject rig){ // @15..16
        Render(EntityRendererFactory.Context ctx,Identifier id,JsonObject rig){ // @17..
            super(ctx,new Rig(rig),.5f); // @15..
            textures.put(Content.mobs.get(id),texture(id)); // @15..
        } // @15..
        static Identifier texture(Identifier id){return new Identifier(id.getNamespace(),"textures/entity/"+id.getPath()+".png");}
        @Override public Identifier getTexture(PigEntity mob){return textures.get(mob.getType());}
    }
    static float[] floats(JsonArray data){
        float[] result=new float[data.size()];
        for(int i=0;i<result.length;i++)result[i]=data.get(i).getAsFloat();
        return result;
    }
    static class Rig extends EntityModel<PigEntity> {
        final List<ModelPart> parts=new ArrayList<>(),roots=new ArrayList<>();
        final List<float[]> defaults=new ArrayList<>();
        final Map<PigEntity,Motion> clocks=new WeakHashMap<>();
        Motion.Program program;
        final Map<Object,EntityModel<PigEntity>> variants=new HashMap<>(); // @..14
        Rig(){ // @..14
            Content.models.forEach((key,s)->variants.put(key,s.has("rig")?new Rig(s.getAsJsonObject("rig")):new PigEntityModel<>())); // @..14
        } // @..14
        Rig(JsonObject rig){
            if(rig.has("motion"))program=Motion.parse(rig.getAsJsonObject("motion"));
            int w=rig.get("width").getAsInt(),h=rig.get("height").getAsInt();
            List<Integer> parents=new ArrayList<>();
            for(JsonElement raw:rig.getAsJsonArray("bones")){
                JsonObject bone=raw.getAsJsonObject();
                defaults.add(floats(bone.getAsJsonArray("pose")));
                int parent=bone.get("parent").getAsInt()-1;
                parents.add(parent);
                ModelPart part=new ModelPart(this,0,0).setTextureSize(w,h); // @..16
                ModelPartBuilder builder=ModelPartBuilder.create(); // @17..
                for(JsonElement box:bone.getAsJsonArray("boxes")){
                    float[] a=floats(box.getAsJsonArray());
                    part.setTextureOffset((int)a[6],(int)a[7]);part.mirror=a[9]!=0; // @..16
                    part.addCuboid(a[0],a[1],a[2],(int)Math.ceil(a[3]),(int)Math.ceil(a[4]),(int)Math.ceil(a[5]),a[8]); // @..14
                    part.addCuboid(a[0],a[1],a[2],a[3],a[4],a[5],a[8]); // @15..16
                    builder.uv((int)a[6],(int)a[7]).mirrored(a[9]!=0).cuboid(a[0],a[1],a[2],a[3],a[4],a[5],new Dilation(a[8])); // @17..
                }
                ModelData data=new ModelData(); // @17..
                data.getRoot().addChild("bone",builder,ModelTransform.NONE); // @17..
                ModelPart part=TexturedModelData.of(data,w,h).createModel().getChild("bone"); // @17..
                parts.add(part);
                if(parent<0)roots.add(part);
                else parts.get(parent).addChild(part); // @..16
            }
            this.parents=parents;
        }
        List<Integer> parents;
        void pose(PigEntity mob,float limb,float speed,float age,float yaw,float pitch){
            Motion motion=program==null?null:clocks.computeIfAbsent(mob,key->new Motion(program,parts.size()));
            if(motion!=null){
                motion.set("modified_move_speed",speed);motion.set("is_moving",speed>.01);
                motion.set("modified_distance_moved",limb);motion.set("distance_moved",limb/4);
                motion.set("ground_speed",speed*5);motion.set("health",mob.getHealth());
                motion.set("max_health",mob.getMaxHealth());motion.set("is_alive",mob.isAlive());
                motion.set("is_on_fire",mob.isOnFire());motion.set("is_baby",mob.isBaby());
                motion.set("is_sneaking",mob.isSneaking());motion.set("is_sprinting",mob.isSprinting());
                motion.set("is_in_water",mob.isTouchingWater());motion.set("has_target",mob.getTarget()!=null);
                motion.set("head_x_rotation",pitch);motion.set("head_y_rotation",yaw);
                motion.advance(age/20d);
            }
            for(int i=0;i<parts.size();i++){
                ModelPart p=parts.get(i);float[] a=defaults.get(i);
                p.setPivot(a[0],a[1],a[2]);
                p.pitch=a[3];p.yaw=a[4];p.roll=a[5];
                if(motion==null)continue;
                double[] v=motion.pose;int k=i*9;
                p.pivotX-=v[k];p.pivotY-=v[k+1];p.pivotZ+=v[k+2];
                p.pitch-=Math.toRadians(v[k+3]);p.yaw-=Math.toRadians(v[k+4]);p.roll+=Math.toRadians(v[k+5]);
            }
            current=motion;
        }
        Motion current;
        @Override public void render(PigEntity mob,float limb,float speed,float age,float yaw,float pitch,float scale){ // @..14
            if(!variants.isEmpty()){variants.get(mob.getType()).render(mob,limb,speed,age,yaw,pitch,scale);return;} // @..14
            pose(mob,limb,speed,age,yaw,pitch); // @..14
            for(ModelPart part:roots)part.render(scale); // @..14
        } // @..14
        @Override public void setAngles(PigEntity mob,float limb,float speed,float age,float yaw,float pitch){ // @15..
            pose(mob,limb,speed,age,yaw,pitch); // @15..
        } // @15..
        @Override public void render(MatrixStack matrices,VertexConsumer out,int light,int overlay,float r,float g,float b,float a){ // @15..
            for(ModelPart part:roots)part.render(matrices,out,light,overlay,r,g,b,a); // @15..16
            for(int i=0;i<parts.size();i++){ // @17..
                matrices.push(); // @17..
                transform(matrices,parents.get(i)); // @17..
                parts.get(i).render(matrices,out,light,overlay,r,g,b,a); // @17..
                matrices.pop(); // @17..
            } // @17..
        } // @15..
        void transform(MatrixStack matrices,int i){ // @17..
            if(i<0)return; // @17..
            transform(matrices,parents.get(i)); // @17..
            parts.get(i).rotate(matrices); // @17..
        } // @17..
    }
}
