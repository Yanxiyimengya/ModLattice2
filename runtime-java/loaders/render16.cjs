// 1.16 mutable ModelPart API, before the mesh builder existed.
module.exports=function render(src){
 src['Visuals.java']=src['Visuals.java']
   .replace(/^import .*geom.builders.*\n/m,'')
   .replaceAll('EntityRendererProvider.Context','EntityRenderDispatcher')
   .replace(/EntityRendererProvider<(\w+)>/g,'java.util.function.Function<EntityRenderDispatcher,EntityRenderer<$1>>')
   .replace('mob.getDeltaMovement().horizontalDistance()','Math.hypot(mob.getDeltaMovement().x,mob.getDeltaMovement().z)')
   .replace('LightTexture.FULL_BRIGHT','15728880')
   .replace(/context\.bakeLayer\(ModelLayers\.PLAYER(?:_SLIM)?\)/g,'0f')
   .replace(/    static ModelPart bake[^]*?var cubes=CubeListBuilder.create\(\);/,[
    '    static final class Rig extends net.minecraft.client.model.EntityModel<PathfinderMob> {',
    '        Motion current;',
    '        final List<ModelPart> parts=new ArrayList<>();',
    '        final List<float[]> offsets=new ArrayList<>();',
    '        @Override public void renderToBuffer(PoseStack s,com.mojang.blaze3d.vertex.VertexConsumer buf,int light,int overlay,float r,float g,float b,float a){',
    '            parts.get(0).render(s,buf,light,overlay,r,g,b,a);',
    '        }',
    '        Rig(JsonObject rig){',
    '          int width=rig.get("width").getAsInt(),height=rig.get("height").getAsInt();',
    '          parts.add(new ModelPart(width,height,0,0));',
    '          for(var raw:rig.getAsJsonArray("bones")){',
    '            var bone=raw.getAsJsonObject();',
    '            var cubes=new ModelPart(width,height,0,0);'
   ].join('\n'))
   .replace('.mirror(v[9]!=0);',';cubes.mirror=v[9]!=0;')
   .replace('new CubeDeformation(v[8]+x,v[8]+y,v[8]+z)','v[8]+x,v[8]+y,v[8]+z')
   .replace('new CubeDeformation(v[8])','v[8]')
   .replace(/            bones.add\(bones.get[^]*?        @Override public void setupAnim/,[
     '            parts.get(bone.get("parent").getAsInt()).addChild(cubes);',
     '            parts.add(cubes);offsets.add(p);',
     '          }',
     '        }',
     '        @Override public void setupAnim'
   ].join('\n'))
   .replace(/            if\(base==null\).*?\n.*\.loadPose\(.*\);/,[
     '            for(int i=1;i<parts.size();i++){',
     '                var p=parts.get(i);var v=offsets.get(i-1);',
     '                p.x=v[0];p.y=v[1];p.z=v[2];p.xRot=v[3];p.yRot=v[4];p.zRot=v[5];',
     '            }'
   ].join('\n'))
}
