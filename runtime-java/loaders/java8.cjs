// Build-time compiler only. javac --release 8 enforces Windows legacy JRE linkage.
// No compiler plugins or extra runtime dependencies are distributed in mods.
const path=require('node:path')
const {root,maven}=require('../portable/prepare.cjs')
const plugins=[
 'com/github/bsideup/jabel/jabel-javac-plugin/1.0.0/jabel-javac-plugin-1.0.0.jar',
 'net/bytebuddy/byte-buddy/1.12.18/byte-buddy-1.12.18.jar',
 'net/bytebuddy/byte-buddy-agent/1.12.18/byte-buddy-agent-1.12.18.jar',
 'net/java/dev/jna/jna/5.12.1/jna-5.12.1.jar'
]
if(require.main===module)Promise.all(plugins.map(p=>maven(p,'https://repo.maven.apache.org/maven2/'))).then(paths=>console.log(paths.length,'compiler dependencies'))
exports.args=['-processorpath',plugins.map(p=>path.join(root,'maven',p)).join(path.delimiter),'-Xplugin:jabel']
exports.adapt=function(src){
 for(const name in src)src[name]=src[name]
   .replaceAll('Character::toString','code->new String(Character.toChars(code))')
   .replaceAll('blocks.toArray(BlockState[]::new)','blocks.toArray(new BlockState[0])')
   .replaceAll('blocks.toArray(IBlockState[]::new)','blocks.toArray(new IBlockState[0])')
   .replaceAll('java.util.List.of(','List.of(')
   .replace(/\brecord (\w+)\(/g,'@com.github.bsideup.jabel.Desugar record $1(')
   .replaceAll('.toList()','.collect(java.util.stream.Collectors.toList())')
   .replaceAll('.orElseThrow()','.get()')
   .replaceAll('s.isBlank()','s.trim().isEmpty()').replaceAll('s.strip()','s.trim()')
   .replaceAll('List.copyOf(','new java.util.ArrayList<>(')
   .replaceAll('List.of()','java.util.Collections.emptyList()')
   .replaceAll('List.<Integer>of()','java.util.Collections.<Integer>emptyList()')
   .replaceAll('List.of(','java.util.Arrays.asList(')
   .replaceAll('Set.of(','Java8.set(').replaceAll('Map.of(','Java8.map(')
   .replaceAll('Map.entry(','new java.util.AbstractMap.SimpleImmutableEntry<>(')
   .replaceAll('Map.ofEntries(','Java8.entries(')
 if(!src['ScriptVM.java'])return
 src['Java8.java']=[
  'package org.modlattice.items;',
  'import java.util.*;',
  'final class Java8 {',
  '    static Set<String> set(String... args){return Collections.unmodifiableSet(new HashSet<>(Arrays.asList(args)));}',
  '    static Map<String,String> map(String... args){',
  '        Map<String,String> result=new LinkedHashMap<>();',
  '        for(int i=0;i<args.length;i+=2)result.put(args[i],args[i+1]);',
  '        return Collections.unmodifiableMap(result);',
  '    }',
  '    @SafeVarargs static Map<String,String> entries(Map.Entry<String,String>... pairs){',
  '        Map<String,String> result=new LinkedHashMap<>();',
  '        for(Map.Entry<String,String> pair:pairs)result.put(pair.getKey(),pair.getValue());',
  '        return Collections.unmodifiableMap(result);',
  '    }',
  '}'
 ].join('\n')
}
