// Through 1.21.1 the renderer receives the entity itself, before render states were introduced.
// Keep geometry, bone transforms, MoLang variables and per-entity playback in Visuals.java.
module.exports=function render(src,old){
 src['Visuals.java']=src['Visuals.java']
   .replace(/^import .*entity.state.*\n/gm,'')
   .replace(/static final class State extends .*?\{ Motion motion; \}/,'static final class State { Motion motion; float yRot; }')
   .replace('MobRenderer<PathfinderMob,State,Rig>','MobRenderer<PathfinderMob,Rig>')
   .replace(/@Override protected AABB getBoundingBoxForCulling\(PathfinderMob[^]*?if\(program==null\)return;/,
    '@Override public boolean shouldRender(PathfinderMob mob,Frustum f,double x,double y,double z){\n'+
    '            return super.shouldRender(mob,f,x,y,z)||f.isVisible(mob.getBoundingBox().inflate(radius));\n'+
    '        }\n'+
    '        @Override public void render(PathfinderMob mob,float yaw,float partial,PoseStack stack,MultiBufferSource buffers,int light){\n'+
    '            model.current=null;\n'+
    '            if(program!=null)update(mob,partial);\n'+
    '            super.render(mob,yaw,partial,stack,buffers,light);\n'+
    '        }\n'+
    '        void update(PathfinderMob mob,float partial){')
   .replace('state.motion=m;', 'model.current=m;')
   .replaceAll('state.walkAnimationSpeed','mob.walkAnimation.speed(partial)')
   .replaceAll('state.walkAnimationPos','mob.walkAnimation.position(partial)')
   .replace('state.isBaby','mob.isBaby()').replace('state.xRot','mob.getViewXRot(partial)')
   .replace('state.yRot','mob.getViewYRot(partial)-mob.yBodyRot').replace('state.ageInTicks','(mob.tickCount+partial)')
   .replace('getTextureLocation(State state)','getTextureLocation(PathfinderMob mob)')
   .replace('EntityModel<State> {','net.minecraft.client.model.HierarchicalModel<PathfinderMob> {\n        Motion current;\n        public ModelPart root(){return parts.get(0);}')
   .replace(/super\(bake\(rig\)\);\s*parts.add\(root\(\)\);/,'parts.add(bake(rig));')
   .replace(/void setupAnim\(State state\) \{\s*super.setupAnim\(state\);/,'void setupAnim(PathfinderMob mob,float swing,float speed,float age,float yaw,float pitch){update(current);}\n        void update(Motion current){\n            parts.forEach(ModelPart::resetPose);')
   .replaceAll('state.motion','current')
   .replace(/class Frame extends .* \{/,'class Frame { boolean isInvisible;')
   .replace('final PlayerRenderState player=new PlayerRenderState();','AbstractClientPlayer player;')
   .replace('EntityRenderer<Effect,Frame> {','EntityRenderer<Effect> {\n        ResourceLocation texture;\n        public ResourceLocation getTextureLocation(Effect e){return texture;}')
   .replace('var texture=','texture=')
   .replace(/        @Override public Frame createRenderState.*\n.*getBoundingBoxForCulling.*\n/,'')
   .replace('boolean show=super.shouldRender(e,f,x,y,z);','boolean show=super.shouldRender(e,f,x,y,z)||f.isVisible(e.getBoundingBox().inflate(radius+2));')
   .replace(/@Override public Vec3 getRenderOffset[^]*?super\.extractRenderState\(e,s,partial\);/,'void extract(Effect e,Frame s,float partial){')
   .replace('renderer.extractRenderState(player,s.player,partial);','s.player=player;')
   .replace('renderer.getRenderOffset(s.player)','renderer.getRenderOffset(player,partial)').replace('s.player.bodyRot','player.yBodyRot')
   .replace('void render(Frame s,','void render(Effect e,float yaw,float partial,')
   .replace('if(s.isInvisible)return;','Frame s=new Frame();extract(e,s,partial);\n            if(s.isInvisible)return;')
   .replace('stack.mulPose(Axis','stack.translate(s.shift.x,s.shift.y,s.shift.z);\n                stack.mulPose(Axis')
   .replace('s.model.setupAnim(s.player);','s.model.crouching=s.player.isCrouching();\n                    s.model.attackTime=s.player.getAttackAnim(partial);\n                    s.model.setupAnim(s.player,s.player.walkAnimation.position(partial),s.player.walkAnimation.speed(partial),s.player.tickCount+partial,s.player.getViewYRot(partial)-s.player.yBodyRot,s.player.getViewXRot(partial));')
   .replace('rig.setupAnim(s.rig);','rig.update(s.rig.motion);')
 if(old)src['Visuals.java']=src['Visuals.java']
   .replace('import net.minecraft.client.resources.PlayerSkin;','')
   .replace('player.getSkin().model()==PlayerSkin.Model.SLIM','player.getModelName().equals("slim")')
   .replace('OverlayTexture.NO_OVERLAY);','OverlayTexture.NO_OVERLAY,1f,1f,1f,1f);')
 src['PlayerPoses.java']=src['PlayerPoses.java']
   .replace(/^import .*entity.state.*\n/gm,'')
   .replace('PlayerRenderState state','net.minecraft.world.entity.LivingEntity state,float age')
   .replace('level.getEntity(state.id)','state').replace('state.ageInTicks','age')
 src['PlayerPoseMixin.java']=src['PlayerPoseMixin.java']
   .replace('import net.minecraft.client.renderer.entity.state.PlayerRenderState;','import net.minecraft.world.entity.LivingEntity;')
   .replace(/    \/\/ Mojang[^]*?    private void modlattice\$pose\(PlayerRenderState state,/, '    @Inject(method="POSE_METHOD",at=@At("RETURN"),require=1,remap=false)\n    private void modlattice$pose(LivingEntity state,float a,float b,float age,float yaw,float pitch,')
   .replace('this,state);','this,state,age);')
}
