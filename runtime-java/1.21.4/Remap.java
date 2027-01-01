import java.nio.file.*;
import java.util.Map;
import net.fabricmc.mappingio.MappingReader;
import net.fabricmc.mappingio.adapter.MappingNsRenamer;
import net.fabricmc.mappingio.adapter.MappingSourceNsSwitch;
import net.fabricmc.mappingio.tree.MemoryMappingTree;
import net.fabricmc.tinyremapper.*;

class Remap {
    public static void main(String[] args) throws Exception {
        var mappings = new MemoryMappingTree();
        var path = Path.of(args[0]);
        var ns = MappingReader.getNamespaces(path);
        MappingReader.read(path, new MappingNsRenamer(new MappingSourceNsSwitch(mappings, "official"),
            Map.of(ns.get(0), "named", ns.get(1), "official")));
        try (var zip = FileSystems.newFileSystem(Path.of(args[1]))) {
            MappingReader.read(zip.getPath("mappings/mappings.tiny"), mappings);
        }
        var remap = TinyRemapper.newRemapper()
            .withMappings(TinyUtils.createMappingProvider(mappings, "named", "intermediary")).build();
        try (var out = new OutputConsumerPath.Builder(Path.of(args[4])).build()) {
            remap.readClassPath(Path.of(args[2]));
            remap.readInputs(Path.of(args[3]));
            remap.apply(out);
        } finally {
            remap.finish();
        }
    }
}
