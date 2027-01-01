// Java 17 / NBT. Preserve copy semantics when scripts inspect or edit an item.
module.exports=function state20(src){
 src['ScriptInventory.java']=src['ScriptInventory.java'].replace(/^import .*\.component\.\w+;\n/gm,'')
  .replace('item.getOrDefault(DataComponents.LORE,ItemLore.EMPTY).lines().stream().map(Component::getString).toList()',
    'item.getTagElement("display")==null?List.of():item.getTagElement("display").getList("Lore",8).stream().map(line->Component.Serializer.fromJson(line.getAsString()).getString()).toList()')
  .replace('item.remove(DataComponents.LORE)','{if(item.getTagElement("display")!=null)item.getTagElement("display").remove("Lore");}').replace('remove("Lore");};','remove("Lore");}')
  .replace('item.set(DataComponents.LORE,new ItemLore(lines.stream().map(s->text(s)).toList()));',
    'var lore=new net.minecraft.nbt.ListTag();\n                        for(var line:lines)lore.add(net.minecraft.nbt.StringTag.valueOf(Component.Serializer.toJson(text(line))));\n                        item.getOrCreateTagElement("display").put("Lore",lore);')
  .replace('item.has(DataComponents.CUSTOM_NAME)?item.get(DataComponents.CUSTOM_NAME)','item.hasCustomHoverName()?item.getHoverName()')
  .replace('item.remove(DataComponents.CUSTOM_NAME)','item.resetHoverName()').replace('item.set(DataComponents.CUSTOM_NAME,text(v))','item.setHoverName(text(v))')
 src['ScriptObjects.java']=src['ScriptObjects.java'].replace('new ScriptState.Identity(e)','new ScriptState.Identity(e.getScoreboardName())')
   .replace('Actor(Entity e){super(e);','Actor(Entity e){super(e.getScoreboardName());')
 src['ScriptState.java']=src['ScriptState.java']
  .replace(/        var type=.*CUSTOM_DATA;.*\n/,'').replace(/var tag=stack\.getOrDefault.*;/,'var tag=stack.hasTag()?stack.getTag():new CompoundTag();')
  .replace(/data.flush=.*update.*\n.*\n.*\}\);/,'data.flush=()->{\n            if(data.groups.size()==0)stack.removeTagKey(key);else stack.getOrCreateTag().putString(key,data.groups.toString());\n        };')
  .replace(/var factory=[^]*?computeIfAbsent\(factory,/,'return server.overworld().getDataStorage().computeIfAbsent(tag->new ScriptState(JsonParser.parseString(new String(tag.getByteArray("properties"),java.nio.charset.StandardCharsets.UTF_8)).getAsJsonObject()),()->new ScriptState(new JsonObject()),')
  .replace(',HolderLookup.Provider lookup','')
  .replace('ScoreHolder.forNameOnly(s)','s').replaceAll('ScoreHolder','String').replace('holder.getScoreboardName()','holder')
  .replace('board.getPlayerScoreInfo(holder(a[0]),o);','board.hasPlayerScore(holder(a[0]),o)?board.getOrCreatePlayerScore(holder(a[0]),o):null;')
  .replace('board.getPlayerScoreInfo(holder(a[0]),o)!=null','board.hasPlayerScore(holder(a[0]),o)').replace('board.getPlayerScoreInfo(h,o)==null','!board.hasPlayerScore(h,o)')
  .replace('resetSinglePlayerScore','resetPlayerScore').replace('.set(n);','.setScore(n);')
  .replace('return (double)board.getOrCreatePlayerScore(holder(a[0]),o).add(n);','var score=board.getOrCreatePlayerScore(holder(a[0]),o);score.add(n);return (double)score.getScore();')
  .replaceAll('board.listPlayerScores','board.getPlayerScores').replaceAll('e.owner()','e.getOwner()').replaceAll('e.value()','e.getScore()')
  .replace('INTEGER,false,null','INTEGER')
}
