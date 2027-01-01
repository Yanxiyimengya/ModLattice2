import type {PreviewData,Values} from './uiBindings';
import {obj} from './check';

export const scenePresets=['auto','survival','hud','long_form','custom_form','none'] as const;
export const previewScreens=['crafting.inventory_screen','hud.hud_screen','server_form.third_party_server_screen'];
export type ScenePreset=typeof scenePresets[number];
export interface UIOptions {focus?:string;preset?:ScenePreset;sample?:Partial<PreviewData>}
export function parseSample(text:string):Partial<PreviewData>|undefined{
  if(!text.trim())return {};
  if(text.length>16384)return;
  try{
    const data=JSON.parse(text);
    if(!obj(data)||Object.keys(data).some(k=>!['values','collections','factories'].includes(k)||!obj(data[k])))return;
    if(Object.keys(data.values??{}).some(k=>!/^[#$]/.test(k)))return;
    if(Object.values(data.factories??{}).some(v=>typeof v!=='string'))return;
    if(Object.values(data.collections??{}).some(v=>!Array.isArray(v)||v.length>512||!v.every(obj)))return;
    return data;
  }catch{return}
}
export const uiTexture=(name:string)=>'textures/ui/'+name;
const items=(count:number,textures:string[])=>Array.from({length:count},(_,i)=>{
  const [id,stack]=textures[i]?.split(':')??[];
  return {'#item_renderer_data':id?uiTexture(id):'', '#inventory_stack_count':stack??'',
    '#stack_count_visible':!!stack,'#slot_selected':i===1,'#is_selected_slot':false,
    '#empty_armor_image_visible':!id,'#empty_offhand_image_visible':!id,'#container_item_background':0,'#container_item_modifier':0};
});
function defaultBindings():PreviewData{
  return {
    values:{
      $desktop_screen:true,$pocket_screen:false,$touch:false,$education_edition:false,$is_editor_mode_enabled:false,
      $is_full_screen_layout:false,$compress_hud_width:false,$is_ps4:false,$gamepad:false,$is_gamepad:false,
      $is_vr:false,$is_reality_mode:false,$use_loading_bars:false,
      '#safezone_outer_top':false,'#safezone_outer_bottom':false,'#safezone_outer_left':false,'#safezone_outer_right':false,
      '#safezone_inner_top':false,'#safezone_inner_bottom':false,'#safezone_inner_left':false,'#safezone_inner_right':false,
      '#close_button_visible':true,'#gamepad_helper_visible':false,'#scrollbar_visible':false,'#is_hovered':false,
      '#is_enabled':true,'#is_selected_slot':false,'#is_touch':false,'#is_locked':false,'#is_focus_enabled':true
    },collections:{},factories:{}
  };
}
function inventory(d:PreviewData){
  Object.assign(d.values,{
    '#is_survival_layout':true,'#is_recipe_book_layout':false,'#is_creative_layout':false,
    '#is_creative_layout_button_visible':false,'#crafting_label_text':'Crafting','#needs_crafting_table':false,
    '#empty_armor_image_visible':true,'#container_item_background':0,'#inventory_stack_count':'',
    '#empty_offhand_image_visible':true,'#hide_armor':false,'#is_showing_armor':true
  });
  d.collections.inventory_items=items(27,['icon_bookshelf:12','icon_rail_normal:32','icon_sign:3','','icon_potion','','icon_carrot:6','icon_cookie:8',
    'icon_cake','','ingot_image:16','','','icon_book_writable','','','','icon_map']);
  d.collections.hotbar_items=items(9,['sword','icon_iron_pickaxe','icon_water_bucket','icon_apple:8','','icon_rail_normal:24','','icon_carrot:5','icon_map']);
  for(const [name,n] of [['armor_items',4],['offhand_items',1],['crafting_input_items',4],['crafting_output_items',1]] as const)
    d.collections[name]=items(n,[]);
}
function hud(d:PreviewData){
  inventory(d);
  Object.assign(d.values,{
    '#hud_visible':true,'#hud_alpha':1,'#hud_propagate_alpha':true,'#show_survival_ui':true,
    '#hud_visible_centered':true,'#hud_visible_centered_gui_elements':true,'#hud_visible_not_centered':false,
    '#hotbar_visible':true,'#hotbar_grid_dimensions':[9,1],'#hotbar_with_xp_bar':true,
    '#hotbar_with_locator_bar':false,'#hotbar_no_xp_bar':false,'#is_spectator_mode':false,
    '#player_position_visible':true,'#player_position_text':'Position: 128, 64, -32','#hud_text_background_alpha':0.55,
    '#level_number':17,'#level_number_visible':true,'#exp_progress':.62,'#is_armor_visible':true,
    '#preview_armor':13,'#preview_health':17,'#preview_hunger':16,'#preview_reticle':true,
    '#paper_doll_visible':false,'#editor_chat_layout_active':false,'#gamertag':'','#is_riding':false,
    '#hotbar_elipses_left_visible':false,'#hotbar_elipses_right_visible':false,'#hud_chat_visible':false
  });
}
function form(d:PreviewData,mode:string){
  d.factories.server_form_factory=mode;
  const buttons=[['Join survival','icon_iron_pickaxe'],['Visit the market','icon_apple'],['View the map','icon_map'],['Close','']];
  d.collections.form_buttons=buttons.map(([name,icon])=>({type:'button','#form_button_text':name,
    '#form_button_texture':icon?uiTexture(icon):'','#form_button_texture_file_system':'InUserPackage'}));
  d.collections.custom_form=[
    {type:'label','#custom_text':'Choose your world settings.'},
    {type:'toggle','#custom_text':'Show coordinates','#custom_toggle_state':true,'#custom_toggle_enabled':true},
    {type:'toggle','#custom_text':'Friendly fire','#custom_toggle_state':false,'#custom_toggle_enabled':true}
  ];
  Object.assign(d.values,{
    '#title_text':mode==='custom_form'?'World settings':'Server menu',
    '#form_text':'Welcome back! Choose a destination.',
    '#submit_text':'Submit','#submit_button_visible':true,'#custom_tooltip_text':''
  });
}
export function sampleFor(ns:string,root:string,opt:UIOptions={}){
  const preset=opt.preset??'auto';
  const mode=preset!=='auto'?preset:ns==='hud'?'hud':ns==='crafting'?'survival':
    ns==='server_form'?(root.startsWith('custom_')?'custom_form':'long_form'):'none';
  const data:PreviewData=mode==='none'?{values:{},collections:{},factories:{}}:defaultBindings();
  if(mode==='survival')inventory(data);
  if(mode==='hud')hud(data);
  if(mode==='custom_form'||mode==='long_form')form(data,mode);
  const custom=opt.sample;
  if(custom){
    const assign=(map:Values,source:unknown,valid:(k:string,v:unknown)=>boolean)=>{
      if(obj(source))for(const [k,v] of Object.entries(source))
        if(k!=='__proto__'&&k!=='constructor'&&k!=='prototype'&&valid(k,v))map[k]=v;
    };
    assign(data.values,custom.values,k=>/^[#$]/.test(k));
    assign(data.collections,custom.collections,(_,v)=>Array.isArray(v)&&v.length<=512&&v.every(obj));
    assign(data.factories,custom.factories,(_,v)=>typeof v==='string');
  }
  for(const [key,collection] of [['#form_button_contents','form_buttons'],['#custom_form_length','custom_form']])
    if(data.collections[collection])data.values[key]??=data.collections[collection].length;
  return {data,mode};
}
