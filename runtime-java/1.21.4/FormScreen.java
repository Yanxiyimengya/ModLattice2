package org.modlattice.items;

import com.google.gson.*;
import java.util.*;
import java.util.function.Consumer;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.*;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;
import net.minecraft.util.FormattedCharSequence;

// Client-only. The server owns the schema and validates every returned value.
final class FormScreen extends Screen {
    final ScriptForms.Wire request;
    final Consumer<ScriptForms.Wire> respond;
    final JsonObject schema;
    final JsonArray rows,values=new JsonArray();
    final List<RunnableLabel> labels=new ArrayList<>();
    interface RunnableLabel {void render(GuiGraphics g);}
    boolean answered;
    int page,pages,left,top,w,h;
    static void open(ScriptForms.Wire wire,Consumer<ScriptForms.Wire> reply){
        var mc=Minecraft.getInstance();
        mc.execute(()->{
            if(wire.nonce().equals("pose")){PlayerPoses.play(wire.body());return;}
            if(mc.screen!=null||mc.player==null){
                reply.accept(new ScriptForms.Wire(wire.nonce(),"UserBusy"));return;
            }
            try{mc.setScreen(new FormScreen(wire,reply,JsonParser.parseString(wire.body()).getAsJsonObject()));}
            catch(RuntimeException ex){reply.accept(new ScriptForms.Wire(wire.nonce(),"UserClosed"));}
        });
    }
    FormScreen(ScriptForms.Wire wire,Consumer<ScriptForms.Wire> send,JsonObject schema){
        super(Component.literal(label(schema,"title","")));
        request=wire;respond=send;this.schema=schema;rows=schema.getAsJsonArray("rows");
        for(var row:rows)values.add(row.getAsJsonObject().get("value"));
    }
    static String label(JsonObject json,String name,String fallback){return json.has(name)?json.get(name).getAsString():fallback;}
    @Override public boolean isPauseScreen(){return false;}
    void finish(String data){
        if(answered)return;
        answered=true;respond.accept(new ScriptForms.Wire(request.nonce(),data));
        minecraft.setScreen(null);
    }
    @Override public void onClose(){finish("UserClosed");}
    @Override public void removed(){
        if(!answered&&minecraft.getConnection()!=null){
            answered=true;respond.accept(new ScriptForms.Wire(request.nonce(),"UserClosed"));
        }
        super.removed();
    }
    Button button(int x,int y,int width,Component text,Button.OnPress cb){
        return addRenderableWidget(Button.builder(text,cb).bounds(x,y,width,20).build());
    }
    void page(int n){page=n;rebuildWidgets();}
    @Override protected void init(){
        labels.clear();
        w=Math.min(320,width-32);left=(width-w)/2;
        var lines=font.split(Component.literal(label(schema,"body","")),w-8);
        int lineCount=Math.min(lines.size(),Math.max(1,(height-154)/12));
        int header=29+lineCount*11;
        int per=Math.max(1,(height-header-56)/36);
        pages=Math.max(1,(rows.size()+per-1)/per);page=Math.min(page,pages-1);
        h=header+36*Math.min(per,rows.size())+34;
        top=(height-h)/2;
        int start=page*per;
        int ordinal=0;
        for(int i=0;i<rows.size();i++){
            var r=rows.get(i).getAsJsonObject();String kind=r.get("kind").getAsString();
            int selection=ordinal;if(kind.equals("button"))ordinal++;
            if(i<start||i>=start+per)continue;
            int index=i,y=top+header+36*(i-start);
            var title=Component.literal(label(r,"label",""));
            AbstractWidget widget=null;
            switch(kind){
                case "button"->widget=button(left,y+5,w,title,b->finish(Integer.toString(selection)));
                case "divider"->labels.add(g->g.hLine(left,left+w,y+15,0xff53605a));
                case "label","header"->labels.add(g->g.drawString(font,font.plainSubstrByWidth(title.getString(),w),left,y+10,kind.equals("header")?0xff9bdfb1:0xffeeeeee));
                case "textField"->{
                    labels.add(g->g.drawString(font,font.plainSubstrByWidth(title.getString(),w),left,y,0xffeeeeee));
                    var edit=new EditBox(font,left,y+11,w,20,title);edit.setMaxLength(512);
                    edit.setValue(values.get(index).getAsString());edit.setHint(Component.literal(label(r,"hint","")));
                    edit.setResponder(v->values.set(index,new JsonPrimitive(v)));
                    widget=addRenderableWidget(edit);
                }
                case "slider"->{
                    labels.add(g->g.drawString(font,font.plainSubstrByWidth(title.getString(),w),left,y,0xffeeeeee));
                    double lo=r.get("min").getAsDouble(),hi=r.get("max").getAsDouble(),step=r.get("step").getAsDouble();
                    var slider=new AbstractSliderButton(left,y+11,w,20,Component.empty(),(values.get(index).getAsDouble()-lo)/(hi-lo)){
                        @Override protected void applyValue(){
                            double v=Math.min(hi,lo+Math.round(value*(hi-lo)/step)*step);
                            value=(v-lo)/(hi-lo);values.set(index,new JsonPrimitive(v));
                        }
                        @Override protected void updateMessage(){setMessage(Component.literal(ScriptVM.str(values.get(index).getAsDouble())));}
                    };
                    slider.setMessage(Component.literal(ScriptVM.str(values.get(index).getAsDouble())));
                    widget=addRenderableWidget(slider);
                }
                case "toggle","dropdown"->{
                    boolean toggle=kind.equals("toggle");
                    var choices=r.getAsJsonArray("choices");
                    java.util.function.Supplier<Component> value=()->toggle?
                        Component.translatable(values.get(index).getAsBoolean()?"options.on":"options.off"):
                        Component.literal(choices.get(values.get(index).getAsInt()).getAsString());
                    labels.add(g->g.drawString(font,font.plainSubstrByWidth(title.getString(),w/2-6),left,y+11,0xffeeeeee));
                    widget=button(left+w/2,y+5,w/2,value.get(),b->{
                        values.set(index,toggle?new JsonPrimitive(!values.get(index).getAsBoolean()):
                            new JsonPrimitive(Math.floorMod(values.get(index).getAsInt()+(hasShiftDown()?-1:1),choices.size())));
                        b.setMessage(value.get());
                    });
                }
            }
            if(widget!=null&&r.has("tooltip"))widget.setTooltip(Tooltip.create(Component.literal(r.get("tooltip").getAsString())));
        }
        int y=top+h-26;
        button(left,y,Math.min(84,w/3),Component.translatable("gui.cancel"),b->onClose());
        if(pages>1){
            button(left+w/2-29,y,26,Component.literal("<"),b->page(page-1)).active=page>0;
            button(left+w/2+3,y,26,Component.literal(">"),b->page(page+1)).active=page+1<pages;
        }
        if(schema.get("type").getAsString().equals("Modal"))
            button(left+w-w/3,y,w/3,schema.has("submitButton")?Component.literal(schema.get("submitButton").getAsString()):Component.translatable("gui.done"),
                b->finish(values.toString().length()>16000?"UserClosed":values.toString()));
        for(int i=0;i<lineCount;i++){
            FormattedCharSequence line=lines.get(i);int y0=top+23+i*11;
            labels.add(g->g.drawString(font,line,left,y0,0xffdddddd));
        }
    }
    @Override public void renderBackground(GuiGraphics g,int x,int y,float dt){
        g.fill(0,0,width,height,0x90000000);
        g.fill(left-10,top-4,left+w+10,top+h+4,0xf21b2224);
        g.fill(left-10,top-4,left+w+10,top-2,0xff67bf93);
        g.drawString(font,font.plainSubstrByWidth(title.getString(),w-42),left,top+6,0xffffffff);
        if(pages>1)g.drawString(font,(page+1)+"/"+pages,left+w-32,top+6,0xffc6d0d0);
        for(var label:labels)label.render(g);
    }
}
