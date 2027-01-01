package org.modlattice.items;

import com.google.gson.*;
import java.util.*;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.math.Axis;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.renderer.*;
import net.minecraft.client.renderer.culling.Frustum;
import net.minecraft.client.renderer.entity.state.PlayerRenderState;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.client.model.PlayerModel;
import net.minecraft.client.renderer.entity.player.PlayerRenderer;
import net.minecraft.client.resources.PlayerSkin;
import net.minecraft.world.phys.*;
import net.minecraft.client.model.EntityModel;
import net.minecraft.client.model.geom.*;
import net.minecraft.client.model.geom.builders.*;
import net.minecraft.client.particle.*;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.entity.*;
import net.minecraft.client.renderer.entity.state.LivingEntityRenderState;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.entity.animal.Pig;

/** Client-only. Geometry is baked on resource reload, motion evaluated for each entity. */
final class Visuals {
    static class Sprite extends TextureSheetParticle {
        Sprite(Items.Dust type,SpriteSet set,ClientLevel level,double x,double y,double z,double vx,double vy,double vz){
            super(level,x,y,z);
            lifetime=type.life;
            xd=vx; yd=vy; zd=vz;
            setColor(((type.color>>16)&255)/255f,((type.color>>8)&255)/255f,(type.color&255)/255f);
            pickSprite(set);
        }
        @Override public ParticleRenderType getRenderType(){return ParticleRenderType.PARTICLE_SHEET_TRANSLUCENT;}
    }
    static ParticleProvider<net.minecraft.core.particles.SimpleParticleType> provider(SpriteSet sprites) {
        return (type,level,x,y,z,vx,vy,vz)->new Sprite((Items.Dust)type,sprites,level,x,y,z,vx,vy,vz);
    }
    static EntityRendererProvider<Pig> renderer(ResourceLocation id) {
        var spec=Items.models.get(id);
        if(!spec.has("rig"))return PigRenderer::new;
        return context->new Render(context,id,spec.getAsJsonObject("rig"));
    }
    static final class State extends LivingEntityRenderState { Motion motion; }
    static final class Render extends MobRenderer<Pig,State,Rig> {
        final Map<Pig,Motion> players=new WeakHashMap<>();
        final Motion.Program program;
        final int bones,radius;
        final ResourceLocation texture;
        Render(EntityRendererProvider.Context ctx,ResourceLocation id,JsonObject rig){
            super(ctx,new Rig(rig),0.4f);
            program=rig.has("motion")?Motion.parse(rig.getAsJsonObject("motion")):null;
            radius=rig.get("radius").getAsInt();
            bones=rig.getAsJsonArray("bones").size();
            texture=ResourceLocation.fromNamespaceAndPath(id.getNamespace(),"textures/entity/"+id.getPath()+".png");
        }
        @Override protected AABB getBoundingBoxForCulling(Pig mob){
            return super.getBoundingBoxForCulling(mob).inflate(radius);
        }
        @Override public State createRenderState(){return new State();}
        @Override public void extractRenderState(Pig mob,State state,float partial){
            super.extractRenderState(mob,state,partial);
            if(program==null)return;
            Motion m=players.computeIfAbsent(mob,key->new Motion(program,bones));
            state.motion=m;
            float swing=mob.getAttackAnim(partial);
            double speed=mob.getDeltaMovement().horizontalDistance()*20;
            m.set("ground_speed",speed);
            m.set("modified_move_speed",state.walkAnimationSpeed);
            m.set("modified_distance_moved",state.walkAnimationPos);
            m.set("distance_moved",state.walkAnimationPos/4);
            m.set("is_moving",state.walkAnimationSpeed>.01);
            m.set("attack_time",swing);
            m.values.put("variable.attack_time",(double)swing);
            m.set("is_delayed_attacking",mob.swinging||swing>0);
            m.set("is_attacking",mob.swinging||swing>0);
            m.set("has_target",mob.isAggressive()||mob.getTarget()!=null);
            m.set("is_on_ground",mob.onGround());m.set("is_in_water",mob.isInWater());
            m.set("is_sprinting",mob.isSprinting());m.set("is_sneaking",mob.isShiftKeyDown());
            m.set("health",mob.getHealth());m.set("max_health",mob.getMaxHealth());
            m.set("is_alive",mob.isAlive());m.set("is_on_fire",mob.isOnFire());m.set("is_baby",state.isBaby);
            m.set("head_x_rotation",state.xRot);m.set("head_y_rotation",state.yRot);
            m.advance(state.ageInTicks/20d);
        }
        @Override public ResourceLocation getTextureLocation(State state){return texture;}
    }
    static float[] floats(JsonArray array){
        float[] result=new float[array.size()];
        for(int i=0;i<result.length;i++)result[i]=array.get(i).getAsFloat();
        return result;
    }
    static ModelPart bake(JsonObject rig) {
        MeshDefinition mesh=new MeshDefinition();
        var bones=new ArrayList<PartDefinition>();
        bones.add(mesh.getRoot());
        for(var raw:rig.getAsJsonArray("bones")){
            var bone=raw.getAsJsonObject();
            var cubes=CubeListBuilder.create();
            for(var box:bone.getAsJsonArray("boxes")){
                float[] v=floats(box.getAsJsonArray());
                cubes.texOffs((int)v[6],(int)v[7]).mirror(v[9]!=0);
                if(v.length>10 && v[10]!=0){
                    // Integer UV extents, with the original bounds restored independently on each axis.
                    float w=(float)Math.ceil(v[3]),h=(float)Math.ceil(v[4]),d=(float)Math.ceil(v[5]);
                    float x=(v[3]-w)/2,y=(v[4]-h)/2,z=(v[5]-d)/2;
                    cubes.addBox(v[0]+x,v[1]+y,v[2]+z,w,h,d,new CubeDeformation(v[8]+x,v[8]+y,v[8]+z));
                }else cubes.addBox(v[0],v[1],v[2],v[3],v[4],v[5],new CubeDeformation(v[8]));
            }
            float[] p=floats(bone.getAsJsonArray("pose"));
            bones.add(bones.get(bone.get("parent").getAsInt()).addOrReplaceChild("b"+bones.size(),cubes,
                PartPose.offsetAndRotation(p[0],p[1],p[2],p[3],p[4],p[5])));
        }
        return LayerDefinition.create(mesh,rig.get("width").getAsInt(),rig.get("height").getAsInt()).bakeRoot();
    }
    static final class Rig extends EntityModel<State> {
        final List<ModelPart> parts=new ArrayList<>();
        Rig(JsonObject rig) {
            super(bake(rig));
            parts.add(root());
            for(var raw:rig.getAsJsonArray("bones")){
                var bone=raw.getAsJsonObject();
                parts.add(parts.get(bone.get("parent").getAsInt()).getChild("b"+parts.size()));
            }
        }
        @Override public void setupAnim(State state) {
            super.setupAnim(state);
            if(state.motion!=null)for(int i=1;i<parts.size();i++)apply(parts.get(i),state.motion.pose,(i-1)*9);
        }
    }
    static void apply(ModelPart p,double[] pose,int k){
        p.x-=pose[k];p.y-=pose[k+1];p.z+=pose[k+2];
        p.xRot-=Math.toRadians(pose[k+3]);p.yRot-=Math.toRadians(pose[k+4]);p.zRot+=Math.toRadians(pose[k+5]);
        p.xScale*=pose[k+6];p.yScale*=pose[k+7];p.zScale*=pose[k+8];
    }
    static EntityRendererProvider<Effect> effect(ResourceLocation id){
        return ctx->new Display(ctx,id,Items.models.get(id));
    }
    static final class Frame extends net.minecraft.client.renderer.entity.state.EntityRenderState {
        final State rig=new State();
        final PlayerRenderState player=new PlayerRenderState();
        Vec3 shift=Vec3.ZERO;
        PlayerModel model;
        String socket;
        Effect source;
    }
    static final class Display extends EntityRenderer<Effect,Frame> {
        final int radius;
        final Rig rig;
        final RenderType layer;
        final boolean fullLight;
        final Motion.Program program;
        final WeakHashMap<Effect,Motion> players=new WeakHashMap<>();
        final EntityRendererProvider.Context context;
        PlayerModel normal,slim;
        private PlayerModel model(boolean thin){
            if(thin){
                if(slim==null)slim=new PlayerModel(context.bakeLayer(ModelLayers.PLAYER_SLIM),true);
                return slim;
            }
            if(normal==null)normal=new PlayerModel(context.bakeLayer(ModelLayers.PLAYER),false);
            return normal;
        }
        Display(EntityRendererProvider.Context ctx,ResourceLocation id,JsonObject spec){
            super(ctx);
            var config=spec.getAsJsonObject("effect");
            var mesh=spec.getAsJsonObject("rig");
            radius=config.get("radius").getAsInt();
            rig=new Rig(mesh);
            program=mesh.has("motion")?Motion.parse(mesh.getAsJsonObject("motion")):null;
            var texture=ResourceLocation.fromNamespaceAndPath(id.getNamespace(),"textures/entity/"+id.getPath()+".png");
            String material=config.get("material").getAsString();
            fullLight=material.equals("emissive");
            layer=fullLight?RenderType.entityTranslucentEmissive(texture,false):
                material.equals("translucent")?RenderType.entityTranslucent(texture,false):RenderType.entityCutoutNoCull(texture);
            context=ctx;
        }
        @Override public Frame createRenderState(){return new Frame();}
        @Override protected AABB getBoundingBoxForCulling(Effect e){return e.getBoundingBox().inflate(radius+2);}
        @Override public boolean shouldRender(Effect e,Frustum f,double x,double y,double z){
            boolean show=super.shouldRender(e,f,x,y,z);
            if(!show&&Effect.DEBUG&&++e.culled==1)e.trace("culled");
            return show;
        }
        @Override public Vec3 getRenderOffset(Frame s){return s.shift;}
        @Override public void extractRenderState(Effect e,Frame s,float partial){
            super.extractRenderState(e,s,partial);
            s.source=e;s.model=null;s.shift=Vec3.ZERO;
            if(e.getEntityData().get(Effect.START)<0){s.isInvisible=true;return;}
            s.rig.yRot=e.getYRot();
            if(program!=null){
                Motion m=players.computeIfAbsent(e,key->new Motion(program,rig.parts.size()-1));
                m.advance((e.level().getGameTime()-e.getEntityData().get(Effect.START)+partial)/20d);
                s.rig.motion=m;
            }
            if(e.owner==null)return;
            var owner=e.level().getPlayerByUUID(e.owner);
            if(!(owner instanceof AbstractClientPlayer player)||!player.isAlive()){s.isInvisible=true;return;}
            var mc=Minecraft.getInstance();
            if(player==mc.player&&mc.options.getCameraType().isFirstPerson()&&"head".equals(e.socket)){s.isInvisible=true;return;}
            if(mc.getEntityRenderDispatcher().getRenderer(player) instanceof PlayerRenderer renderer){
                renderer.extractRenderState(player,s.player,partial);
                s.model=model(player.getSkin().model()==PlayerSkin.Model.SLIM);
                s.socket=e.socket;
                s.shift=player.getPosition(partial).subtract(e.getPosition(partial)).add(renderer.getRenderOffset(s.player));
                s.rig.yRot=s.player.bodyRot;
            }
        }
        @Override public void render(Frame s,PoseStack stack,MultiBufferSource buffers,int light){
            if(s.isInvisible)return;
            stack.pushPose();
            try{
                stack.mulPose(Axis.YP.rotationDegrees(180-s.rig.yRot));
                stack.scale(-1,-1,1);
                stack.translate(0,-1.501,0);
                if(s.model!=null){
                    s.model.setupAnim(s.player);
                    PlayerPoses.attach(s.model,s.socket,stack);
                    stack.translate(0,-1.5,0);
                }
                rig.setupAnim(s.rig);
                rig.renderToBuffer(stack,buffers.getBuffer(layer),fullLight?LightTexture.FULL_BRIGHT:light,OverlayTexture.NO_OVERLAY);
                if(Effect.DEBUG&&!s.source.drawn){s.source.drawn=true;s.source.trace("draw");}
            }finally{stack.popPose();}
        }
    }
}
