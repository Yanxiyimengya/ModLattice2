const fs=require('node:fs')
const {select,motion}=require('../portable/build.cjs')
const read=f=>fs.readFileSync(__dirname+'/'+f+'.java','utf8').replaceAll('\r','')
function display(n){
 const rig=select(read('../portable/Display'),14)
  .split('    static float[] floats')[1]
  .replace('extends EntityModel<MobEntity>','extends ModelBase')
  .replace(/        final Map<Object,EntityModel[^]*?        Rig\(JsonObject rig\)/,'        Rig(JsonObject rig)')
  .replace(/            if\(!variants.isEmpty\(\).*?\n/,'')
  .replaceAll('MobEntity','EntityCreature').replaceAll('ModelPart','ModelRenderer')
  .replaceAll('addCuboid','addBox').replaceAll('getMaximumHealth','getMaxHealth')
  .replaceAll('mob.isAlive()','mob.isEntityAlive()').replaceAll('mob.isOnFire()','mob.isBurning()')
  .replaceAll('mob.isBaby()','mob.isChild()').replaceAll('mob.isTouchingWater()','mob.isInWater()')
  .replaceAll('mob.getTarget()','mob.getAttackTarget()')
  .replaceAll('setPivot','setRotationPoint').replaceAll('p.pivot','p.rotationPoint')
  .replaceAll('p.pitch','p.rotateAngleX').replaceAll('p.yaw','p.rotateAngleY').replaceAll('p.roll','p.rotateAngleZ')
  .replace('void render(EntityCreature mob','void render(net.minecraft.entity.Entity entity')
  .replace('pose(mob,limb','pose((EntityCreature)entity,limb')
 const src=select(read('ClassicDisplay'),n)+'    static float[] floats'+rig
 return n===12?src:src.replace('client.model.*','client.renderer.entity.model.*').replace('isEntityAlive()','isAlive()')
}
module.exports=n=>{
 let src=select(read('Classic'),n).replaceAll('getMaximumHealth','getMaxHealth')
 if(n===13)src=src.replaceAll('getEntityAttribute(','getAttribute(').replace('getMaxItemUseDuration','getUseDuration')
 return {'ForgeContent.java':src,'Display.java':display(n),'Motion.java':motion()}
}
