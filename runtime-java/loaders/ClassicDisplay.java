package org.modlattice.portable;

import java.util.*;
import com.google.gson.*;
import net.minecraft.client.model.*;
import net.minecraft.client.renderer.entity.*;
import net.minecraft.entity.passive.EntityPig;
import net.minecraft.util.ResourceLocation;
import net.minecraftforge.fml.client.registry.RenderingRegistry;

final class Display {
    @SuppressWarnings({"unchecked","rawtypes"})
    static void register(){
        net.minecraftforge.common.MinecraftForge.EVENT_BUS.register(new Display()); // @..12
        ForgeContent.models.forEach((type,s)->{
            ResourceLocation texture=new ResourceLocation(ForgeContent.MOD,"textures/entity/"+s.get("name").getAsString()+".png");
            RenderingRegistry.registerEntityRenderingHandler((Class<EntityPig>)type,manager->
                !s.has("rig")?new RenderPig(manager):new RenderLiving<EntityPig>(manager,new Rig(s.getAsJsonObject("rig")),.5f){
                    @Override protected ResourceLocation getEntityTexture(EntityPig e){return texture;}
                });
        });
    }
    @net.minecraftforge.fml.common.eventhandler.SubscribeEvent // @..12
    public void models(net.minecraftforge.client.event.ModelRegistryEvent e){ // @..12
        ForgeContent.items.forEach((id,item)->net.minecraftforge.client.model.ModelLoader.setCustomModelResourceLocation( // @..12
            item,0,new net.minecraft.client.renderer.block.model.ModelResourceLocation(id,"inventory"))); // @..12
    } // @..12
