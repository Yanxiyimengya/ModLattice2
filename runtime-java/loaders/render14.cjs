// Class-based renderer registration. Each instance delegates by entity type so
// that two project mobs never inherit the first mob's texture or motion program.
module.exports=function render(src){
 src['FormScreen.java']=src['FormScreen.java'].replace(/import .*PoseStack;\n/,'')
    .replaceAll('PoseStack g','Object g').replace('new PoseStack()','null')
 src['PlayerPoses.java']=src['PlayerPoses.java'].replace(/import .*PoseStack;\n/,'')
    .replace(',PoseStack stack','').replace('part.translateAndRotate(stack)','part.translateTo(.0625f)')
    .replaceAll('stack.translate(','org.lwjgl.opengl.GL11.glTranslated(')
 src['Visuals.java']=src['Visuals.java']
    .replace(/^import .*(?:PoseStack|OverlayTexture);\n/gm,'')
    .replace('import net.minecraft.client.multiplayer.ClientLevel;', 'import org.lwjgl.opengl.GL11;')
    .replaceAll('(net.minecraft.client.multiplayer.ClientLevel)level','level')
    .replaceAll('ClientLevel','net.minecraft.world.level.Level')
    .replaceAll('Frustum f','net.minecraft.client.renderer.culling.Culler f')
    .replace('final class Visuals {',[
     'final class Visuals {',
     '    static final class Dispatch<T extends net.minecraft.world.entity.Entity> extends EntityRenderer<T>{',
     '        final Map<Object,EntityRenderer<T>> variants=new HashMap<>();',
     '        @SuppressWarnings({"unchecked","rawtypes"}) Dispatch(EntityRenderDispatcher ctx,boolean effects){',
     '            super(ctx);',
     '            if(effects)Items.effects.forEach((id,t)->variants.put(t,(EntityRenderer)effect(id).apply(ctx)));',
     '            else Items.mobs.forEach((id,t)->variants.put(t,(EntityRenderer)renderer(id).apply(ctx)));',
     '        }',
     '        @Override public ResourceLocation getTextureLocation(T e){var id=net.minecraft.core.Registry.ENTITY_TYPE.getKey(e.getType());return new ResourceLocation(id.getNamespace(),"textures/entity/"+id.getPath()+".png");}',
     '        @Override public boolean shouldRender(T e,net.minecraft.client.renderer.culling.Culler c,double x,double y,double z){return variants.get(e.getType()).shouldRender(e,c,x,y,z);}',
     '        @Override public void render(T e,double x,double y,double z,float yaw,float partial){variants.get(e.getType()).render(e,x,y,z,yaw,partial);}',
     '    }'
    ].join('\n'))
    .replaceAll('float yaw,float partial,PoseStack stack,MultiBufferSource buffers,int light','double x,double y,double z,float yaw,float partial')
    .replace('super.render(mob,yaw,partial,stack,buffers,light)','super.render(mob,x,y,z,yaw,partial)')
    .replace(/        @Override public void renderToBuffer[^]*?        Rig\(JsonObject rig\)/,[
     '        @Override public void render(PathfinderMob e,float swing,float speed,float age,float yaw,float pitch,float scale){',
     '            update(current);parts.get(0).render(scale);',
     '        }',
     '        Rig(JsonObject rig)'
    ].join('\n'))
    .replaceAll('new ModelPart(width,height,0,0)','new ModelPart(this).setTexSize(width,height)')
    .replace(/if\(v.length>10[^]*?else cubes.addBox\(.*;/,'cubes.addBox(v[0],v[1],v[2],(int)Math.ceil(v[3]),(int)Math.ceil(v[4]),(int)Math.ceil(v[5]),v[8]);')
    .replace(/        @Override public void setupAnim.*\n/,'')
    .replace('final RenderType layer;','')
    .replace(/            layer=fullLight[^]*?            context=ctx;/,'            context=ctx;')
    .replace('.add(renderer.getRenderOffset(player,partial))','')
    .replace('stack.pushPose();','GL11.glPushMatrix();GL11.glPushAttrib(GL11.GL_ENABLE_BIT|GL11.GL_COLOR_BUFFER_BIT|GL11.GL_CURRENT_BIT);')
    .replace('stack.translate(s.shift.x,s.shift.y,s.shift.z);',[
     'bindTexture(texture);GL11.glTranslated(x+s.shift.x,y+s.shift.y,z+s.shift.z);',
     '                GL11.glEnable(GL11.GL_BLEND);GL11.glBlendFunc(GL11.GL_SRC_ALPHA,GL11.GL_ONE_MINUS_SRC_ALPHA);',
     '                if(fullLight)GL11.glDisable(GL11.GL_LIGHTING);'
    ].join('\n'))
    .replace('stack.mulPose(Vector3f.YP.rotationDegrees(180-s.rig.yRot));','GL11.glRotatef(180-s.rig.yRot,0,1,0);')
    .replaceAll('stack.scale(','GL11.glScaled(').replaceAll('stack.translate(','GL11.glTranslated(')
    .replace('s.model.crouching=s.player.isCrouching();','s.model.sneaking=s.player.isSneaking();')
    .replace('s.player.getViewXRot(partial));','s.player.getViewXRot(partial),.0625f);')
    .replace('s.model,s.socket,stack','s.model,s.socket')
    .replace(/rig.renderToBuffer\(.*;/,'rig.parts.get(0).render(.0625f);')
    .replace('stack.popPose();','GL11.glPopAttrib();GL11.glPopMatrix();')
}
