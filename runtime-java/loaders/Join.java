import java.util.Map;
import java.nio.file.*;
import net.fabricmc.mappingio.*;
import net.fabricmc.mappingio.tree.MemoryMappingTree;
import net.fabricmc.mappingio.adapter.*;
import net.fabricmc.mappingio.format.MappingFormat;

/** Join each namespace through the actual obfuscated client for this exact patch version. */
class Join {
  public static void main(String[] args) throws Exception {
    var tree=new MemoryMappingTree(true);
    if(Files.exists(Path.of("mojang.txt"))){
      var moj=Path.of("mojang.txt");
      var ns=MappingReader.getNamespaces(moj);
      MappingReader.read(moj,new MappingNsRenamer(new MappingSourceNsSwitch(tree,"official"),
        Map.of(ns.get(0),"mojang",ns.get(1),"official")));
    }
    if(Files.exists(Path.of("game.tiny")))MappingReader.read(Path.of("game.tiny"),tree);
    var yarn=new MemoryMappingTree();
    if(Files.exists(Path.of("yarn.tiny")))MappingReader.read(Path.of("yarn.tiny"),yarn);
    var srg=Path.of(args[0]);
    if(Files.isRegularFile(srg)){
      var ns=MappingReader.getNamespaces(srg);
      MappingReader.read(srg,new MappingNsRenamer(tree,Map.of(ns.get(0),"official",ns.get(1),"srg")));
    }
    try(var out=Files.newBufferedWriter(Path.of(args[1]))){
      out.write("tiny\t2\t0\tofficial\tsrg\tmojang\tintermediary\tnamed\n");
      for(var c:tree.getClasses()){
        var inter=get(c,"intermediary");
        var yc=yarn.getClass(inter);
        out.write("c\t"+c.getSrcName()+"\t"+get(c,"srg")+"\t"+get(c,"mojang")+"\t"+inter+"\t"+(yc==null?inter:yc.getDstName(0))+"\n");
        var members=new java.util.ArrayList<net.fabricmc.mappingio.tree.MappingTree.MemberMapping>();
        members.addAll(c.getMethods());
        members.addAll(c.getFields());
        for(var m:members){
          String d=m.getSrcDesc();
          if(d==null)continue;
          boolean method=d.startsWith("(");
          String i=get(m,"intermediary"),name=i;
          if(yc!=null){
            String desc=m.getDesc("intermediary");
            var y=method?yc.getMethod(i,desc):yc.getField(i,desc);
            if(y!=null&&y.getDstName(0)!=null)name=y.getDstName(0);
          }
          out.write((method?"\tm\t":"\tf\t")+d+"\t"+m.getSrcName()+"\t"+get(m,"srg")+"\t"+get(m,"mojang")+"\t"+i+"\t"+name+"\n");
        }
      }
    }
  }
  static String get(net.fabricmc.mappingio.tree.MappingTree.ElementMapping m,String ns){
    var n=m.getName(ns);
    return n==null?m.getSrcName():n;
  }
}
